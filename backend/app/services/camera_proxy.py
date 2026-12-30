from __future__ import annotations

import asyncio
import re
import shutil
import ssl
import struct
from typing import Any, AsyncIterator

import httpx

from ..adapters.qidi_moonraker import QidiMoonrakerAdapter
from ..adapters.simulator import render_simulated_camera_svg
from ..database import get_setting
from .fleet_manager import fleet_manager


def sanitize_camera_url(url: str) -> str:
    """Fix common user typos like angle brackets around IPs: http://<10.0.0.121>/..."""
    cleaned = (url or "").strip()
    if not cleaned:
        return ""
    cleaned = re.sub(r"<([^>]+)>", r"\1", cleaned)
    return cleaned


async def resolve_camera_candidates(printer: dict[str, Any]) -> list[str]:
    """Return ordered list of candidate camera stream URLs for a live printer."""
    candidates: list[str] = []
    custom = sanitize_camera_url(printer.get("camera_url") or "")
    if custom:
        candidates.append(custom)

    adapter_type = printer.get("adapter_type", "")
    ip = (printer.get("ip_address") or "").strip().strip("<>")
    code = (printer.get("access_code") or "").strip()

    if adapter_type == "qidi_moonraker" and ip:
        adapter = fleet_manager.adapters.get("qidi_moonraker")
        if isinstance(adapter, QidiMoonrakerAdapter):
            cam = await adapter.discover_webcam(printer)
            if cam.get("stream_url"):
                candidates.append(cam["stream_url"])
        candidates.extend(
            [
                f"http://{ip}/webcam/?action=stream",
                f"http://{ip}:10088/webcam/?action=stream",
                f"http://{ip}:8080/?action=stream",
            ]
        )
    elif adapter_type == "bambu_mqtt" and ip and code:
        model = (printer.get("model") or "").upper()
        ffmpeg = get_setting("ffmpeg_path", "ffmpeg")
        has_ffmpeg = bool(shutil.which(ffmpeg))
        if "P1" in model or model.startswith("A1"):
            # P1S / P1P / A1 only stream via native TLS port 6000 JPEG frames (never port 322)
            candidates = [f"bambu6000://{ip}"]
        else:
            if has_ffmpeg:
                candidates.append(f"rtsps://bblp:{code}@{ip}:322/streaming/live/1")
            candidates.append(f"bambu6000://{ip}")

    # Deduplicate while preserving order
    seen: set[str] = set()
    unique: list[str] = []
    for c in candidates:
        if c and c not in seen:
            seen.add(c)
            unique.append(c)
    return unique


async def _stream_bambu_port_6000(ip: str, access_code: str) -> AsyncIterator[bytes]:
    """Native Bambu Lab TLS port 6000 JPEG frame stream (P1S, and fallback for H2D/P2S without FFmpeg)."""
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(ip, 6000, ssl=ctx), timeout=5.0
    )
    try:
        auth = bytearray(80)
        struct.pack_into("<IIII", auth, 0, 0x40, 0x3000, 0, 0)
        user_b = b"bblp"
        pass_b = access_code.encode("utf-8")[:32]
        auth[16 : 16 + len(user_b)] = user_b
        auth[48 : 48 + len(pass_b)] = pass_b
        writer.write(bytes(auth))
        await writer.drain()

        while True:
            hdr = await asyncio.wait_for(reader.readexactly(16), timeout=25.0)
            payload_size = struct.unpack("<I", hdr[:4])[0]
            if payload_size <= 0 or payload_size > 10_000_000:
                break
            jpg = await asyncio.wait_for(reader.readexactly(payload_size), timeout=20.0)
            if jpg.startswith(b"\xff\xd8") and jpg.endswith(b"\xff\xd9"):
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    + f"Content-Length: {len(jpg)}\r\n\r\n".encode("ascii")
                    + jpg
                    + b"\r\n"
                )
    finally:
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass


async def _stream_rtsp_ffmpeg(url: str) -> AsyncIterator[bytes]:
    ffmpeg = get_setting("ffmpeg_path", "ffmpeg")
    proc = await asyncio.create_subprocess_exec(
        ffmpeg,
        "-rtsp_transport",
        "tcp",
        "-i",
        url,
        "-f",
        "mpjpeg",
        "-q:v",
        "5",
        "-r",
        "10",
        "pipe:1",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        assert proc.stdout is not None
        while True:
            chunk = await proc.stdout.read(16384)
            if not chunk:
                break
            yield chunk
    finally:
        try:
            proc.kill()
        except Exception:
            pass


async def open_live_camera_stream(
    printer: dict[str, Any],
) -> tuple[AsyncIterator[bytes], str] | None:
    """Connect to the first working live camera stream and preserve its exact upstream Content-Type."""
    candidates = await resolve_camera_candidates(printer)
    code = (printer.get("access_code") or "").strip()

    for url in candidates:
        low = url.lower()
        if low.startswith("bambu6000://"):
            ip = url.split("://", 1)[1].strip("/")
            if ip and code:
                return _stream_bambu_port_6000(ip, code), "multipart/x-mixed-replace; boundary=frame"
            continue

        if low.startswith(("rtsp://", "rtsps://")):
            ffmpeg = get_setting("ffmpeg_path", "ffmpeg")
            if shutil.which(ffmpeg):
                return _stream_rtsp_ffmpeg(url), "multipart/x-mixed-replace; boundary=ffmpeg"
            continue

        if low.startswith(("http://", "https://")):
            client = httpx.AsyncClient(timeout=httpx.Timeout(connect=3.5, read=None, write=5.0, pool=5.0))
            try:
                req = client.build_request("GET", url)
                resp = await client.send(req, stream=True)
                if resp.status_code != 200:
                    await resp.aclose()
                    await client.aclose()
                    continue
                content_type = resp.headers.get(
                    "content-type", "multipart/x-mixed-replace; boundary=boundarydonotcross"
                )

                async def _iter_http(c: httpx.AsyncClient, r: httpx.Response) -> AsyncIterator[bytes]:
                    try:
                        async for chunk in r.aiter_bytes(chunk_size=16384):
                            yield chunk
                    finally:
                        await r.aclose()
                        await c.aclose()

                return _iter_http(client, resp), content_type
            except Exception:
                await client.aclose()
                continue

    return None


async def fetch_live_snapshot(printer: dict[str, Any]) -> tuple[bytes, str] | None:
    """Fetch a single live JPEG snapshot for Moonraker/Crowsnest cameras."""
    if printer.get("adapter_type") == "qidi_moonraker":
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        urls: list[str] = []
        adapter = fleet_manager.adapters.get("qidi_moonraker")
        if isinstance(adapter, QidiMoonrakerAdapter):
            cam = await adapter.discover_webcam(printer)
            if cam.get("snapshot_url"):
                urls.append(cam["snapshot_url"])
        if ip:
            urls.extend([f"http://{ip}/webcam/?action=snapshot", f"http://{ip}:10088/webcam/?action=snapshot"])
        async with httpx.AsyncClient(timeout=3.0) as client:
            for u in urls:
                try:
                    r = await client.get(u)
                    if r.status_code == 200 and r.content:
                        return r.content, r.headers.get("content-type", "image/jpeg")
                except Exception:
                    continue
    return None


def get_simulated_frame_svg(printer: dict[str, Any]) -> bytes:
    return render_simulated_camera_svg(printer)
