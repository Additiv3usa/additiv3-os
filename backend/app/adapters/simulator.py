from __future__ import annotations

import math
import random
import time
from datetime import datetime, timezone
from typing import Any

from .base import BasePrinterAdapter, PrinterTelemetry


MATERIAL_TEMPS: dict[str, tuple[float, float, float]] = {
    # material -> (nozzle_c, bed_c, chamber_c)
    "PLA": (215.0, 58.0, 32.0),
    "PETG": (245.0, 75.0, 38.0),
    "TPU": (228.0, 45.0, 30.0),
    "ABS": (265.0, 100.0, 58.0),
    "ASA": (265.0, 105.0, 60.0),
    "PA-CF": (290.0, 100.0, 62.0),
    "PET-CF": (285.0, 95.0, 55.0),
    "PC": (280.0, 110.0, 65.0),
}


def _approach(current: float, target: float, rate: float) -> float:
    if abs(target - current) <= rate:
        return target + random.uniform(-0.3, 0.3)
    step = rate if target > current else -rate
    return current + step + random.uniform(-0.25, 0.25)


class SimulatedPrinterAdapter(BasePrinterAdapter):
    """Physics-based fleet simulator for testing the entire shop without hardware."""

    def __init__(self) -> None:
        # Track active simulated prints per printer_id
        self._active: dict[str, dict[str, Any]] = {}
        # Manual temperature overrides per printer_id
        self._manual_targets: dict[str, dict[str, float]] = {}
        # Simulated machine control states (lights, speed, fans)
        self._controls: dict[str, dict[str, Any]] = {}

    async def send_command(
        self,
        printer: dict[str, Any],
        command: str,
        params: dict[str, Any],
    ) -> tuple[bool, str]:
        st = self._controls.setdefault(
            printer["id"],
            {
                "chamber_light": "on",
                "speed_level": 2,
                "cooling_fan_pct": 0,
                "aux_fan_pct": 0,
                "chamber_fan_pct": 0,
            },
        )
        if command == "chamber_light":
            st["chamber_light"] = "on" if params.get("on") else "off"
            return True, f"Chamber light turned {st['chamber_light']} on {printer['name']}"
        if command == "speed_profile":
            lvl = max(1, min(4, int(params.get("level", 2))))
            st["speed_level"] = lvl
            names = {1: "Silent", 2: "Standard", 3: "Sport", 4: "Ludicrous"}
            return True, f"Speed profile set to {names[lvl]} on {printer['name']}"
        if command == "set_fan":
            fan = str(params.get("fan", "part")).lower()
            pct = max(0, min(100, int(params.get("pct", 0))))
            key = {"part": "cooling_fan_pct", "aux": "aux_fan_pct", "exhaust": "chamber_fan_pct"}.get(fan, "cooling_fan_pct")
            st[key] = pct
            return True, f"{fan.title()} fan set to {pct}% on {printer['name']}"
        if command == "set_all_fans":
            pct = max(0, min(100, int(params.get("pct", 0))))
            st["cooling_fan_pct"] = pct
            st["aux_fan_pct"] = pct
            st["chamber_fan_pct"] = pct
            return True, f"All fans set to {pct}% on {printer['name']}"
        if command == "home":
            return True, f"Homed all axes (G28) on {printer['name']}"
        if command == "home_z":
            return True, f"Homed Z axis (G28 Z) on {printer['name']}"
        if command == "motors_off":
            return True, f"Steppers disabled (M84) on {printer['name']}"
        if command == "extrude":
            dist = float(params.get("distance", 10.0))
            return True, f"Extruded {dist:.1f}mm filament on {printer['name']}"
        if command == "retract":
            dist = float(params.get("distance", 10.0))
            return True, f"Retracted {dist:.1f}mm filament on {printer['name']}"
        if command == "macro":
            name = str(params.get("name", ""))
            if name == "cooldown":
                self._manual_targets[printer["id"]] = {"nozzle": 0.0, "bed": 0.0, "chamber": 0.0}
            return True, f"Executed macro '{name}' on {printer['name']}"
        if command == "gcode":
            script = str(params.get("script", "")).strip()
            return True, f"ok — executed `{script}` on {printer['name']}"
        if command == "jog":
            return True, f"Jogged {params.get('axis','X')} by {params.get('distance',10)}mm on {printer['name']}"
        if command == "filament":
            return True, f"Filament {params.get('action','load')} triggered on {printer['name']}"
        return False, f"Unknown command: {command}"

    async def set_temperatures(
        self,
        printer: dict[str, Any],
        nozzle_target: float | None = None,
        bed_target: float | None = None,
        chamber_target: float | None = None,
    ) -> tuple[bool, str]:
        pid = printer["id"]
        is_sla = printer["process"] == "SLA"
        cur = self._manual_targets.setdefault(pid, {})
        parts: list[str] = []
        if not is_sla and nozzle_target is not None:
            cur["nozzle"] = float(nozzle_target)
            parts.append(f"Nozzle {nozzle_target:.0f}°C")
        if not is_sla and bed_target is not None:
            cur["bed"] = float(bed_target)
            parts.append(f"Bed {bed_target:.0f}°C")
        if chamber_target is not None:
            cur["chamber"] = float(chamber_target)
            parts.append(f"{'Tank' if is_sla else 'Chamber'} {chamber_target:.0f}°C")
        return True, f"Set targets on {printer['name']}: {', '.join(parts) if parts else 'unchanged'}"

    async def poll(self, printer: dict[str, Any]) -> PrinterTelemetry:
        pid = printer["id"]
        is_sla = printer["process"] == "SLA"
        status = printer["status"]
        nozzle = float(printer["nozzle_temp"])
        bed = float(printer["bed_temp"])
        chamber = float(printer["chamber_temp"])
        progress = float(printer["progress_pct"])
        eta = int(printer["eta_minutes"])

        sim_job = self._active.get(pid)
        overrides = self._manual_targets.get(pid, {})

        if status == "printing":
            mat = (sim_job or {}).get("material") or printer["loaded_material"]
            if is_sla:
                n_target, b_target = 0.0, 0.0
                c_target = overrides.get("chamber", 35.0)
                nozzle, bed = 0.0, 0.0
                chamber = _approach(chamber, c_target if c_target > 0 else 25.0, 1.4)
            else:
                def_n, def_b, def_c = MATERIAL_TEMPS.get(
                    mat.upper(), (220.0, 60.0, 34.0)
                )
                if not printer.get("has_heated_chamber"):
                    def_c = min(def_c, 38.0)
                n_target = overrides.get("nozzle", def_n)
                b_target = overrides.get("bed", def_b)
                c_target = overrides.get("chamber", def_c)
                nozzle = _approach(nozzle, n_target if n_target > 0 else 26.0, 14.0)
                bed = _approach(bed, b_target if b_target > 0 else 24.5, 6.0)
                chamber = _approach(chamber, c_target if c_target > 0 else 24.0, 2.0)

            # Advance print progress smoothly once heated (fast enough to watch in demo!)
            heated = is_sla or (nozzle >= max(160.0, n_target - 8) and bed >= max(24.0, b_target - 6))
            if heated:
                est_total_min = max(12, int((sim_job or {}).get("estimated_time_min", 45)))
                delta = random.uniform(1.1, 2.2)
                progress = min(100.0, progress + delta)
                eta = max(0, int(round(est_total_min * (1.0 - progress / 100.0))))

            if progress >= 100.0:
                status = "bed_clear_wait"
                progress = 100.0
                eta = 0
                n_target, b_target, c_target = 0.0, 0.0, 0.0
                self._active.pop(pid, None)
                self._manual_targets.pop(pid, None)
        elif status == "paused":
            n_target = overrides.get("nozzle", float(printer["nozzle_target"]))
            b_target = overrides.get("bed", float(printer["bed_target"]))
            c_target = overrides.get("chamber", float(printer["chamber_target"]))
            if not is_sla:
                nozzle = _approach(nozzle, n_target if n_target > 0 else 26.0, 8.0)
                bed = _approach(bed, b_target if b_target > 0 else 24.5, 4.0)
            chamber = _approach(chamber, c_target if c_target > 0 else 24.0, 1.5)
        else:
            # Idle / bed_clear_wait: honor manual preheat targets, or cool down toward ambient
            n_target = 0.0 if is_sla else overrides.get("nozzle", float(printer["nozzle_target"]))
            b_target = 0.0 if is_sla else overrides.get("bed", float(printer["bed_target"]))
            c_target = overrides.get("chamber", float(printer["chamber_target"]))
            if is_sla:
                nozzle, bed = 0.0, 0.0
                chamber = _approach(chamber, c_target if c_target > 0 else 25.0, 1.5)
            else:
                nozzle = _approach(nozzle, n_target if n_target > 0 else 26.0, 14.0)
                bed = _approach(bed, b_target if b_target > 0 else 24.5, 6.0)
                chamber = _approach(chamber, c_target if c_target > 0 else 24.0, 2.0)

        ctrl = self._controls.get(pid, {})
        total_layers = 240 if status in ("printing", "paused") else 0
        cur_layer = int(round((progress / 100.0) * total_layers)) if total_layers else 0
        is_h2d = "H2D" in (printer.get("model") or "").upper()
        speed_lvl = int(ctrl.get("speed_level", 2))
        speed_mag_map = {1: 50, 2: 100, 3: 124, 4: 166}

        import json as _json
        raw_ams = _json.loads(printer.get("ams_slots_json") or "[]")
        ams_units = []
        if raw_ams:
            ams_units.append(
                {
                    "id": "0",
                    "humidity": "2",
                    "humidity_raw": 24,
                    "temp": 29.4,
                    "dry_time": 0,
                    "slots": [
                        {
                            "slot": s.get("slot", i + 1),
                            "tray_id": i,
                            "material": s.get("material", "PLA"),
                            "color": s.get("color", "Black"),
                            "hex": s.get("hex", "#71717a"),
                            "remain_pct": max(15, 88 - i * 14),
                            "active": i == 0 and status == "printing",
                        }
                        for i, s in enumerate(raw_ams)
                    ],
                }
            )

        extra = {
            "layer_num": cur_layer,
            "total_layer_num": total_layers,
            "speed_level": speed_lvl,
            "speed_mag": speed_mag_map.get(speed_lvl, 100),
            "chamber_light": ctrl.get("chamber_light", "on" if status == "printing" else "off"),
            "cooling_fan_pct": ctrl.get("cooling_fan_pct", 80 if status == "printing" and not is_sla else 0),
            "aux_fan_pct": ctrl.get("aux_fan_pct", 40 if status == "printing" and not is_sla else 0),
            "chamber_fan_pct": ctrl.get("chamber_fan_pct", 30 if status == "printing" else 0),
            "hms_errors": [],
            "ams_units": ams_units,
            "is_dual_nozzle": is_h2d,
            "nozzle2_temp": round(max(24.0, nozzle * 0.18 + 20.0), 1) if is_h2d else None,
            "nozzle2_target": 0.0 if is_h2d else None,
            "active_extruder": 0,
        }

        return PrinterTelemetry(
            status=status,
            nozzle_temp=round(max(0.0, nozzle), 1),
            nozzle_target=round(n_target, 1),
            bed_temp=round(max(0.0, bed), 1),
            bed_target=round(b_target, 1),
            chamber_temp=round(max(18.0, chamber), 1),
            chamber_target=round(c_target, 1),
            progress_pct=round(progress, 1),
            eta_minutes=eta,
            extra=extra,
        )

    async def start_print(
        self,
        printer: dict[str, Any],
        job: dict[str, Any],
        sliced_file_path: str,
    ) -> tuple[bool, str]:
        self._manual_targets.pop(printer["id"], None)
        self._active[printer["id"]] = {
            "job_id": job["id"],
            "part_name": job["part_name"],
            "material": job["material"],
            "estimated_time_min": job.get("estimated_time_min") or 45,
            "started_at": time.time(),
        }
        return True, f"Simulated print started on {printer['name']}"

    async def pause(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return True, f"Paused simulated print on {printer['name']}"

    async def resume(self, printer: dict[str, Any]) -> tuple[bool, str]:
        return True, f"Resumed simulated print on {printer['name']}"

    async def cancel(self, printer: dict[str, Any]) -> tuple[bool, str]:
        self._active.pop(printer["id"], None)
        self._manual_targets.pop(printer["id"], None)
        return True, f"Cancelled simulated print on {printer['name']}"


def render_simulated_camera_svg(printer: dict[str, Any]) -> bytes:
    """Renders a crisp, live-animated SVG camera frame with industrial HUD overlay."""
    t = time.time()
    is_sla = printer["process"] == "SLA"
    status = printer["status"]
    progress = float(printer.get("progress_pct") or 0.0)
    is_printing = status == "printing"

    # Animated gantry/head position
    head_x = 180 + (math.sin(t * 2.2) * 70 if is_printing else 0)
    head_y = 148 - (progress * 0.48)
    part_h = max(4.0, progress * 0.56)
    part_y = 196 - part_h

    accent = (
        "#10b981"
        if status == "printing"
        else "#f59e0b"
        if status in ("paused", "bed_clear_wait")
        else "#ef4444"
        if status == "error"
        else "#38bdf8"
    )
    now_str = datetime.now(timezone.utc).strftime("%H:%M:%S UTC")
    job_label = (printer.get("current_job_name") or "STANDBY — BUILD PLATE READY")[:34]

    if is_sla:
        scene = f"""
        <!-- SLA Resin Vat -->
        <rect x="92" y="165" width="176" height="44" rx="6" fill="#0f172a" stroke="#334155" stroke-width="2"/>
        <rect x="98" y="176" width="164" height="26" rx="3" fill="#0284c7" fill-opacity="0.32"/>
        <!-- UV Light Glow when printing -->
        {"<rect x='110' y='182' width='140' height='12' rx='4' fill='#818cf8' fill-opacity='0.65'/>" if is_printing else ""}
        <!-- Inverted Z Build Platform -->
        <rect x="174" y="54" width="12" height="{int(70 + (100-progress)*0.32)}" fill="#475569"/>
        <rect x="122" y="{int(120 + (100-progress)*0.32)}" width="116" height="12" rx="2" fill="#94a3b8"/>
        <rect x="148" y="{int(132 + (100-progress)*0.32)}" width="64" height="{int(part_h * 0.65)}" rx="3" fill="#38bdf8" fill-opacity="0.78" stroke="#7dd3fc"/>
        """
        temp_hud = f"TANK/CHM {printer['chamber_temp']:.1f}°C  |  RESIN: {printer['loaded_material']}"
    else:
        scene = f"""
        <!-- CoreXY Build Plate Grid -->
        <polygon points="62,216 298,216 266,174 94,174" fill="#1e293b" stroke="#475569" stroke-width="1.5"/>
        <line x1="120" y1="174" x2="104" y2="216" stroke="#334155" stroke-width="1"/>
        <line x1="180" y1="174" x2="180" y2="216" stroke="#334155" stroke-width="1"/>
        <line x1="240" y1="174" x2="256" y2="216" stroke="#334155" stroke-width="1"/>
        <line x1="78" y1="195" x2="282" y2="195" stroke="#334155" stroke-width="1"/>
        <!-- Printed Part Layer Stack -->
        <rect x="146" y="{part_y:.1f}" width="68" height="{part_h:.1f}" rx="2" fill="{accent}" fill-opacity="0.65" stroke="#e2e8f0" stroke-width="1"/>
        <!-- Gantry Bar & Printhead -->
        <rect x="44" y="{head_y - 12:.1f}" width="272" height="5" fill="#475569"/>
        <rect x="{head_x - 16:.1f}" y="{head_y - 22:.1f}" width="32" height="24" rx="4" fill="#0f172a" stroke="#94a3b8" stroke-width="1.5"/>
        <polygon points="{head_x - 4:.1f},{head_y + 2:.1f} {head_x + 4:.1f},{head_y + 2:.1f} {head_x:.1f},{head_y + 10:.1f}" fill="#f97316"/>
        """
        temp_hud = (
            f"NOZ {printer['nozzle_temp']:.0f}°C  |  "
            f"BED {printer['bed_temp']:.0f}°C  |  "
            f"CHM {printer['chamber_temp']:.0f}°C"
        )

    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 240" width="360" height="240">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#090d16"/>
          <stop offset="100%" stop-color="#111827"/>
        </linearGradient>
      </defs>
      <rect width="360" height="240" fill="url(#bg)"/>
      {scene}
      <!-- Top HUD -->
      <rect x="0" y="0" width="360" height="28" fill="#020617" fill-opacity="0.82"/>
      <circle cx="14" cy="14" r="4.5" fill="{accent}"/>
      <text x="26" y="18" fill="#f8fafc" font-family="Consolas, monospace" font-size="11" font-weight="bold">{printer['name']}</text>
      <text x="348" y="18" text-anchor="end" fill="#94a3b8" font-family="Consolas, monospace" font-size="10">SIM CAM • {now_str}</text>
      <!-- Bottom HUD -->
      <rect x="0" y="206" width="360" height="34" fill="#020617" fill-opacity="0.86"/>
      <text x="10" y="220" fill="#cbd5e1" font-family="Consolas, monospace" font-size="10">{temp_hud}</text>
      <text x="10" y="233" fill="#94a3b8" font-family="Consolas, monospace" font-size="9.5">{job_label}</text>
      <text x="350" y="227" text-anchor="end" fill="{accent}" font-family="Consolas, monospace" font-size="12" font-weight="bold">{progress:.0f}%</text>
    </svg>"""
    return svg.encode("utf-8")
