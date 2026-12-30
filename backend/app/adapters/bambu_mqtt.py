from __future__ import annotations

import asyncio
import ftplib
import json
import socket
import ssl
import threading
import time
from pathlib import Path
from typing import Any

import httpx

from ..database import get_all_settings
from .bambu_hms import decode_hms_list
from .bambu_network_plugin import launch_bambu_connect
from .base import BasePrinterAdapter, PrinterTelemetry

try:
    import paho.mqtt.client as mqtt  # type: ignore
except ImportError:  # pragma: no cover
    mqtt = None


class _ImplicitFTPS(ftplib.FTP_TLS):
    """Bambu Lab LAN FTPS uses implicit TLS on port 990."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._sock = None

    @property
    def sock(self) -> Any:
        return self._sock

    @sock.setter
    def sock(self, value: Any) -> None:
        if value is not None and not isinstance(value, ssl.SSLSocket):
            value = self.context.wrap_socket(value)
        self._sock = value


class _BambuMqttSession:
    """Maintains a persistent LAN TLS MQTT (v3.1.1, port 8883) session per Bambu printer."""

    def __init__(self, ip: str, port: int, serial: str, access_code: str) -> None:
        self.ip = ip.strip().strip("<>")
        self.port = port or 8883
        self.serial = serial.strip().upper()
        self.access_code = access_code.strip()
        self.lock = threading.Lock()
        self.latest_print: dict[str, Any] = {}
        self.connected = False
        self.auth_rejected = False
        self.last_error = ""
        self.client: Any = None
        self._start()

    def _start(self) -> None:
        if mqtt is None:
            self.last_error = "paho-mqtt is not installed"
            return
        if not self.ip or not self.serial or not self.access_code:
            self.last_error = "Configure IP, Serial Number, and 8-char LAN Access Code"
            return
        if len(self.access_code) != 8:
            self.last_error = (
                f"LAN Access Code has {len(self.access_code)} characters — Bambu Access Codes "
                f"are always 8 characters. Check Settings → LAN Only Mode on the printer screen."
            )

        client = mqtt.Client(
            callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
            client_id=f"additiv3-{self.serial[-6:]}-{int(time.time()) % 1000}",
            protocol=mqtt.MQTTv311,
        )
        client.username_pw_set("bblp", self.access_code)
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        client.tls_set_context(ctx)

        def on_connect(c: Any, _userdata: Any, _flags: Any, rc: Any, _props: Any = None) -> None:
            rc_str = str(rc)
            is_ok = (hasattr(rc, "is_failure") and not rc.is_failure) or rc_str in ("0", "Success")
            if is_ok:
                self.connected = True
                self.auth_rejected = False
                self.last_error = ""
                c.subscribe(f"device/{self.serial}/report")
                c.publish(
                    f"device/{self.serial}/request",
                    json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
                )
            else:
                self.connected = False
                self.auth_rejected = True
                len_hint = (
                    f" (Entered {len(self.access_code)} chars — Bambu codes are always 8 chars!)"
                    if len(self.access_code) != 8
                    else " — verify the 8-char Access Code & LAN Only Mode on the printer touchscreen."
                )
                self.last_error = f"Bambu MQTT {rc_str}{len_hint}"

        def on_disconnect(_c: Any, _userdata: Any, _flags: Any, rc: Any, _props: Any = None) -> None:
            self.connected = False
            # Never overwrite a specific auth rejection with generic 'Unspecified error'
            if self.auth_rejected:
                return
            rc_str = str(rc)
            if rc_str not in ("0", "Success"):
                self.last_error = f"Disconnected ({rc_str}) — check LAN Only Mode & Access Code"

        def on_message(_c: Any, _userdata: Any, msg: Any) -> None:
            try:
                payload = json.loads(msg.payload.decode("utf-8", errors="ignore"))
                if "print" in payload and isinstance(payload["print"], dict):
                    with self.lock:
                        self.latest_print.update(payload["print"])
            except Exception:
                pass

        client.on_connect = on_connect
        client.on_disconnect = on_disconnect
        client.on_message = on_message
        try:
            client.connect_async(self.ip, self.port, keepalive=30)
            client.loop_start()
            self.client = client
        except Exception as exc:
            self.last_error = f"MQTT connect error: {exc}"

    def publish_command(self, payload: dict[str, Any]) -> tuple[bool, str]:
        if not self.client or not self.connected:
            return False, self.last_error or "Bambu MQTT not connected"
        self.client.publish(f"device/{self.serial}/request", json.dumps(payload))
        return True, "Command published to Bambu printer"

    def close(self) -> None:
        if self.client:
            try:
                self.client.loop_stop()
                self.client.disconnect()
            except Exception:
                pass


class _BambuSsdpListener:
    """Passively listens on UDP 2021 for Bambu Lab LAN SSDP broadcasts to read DevName.bambu.com."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._by_serial: dict[str, str] = {}
        self._by_ip: dict[str, str] = {}
        self._started = False
        self._stop = False
        self._thread: threading.Thread | None = None

    def ensure_started(self) -> None:
        with self._lock:
            if self._started:
                return
            self._started = True
        t = threading.Thread(target=self._run, name="bambu-ssdp-listener", daemon=True)
        self._thread = t
        t.start()

    def _run(self) -> None:
        sock: socket.socket | None = None
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("", 2021))
            sock.settimeout(2.0)
        except Exception:
            if sock:
                try:
                    sock.close()
                except Exception:
                    pass
            return

        try:
            while not self._stop:
                try:
                    data, addr = sock.recvfrom(4096)
                except socket.timeout:
                    continue
                except OSError:
                    break
                text = data.decode("utf-8", errors="ignore")
                headers: dict[str, str] = {}
                for line in text.splitlines():
                    if ":" in line:
                        k, v = line.split(":", 1)
                        headers[k.strip().lower()] = v.strip()
                dev_name = headers.get("devname.bambu.com", "").strip()
                if not dev_name:
                    continue
                usn = headers.get("usn", "").strip().upper()
                loc_ip = headers.get("location", "").strip() or (addr[0] if addr else "")
                with self._lock:
                    if usn:
                        self._by_serial[usn] = dev_name
                    if loc_ip:
                        self._by_ip[loc_ip] = dev_name
        finally:
            try:
                sock.close()
            except Exception:
                pass

    def lookup(self, ip: str, serial: str) -> str | None:
        self.ensure_started()
        sn = serial.strip().upper()
        ip_c = ip.strip().strip("<>")
        with self._lock:
            if sn and sn in self._by_serial:
                return self._by_serial[sn]
            if ip_c and ip_c in self._by_ip:
                return self._by_ip[ip_c]
        return None


class BambuMqttAdapter(BasePrinterAdapter):
    """Real LAN-mode + Bambu Network Plugin / Connect adapter for H2D, P2S, and P1S printers."""

    def __init__(self) -> None:
        self._sessions: dict[str, _BambuMqttSession] = {}
        # Track printer IDs whose latest FINISH state has already been acknowledged as bed-cleared
        self._cleared_finish: set[str] = set()
        self._ssdp = _BambuSsdpListener()

    def acknowledge_bed_cleared(self, printer: dict[str, Any]) -> None:
        self._cleared_finish.add(printer["id"])

    async def fetch_device_name(self, printer: dict[str, Any]) -> str | None:
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        serial = (printer.get("serial_number") or "").strip().upper()
        if not ip and not serial:
            return None
        found = self._ssdp.lookup(ip, serial)
        if found:
            return found
        # Wait up to 5.5s for the next Bambu SSDP UDP 2021 broadcast packet
        for _ in range(22):
            await asyncio.sleep(0.25)
            found = self._ssdp.lookup(ip, serial)
            if found:
                return found
        return None

    def _get_session(self, printer: dict[str, Any]) -> _BambuMqttSession:
        pid = printer["id"]
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        port = int(printer.get("port") or 8883)
        serial = (printer.get("serial_number") or "").strip().upper()
        code = (printer.get("access_code") or "").strip()
        existing = self._sessions.get(pid)
        if existing and (
            existing.ip == ip
            and existing.port == port
            and existing.serial == serial
            and existing.access_code == code
        ):
            return existing
        if existing:
            existing.close()
        session = _BambuMqttSession(ip, port, serial, code)
        self._sessions[pid] = session
        return session

    async def test_connection(self, printer: dict[str, Any]) -> dict[str, Any]:
        """Run live step-by-step TCP, TLS, MQTT auth, and camera port checks for a Bambu printer."""
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        port = int(printer.get("port") or 8883)
        serial = (printer.get("serial_number") or "").strip().upper()
        code = (printer.get("access_code") or "").strip()
        checks: list[dict[str, Any]] = []

        if not ip:
            return {"ok": False, "checks": [{"step": "IP Address", "ok": False, "detail": "Missing IP address"}]}

        # 1. Credential format check
        checks.append(
            {
                "step": "Serial & 8-char Access Code",
                "ok": bool(serial) and len(code) == 8,
                "detail": f"Serial={len(serial)} chars (uppercase), Access Code={len(code)} chars"
                + ("" if len(code) == 8 else " — Bambu LAN Access Codes MUST be 8 characters!"),
            }
        )

        # 2. Port reachability (8883 MQTT, 990 FTPS, 322 RTSPS, 6000 Camera)
        def _probe_ports() -> dict[int, bool]:
            res: dict[int, bool] = {}
            for p in (port, 990, 322, 6000):
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(2.0)
                res[p] = s.connect_ex((ip, p)) == 0
                s.close()
            return res

        ports = await asyncio.to_thread(_probe_ports)
        checks.append(
            {
                "step": f"LAN Ports ({ip})",
                "ok": ports.get(port, False),
                "detail": ", ".join(f"{p}:{'OPEN' if ok else 'CLOSED'}" for p, ok in ports.items()),
            }
        )
        if not ports.get(port, False):
            return {"ok": False, "checks": checks}

        # 3. Live TLS + MQTT v3.1.1 auth handshake
        def _probe_mqtt() -> tuple[bool, str]:
            if mqtt is None:
                return False, "paho-mqtt not installed"
            result: list[tuple[bool, str]] = []
            c = mqtt.Client(
                callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
                protocol=mqtt.MQTTv311,
            )
            c.username_pw_set("bblp", code)
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            c.tls_set_context(ctx)

            def _on_conn(_cl: Any, _u: Any, _f: Any, rc: Any, _p: Any = None) -> None:
                ok_c = (hasattr(rc, "is_failure") and not rc.is_failure) or str(rc) in ("0", "Success")
                if ok_c:
                    result.append((True, "Authenticated as 'bblp' over TLS MQTT v3.1.1"))
                else:
                    result.append(
                        (
                            False,
                            f"Rejected by printer: {rc}. Re-check the 8-char Access Code on the printer screen under Settings → LAN Only Mode.",
                        )
                    )

            c.on_connect = _on_conn
            try:
                c.connect(ip, port, keepalive=15)
                c.loop_start()
                deadline = time.monotonic() + 3.0
                while not result and time.monotonic() < deadline:
                    time.sleep(0.1)
                c.loop_stop()
                c.disconnect()
            except Exception as exc:
                return False, f"TLS/MQTT exception: {exc}"
            return result[0] if result else (False, "Timed out waiting for MQTT CONNACK")

        mqtt_ok, mqtt_detail = await asyncio.to_thread(_probe_mqtt)
        checks.append({"step": "TLS MQTT Auth (bblp)", "ok": mqtt_ok, "detail": mqtt_detail})

        return {"ok": all(c["ok"] for c in checks), "checks": checks}

    async def poll(self, printer: dict[str, Any]) -> PrinterTelemetry:
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        serial = (printer.get("serial_number") or "").strip().upper()
        ssdp_name = self._ssdp.lookup(ip, serial) if (ip or serial) else None

        session = self._get_session(printer)
        if not session.connected and not session.latest_print:
            return PrinterTelemetry(
                status="offline",
                device_name=ssdp_name,
                last_error=session.last_error or "Waiting for Bambu LAN MQTT connection",
            )

        with session.lock:
            data = dict(session.latest_print)

        gcode_state = str(data.get("gcode_state", "IDLE")).upper()
        pid = printer["id"]
        if gcode_state in ("RUNNING", "PREPARE", "PAUSE"):
            # A new print started — reset finish acknowledgment
            self._cleared_finish.discard(pid)
        status_map = {
            "RUNNING": "printing",
            "PREPARE": "printing",
            "PAUSE": "paused",
            "FINISH": "bed_clear_wait",
            "FAILED": "error",
            "IDLE": "idle",
        }
        status = status_map.get(gcode_state, "idle")
        if status == "bed_clear_wait" and pid in self._cleared_finish:
            status = "idle"

        ams_slots: list[dict[str, Any]] | None = None
        ams_units: list[dict[str, Any]] = []
        loaded_material: str | None = None
        loaded_color: str | None = None
        ams_root = data.get("ams", {})
        tray_now = str(ams_root.get("tray_now", "")) if isinstance(ams_root, dict) else ""
        if isinstance(ams_root, dict) and isinstance(ams_root.get("ams"), list):
            parsed: list[dict[str, Any]] = []
            slot_idx = 1
            for u_idx, unit in enumerate(ams_root["ams"]):
                unit_slots: list[dict[str, Any]] = []
                for t_idx, tray in enumerate(unit.get("tray", [])):
                    tray_type = tray.get("tray_type")
                    abs_tray = str(u_idx * 4 + t_idx)
                    raw_col = str(tray.get("tray_color", "71717AFF"))
                    hex_col = f"#{raw_col[:6].lower()}" if len(raw_col) >= 6 else "#71717a"
                    remain_raw = tray.get("remain")
                    remain_pct = int(remain_raw) if isinstance(remain_raw, (int, float)) and remain_raw >= 0 else None
                    slot_obj = {
                        "slot": slot_idx,
                        "tray_id": u_idx * 4 + t_idx,
                        "material": tray_type or "Empty",
                        "color": tray.get("tray_sub_brands") or (hex_col if tray_type else "Empty"),
                        "hex": hex_col,
                        "remain_pct": remain_pct,
                        "active": tray_now == abs_tray,
                    }
                    unit_slots.append(slot_obj)
                    if tray_type:
                        parsed.append(
                            {
                                "slot": slot_idx,
                                "material": tray_type,
                                "color": tray.get("tray_sub_brands") or hex_col,
                                "hex": hex_col,
                            }
                        )
                    slot_idx += 1
                ams_units.append(
                    {
                        "id": str(unit.get("id", u_idx)),
                        "humidity": str(unit.get("humidity", "")),
                        "humidity_raw": unit.get("humidity_raw"),
                        "temp": float(unit.get("temp") or 0.0),
                        "dry_time": int(unit.get("dry_time") or 0),
                        "slots": unit_slots,
                    }
                )
            if parsed:
                ams_slots = parsed
                loaded_material = parsed[0]["material"]

        # External spool (vt_tray)
        vt_tray = data.get("vt_tray")
        external_spool = None
        if isinstance(vt_tray, dict) and vt_tray.get("tray_type"):
            raw_c = str(vt_tray.get("tray_color", "71717AFF"))
            external_spool = {
                "material": vt_tray.get("tray_type"),
                "color": vt_tray.get("tray_sub_brands") or f"#{raw_c[:6].lower()}",
                "hex": f"#{raw_c[:6].lower()}" if len(raw_c) >= 6 else "#71717a",
                "active": tray_now == "254",
            }

        # Fan speeds (Bambu reports 0..15 -> convert to 0..100%)
        def _fan_pct(raw_val: Any) -> int:
            try:
                v = int(str(raw_val).strip())
                return min(100, max(0, int(round((v / 15.0) * 100.0))))
            except Exception:
                return 0

        # Chamber / Work Lights
        chamber_light = "off"
        work_light = "off"
        for l_item in data.get("lights_report", []) or []:
            if isinstance(l_item, dict):
                node = str(l_item.get("node", ""))
                mode = str(l_item.get("mode", "off"))
                if node == "chamber_light":
                    chamber_light = mode
                elif node == "work_light":
                    work_light = mode

        # H2D Dual-Nozzle telemetry (left/right extruders via device.extruder.info)
        nozzle1_temp = float(data.get("nozzle_temper", 0.0))
        nozzle1_target = float(data.get("nozzle_target_temper", 0.0))
        nozzle2_temp: float | None = None
        nozzle2_target: float | None = None
        active_extruder = 0
        dev_block = data.get("device", {})
        if isinstance(dev_block, dict):
            ext_block = dev_block.get("extruder", {})
            if isinstance(ext_block, dict):
                ext_info = ext_block.get("info", [])
                if isinstance(ext_info, list) and len(ext_info) >= 2:
                    # Bambu H2D packs current & target in lower/upper 16 bits of 'temp' or separate fields
                    def _parse_ext_temp(entry: dict[str, Any]) -> tuple[float, float]:
                        raw_t = entry.get("temp")
                        if isinstance(raw_t, int) and raw_t > 65535:
                            cur_t = float(raw_t & 0xFFFF)
                            tgt_t = float((raw_t >> 16) & 0xFFFF)
                            return cur_t, tgt_t
                        return float(raw_t or 0.0), float(entry.get("target_temp") or 0.0)

                    t0, tgt0 = _parse_ext_temp(ext_info[0])
                    t1, tgt1 = _parse_ext_temp(ext_info[1])
                    if t0 > 0:
                        nozzle1_temp, nozzle1_target = t0, tgt0
                    nozzle2_temp, nozzle2_target = t1, tgt1
                if "state" in ext_block:
                    try:
                        active_extruder = int(ext_block.get("state", 0)) & 0x0F
                    except Exception:
                        active_extruder = 0

        extra = {
            "layer_num": int(data.get("layer_num") or 0),
            "total_layer_num": int(data.get("total_layer_num") or 0),
            "speed_level": int(data.get("spd_lvl") or 2),
            "speed_mag": int(data.get("spd_mag") or 100),
            "chamber_light": chamber_light,
            "work_light": work_light,
            "cooling_fan_pct": _fan_pct(data.get("cooling_fan_speed", 0)),
            "aux_fan_pct": _fan_pct(data.get("big_fan1_speed", 0)),
            "chamber_fan_pct": _fan_pct(data.get("big_fan2_speed", 0)),
            "heatbreak_fan_pct": _fan_pct(data.get("heatbreak_fan_speed", 0)),
            "hms_errors": decode_hms_list(data.get("hms", [])),
            "ams_units": ams_units,
            "external_spool": external_spool,
            "wifi_signal": str(data.get("wifi_signal", "")),
            "subtask_name": str(data.get("subtask_name", "")),
            "is_dual_nozzle": "H2D" in (printer.get("model") or "").upper() or nozzle2_temp is not None,
            "nozzle2_temp": round(nozzle2_temp, 1) if nozzle2_temp is not None else None,
            "nozzle2_target": round(nozzle2_target, 1) if nozzle2_target is not None else None,
            "active_extruder": active_extruder,
        }

        return PrinterTelemetry(
            status=status,
            nozzle_temp=nozzle1_temp,
            nozzle_target=nozzle1_target,
            bed_temp=float(data.get("bed_temper", 0.0)),
            bed_target=float(data.get("bed_target_temper", 0.0)),
            chamber_temp=float(data.get("chamber_temper", 25.0)),
            chamber_target=float(data.get("chamber_target_temper", 0.0)),
            progress_pct=0.0 if status == "idle" else float(data.get("mc_percent", 0.0)),
            eta_minutes=0 if status == "idle" else int(data.get("mc_remaining_time", 0)),
            loaded_material=loaded_material,
            loaded_color=loaded_color,
            ams_slots=ams_slots,
            device_name=ssdp_name,
            last_error=session.last_error,
            extra=extra,
        )

    async def start_print(
        self,
        printer: dict[str, Any],
        job: dict[str, Any],
        sliced_file_path: str,
    ) -> tuple[bool, str]:
        settings = get_all_settings()
        conn_mode = settings.get("bambu_connection_mode", "network_plugin")
        file_p = Path(sliced_file_path)
        if not file_p.exists():
            return False, f"Sliced 3MF file not found: {sliced_file_path}"

        # Mode 1: Bambu Network Plugin + Bambu Connect (Standard Authorized Firmware)
        if conn_mode == "network_plugin":
            ok, msg, _uri = launch_bambu_connect(
                str(file_p), job.get("part_name", file_p.stem)
            )
            return ok, msg

        # Mode 2: Bambu Local Server (Enterprise On-Prem HTTP SDK)
        if conn_mode == "local_server":
            base = settings.get("bambu_local_server_url", "http://127.0.0.1:8080").rstrip("/")
            api_key = settings.get("bambu_local_server_api_key", "")
            headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
            try:
                async with httpx.AsyncClient(timeout=30.0) as client:
                    with file_p.open("rb") as fh:
                        resp = await client.post(
                            f"{base}/api/v1/printers/{printer.get('serial_number') or printer['id']}/print",
                            headers=headers,
                            files={"file": (file_p.name, fh, "application/octet-stream")},
                            data={"job_name": job.get("part_name", file_p.stem)},
                        )
                        resp.raise_for_status()
                return True, f"Submitted '{file_p.name}' via Bambu Local Server ({base})"
            except Exception as exc:
                return False, f"Bambu Local Server print failed: {exc}"

        # Mode 3: LAN Only + Developer Mode (Direct Unrestricted FTPS + MQTT)
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        code = (printer.get("access_code") or "").strip()
        if not ip or not code:
            return False, "Missing Bambu IP or LAN Access Code"

        try:
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            ftps = _ImplicitFTPS(context=ctx)
            ftps.connect(ip, 990, timeout=15)
            ftps.login("bblp", code)
            ftps.prot_p()
            with file_p.open("rb") as fh:
                ftps.storbinary(f"STOR /{file_p.name}", fh)
            ftps.quit()
        except Exception as exc:
            return False, f"Bambu FTPS upload failed: {exc}"

        session = self._get_session(printer)
        return session.publish_command(
            {
                "print": {
                    "sequence_id": "1001",
                    "command": "project_file",
                    "param": "Metadata/plate_1.gcode",
                    "url": f"ftp:///{file_p.name}",
                    "subtask_name": job.get("part_name", file_p.stem),
                    "bed_leveling": True,
                    "flow_cali": False,
                    "vibration_cali": False,
                    "use_ams": bool(printer.get("ams_slots")),
                }
            }
        )

    async def pause(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return self._get_session(printer).publish_command(
            {"print": {"sequence_id": "1002", "command": "pause"}}
        )

    async def resume(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return self._get_session(printer).publish_command(
            {"print": {"sequence_id": "1003", "command": "resume"}}
        )

    async def cancel(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return self._get_session(printer).publish_command(
            {"print": {"sequence_id": "1004", "command": "stop"}}
        )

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
        return self._get_session(printer).publish_command(
            {
                "print": {
                    "sequence_id": "1005",
                    "command": "gcode_line",
                    "param": "\n".join(lines) + "\n",
                }
            }
        )

    async def send_command(
        self,
        printer: dict[str, Any],
        command: str,
        params: dict[str, Any],
    ) -> tuple[bool, str]:
        session = self._get_session(printer)
        if command == "chamber_light":
            mode = "on" if params.get("on") else "off"
            return session.publish_command(
                {
                    "system": {
                        "sequence_id": "2001",
                        "command": "ledctrl",
                        "led_node": "chamber_light",
                        "led_mode": mode,
                        "led_on_time": 500,
                        "led_off_time": 500,
                        "loop_times": 0,
                        "interval_time": 0,
                    }
                }
            )
        if command == "speed_profile":
            lvl = max(1, min(4, int(params.get("level", 2))))
            return session.publish_command(
                {"print": {"sequence_id": "2002", "command": "print_speed", "param": str(lvl)}}
            )
        if command == "set_fan":
            fan = str(params.get("fan", "part")).lower()
            pct = max(0, min(100, int(params.get("pct", 0))))
            pwm = int(round((pct / 100.0) * 255))
            p_code = {"part": "P1", "aux": "P2", "exhaust": "P3"}.get(fan, "P1")
            return session.publish_command(
                {"print": {"sequence_id": "2003", "command": "gcode_line", "param": f"M106 {p_code} S{pwm}\n"}}
            )
        if command == "set_all_fans":
            pct = max(0, min(100, int(params.get("pct", 0))))
            pwm = int(round((pct / 100.0) * 255))
            return session.publish_command(
                {
                    "print": {
                        "sequence_id": "2014",
                        "command": "gcode_line",
                        "param": f"M106 P1 S{pwm}\nM106 P2 S{pwm}\nM106 P3 S{pwm}\n",
                    }
                }
            )
        if command == "home":
            return session.publish_command(
                {"print": {"sequence_id": "2004", "command": "gcode_line", "param": "G28\n"}}
            )
        if command == "home_z":
            return session.publish_command(
                {"print": {"sequence_id": "2008", "command": "gcode_line", "param": "G28 Z\n"}}
            )
        if command == "motors_off":
            return session.publish_command(
                {"print": {"sequence_id": "2009", "command": "gcode_line", "param": "M84\n"}}
            )
        if command == "extrude":
            dist = max(1.0, min(100.0, float(params.get("distance", 10.0))))
            return session.publish_command(
                {"print": {"sequence_id": "2010", "command": "gcode_line", "param": f"M83\nG1 E{dist:.1f} F300\n"}}
            )
        if command == "retract":
            dist = max(1.0, min(100.0, float(params.get("distance", 10.0))))
            return session.publish_command(
                {"print": {"sequence_id": "2011", "command": "gcode_line", "param": f"M83\nG1 E-{dist:.1f} F300\n"}}
            )
        if command == "macro":
            name = str(params.get("name", "")).lower()
            macros = {
                "park": "G90\nG0 X10 Y10 F6000\n",
                "bed_level": "G28\nG29\n",
                "cooldown": "M104 S0\nM140 S0\nM141 S0\n",
            }
            gcode = macros.get(name)
            if not gcode:
                return False, f"Unknown macro: {name}"
            return session.publish_command(
                {"print": {"sequence_id": "2012", "command": "gcode_line", "param": gcode}}
            )
        if command == "gcode":
            script = str(params.get("script", "")).strip()
            if not script:
                return False, "Empty G-code command"
            return session.publish_command(
                {"print": {"sequence_id": "2013", "command": "gcode_line", "param": script + "\n"}}
            )
        if command == "jog":
            axis = str(params.get("axis", "X")).upper()
            if axis not in ("X", "Y", "Z"):
                return False, "Invalid axis"
            dist = max(-100.0, min(100.0, float(params.get("distance", 10.0))))
            feed = 900 if axis == "Z" else 3000
            return session.publish_command(
                {
                    "print": {
                        "sequence_id": "2005",
                        "command": "gcode_line",
                        "param": f"G91\nG0 {axis}{dist:.1f} F{feed}\nG90\n",
                    }
                }
            )
        if command == "filament":
            action = str(params.get("action", "load")).lower()
            if action == "unload":
                return session.publish_command(
                    {"print": {"sequence_id": "2006", "command": "unload_filament"}}
                )
            tray_id = int(params.get("tray_id", 0))
            return session.publish_command(
                {
                    "print": {
                        "sequence_id": "2007",
                        "command": "ams_change_filament",
                        "target": tray_id,
                        "curr_temp": 220,
                        "tar_temp": 220,
                    }
                }
            )
        return False, f"Unknown Bambu command: {command}"

    def default_camera_url(self, printer: dict[str, Any]) -> str:
        ip = (printer.get("ip_address") or "").strip().strip("<>")
        code = (printer.get("access_code") or "").strip()
        model = (printer.get("model") or "").upper()
        if not ip or not code:
            return ""
        # P1S streams JPEG frames over TLS port 6000; H2D/P2S support RTSPS port 322 (and port 6000 fallback)
        if "P1" in model:
            return f"bambu6000://{ip}"
        return f"rtsps://bblp:{code}@{ip}:322/streaming/live/1"
