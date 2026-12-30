from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from .config import DB_PATH, DEFAULT_SETTINGS


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


INITIAL_FLEET: list[dict[str, Any]] = [
    # --- Formlabs SLA (2) ---
    {
        "id": "form4-1",
        "name": "Formlabs Form 4 #1",
        "brand": "Formlabs",
        "model": "Form 4",
        "process": "SLA",
        "adapter_type": "formlabs_local",
        "ip_address": "192.168.1.101",
        "port": 44388,
        "build_x_mm": 200,
        "build_y_mm": 125,
        "build_z_mm": 210,
        "has_heated_chamber": 1,
        "supported_materials": ["Clear V5", "Grey V5", "Black V5", "White V5", "Tough 2000", "Tough 1500", "Draft V2"],
        "loaded_material": "Grey V5",
        "loaded_color": "Grey",
        "ams_slots": [],
        "status": "idle",
        "chamber_temp": 31.0,
        "chamber_target": 35.0,
    },
    {
        "id": "formstudio1-1",
        "name": "Formlabs Form Studio 1 #1",
        "brand": "Formlabs",
        "model": "Form Studio 1",
        "process": "SLA",
        "adapter_type": "formlabs_local",
        "ip_address": "192.168.1.102",
        "port": 44388,
        "build_x_mm": 200,
        "build_y_mm": 125,
        "build_z_mm": 210,
        "has_heated_chamber": 1,
        "supported_materials": ["Clear V5", "Grey V5", "Black V5", "Tough 2000", "BioMed Clear", "High Temp"],
        "loaded_material": "Clear V5",
        "loaded_color": "Clear",
        "ams_slots": [],
        "status": "idle",
        "chamber_temp": 29.5,
        "chamber_target": 35.0,
    },
    # --- Bambu Lab H2D (2) ---
    {
        "id": "bambu-h2d-1",
        "name": "Bambu Lab H2D #1",
        "brand": "Bambu Lab",
        "model": "H2D",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.111",
        "port": 8883,
        "build_x_mm": 350,
        "build_y_mm": 320,
        "build_z_mm": 325,
        "has_heated_chamber": 1,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU", "PA-CF", "PC", "PET-CF"],
        "loaded_material": "PA-CF",
        "loaded_color": "Black",
        "ams_slots": [
            {"slot": 1, "material": "PA-CF", "color": "Black", "hex": "#18181b"},
            {"slot": 2, "material": "ABS", "color": "Black", "hex": "#27272a"},
            {"slot": 3, "material": "ASA", "color": "Grey", "hex": "#71717a"},
            {"slot": 4, "material": "PLA", "color": "White", "hex": "#f4f4f5"},
        ],
        "status": "idle",
        "nozzle_temp": 34.0,
        "bed_temp": 28.0,
        "chamber_temp": 27.0,
    },
    {
        "id": "bambu-h2d-2",
        "name": "Bambu Lab H2D #2",
        "brand": "Bambu Lab",
        "model": "H2D",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.112",
        "port": 8883,
        "build_x_mm": 350,
        "build_y_mm": 320,
        "build_z_mm": 325,
        "has_heated_chamber": 1,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU", "PA-CF", "PC", "PET-CF"],
        "loaded_material": "PETG",
        "loaded_color": "Black",
        "ams_slots": [
            {"slot": 1, "material": "PETG", "color": "Black", "hex": "#18181b"},
            {"slot": 2, "material": "PETG", "color": "White", "hex": "#f4f4f5"},
            {"slot": 3, "material": "PLA", "color": "Blue", "hex": "#2563eb"},
            {"slot": 4, "material": "PLA", "color": "Red", "hex": "#dc2626"},
        ],
        "status": "idle",
        "nozzle_temp": 31.0,
        "bed_temp": 26.0,
        "chamber_temp": 25.0,
    },
    # --- Bambu Lab P2S (3) ---
    {
        "id": "bambu-p2s-1",
        "name": "Bambu Lab P2S #1",
        "brand": "Bambu Lab",
        "model": "P2S",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.121",
        "port": 8883,
        "build_x_mm": 256,
        "build_y_mm": 256,
        "build_z_mm": 256,
        "has_heated_chamber": 0,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU", "PA-CF"],
        "loaded_material": "PLA",
        "loaded_color": "Black",
        "ams_slots": [
            {"slot": 1, "material": "PLA", "color": "Black", "hex": "#18181b"},
            {"slot": 2, "material": "PLA", "color": "White", "hex": "#f4f4f5"},
            {"slot": 3, "material": "PLA", "color": "Grey", "hex": "#71717a"},
            {"slot": 4, "material": "PETG", "color": "Black", "hex": "#27272a"},
        ],
        "status": "idle",
        "nozzle_temp": 29.0,
        "bed_temp": 25.0,
        "chamber_temp": 24.0,
    },
    {
        "id": "bambu-p2s-2",
        "name": "Bambu Lab P2S #2",
        "brand": "Bambu Lab",
        "model": "P2S",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.122",
        "port": 8883,
        "build_x_mm": 256,
        "build_y_mm": 256,
        "build_z_mm": 256,
        "has_heated_chamber": 0,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU", "PA-CF"],
        "loaded_material": "PLA",
        "loaded_color": "White",
        "ams_slots": [
            {"slot": 1, "material": "PLA", "color": "White", "hex": "#f4f4f5"},
            {"slot": 2, "material": "PLA", "color": "Red", "hex": "#dc2626"},
            {"slot": 3, "material": "PLA", "color": "Blue", "hex": "#2563eb"},
            {"slot": 4, "material": "PLA", "color": "Green", "hex": "#16a34a"},
        ],
        "status": "idle",
        "nozzle_temp": 28.0,
        "bed_temp": 24.0,
        "chamber_temp": 24.0,
    },
    {
        "id": "bambu-p2s-3",
        "name": "Bambu Lab P2S #3",
        "brand": "Bambu Lab",
        "model": "P2S",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.123",
        "port": 8883,
        "build_x_mm": 256,
        "build_y_mm": 256,
        "build_z_mm": 256,
        "has_heated_chamber": 0,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU", "PA-CF"],
        "loaded_material": "PETG",
        "loaded_color": "Grey",
        "ams_slots": [
            {"slot": 1, "material": "PETG", "color": "Grey", "hex": "#71717a"},
            {"slot": 2, "material": "PETG", "color": "Black", "hex": "#18181b"},
            {"slot": 3, "material": "ABS", "color": "Black", "hex": "#27272a"},
            {"slot": 4, "material": "ASA", "color": "White", "hex": "#f4f4f5"},
        ],
        "status": "idle",
        "nozzle_temp": 30.0,
        "bed_temp": 25.0,
        "chamber_temp": 24.5,
    },
    # --- Bambu Lab P1S (3) ---
    {
        "id": "bambu-p1s-1",
        "name": "Bambu Lab P1S #1",
        "brand": "Bambu Lab",
        "model": "P1S",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.131",
        "port": 8883,
        "build_x_mm": 256,
        "build_y_mm": 256,
        "build_z_mm": 256,
        "has_heated_chamber": 0,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU"],
        "loaded_material": "PLA",
        "loaded_color": "Black",
        "ams_slots": [
            {"slot": 1, "material": "PLA", "color": "Black", "hex": "#18181b"},
            {"slot": 2, "material": "PLA", "color": "Grey", "hex": "#71717a"},
            {"slot": 3, "material": "PLA", "color": "White", "hex": "#f4f4f5"},
            {"slot": 4, "material": "PLA", "color": "Orange", "hex": "#ea580c"},
        ],
        "status": "idle",
        "nozzle_temp": 27.5,
        "bed_temp": 24.0,
        "chamber_temp": 23.5,
    },
    {
        "id": "bambu-p1s-2",
        "name": "Bambu Lab P1S #2",
        "brand": "Bambu Lab",
        "model": "P1S",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.132",
        "port": 8883,
        "build_x_mm": 256,
        "build_y_mm": 256,
        "build_z_mm": 256,
        "has_heated_chamber": 0,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU"],
        "loaded_material": "PLA",
        "loaded_color": "Red",
        "ams_slots": [
            {"slot": 1, "material": "PLA", "color": "Red", "hex": "#dc2626"},
            {"slot": 2, "material": "PLA", "color": "Black", "hex": "#18181b"},
            {"slot": 3, "material": "PETG", "color": "White", "hex": "#f4f4f5"},
            {"slot": 4, "material": "PETG", "color": "Blue", "hex": "#2563eb"},
        ],
        "status": "idle",
        "nozzle_temp": 28.0,
        "bed_temp": 24.0,
        "chamber_temp": 24.0,
    },
    {
        "id": "bambu-p1s-3",
        "name": "Bambu Lab P1S #3",
        "brand": "Bambu Lab",
        "model": "P1S",
        "process": "FDM",
        "adapter_type": "bambu_mqtt",
        "ip_address": "192.168.1.133",
        "port": 8883,
        "build_x_mm": 256,
        "build_y_mm": 256,
        "build_z_mm": 256,
        "has_heated_chamber": 0,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "TPU"],
        "loaded_material": "TPU",
        "loaded_color": "Black",
        "ams_slots": [],
        "status": "idle",
        "nozzle_temp": 26.5,
        "bed_temp": 23.5,
        "chamber_temp": 23.0,
    },
    # --- Qidi FDM (2) ---
    {
        "id": "qidi-q2-1",
        "name": "Qidi Q2 #1",
        "brand": "Qidi",
        "model": "Q2",
        "process": "FDM",
        "adapter_type": "qidi_moonraker",
        "ip_address": "192.168.1.141",
        "port": 7125,
        "build_x_mm": 270,
        "build_y_mm": 270,
        "build_z_mm": 256,
        "has_heated_chamber": 1,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC", "TPU"],
        "loaded_material": "ABS",
        "loaded_color": "Black",
        "ams_slots": [],
        "status": "idle",
        "nozzle_temp": 32.0,
        "bed_temp": 27.0,
        "chamber_temp": 29.0,
    },
    {
        "id": "qidi-xmax4-1",
        "name": "Qidi X-Max 4 #1",
        "brand": "Qidi",
        "model": "X-Max 4",
        "process": "FDM",
        "adapter_type": "qidi_moonraker",
        "ip_address": "192.168.1.142",
        "port": 7125,
        "build_x_mm": 390,
        "build_y_mm": 390,
        "build_z_mm": 340,
        "has_heated_chamber": 1,
        "supported_materials": ["PLA", "PETG", "ABS", "ASA", "PA-CF", "PC", "PET-CF"],
        "loaded_material": "ASA",
        "loaded_color": "Grey",
        "ams_slots": [],
        "status": "idle",
        "nozzle_temp": 35.0,
        "bed_temp": 29.0,
        "chamber_temp": 30.0,
    },
]


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS printers (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                brand TEXT NOT NULL,
                model TEXT NOT NULL,
                process TEXT NOT NULL CHECK(process IN ('FDM', 'SLA')),
                adapter_type TEXT NOT NULL,
                simulation_mode INTEGER NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1,
                ip_address TEXT DEFAULT '',
                port INTEGER DEFAULT 0,
                serial_number TEXT DEFAULT '',
                access_code TEXT DEFAULT '',
                api_key TEXT DEFAULT '',
                camera_url TEXT DEFAULT '',
                build_x_mm INTEGER NOT NULL DEFAULT 256,
                build_y_mm INTEGER NOT NULL DEFAULT 256,
                build_z_mm INTEGER NOT NULL DEFAULT 256,
                has_heated_chamber INTEGER NOT NULL DEFAULT 0,
                supported_materials_json TEXT NOT NULL DEFAULT '[]',
                loaded_material TEXT NOT NULL DEFAULT 'PLA',
                loaded_color TEXT NOT NULL DEFAULT 'Black',
                ams_slots_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'idle',
                nozzle_temp REAL NOT NULL DEFAULT 25.0,
                nozzle_target REAL NOT NULL DEFAULT 0.0,
                bed_temp REAL NOT NULL DEFAULT 24.0,
                bed_target REAL NOT NULL DEFAULT 0.0,
                chamber_temp REAL NOT NULL DEFAULT 24.0,
                chamber_target REAL NOT NULL DEFAULT 0.0,
                progress_pct REAL NOT NULL DEFAULT 0.0,
                eta_minutes INTEGER NOT NULL DEFAULT 0,
                current_job_id TEXT,
                telemetry_json TEXT NOT NULL DEFAULT '{}',
                custom_name_locked INTEGER NOT NULL DEFAULT 0,
                total_print_hours REAL NOT NULL DEFAULT 0.0,
                total_layers INTEGER NOT NULL DEFAULT 0,
                nozzle_hours REAL NOT NULL DEFAULT 0.0,
                filament_extruded_kg REAL NOT NULL DEFAULT 0.0,
                carbon_filter_hours REAL NOT NULL DEFAULT 0.0,
                resin_consumed_l REAL NOT NULL DEFAULT 0.0,
                ipa_wash_cycles INTEGER NOT NULL DEFAULT 0,
                optical_last_cleaned TEXT DEFAULT '',
                pump_tubing_installed_at TEXT DEFAULT '',
                last_error TEXT DEFAULT '',
                last_seen TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS material_spools (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                process TEXT NOT NULL CHECK(process IN ('FDM', 'SLA')),
                material TEXT NOT NULL,
                color TEXT NOT NULL,
                hex TEXT NOT NULL DEFAULT '#71717a',
                brand TEXT NOT NULL DEFAULT 'Generic',
                initial_amount REAL NOT NULL DEFAULT 1000.0,
                remaining_amount REAL NOT NULL DEFAULT 1000.0,
                unit TEXT NOT NULL DEFAULT 'g',
                cost_per_unit REAL NOT NULL DEFAULT 25.0,
                low_stock_threshold REAL NOT NULL DEFAULT 200.0,
                location TEXT NOT NULL DEFAULT 'Shop Rack',
                assigned_printer_id TEXT,
                barcode TEXT DEFAULT '',
                material_label TEXT DEFAULT '',
                received_date TEXT DEFAULT '',
                received_time TEXT DEFAULT '',
                shipment_type TEXT DEFAULT '',
                container_state TEXT NOT NULL DEFAULT 'sealed',
                container_type TEXT NOT NULL DEFAULT '1kg Roll',
                production_date TEXT DEFAULT '',
                expiry_date TEXT DEFAULT '',
                min_sealed_rolls INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS barcode_catalog (
                barcode TEXT PRIMARY KEY,
                process TEXT NOT NULL CHECK(process IN ('FDM', 'SLA')),
                brand TEXT NOT NULL,
                material TEXT NOT NULL,
                color TEXT NOT NULL,
                hex TEXT NOT NULL DEFAULT '#71717a',
                unit_amount REAL NOT NULL DEFAULT 1000.0,
                unit TEXT NOT NULL DEFAULT 'g',
                cost_per_unit REAL NOT NULL DEFAULT 25.0,
                low_stock_threshold REAL NOT NULL DEFAULT 250.0,
                default_location TEXT NOT NULL DEFAULT 'Shop Rack',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY,
                external_quote_id TEXT DEFAULT '',
                source TEXT NOT NULL DEFAULT 'manual',
                customer_name TEXT NOT NULL DEFAULT 'Walk-in',
                part_name TEXT NOT NULL,
                file_path TEXT DEFAULT '',
                file_url TEXT DEFAULT '',
                process TEXT NOT NULL CHECK(process IN ('FDM', 'SLA')),
                material TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT 'Black',
                detail_level TEXT NOT NULL DEFAULT 'standard',
                infill_density INTEGER NOT NULL DEFAULT 20,
                quantity INTEGER NOT NULL DEFAULT 1,
                part_x_mm INTEGER DEFAULT 0,
                part_y_mm INTEGER DEFAULT 0,
                part_z_mm INTEGER DEFAULT 0,
                priority_tier TEXT NOT NULL DEFAULT 'normal',
                queue_position INTEGER NOT NULL DEFAULT 1000,
                preferred_printer_id TEXT,
                assigned_printer_id TEXT,
                status TEXT NOT NULL DEFAULT 'pending_slice',
                slicer_used TEXT DEFAULT '',
                sliced_file_path TEXT DEFAULT '',
                slicer_command TEXT DEFAULT '',
                slicer_log TEXT DEFAULT '',
                estimated_time_min INTEGER NOT NULL DEFAULT 0,
                estimated_material_amount REAL NOT NULL DEFAULT 0.0,
                material_unit TEXT NOT NULL DEFAULT 'g',
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                started_at TEXT,
                completed_at TEXT
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS activity_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                level TEXT NOT NULL DEFAULT 'info',
                category TEXT NOT NULL DEFAULT 'system',
                message TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS low_stock_alert_log (
                group_key TEXT PRIMARY KEY,
                process TEXT NOT NULL,
                material TEXT NOT NULL,
                color TEXT NOT NULL,
                remaining_amount REAL NOT NULL,
                threshold_amount REAL NOT NULL,
                unit TEXT NOT NULL,
                recipient TEXT NOT NULL,
                status TEXT NOT NULL,
                detail TEXT DEFAULT '',
                sent_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS maintenance_tasks (
                id TEXT PRIMARY KEY,
                printer_id TEXT,
                title TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'General',
                description TEXT DEFAULT '',
                interval_days INTEGER NOT NULL DEFAULT 0,
                interval_hours REAL NOT NULL DEFAULT 0.0,
                interval_layers INTEGER NOT NULL DEFAULT 0,
                last_completed_at TEXT DEFAULT '',
                last_completed_hours REAL NOT NULL DEFAULT 0.0,
                last_completed_layers INTEGER NOT NULL DEFAULT 0,
                notes TEXT DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS spare_parts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                sku TEXT DEFAULT '',
                category TEXT NOT NULL DEFAULT 'General',
                process TEXT NOT NULL DEFAULT 'ALL',
                compatible_models TEXT DEFAULT '',
                quantity INTEGER NOT NULL DEFAULT 0,
                min_quantity INTEGER NOT NULL DEFAULT 2,
                unit_cost REAL NOT NULL DEFAULT 0.0,
                location TEXT NOT NULL DEFAULT 'Parts Bin',
                supplier TEXT DEFAULT '',
                reorder_url TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS material_library (
                id TEXT PRIMARY KEY,
                process TEXT NOT NULL CHECK(process IN ('FDM', 'SLA')),
                name TEXT NOT NULL,
                default_brand TEXT NOT NULL DEFAULT 'Bambu Lab',
                default_cost REAL NOT NULL DEFAULT 25.0,
                default_unit_amount REAL NOT NULL DEFAULT 1000.0,
                notes TEXT DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 100,
                created_at TEXT NOT NULL,
                UNIQUE(process, name)
            );

            CREATE TABLE IF NOT EXISTS color_library (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                hex TEXT NOT NULL DEFAULT '#71717a',
                processes TEXT NOT NULL DEFAULT 'ALL',
                sort_order INTEGER NOT NULL DEFAULT 100,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS maintenance_logs (
                id TEXT PRIMARY KEY,
                task_id TEXT,
                printer_id TEXT,
                printer_name TEXT DEFAULT 'Fleet-Wide',
                activity_type TEXT NOT NULL DEFAULT 'pm_completed',
                title TEXT NOT NULL,
                performed_by TEXT NOT NULL DEFAULT 'Operator',
                parts_used_json TEXT NOT NULL DEFAULT '[]',
                cost REAL NOT NULL DEFAULT 0.0,
                hours_at_service REAL NOT NULL DEFAULT 0.0,
                layers_at_service INTEGER NOT NULL DEFAULT 0,
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );
            """
        )

        # Safe column migration for existing databases (preserves live printer IPs & access codes)
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(printers)").fetchall()}
        if "telemetry_json" not in cols:
            conn.execute("ALTER TABLE printers ADD COLUMN telemetry_json TEXT NOT NULL DEFAULT '{}'")
        if "custom_name_locked" not in cols:
            conn.execute("ALTER TABLE printers ADD COLUMN custom_name_locked INTEGER NOT NULL DEFAULT 0")
        if "total_print_hours" not in cols:
            conn.execute("ALTER TABLE printers ADD COLUMN total_print_hours REAL NOT NULL DEFAULT 0.0")
        if "total_layers" not in cols:
            conn.execute("ALTER TABLE printers ADD COLUMN total_layers INTEGER NOT NULL DEFAULT 0")
        for pcol, pdef in (
            ("nozzle_hours", "REAL NOT NULL DEFAULT 0.0"),
            ("filament_extruded_kg", "REAL NOT NULL DEFAULT 0.0"),
            ("carbon_filter_hours", "REAL NOT NULL DEFAULT 0.0"),
            ("resin_consumed_l", "REAL NOT NULL DEFAULT 0.0"),
            ("ipa_wash_cycles", "INTEGER NOT NULL DEFAULT 0"),
            ("optical_last_cleaned", "TEXT DEFAULT ''"),
            ("pump_tubing_installed_at", "TEXT DEFAULT ''"),
        ):
            if pcol not in cols:
                conn.execute(f"ALTER TABLE printers ADD COLUMN {pcol} {pdef}")

        sp_part_cols = {r["name"] for r in conn.execute("PRAGMA table_info(spare_parts)").fetchall()}
        if "process" not in sp_part_cols:
            conn.execute("ALTER TABLE spare_parts ADD COLUMN process TEXT NOT NULL DEFAULT 'ALL'")
            conn.execute(
                """
                UPDATE spare_parts
                SET process = CASE
                    WHEN category = 'SLA Tank & Optics' OR LOWER(compatible_models) LIKE '%formlabs%' OR LOWER(compatible_models) LIKE '%form 4%' THEN
                        CASE WHEN LOWER(compatible_models) LIKE '%bambu%' THEN 'ALL' ELSE 'SLA' END
                    ELSE 'FDM'
                END
                """
            )

        spool_cols = {r["name"] for r in conn.execute("PRAGMA table_info(material_spools)").fetchall()}
        added_state = "container_state" not in spool_cols
        added_ctype = "container_type" not in spool_cols
        for col_name, col_def in (
            ("barcode", "TEXT DEFAULT ''"),
            ("material_label", "TEXT DEFAULT ''"),
            ("received_date", "TEXT DEFAULT ''"),
            ("received_time", "TEXT DEFAULT ''"),
            ("shipment_type", "TEXT DEFAULT ''"),
            ("container_state", "TEXT NOT NULL DEFAULT 'sealed'"),
            ("container_type", "TEXT NOT NULL DEFAULT '1kg Roll'"),
            ("production_date", "TEXT DEFAULT ''"),
            ("expiry_date", "TEXT DEFAULT ''"),
            ("min_sealed_rolls", "INTEGER NOT NULL DEFAULT 0"),
        ):
            if col_name not in spool_cols:
                conn.execute(f"ALTER TABLE material_spools ADD COLUMN {col_name} {col_def}")

        # Smart initial classification for pre-existing spools after migration
        if added_state:
            conn.execute(
                """
                UPDATE material_spools
                SET container_state = CASE
                    WHEN remaining_amount <= 0 THEN 'empty'
                    WHEN assigned_printer_id IS NOT NULL AND assigned_printer_id != '' THEN 'loaded'
                    WHEN remaining_amount < initial_amount THEN 'opened'
                    ELSE 'sealed'
                END
                """
            )
        if added_ctype:
            conn.execute(
                """
                UPDATE material_spools
                SET container_type = CASE
                    WHEN UPPER(process) = 'SLA' AND initial_amount >= 4000 THEN '5L Bulk Jug'
                    WHEN UPPER(process) = 'SLA' THEN '1L Cartridge'
                    WHEN initial_amount >= 4500 THEN '5kg Roll'
                    WHEN initial_amount >= 1800 THEN '2kg Roll'
                    WHEN initial_amount <= 300 THEN '250g Roll'
                    WHEN initial_amount <= 600 THEN '500g Roll'
                    ELSE '1kg Roll'
                END
                """
            )

        # Seed default settings
        for k, v in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v)
            )

        # Seed initial filament & resin inventory if empty
        spool_count = conn.execute("SELECT COUNT(*) FROM material_spools").fetchone()[0]
        if spool_count == 0:
            now_s = utc_now_iso()
            initial_spools = [
                ("sp-pla-blk", "Bambu PLA Matte Black", "FDM", "PLA", "Black", "#18181b", "Bambu Lab", 1000.0, 820.0, "g", 22.0, 200.0, "Shelf A1", "bambu-p1s-1"),
                ("sp-pla-wht", "Bambu PLA Basic White", "FDM", "PLA", "White", "#f4f4f5", "Bambu Lab", 1000.0, 910.0, "g", 20.0, 200.0, "Shelf A2", "bambu-p2s-2"),
                ("sp-petg-blk", "Bambu PETG HF Black", "FDM", "PETG", "Black", "#27272a", "Bambu Lab", 1000.0, 740.0, "g", 24.0, 200.0, "Shelf B1", "bambu-h2d-2"),
                ("sp-abs-blk", "Qidi ABS Rapido Black", "FDM", "ABS", "Black", "#18181b", "Qidi", 1000.0, 680.0, "g", 26.0, 200.0, "Dry Box 1", "qidi-q2-1"),
                ("sp-asa-gry", "Polymaker ASA Grey", "FDM", "ASA", "Grey", "#71717a", "Polymaker", 1000.0, 890.0, "g", 32.0, 200.0, "Dry Box 2", "qidi-xmax4-1"),
                ("sp-pacf-blk", "Bambu PAHT-CF Black", "FDM", "PA-CF", "Black", "#111827", "Bambu Lab", 1000.0, 610.0, "g", 85.0, 250.0, "Dry Box 3", "bambu-h2d-1"),
                ("sp-tpu-blk", "Bambu TPU 95A Black", "FDM", "TPU", "Black", "#27272a", "Bambu Lab", 1000.0, 450.0, "g", 38.0, 150.0, "Dry Box 4", "bambu-p1s-3"),
                ("rs-grey-v5", "Formlabs Grey Resin V5", "SLA", "Grey V5", "Grey", "#71717a", "Formlabs", 1000.0, 780.0, "mL", 149.0, 250.0, "Resin Cabinet 1", "form4-1"),
                ("rs-clear-v5", "Formlabs Clear Resin V5", "SLA", "Clear V5", "Clear", "#bae6fd", "Formlabs", 1000.0, 860.0, "mL", 149.0, 250.0, "Resin Cabinet 2", "formstudio1-1"),
                ("rs-tough-2000", "Formlabs Tough 2000", "SLA", "Tough 2000", "Grey", "#52525b", "Formlabs", 1000.0, 920.0, "mL", 175.0, 250.0, "Resin Cabinet 3", None),
            ]
            for sp in initial_spools:
                conn.execute(
                    """
                    INSERT INTO material_spools (
                        id, name, process, material, color, hex, brand,
                        initial_amount, remaining_amount, unit, cost_per_unit,
                        low_stock_threshold, location, assigned_printer_id, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*sp, now_s),
                )

        # Seed 12-printer fleet if empty
        count = conn.execute("SELECT COUNT(*) FROM printers").fetchone()[0]
        if count == 0:
            now = utc_now_iso()
            for p in INITIAL_FLEET:
                conn.execute(
                    """
                    INSERT INTO printers (
                        id, name, brand, model, process, adapter_type,
                        simulation_mode, enabled, ip_address, port,
                        build_x_mm, build_y_mm, build_z_mm, has_heated_chamber,
                        supported_materials_json, loaded_material, loaded_color,
                        ams_slots_json, status, nozzle_temp, bed_temp,
                        chamber_temp, chamber_target, last_seen
                    ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        p["id"],
                        p["name"],
                        p["brand"],
                        p["model"],
                        p["process"],
                        p["adapter_type"],
                        p["ip_address"],
                        p["port"],
                        p["build_x_mm"],
                        p["build_y_mm"],
                        p["build_z_mm"],
                        p["has_heated_chamber"],
                        json.dumps(p["supported_materials"]),
                        p["loaded_material"],
                        p["loaded_color"],
                        json.dumps(p["ams_slots"]),
                        p["status"],
                        p.get("nozzle_temp", 0.0),
                        p.get("bed_temp", 0.0),
                        p.get("chamber_temp", 25.0),
                        p.get("chamber_target", 0.0),
                        now,
                    ),
                )
            conn.execute(
                "INSERT INTO activity_log (level, category, message, created_at) VALUES (?, ?, ?, ?)",
                (
                    "info",
                    "system",
                    "Initialized 12-printer Additive Manufacturing fleet (2 SLA Formlabs, 8 FDM Bambu Lab, 2 FDM Qidi).",
                    now,
                ),
            )

        # Seed OEM Preventive Maintenance schedules, common shop spare parts, and Material/Color Library if empty
        _seed_maintenance_defaults(conn)
        _seed_material_color_library(conn)


def _seed_material_color_library(conn: sqlite3.Connection) -> None:
    now_s = utc_now_iso()
    if conn.execute("SELECT COUNT(*) FROM material_library").fetchone()[0] == 0:
        default_materials = [
            # FDM standard offerings
            ("mat-fdm-pla", "FDM", "PLA", "Bambu Lab", 22.0, 1000.0, "Everyday prototyping & visual parts", 10),
            ("mat-fdm-pla-matte", "FDM", "PLA Matte", "Bambu Lab", 24.0, 1000.0, "Low-sheen architectural & display parts", 20),
            ("mat-fdm-petg", "FDM", "PETG", "Bambu Lab", 24.0, 1000.0, "Chemical & moisture resistant functional parts", 30),
            ("mat-fdm-abs", "FDM", "ABS", "Qidi", 26.0, 1000.0, "High-temp enclosures & brackets", 40),
            ("mat-fdm-asa", "FDM", "ASA", "Polymaker", 30.0, 1000.0, "UV & outdoor weather-resistant parts", 50),
            ("mat-fdm-tpu", "FDM", "TPU", "Bambu Lab", 36.0, 1000.0, "Flexible 95A gaskets & bumpers", 60),
            ("mat-fdm-pacf", "FDM", "PA-CF", "Bambu Lab", 68.0, 1000.0, "Carbon-fiber reinforced nylon (hardened nozzle)", 70),
            ("mat-fdm-pahtcf", "FDM", "PAHT-CF", "Bambu Lab", 85.0, 1000.0, "High-temp structural carbon-fiber nylon", 80),
            ("mat-fdm-petcf", "FDM", "PET-CF", "Bambu Lab", 65.0, 1000.0, "Stiff, low-moisture carbon-fiber PET", 90),
            ("mat-fdm-pc", "FDM", "PC", "Bambu Lab", 42.0, 1000.0, "High impact & heat deflection polycarbonate", 100),
            # SLA Formlabs standard offerings
            ("mat-sla-grey5", "SLA", "Grey V5", "Formlabs", 149.0, 1000.0, "General-purpose high-detail matte grey resin", 10),
            ("mat-sla-clear5", "SLA", "Clear V5", "Formlabs", 149.0, 1000.0, "Optical-grade transparent resin", 20),
            ("mat-sla-black5", "SLA", "Black V5", "Formlabs", 149.0, 1000.0, "Rich matte black high-detail resin", 30),
            ("mat-sla-white5", "SLA", "White V5", "Formlabs", 149.0, 1000.0, "Bright white presentation resin", 40),
            ("mat-sla-tough2000", "SLA", "Tough 2000", "Formlabs", 175.0, 1000.0, "ABS-like strong functional resin", 50),
            ("mat-sla-tough1500", "SLA", "Tough 1500", "Formlabs", 175.0, 1000.0, "Polypropylene-like resilient snap-fit resin", 60),
            ("mat-sla-draft2", "SLA", "Draft V2", "Formlabs", 149.0, 1000.0, "Ultra-fast iteration resin", 70),
            ("mat-sla-biomed", "SLA", "BioMed Clear", "Formlabs", 349.0, 1000.0, "Biocompatible medical-grade clear resin", 80),
            ("mat-sla-hightemp", "SLA", "High Temp", "Formlabs", 199.0, 1000.0, "238°C HDT thermal testing & molds", 90),
        ]
        for row_m in default_materials:
            conn.execute(
                """
                INSERT OR IGNORE INTO material_library (
                    id, process, name, default_brand, default_cost, default_unit_amount, notes, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (*row_m, now_s),
            )

    if conn.execute("SELECT COUNT(*) FROM color_library").fetchone()[0] == 0:
        default_colors = [
            ("col-black", "Black", "#18181b", "ALL", 10),
            ("col-white", "White", "#f4f4f5", "ALL", 20),
            ("col-grey", "Grey", "#71717a", "ALL", 30),
            ("col-clear", "Clear", "#cbd5e1", "ALL", 40),
            ("col-charcoal", "Matte Charcoal", "#27272a", "FDM", 50),
            ("col-blue", "Blue", "#2563eb", "FDM", 60),
            ("col-navy", "Navy Blue", "#1e3a8a", "FDM", 70),
            ("col-red", "Red", "#dc2626", "FDM", 80),
            ("col-orange", "Orange", "#f97316", "FDM", 90),
            ("col-green", "Green", "#16a34a", "FDM", 100),
            ("col-yellow", "Yellow", "#eab308", "FDM", 110),
            ("col-silver", "Silver", "#94a3b8", "FDM", 120),
        ]
        for row_c in default_colors:
            conn.execute(
                """
                INSERT OR IGNORE INTO color_library (
                    id, name, hex, processes, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (*row_c, now_s),
            )


def _seed_maintenance_defaults(conn: sqlite3.Connection) -> None:
    now_s = utc_now_iso()
    part_count = conn.execute("SELECT COUNT(*) FROM spare_parts").fetchone()[0]
    if part_count == 0:
        default_parts = [
            ("part-bambu-hotend04", "Hardened Steel 0.4mm Complete Hotend", "FAH001-04", "Hotend & Nozzle", "FDM", "Bambu Lab H2D, P2S, P1S", 4, 2, 34.99, "Drawer A1", "Bambu Lab Store", "https://us.store.bambulab.com"),
            ("part-silicone-sock", "Hotend Silicone Socks (3-Pack)", "FAS002", "Hotend & Nozzle", "FDM", "Bambu Lab H2D, P2S, P1S, Qidi Q2", 6, 2, 6.99, "Drawer A1", "Bambu Lab Store", "https://us.store.bambulab.com"),
            ("part-cutter-blade", "Filament Cutter Replacement Blades (3-Pack)", "FAC003", "Extruder & PTFE", "FDM", "Bambu Lab H2D, P2S, P1S", 5, 2, 7.99, "Drawer A2", "Bambu Lab Store", "https://us.store.bambulab.com"),
            ("part-nozzle-wiper", "Silicone Nozzle Wiper Assembly (3-Pack)", "FAW004", "Extruder & PTFE", "FDM", "Bambu Lab H2D, P2S, P1S", 4, 2, 5.99, "Drawer A2", "Bambu Lab Store", "https://us.store.bambulab.com"),
            ("part-ptfe-tube", "PTFE Bowden Tubing (4mm OD × 2.5mm ID, 4m)", "FAP005", "Extruder & PTFE", "FDM", "All FDM (Bambu AMS & Qidi)", 3, 2, 12.99, "Drawer A3", "Bambu Lab / Capricorn", ""),
            ("part-carbon-filter", "Activated Carbon Chamber Air Filter", "FAF006", "Filtration", "FDM", "Bambu Lab P1S, P2S, H2D, Qidi X-Max 4", 3, 2, 14.99, "Shelf B1", "Bambu Lab / Qidi", ""),
            ("part-pei-plate", "Textured PEI Dual-Sided Build Plate", "FAB007", "Build Plate", "FDM", "Bambu Lab P1S, P2S, H2D, Qidi Q2", 3, 1, 35.00, "Rack B2", "Bambu Lab / Qidi", ""),
            ("part-superlube-oil", "Super Lube Synthetic Oil w/ PTFE (Needle Tip)", "LUB-OIL-1", "Consumables & Lube", "FDM", "All FDM Steel Rails & Bearings", 2, 1, 9.95, "Maint Caddy", "Super Lube", ""),
            ("part-superlube-grease", "Super Lube Multi-Use PTFE Grease (Z-Screws)", "LUB-GRS-1", "Consumables & Lube", "FDM", "All FDM Z-Axis Lead Screws", 2, 1, 11.50, "Maint Caddy", "Super Lube", ""),
            ("part-form4-tank", "Formlabs Form 4 Resin Tank (Dual-Layer Film)", "FL-TANK-F4", "SLA Tank & Optics", "SLA", "Formlabs Form 4, Form Studio 1", 2, 1, 99.00, "SLA Cabinet", "Formlabs", "https://formlabs.com/store"),
            ("part-form4-mixer", "Formlabs Form 4 Resin Mixer", "FL-MIX-F4", "SLA Tank & Optics", "SLA", "Formlabs Form 4, Form Studio 1", 2, 1, 29.00, "SLA Cabinet", "Formlabs", "https://formlabs.com/store"),
            ("part-pecpad-ipa", "PEC*PAD Optical Wipes + 99% IPA Bottle", "OPT-KIT-1", "SLA Tank & Optics", "ALL", "Formlabs Form 4, Studio 1 & Bambu Carbon Rods", 3, 1, 18.00, "SLA Cabinet", "Photographic Solutions", ""),
        ]
        for pt in default_parts:
            conn.execute(
                """
                INSERT INTO spare_parts (
                    id, name, sku, category, process, compatible_models, quantity, min_quantity,
                    unit_cost, location, supplier, reorder_url, notes, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
                """,
                (*pt, now_s),
            )

    task_count = conn.execute("SELECT COUNT(*) FROM maintenance_tasks").fetchone()[0]
    if task_count == 0:
        printers_rows = conn.execute("SELECT id, name, brand, model, process FROM printers").fetchall()
        idx = 1
        for p in printers_rows:
            pid = p["id"]
            if p["process"] == "SLA":
                templates = [
                    ("Build Platform & Cartridge Bite Valve Check", "Build Plate & Calibration", "Inspect build platform for cured debris, verify cartridge vent cap open & bite valve unsealed.", 7, 25.0, 0),
                    ("Resin Tank Film & Optical Window Clean", "Optics & Tank", "Inspect tank film for scratches/clouding; clean LPU optical glass with dry PEC*PAD & bulb blower.", 30, 100.0, 0),
                    ("Resin Tank & Mixer Replacement Check", "Optics & Tank", "Replace Form 4 dual-layer resin tank & mixer at ~75,000 layers or if film degrades.", 0, 0.0, 75000),
                    ("5L Bulk Resin Pump Tubing Replacement", "Resin Pump & Tubing", "Replace Resin Pump Maintenance Kit tubing every 6 months or upon resin type swap.", 180, 0.0, 0),
                ]
            else:
                is_carbon = "P1" in (p["model"] or "").upper()
                rod_note = (
                    "Wipe X carbon rods with 99% IPA ONLY (NEVER oil carbon rods); clean & lightly oil Y steel rails; brush extruder gears."
                    if is_carbon
                    else "Clean & lightly oil X/Y linear rails with Super Lube PTFE oil; inspect & brush extruder gears; wipe camera lens."
                )
                templates = [
                    ("Build Plate Wash, Fans & Nozzle Wiper Check", "Build Plate & Calibration", "Wash PEI plate with dish soap/water, blow dust from hotend/aux/exhaust fans, check wiper & cutter blade.", 14, 50.0, 0),
                    ("X/Y Rods, Extruder Gears & Sensor Clean", "Motion & Lubrication", rod_note, 30, 150.0, 0),
                    ("Z Lead Screws Grease, Belt Tension & Carbon Filter", "Filtration & Fans", "Clean old sludge & apply PTFE grease to Z lead screws; check CoreXY belt tension; replace activated carbon filter.", 90, 400.0, 0),
                ]
            for title, cat, desc, i_days, i_hrs, i_layers in templates:
                tid = f"pm-{idx:03d}"
                idx += 1
                conn.execute(
                    """
                    INSERT INTO maintenance_tasks (
                        id, printer_id, title, category, description,
                        interval_days, interval_hours, interval_layers,
                        last_completed_at, last_completed_hours, last_completed_layers,
                        notes, enabled, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0.0, 0, '', 1, ?, ?)
                    """,
                    (tid, pid, title, cat, desc, i_days, i_hrs, i_layers, now_s, now_s, now_s),
                )


def get_all_settings() -> dict[str, str]:
    with db_session() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        merged = dict(DEFAULT_SETTINGS)
        for row in rows:
            merged[row["key"]] = row["value"]
        return merged


def get_setting(key: str, default: str = "") -> str:
    with db_session() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        if row:
            return row["value"]
        return DEFAULT_SETTINGS.get(key, default)


def update_settings(updates: dict[str, str]) -> dict[str, str]:
    with db_session() as conn:
        for k, v in updates.items():
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, str(v)),
            )
    return get_all_settings()


def log_activity(message: str, category: str = "system", level: str = "info") -> None:
    with db_session() as conn:
        conn.execute(
            "INSERT INTO activity_log (level, category, message, created_at) VALUES (?, ?, ?, ?)",
            (level, category, message, utc_now_iso()),
        )
        conn.execute(
            "DELETE FROM activity_log WHERE id NOT IN (SELECT id FROM activity_log ORDER BY id DESC LIMIT 200)"
        )
