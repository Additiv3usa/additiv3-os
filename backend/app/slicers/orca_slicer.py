from __future__ import annotations

import asyncio
import json
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..config import PROFILES_DIR, SLICED_DIR
from ..database import get_all_settings


DETAIL_TO_LAYER_HEIGHT: dict[str, float] = {
    "draft": 0.28,
    "standard": 0.20,
    "fine": 0.12,
    "ultra": 0.08,
}


@dataclass
class SliceResult:
    success: bool
    slicer_used: str
    sliced_file_path: str
    command_str: str
    log: str
    estimated_time_min: int
    estimated_material_amount: float
    material_unit: str
    simulated: bool = False
    scene_id: str | None = None


def _slug(val: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", val.lower()).strip("_")


def _resolve_profile(profiles_dir: Path, category: str, key: str) -> Path | None:
    candidate = profiles_dir / category / f"{_slug(key)}.json"
    if candidate.exists():
        return candidate
    fallback = profiles_dir / category / "default.json"
    return fallback if fallback.exists() else None


def _parse_3mf_estimates(path: Path) -> tuple[int, float]:
    """Extract estimated print time (min) and filament weight (g) from a sliced .gcode.3mf."""
    est_min = 0
    est_g = 0.0
    try:
        with zipfile.ZipFile(path, "r") as zf:
            for name in zf.namelist():
                if name.endswith(".gcode") or "slice_info" in name:
                    raw = zf.read(name).decode("utf-8", errors="ignore")
                    if "slice_info" in name:
                        m_sec = re.search(r'prediction["\s:=]+(\d+)', raw)
                        m_wt = re.search(r'weight["\s:=]+([\d.]+)', raw)
                        if m_sec:
                            est_min = max(1, int(int(m_sec.group(1)) / 60))
                        if m_wt:
                            est_g = round(float(m_wt.group(1)), 1)
                    else:
                        m_time = re.search(r"estimated printing time.*?=\s*(?:(\d+)h)?\s*(?:(\d+)m)?", raw)
                        if m_time and not est_min:
                            h = int(m_time.group(1) or 0)
                            m = int(m_time.group(2) or 0)
                            est_min = max(1, h * 60 + m)
                        m_g = re.search(r"total filament used \[g\]\s*=\s*([\d.]+)", raw)
                        if m_g and not est_g:
                            est_g = round(float(m_g.group(1)), 1)
    except Exception:
        pass
    return est_min, est_g


def _estimate_simulated_fdm(job: dict[str, Any]) -> tuple[int, float]:
    layer_h = DETAIL_TO_LAYER_HEIGHT.get(job.get("detail_level", "standard"), 0.20)
    infill = int(job.get("infill_density", 20))
    qty = max(1, int(job.get("quantity", 1)))
    x = int(job.get("part_x_mm") or 80)
    y = int(job.get("part_y_mm") or 60)
    z = int(job.get("part_z_mm") or 45)
    vol_cm3 = max(12.0, (x * y * z) / 1000.0 * 0.28)
    fill_factor = 0.45 + (infill / 100.0) * 0.75
    detail_factor = 0.20 / layer_h
    grams = round(vol_cm3 * 1.24 * fill_factor * qty, 1)
    minutes = max(15, int(round((grams * 1.35 * detail_factor) + 8)))
    return minutes, grams


async def slice_fdm_with_orca(
    job: dict[str, Any], target_printer: dict[str, Any] | None = None
) -> SliceResult:
    """Slice an FDM job using OrcaSlicer CLI with automatic simulation fallback."""
    settings = get_all_settings()
    orca_exe = Path(settings.get("orca_slicer_path", r"C:\Program Files\OrcaSlicer\orca-slicer.exe"))
    profiles_dir = Path(settings.get("orca_profiles_dir") or str(PROFILES_DIR))
    allow_sim = settings.get("allow_slicer_simulation_fallback", "true").lower() == "true"

    layer_height = DETAIL_TO_LAYER_HEIGHT.get(job.get("detail_level", "standard"), 0.20)
    infill = int(job.get("infill_density", 20))
    material = job.get("material", "PLA")
    printer_model = (target_printer or {}).get("model", "P1S")

    machine_prof = _resolve_profile(profiles_dir, "machine", printer_model)
    process_prof = _resolve_profile(profiles_dir, "process", job.get("detail_level", "standard"))
    filament_prof = _resolve_profile(profiles_dir, "filament", material)

    input_path = Path(job["file_path"]) if job.get("file_path") else None
    out_file = SLICED_DIR / f"{job['id']}_{_slug(job['part_name'])}.gcode.3mf"

    cmd: list[str] = [str(orca_exe)]
    load_settings = [str(p) for p in (machine_prof, process_prof) if p]
    if load_settings:
        cmd.extend(["--load-settings", ";".join(load_settings)])
    if filament_prof:
        cmd.extend(["--load-filaments", str(filament_prof)])
    cmd.extend(
        [
            "--orient",
            "1",
            "--arrange",
            "1",
            "--layer-height",
            f"{layer_height:.2f}",
            "--sparse-infill-density",
            f"{infill}%",
            "--slice",
            "0",
            "--export-3mf",
            str(out_file),
            str(input_path) if input_path else f"<missing_input_{job['id']}.stl>",
        ]
    )
    cmd_str = " ".join(f'"{c}"' if " " in c or ";" in c else c for c in cmd)

    # Attempt real OrcaSlicer CLI execution if both binary and input file exist
    if orca_exe.exists() and input_path and input_path.exists():
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=180)
            stdout_s = stdout_b.decode("utf-8", errors="ignore")
            stderr_s = stderr_b.decode("utf-8", errors="ignore")
            full_log = f"[OrcaSlicer CLI exit={proc.returncode}]\n{stdout_s}\n{stderr_s}".strip()
            if proc.returncode == 0 and out_file.exists():
                est_min, est_g = _parse_3mf_estimates(out_file)
                if est_min == 0 or est_g == 0:
                    sim_min, sim_g = _estimate_simulated_fdm(job)
                    est_min = est_min or sim_min
                    est_g = est_g or sim_g
                return SliceResult(
                    success=True,
                    slicer_used="OrcaSlicer CLI",
                    sliced_file_path=str(out_file),
                    command_str=cmd_str,
                    log=full_log,
                    estimated_time_min=est_min,
                    estimated_material_amount=est_g,
                    material_unit="g",
                    simulated=False,
                )
            if not allow_sim:
                return SliceResult(
                    success=False,
                    slicer_used="OrcaSlicer CLI",
                    sliced_file_path="",
                    command_str=cmd_str,
                    log=full_log,
                    estimated_time_min=0,
                    estimated_material_amount=0.0,
                    material_unit="g",
                    simulated=False,
                )
        except Exception as exc:
            if not allow_sim:
                return SliceResult(
                    success=False,
                    slicer_used="OrcaSlicer CLI",
                    sliced_file_path="",
                    command_str=cmd_str,
                    log=f"OrcaSlicer execution error: {exc}",
                    estimated_time_min=0,
                    estimated_material_amount=0.0,
                    material_unit="g",
                    simulated=False,
                )

    if not allow_sim:
        reason = (
            f"OrcaSlicer binary not found at {orca_exe}"
            if not orca_exe.exists()
            else "No 3D model file attached to job"
        )
        return SliceResult(
            success=False,
            slicer_used="OrcaSlicer CLI",
            sliced_file_path="",
            command_str=cmd_str,
            log=f"{reason} (simulation fallback disabled).",
            estimated_time_min=0,
            estimated_material_amount=0.0,
            material_unit="g",
            simulated=False,
        )

    # Simulation fallback — writes a valid metadata archive so downstream flows work end-to-end
    await asyncio.sleep(0.35)
    est_min, est_g = _estimate_simulated_fdm(job)
    with zipfile.ZipFile(out_file, "w") as zf:
        zf.writestr(
            "Metadata/slice_info.json",
            json.dumps(
                {
                    "slicer": "OrcaSlicer CLI (Simulated Fallback)",
                    "printer_model": printer_model,
                    "material": material,
                    "color": job.get("color", "Black"),
                    "layer_height_mm": layer_height,
                    "infill_density_pct": infill,
                    "prediction": est_min * 60,
                    "weight": est_g,
                },
                indent=2,
            ),
        )
    reason = (
        f"OrcaSlicer binary not found at {orca_exe}"
        if not orca_exe.exists()
        else "No local STL/3MF file attached (quote metadata only)"
    )
    sim_log = (
        f"[Simulated OrcaSlicer CLI] {reason}.\n"
        f"Target Machine: {printer_model} | Material: {material} ({job.get('color')})\n"
        f"Layer Height: {layer_height:.2f} mm ({job.get('detail_level')}) | Infill: {infill}% | Qty: {job.get('quantity', 1)}\n"
        f"Estimated Time: {est_min} min | Filament: {est_g} g\n"
        f"Ready CLI Command:\n{cmd_str}"
    )
    return SliceResult(
        success=True,
        slicer_used="OrcaSlicer CLI (Sim)",
        sliced_file_path=str(out_file),
        command_str=cmd_str,
        log=sim_log,
        estimated_time_min=est_min,
        estimated_material_amount=est_g,
        material_unit="g",
        simulated=True,
    )
