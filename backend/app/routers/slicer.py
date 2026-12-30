from __future__ import annotations

import shutil
import uuid
import zipfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..config import SLICED_DIR, SLICER_MODELS_DIR, WATCH_DIR
from ..database import db_session, log_activity, utc_now_iso
from ..models import row_to_job
from ..services.dispatcher import compute_next_queue_position
from ..services.fleet_manager import fleet_manager
from ..services.orca_studio import (
    compute_stl_bounds,
    discover_orca_profiles,
    extract_gcode_from_file,
    get_slice_result,
    launch_desktop_orcaslicer,
    list_watch_folder_exports,
    open_watch_folder_explorer,
    parse_gcode_toolpath_layers,
    parse_sliced_metadata,
    run_studio_slice,
)

router = APIRouter(prefix="/api/slicer", tags=["slicer"])


class LaunchDesktopRequest(BaseModel):
    model_id: str | None = None
    job_id: str | None = None
    printer_id: str | None = None


class CommitSliceRequest(BaseModel):
    slice_id: str | None = None
    watch_filename: str | None = None
    action: str = "add_to_queue"  # "print_now" | "add_to_queue" | "attach_to_job"
    printer_id: str | None = None
    attach_job_id: str | None = None
    customer_name: str = "Studio Direct"
    part_name: str = "Sliced_Part"
    material: str = "PLA"
    color: str = "Black"
    detail_level: str = "standard"
    infill_density: int = 20
    quantity: int = 1
    priority_tier: str = "normal"
    notes: str = ""


def _resolve_model_path(model_id: str) -> Path | None:
    safe = Path(model_id).name
    for p in SLICER_MODELS_DIR.iterdir():
        if p.name == safe or p.stem.startswith(f"{safe}_"):
            return p
    return None


@router.get("/profiles")
async def get_orca_profiles() -> dict[str, Any]:
    """Return OrcaSlicer status + real machine, process, and filament profiles."""
    return discover_orca_profiles()


@router.post("/upload")
async def upload_slicer_model(file: UploadFile = File(...)) -> dict[str, Any]:
    """Upload STL, 3MF, or OBJ into the Slicer Studio workspace."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Filename is required")
    ext = Path(file.filename).suffix.lower()
    if ext not in (".stl", ".3mf", ".obj"):
        raise HTTPException(status_code=400, detail="Supported 3D formats: .stl, .3mf, .obj")
    model_id = f"mdl-{uuid.uuid4().hex[:8]}"
    safe_stem = "".join(c if c.isalnum() or c in "-_" else "_" for c in Path(file.filename).stem)[:48] or "model"
    dest = SLICER_MODELS_DIR / f"{model_id}_{safe_stem}{ext}"
    content = await file.read()
    dest.write_bytes(content)

    bx, by, bz = compute_stl_bounds(dest) if ext == ".stl" else (0.0, 0.0, 0.0)
    return {
        "model_id": model_id,
        "filename": file.filename,
        "stored_name": dest.name,
        "ext": ext,
        "size_kb": round(len(content) / 1024.0, 1),
        "bounds_mm": {"x": bx, "y": by, "z": bz},
        "download_url": f"/api/slicer/models/{dest.name}",
    }


@router.get("/models/{stored_name}")
async def serve_slicer_model(stored_name: str) -> FileResponse:
    target = SLICER_MODELS_DIR / Path(stored_name).name
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Model file not found")
    return FileResponse(str(target), filename=target.name)


@router.post("/slice")
async def studio_slice_plate(
    file: UploadFile | None = File(None),
    model_id: str = Form(""),
    part_name: str = Form("Build_Plate.stl"),
    printer_id: str = Form(""),
    machine_profile_path: str = Form(""),
    process_profile_path: str = Form(""),
    filament_profile_path: str = Form(""),
    material: str = Form("PLA"),
    color: str = Form("Black"),
    layer_height: float = Form(0.20),
    infill_density: int = Form(20),
    infill_pattern: str = Form("gyroid"),
    wall_loops: int = Form(2),
    enable_support: bool = Form(False),
    support_type: str = Form("tree(auto)"),
    brim_type: str = Form("no_brim"),
    nozzle_temp: int = Form(220),
    bed_temp: int = Form(60),
    auto_orient: bool = Form(False),
    auto_arrange: bool = Form(False),
) -> dict[str, Any]:
    """Slice the current 3D build plate with real OrcaSlicer CLI and return estimates + toolpath metadata."""
    input_path: Path | None = None
    if file and file.filename:
        ext = Path(file.filename).suffix.lower() or ".stl"
        tmp_name = f"plate-{uuid.uuid4().hex[:8]}{ext}"
        input_path = SLICER_MODELS_DIR / tmp_name
        input_path.write_bytes(await file.read())
    elif model_id:
        input_path = _resolve_model_path(model_id)

    if not input_path or not input_path.is_file():
        raise HTTPException(status_code=400, detail="Upload or load a 3D model (.stl/.3mf/.obj) before slicing")

    printer: dict[str, Any] | None = None
    if printer_id:
        with db_session() as conn:
            row = conn.execute("SELECT * FROM printers WHERE id = ?", (printer_id,)).fetchone()
            if row:
                printer = dict(row)

    result = await run_studio_slice(
        input_path=input_path,
        part_name=part_name,
        printer=printer,
        params={
            "machine_profile_path": machine_profile_path,
            "process_profile_path": process_profile_path,
            "filament_profile_path": filament_profile_path,
            "material": material,
            "color": color,
            "layer_height": layer_height,
            "infill_density": max(0, min(100, infill_density)),
            "infill_pattern": infill_pattern,
            "wall_loops": max(1, min(12, wall_loops)),
            "enable_support": enable_support,
            "support_type": support_type,
            "brim_type": brim_type,
            "nozzle_temp": max(160, min(350, nozzle_temp)),
            "bed_temp": max(0, min(130, bed_temp)),
            "auto_orient": auto_orient,
            "auto_arrange": auto_arrange,
        },
    )

    log_activity(
        f"OrcaSlicer Studio sliced '{part_name}' ({material} {color}, {layer_height:.2f}mm, {infill_density}% infill) → {result['estimated_time_min']}m / {result['estimated_material_g']}g",
        category="slicer",
        level="success" if result["real_orca_slice"] else "info",
    )

    # Return summary without giant toolpath payload; frontend fetches /toolpath immediately
    summary = {k: v for k, v in result.items() if k != "toolpath"}
    return summary


@router.get("/result/{slice_id}/toolpath")
async def get_slice_toolpath(slice_id: str) -> dict[str, Any]:
    """Return parsed layer-by-layer 3D G-code toolpath segments for Three.js visualization."""
    res = get_slice_result(slice_id)
    if not res:
        raise HTTPException(status_code=404, detail="Slice result expired or not found — slice again")
    return res["toolpath"]


@router.get("/result/{slice_id}/download")
async def download_sliced_3mf(slice_id: str) -> FileResponse:
    res = get_slice_result(slice_id)
    if not res or not Path(res["sliced_file_path"]).is_file():
        raise HTTPException(status_code=404, detail="Sliced .gcode.3mf not found")
    p = Path(res["sliced_file_path"])
    return FileResponse(str(p), filename=p.name, media_type="application/octet-stream")


@router.post("/launch-desktop")
async def launch_desktop_orca(body: LaunchDesktopRequest) -> dict[str, Any]:
    """Launch local Desktop OrcaSlicer with the current Studio model or Queue Job file preloaded."""
    model_path: Path | None = None
    part_name = ""
    if body.job_id:
        with db_session() as conn:
            row = conn.execute("SELECT part_name, file_path, sliced_file_path FROM jobs WHERE id = ?", (body.job_id,)).fetchone()
        if row:
            part_name = row["part_name"]
            for cand in (row["file_path"], row["sliced_file_path"]):
                if cand and Path(cand).is_file():
                    model_path = Path(cand)
                    break
    elif body.model_id:
        model_path = _resolve_model_path(body.model_id)
        if model_path:
            part_name = model_path.name

    try:
        res = launch_desktop_orcaslicer(
            model_path=model_path,
            job_id=body.job_id,
            part_name=part_name,
            printer_id=body.printer_id,
        )
        log_activity(f"Opened '{part_name or 'project'}' in local Desktop OrcaSlicer.", category="slicer")
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to launch OrcaSlicer: {exc}") from exc


@router.post("/open-watch-folder")
async def open_watch_folder() -> dict[str, Any]:
    return open_watch_folder_explorer()


@router.get("/watch")
async def get_watch_folder() -> dict[str, Any]:
    return list_watch_folder_exports()


@router.get("/watch/{filename}/toolpath")
async def get_watch_file_toolpath(filename: str) -> dict[str, Any]:
    target = WATCH_DIR / Path(filename).name
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Watch folder file not found")
    gcode = extract_gcode_from_file(target)
    if not gcode:
        raise HTTPException(status_code=400, detail="No embedded G-code found in this file — export as .gcode.3mf or .gcode from OrcaSlicer")
    return parse_gcode_toolpath_layers(gcode)


@router.get("/watch/{filename}/thumbnail")
async def get_watch_file_thumbnail(filename: str) -> Response:
    target = WATCH_DIR / Path(filename).name
    if not target.is_file() or target.suffix.lower() != ".3mf":
        raise HTTPException(status_code=404, detail="Thumbnail not available")
    try:
        with zipfile.ZipFile(target, "r") as zf:
            for cand in ("Metadata/plate_1.png", "Metadata/thumbnail.png"):
                if cand in zf.namelist():
                    return Response(content=zf.read(cand), media_type="image/png")
            for n in zf.namelist():
                if n.lower().endswith(".png"):
                    return Response(content=zf.read(n), media_type="image/png")
    except Exception:
        pass
    raise HTTPException(status_code=404, detail="No PNG thumbnail inside 3MF")


@router.delete("/watch/{filename}")
async def delete_watch_file(filename: str) -> dict[str, bool]:
    target = WATCH_DIR / Path(filename).name
    if not target.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    target.unlink()
    return {"ok": True}


@router.post("/commit")
async def commit_sliced_job(body: CommitSliceRequest) -> dict[str, Any]:
    """Send a Studio-sliced file or Watch Folder export straight to a printer or the Priority Queue."""
    now = utc_now_iso()
    sliced_path: Path | None = None
    source_path = ""
    est_min = 30
    est_g = 25.0
    slicer_label = "OrcaSlicer Studio"
    slicer_log = ""
    part_name = body.part_name.strip() or "Sliced_Part"
    material = body.material.strip() or "PLA"
    color = body.color.strip() or "Black"
    infill = body.infill_density

    if body.slice_id:
        res = get_slice_result(body.slice_id)
        if not res:
            raise HTTPException(status_code=404, detail="Slice session expired — please re-slice")
        sliced_path = Path(res["sliced_file_path"])
        source_path = res.get("source_file_path", "")
        est_min = int(res["estimated_time_min"] or 30)
        est_g = float(res["estimated_material_g"] or 25.0)
        slicer_label = "OrcaSlicer Studio CLI" if res["real_orca_slice"] else "OrcaSlicer Studio"
        slicer_log = res.get("log", "")
        part_name = body.part_name.strip() or res["part_name"]
        material = body.material.strip() or res["material"]
        color = body.color.strip() or res["color"]
        infill = int(res.get("infill_density", body.infill_density))
    elif body.watch_filename:
        wf = WATCH_DIR / Path(body.watch_filename).name
        if not wf.is_file():
            raise HTTPException(status_code=404, detail="Watch folder file not found")
        # Copy into SLICED_DIR so deleting watch file later never breaks the job
        copied = SLICED_DIR / f"WATCH-{uuid.uuid4().hex[:8]}_{wf.name}"
        shutil.copy2(wf, copied)
        sliced_path = copied
        source_path = str(copied)
        meta = parse_sliced_metadata(copied)
        est_min = meta["estimated_time_min"] or 45
        est_g = meta["estimated_material_g"] or 30.0
        slicer_label = "Desktop OrcaSlicer (Watch Import)"
        slicer_log = f"Imported from Desktop OrcaSlicer Watch Folder: {wf.name}"
        part_name = body.part_name.strip() or wf.name
    else:
        raise HTTPException(status_code=400, detail="Provide slice_id or watch_filename")

    if not sliced_path or not sliced_path.is_file():
        raise HTTPException(status_code=404, detail="Sliced output file missing on disk")

    # Option A: Attach imported Desktop OrcaSlicer export directly onto an existing Queue Job
    if body.action == "attach_to_job" and body.attach_job_id:
        with db_session() as conn:
            existing = conn.execute("SELECT * FROM jobs WHERE id = ?", (body.attach_job_id,)).fetchone()
            if not existing:
                raise HTTPException(status_code=404, detail="Target job not found")
            conn.execute(
                """
                UPDATE jobs
                SET sliced_file_path = ?, slicer_used = ?, slicer_log = ?,
                    estimated_time_min = ?, estimated_material_amount = ?,
                    status = CASE WHEN status IN ('pending_slice', 'slicing', 'failed') THEN 'queued' ELSE status END,
                    updated_at = ?
                WHERE id = ?
                """,
                (str(sliced_path), slicer_label, slicer_log, est_min, est_g, now, body.attach_job_id),
            )
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (body.attach_job_id,)).fetchone()
            p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
        msg = f"Attached Desktop OrcaSlicer file ({est_min}m / {est_g}g) to job {body.attach_job_id}"
        log_activity(msg, category="slicer", level="success")
        await fleet_manager.broadcast_snapshot()
        return {"ok": True, "message": msg, "job": row_to_job(row, p_map).model_dump()}

    # Option B / C: Create a brand-new pre-sliced Queue Job (and optionally Print Now)
    job_id = f"JOB-{uuid.uuid4().hex[:8].upper()}"
    prio = body.priority_tier if body.priority_tier in ("urgent", "high", "normal", "low") else "normal"
    qpos = compute_next_queue_position(prio)
    detail = body.detail_level if body.detail_level in ("draft", "standard", "fine", "ultra") else "standard"

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO jobs (
                id, external_quote_id, source, customer_name, part_name, file_path,
                process, material, color, detail_level, infill_density, quantity,
                part_x_mm, part_y_mm, part_z_mm, priority_tier, queue_position,
                preferred_printer_id, assigned_printer_id, status, slicer_used,
                sliced_file_path, slicer_log, estimated_time_min, estimated_material_amount,
                material_unit, notes, created_at, updated_at
            ) VALUES (?, NULL, 'slicer_studio', ?, ?, ?, 'FDM', ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, NULL, 'queued', ?, ?, ?, ?, ?, 'g', ?, ?, ?)
            """,
            (
                job_id,
                body.customer_name.strip() or "Studio Direct",
                part_name,
                source_path,
                material,
                color,
                detail,
                infill,
                max(1, body.quantity),
                prio,
                qpos,
                body.printer_id or None,
                slicer_label,
                str(sliced_path),
                slicer_log,
                est_min,
                est_g,
                body.notes.strip(),
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}

    if body.action == "print_now":
        if not body.printer_id:
            raise HTTPException(status_code=400, detail="Select a target printer to Print Now")
        ok, disp_msg = await fleet_manager.start_job_on_printer(body.printer_id, job_id)
        if not ok:
            await fleet_manager.broadcast_snapshot()
            raise HTTPException(
                status_code=409,
                detail=f"Job {job_id} was added to the queue, but could not start immediately: {disp_msg}",
            )
        with db_session() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return {"ok": True, "message": disp_msg, "job": row_to_job(row, p_map).model_dump()}

    msg = f"Added pre-sliced job '{part_name}' ({est_min}m / {est_g}g) to Priority Queue"
    log_activity(msg, category="queue", level="success")
    await fleet_manager.broadcast_snapshot()
    return {"ok": True, "message": msg, "job": row_to_job(row, p_map).model_dump()}
