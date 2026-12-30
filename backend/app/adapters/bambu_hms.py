from __future__ import annotations

from typing import Any

# Common Bambu Lab HMS error descriptions (inspired by greghesp/ha-bambulab)
HMS_KNOWN_CODES: dict[str, tuple[str, str]] = {
    "0300_0100_0001_0001": ("serious", "Heatbed temperature abnormal — check heater or NTC sensor"),
    "0300_0200_0001_0001": ("serious", "Nozzle temperature abnormal — check hotend thermistor/heater"),
    "0300_0300_0001_0001": ("common", "Hotend fan speed abnormal or stalled"),
    "0300_0300_0001_0002": ("common", "Part cooling fan speed abnormal"),
    "0300_0400_0001_0001": ("common", "Chamber temperature sensor or heater abnormal"),
    "0300_0D00_0001_0003": ("common", "Build plate localization marker not detected"),
    "0300_1200_0002_0001": ("common", "Front toolhead cover fell off"),
    "0300_4000_0002_0001": ("info", "Print paused by user"),
    "0500_0300_0001_0002": ("common", "Filament runout detected"),
    "0700_0100_0001_0001": ("common", "AMS communication error — check 4-pin/6-pin bus cable"),
    "0700_2000_0002_0001": ("common", "AMS slot filament runout — load replacement spool"),
    "0700_2000_0002_0002": ("common", "AMS failed to feed filament into extruder — check PTFE & tangle"),
    "0700_2000_0002_0003": ("common", "AMS failed to pull back filament — check cutter & spool resistance"),
    "0700_2000_0002_0004": ("common", "AMS filament broken inside hub or extruder"),
    "0700_4000_0002_0001": ("common", "AMS assist motor overloaded — spool tangled or stuck"),
    "0C00_0100_0001_0001": ("info", "First-layer inspection warning — check bed adhesion"),
    "0C00_0300_0002_0001": ("serious", "AI spaghetti / print defect detected"),
    "0C00_0300_0003_0001": ("common", "Build plate mismatch detected — verify plate type"),
}


def format_hms_code(attr: int, code: int) -> str:
    hi = f"{attr:08X}"
    lo = f"{code:08X}"
    return f"{hi[:4]}_{hi[4:]}_{lo[:4]}_{lo[4:]}"


def decode_hms_list(raw_hms: Any) -> list[dict[str, str]]:
    """Decode Bambu MQTT print.hms entries into readable alerts with Bambu Wiki links."""
    if not isinstance(raw_hms, list):
        return []
    decoded: list[dict[str, str]] = []
    for item in raw_hms:
        if not isinstance(item, dict):
            continue
        try:
            attr = int(item.get("attr", 0))
            code = int(item.get("code", 0))
        except Exception:
            continue
        short_code = format_hms_code(attr, code)
        full_code = f"HMS_{short_code}"
        sev_bits = (code >> 16) & 0xFFFF
        default_sev = (
            "fatal"
            if sev_bits == 1
            else "serious"
            if sev_bits == 2
            else "common"
            if sev_bits == 3
            else "info"
        )
        known = HMS_KNOWN_CODES.get(short_code)
        severity = known[0] if known else default_sev
        desc = known[1] if known else f"Printer diagnostic alert ({full_code}) — click Wiki for steps"
        decoded.append(
            {
                "code": full_code,
                "severity": severity,
                "description": desc,
                "wiki_url": f"https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/{short_code}",
            }
        )
    return decoded
