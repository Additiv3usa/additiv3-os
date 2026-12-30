from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any, Literal

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..adapters.bambu_network_plugin import (
    build_bambu_connect_url,
    detect_bambu_plugin,
    discover_bambu_lan_printers,
    launch_bambu_connect,
)
from ..adapters.formlabs_local import FormlabsLocalAdapter
from ..database import db_session, get_all_settings, log_activity, update_settings, utc_now_iso
from ..models import SettingsUpdate
from ..services.fleet_manager import fleet_manager

router = APIRouter(tags=["settings"])


class AppModeRequest(BaseModel):
    mode: Literal["dev", "prod"]


class BambuConnectOpenRequest(BaseModel):
    job_id: str


class FormlabsDiscoverRequest(BaseModel):
    timeout_seconds: int = 5
    ip_address: str = ""


class FormlabsLoginRequest(BaseModel):
    username: str = ""
    password: str = ""
    access_token: str = ""


@router.get("/api/settings")
async def read_settings() -> dict[str, Any]:
    settings = get_all_settings()
    orca_exists = Path(settings.get("orca_slicer_path", "")).exists()
    ffmpeg_ok = bool(shutil.which(settings.get("ffmpeg_path", "ffmpeg")))
    bambu_plugin = detect_bambu_plugin()

    preform_ok = False
    preform_url = settings.get("preform_server_url", "http://127.0.0.1:44388").rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=1.2) as client:
            r = await client.get(f"{preform_url}/")
            preform_ok = r.status_code < 500
    except Exception:
        preform_ok = False

    return {
        "values": settings,
        "diagnostics": {
            "orca_slicer_found": orca_exists,
            "preform_server_online": preform_ok,
            "ffmpeg_found": ffmpeg_ok,
            "bambu_plugin_found": bambu_plugin["plugin_found"],
            "bambu_source_found": bambu_plugin["bambu_source_found"],
            "bambu_connect_found": bambu_plugin["bambu_connect_found"],
        },
        "bambu_plugin": bambu_plugin,
    }


@router.put("/api/settings")
async def save_settings(body: SettingsUpdate) -> dict[str, Any]:
    updated = update_settings(body.values)
    log_activity("Updated shop configuration & integration settings.", category="settings")
    await fleet_manager.broadcast_snapshot()
    return {"ok": True, "values": updated}


@router.post("/api/settings/mode")
async def switch_app_mode(body: AppModeRequest) -> dict[str, Any]:
    """Toggle the entire shop between DEV (Simulation) and PROD (Live Hardware) mode."""
    is_dev = body.mode == "dev"
    update_settings(
        {
            "app_mode": body.mode,
            "allow_slicer_simulation_fallback": "true" if is_dev else "false",
        }
    )
    now = utc_now_iso()
    with db_session() as conn:
        conn.execute(
            "UPDATE printers SET simulation_mode = ?, last_error = '', last_seen = ?",
            (1 if is_dev else 0, now),
        )
    log_activity(
        f"Switched shop mode to {'DEV (Simulation & Slicer Fallback)' if is_dev else 'PROD (Live LAN Hardware & Real Slicers)'}.",
        category="system",
        level="info" if is_dev else "warn",
    )
    await fleet_manager.broadcast_snapshot()
    return {
        "ok": True,
        "mode": body.mode,
        "message": (
            "Switched to DEV mode (fleet simulator + slicer fallback active)"
            if is_dev
            else "Switched to PROD mode (live LAN printers + real OrcaSlicer/PreForm active)"
        ),
    }


@router.get("/api/bambu/plugin-status")
async def get_bambu_plugin_status() -> dict[str, Any]:
    return detect_bambu_plugin()


@router.post("/api/bambu/discover")
async def discover_bambu_printers() -> dict[str, Any]:
    devices = await discover_bambu_lan_printers(timeout_sec=2.5)
    log_activity(
        f"Bambu LAN SSDP scan finished: {len(devices)} printer(s) discovered.",
        category="bambu",
    )
    return {"ok": True, "count": len(devices), "devices": devices}


@router.post("/api/bambu/connect-open")
async def open_in_bambu_connect(body: BambuConnectOpenRequest) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (body.job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Job not found")
    file_path = row["sliced_file_path"] or row["file_path"] or ""
    if not file_path:
        raise HTTPException(status_code=400, detail="Slice or attach a 3MF/G-code file before sending to Bambu Connect")
    uri = build_bambu_connect_url(file_path, row["part_name"])
    ok, msg, _ = launch_bambu_connect(file_path, row["part_name"])
    log_activity(msg, category="bambu", level="info" if ok else "warn")
    return {"ok": ok, "message": msg, "uri": uri}


# ---------- Formlabs Local API v0.9.30 Integration Routes ----------

@router.get("/api/formlabs/status")
async def get_formlabs_status() -> dict[str, Any]:
    settings = get_all_settings()
    base = settings.get("preform_server_url", "http://127.0.0.1:44388").rstrip("/")
    result: dict[str, Any] = {
        "online": False,
        "base_url": base,
        "api_version": "",
        "logged_in_user": None,
        "device_count": 0,
    }
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            r = await client.get(f"{base}/")
            if r.status_code == 200:
                result["online"] = True
                info = r.json() if r.content else {}
                result["api_version"] = str(info.get("api_version") or info.get("version") or "0.9.30")
            r_u = await client.get(f"{base}/user/")
            if r_u.status_code == 200:
                result["logged_in_user"] = r_u.json()
            r_d = await client.get(f"{base}/devices/")
            if r_d.status_code == 200:
                result["device_count"] = int(r_d.json().get("count") or len(r_d.json().get("devices", [])))
    except Exception:
        pass
    return result


@router.post("/api/formlabs/discover")
async def discover_formlabs_devices(body: FormlabsDiscoverRequest) -> dict[str, Any]:
    adapter = fleet_manager.adapters.get("formlabs_local")
    if not isinstance(adapter, FormlabsLocalAdapter):
        adapter = FormlabsLocalAdapter()
    try:
        devices = await adapter.discover_devices(
            timeout_seconds=body.timeout_seconds, ip_address=body.ip_address
        )
        log_activity(
            f"Formlabs PreFormServer discovery finished: {len(devices)} device(s) found.",
            category="formlabs",
            level="success" if devices else "info",
        )
        return {"ok": True, "count": len(devices), "devices": devices}
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Could not reach PreFormServer ({exc}). Make sure PreFormServer.exe is running on port 44388.",
        )


@router.post("/api/formlabs/login")
async def formlabs_login(body: FormlabsLoginRequest) -> dict[str, Any]:
    base = get_all_settings().get("preform_server_url", "http://127.0.0.1:44388").rstrip("/")
    payload: dict[str, str]
    if body.access_token.strip():
        payload = {"access_token": body.access_token.strip()}
    elif body.username.strip() and body.password:
        payload = {"username": body.username.strip(), "password": body.password}
    else:
        raise HTTPException(status_code=400, detail="Provide Formlabs email + password, or an access_token")
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.post(f"{base}/login/", json=payload)
            if r.status_code != 200:
                raise HTTPException(status_code=r.status_code, detail=r.text[:300])
        log_activity("Signed in to Formlabs Web Services via PreFormServer.", category="formlabs", level="success")
        return {"ok": True, "message": "Signed in to Formlabs Dashboard / Fleet Control via PreFormServer"}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"PreFormServer login failed: {exc}")


@router.post("/api/formlabs/logout")
async def formlabs_logout() -> dict[str, Any]:
    base = get_all_settings().get("preform_server_url", "http://127.0.0.1:44388").rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            await client.post(f"{base}/logout/")
        log_activity("Logged out of Formlabs Web Services on PreFormServer.", category="formlabs")
        return {"ok": True, "message": "Logged out of Formlabs Web Services"}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"PreFormServer logout failed: {exc}")


@router.get("/api/activity")
async def read_activity(limit: int = 50) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id, level, category, message, created_at FROM activity_log ORDER BY id DESC LIMIT ?",
            (min(200, max(1, limit)),),
        ).fetchall()
    return [dict(r) for r in rows]
