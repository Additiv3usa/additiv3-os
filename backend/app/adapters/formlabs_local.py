from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from ..database import get_setting
from .base import BasePrinterAdapter, PrinterTelemetry


async def await_formlabs_operation(
    client: httpx.AsyncClient,
    base_url: str,
    resp: httpx.Response,
    timeout_sec: float = 180.0,
) -> dict[str, Any]:
    """Handle both synchronous 200 OK and asynchronous 202 Accepted (OperationAcceptedModel) responses."""
    resp.raise_for_status()
    data = resp.json() if resp.content else {}
    if resp.status_code != 202:
        return data

    op_url = data.get("operationUrl") or (
        f"/operations/{data['operationId']}/" if data.get("operationId") else ""
    )
    if not op_url:
        return data

    full_op_url = op_url if op_url.startswith("http") else f"{base_url.rstrip('/')}/{op_url.lstrip('/')}"
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        op_resp = await client.get(full_op_url)
        op_resp.raise_for_status()
        op_data = op_resp.json()
        st = str(op_data.get("status", "")).upper()
        if st == "SUCCEEDED":
            return op_data.get("result") if isinstance(op_data.get("result"), dict) else op_data
        if st == "FAILED":
            err = op_data.get("result", {}).get("error") if isinstance(op_data.get("result"), dict) else op_data
            raise RuntimeError(f"Formlabs operation failed: {err}")
        await asyncio.sleep(0.5)
    raise TimeoutError(f"Timed out waiting for Formlabs operation {full_op_url}")


class FormlabsLocalAdapter(BasePrinterAdapter):
    """
    Formlabs Local API v0.9.30 adapter (PreFormServer on http://127.0.0.1:44388)
    for Formlabs Form 4, Form 4L, Form Studio 1, Form 3/3+, etc.
    """

    def __init__(self) -> None:
        self._cleared_finish: set[str] = set()
        self._material_code_map: dict[str, str] = {}
        self._material_cache_ts: float = 0.0
        self._last_discover_attempt: dict[str, float] = {}

    def acknowledge_bed_cleared(self, printer: dict[str, Any]) -> None:
        self._cleared_finish.add(printer["id"])

    def _preform_url(self) -> str:
        return get_setting("preform_server_url", "http://127.0.0.1:44388").rstrip("/")

    async def _ensure_material_map(self, client: httpx.AsyncClient, base: str) -> dict[str, str]:
        """Cache material_code -> human-readable label from GET /list-materials/."""
        if self._material_code_map and (time.monotonic() - self._material_cache_ts) < 600:
            return self._material_code_map
        try:
            r = await client.get(f"{base}/list-materials/", timeout=5.0)
            if r.status_code == 200:
                mapping: dict[str, str] = {}
                for pt in r.json().get("printer_types", []) or []:
                    for mat in pt.get("materials", []) or []:
                        label = str(mat.get("label") or "").strip()
                        if mat.get("material_code") and label:
                            mapping[str(mat["material_code"])] = label
                        for ms in mat.get("material_settings", []) or []:
                            mc = ms.get("material_code")
                            if mc and label:
                                mapping[str(mc)] = label
                if mapping:
                    self._material_code_map = mapping
                    self._material_cache_ts = time.monotonic()
        except Exception:
            pass
        return self._material_code_map

    def _parse_cartridges(
        self, raw_cartridges: Any, mat_map: dict[str, str]
    ) -> list[dict[str, Any]]:
        if not isinstance(raw_cartridges, dict):
            return []
        parsed: list[dict[str, Any]] = []
        for cid, info in raw_cartridges.items():
            if not isinstance(info, dict):
                continue
            code = str(info.get("cartridgeMaterialCode") or "")
            orig = float(info.get("cartridgeOriginalVolume_mL") or 1000.0)
            disp = float(info.get("cartridgeEstimatedVolumeDispensed_mL") or 0.0)
            rem = max(0.0, round(orig - disp, 1))
            pct = max(0, min(100, int(round((rem / max(1.0, orig)) * 100.0))))
            parsed.append(
                {
                    "id": str(cid),
                    "material_code": code,
                    "material_label": mat_map.get(code, code or "Unknown Resin"),
                    "remaining_ml": rem,
                    "original_ml": round(orig, 1),
                    "dispensed_ml": round(disp, 1),
                    "remaining_pct": pct,
                }
            )
        return parsed

    async def discover_devices(
        self, timeout_seconds: int = 5, ip_address: str = ""
    ) -> list[dict[str, Any]]:
        """Run POST /discover-devices/ and return full GET /devices/ list."""
        base = self._preform_url()
        body: dict[str, Any] = {"timeout_seconds": max(1, min(30, timeout_seconds))}
        if ip_address.strip():
            body["ip_address"] = ip_address.strip().strip("<>")
        async with httpx.AsyncClient(timeout=float(timeout_seconds) + 15.0) as client:
            resp = await client.post(f"{base}/discover-devices/", json=body)
            await await_formlabs_operation(client, base, resp, timeout_sec=timeout_seconds + 15.0)
            list_resp = await client.get(f"{base}/devices/")
            list_resp.raise_for_status()
            mat_map = await self._ensure_material_map(client, base)
            devices = list_resp.json().get("devices", []) or []
            for d in devices:
                tcode = str(d.get("tank_material_code") or "")
                d["tank_material_label"] = mat_map.get(tcode, tcode)
                d["cartridges_parsed"] = self._parse_cartridges(d.get("cartridge_data"), mat_map)
            return devices

    async def test_connection(self, printer: dict[str, Any]) -> dict[str, Any]:
        """Step-by-step PreFormServer v0.9.30 & Formlabs device diagnostics."""
        base = self._preform_url()
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        serial = (printer.get("serial_number") or "").strip()
        checks: list[dict[str, Any]] = []

        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                # 1. Check PreFormServer API version (GET /)
                r_root = await client.get(f"{base}/")
                r_root.raise_for_status()
                ver_info = r_root.json() if r_root.content else {}
                checks.append(
                    {
                        "step": f"PreFormServer ({base})",
                        "ok": True,
                        "detail": f"Online — API {ver_info.get('api_version') or ver_info.get('version') or 'v0.9.30'}",
                    }
                )

                # 2. Check optional Formlabs Dashboard login state (GET /user/)
                try:
                    r_user = await client.get(f"{base}/user/")
                    if r_user.status_code == 200:
                        u = r_user.json()
                        checks.append(
                            {
                                "step": "Formlabs Account",
                                "ok": True,
                                "detail": f"Signed in as {u.get('email') or u.get('username') or 'Formlabs User'}",
                            }
                        )
                    else:
                        checks.append(
                            {
                                "step": "Formlabs Account (Optional)",
                                "ok": True,
                                "detail": "Local LAN mode (not signed in to Dashboard)",
                            }
                        )
                except Exception:
                    checks.append(
                        {
                            "step": "Formlabs Account (Optional)",
                            "ok": True,
                            "detail": "Local LAN mode",
                        }
                    )

                # 3. Trigger POST /discover-devices/ for this IP (or broadcast)
                disc_body: dict[str, Any] = {"timeout_seconds": 4}
                if ip:
                    disc_body["ip_address"] = ip
                r_disc = await client.post(f"{base}/discover-devices/", json=disc_body)
                await await_formlabs_operation(client, base, r_disc, timeout_sec=15.0)

                # 4. Query GET /devices/ and match printer
                r_devs = await client.get(f"{base}/devices/")
                r_devs.raise_for_status()
                devs = r_devs.json().get("devices", []) or []
                matched = self._match_device(devs, serial, ip)
                if matched:
                    mat_map = await self._ensure_material_map(client, base)
                    t_label = mat_map.get(str(matched.get("tank_material_code") or ""), matched.get("tank_material_code") or "None")
                    checks.append(
                        {
                            "step": "Formlabs Printer Match",
                            "ok": bool(matched.get("is_connected", True)),
                            "detail": (
                                f"Found {matched.get('id')} ({matched.get('product_name')}) — "
                                f"Status: {matched.get('status')}, Tank: {t_label}, "
                                f"ReadyNow: {matched.get('ready_to_print_now')}"
                            ),
                        }
                    )
                else:
                    checks.append(
                        {
                            "step": "Formlabs Printer Match",
                            "ok": False,
                            "detail": f"PreFormServer sees {len(devs)} device(s), none matching IP '{ip}' or Serial '{serial}'.",
                        }
                    )
        except Exception as exc:
            checks.append(
                {
                    "step": f"PreFormServer ({base})",
                    "ok": False,
                    "detail": f"Unreachable ({exc}). Launch PreFormServer.exe --port 44388 on this miniPC.",
                }
            )
            return {"ok": False, "checks": checks}

        return {"ok": all(c["ok"] for c in checks), "checks": checks}

    def _match_device(
        self, devices: list[dict[str, Any]], serial: str, ip: str
    ) -> dict[str, Any] | None:
        sn_l = serial.strip().lower()
        ip_c = ip.strip().strip("<>")
        for dev in devices:
            dev_id = str(dev.get("id") or "").lower()
            dev_ip = str(dev.get("ip_address") or "")
            if (sn_l and sn_l == dev_id) or (ip_c and ip_c == dev_ip):
                return dev
        return None

    async def poll(self, printer: dict[str, Any]) -> PrinterTelemetry:
        base = self._preform_url()
        pid = printer["id"]
        serial = (printer.get("serial_number") or "").strip()
        ip = (printer.get("ip_address") or "").strip().strip("<>")

        try:
            async with httpx.AsyncClient(timeout=4.5) as client:
                # Poll GET /devices/ (exact v0.9.30 endpoint!)
                resp = await client.get(f"{base}/devices/")
                resp.raise_for_status()
                devices = resp.json().get("devices", []) or []
                matched = self._match_device(devices, serial, ip)

                # If not discovered yet, trigger a throttled POST /discover-devices/ once per 45s
                if not matched and (time.monotonic() - self._last_discover_attempt.get(pid, 0.0)) > 45.0:
                    self._last_discover_attempt[pid] = time.monotonic()
                    try:
                        disc_body: dict[str, Any] = {"timeout_seconds": 3}
                        if ip:
                            disc_body["ip_address"] = ip
                        r_d = await client.post(f"{base}/discover-devices/", json=disc_body, timeout=6.0)
                        if r_d.status_code == 200:
                            r_again = await client.get(f"{base}/devices/")
                            if r_again.status_code == 200:
                                matched = self._match_device(r_again.json().get("devices", []) or [], serial, ip)
                    except Exception:
                        pass

                mat_map = await self._ensure_material_map(client, base) if matched else {}
        except Exception as exc:
            return PrinterTelemetry(
                status="offline",
                last_error=f"PreFormServer unreachable at {base}: {exc}",
            )

        if not matched:
            return PrinterTelemetry(
                status="offline",
                last_error=f"Printer not in PreFormServer /devices/ (verify IP {ip or '—'} / Serial {serial or '—'} and click Discover).",
            )

        if not matched.get("is_connected", True):
            return PrinterTelemetry(
                status="offline",
                last_error=f"{matched.get('id')} is currently disconnected ({matched.get('status')}).",
            )

        raw_status = str(matched.get("status", "IDLE")).upper()
        if raw_status in ("PRINTING", "PREHEATING", "PAUSING", "PAUSED"):
            self._cleared_finish.discard(pid)

        status_map = {
            "PRINTING": "printing",
            "PREHEATING": "printing",
            "PAUSED": "paused",
            "PAUSING": "paused",
            "FINISHED": "bed_clear_wait",
            "COMPLETE": "bed_clear_wait",
            "ERROR": "error",
            "ABORTED": "idle",
            "IDLE": "idle",
            "READY": "idle",
        }
        status = status_map.get(raw_status, "idle")
        if status == "bed_clear_wait" and pid in self._cleared_finish:
            status = "idle"

        # Real Form4FamilyDeviceStatusModel fields
        rem_ms = int(matched.get("estimated_print_time_remaining_ms") or 0)
        eta_min = 0 if status == "idle" else max(0, int(round(rem_ms / 60000.0)))
        tank_code = str(matched.get("tank_material_code") or "")
        tank_label = mat_map.get(tank_code, tank_code) if tank_code else None
        cartridges = self._parse_cartridges(matched.get("cartridge_data"), mat_map)
        loaded_mat = tank_label or (cartridges[0]["material_label"] if cartridges else None)

        extra = {
            "formlabs_device_id": matched.get("id", ""),
            "product_name": matched.get("product_name", ""),
            "firmware_version": matched.get("firmware_version", ""),
            "connection_type": matched.get("connection_type", ""),
            "ready_to_print_now": bool(matched.get("ready_to_print_now", False)),
            "is_remote_print_enabled": bool(matched.get("is_remote_print_enabled", False)),
            "tank_id": matched.get("tank_id", ""),
            "tank_material_code": tank_code,
            "tank_material_label": tank_label or "",
            "cartridges": cartridges,
            "raw_status": raw_status,
        }

        return PrinterTelemetry(
            status=status,
            nozzle_temp=0.0,
            nozzle_target=0.0,
            bed_temp=0.0,
            bed_target=0.0,
            chamber_temp=float(matched.get("chamber_temperature") or 30.0),
            chamber_target=35.0 if status == "printing" else 0.0,
            progress_pct=0.0 if status == "idle" else float(matched.get("progress_percent") or 0.0),
            eta_minutes=eta_min,
            loaded_material=loaded_mat,
            last_error="",
            extra=extra,
        )

    async def start_print(
        self,
        printer: dict[str, Any],
        job: dict[str, Any],
        sliced_file_path: str,
    ) -> tuple[bool, str]:
        """Submit prepared scene to printer via exact v0.9.30 POST /scene/{scene_id}/print/ with smart print_now."""
        base = self._preform_url()
        target_printer = (printer.get("serial_number") or printer.get("ip_address") or "").strip()
        if not target_printer:
            return False, "Configure Formlabs Printer Serial Name or IP Address first"

        # Extract scene_id from job notes (set during slice_sla_with_preform)
        notes = job.get("notes") or ""
        scene_id = ""
        if "preform_scene:" in notes:
            scene_id = notes.split("preform_scene:")[1].split()[0].strip()

        try:
            async with httpx.AsyncClient(timeout=90.0) as client:
                # If scene_id is missing or expired, reload saved .form file via POST /load-form/
                if not scene_id and sliced_file_path and sliced_file_path.lower().endswith(".form"):
                    r_load = await client.post(
                        f"{base}/load-form/", json={"file": sliced_file_path}
                    )
                    load_res = await await_formlabs_operation(client, base, r_load, timeout_sec=60.0)
                    scene_id = str(load_res.get("id") or "default")
                scene_id = scene_id or "default"

                # Smart print_now: check device's ready_to_print_now flag first
                print_now = False
                try:
                    r_devs = await client.get(f"{base}/devices/", timeout=5.0)
                    if r_devs.status_code == 200:
                        matched = self._match_device(
                            r_devs.json().get("devices", []) or [],
                            printer.get("serial_number") or "",
                            printer.get("ip_address") or "",
                        )
                        if matched:
                            print_now = bool(matched.get("ready_to_print_now", False))
                except Exception:
                    print_now = False

                r_print = await client.post(
                    f"{base}/scene/{scene_id}/print/",
                    json={
                        "printer": target_printer,
                        "job_name": job.get("part_name", "Additiv3 SLA Job"),
                        "find_printer_timeout_seconds": 15,
                        "print_now": print_now,
                    },
                )
                print_res = await await_formlabs_operation(client, base, r_print, timeout_sec=120.0)
                job_id_out = print_res.get("job_id", "")
                mode_txt = "started immediately (ready_to_print_now=true)" if print_now else "uploaded to local printer queue"
            return True, f"Sent SLA job to {printer['name']} via PreFormServer ({mode_txt}{f', job_id={job_id_out}' if job_id_out else ''})"
        except Exception as exc:
            return False, f"PreFormServer /scene/{{id}}/print/ failed: {exc}"

    async def pause(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return False, "Pause directly on the Formlabs touchscreen or Dashboard"

    async def resume(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return False, "Resume directly on the Formlabs touchscreen or Dashboard"

    async def cancel(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return False, "Cancel directly on the Formlabs touchscreen or Dashboard"

    async def set_temperatures(
        self,
        printer: dict[str, Any],
        nozzle_target: float | None = None,
        bed_target: float | None = None,
        chamber_target: float | None = None,
    ) -> tuple[bool, str]:
        if chamber_target is not None:
            return False, "Formlabs SLA resin tank preheating is managed automatically by printer firmware during print start"
        return False, "Formlabs SLA printers do not have nozzle or bed heaters"
