from __future__ import annotations

from pathlib import Path
import time
from typing import Any
from urllib.parse import urljoin

import httpx

from .base import BasePrinterAdapter, PrinterTelemetry

_GENERIC_MOONRAKER_HOSTS = {
    "linaro-alip",
    "localhost",
    "mkspi",
    "mks",
    "raspberrypi",
    "mainsailos",
    "fluiddpi",
    "klipper",
    "armbian",
    "debian",
    "ubuntu",
    "rockchip",
    "cb1",
    "mainsail",
    "fluidd",
}


class QidiMoonrakerAdapter(BasePrinterAdapter):
    """Universal Klipper / Moonraker + Crowsnest adapter (Qidi, Elegoo Neptune, Voron, Creality, etc.)."""

    def __init__(self) -> None:
        self._cleared_finish: set[str] = set()
        self._name_cache: dict[str, tuple[float, str | None]] = {}

    def acknowledge_bed_cleared(self, printer: dict[str, Any]) -> None:
        self._cleared_finish.add(printer["id"])

    async def fetch_device_name(self, printer: dict[str, Any], *, force: bool = True) -> str | None:
        """Read printer name from Mainsail/Fluidd Moonraker DB or non-generic Klipper hostname."""
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        if not ip:
            return None
        pid = printer["id"]
        now = time.monotonic()
        if not force and pid in self._name_cache:
            ts, cached = self._name_cache[pid]
            if now - ts < 60.0:
                return cached

        found: str | None = None
        base = self._base_url(printer)
        headers = self._headers(printer)
        try:
            async with httpx.AsyncClient(timeout=2.5) as client:
                # 1. Mainsail general.printername
                try:
                    r_ms = await client.get(f"{base}/server/database/item?namespace=mainsail", headers=headers)
                    if r_ms.status_code == 200:
                        val = r_ms.json().get("result", {}).get("value", {})
                        if isinstance(val, dict):
                            cand = str((val.get("general") or {}).get("printername") or "").strip()
                            if cand and cand.lower() not in _GENERIC_MOONRAKER_HOSTS:
                                found = cand
                except Exception:
                    pass

                # 2. Fluidd uiSettings.general.instanceName
                if not found:
                    try:
                        r_fl = await client.get(f"{base}/server/database/item?namespace=fluidd", headers=headers)
                        if r_fl.status_code == 200:
                            val = r_fl.json().get("result", {}).get("value", {})
                            if isinstance(val, dict):
                                ui_gen = (val.get("uiSettings") or {}).get("general") or {}
                                cand = str(ui_gen.get("instanceName") or "").strip()
                                if cand and cand.lower() not in _GENERIC_MOONRAKER_HOSTS:
                                    found = cand
                    except Exception:
                        pass

                # 3. Non-generic Klipper OS hostname
                if not found:
                    try:
                        r_info = await client.get(f"{base}/printer/info", headers=headers)
                        if r_info.status_code == 200:
                            cand = str(r_info.json().get("result", {}).get("hostname") or "").strip()
                            if cand and cand.lower() not in _GENERIC_MOONRAKER_HOSTS:
                                found = cand
                    except Exception:
                        pass
        except Exception:
            pass

        self._name_cache[pid] = (now, found)
        return found

    def _base_url(self, printer: dict[str, Any]) -> str:
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        port = int(printer.get("port") or 7125)
        return f"http://{ip}:{port}"

    def _headers(self, printer: dict[str, Any]) -> dict[str, str]:
        api_key = (printer.get("api_key") or "").strip()
        return {"X-Api-Key": api_key} if api_key else {}

    async def discover_webcam(self, printer: dict[str, Any]) -> dict[str, str]:
        """Query Moonraker /server/webcams/list to discover exact Crowsnest stream & snapshot URLs."""
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        if not ip:
            return {}
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(
                    f"{self._base_url(printer)}/server/webcams/list",
                    headers=self._headers(printer),
                )
                resp.raise_for_status()
                cams = resp.json().get("result", {}).get("webcams", [])
        except Exception:
            return {}

        for cam in cams:
            if not cam.get("enabled", True):
                continue
            raw_stream = str(cam.get("stream_url") or "").strip()
            raw_snap = str(cam.get("snapshot_url") or "").strip()
            stream_url = (
                urljoin(f"http://{ip}/", raw_stream)
                if raw_stream and not raw_stream.startswith("http")
                else raw_stream
            )
            snap_url = (
                urljoin(f"http://{ip}/", raw_snap)
                if raw_snap and not raw_snap.startswith("http")
                else raw_snap
            )
            return {
                "name": str(cam.get("name", "Qidi")),
                "service": str(cam.get("service", "mjpegstreamer")),
                "stream_url": stream_url,
                "snapshot_url": snap_url,
            }
        return {}

    async def test_connection(self, printer: dict[str, Any]) -> dict[str, Any]:
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        port = int(printer.get("port") or 7125)
        checks: list[dict[str, Any]] = []
        if not ip:
            return {"ok": False, "checks": [{"step": "IP Address", "ok": False, "detail": "Missing IP address"}]}

        # 1. Moonraker API
        try:
            async with httpx.AsyncClient(timeout=3.5) as client:
                r = await client.get(f"{self._base_url(printer)}/printer/info", headers=self._headers(printer))
                r.raise_for_status()
                info = r.json().get("result", {})
                checks.append(
                    {
                        "step": f"Moonraker API ({ip}:{port})",
                        "ok": True,
                        "detail": f"Connected — Klipper {info.get('state', 'ready')} ({info.get('hostname', 'qidi')})",
                    }
                )
        except Exception as exc:
            checks.append({"step": f"Moonraker API ({ip}:{port})", "ok": False, "detail": str(exc)})
            return {"ok": False, "checks": checks}

        # 2. Moonraker Crowsnest webcam discovery
        cam = await self.discover_webcam(printer)
        stream_url = cam.get("stream_url") or f"http://{ip}/webcam/?action=stream"
        snap_url = cam.get("snapshot_url") or f"http://{ip}/webcam/?action=snapshot"
        checks.append(
            {
                "step": "Moonraker /server/webcams/list",
                "ok": bool(cam),
                "detail": f"Found '{cam.get('name')}' ({cam.get('service')}): {stream_url}"
                if cam
                else f"No DB entry, falling back to {stream_url}",
            }
        )

        # 3. Verify live Crowsnest stream HTTP response
        try:
            async with httpx.AsyncClient(timeout=3.5) as client:
                async with client.stream("GET", stream_url) as resp:
                    ct = resp.headers.get("content-type", "")
                    ok_cam = resp.status_code == 200
                    checks.append(
                        {
                            "step": "Crowsnest Live Stream",
                            "ok": ok_cam,
                            "detail": f"HTTP {resp.status_code} ({ct}) at {stream_url}",
                        }
                    )
        except Exception as exc:
            checks.append(
                {
                    "step": "Crowsnest Live Stream",
                    "ok": False,
                    "detail": f"Could not reach {stream_url}: {exc}",
                }
            )

        return {
            "ok": all(c["ok"] for c in checks),
            "suggested_camera_url": stream_url,
            "snapshot_url": snap_url,
            "checks": checks,
        }

    async def poll(self, printer: dict[str, Any]) -> PrinterTelemetry:
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        if not ip:
            return PrinterTelemetry(status="offline", last_error="Missing Qidi IP address")

        url = (
            f"{self._base_url(printer)}/printer/objects/query"
            "?extruder&heater_bed&heater_generic%20chamber"
            "&temperature_sensor%20chamber&print_stats&virtual_sdcard"
        )
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                resp = await client.get(url, headers=self._headers(printer))
                resp.raise_for_status()
                st = resp.json().get("result", {}).get("status", {})
        except Exception as exc:
            return PrinterTelemetry(status="offline", last_error=f"Moonraker unreachable: {exc}")

        extruder = st.get("extruder", {})
        bed = st.get("heater_bed", {})
        chamber = st.get("heater_generic chamber") or st.get("temperature_sensor chamber") or {}
        print_stats = st.get("print_stats", {})
        vsd = st.get("virtual_sdcard", {})

        state_raw = str(print_stats.get("state", "standby")).lower()
        pid = printer["id"]
        if state_raw in ("printing", "paused"):
            self._cleared_finish.discard(pid)
        state_map = {
            "printing": "printing",
            "paused": "paused",
            "complete": "bed_clear_wait",
            "error": "error",
            "standby": "idle",
            "cancelled": "idle",
        }
        status = state_map.get(state_raw, "idle")
        if status == "bed_clear_wait" and pid in self._cleared_finish:
            status = "idle"
        progress = float(vsd.get("progress", 0.0)) * 100.0
        elapsed = float(print_stats.get("print_duration", 0.0))
        eta_min = 0
        if status == "printing" and progress > 1.0 and elapsed > 0:
            total_est = elapsed / (progress / 100.0)
            eta_min = max(0, int((total_est - elapsed) / 60.0))

        dev_name = await self.fetch_device_name(printer, force=False)

        return PrinterTelemetry(
            status=status,
            nozzle_temp=float(extruder.get("temperature", 0.0)),
            nozzle_target=float(extruder.get("target", 0.0)),
            bed_temp=float(bed.get("temperature", 0.0)),
            bed_target=float(bed.get("target", 0.0)),
            chamber_temp=float(chamber.get("temperature", 25.0)),
            chamber_target=float(chamber.get("target", 0.0)),
            progress_pct=round(progress, 1),
            eta_minutes=eta_min,
            device_name=dev_name,
            last_error="",
        )

    async def start_print(
        self,
        printer: dict[str, Any],
        job: dict[str, Any],
        sliced_file_path: str,
    ) -> tuple[bool, str]:
        file_p = Path(sliced_file_path)
        if not file_p.exists():
            return False, f"Sliced file not found: {sliced_file_path}"
        url = f"{self._base_url(printer)}/server/files/upload"
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                with file_p.open("rb") as fh:
                    files = {"file": (file_p.name, fh, "application/octet-stream")}
                    data = {"print": "true"}
                    resp = await client.post(
                        url, headers=self._headers(printer), files=files, data=data
                    )
                    resp.raise_for_status()
            return True, f"Uploaded and started {file_p.name} via Moonraker"
        except Exception as exc:
            return False, f"Moonraker upload/start failed: {exc}"

    async def pause(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return await self._post_action(printer, "/printer/print/pause")

    async def resume(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return await self._post_action(printer, "/printer/print/resume")

    async def cancel(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return await self._post_action(printer, "/printer/print/cancel")

    async def set_temperatures(
        self,
        printer: dict[str, Any],
        nozzle_target: float | None = None,
        bed_target: float | None = None,
        chamber_target: float | None = None,
    ) -> tuple[bool, str]:
        lines: list[str] = []
        if nozzle_target is not None:
            lines.append(f"M104 S{int(round(nozzle_target))}")
        if bed_target is not None:
            lines.append(f"M140 S{int(round(bed_target))}")
        if chamber_target is not None:
            lines.append(f"M141 S{int(round(chamber_target))}")
        if not lines:
            return True, "No temperature changes requested"
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(
                    f"{self._base_url(printer)}/printer/gcode/script",
                    headers=self._headers(printer),
                    json={"script": "\n".join(lines)},
                )
                resp.raise_for_status()
            return True, f"Sent Klipper temp G-code ({', '.join(lines)})"
        except Exception as exc:
            return False, f"Moonraker temperature command failed: {exc}"

    async def _post_action(self, printer: dict[str, Any], path: str) -> tuple[bool, str]:
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(
                    f"{self._base_url(printer)}{path}", headers=self._headers(printer)
                )
                resp.raise_for_status()
            return True, f"Moonraker action {path} succeeded"
        except Exception as exc:
            return False, f"Moonraker action failed: {exc}"

    async def send_command(
        self,
        printer: dict[str, Any],
        command: str,
        params: dict[str, Any],
    ) -> tuple[bool, str]:
        script = ""
        if command == "home":
            script = "G28"
        elif command == "home_z":
            script = "G28 Z"
        elif command == "motors_off":
            script = "M84"
        elif command == "extrude":
            dist = max(1.0, min(100.0, float(params.get("distance", 10.0))))
            script = f"M83\nG1 E{dist:.1f} F300"
        elif command == "retract":
            dist = max(1.0, min(100.0, float(params.get("distance", 10.0))))
            script = f"M83\nG1 E-{dist:.1f} F300"
        elif command == "macro":
            name = str(params.get("name", "")).lower()
            macros = {
                "park": "G90\nG0 X10 Y10 F6000",
                "bed_level": "G28\nBED_MESH_CALIBRATE",
                "cooldown": "M104 S0\nM140 S0\nM141 S0",
            }
            script = macros.get(name, "")
            if not script:
                return False, f"Unknown macro: {name}"
        elif command == "gcode":
            script = str(params.get("script", "")).strip()
            if not script:
                return False, "Empty G-code command"
        elif command == "jog":
            axis = str(params.get("axis", "X")).upper()
            if axis not in ("X", "Y", "Z"):
                return False, "Invalid axis"
            dist = max(-100.0, min(100.0, float(params.get("distance", 10.0))))
            feed = 900 if axis == "Z" else 3000
            script = f"G91\nG0 {axis}{dist:.1f} F{feed}\nG90"
        elif command == "speed_profile":
            lvl = max(1, min(4, int(params.get("level", 2))))
            pct_map = {1: 50, 2: 100, 3: 124, 4: 166}
            script = f"M220 S{pct_map[lvl]}"
        elif command == "set_fan":
            pct = max(0, min(100, int(params.get("pct", 0))))
            pwm = int(round((pct / 100.0) * 255))
            script = f"M106 S{pwm}"
        elif command == "set_all_fans":
            pct = max(0, min(100, int(params.get("pct", 0))))
            pwm = int(round((pct / 100.0) * 255))
            script = f"M106 S{pwm}\nM106 P2 S{pwm}\nM106 P3 S{pwm}" if pct > 0 else "M107\nM106 P2 S0\nM106 P3 S0"
        elif command == "chamber_light":
            val = 1 if params.get("on") else 0
            script = f"SET_PIN PIN=caselight VALUE={val}"
        elif command == "filament":
            action = str(params.get("action", "load")).lower()
            script = "M83\nG1 E-40 F300" if action == "unload" else "M83\nG1 E40 F300"
        else:
            return False, f"Unknown Klipper command: {command}"

        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.post(
                    f"{self._base_url(printer)}/printer/gcode/script",
                    headers=self._headers(printer),
                    json={"script": script},
                )
                resp.raise_for_status()
            return True, f"Sent Klipper command ({command})"
        except Exception as exc:
            return False, f"Moonraker command failed: {exc}"

    def default_camera_url(self, printer: dict[str, Any]) -> str:
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        if ip:
            return f"http://{ip}/webcam/?action=stream"
        return ""
