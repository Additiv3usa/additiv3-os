from __future__ import annotations

import asyncio
import json
import math
import os
import re
import struct
import subprocess
import tempfile
import uuid
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..config import PROFILES_DIR, SLICED_DIR, SLICER_MODELS_DIR, WATCH_DIR
from ..database import db_session, get_all_settings, utc_now_iso

# Feature type palette IDs shared with the Three.js G-code toolpath renderer
FEATURE_TYPE_MAP: dict[str, int] = {
    "travel": 0,
    "outer wall": 1,
    "external perimeter": 1,
    "inner wall": 2,
    "perimeter": 2,
    "overhang wall": 1,
    "sparse infill": 3,
    "infill": 3,
    "internal solid infill": 4,
    "solid infill": 4,
    "top surface": 5,
    "bottom surface": 5,
    "bridge": 5,
    "support": 6,
    "support interface": 6,
    "support transition": 6,
    "brim": 7,
    "skirt": 7,
    "prime tower": 7,
    "custom": 2,
}

# Built-in fallback profiles matching the user's exact FDM fleet if OrcaSlicer hasn't unpacked JSONs yet
BUILTIN_MACHINES: list[dict[str, Any]] = [
    {"id": "builtin:machine:bambu_h2d", "name": "Bambu Lab H2D 0.4 nozzle", "vendor": "BBL", "source": "builtin", "bed_x": 350, "bed_y": 320, "bed_z": 325, "path": ""},
    {"id": "builtin:machine:bambu_p2s", "name": "Bambu Lab P2S 0.4 nozzle", "vendor": "BBL", "source": "builtin", "bed_x": 256, "bed_y": 256, "bed_z": 256, "path": ""},
    {"id": "builtin:machine:bambu_p1s", "name": "Bambu Lab P1S 0.4 nozzle", "vendor": "BBL", "source": "builtin", "bed_x": 256, "bed_y": 256, "bed_z": 256, "path": ""},
    {"id": "builtin:machine:qidi_q2", "name": "Qidi Q2 0.4 nozzle", "vendor": "Qidi", "source": "builtin", "bed_x": 270, "bed_y": 270, "bed_z": 256, "path": ""},
    {"id": "builtin:machine:qidi_xmax4", "name": "Qidi X-Max 4 0.4 nozzle", "vendor": "Qidi", "source": "builtin", "bed_x": 390, "bed_y": 390, "bed_z": 340, "path": ""},
]

BUILTIN_PROCESSES: list[dict[str, Any]] = [
    {"id": "builtin:process:0.28_draft", "name": "0.28mm Extra Draft @0.4 nozzle", "vendor": "Standard", "source": "builtin", "layer_height": 0.28, "infill_density": 15, "wall_loops": 2, "path": ""},
    {"id": "builtin:process:0.20_standard", "name": "0.20mm Standard @0.4 nozzle", "vendor": "Standard", "source": "builtin", "layer_height": 0.20, "infill_density": 20, "wall_loops": 2, "path": ""},
    {"id": "builtin:process:0.16_optimal", "name": "0.16mm Optimal @0.4 nozzle", "vendor": "Standard", "source": "builtin", "layer_height": 0.16, "infill_density": 20, "wall_loops": 3, "path": ""},
    {"id": "builtin:process:0.12_fine", "name": "0.12mm Fine @0.4 nozzle", "vendor": "Standard", "source": "builtin", "layer_height": 0.12, "infill_density": 25, "wall_loops": 3, "path": ""},
    {"id": "builtin:process:0.08_extra_fine", "name": "0.08mm Extra Fine @0.4 nozzle", "vendor": "Standard", "source": "builtin", "layer_height": 0.08, "infill_density": 25, "wall_loops": 4, "path": ""},
    {"id": "builtin:process:0.20_strength", "name": "0.20mm Strength @0.4 nozzle", "vendor": "Standard", "source": "builtin", "layer_height": 0.20, "infill_density": 40, "wall_loops": 6, "path": ""},
]

BUILTIN_FILAMENTS: list[dict[str, Any]] = [
    {"id": "builtin:filament:pla", "name": "Bambu PLA Basic", "vendor": "BBL", "source": "builtin", "material": "PLA", "nozzle_temp": 220, "bed_temp": 55, "density": 1.24, "path": ""},
    {"id": "builtin:filament:petg", "name": "Bambu PETG HF", "vendor": "BBL", "source": "builtin", "material": "PETG", "nozzle_temp": 245, "bed_temp": 70, "density": 1.27, "path": ""},
    {"id": "builtin:filament:abs", "name": "Bambu ABS", "vendor": "BBL", "source": "builtin", "material": "ABS", "nozzle_temp": 270, "bed_temp": 95, "density": 1.05, "path": ""},
    {"id": "builtin:filament:asa", "name": "Bambu ASA", "vendor": "BBL", "source": "builtin", "material": "ASA", "nozzle_temp": 265, "bed_temp": 100, "density": 1.07, "path": ""},
    {"id": "builtin:filament:tpu", "name": "Generic TPU 95A", "vendor": "Generic", "source": "builtin", "material": "TPU", "nozzle_temp": 230, "bed_temp": 35, "density": 1.21, "path": ""},
    {"id": "builtin:filament:pacf", "name": "Bambu PAHT-CF / PA-CF", "vendor": "BBL", "source": "builtin", "material": "PA-CF", "nozzle_temp": 290, "bed_temp": 100, "density": 1.15, "path": ""},
    {"id": "builtin:filament:petcf", "name": "Bambu PET-CF", "vendor": "BBL", "source": "builtin", "material": "PET-CF", "nozzle_temp": 285, "bed_temp": 90, "density": 1.29, "path": ""},
    {"id": "builtin:filament:pc", "name": "Bambu PC", "vendor": "BBL", "source": "builtin", "material": "PC", "nozzle_temp": 275, "bed_temp": 105, "density": 1.20, "path": ""},
]

# In-memory registry of active slice results (plus disk persistence in SLICED_DIR)
_SLICE_RESULTS: dict[str, dict[str, Any]] = {}
_DESKTOP_SESSIONS: list[dict[str, Any]] = []


def get_orca_paths() -> tuple[Path, Path]:
    settings = get_all_settings()
    orca_exe = Path(settings.get("orca_slicer_path") or r"C:\Program Files\OrcaSlicer\orca-slicer.exe")
    appdata = Path(os.environ.get("APPDATA", "")) / "OrcaSlicer"
    return orca_exe, appdata


def _safe_read_json(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _parse_first_num(val: Any, default: float) -> float:
    if isinstance(val, list) and val:
        val = val[0]
    if isinstance(val, (int, float)):
        return float(val)
    if isinstance(val, str):
        m = re.search(r"[\d.]+", val)
        if m:
            try:
                return float(m.group(0))
            except ValueError:
                pass
    return default


def _scan_profile_root(
    root: Path,
    source_label: str,
    priority_vendors: set[str],
    machines: list[dict[str, Any]],
    processes: list[dict[str, Any]],
    filaments: list[dict[str, Any]],
    seen_names: dict[str, set[str]],
) -> None:
    if not root.exists():
        return
    try:
        vendor_dirs = sorted(
            [d for d in root.iterdir() if d.is_dir()],
            key=lambda d: (0 if d.name.lower() in priority_vendors else 1, d.name.lower()),
        )
    except Exception:
        return

    for vdir in vendor_dirs:
        vname = vdir.name
        # Skip huge unrelated vendor trees in system dir to keep UI crisp & fast
        if source_label == "system" and vname.lower() not in priority_vendors and len(machines) > 60:
            continue

        for cat, target_list, limit in (
            ("machine", machines, 140),
            ("process", processes, 160),
            ("filament", filaments, 180),
        ):
            cdir = vdir / cat
            if not cdir.is_dir():
                continue
            try:
                files = sorted(cdir.glob("*.json"))
            except Exception:
                continue
            for jf in files:
                if len(target_list) >= limit:
                    break
                if jf.name.startswith("fdm_") or "_common" in jf.name.lower():
                    continue
                data = _safe_read_json(jf)
                if not data:
                    continue
                if str(data.get("instantiation", "true")).lower() == "false":
                    continue
                pname = str(data.get("name") or jf.stem).strip()
                if not pname or pname.lower() in seen_names[cat]:
                    continue
                seen_names[cat].add(pname.lower())

                entry: dict[str, Any] = {
                    "id": f"{source_label}:{cat}:{jf}",
                    "name": pname,
                    "vendor": vname,
                    "source": source_label,
                    "path": str(jf),
                }
                if cat == "machine":
                    pa = data.get("printable_area")
                    if isinstance(pa, list) and len(pa) >= 3:
                        xs = [_parse_first_num(str(pt).split("x")[0], 256) for pt in pa if "x" in str(pt)]
                        ys = [_parse_first_num(str(pt).split("x")[1], 256) for pt in pa if "x" in str(pt)]
                        entry["bed_x"] = int(max(xs)) if xs else 256
                        entry["bed_y"] = int(max(ys)) if ys else 256
                    entry["bed_z"] = int(_parse_first_num(data.get("printable_height"), 256))
                elif cat == "process":
                    entry["layer_height"] = _parse_first_num(data.get("layer_height"), 0.20)
                    entry["infill_density"] = int(_parse_first_num(data.get("sparse_infill_density"), 20))
                    entry["wall_loops"] = int(_parse_first_num(data.get("wall_loops"), 2))
                elif cat == "filament":
                    ft = data.get("filament_type")
                    entry["material"] = str(ft[0] if isinstance(ft, list) and ft else (ft or "PLA"))
                    entry["nozzle_temp"] = int(_parse_first_num(data.get("nozzle_temperature"), 220))
                    entry["bed_temp"] = int(
                        _parse_first_num(
                            data.get("hot_plate_temp") or data.get("textured_plate_temp"), 60
                        )
                    )
                    entry["density"] = _parse_first_num(data.get("filament_density"), 1.24)
                target_list.append(entry)


def discover_orca_profiles() -> dict[str, Any]:
    orca_exe, appdata = get_orca_paths()
    priority_vendors = {"bbl", "bambu lab", "qidi", "default", "custom", "additiv3"}

    machines: list[dict[str, Any]] = []
    processes: list[dict[str, Any]] = []
    filaments: list[dict[str, Any]] = []
    seen: dict[str, set[str]] = {"machine": set(), "process": set(), "filament": set()}

    # 1. User's custom OrcaSlicer profiles (%APPDATA%/OrcaSlicer/user/<id>/)
    user_dir = appdata / "user"
    _scan_profile_root(user_dir, "user", priority_vendors, machines, processes, filaments, seen)

    # 2. Local Additiv3 OS custom profiles
    _scan_profile_root(PROFILES_DIR, "local", priority_vendors, machines, processes, filaments, seen)

    # 3. Unpacked OrcaSlicer system profiles (%APPDATA%/OrcaSlicer/system/)
    sys_dir = appdata / "system"
    _scan_profile_root(sys_dir, "system", priority_vendors, machines, processes, filaments, seen)

    # 4. Always ensure built-in fleet presets are available as fallback / quick-select
    for item in BUILTIN_MACHINES:
        if item["name"].lower() not in seen["machine"]:
            machines.append(item)
            seen["machine"].add(item["name"].lower())
    for item in BUILTIN_PROCESSES:
        if item["name"].lower() not in seen["process"]:
            processes.append(item)
            seen["process"].add(item["name"].lower())
    for item in BUILTIN_FILAMENTS:
        if item["name"].lower() not in seen["filament"]:
            filaments.append(item)
            seen["filament"].add(item["name"].lower())

    user_count = sum(1 for x in machines + processes + filaments if x["source"] == "user")
    sys_count = sum(1 for x in machines + processes + filaments if x["source"] == "system")

    return {
        "installed": orca_exe.exists(),
        "exe_path": str(orca_exe),
        "appdata_dir": str(appdata),
        "watch_dir": str(WATCH_DIR),
        "user_profile_count": user_count,
        "system_profile_count": sys_count,
        "machines": machines,
        "processes": processes,
        "filaments": filaments,
    }


def compute_stl_bounds(path: Path) -> tuple[float, float, float]:
    """Compute (width_x, depth_y, height_z) in mm for binary or ASCII STL files."""
    try:
        raw = path.read_bytes()
        if len(raw) < 84:
            return (0.0, 0.0, 0.0)
        tri_count = struct.unpack_from("<I", raw, 80)[0]
        expected_len = 84 + tri_count * 50
        min_x = min_y = min_z = float("inf")
        max_x = max_y = max_z = float("-inf")

        if expected_len == len(raw) and tri_count > 0:
            # Binary STL
            step = max(1, tri_count // 12000)  # Sample fast on huge meshes
            for idx in range(0, tri_count, step):
                off = 84 + idx * 50 + 12  # skip normal
                for v in range(3):
                    vx, vy, vz = struct.unpack_from("<fff", raw, off + v * 12)
                    if vx < min_x: min_x = vx
                    if vx > max_x: max_x = vx
                    if vy < min_y: min_y = vy
                    if vy > max_y: max_y = vy
                    if vz < min_z: min_z = vz
                    if vz > max_z: max_z = vz
        else:
            # ASCII STL
            text = raw.decode("utf-8", errors="ignore")
            for m in re.finditer(r"vertex\s+([-+\deE.]+)\s+([-+\deE.]+)\s+([-+\deE.]+)", text):
                vx, vy, vz = float(m.group(1)), float(m.group(2)), float(m.group(3))
                if vx < min_x: min_x = vx
                if vx > max_x: max_x = vx
                if vy < min_y: min_y = vy
                if vy > max_y: max_y = vy
                if vz < min_z: min_z = vz
                if vz > max_z: max_z = vz

        if math.isfinite(min_x) and math.isfinite(max_x):
            return (round(max_x - min_x, 1), round(max_y - min_y, 1), round(max_z - min_z, 1))
    except Exception:
        pass
    return (0.0, 0.0, 0.0)


def extract_gcode_from_file(path: Path) -> str:
    """Return raw G-code text from either a .gcode file or a sliced .gcode.3mf archive."""
    if not path.is_file():
        return ""
    if path.suffix.lower() == ".gcode":
        return path.read_text(encoding="utf-8", errors="ignore")
    if path.suffix.lower() == ".3mf":
        try:
            with zipfile.ZipFile(path, "r") as zf:
                gcodes = [n for n in zf.namelist() if n.lower().endswith(".gcode")]
                if gcodes:
                    # Prefer plate_1.gcode
                    gcodes.sort(key=lambda n: (0 if "plate_1" in n.lower() else 1, n))
                    return zf.read(gcodes[0]).decode("utf-8", errors="ignore")
        except Exception:
            pass
    return ""


def parse_sliced_metadata(path: Path) -> dict[str, Any]:
    """Parse real print time (min), filament weight (g), filament length (m), and layer count."""
    est_min = 0
    est_g = 0.0
    est_m = 0.0
    total_layers = 0
    has_thumbnail = False

    if path.suffix.lower() == ".3mf" and path.is_file():
        try:
            with zipfile.ZipFile(path, "r") as zf:
                names = zf.namelist()
                has_thumbnail = any(n.lower().endswith(".png") for n in names)
                for name in names:
                    if "slice_info" in name.lower():
                        raw = zf.read(name).decode("utf-8", errors="ignore")
                        m_sec = re.search(r'prediction["\s:=]+(\d+)', raw)
                        m_wt = re.search(r'weight["\s:=]+([\d.]+)', raw)
                        if m_sec:
                            est_min = max(1, int(round(int(m_sec.group(1)) / 60.0)))
                        if m_wt:
                            est_g = round(float(m_wt.group(1)), 2)
        except Exception:
            pass

    gcode = extract_gcode_from_file(path)
    if gcode:
        # Check header & footer comments (fast slice of first/last 20KB)
        sample = gcode[:25000] + "\n" + gcode[-25000:]
        m_layers = re.search(r";\s*total layer number:\s*(\d+)", sample, re.IGNORECASE)
        if m_layers:
            total_layers = int(m_layers.group(1))
        if not est_min:
            m_time = re.search(
                r"estimated printing time.*?=\s*(?:(\d+)d\s*)?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?",
                sample,
                re.IGNORECASE,
            )
            if m_time:
                d = int(m_time.group(1) or 0)
                h = int(m_time.group(2) or 0)
                mi = int(m_time.group(3) or 0)
                sec = int(m_time.group(4) or 0)
                est_min = max(1, int(round(d * 1440 + h * 60 + mi + sec / 60.0)))
        if not est_g:
            m_g = re.search(r"total filament used \[g\]\s*=\s*([\d.]+)", sample, re.IGNORECASE)
            if m_g:
                est_g = round(float(m_g.group(1)), 2)
        m_len = re.search(r"total filament length \[mm\]\s*=\s*([\d.]+)", sample, re.IGNORECASE)
        if m_len:
            est_m = round(float(m_len.group(1)) / 1000.0, 2)
        elif est_g > 0:
            est_m = round(est_g / 2.98, 2)  # ~2.98 g/m for 1.75mm PLA

    return {
        "estimated_time_min": est_min,
        "estimated_material_g": est_g,
        "estimated_filament_m": est_m,
        "total_layers": total_layers,
        "has_thumbnail": has_thumbnail,
    }


def parse_gcode_toolpath_layers(gcode: str, max_segments_total: int = 120000) -> dict[str, Any]:
    """
    Parse real OrcaSlicer G-code into compact layer-by-layer 3D toolpath segments
    for smooth 60 FPS Three.js rendering.
    Each layer: {"z": float, "segs": [x1, y1, x2, y2, typeId, ...]}
    """
    if not gcode:
        return {"layers": [], "bounds": None, "total_segments": 0, "simulated": False}

    layers: list[dict[str, Any]] = []
    cur_z = 0.0
    cur_x = 0.0
    cur_y = 0.0
    cur_e = 0.0
    rel_e = True  # OrcaSlicer/Bambu default M83 relative extrusion
    rel_xyz = False
    cur_type = 2  # inner wall default
    cur_segs: list[float] = []

    min_x = min_y = float("inf")
    max_x = max_y = float("-inf")
    max_z = 0.0
    has_pos = False
    total_segs = 0

    def flush_layer() -> None:
        nonlocal cur_segs
        if cur_segs:
            layers.append({"z": round(cur_z, 3), "segs": cur_segs})
            cur_segs = []

    for raw_line in gcode.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith(";"):
            low = line.lower()
            if low.startswith(";type:"):
                tname = low[6:].strip()
                cur_type = FEATURE_TYPE_MAP.get(tname, 2)
            elif low.startswith(";layer_change") or low.startswith("; layer_change"):
                flush_layer()
            elif low.startswith(";z:"):
                try:
                    nz = float(line[3:].strip())
                    if abs(nz - cur_z) > 0.005:
                        flush_layer()
                        cur_z = nz
                except ValueError:
                    pass
            continue

        # Strip inline comments
        semi = line.find(";")
        if semi != -1:
            line = line[:semi].strip()
        if not line:
            continue

        parts = line.split()
        cmd = parts[0].upper()

        if cmd == "M82":
            rel_e = False
            continue
        if cmd == "M83":
            rel_e = True
            continue
        if cmd == "G90":
            rel_xyz = False
            continue
        if cmd == "G91":
            rel_xyz = True
            continue
        if cmd == "G92":
            for tok in parts[1:]:
                if tok.startswith(("E", "e")):
                    try:
                        cur_e = float(tok[1:])
                    except ValueError:
                        pass
            continue

        if cmd not in ("G0", "G1"):
            continue

        nx, ny, nz = cur_x, cur_y, cur_z
        e_val: float | None = None
        moved_xy = False
        for tok in parts[1:]:
            if len(tok) < 2:
                continue
            axis = tok[0].upper()
            try:
                val = float(tok[1:])
            except ValueError:
                continue
            if axis == "X":
                nx = cur_x + val if rel_xyz else val
                moved_xy = True
            elif axis == "Y":
                ny = cur_y + val if rel_xyz else val
                moved_xy = True
            elif axis == "Z":
                nz = cur_z + val if rel_xyz else val
            elif axis == "E":
                e_val = val

        if abs(nz - cur_z) > 0.005 and nz > 0:
            flush_layer()
            cur_z = nz
            if nz > max_z:
                max_z = nz

        extruding = False
        if e_val is not None:
            if rel_e:
                extruding = e_val > 0.0001
            else:
                extruding = e_val > cur_e + 0.0001
                cur_e = e_val

        if moved_xy and has_pos and cur_z > 0.01:
            dx = nx - cur_x
            dy = ny - cur_y
            if dx * dx + dy * dy > 0.0025:
                seg_type = cur_type if extruding else 0
                # Skip tiny travel hops if segment budget gets large
                if extruding or total_segs < max_segments_total // 2:
                    if total_segs < max_segments_total:
                        cur_segs.extend(
                            (round(cur_x, 2), round(cur_y, 2), round(nx, 2), round(ny, 2), seg_type)
                        )
                        total_segs += 1
                    if extruding:
                        if nx < min_x: min_x = nx
                        if nx > max_x: max_x = nx
                        if ny < min_y: min_y = ny
                        if ny > max_y: max_y = ny

        cur_x, cur_y = nx, ny
        if moved_xy:
            has_pos = True

    flush_layer()

    bounds = None
    if math.isfinite(min_x) and math.isfinite(max_x):
        bounds = {
            "min_x": round(min_x, 2),
            "max_x": round(max_x, 2),
            "min_y": round(min_y, 2),
            "max_y": round(max_y, 2),
            "max_z": round(max_z, 2),
        }

    return {
        "layers": layers,
        "bounds": bounds,
        "total_segments": total_segs,
        "simulated": False,
    }


def _build_simulated_toolpath(
    bx: float, by: float, bz: float, bed_x: float, bed_y: float, layer_h: float, infill_pct: int
) -> dict[str, Any]:
    """Generate a clean fallback layer-by-layer preview if real OrcaSlicer CLI failed on a synthetic test."""
    w = max(12.0, bx or 60.0)
    d = max(12.0, by or 50.0)
    h = max(4.0, bz or 30.0)
    cx, cy = bed_x / 2.0, bed_y / 2.0
    x0, x1 = cx - w / 2.0, cx + w / 2.0
    y0, y1 = cy - d / 2.0, cy + d / 2.0
    num_layers = max(4, min(140, int(round(h / max(0.08, layer_h)))))
    layers = []
    total_segs = 0
    step = max(3.0, 20.0 - (infill_pct / 100.0) * 16.0)

    for li in range(num_layers):
        z = round((li + 1) * layer_h, 3)
        segs: list[float] = [
            # Outer wall (type 1)
            x0, y0, x1, y0, 1,
            x1, y0, x1, y1, 1,
            x1, y1, x0, y1, 1,
            x0, y1, x0, y0, 1,
            # Inner wall (type 2)
            x0 + 0.8, y0 + 0.8, x1 - 0.8, y0 + 0.8, 2,
            x1 - 0.8, y0 + 0.8, x1 - 0.8, y1 - 0.8, 2,
            x1 - 0.8, y1 - 0.8, x0 + 0.8, y1 - 0.8, 2,
            x0 + 0.8, y1 - 0.8, x0 + 0.8, y0 + 0.8, 2,
        ]
        if infill_pct > 0:
            is_solid = li < 2 or li >= num_layers - 2
            s_type = 5 if is_solid else 3
            sp = 2.0 if is_solid else step
            if li % 2 == 0:
                xx = x0 + 1.5
                while xx < x1 - 1.5:
                    segs.extend((round(xx, 2), round(y0 + 1.2, 2), round(xx, 2), round(y1 - 1.2, 2), s_type))
                    xx += sp
            else:
                yy = y0 + 1.5
                while yy < y1 - 1.5:
                    segs.extend((round(x0 + 1.2, 2), round(yy, 2), round(x1 - 1.2, 2), round(yy, 2), s_type))
                    yy += sp
        total_segs += len(segs) // 5
        layers.append({"z": z, "segs": segs})

    return {
        "layers": layers,
        "bounds": {"min_x": round(x0, 2), "max_x": round(x1, 2), "min_y": round(y0, 2), "max_y": round(y1, 2), "max_z": round(h, 2)},
        "total_segments": total_segs,
        "simulated": True,
    }


def estimate_material_cost(material: str, grams: float) -> float:
    """Compute material cost using live Additiv3 OS inventory cost per kg."""
    cost_per_kg = 24.0
    try:
        with db_session() as conn:
            row = conn.execute(
                """
                SELECT cost_per_unit, initial_amount FROM material_spools
                WHERE process = 'FDM' AND LOWER(material) = LOWER(?) AND initial_amount > 0
                ORDER BY updated_at DESC LIMIT 1
                """,
                (material,),
            ).fetchone()
            if row:
                cost_per_kg = (float(row["cost_per_unit"]) / float(row["initial_amount"])) * 1000.0
            else:
                lrow = conn.execute(
                    "SELECT default_cost, default_unit_amount FROM material_library WHERE process = 'FDM' AND LOWER(name) = LOWER(?)",
                    (material,),
                ).fetchone()
                if lrow and float(lrow["default_unit_amount"] or 0) > 0:
                    cost_per_kg = (float(lrow["default_cost"]) / float(lrow["default_unit_amount"])) * 1000.0
    except Exception:
        pass
    return round((grams / 1000.0) * cost_per_kg, 2)


def _prepare_flattened_json(
    base_defaults: dict[str, Any],
    profile_path: str | None,
    overrides: dict[str, Any],
    fallback_type: str,
    tmp_dir: Path,
    filename: str,
) -> Path:
    """
    Build a 100% self-contained OrcaSlicer 2.3+ CLI JSON preset by layering:
      1. Valid self-contained defaults (bed size, G92 E0 layer change, etc.)
      2. All keys from the user's selected OrcaSlicer JSON profile (stripping `inherits`
         so OrcaSlicer 2.3+ CLI never fails trying to read an unpacked `system/` directory)
      3. Live Studio UI overrides (layer height, infill %, pattern, walls, supports, brim, temps)
    """
    merged: dict[str, Any] = dict(base_defaults)
    if profile_path and Path(profile_path).is_file():
        loaded = _safe_read_json(Path(profile_path))
        if loaded:
            for k, v in loaded.items():
                if k in ("inherits", "setting_id", "compatible_printers", "compatible_printers_condition"):
                    continue
                merged[k] = v
    merged.update(overrides)
    merged["type"] = fallback_type
    merged["from"] = "User"
    merged["instantiation"] = "true"
    merged.setdefault("name", f"Additiv3_{fallback_type}")

    if fallback_type == "machine":
        lgc = str(merged.get("layer_change_gcode") or "")
        if "G92 E0" not in lgc.upper():
            merged["layer_change_gcode"] = (lgc + "\nG92 E0").strip()

    sub = tmp_dir / fallback_type
    sub.mkdir(parents=True, exist_ok=True)
    out = sub / filename
    out.write_text(json.dumps(merged, indent=2), encoding="utf-8")
    return out


async def run_studio_slice(
    input_path: Path,
    part_name: str,
    printer: dict[str, Any] | None,
    params: dict[str, Any],
) -> dict[str, Any]:
    """Run real headless OrcaSlicer CLI with user profile + overrides, then parse toolpaths & estimates."""
    orca_exe, appdata = get_orca_paths()
    slice_id = f"SLC-{uuid.uuid4().hex[:8].upper()}"
    safe_stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", Path(part_name).stem).strip("_") or "plate"
    out_file = SLICED_DIR / f"{slice_id}_{safe_stem}.gcode.3mf"

    layer_height = float(params.get("layer_height") or 0.20)
    infill_density = int(params.get("infill_density") if params.get("infill_density") is not None else 20)
    infill_pattern = str(params.get("infill_pattern") or "gyroid")
    wall_loops = int(params.get("wall_loops") or 2)
    enable_support = bool(params.get("enable_support", False))
    support_type = str(params.get("support_type") or "tree(auto)")
    brim_type = str(params.get("brim_type") or "no_brim")
    nozzle_temp = int(params.get("nozzle_temp") or 220)
    bed_temp = int(params.get("bed_temp") or 60)
    material = str(params.get("material") or "PLA")
    auto_orient = bool(params.get("auto_orient", False))
    auto_arrange = bool(params.get("auto_arrange", False))

    machine_path = str(params.get("machine_profile_path") or "").strip()
    process_path = str(params.get("process_profile_path") or "").strip()
    filament_path = str(params.get("filament_profile_path") or "").strip()

    bed_x = float((printer or {}).get("build_x_mm") or 256)
    bed_y = float((printer or {}).get("build_y_mm") or 256)
    bx, by, bz = compute_stl_bounds(input_path) if input_path.suffix.lower() == ".stl" else (80.0, 60.0, 40.0)

    log_lines: list[str] = []
    cmd_str = ""
    real_sliced = False

    if orca_exe.exists() and input_path.is_file():
        with tempfile.TemporaryDirectory(prefix="additiv3_orca_") as tmp_s:
            tmp_dir = Path(tmp_s)
            proc_overrides: dict[str, Any] = {
                "layer_height": f"{layer_height:.2f}",
                "initial_layer_print_height": f"{max(0.20, layer_height):.2f}",
                "sparse_infill_density": f"{infill_density}%",
                "sparse_infill_pattern": infill_pattern,
                "wall_loops": str(wall_loops),
                "enable_support": "1" if enable_support else "0",
                "support_type": support_type,
                "brim_type": brim_type,
            }
            fil_overrides: dict[str, Any] = {
                "nozzle_temperature": [str(nozzle_temp)],
                "nozzle_temperature_initial_layer": [str(nozzle_temp)],
                "hot_plate_temp": [str(bed_temp)],
                "hot_plate_temp_initial_layer": [str(bed_temp)],
                "textured_plate_temp": [str(bed_temp)],
                "textured_plate_temp_initial_layer": [str(bed_temp)],
            }

            bx_i = int(bed_x)
            by_i = int(bed_y)
            bz_i = int((printer or {}).get("build_z_mm") or 256)
            is_klipper = "qidi" in str((printer or {}).get("brand") or "").lower()

            base_mach: dict[str, Any] = {
                "gcode_flavor": "klipper" if is_klipper else "marlin2",
                "printable_area": [f"0x0", f"{bx_i}x0", f"{bx_i}x{by_i}", f"0x{by_i}"],
                "printable_height": str(bz_i),
                "nozzle_diameter": ["0.4"],
                "layer_change_gcode": "G92 E0",
                "machine_start_gcode": "G28\nG92 E0",
                "machine_end_gcode": "M104 S0\nM140 S0",
                "use_relative_e_distances": "1",
            }
            base_proc: dict[str, Any] = {
                "layer_height": f"{layer_height:.2f}",
                "initial_layer_print_height": f"{max(0.20, layer_height):.2f}",
                "wall_loops": str(wall_loops),
                "sparse_infill_density": f"{infill_density}%",
                "sparse_infill_pattern": infill_pattern,
                "enable_support": "1" if enable_support else "0",
                "support_type": support_type,
                "brim_type": brim_type,
            }
            base_fil: dict[str, Any] = {
                "filament_type": [material.split()[0].upper() if material else "PLA"],
                "filament_diameter": ["1.75"],
                "filament_density": ["1.24"],
                "nozzle_temperature": [str(nozzle_temp)],
                "nozzle_temperature_initial_layer": [str(nozzle_temp)],
                "hot_plate_temp": [str(bed_temp)],
                "hot_plate_temp_initial_layer": [str(bed_temp)],
                "textured_plate_temp": [str(bed_temp)],
                "textured_plate_temp_initial_layer": [str(bed_temp)],
            }

            merged_mach = _prepare_flattened_json(base_mach, machine_path or None, {}, "machine", tmp_dir, "machine.json")
            merged_proc = _prepare_flattened_json(base_proc, process_path or None, proc_overrides, "process", tmp_dir, "process.json")
            merged_fil = _prepare_flattened_json(base_fil, filament_path or None, fil_overrides, "filament", tmp_dir, "filament.json")

            # Clean fallback bundle without any potentially incompatible custom user keys
            safe_mach = _prepare_flattened_json(base_mach, None, {}, "machine", tmp_dir, "safe_machine.json")
            safe_proc = _prepare_flattened_json(base_proc, None, proc_overrides, "process", tmp_dir, "safe_process.json")
            safe_fil = _prepare_flattened_json(base_fil, None, fil_overrides, "filament", tmp_dir, "safe_filament.json")

            def _build_cmd(m_f: Path, p_f: Path, f_f: Path) -> list[str]:
                c = [
                    str(orca_exe),
                    "--load-settings",
                    f"{m_f};{p_f}",
                    "--load-filaments",
                    str(f_f),
                ]
                if auto_orient:
                    c.extend(["--orient", "1"])
                if auto_arrange:
                    c.extend(["--arrange", "1"])
                c.extend(["--slice", "0", "--export-3mf", str(out_file), str(input_path)])
                return c

            # Attempt 1: user's real selected profile + UI overrides; Attempt 2: clean self-contained fleet preset
            for attempt_idx, triple in enumerate(
                [(merged_mach, merged_proc, merged_fil), (safe_mach, safe_proc, safe_fil)],
                start=1,
            ):
                cmd = _build_cmd(*triple)
                cmd_str = " ".join(f'"{x}"' if " " in x or ";" in x else x for x in cmd)
                try:
                    proc = await asyncio.create_subprocess_exec(
                        *cmd,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                    )
                    stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=180)
                    out_s = stdout_b.decode("utf-8", errors="ignore").strip()
                    err_s = stderr_b.decode("utf-8", errors="ignore").strip()
                    log_lines.append(f"[Attempt {attempt_idx} • exit={proc.returncode}] {cmd_str}")
                    if out_s:
                        log_lines.append(out_s[:2500])
                    if err_s:
                        log_lines.append(err_s[:2500])
                    if proc.returncode == 0 and out_file.is_file() and out_file.stat().st_size > 200:
                        real_sliced = True
                        break
                except Exception as exc:
                    log_lines.append(f"[Attempt {attempt_idx} exception] {exc}")

    # Parse real G-code + estimates if OrcaSlicer succeeded, else graceful preview fallback
    if real_sliced:
        meta = parse_sliced_metadata(out_file)
        gcode_text = extract_gcode_from_file(out_file)
        toolpath = parse_gcode_toolpath_layers(gcode_text)
        if not meta["total_layers"] and toolpath["layers"]:
            meta["total_layers"] = len(toolpath["layers"])
        est_min = meta["estimated_time_min"] or max(10, int(round(len(toolpath["layers"]) * 0.6)))
        est_g = meta["estimated_material_g"] or round(max(5.0, (bx * by * bz) / 1000.0 * 0.35), 1)
        est_m = meta["estimated_filament_m"] or round(est_g / 2.98, 2)
    else:
        vol_cm3 = max(8.0, (bx * by * bz) / 1000.0 * 0.30)
        fill_factor = 0.42 + (infill_density / 100.0) * 0.72 + (wall_loops - 2) * 0.06
        est_g = round(vol_cm3 * 1.24 * fill_factor, 1)
        est_min = max(12, int(round(est_g * 1.3 * (0.20 / max(0.08, layer_height)) + 6)))
        est_m = round(est_g / 2.98, 2)
        toolpath = _build_simulated_toolpath(bx, by, bz, bed_x, bed_y, layer_height, infill_density)
        with zipfile.ZipFile(out_file, "w") as zf:
            zf.writestr(
                "Metadata/slice_info.json",
                json.dumps(
                    {
                        "slicer": "OrcaSlicer Studio (Fallback Preview)",
                        "layer_height": layer_height,
                        "infill_density": infill_density,
                        "prediction": est_min * 60,
                        "weight": est_g,
                    },
                    indent=2,
                ),
            )
        log_lines.append("[Info] Generated fallback toolpath preview (check OrcaSlicer profile/path above).")

    cost_usd = estimate_material_cost(material, est_g)
    result = {
        "slice_id": slice_id,
        "part_name": part_name,
        "sliced_file_path": str(out_file),
        "source_file_path": str(input_path),
        "printer_id": (printer or {}).get("id"),
        "printer_name": (printer or {}).get("name") or "Target FDM Printer",
        "material": material,
        "color": str(params.get("color") or "Black"),
        "layer_height": layer_height,
        "infill_density": infill_density,
        "infill_pattern": infill_pattern,
        "wall_loops": wall_loops,
        "enable_support": enable_support,
        "support_type": support_type,
        "brim_type": brim_type,
        "nozzle_temp": nozzle_temp,
        "bed_temp": bed_temp,
        "estimated_time_min": est_min,
        "estimated_material_g": est_g,
        "estimated_filament_m": est_m,
        "estimated_cost_usd": cost_usd,
        "total_layers": len(toolpath["layers"]),
        "total_segments": toolpath["total_segments"],
        "real_orca_slice": real_sliced,
        "command_str": cmd_str,
        "log": "\n".join(log_lines),
        "created_at": utc_now_iso(),
        "toolpath": toolpath,
    }
    _SLICE_RESULTS[slice_id] = result
    # Keep memory bounded (last 20 studio slices)
    if len(_SLICE_RESULTS) > 20:
        oldest = next(iter(_SLICE_RESULTS))
        _SLICE_RESULTS.pop(oldest, None)
    return result


def get_slice_result(slice_id: str) -> dict[str, Any] | None:
    return _SLICE_RESULTS.get(slice_id)


def launch_desktop_orcaslicer(
    model_path: Path | None = None,
    job_id: str | None = None,
    part_name: str = "",
    printer_id: str | None = None,
) -> dict[str, Any]:
    """Open local Desktop OrcaSlicer with the STL/3MF preloaded and register a Watch Folder session."""
    orca_exe, _ = get_orca_paths()
    if not orca_exe.exists():
        raise FileNotFoundError(f"OrcaSlicer not found at {orca_exe}")

    args = [str(orca_exe)]
    if model_path and model_path.is_file():
        args.append(str(model_path))

    creationflags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(
        subprocess, "CREATE_NEW_PROCESS_GROUP", 0
    )
    subprocess.Popen(args, creationflags=creationflags)

    session = {
        "session_id": f"DESK-{uuid.uuid4().hex[:6].upper()}",
        "job_id": job_id,
        "part_name": part_name or (model_path.name if model_path else "Desktop Project"),
        "printer_id": printer_id,
        "launched_at": utc_now_iso(),
    }
    _DESKTOP_SESSIONS.insert(0, session)
    del _DESKTOP_SESSIONS[10:]
    return {
        "ok": True,
        "session": session,
        "watch_dir": str(WATCH_DIR),
        "message": f"Launched Desktop OrcaSlicer. Export your .gcode.3mf to {WATCH_DIR} to auto-import into Additiv3 OS!",
    }


def open_watch_folder_explorer() -> dict[str, Any]:
    WATCH_DIR.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        subprocess.Popen(["explorer.exe", str(WATCH_DIR)])
    return {"ok": True, "watch_dir": str(WATCH_DIR)}


def list_watch_folder_exports() -> dict[str, Any]:
    """Scan backend/data/orca_watch for sliced .gcode.3mf / .3mf / .gcode files exported from Desktop OrcaSlicer."""
    WATCH_DIR.mkdir(parents=True, exist_ok=True)
    items: list[dict[str, Any]] = []
    valid_exts = {".3mf", ".gcode"}
    files = sorted(
        [p for p in WATCH_DIR.iterdir() if p.is_file() and p.suffix.lower() in valid_exts],
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for f in files[:30]:
        meta = parse_sliced_metadata(f)
        est_g = meta["estimated_material_g"]
        items.append(
            {
                "filename": f.name,
                "path": str(f),
                "size_kb": round(f.stat().st_size / 1024.0, 1),
                "modified_ts": f.stat().st_mtime,
                "estimated_time_min": meta["estimated_time_min"],
                "estimated_material_g": est_g,
                "estimated_filament_m": meta["estimated_filament_m"],
                "estimated_cost_usd": estimate_material_cost("PLA", est_g) if est_g else 0.0,
                "total_layers": meta["total_layers"],
                "has_thumbnail": meta["has_thumbnail"],
                "is_sliced_gcode": f.name.lower().endswith(".gcode.3mf")
                or f.suffix.lower() == ".gcode"
                or meta["total_layers"] > 0,
            }
        )
    return {
        "watch_dir": str(WATCH_DIR),
        "files": items,
        "recent_sessions": _DESKTOP_SESSIONS[:5],
    }
