from __future__ import annotations

import json
import re
from typing import Any

import httpx

from ..database import get_setting, log_activity, update_settings

ORCA_GITHUB_PROFILES_API = (
    "https://api.github.com/repos/OrcaSlicer/OrcaSlicer/contents/resources/profiles"
)

# Built-in hybrid catalog grounded in OrcaSlicer/OrcaSlicer profiles + SLA vendors
BUILTIN_CATALOG: list[dict[str, Any]] = [
    # --- FDM ---
    {
        "process": "FDM",
        "brand": "Bambu Lab",
        "orca_vendor": "BBL",
        "adapter_type": "bambu_mqtt",
        "connection_label": "Bambu Lab LAN MQTT + Network Plugin (Port 8883)",
        "default_port": 8883,
        "models": [
            {"model": "H2D", "build_x_mm": 350, "build_y_mm": 320, "build_z_mm": 325, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "TPU", "PA-CF", "PC", "PET-CF"]},
            {"model": "P2S", "build_x_mm": 256, "build_y_mm": 256, "build_z_mm": 256, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA", "TPU", "PA-CF"]},
            {"model": "P1S", "build_x_mm": 256, "build_y_mm": 256, "build_z_mm": 256, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA", "TPU"]},
            {"model": "P1P", "build_x_mm": 256, "build_y_mm": 256, "build_z_mm": 256, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
            {"model": "X1C", "build_x_mm": 256, "build_y_mm": 256, "build_z_mm": 256, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC", "TPU"]},
            {"model": "X1E", "build_x_mm": 256, "build_y_mm": 256, "build_z_mm": 256, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC", "PPA-CF"]},
            {"model": "A1", "build_x_mm": 256, "build_y_mm": 256, "build_z_mm": 256, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
            {"model": "A1 Mini", "build_x_mm": 180, "build_y_mm": 180, "build_z_mm": 180, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
        ],
    },
    {
        "process": "FDM",
        "brand": "Qidi",
        "orca_vendor": "Qidi",
        "adapter_type": "qidi_moonraker",
        "connection_label": "Universal Klipper / Moonraker + Crowsnest (Port 7125)",
        "default_port": 7125,
        "models": [
            {"model": "Q2", "build_x_mm": 270, "build_y_mm": 270, "build_z_mm": 256, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC", "TPU"]},
            {"model": "X-Max 4", "build_x_mm": 390, "build_y_mm": 390, "build_z_mm": 340, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC", "PET-CF"]},
            {"model": "Plus 4", "build_x_mm": 305, "build_y_mm": 305, "build_z_mm": 280, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC"]},
            {"model": "Q1 Pro", "build_x_mm": 245, "build_y_mm": 245, "build_z_mm": 240, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "TPU"]},
            {"model": "X-Max 3", "build_x_mm": 325, "build_y_mm": 325, "build_z_mm": 315, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC"]},
        ],
    },
    {
        "process": "FDM",
        "brand": "Elegoo",
        "orca_vendor": "Elegoo",
        "adapter_type": "qidi_moonraker",
        "connection_label": "Universal Klipper / Moonraker (Port 7125)",
        "default_port": 7125,
        "models": [
            {"model": "Neptune 4", "build_x_mm": 225, "build_y_mm": 225, "build_z_mm": 265, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
            {"model": "Neptune 4 Pro", "build_x_mm": 225, "build_y_mm": 225, "build_z_mm": 265, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
            {"model": "Neptune 4 Plus", "build_x_mm": 320, "build_y_mm": 320, "build_z_mm": 385, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
            {"model": "Neptune 4 Max", "build_x_mm": 420, "build_y_mm": 420, "build_z_mm": 480, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
            {"model": "Centauri Carbon", "build_x_mm": 256, "build_y_mm": 256, "build_z_mm": 256, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF"]},
            {"model": "OrangeStorm Giga", "build_x_mm": 800, "build_y_mm": 800, "build_z_mm": 1000, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
        ],
    },
    {
        "process": "FDM",
        "brand": "Creality",
        "orca_vendor": "Creality",
        "adapter_type": "qidi_moonraker",
        "connection_label": "Universal Klipper / Moonraker (Port 7125)",
        "default_port": 7125,
        "models": [
            {"model": "K2 Plus", "build_x_mm": 350, "build_y_mm": 350, "build_z_mm": 350, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "TPU"]},
            {"model": "K1 Max", "build_x_mm": 300, "build_y_mm": 300, "build_z_mm": 300, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA", "TPU"]},
            {"model": "K1C", "build_x_mm": 220, "build_y_mm": 220, "build_z_mm": 250, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "PA-CF", "TPU"]},
            {"model": "Ender-3 V3", "build_x_mm": 220, "build_y_mm": 220, "build_z_mm": 250, "has_heated_chamber": False, "materials": ["PLA", "PETG", "TPU"]},
        ],
    },
    {
        "process": "FDM",
        "brand": "Voron",
        "orca_vendor": "Voron",
        "adapter_type": "qidi_moonraker",
        "connection_label": "Universal Klipper / Moonraker (Port 7125)",
        "default_port": 7125,
        "models": [
            {"model": "Voron 2.4 350", "build_x_mm": 350, "build_y_mm": 350, "build_z_mm": 330, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC"]},
            {"model": "Voron 2.4 300", "build_x_mm": 300, "build_y_mm": 300, "build_z_mm": 280, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF"]},
            {"model": "Voron Trident 300", "build_x_mm": 300, "build_y_mm": 300, "build_z_mm": 250, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF"]},
            {"model": "Voron 0.2", "build_x_mm": 120, "build_y_mm": 120, "build_z_mm": 120, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA"]},
        ],
    },
    {
        "process": "FDM",
        "brand": "Prusa",
        "orca_vendor": "Prusa",
        "adapter_type": "qidi_moonraker",
        "connection_label": "Universal Klipper / Moonraker (Port 7125)",
        "default_port": 7125,
        "models": [
            {"model": "CORE One", "build_x_mm": 250, "build_y_mm": 220, "build_z_mm": 270, "has_heated_chamber": True, "materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "TPU"]},
            {"model": "MK4S", "build_x_mm": 250, "build_y_mm": 210, "build_z_mm": 220, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA", "TPU"]},
            {"model": "XL", "build_x_mm": 360, "build_y_mm": 360, "build_z_mm": 360, "has_heated_chamber": False, "materials": ["PLA", "PETG", "ABS", "ASA", "TPU"]},
        ],
    },
    # --- SLA ---
    {
        "process": "SLA",
        "brand": "Formlabs",
        "orca_vendor": "",
        "adapter_type": "formlabs_local",
        "connection_label": "Formlabs PreFormServer Local API (Port 44388)",
        "default_port": 44388,
        "models": [
            {"model": "Form 4", "build_x_mm": 200, "build_y_mm": 125, "build_z_mm": 210, "has_heated_chamber": True, "materials": ["Grey V5", "Clear V5", "Black V5", "White V5", "Tough 2000", "Tough 1500", "Draft V2"]},
            {"model": "Form 4L", "build_x_mm": 353, "build_y_mm": 196, "build_z_mm": 350, "has_heated_chamber": True, "materials": ["Grey V5", "Clear V5", "Black V5", "Tough 2000", "Draft V2"]},
            {"model": "Form Studio 1", "build_x_mm": 200, "build_y_mm": 125, "build_z_mm": 210, "has_heated_chamber": True, "materials": ["Clear V5", "Grey V5", "Black V5", "Tough 2000", "BioMed Clear", "High Temp"]},
            {"model": "Form 3+", "build_x_mm": 145, "build_y_mm": 145, "build_z_mm": 185, "has_heated_chamber": True, "materials": ["Grey V4", "Clear V4", "Tough 2000", "High Temp"]},
        ],
    },
    {
        "process": "SLA",
        "brand": "HeyGears",
        "orca_vendor": "",
        "adapter_type": "formlabs_local",
        "connection_label": "Local SLA Queue / PreForm-Compatible Endpoint",
        "default_port": 44388,
        "models": [
            {"model": "UltraCraft Reflex", "build_x_mm": 218, "build_y_mm": 123, "build_z_mm": 220, "has_heated_chamber": True, "materials": ["PAS10", "PAP10", "PARP10", "PAU10", "PAC10"]},
            {"model": "UltraCraft Reflex RS", "build_x_mm": 218, "build_y_mm": 123, "build_z_mm": 220, "has_heated_chamber": True, "materials": ["PAS10", "PAP10", "PARP10", "PAU10"]},
            {"model": "UltraCraft Reflex Turbo", "build_x_mm": 218, "build_y_mm": 123, "build_z_mm": 220, "has_heated_chamber": True, "materials": ["PAS10", "PAP10", "PARP10"]},
            {"model": "UltraCraft A2D", "build_x_mm": 192, "build_y_mm": 120, "build_z_mm": 180, "has_heated_chamber": True, "materials": ["Model Resin", "Dental Resin", "Tough Resin"]},
        ],
    },
    {
        "process": "SLA",
        "brand": "Elegoo",
        "orca_vendor": "",
        "adapter_type": "formlabs_local",
        "connection_label": "Local SLA Queue / LAN Endpoint",
        "default_port": 3030,
        "models": [
            {"model": "Saturn 4 Ultra", "build_x_mm": 218, "build_y_mm": 122, "build_z_mm": 220, "has_heated_chamber": False, "materials": ["Standard Resin", "8K Grey", "ABS-Like 3.0", "Clear Resin", "Tough Resin"]},
            {"model": "Saturn 4 Ultra 16K", "build_x_mm": 211, "build_y_mm": 118, "build_z_mm": 220, "has_heated_chamber": True, "materials": ["Standard Resin", "8K Grey", "ABS-Like 3.0", "Tough Resin"]},
            {"model": "Mars 5 Ultra", "build_x_mm": 153, "build_y_mm": 77, "build_z_mm": 165, "has_heated_chamber": False, "materials": ["Standard Resin", "ABS-Like 3.0", "Clear Resin"]},
            {"model": "Jupiter SE", "build_x_mm": 277, "build_y_mm": 156, "build_z_mm": 300, "has_heated_chamber": False, "materials": ["Standard Resin", "ABS-Like 3.0", "Tough Resin"]},
        ],
    },
]


def _adapter_for_orca_vendor(vendor: str) -> tuple[str, int, str]:
    v = vendor.lower()
    if v in ("bbl", "bambu", "bambulab"):
        return "bambu_mqtt", 8883, "Bambu Lab LAN MQTT + Network Plugin (Port 8883)"
    return "qidi_moonraker", 7125, "Universal Klipper / Moonraker (Port 7125)"


def get_merged_catalog() -> dict[str, Any]:
    """Return built-in catalog merged with any cached OrcaSlicer GitHub vendor sync."""
    raw_cached = get_setting("orca_github_vendors_json", "")
    synced_vendors: list[str] = []
    if raw_cached:
        try:
            synced_vendors = json.loads(raw_cached)
        except Exception:
            synced_vendors = []

    entries = [dict(e) for e in BUILTIN_CATALOG]
    known_orca = {e.get("orca_vendor", "").lower() for e in entries if e.get("orca_vendor")}
    for v in synced_vendors:
        if v.lower() in known_orca or v.lower() in ("default", "fallback", "generic"):
            continue
        adapter_type, port, label = _adapter_for_orca_vendor(v)
        entries.append(
            {
                "process": "FDM",
                "brand": v,
                "orca_vendor": v,
                "adapter_type": adapter_type,
                "connection_label": label,
                "default_port": port,
                "models": [],
                "from_orca_github": True,
            }
        )

    return {
        "source_repo": "https://github.com/OrcaSlicer/OrcaSlicer",
        "orca_synced_vendors": len(synced_vendors),
        "catalog": entries,
    }


async def sync_orca_github_vendors() -> dict[str, Any]:
    """Fetch the live list of printer manufacturers from OrcaSlicer/OrcaSlicer GitHub resources/profiles."""
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "Additiv3-OS/1.2"}
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(ORCA_GITHUB_PROFILES_API, headers=headers)
        resp.raise_for_status()
        items = resp.json()

    vendors = sorted(
        item["name"]
        for item in items
        if isinstance(item, dict) and item.get("type") == "dir" and item.get("name")
    )
    update_settings({"orca_github_vendors_json": json.dumps(vendors)})
    log_activity(
        f"Synced {len(vendors)} FDM printer manufacturers from OrcaSlicer GitHub repository.",
        category="system",
        level="success",
    )
    merged = get_merged_catalog()
    merged["synced_now"] = len(vendors)
    return merged


async def fetch_orca_vendor_models(vendor: str) -> list[dict[str, Any]]:
    """Fetch machine model names for a specific vendor from OrcaSlicer GitHub resources/profiles/{vendor}/machine."""
    safe_vendor = re.sub(r"[^A-Za-z0-9_.-]", "", vendor)
    if not safe_vendor:
        return []
    url = f"{ORCA_GITHUB_PROFILES_API}/{safe_vendor}/machine"
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "Additiv3-OS/1.2"}
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(url, headers=headers)
            if resp.status_code != 200:
                return []
            items = resp.json()
    except Exception:
        return []

    seen: set[str] = set()
    models: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        fname = str(item.get("name", ""))
        if not fname.endswith(".json"):
            continue
        low = fname.lower()
        if any(skip in low for skip in ("common", "base", "template", "fdm_")):
            continue
        # Strip trailing nozzle size & extension e.g. "Bambu Lab H2D 0.4 nozzle.json" -> "H2D"
        clean = fname[:-5]
        clean = re.sub(r"\s+\d+\.\d+\s*nozzle.*$", "", clean, flags=re.I).strip()
        if clean.lower().startswith(safe_vendor.lower() + " "):
            clean = clean[len(safe_vendor) :].strip()
        if clean and clean not in seen:
            seen.add(clean)
            models.append(
                {
                    "model": clean,
                    "build_x_mm": 256,
                    "build_y_mm": 256,
                    "build_z_mm": 256,
                    "has_heated_chamber": False,
                    "materials": ["PLA", "PETG", "ABS", "ASA", "TPU"],
                }
            )
    return models[:60]
