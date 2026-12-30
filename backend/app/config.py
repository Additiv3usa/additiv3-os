from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BASE_DIR.parent
DATA_DIR = BASE_DIR / "data"
UPLOADS_DIR = DATA_DIR / "uploads"
SLICED_DIR = DATA_DIR / "sliced"
COVERS_DIR = DATA_DIR / "covers"
WATCH_DIR = DATA_DIR / "orca_watch"
SLICER_MODELS_DIR = DATA_DIR / "slicer_models"
PROFILES_DIR = BASE_DIR / "profiles" / "orca"
FRONTEND_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"
DB_PATH = DATA_DIR / "printflow.db"

for _d in (DATA_DIR, UPLOADS_DIR, SLICED_DIR, COVERS_DIR, WATCH_DIR, SLICER_MODELS_DIR, PROFILES_DIR):
    _d.mkdir(parents=True, exist_ok=True)

DEFAULT_SETTINGS: dict[str, str] = {
    # App runtime mode: "dev" (Simulation) or "prod" (Live Hardware)
    "app_mode": "dev",
    # Bambu Lab Network Plugin & Third-Party Integration
    "bambu_connection_mode": "network_plugin",  # network_plugin | developer_mode | local_server
    "bambu_network_plugin_path": os.environ.get("BAMBU_NETWORK_PLUGIN_PATH", ""),
    "bambu_connect_path": os.environ.get("BAMBU_CONNECT_PATH", ""),
    "bambu_local_server_url": os.environ.get("BAMBU_LOCAL_SERVER_URL", "http://127.0.0.1:8080"),
    "bambu_local_server_api_key": "",
    # Slicers (Windows defaults)
    "orca_slicer_path": os.environ.get(
        "ORCA_SLICER_PATH", r"C:\Program Files\OrcaSlicer\orca-slicer.exe"
    ),
    "orca_profiles_dir": str(PROFILES_DIR),
    "preform_server_url": os.environ.get("PREFORM_SERVER_URL", "http://127.0.0.1:44388"),
    "preform_server_path": os.environ.get(
        "PREFORM_SERVER_PATH",
        r"C:\Program Files\Formlabs\PreForm\PreFormServer.exe",
    ),
    "allow_slicer_simulation_fallback": "true",
    # Dispatching
    "auto_dispatch_enabled": "true",
    "require_exact_color_match": "true",
    "auto_slice_incoming_quotes": "true",
    # Website Admin Dashboard integration
    "website_sync_enabled": "false",
    "website_api_url": "",
    "website_auth_header": "Authorization",
    "website_auth_token": "",
    "website_poll_interval_sec": "60",
    "webhook_secret": "change-me-local-secret",
    "website_field_map": '{"id":"id","customer_name":"customer_name","part_name":"part_name","process":"manufacturing_process","material":"material","color":"color","detail_level":"detail_level","infill_density":"infill_density","quantity":"quantity","file_url":"file_url","priority":"priority"}',
    # Camera / media
    "ffmpeg_path": os.environ.get("FFMPEG_PATH", "ffmpeg"),
    "shop_name": "Additiv3 OS",
    # Low-Stock Reorder Email Pipeline (SMTP)
    "low_stock_email_enabled": "true",
    "low_stock_email_to": "admin@additiv3.com",
    "low_stock_cooldown_hours": "24",
    "smtp_host": os.environ.get("SMTP_HOST", "smtp.gmail.com"),
    "smtp_port": os.environ.get("SMTP_PORT", "587"),
    "smtp_use_tls": "true",
    "smtp_username": os.environ.get("SMTP_USERNAME", "admin@additiv3.com"),
    "smtp_password": os.environ.get("SMTP_PASSWORD", ""),
    "smtp_from": os.environ.get("SMTP_FROM", "Additiv3 OS <admin@additiv3.com>"),
    # Persisted custom Material display order per Process (JSON: {"FDM": [...], "SLA": [...]})
    "inventory_material_order": "{}",
}
