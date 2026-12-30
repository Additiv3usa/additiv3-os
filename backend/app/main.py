from __future__ import annotations

from contextlib import asynccontextmanager
import mimetypes
from typing import AsyncIterator

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

# Windows registry often omits .webp MIME mapping; ensure browsers always receive image/webp
mimetypes.add_type("image/webp", ".webp")

from .config import FRONTEND_DIST_DIR
from .database import db_session, init_db
from .routers import inventory, jobs, maintenance, printers, settings, slicer, webhooks
from .services.camera_proxy import sanitize_camera_url
from .services.fleet_manager import fleet_manager
from .services.quote_intake import website_poller
from .services.rtsp_fmp4 import stream_rtsps_to_fmp4


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    init_db()
    fleet_manager.start_background_loop()
    website_poller.start()
    try:
        yield
    finally:
        await website_poller.stop()
        await fleet_manager.stop_background_loop()


app = FastAPI(
    title="Additiv3 OS",
    description="Print farm management tool.",
    version="1.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(printers.router)
app.include_router(jobs.router)
app.include_router(webhooks.router)
app.include_router(settings.router)
app.include_router(inventory.router)
app.include_router(maintenance.router)
app.include_router(slicer.router)


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "app": "Additiv3 OS", "description": "Print farm management tool."}


@app.websocket("/ws/live")
async def ws_live(websocket: WebSocket) -> None:
    await fleet_manager.register_ws(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        fleet_manager.unregister_ws(websocket)
    except Exception:
        fleet_manager.unregister_ws(websocket)


@app.websocket("/ws/camera/{printer_id}")
async def ws_camera_mse(websocket: WebSocket, printer_id: str) -> None:
    """Low-latency pure-Python RTSPS -> fMP4 (MSE) WebSocket camera stream for Bambu H2D & P2S."""
    await websocket.accept()
    with db_session() as conn:
        row = conn.execute("SELECT * FROM printers WHERE id = ?", (printer_id,)).fetchone()
    if not row:
        await websocket.send_json({"type": "error", "message": "Printer not found"})
        await websocket.close()
        return

    p = dict(row)
    cam_url = sanitize_camera_url(p.get("camera_url") or "")
    ip = (p.get("ip_address") or "").strip().strip("<>")
    code = (p.get("access_code") or "").strip()
    if not cam_url.lower().startswith(("rtsp://", "rtsps://")):
        if ip and code:
            cam_url = f"rtsps://bblp:{code}@{ip}:322/streaming/live/1"
        else:
            await websocket.send_json({"type": "error", "message": "Configure IP & 8-char Access Code for RTSPS liveview"})
            await websocket.close()
            return

    try:
        async for kind, payload in stream_rtsps_to_fmp4(cam_url):
            if kind == "mime" and isinstance(payload, str):
                await websocket.send_json({"type": "mime", "mime": payload})
            elif isinstance(payload, (bytes, bytearray)):
                await websocket.send_bytes(bytes(payload))
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        try:
            await websocket.send_json({"type": "error", "message": str(exc)})
            await websocket.close()
        except Exception:
            pass


# Serve built React frontend in production mode (single-port Windows miniPC deployment)
if FRONTEND_DIST_DIR.exists() and (FRONTEND_DIST_DIR / "index.html").exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str) -> FileResponse:
        candidate = FRONTEND_DIST_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST_DIR / "index.html"))
