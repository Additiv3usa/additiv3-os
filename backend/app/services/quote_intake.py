from __future__ import annotations

import asyncio
import json
import random
import uuid
from pathlib import Path
from typing import Any

import httpx

from ..config import UPLOADS_DIR
from ..database import db_session, get_all_settings, log_activity, utc_now_iso
from ..models import JobCreate
from .dispatcher import compute_next_queue_position, slice_job
from .fleet_manager import fleet_manager


DEMO_QUOTES: list[dict[str, Any]] = [
    {
        "customer_name": "Apex Robotics",
        "part_name": "LiDAR_Sensor_Mount_v4.stl",
        "process": "FDM",
        "material": "PA-CF",
        "color": "Black",
        "detail_level": "fine",
        "infill_density": 40,
        "quantity": 2,
        "part_x_mm": 110,
        "part_y_mm": 85,
        "part_z_mm": 55,
        "priority_tier": "urgent",
    },
    {
        "customer_name": "Veridian MedTech",
        "part_name": "Microfluidic_Manifold_RevB.stl",
        "process": "SLA",
        "material": "Clear V5",
        "color": "Clear",
        "detail_level": "fine",
        "infill_density": 100,
        "quantity": 4,
        "part_x_mm": 64,
        "part_y_mm": 42,
        "part_z_mm": 28,
        "priority_tier": "high",
    },
    {
        "customer_name": "Northstar Drones",
        "part_name": "Gimbal_Housing_Upper.3mf",
        "process": "FDM",
        "material": "PLA",
        "color": "Black",
        "detail_level": "standard",
        "infill_density": 25,
        "quantity": 6,
        "part_x_mm": 92,
        "part_y_mm": 74,
        "part_z_mm": 40,
        "priority_tier": "normal",
    },
    {
        "customer_name": "Kestrel Aerospace",
        "part_name": "Avionics_Duct_Large.step",
        "process": "FDM",
        "material": "ASA",
        "color": "Grey",
        "detail_level": "standard",
        "infill_density": 30,
        "quantity": 1,
        "part_x_mm": 310,
        "part_y_mm": 280,
        "part_z_mm": 190,
        "priority_tier": "high",
    },
    {
        "customer_name": "Helios Industrial",
        "part_name": "Precision_Gear_Fixture.stl",
        "process": "SLA",
        "material": "Grey V5",
        "color": "Grey",
        "detail_level": "standard",
        "infill_density": 100,
        "quantity": 3,
        "part_x_mm": 78,
        "part_y_mm": 78,
        "part_z_mm": 35,
        "priority_tier": "normal",
    },
    {
        "customer_name": "Solstice Audio",
        "part_name": "Enclosure_Bezel_White.stl",
        "process": "FDM",
        "material": "PLA",
        "color": "White",
        "detail_level": "fine",
        "infill_density": 20,
        "quantity": 5,
        "part_x_mm": 140,
        "part_y_mm": 90,
        "part_z_mm": 25,
        "priority_tier": "normal",
    },
    {
        "customer_name": "Redline Motorsport",
        "part_name": "Brake_Sensor_Bracket.stl",
        "process": "FDM",
        "material": "ABS",
        "color": "Black",
        "detail_level": "standard",
        "infill_density": 50,
        "quantity": 2,
        "part_x_mm": 120,
        "part_y_mm": 65,
        "part_z_mm": 48,
        "priority_tier": "urgent",
    },
]


async def _download_remote_file(url: str, job_id: str, fallback_name: str) -> str:
    if not url:
        return ""
    try:
        ext = Path(url.split("?")[0]).suffix or Path(fallback_name).suffix or ".stl"
        dest = UPLOADS_DIR / f"{job_id}{ext}"
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            dest.write_bytes(resp.content)
        return str(dest)
    except Exception as exc:
        log_activity(f"Could not download CAD file from {url}: {exc}", category="quote", level="warn")
        return ""


async def create_job_record(payload: JobCreate) -> dict[str, Any]:
    job_id = f"JOB-{uuid.uuid4().hex[:8].upper()}"
    now = utc_now_iso()
    q_pos = compute_next_queue_position(payload.priority_tier)
    file_path = payload.file_path
    if not file_path and payload.file_url:
        file_path = await _download_remote_file(payload.file_url, job_id, payload.part_name)

    material_unit = "mL" if payload.process == "SLA" else "g"
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO jobs (
                id, external_quote_id, source, customer_name, part_name,
                file_path, file_url, process, material, color,
                detail_level, infill_density, quantity,
                part_x_mm, part_y_mm, part_z_mm,
                priority_tier, queue_position, preferred_printer_id,
                status, material_unit, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_slice', ?, ?, ?, ?)
            """,
            (
                job_id,
                payload.external_quote_id,
                payload.source,
                payload.customer_name,
                payload.part_name,
                file_path,
                payload.file_url,
                payload.process,
                payload.material,
                payload.color,
                payload.detail_level,
                payload.infill_density,
                payload.quantity,
                payload.part_x_mm,
                payload.part_y_mm,
                payload.part_z_mm,
                payload.priority_tier,
                q_pos,
                payload.preferred_printer_id,
                material_unit,
                payload.notes,
                now,
                now,
            ),
        )
        row = dict(conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone())

    log_activity(
        f"New {payload.process} quote '{payload.part_name}' from {payload.customer_name} "
        f"({payload.material} / {payload.color}, {payload.detail_level}, {payload.infill_density}% infill).",
        category="quote",
        level="info",
    )
    await fleet_manager.broadcast_snapshot()

    settings = get_all_settings()
    if payload.auto_slice and settings.get("auto_slice_incoming_quotes", "true").lower() == "true":
        asyncio.create_task(slice_job(job_id))

    return row


def _normalize_external_quote(raw: dict[str, Any], field_map: dict[str, str]) -> JobCreate:
    def get_f(key: str, default: Any = "") -> Any:
        mapped = field_map.get(key, key)
        return raw.get(mapped, raw.get(key, default))

    proc_raw = str(get_f("process", "FDM")).strip().upper()
    process = "SLA" if "SLA" in proc_raw or "RESIN" in proc_raw else "FDM"

    detail_raw = str(get_f("detail_level", "standard")).strip().lower()
    if detail_raw not in ("draft", "standard", "fine", "ultra"):
        detail_raw = "standard"

    prio_raw = str(get_f("priority", "normal")).strip().lower()
    if prio_raw not in ("urgent", "high", "normal", "low"):
        prio_raw = "normal"

    try:
        infill = max(0, min(100, int(str(get_f("infill_density", 20)).replace("%", "").strip())))
    except Exception:
        infill = 20

    try:
        qty = max(1, int(get_f("quantity", 1)))
    except Exception:
        qty = 1

    ext_id = str(get_f("id", "")).strip()
    return JobCreate(
        external_quote_id=ext_id,
        source="website",
        customer_name=str(get_f("customer_name", "Website Customer")),
        part_name=str(get_f("part_name", f"Quote_{ext_id or 'part'}.stl")),
        file_url=str(get_f("file_url", "")),
        process=process,  # type: ignore[arg-type]
        material=str(get_f("material", "Grey V5" if process == "SLA" else "PLA")),
        color=str(get_f("color", "Grey" if process == "SLA" else "Black")),
        detail_level=detail_raw,  # type: ignore[arg-type]
        infill_density=infill,
        quantity=qty,
        priority_tier=prio_raw,  # type: ignore[arg-type]
        notes=str(raw.get("notes", "")),
        auto_slice=True,
    )


async def sync_quotes_from_website() -> dict[str, Any]:
    """Poll the user's configured Website Admin Dashboard REST API for approved quotes."""
    settings = get_all_settings()
    api_url = settings.get("website_api_url", "").strip()
    if not api_url:
        return {"imported": 0, "skipped": 0, "message": "Website Admin Dashboard API URL is not configured in Settings."}

    headers: dict[str, str] = {}
    auth_header = settings.get("website_auth_header", "Authorization").strip()
    auth_token = settings.get("website_auth_token", "").strip()
    if auth_header and auth_token:
        headers[auth_header] = auth_token

    try:
        field_map = json.loads(settings.get("website_field_map") or "{}")
    except Exception:
        field_map = {}

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(api_url, headers=headers)
            resp.raise_for_status()
            payload = resp.json()
    except Exception as exc:
        log_activity(f"Website quote sync failed: {exc}", category="quote", level="error")
        return {"imported": 0, "skipped": 0, "message": f"Failed to reach {api_url}: {exc}"}

    items = payload if isinstance(payload, list) else payload.get("quotes") or payload.get("orders") or payload.get("data") or []
    imported = 0
    skipped = 0

    with db_session() as conn:
        existing_ids = {
            r["external_quote_id"]
            for r in conn.execute("SELECT external_quote_id FROM jobs WHERE external_quote_id != ''").fetchall()
        }

    for raw in items:
        if not isinstance(raw, dict):
            continue
        jc = _normalize_external_quote(raw, field_map)
        if jc.external_quote_id and jc.external_quote_id in existing_ids:
            skipped += 1
            continue
        await create_job_record(jc)
        if jc.external_quote_id:
            existing_ids.add(jc.external_quote_id)
        imported += 1

    msg = f"Synced website dashboard: {imported} imported, {skipped} already present."
    log_activity(msg, category="quote", level="info")
    return {"imported": imported, "skipped": skipped, "message": msg}


async def simulate_website_quote() -> dict[str, Any]:
    """Generate a realistic incoming website quote to test auto-slicing & fleet dispatch."""
    sample = dict(random.choice(DEMO_QUOTES))
    quote_num = f"WEB-{random.randint(1040, 9999)}"
    jc = JobCreate(
        external_quote_id=quote_num,
        source="website_sim",
        auto_slice=True,
        **sample,
    )
    return await create_job_record(jc)


class WebsitePoller:
    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None
        self._running = False

    def start(self) -> None:
        if self._task and not self._task.done():
            return
        self._running = True
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _loop(self) -> None:
        while self._running:
            settings = get_all_settings()
            interval = max(15, int(settings.get("website_poll_interval_sec") or 60))
            if settings.get("website_sync_enabled", "false").lower() == "true" and settings.get("website_api_url"):
                await sync_quotes_from_website()
            await asyncio.sleep(interval)


website_poller = WebsitePoller()
