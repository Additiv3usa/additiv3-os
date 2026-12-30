from __future__ import annotations

import asyncio
from collections import deque
import json
import time
from typing import Any

from fastapi import WebSocket

from ..adapters.bambu_mqtt import BambuMqttAdapter
from ..adapters.base import BasePrinterAdapter
from ..adapters.formlabs_local import FormlabsLocalAdapter
from ..adapters.qidi_moonraker import QidiMoonrakerAdapter
from ..adapters.simulator import SimulatedPrinterAdapter
from ..database import db_session, get_all_settings, log_activity, utc_now_iso
from ..models import row_to_job, row_to_printer
from .email_alerts import check_and_notify_low_stock


class FleetManager:
    """Coordinates printer adapters, telemetry polling, and WebSocket broadcasts."""

    def __init__(self) -> None:
        self.simulator = SimulatedPrinterAdapter()
        self.adapters: dict[str, BasePrinterAdapter] = {
            "bambu_mqtt": BambuMqttAdapter(),
            "qidi_moonraker": QidiMoonrakerAdapter(),
            "formlabs_local": FormlabsLocalAdapter(),
        }
        self._ws_clients: set[WebSocket] = set()
        self._poll_task: asyncio.Task[None] | None = None
        self._running = False
        # Rolling 90-second temperature history & G-code console ring buffers per printer
        self._temp_history: dict[str, deque[dict[str, Any]]] = {}
        self._console_logs: dict[str, deque[dict[str, str]]] = {}

    def get_temp_history(self, printer_id: str) -> list[dict[str, Any]]:
        return list(self._temp_history.get(printer_id, ()))

    def get_console_logs(self, printer_id: str) -> list[dict[str, str]]:
        return list(self._console_logs.get(printer_id, ()))

    def append_console(self, printer_id: str, direction: str, text: str) -> None:
        buf = self._console_logs.setdefault(printer_id, deque(maxlen=60))
        buf.append({"ts": utc_now_iso(), "dir": direction, "text": text})

    def get_adapter(self, printer: dict[str, Any]) -> BasePrinterAdapter:
        if printer.get("simulation_mode"):
            return self.simulator
        return self.adapters.get(printer.get("adapter_type", ""), self.simulator)

    async def register_ws(self, ws: WebSocket) -> None:
        await ws.accept()
        self._ws_clients.add(ws)
        await ws.send_json(self.build_snapshot())

    def unregister_ws(self, ws: WebSocket) -> None:
        self._ws_clients.discard(ws)

    def build_snapshot(self) -> dict[str, Any]:
        with db_session() as conn:
            p_rows = conn.execute("SELECT * FROM printers ORDER BY process DESC, brand, name").fetchall()
            j_rows = conn.execute(
                "SELECT * FROM jobs ORDER BY CASE status "
                "WHEN 'printing' THEN 1 WHEN 'paused' THEN 2 WHEN 'slicing' THEN 3 "
                "WHEN 'pending_slice' THEN 4 WHEN 'queued' THEN 5 "
                "WHEN 'completed' THEN 6 ELSE 7 END, queue_position ASC, created_at ASC"
            ).fetchall()
            logs = conn.execute(
                "SELECT id, level, category, message, created_at FROM activity_log ORDER BY id DESC LIMIT 40"
            ).fetchall()

        job_name_map = {r["id"]: r["part_name"] for r in j_rows}
        printer_name_map = {r["id"]: r["name"] for r in p_rows}
        cur_settings = get_all_settings()
        return {
            "type": "snapshot",
            "timestamp": utc_now_iso(),
            "app_mode": cur_settings.get("app_mode", "dev"),
            "bambu_connection_mode": cur_settings.get("bambu_connection_mode", "network_plugin"),
            "printers": [row_to_printer(r, job_name_map).model_dump() for r in p_rows],
            "jobs": [row_to_job(r, printer_name_map).model_dump() for r in j_rows],
            "activity": [dict(r) for r in logs],
        }

    async def broadcast_snapshot(self) -> None:
        if not self._ws_clients:
            return
        payload = self.build_snapshot()
        dead: list[WebSocket] = []
        for ws in list(self._ws_clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._ws_clients.discard(ws)

    def start_background_loop(self) -> None:
        if self._poll_task and not self._poll_task.done():
            return
        self._running = True
        self._poll_task = asyncio.create_task(self._loop())

    async def stop_background_loop(self) -> None:
        self._running = False
        if self._poll_task:
            self._poll_task.cancel()
            try:
                await self._poll_task
            except asyncio.CancelledError:
                pass

    async def _loop(self) -> None:
        while self._running:
            try:
                await self.poll_all_printers()
                await self.broadcast_snapshot()
            except Exception:
                pass
            await asyncio.sleep(1.5)

    async def poll_all_printers(self) -> None:
        with db_session() as conn:
            rows = conn.execute("SELECT * FROM printers WHERE enabled = 1").fetchall()
        printers = [dict(r) for r in rows]

        async def _poll_one(p: dict[str, Any]) -> None:
            adapter = self.get_adapter(p)
            telem = await adapter.poll(p)
            now = utc_now_iso()
            prev_status = p["status"]
            cur_job_id = p["current_job_id"]

            # Record rolling temperature history point for Mainsail live chart
            hist = self._temp_history.setdefault(p["id"], deque(maxlen=60))
            hist.append(
                {
                    "t": int(time.time()),
                    "nozzle": round(telem.nozzle_temp, 1),
                    "nozzle_target": round(telem.nozzle_target, 1),
                    "nozzle2": telem.extra.get("nozzle2_temp") if telem.extra else None,
                    "bed": round(telem.bed_temp, 1),
                    "bed_target": round(telem.bed_target, 1),
                    "chamber": round(telem.chamber_temp, 1),
                    "chamber_target": round(telem.chamber_target, 1),
                }
            )

            with db_session() as conn:
                new_ams = (
                    json.dumps(telem.ams_slots)
                    if telem.ams_slots is not None
                    else p["ams_slots_json"]
                )
                new_mat = telem.loaded_material or p["loaded_material"]
                new_col = telem.loaded_color or p["loaded_color"]
                new_telem_json = (
                    json.dumps(telem.extra)
                    if telem.extra
                    else p.get("telemetry_json", "{}")
                )
                synced_name = p["name"]
                did_sync_name = False
                if (
                    p.get("process") == "FDM"
                    and not p.get("simulation_mode")
                    and not p.get("custom_name_locked")
                    and telem.device_name
                    and telem.device_name.strip()
                    and telem.device_name.strip() != p["name"]
                ):
                    synced_name = telem.device_name.strip()
                    did_sync_name = True

                conn.execute(
                    """
                    UPDATE printers
                    SET name = ?, status = ?, nozzle_temp = ?, nozzle_target = ?,
                        bed_temp = ?, bed_target = ?, chamber_temp = ?, chamber_target = ?,
                        progress_pct = ?, eta_minutes = ?, loaded_material = ?,
                        loaded_color = ?, ams_slots_json = ?, telemetry_json = ?,
                        last_error = ?, last_seen = ?
                    WHERE id = ?
                    """,
                    (
                        synced_name,
                        telem.status,
                        telem.nozzle_temp,
                        telem.nozzle_target,
                        telem.bed_temp,
                        telem.bed_target,
                        telem.chamber_temp,
                        telem.chamber_target,
                        telem.progress_pct,
                        telem.eta_minutes,
                        new_mat,
                        new_col,
                        new_ams,
                        new_telem_json,
                        telem.last_error,
                        now,
                        p["id"],
                    ),
                )

                # Detect print completion transition & auto-deduct material inventory
                did_finish_job = False
                if prev_status == "printing" and telem.status == "bed_clear_wait" and cur_job_id:
                    did_finish_job = True
                    conn.execute(
                        "UPDATE jobs SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?",
                        (now, now, cur_job_id),
                    )
                    j_done = conn.execute(
                        "SELECT material, color, estimated_material_amount, estimated_time_min, process FROM jobs WHERE id = ?",
                        (cur_job_id,),
                    ).fetchone()
                    if j_done:
                        # Accumulate FDM vs. SLA specific maintenance metrics on completed jobs
                        add_hours = round(float(j_done["estimated_time_min"] or 0) / 60.0, 2)
                        used_mat = float(j_done["estimated_material_amount"] or 0)
                        if j_done["process"] == "SLA":
                            add_layers = int(telem.extra.get("total_layer_num") or 0) if telem.extra else 0
                            if add_layers == 0:
                                add_layers = max(100, int(float(j_done["estimated_time_min"] or 60) * 12))
                            add_resin_l = round(used_mat / 1000.0, 3)
                            conn.execute(
                                """
                                UPDATE printers
                                SET total_print_hours = total_print_hours + ?,
                                    total_layers = total_layers + ?,
                                    resin_consumed_l = resin_consumed_l + ?,
                                    ipa_wash_cycles = ipa_wash_cycles + 1
                                WHERE id = ?
                                """,
                                (add_hours, add_layers, add_resin_l, p["id"]),
                            )
                        else:
                            add_fil_kg = round(used_mat / 1000.0, 3)
                            conn.execute(
                                """
                                UPDATE printers
                                SET total_print_hours = total_print_hours + ?,
                                    nozzle_hours = nozzle_hours + ?,
                                    carbon_filter_hours = carbon_filter_hours + ?,
                                    filament_extruded_kg = filament_extruded_kg + ?
                                WHERE id = ?
                                """,
                                (add_hours, add_hours, add_hours, add_fil_kg, p["id"]),
                            )
                    if j_done and float(j_done["estimated_material_amount"] or 0) > 0:
                        used_amt = float(j_done["estimated_material_amount"])
                        sp = conn.execute(
                            "SELECT id, initial_amount, remaining_amount, container_state FROM material_spools "
                            "WHERE remaining_amount > 0 AND (assigned_printer_id = ? OR (LOWER(material) = LOWER(?) AND LOWER(color) = LOWER(?))) "
                            "ORDER BY CASE WHEN assigned_printer_id = ? THEN 0 WHEN container_state = 'opened' THEN 1 ELSE 2 END LIMIT 1",
                            (p["id"], j_done["material"], j_done["color"], p["id"]),
                        ).fetchone()
                        if sp:
                            new_rem = max(0.0, round(float(sp["remaining_amount"]) - used_amt, 1))
                            new_state = "empty" if new_rem <= 0 else ("opened" if sp["container_state"] == "sealed" else sp["container_state"])
                            conn.execute(
                                "UPDATE material_spools SET remaining_amount = ?, container_state = ?, updated_at = ? WHERE id = ?",
                                (new_rem, new_state, now, sp["id"]),
                            )

            if did_sync_name:
                log_activity(
                    f"Synced FDM printer name from device: '{p['name']}' → '{synced_name}'.",
                    category="printer",
                    level="info",
                )
            if did_finish_job:
                log_activity(
                    f"{synced_name} finished printing job {cur_job_id}. Waiting for operator to clear build plate.",
                    category="printer",
                    level="success",
                )
                try:
                    await check_and_notify_low_stock(force=False)
                except Exception:
                    pass

        await asyncio.gather(*[_poll_one(p) for p in printers], return_exceptions=True)

    async def start_job_on_printer(self, printer_id: str, job_id: str) -> tuple[bool, str]:
        with db_session() as conn:
            p_row = conn.execute("SELECT * FROM printers WHERE id = ?", (printer_id,)).fetchone()
            j_row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
            if not p_row:
                return False, "Printer not found"
            if not j_row:
                return False, "Job not found"
            printer = dict(p_row)
            job = dict(j_row)

        if printer["process"] != job["process"]:
            return False, f"Process mismatch: {printer['name']} is {printer['process']} but job is {job['process']}"
        if printer["status"] not in ("idle",):
            return False, f"{printer['name']} is currently {printer['status']} (must be idle)"

        adapter = self.get_adapter(printer)
        ok, msg = await adapter.start_print(printer, job, job.get("sliced_file_path") or "")
        if not ok:
            return False, msg

        now = utc_now_iso()
        with db_session() as conn:
            conn.execute(
                """
                UPDATE printers
                SET status = 'printing', progress_pct = 0.0, eta_minutes = ?,
                    current_job_id = ?, loaded_material = ?, loaded_color = ?, last_seen = ?
                WHERE id = ?
                """,
                (
                    job.get("estimated_time_min") or 45,
                    job["id"],
                    job["material"],
                    job["color"],
                    now,
                    printer["id"],
                ),
            )
            conn.execute(
                """
                UPDATE jobs
                SET status = 'printing', assigned_printer_id = ?,
                    started_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (printer["id"], now, now, job["id"]),
            )
        log_activity(
            f"Dispatched '{job['part_name']}' ({job['material']} {job['color']}) to {printer['name']}.",
            category="dispatch",
            level="info",
        )
        await self.broadcast_snapshot()
        return True, msg

    async def control_printer(self, printer_id: str, action: str) -> tuple[bool, str]:
        with db_session() as conn:
            p_row = conn.execute("SELECT * FROM printers WHERE id = ?", (printer_id,)).fetchone()
            if not p_row:
                return False, "Printer not found"
            printer = dict(p_row)

        adapter = self.get_adapter(printer)
        now = utc_now_iso()

        if action == "pause":
            ok, msg = await adapter.pause(printer)
            if ok:
                with db_session() as conn:
                    conn.execute("UPDATE printers SET status = 'paused', last_seen = ? WHERE id = ?", (now, printer_id))
                    if printer["current_job_id"]:
                        conn.execute("UPDATE jobs SET status = 'paused', updated_at = ? WHERE id = ?", (now, printer["current_job_id"]))
                log_activity(f"Paused {printer['name']}.", category="printer", level="warn")
            await self.broadcast_snapshot()
            return ok, msg

        if action == "resume":
            ok, msg = await adapter.resume(printer)
            if ok:
                with db_session() as conn:
                    conn.execute("UPDATE printers SET status = 'printing', last_seen = ? WHERE id = ?", (now, printer_id))
                    if printer["current_job_id"]:
                        conn.execute("UPDATE jobs SET status = 'printing', updated_at = ? WHERE id = ?", (now, printer["current_job_id"]))
                log_activity(f"Resumed {printer['name']}.", category="printer", level="info")
            await self.broadcast_snapshot()
            return ok, msg

        if action == "cancel":
            ok, msg = await adapter.cancel(printer)
            if ok:
                with db_session() as conn:
                    conn.execute(
                        "UPDATE printers SET status = 'idle', progress_pct = 0.0, eta_minutes = 0, current_job_id = NULL, last_seen = ? WHERE id = ?",
                        (now, printer_id),
                    )
                    if printer["current_job_id"]:
                        conn.execute(
                            "UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE id = ?",
                            (now, printer["current_job_id"]),
                        )
                log_activity(f"Cancelled active print on {printer['name']}.", category="printer", level="warn")
            await self.broadcast_snapshot()
            return ok, msg

        if action == "bed_cleared":
            adapter.acknowledge_bed_cleared(printer)
            with db_session() as conn:
                conn.execute(
                    "UPDATE printers SET status = 'idle', progress_pct = 0.0, eta_minutes = 0, current_job_id = NULL, last_seen = ? WHERE id = ?",
                    (now, printer_id),
                )
            log_activity(f"Build plate cleared on {printer['name']} — ready for next job.", category="printer", level="success")
            await self.broadcast_snapshot()
            return True, f"{printer['name']} marked ready (idle)"

        return False, f"Unknown action: {action}"

    async def set_printer_temperatures(
        self,
        printer_id: str,
        nozzle_target: float | None = None,
        bed_target: float | None = None,
        chamber_target: float | None = None,
    ) -> tuple[bool, str]:
        with db_session() as conn:
            p_row = conn.execute("SELECT * FROM printers WHERE id = ?", (printer_id,)).fetchone()
            if not p_row:
                return False, "Printer not found"
            printer = dict(p_row)

        is_sla = printer["process"] == "SLA"
        eff_nozzle = None if is_sla else nozzle_target
        eff_bed = None if is_sla else bed_target
        eff_chamber = chamber_target

        adapter = self.get_adapter(printer)
        ok, msg = await adapter.set_temperatures(
            printer,
            nozzle_target=eff_nozzle,
            bed_target=eff_bed,
            chamber_target=eff_chamber,
        )
        if not ok:
            return False, msg

        updates: list[str] = []
        params: list[Any] = []
        if eff_nozzle is not None:
            updates.append("nozzle_target = ?")
            params.append(float(eff_nozzle))
        if eff_bed is not None:
            updates.append("bed_target = ?")
            params.append(float(eff_bed))
        if eff_chamber is not None:
            updates.append("chamber_target = ?")
            params.append(float(eff_chamber))

        if updates:
            updates.append("last_seen = ?")
            params.append(utc_now_iso())
            params.append(printer_id)
            with db_session() as conn:
                conn.execute(f"UPDATE printers SET {', '.join(updates)} WHERE id = ?", params)

        log_activity(msg, category="printer", level="info")
        await self.broadcast_snapshot()
        return True, msg

    async def send_printer_command(
        self,
        printer_id: str,
        command: str,
        params: dict[str, Any],
    ) -> tuple[bool, str]:
        with db_session() as conn:
            p_row = conn.execute("SELECT * FROM printers WHERE id = ?", (printer_id,)).fetchone()
            if not p_row:
                return False, "Printer not found"
            printer = dict(p_row)
        adapter = self.get_adapter(printer)
        cmd_label = params.get("script") if command == "gcode" else f"{command} {params if params else ''}".strip()
        self.append_console(printer_id, "tx", str(cmd_label))
        ok, msg = await adapter.send_command(printer, command, params)
        self.append_console(printer_id, "rx" if ok else "err", msg)
        if ok:
            if command == "macro" and str(params.get("name", "")).lower() == "cooldown":
                with db_session() as conn:
                    conn.execute(
                        "UPDATE printers SET nozzle_target = 0, bed_target = 0, chamber_target = 0 WHERE id = ?",
                        (printer_id,),
                    )
            log_activity(f"{printer['name']}: {msg}", category="printer", level="info")
            await self.broadcast_snapshot()
        return ok, msg


fleet_manager = FleetManager()
