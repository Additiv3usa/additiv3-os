from __future__ import annotations

import json
import re
import uuid
from typing import Any

from fastapi import APIRouter, File, HTTPException, Response, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..config import COVERS_DIR
from ..database import db_session, get_setting, log_activity, utc_now_iso
from ..models import PrinterCreate, PrinterOut, PrinterUpdate, row_to_printer
from ..services.camera_proxy import (
    fetch_live_snapshot,
    get_simulated_frame_svg,
    open_live_camera_stream,
    sanitize_camera_url,
)
from ..services.dispatcher import run_auto_dispatch
from ..services.fleet_manager import fleet_manager
from ..services.printer_catalog import (
    fetch_orca_vendor_models,
    get_merged_catalog,
    sync_orca_github_vendors,
)

router = APIRouter(prefix="/api/printers", tags=["printers"])


class PrinterControlRequest(BaseModel):
    action: str  # pause | resume | cancel | bed_cleared


class PrinterTemperatureRequest(BaseModel):
    nozzle_target: float | None = Field(default=None, ge=0, le=350)
    bed_target: float | None = Field(default=None, ge=0, le=140)
    chamber_target: float | None = Field(default=None, ge=0, le=80)


class PrinterCommandRequest(BaseModel):
    command: str  # chamber_light | speed_profile | set_fan | home | jog | filament
    params: dict[str, Any] = Field(default_factory=dict)


def _is_bambu_port6000_model(model: str) -> bool:
    m = (model or "").strip().upper()
    return "P1" in m or m.startswith("A1")


def _auto_bambu_camera_url(
    adapter_type: str, model: str, ip: str, access_code: str, existing_cam: str
) -> str:
    cam = sanitize_camera_url(existing_cam)
    if adapter_type != "bambu_mqtt":
        return cam
    ip_c = ip.strip().strip("<>")
    code_c = access_code.strip()
    if not ip_c or not code_c:
        return cam
    # P1S / P1P / A1 use native TLS Port 6000 JPEG stream (never port 322 RTSPS)
    if _is_bambu_port6000_model(model):
        is_auto = (
            not cam
            or cam.startswith("bambu6000://")
            or (cam.startswith("rtsps://bblp:") and ":322/streaming/live/1" in cam)
        )
        return f"bambu6000://{ip_c}" if is_auto else cam
    # H2D / P2S / X1 use RTSPS port 322
    is_template = (
        not cam
        or "ACCESS_CODE" in cam
        or "PRINTER_IP" in cam
        or (cam.startswith("rtsps://bblp:") and ":322/streaming/live/1" in cam)
    )
    if is_template:
        return f"rtsps://bblp:{code_c}@{ip_c}:322/streaming/live/1"
    return cam


def _load_printer_with_job(printer_id: str) -> tuple[dict[str, Any], PrinterOut]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM printers WHERE id = ?", (printer_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Printer not found")
        j_map: dict[str, str] = {}
        if row["current_job_id"]:
            j = conn.execute("SELECT id, part_name FROM jobs WHERE id = ?", (row["current_job_id"],)).fetchone()
            if j:
                j_map[j["id"]] = j["part_name"]
        d = dict(row)
        d["current_job_name"] = j_map.get(row["current_job_id"])
        return d, row_to_printer(row, j_map)


@router.get("", response_model=list[PrinterOut])
async def list_printers() -> list[PrinterOut]:
    with db_session() as conn:
        p_rows = conn.execute("SELECT * FROM printers ORDER BY process DESC, brand, name").fetchall()
        j_rows = conn.execute("SELECT id, part_name FROM jobs").fetchall()
    j_map = {r["id"]: r["part_name"] for r in j_rows}
    return [row_to_printer(r, j_map) for r in p_rows]


@router.get("/catalog")
async def get_printer_catalog() -> dict[str, Any]:
    return get_merged_catalog()


@router.post("/catalog/sync")
async def sync_printer_catalog_from_orca() -> dict[str, Any]:
    try:
        return await sync_orca_github_vendors()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"OrcaSlicer GitHub sync failed: {exc}")


@router.get("/catalog/orca/{vendor}")
async def get_orca_vendor_models(vendor: str) -> dict[str, Any]:
    models = await fetch_orca_vendor_models(vendor)
    return {"vendor": vendor, "models": models}


@router.post("", response_model=PrinterOut)
async def create_printer(body: PrinterCreate) -> PrinterOut:
    slug = re.sub(r"[^a-z0-9]+", "-", f"{body.brand}-{body.model}".lower()).strip("-")
    pid = f"{slug[:24]}-{uuid.uuid4().hex[:5]}"
    now = utc_now_iso()

    # Default simulation_mode to current global app_mode if not explicitly specified
    app_mode = get_setting("app_mode", "dev")
    sim_mode = (app_mode != "prod") if body.simulation_mode is None else body.simulation_mode

    default_port = body.port
    if not default_port:
        default_port = (
            8883
            if body.adapter_type == "bambu_mqtt"
            else 44388
            if body.adapter_type == "formlabs_local"
            else 7125
        )

    ams_slots = []
    if body.adapter_type == "bambu_mqtt":
        ams_slots = [{"slot": 1, "material": body.loaded_material, "color": body.loaded_color, "hex": "#18181b"}]

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO printers (
                id, name, brand, model, process, adapter_type,
                simulation_mode, enabled, ip_address, port,
                serial_number, access_code, api_key, camera_url,
                build_x_mm, build_y_mm, build_z_mm, has_heated_chamber,
                supported_materials_json, loaded_material, loaded_color,
                ams_slots_json, status, nozzle_temp, bed_temp,
                chamber_temp, last_seen
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?, 24.0, ?)
            """,
            (
                pid,
                body.name.strip() or f"{body.brand} {body.model}",
                body.brand.strip(),
                body.model.strip(),
                body.process,
                body.adapter_type,
                1 if sim_mode else 0,
                body.ip_address.strip().strip("<>"),
                default_port,
                body.serial_number.strip().upper(),
                body.access_code.strip(),
                body.api_key.strip(),
                _auto_bambu_camera_url(
                    body.adapter_type,
                    body.model,
                    body.ip_address,
                    body.access_code,
                    body.camera_url,
                ),
                body.build_x_mm,
                body.build_y_mm,
                body.build_z_mm,
                1 if body.has_heated_chamber else 0,
                json.dumps(body.supported_materials or (["Grey V5"] if body.process == "SLA" else ["PLA", "PETG"])),
                body.loaded_material.strip() or ("Grey V5" if body.process == "SLA" else "PLA"),
                body.loaded_color.strip() or ("Grey" if body.process == "SLA" else "Black"),
                json.dumps(ams_slots),
                0.0 if body.process == "SLA" else 25.0,
                0.0 if body.process == "SLA" else 24.0,
                now,
            ),
        )

    _, created = _load_printer_with_job(pid)
    log_activity(
        f"Added new {created.process} printer '{created.name}' ({created.brand} {created.model} via {created.adapter_type}).",
        category="printer",
        level="success",
    )
    await fleet_manager.broadcast_snapshot()
    return created


@router.delete("/{printer_id}")
async def delete_printer(printer_id: str) -> dict[str, Any]:
    printer, _ = _load_printer_with_job(printer_id)
    if printer["status"] == "printing":
        raise HTTPException(
            status_code=400, detail="Cancel or finish the active print before deleting this printer"
        )
    with db_session() as conn:
        conn.execute("UPDATE jobs SET preferred_printer_id = NULL WHERE preferred_printer_id = ?", (printer_id,))
        conn.execute("UPDATE jobs SET assigned_printer_id = NULL WHERE assigned_printer_id = ?", (printer_id,))
        conn.execute("DELETE FROM printers WHERE id = ?", (printer_id,))
    log_activity(f"Removed printer '{printer['name']}' from fleet.", category="printer", level="warn")
    await fleet_manager.broadcast_snapshot()
    return {"ok": True, "message": f"Deleted {printer['name']}"}


@router.get("/{printer_id}", response_model=PrinterOut)
async def get_printer(printer_id: str) -> PrinterOut:
    _, out = _load_printer_with_job(printer_id)
    return out


@router.patch("/{printer_id}", response_model=PrinterOut)
async def update_printer(printer_id: str, body: PrinterUpdate) -> PrinterOut:
    existing_printer, _ = _load_printer_with_job(printer_id)
    updates: list[str] = []
    params: list[Any] = []

    data = body.model_dump(exclude_unset=True)
    # Auto-fill Bambu Lab RTSPS camera URL whenever IP or Access Code is entered/updated
    if existing_printer["adapter_type"] == "bambu_mqtt" and (
        "ip_address" in data or "access_code" in data or "camera_url" in data
    ):
        eff_ip = str(data.get("ip_address") if data.get("ip_address") is not None else existing_printer.get("ip_address") or "")
        eff_code = str(data.get("access_code") if data.get("access_code") is not None else existing_printer.get("access_code") or "")
        eff_cam = str(data.get("camera_url") if data.get("camera_url") is not None else existing_printer.get("camera_url") or "")
        data["camera_url"] = _auto_bambu_camera_url(
            "bambu_mqtt",
            str(existing_printer.get("model") or ""),
            eff_ip,
            eff_code,
            eff_cam,
        )
    field_map = {
        "name": "name",
        "ip_address": "ip_address",
        "port": "port",
        "serial_number": "serial_number",
        "access_code": "access_code",
        "api_key": "api_key",
        "camera_url": "camera_url",
        "loaded_material": "loaded_material",
        "loaded_color": "loaded_color",
    }
    for k, col in field_map.items():
        if k in data and data[k] is not None:
            val = data[k]
            if k == "name" and isinstance(val, str):
                val = val.strip()
                if not val:
                    continue
                if val != (existing_printer.get("name") or "").strip():
                    updates.append("custom_name_locked = ?")
                    params.append(1)
            elif k == "camera_url" and isinstance(val, str):
                val = sanitize_camera_url(val)
            elif k == "serial_number" and isinstance(val, str):
                val = val.strip().upper()
            elif k in ("ip_address", "access_code", "api_key") and isinstance(val, str):
                val = val.strip().strip("<>") if k == "ip_address" else val.strip()
            updates.append(f"{col} = ?")
            params.append(val)

    if "enabled" in data and data["enabled"] is not None:
        updates.append("enabled = ?")
        params.append(1 if data["enabled"] else 0)
    if "simulation_mode" in data and data["simulation_mode"] is not None:
        updates.append("simulation_mode = ?")
        params.append(1 if data["simulation_mode"] else 0)
    if "ams_slots" in data and data["ams_slots"] is not None:
        updates.append("ams_slots_json = ?")
        params.append(json.dumps(data["ams_slots"]))
    if "supported_materials" in data and data["supported_materials"] is not None:
        updates.append("supported_materials_json = ?")
        params.append(json.dumps(data["supported_materials"]))

    if updates:
        updates.append("last_seen = ?")
        params.append(utc_now_iso())
        params.append(printer_id)
        with db_session() as conn:
            conn.execute(f"UPDATE printers SET {', '.join(updates)} WHERE id = ?", params)

    _, updated = _load_printer_with_job(printer_id)
    log_activity(
        f"Updated settings/material for {updated.name} ({updated.loaded_material} / {updated.loaded_color}).",
        category="printer",
    )
    await fleet_manager.broadcast_snapshot()

    # If material changed on an idle printer, check if a queued job now matches!
    if updated.status == "idle" and get_setting("auto_dispatch_enabled", "true").lower() == "true":
        await run_auto_dispatch()
        _, updated = _load_printer_with_job(printer_id)

    return updated


@router.post("/{printer_id}/sync-name")
async def sync_printer_device_name(printer_id: str) -> dict[str, Any]:
    """Pull the live device name from an FDM printer (Bambu SSDP or Moonraker DB) and unlock auto-sync."""
    printer, current_out = _load_printer_with_job(printer_id)
    if printer.get("simulation_mode"):
        return {
            "ok": False,
            "synced": False,
            "device_name": None,
            "message": "Switch to PROD mode to pull the live device name from hardware.",
            "printer": current_out,
        }
    adapter = fleet_manager.get_adapter(printer)
    dev_name = await adapter.fetch_device_name(printer)
    if not dev_name:
        return {
            "ok": False,
            "synced": False,
            "device_name": None,
            "message": (
                "No custom device name reported yet. For Bambu, ensure printer is on the same LAN (UDP 2021); "
                "for Qidi/Klipper, set an Instance Name in Fluidd/Mainsail."
            ),
            "printer": current_out,
        }
    dev_name = dev_name.strip()
    with db_session() as conn:
        conn.execute(
            "UPDATE printers SET name = ?, custom_name_locked = 0, last_seen = ? WHERE id = ?",
            (dev_name, utc_now_iso(), printer_id),
        )
    _, updated = _load_printer_with_job(printer_id)
    log_activity(
        f"Synced printer name from device: '{printer['name']}' → '{dev_name}'.",
        category="printer",
        level="success",
    )
    await fleet_manager.broadcast_snapshot()
    return {
        "ok": True,
        "synced": True,
        "device_name": dev_name,
        "message": f"Synced device name: {dev_name}",
        "printer": updated,
    }


@router.post("/{printer_id}/control")
async def control_printer(printer_id: str, body: PrinterControlRequest) -> dict[str, Any]:
    ok, msg = await fleet_manager.control_printer(printer_id, body.action)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    dispatched: list[dict[str, str]] = []
    if body.action == "bed_cleared" and get_setting("auto_dispatch_enabled", "true").lower() == "true":
        dispatched = await run_auto_dispatch()
    return {"ok": True, "message": msg, "dispatched": dispatched}


@router.post("/{printer_id}/temperatures")
async def set_printer_temperatures(
    printer_id: str, body: PrinterTemperatureRequest
) -> dict[str, Any]:
    ok, msg = await fleet_manager.set_printer_temperatures(
        printer_id,
        nozzle_target=body.nozzle_target,
        bed_target=body.bed_target,
        chamber_target=body.chamber_target,
    )
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    _, updated = _load_printer_with_job(printer_id)
    return {"ok": True, "message": msg, "printer": updated}


@router.post("/{printer_id}/command")
async def run_printer_command(printer_id: str, body: PrinterCommandRequest) -> dict[str, Any]:
    ok, msg = await fleet_manager.send_printer_command(printer_id, body.command, body.params)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg, "console": fleet_manager.get_console_logs(printer_id)}


@router.get("/{printer_id}/temp-history")
async def get_printer_temp_history(printer_id: str) -> list[dict[str, Any]]:
    _load_printer_with_job(printer_id)
    return fleet_manager.get_temp_history(printer_id)


@router.get("/{printer_id}/console")
async def get_printer_console(printer_id: str) -> list[dict[str, str]]:
    _load_printer_with_job(printer_id)
    return fleet_manager.get_console_logs(printer_id)


@router.post("/{printer_id}/test-connection")
async def test_printer_connection(printer_id: str) -> dict[str, Any]:
    printer, _ = _load_printer_with_job(printer_id)
    if printer.get("simulation_mode"):
        return {
            "ok": True,
            "checks": [
                {
                    "step": "Simulation Mode",
                    "ok": True,
                    "detail": "Printer is in DEV Simulation Mode. Switch to PROD to test live LAN hardware.",
                }
            ],
        }
    adapter = fleet_manager.adapters.get(printer.get("adapter_type", ""))
    if adapter and hasattr(adapter, "test_connection"):
        return await adapter.test_connection(printer)  # type: ignore[attr-defined]
    return {
        "ok": True,
        "checks": [{"step": "Adapter", "ok": True, "detail": f"Adapter {printer['adapter_type']} ready"}],
    }


@router.get("/{printer_id}/camera/snapshot")
async def camera_snapshot(printer_id: str) -> Response:
    printer, _ = _load_printer_with_job(printer_id)
    if not printer.get("simulation_mode"):
        live = await fetch_live_snapshot(printer)
        if live:
            content, media_type = live
            return Response(
                content=content,
                media_type=media_type,
                headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
            )
    svg = get_simulated_frame_svg(printer)
    return Response(
        content=svg,
        media_type="image/svg+xml",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
    )


@router.get("/{printer_id}/camera/stream")
async def camera_stream(printer_id: str) -> Response:
    printer, _ = _load_printer_with_job(printer_id)
    if not printer.get("simulation_mode"):
        opened = await open_live_camera_stream(printer)
        if opened:
            stream_iter, content_type = opened
            return StreamingResponse(
                stream_iter,
                media_type=content_type,
                headers={"Cache-Control": "no-store, no-cache"},
            )
    # In simulation mode (or if live camera stream is offline), serve telemetry SVG frame
    svg = get_simulated_frame_svg(printer)
    return Response(
        content=svg,
        media_type="image/svg+xml",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/{printer_id}/cover")
async def get_printer_cover(printer_id: str) -> Response:
    """Serve custom uploaded cover image for a printer if present."""
    _load_printer_with_job(printer_id)
    for ext, mime in ((".png", "image/png"), (".jpg", "image/jpeg"), (".jpeg", "image/jpeg"), (".webp", "image/webp")):
        p = COVERS_DIR / f"{printer_id}{ext}"
        if p.is_file():
            return Response(content=p.read_bytes(), media_type=mime, headers={"Cache-Control": "no-cache"})
    raise HTTPException(status_code=404, detail="No custom cover uploaded")


@router.post("/{printer_id}/cover")
async def upload_printer_cover(printer_id: str, file: UploadFile = File(...)) -> dict[str, Any]:
    """Upload a custom PNG/JPG/WebP cover photo for any printer."""
    printer, _ = _load_printer_with_job(printer_id)
    from pathlib import Path as _Path

    ext = _Path(file.filename or "cover.png").suffix.lower()
    if ext not in (".png", ".jpg", ".jpeg", ".webp"):
        raise HTTPException(status_code=400, detail="Only .png, .jpg, .jpeg, or .webp images are supported")
    # Remove any old cover extensions for this printer
    for old_ext in (".png", ".jpg", ".jpeg", ".webp"):
        old_p = COVERS_DIR / f"{printer_id}{old_ext}"
        if old_p.exists():
            old_p.unlink()
    dest = COVERS_DIR / f"{printer_id}{ext}"
    dest.write_bytes(await file.read())
    log_activity(f"Updated custom cover image for {printer['name']}.", category="printer")
    return {"ok": True, "url": f"/api/printers/{printer_id}/cover"}
