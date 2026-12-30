from __future__ import annotations

import uuid
import zipfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel

from ..config import UPLOADS_DIR
from ..database import db_session, log_activity, utc_now_iso
from ..models import JobCreate, JobOut, JobReorderRequest, JobUpdate, row_to_job
from ..services.dispatcher import (
    compute_next_queue_position,
    rank_printers_for_job,
    run_auto_dispatch,
    slice_job,
)
from ..services.fleet_manager import fleet_manager
from ..services.quote_intake import create_job_record

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


class DispatchRequest(BaseModel):
    printer_id: str | None = None


def _get_printer_map() -> dict[str, str]:
    with db_session() as conn:
        return {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}


@router.get("", response_model=list[JobOut])
async def list_jobs() -> list[JobOut]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM jobs ORDER BY CASE status "
            "WHEN 'printing' THEN 1 WHEN 'paused' THEN 2 WHEN 'slicing' THEN 3 "
            "WHEN 'pending_slice' THEN 4 WHEN 'queued' THEN 5 "
            "WHEN 'completed' THEN 6 ELSE 7 END, queue_position ASC, created_at ASC"
        ).fetchall()
    p_map = _get_printer_map()
    return [row_to_job(r, p_map) for r in rows]


@router.post("", response_model=JobOut)
async def create_job(body: JobCreate) -> JobOut:
    row = await create_job_record(body)
    return row_to_job(row, _get_printer_map())


@router.post("/upload", response_model=JobOut)
async def upload_job(
    part_name: str = Form(...),
    customer_name: str = Form("Direct Customer"),
    process: str = Form("FDM"),
    material: str = Form("PLA"),
    color: str = Form("Black"),
    detail_level: str = Form("standard"),
    infill_density: int = Form(20),
    quantity: int = Form(1),
    part_x_mm: int = Form(0),
    part_y_mm: int = Form(0),
    part_z_mm: int = Form(0),
    priority_tier: str = Form("normal"),
    preferred_printer_id: str = Form(""),
    notes: str = Form(""),
    auto_slice: bool = Form(True),
    file: UploadFile | None = File(None),
) -> JobOut:
    saved_path = ""
    final_part_name = part_name.strip()
    if file and file.filename:
        ext = Path(file.filename).suffix or ".stl"
        dest = UPLOADS_DIR / f"{uuid.uuid4().hex[:10]}_{Path(file.filename).stem}{ext}"
        content = await file.read()
        dest.write_bytes(content)
        saved_path = str(dest)
        if not final_part_name:
            final_part_name = file.filename

    jc = JobCreate(
        source="manual",
        customer_name=customer_name,
        part_name=final_part_name or "Untitled_Part.stl",
        file_path=saved_path,
        process="SLA" if process.upper() == "SLA" else "FDM",
        material=material,
        color=color,
        detail_level=detail_level if detail_level in ("draft", "standard", "fine", "ultra") else "standard",  # type: ignore[arg-type]
        infill_density=max(0, min(100, infill_density)),
        quantity=max(1, quantity),
        part_x_mm=max(0, part_x_mm),
        part_y_mm=max(0, part_y_mm),
        part_z_mm=max(0, part_z_mm),
        priority_tier=priority_tier if priority_tier in ("urgent", "high", "normal", "low") else "normal",  # type: ignore[arg-type]
        preferred_printer_id=preferred_printer_id or None,
        notes=notes,
        auto_slice=auto_slice,
    )
    row = await create_job_record(jc)
    return row_to_job(row, _get_printer_map())


@router.patch("/reorder")
async def reorder_jobs(body: JobReorderRequest) -> dict[str, Any]:
    """Update exact queue priority positions from the operator's priority list."""
    now = utc_now_iso()
    with db_session() as conn:
        for idx, job_id in enumerate(body.ordered_job_ids, start=1):
            conn.execute(
                "UPDATE jobs SET queue_position = ?, updated_at = ? WHERE id = ?",
                (idx * 10, now, job_id),
            )
    log_activity(f"Updated production queue priority order ({len(body.ordered_job_ids)} jobs).", category="queue")
    await fleet_manager.broadcast_snapshot()
    return {"ok": True, "count": len(body.ordered_job_ids)}


@router.post("/auto-dispatch")
async def trigger_auto_dispatch() -> dict[str, Any]:
    dispatched = await run_auto_dispatch()
    return {"ok": True, "dispatched": dispatched, "count": len(dispatched)}


@router.patch("/{job_id}", response_model=JobOut)
async def update_job(job_id: str, body: JobUpdate) -> JobOut:
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Job not found")

    data = body.model_dump(exclude_unset=True)
    updates: list[str] = []
    params: list[Any] = []
    for k in ("priority_tier", "preferred_printer_id", "material", "color", "detail_level", "infill_density", "notes"):
        if k in data:
            updates.append(f"{k} = ?")
            params.append(data[k] if data[k] != "" else None)
    if "priority_tier" in data and data["priority_tier"]:
        updates.append("queue_position = ?")
        params.append(compute_next_queue_position(data["priority_tier"]))

    if updates:
        updates.append("updated_at = ?")
        params.append(utc_now_iso())
        params.append(job_id)
        with db_session() as conn:
            conn.execute(f"UPDATE jobs SET {', '.join(updates)} WHERE id = ?", params)

    with db_session() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    await fleet_manager.broadcast_snapshot()
    return row_to_job(row, _get_printer_map())


@router.delete("/{job_id}")
async def delete_job(job_id: str) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Job not found")
        if row["status"] == "printing":
            raise HTTPException(status_code=400, detail="Cancel the active print on the printer before deleting")
        conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
    log_activity(f"Removed job '{row['part_name']}' ({job_id}) from queue.", category="queue")
    await fleet_manager.broadcast_snapshot()
    return {"ok": True}


@router.post("/{job_id}/slice")
async def trigger_slice(job_id: str) -> dict[str, Any]:
    ok, msg = await slice_job(job_id)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg}


@router.get("/{job_id}/matches")
async def get_job_matches(job_id: str) -> list[dict[str, Any]]:
    with db_session() as conn:
        j_row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not j_row:
            raise HTTPException(status_code=404, detail="Job not found")
        p_rows = conn.execute("SELECT * FROM printers WHERE enabled = 1").fetchall()
    ranked = rank_printers_for_job(dict(j_row), [dict(r) for r in p_rows], only_idle=False)
    return [
        {
            "printer_id": c.printer["id"],
            "printer_name": c.printer["name"],
            "model": c.printer["model"],
            "status": c.printer["status"],
            "loaded_material": c.printer["loaded_material"],
            "loaded_color": c.printer["loaded_color"],
            "score": c.score,
            "exact_material": c.exact_material,
            "exact_color": c.exact_color,
            "reasons": c.reasons,
        }
        for c in ranked
    ]


@router.post("/{job_id}/dispatch")
async def dispatch_job(job_id: str, body: DispatchRequest) -> dict[str, Any]:
    with db_session() as conn:
        j_row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not j_row:
            raise HTTPException(status_code=404, detail="Job not found")
        job = dict(j_row)
        p_rows = conn.execute("SELECT * FROM printers WHERE enabled = 1").fetchall()

    if job["status"] == "pending_slice":
        ok_s, msg_s = await slice_job(job_id)
        if not ok_s:
            raise HTTPException(status_code=400, detail=f"Auto-slice failed: {msg_s}")

    printer_id = body.printer_id
    if not printer_id:
        ranked = rank_printers_for_job(job, [dict(r) for r in p_rows], only_idle=True)
        if not ranked:
            raise HTTPException(
                status_code=409,
                detail=f"No idle compatible {job['process']} printer available right now — job stays queued.",
            )
        printer_id = ranked[0].printer["id"]

    ok, msg = await fleet_manager.start_job_on_printer(printer_id, job_id)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "printer_id": printer_id, "message": msg}


@router.get("/{job_id}/preview")
async def get_job_plate_preview(job_id: str) -> Response:
    """Serve SLA PreForm screenshot PNG or extract Metadata/plate_1.png from a sliced .3mf archive."""
    from ..config import SLICED_DIR

    sla_png = SLICED_DIR / f"{job_id}_preview.png"
    if sla_png.is_file():
        return Response(content=sla_png.read_bytes(), media_type="image/png")

    with db_session() as conn:
        row = conn.execute("SELECT sliced_file_path, file_path FROM jobs WHERE id = ?", (job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Job not found")
    for candidate in (row["sliced_file_path"], row["file_path"]):
        if not candidate:
            continue
        p = Path(candidate)
        if p.is_file() and p.suffix.lower() == ".3mf":
            try:
                with zipfile.ZipFile(p, "r") as zf:
                    for name in ("Metadata/plate_1.png", "Metadata/thumbnail.png", "Auxiliaries/.thumbnails/thumbnail_300x300.png"):
                        if name in zf.namelist():
                            return Response(content=zf.read(name), media_type="image/png")
                    for name in zf.namelist():
                        if name.lower().endswith(".png"):
                            return Response(content=zf.read(name), media_type="image/png")
            except Exception:
                pass
    raise HTTPException(status_code=404, detail="No plate preview image embedded in job file")
