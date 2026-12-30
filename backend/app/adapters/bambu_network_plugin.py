from __future__ import annotations

import asyncio
import ctypes
import os
import socket
import struct
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote

from ..database import get_all_settings


def _candidate_plugin_paths(configured: str) -> list[Path]:
    paths: list[Path] = []
    if configured.strip():
        paths.append(Path(configured.strip()))
    appdata = os.environ.get("APPDATA", "")
    localappdata = os.environ.get("LOCALAPPDATA", "")
    if appdata:
        paths.extend(
            [
                Path(appdata) / "BambuStudio" / "plugins" / "bambu_networking.dll",
                Path(appdata) / "OrcaSlicer" / "plugins" / "bambu_networking.dll",
                Path(appdata) / "BambuStudio" / "ota" / "plugins" / "bambu_networking.dll",
            ]
        )
    if localappdata:
        paths.append(Path(localappdata) / "BambuStudio" / "plugins" / "bambu_networking.dll")
    paths.extend(
        [
            Path(r"C:\Program Files\Bambu Studio\bambu_networking.dll"),
            Path(r"C:\Program Files\OrcaSlicer\bambu_networking.dll"),
        ]
    )
    return paths


def _candidate_connect_paths(configured: str) -> list[Path]:
    paths: list[Path] = []
    if configured.strip():
        paths.append(Path(configured.strip()))
    localappdata = os.environ.get("LOCALAPPDATA", "")
    if localappdata:
        paths.extend(
            [
                Path(localappdata) / "Programs" / "bambu-connect" / "Bambu Connect.exe",
                Path(localappdata) / "Programs" / "Bambu Connect" / "Bambu Connect.exe",
                Path(localappdata) / "BambuConnect" / "Bambu Connect.exe",
            ]
        )
    paths.extend(
        [
            Path(r"C:\Program Files\Bambu Connect\Bambu Connect.exe"),
            Path(r"C:\Program Files (x86)\Bambu Connect\Bambu Connect.exe"),
        ]
    )
    return paths


def _safe_is_file(p: Path) -> bool:
    try:
        return p.is_file()
    except OSError:
        return False


def detect_bambu_plugin() -> dict[str, Any]:
    """Detect Bambu Network Plugin (bambu_networking.dll), BambuSource.dll, and Bambu Connect on Windows."""
    settings = get_all_settings()
    plugin_path: Path | None = None
    for cand in _candidate_plugin_paths(settings.get("bambu_network_plugin_path", "")):
        if _safe_is_file(cand):
            plugin_path = cand
            break

    source_dll: Path | None = None
    dll_loadable = False
    dll_status = "Not installed — install Bambu Studio or OrcaSlicer Network Plugin"
    if plugin_path:
        sibling = plugin_path.parent / "BambuSource.dll"
        if _safe_is_file(sibling):
            source_dll = sibling
        try:
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(str(plugin_path.parent))
            lib = ctypes.WinDLL(str(plugin_path))  # type: ignore[attr-defined]
            has_agent = hasattr(lib, "bambu_network_create_agent") or hasattr(
                lib, "bambu_network_get_version"
            )
            dll_loadable = True
            dll_status = (
                "Loaded bambu_networking.dll (agent symbols verified)"
                if has_agent
                else "Loaded bambu_networking.dll"
            )
        except OSError as exc:
            dll_loadable = False
            dll_status = f"Found at {plugin_path}, runtime load note: {exc}"

    connect_path: Path | None = None
    for cand in _candidate_connect_paths(settings.get("bambu_connect_path", "")):
        if _safe_is_file(cand):
            connect_path = cand
            break

    return {
        "connection_mode": settings.get("bambu_connection_mode", "network_plugin"),
        "plugin_found": plugin_path is not None,
        "plugin_path": str(plugin_path) if plugin_path else "",
        "dll_loadable": dll_loadable,
        "dll_status": dll_status,
        "bambu_source_found": source_dll is not None,
        "bambu_source_path": str(source_dll) if source_dll else "",
        "bambu_connect_found": connect_path is not None,
        "bambu_connect_path": str(connect_path) if connect_path else "",
        "local_server_url": settings.get("bambu_local_server_url", "http://127.0.0.1:8080"),
        "wiki_url": "https://wiki.bambulab.com/en/software/third-party-integration",
    }


def build_bambu_connect_url(file_path: str, part_name: str) -> str:
    """Build official Bambu Connect URL scheme per Bambu Lab Third-Party Integration Wiki."""
    abs_path = str(Path(file_path).resolve()) if file_path else ""
    encoded_path = quote(abs_path, safe="")
    encoded_name = quote(part_name or Path(file_path).stem or "PrintFlow_Job", safe="")
    return f"bambu-connect://import-file?path={encoded_path}&name={encoded_name}&version=1.0.0"


def launch_bambu_connect(file_path: str, part_name: str) -> tuple[bool, str, str]:
    """Invoke the bambu-connect://import-file protocol handler on Windows."""
    if not file_path or not Path(file_path).exists():
        return False, f"Sliced 3MF file not found: {file_path}", ""
    uri = build_bambu_connect_url(file_path, part_name)
    try:
        if hasattr(os, "startfile"):
            os.startfile(uri)  # type: ignore[attr-defined]
            return True, f"Sent '{part_name}' to Bambu Connect via URL scheme", uri
        return True, f"Generated Bambu Connect URL for '{part_name}'", uri
    except OSError as exc:
        return (
            False,
            f"Could not launch Bambu Connect protocol handler ({exc}). Install Bambu Connect or switch to LAN Developer Mode.",
            uri,
        )


def _ssdp_discover_sync(timeout_sec: float = 2.5) -> list[dict[str, str]]:
    """Listen for Bambu Lab LAN SSDP discovery beacons (UDP 2021 / multicast 239.255.255.250)."""
    found: dict[str, dict[str, str]] = {}
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind(("", 2021))
        mreq = struct.pack("4sl", socket.inet_aton("239.255.255.250"), socket.INADDR_ANY)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
    except OSError:
        # Fallback if port 2021 is already bound by Bambu Studio / Bambu Connect
        try:
            sock.close()
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("", 0))
        except OSError:
            return []

    sock.settimeout(0.4)
    # Send an M-SEARCH probe for Bambu printers
    probe = (
        "M-SEARCH * HTTP/1.1\r\n"
        "HOST: 239.255.255.250:1990\r\n"
        "MAN: \"ssdp:discover\"\r\n"
        "MX: 2\r\n"
        "ST: urn:bambulab-com:device:3dprinter:1\r\n\r\n"
    ).encode("utf-8")
    try:
        sock.sendto(probe, ("239.255.255.250", 1990))
        sock.sendto(probe, ("239.255.255.250", 2021))
    except OSError:
        pass

    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        try:
            data, addr = sock.recvfrom(4096)
            text = data.decode("utf-8", errors="ignore")
            if "bambulab" not in text.lower() and "bambu" not in text.lower():
                continue
            headers: dict[str, str] = {}
            for line in text.splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()
            serial = headers.get("usn", "").strip()
            ip = headers.get("location", addr[0]).strip()
            key = serial or ip
            found[key] = {
                "ip_address": ip,
                "serial_number": serial,
                "name": headers.get("devname.bambu.com", "Bambu Printer"),
                "model": headers.get("devmodel.bambu.com", ""),
                "connect_mode": headers.get("devconnect.bambu.com", "lan"),
            }
        except socket.timeout:
            continue
        except OSError:
            break
    sock.close()
    return list(found.values())


async def discover_bambu_lan_printers(timeout_sec: float = 2.5) -> list[dict[str, str]]:
    return await asyncio.to_thread(_ssdp_discover_sync, timeout_sec)
