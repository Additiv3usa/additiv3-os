from __future__ import annotations

from datetime import date, datetime, timedelta
import json
import re
import uuid
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..database import db_session, log_activity, update_settings, utc_now_iso
from ..models import ProcessType, SpoolCreate, SpoolOut, SpoolUpdate
from ..services.fleet_manager import fleet_manager
from ..services.email_alerts import (
    check_and_notify_low_stock,
    compute_inventory_hierarchy,
    get_email_pipeline_status,
    load_material_order,
    send_test_alert_email,
)

router = APIRouter(tags=["inventory-analytics"])


class GroupThresholdRequest(BaseModel):
    process: str
    material: str
    color: str
    low_stock_threshold: float
    min_sealed_rolls: int | None = None


class MaterialOrderRequest(BaseModel):
    process: str
    ordered_materials: list[str]


class SendAlertsRequest(BaseModel):
    group_keys: list[str] | None = None
    force: bool = True


class TestEmailRequest(BaseModel):
    recipient: str | None = None


class MaterialLibraryCreate(BaseModel):
    process: ProcessType = "FDM"
    name: str
    default_brand: str = "Bambu Lab"
    default_cost: float = Field(default=25.0, ge=0.0)
    default_unit_amount: float = Field(default=1000.0, gt=0.0)
    notes: str = ""


class ColorLibraryCreate(BaseModel):
    name: str
    hex: str = "#71717a"
    processes: str = "ALL"


class AssignMaterialRequest(BaseModel):
    barcode_or_label: str = ""
    spool_id: str | None = None
    printer_id: str
    ams_slot: int | None = Field(default=None, ge=1, le=16)


class BarcodeReceiveRequest(BaseModel):
    barcode: str = ""
    process: ProcessType = "FDM"
    brand: str
    material: str
    color: str = "Black"
    hex: str = "#71717a"
    amount: float = Field(default=1000.0, gt=0)
    quantity: int = Field(default=1, ge=1, le=50)
    cost_per_unit: float = Field(default=25.0, ge=0)
    low_stock_threshold: float = Field(default=250.0, ge=0)
    location: str = "Shop Rack"
    assigned_printer_id: str | None = None
    received_date: str = ""
    received_time: str = ""
    shipment_type: str = "Standard"
    container_state: str = "sealed"
    container_type: str = ""
    production_date: str = ""
    expiry_date: str = ""
    min_sealed_rolls: int = Field(default=0, ge=0)
    remember_barcode: bool = True


def _default_container_type(process: str, amount: float) -> str:
    if process.upper() == "SLA":
        return "5L Bulk Jug" if amount >= 4000 else "1L Cartridge"
    if amount >= 4500:
        return "5kg Roll"
    if amount >= 1800:
        return "2kg Roll"
    if amount <= 300:
        return "250g Roll"
    if amount <= 600:
        return "500g Roll"
    return "1kg Roll"


def _resolve_expiry(process: str, production_date: str, expiry_date: str) -> str:
    exp = (expiry_date or "").strip()
    if exp:
        return exp
    prod = (production_date or "").strip()
    if process.upper() == "SLA" and prod:
        try:
            dt = date.fromisoformat(prod[:10])
            # Formlabs standard resin shelf life = 24 months from production date
            return (dt + timedelta(days=730)).isoformat()
        except ValueError:
            pass
    return ""


def _expiry_flags(expiry_date: str) -> tuple[bool, bool]:
    exp = (expiry_date or "").strip()
    if not exp:
        return False, False
    try:
        dt = date.fromisoformat(exp[:10])
        today = date.today()
        if dt < today:
            return False, True
        if dt <= today + timedelta(days=60):
            return True, False
    except ValueError:
        pass
    return False, False


def _sanitize_label_token(val: str, fallback: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", (val or "").strip()).strip("_").upper()
    return cleaned or fallback


def generate_material_label(received_date: str, brand: str, material: str) -> str:
    """Format exact material receiving label: MAT-YEAR_MONTH_DATE-MATERIAL_BRAND-MATERIAL_TYPE."""
    raw_date = (received_date or "").strip()
    m = re.match(r"^(\d{4})[-/_](\d{1,2})[-/_](\d{1,2})", raw_date)
    if m:
        date_part = f"{m.group(1)}_{int(m.group(2)):02d}_{int(m.group(3)):02d}"
    else:
        date_part = datetime.now().strftime("%Y_%m_%d")
    brand_part = _sanitize_label_token(brand, "GENERIC")
    mat_part = _sanitize_label_token(material, "MATERIAL")
    return f"MAT-{date_part}-{brand_part}-{mat_part}"


def _row_to_spool(row: Any, p_map: dict[str, str]) -> SpoolOut:
    rem = round(float(row["remaining_amount"]), 1)
    thresh = round(float(row["low_stock_threshold"]), 1)
    pid = row["assigned_printer_id"]
    keys = row.keys()
    exp_date = row["expiry_date"] if "expiry_date" in keys and row["expiry_date"] else ""
    exp_soon, is_exp = _expiry_flags(exp_date)
    c_state = row["container_state"] if "container_state" in keys and row["container_state"] else "sealed"
    if rem <= 0:
        c_state = "empty"
    c_type = (
        row["container_type"]
        if "container_type" in keys and row["container_type"]
        else _default_container_type(row["process"], float(row["initial_amount"]))
    )
    return SpoolOut(
        id=row["id"],
        name=row["name"],
        process=row["process"],
        material=row["material"],
        color=row["color"],
        hex=row["hex"],
        brand=row["brand"],
        initial_amount=round(float(row["initial_amount"]), 1),
        remaining_amount=rem,
        unit=row["unit"],
        cost_per_unit=round(float(row["cost_per_unit"]), 2),
        low_stock_threshold=thresh,
        low_stock=rem <= thresh,
        location=row["location"],
        assigned_printer_id=pid,
        assigned_printer_name=p_map.get(pid) if pid else None,
        barcode=row["barcode"] if "barcode" in keys and row["barcode"] else "",
        material_label=row["material_label"] if "material_label" in keys and row["material_label"] else "",
        received_date=row["received_date"] if "received_date" in keys and row["received_date"] else "",
        received_time=row["received_time"] if "received_time" in keys and row["received_time"] else "",
        shipment_type=row["shipment_type"] if "shipment_type" in keys and row["shipment_type"] else "",
        container_state=c_state,
        container_type=c_type,
        production_date=row["production_date"] if "production_date" in keys and row["production_date"] else "",
        expiry_date=exp_date,
        expiring_soon=exp_soon,
        expired=is_exp,
        min_sealed_rolls=int(row["min_sealed_rolls"]) if "min_sealed_rolls" in keys and row["min_sealed_rolls"] is not None else 0,
        updated_at=row["updated_at"],
    )


@router.get("/api/inventory", response_model=list[SpoolOut])
async def list_spools() -> list[SpoolOut]:
    with db_session() as conn:
        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
        rows = conn.execute(
            "SELECT * FROM material_spools ORDER BY process DESC, material ASC, color ASC"
        ).fetchall()
    return [_row_to_spool(r, p_map) for r in rows]


@router.get("/api/inventory/tree")
async def get_inventory_tree() -> dict[str, Any]:
    """Return 3-level Process -> Material -> Color hierarchy, group-level low-stock alerts, and SMTP status."""
    with db_session() as conn:
        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
        rows = conn.execute(
            "SELECT * FROM material_spools ORDER BY process DESC, material ASC, color ASC, name ASC"
        ).fetchall()
        alert_rows = [
            dict(r)
            for r in conn.execute("SELECT * FROM low_stock_alert_log ORDER BY sent_at DESC LIMIT 30").fetchall()
        ]
    spools_dicts = [_row_to_spool(r, p_map).model_dump() for r in rows]
    alert_map = {r["group_key"]: r for r in alert_rows}
    tree = compute_inventory_hierarchy(spools_dicts, alert_map)
    return {
        **tree,
        "email_pipeline": get_email_pipeline_status(),
        "alert_history": alert_rows,
    }


@router.patch("/api/inventory/group-threshold")
async def update_group_threshold(body: GroupThresholdRequest) -> dict[str, Any]:
    """Update low-stock weight/volume & min sealed roll/cartridge thresholds across a Process -> Material -> Color group."""
    thresh = max(0.0, round(float(body.low_stock_threshold), 1))
    now = utc_now_iso()
    with db_session() as conn:
        if body.min_sealed_rolls is not None:
            cur = conn.execute(
                """
                UPDATE material_spools
                SET low_stock_threshold = ?, min_sealed_rolls = ?, updated_at = ?
                WHERE UPPER(process) = UPPER(?)
                  AND LOWER(TRIM(material)) = LOWER(TRIM(?))
                  AND LOWER(TRIM(color)) = LOWER(TRIM(?))
                """,
                (thresh, max(0, int(body.min_sealed_rolls)), now, body.process, body.material, body.color),
            )
        else:
            cur = conn.execute(
                """
                UPDATE material_spools
                SET low_stock_threshold = ?, updated_at = ?
                WHERE UPPER(process) = UPPER(?)
                  AND LOWER(TRIM(material)) = LOWER(TRIM(?))
                  AND LOWER(TRIM(color)) = LOWER(TRIM(?))
                """,
                (thresh, now, body.process, body.material, body.color),
            )
        updated_count = cur.rowcount
    if updated_count == 0:
        raise HTTPException(status_code=404, detail="No spools found for that Process / Material / Color group")
    log_activity(
        f"Updated low-stock threshold for {body.process} > {body.material} > {body.color} to {thresh}.",
        category="inventory",
    )
    alert_res = await check_and_notify_low_stock(force=False)
    return {"ok": True, "updated_spools": updated_count, "threshold": thresh, "alert": alert_res}


@router.post("/api/inventory/alerts/send")
async def send_low_stock_alerts(body: SendAlertsRequest | None = None) -> dict[str, Any]:
    req = body or SendAlertsRequest()
    return await check_and_notify_low_stock(force=req.force, group_keys=req.group_keys)


@router.post("/api/inventory/alerts/test")
async def test_low_stock_email(body: TestEmailRequest | None = None) -> dict[str, Any]:
    return await send_test_alert_email(to_override=body.recipient if body else None)


@router.put("/api/inventory/materials/order")
async def save_material_order(body: MaterialOrderRequest) -> dict[str, Any]:
    """Persist custom display order for Material sections within a Process (FDM or SLA)."""
    proc = body.process.strip().upper()
    if proc not in ("FDM", "SLA"):
        raise HTTPException(status_code=400, detail="Process must be FDM or SLA")
    order_map = load_material_order()
    cleaned = [m.strip().lower() for m in body.ordered_materials if m.strip()]
    order_map[proc] = cleaned
    update_settings({"inventory_material_order": json.dumps(order_map)})
    return {"ok": True, "process": proc, "ordered_materials": cleaned}


@router.delete("/api/inventory/materials")
async def delete_material_group(process: str, material: str) -> dict[str, Any]:
    """Remove an entire Material type (all colors & spools) under a Process."""
    proc = process.strip().upper()
    mat = material.strip()
    if not mat:
        raise HTTPException(status_code=400, detail="Material is required")
    with db_session() as conn:
        cur = conn.execute(
            """
            DELETE FROM material_spools
            WHERE UPPER(process) = UPPER(?)
              AND LOWER(TRIM(material)) = LOWER(TRIM(?))
            """,
            (proc, mat),
        )
        deleted = cur.rowcount
    if deleted == 0:
        raise HTTPException(status_code=404, detail="Material not found")
    # Prune deleted material from saved order
    order_map = load_material_order()
    if proc in order_map:
        order_map[proc] = [m for m in order_map[proc] if m != mat.lower()]
        update_settings({"inventory_material_order": json.dumps(order_map)})
    log_activity(f"Removed material '{proc} > {mat}' ({deleted} unit(s)) from inventory.", category="inventory", level="warn")
    await check_and_notify_low_stock(force=False)
    return {"ok": True, "deleted_spools": deleted, "message": f"Removed {proc} → {mat} ({deleted} units)"}


@router.delete("/api/inventory/colors")
async def delete_color_group(process: str, material: str, color: str) -> dict[str, Any]:
    """Remove an entire Color group (all spools/bottles) under a Process -> Material."""
    proc = process.strip().upper()
    mat = material.strip()
    col = color.strip()
    if not mat or not col:
        raise HTTPException(status_code=400, detail="Material and color are required")
    with db_session() as conn:
        cur = conn.execute(
            """
            DELETE FROM material_spools
            WHERE UPPER(process) = UPPER(?)
              AND LOWER(TRIM(material)) = LOWER(TRIM(?))
              AND LOWER(TRIM(color)) = LOWER(TRIM(?))
            """,
            (proc, mat, col),
        )
        deleted = cur.rowcount
    if deleted == 0:
        raise HTTPException(status_code=404, detail="Color group not found")
    log_activity(
        f"Removed color '{proc} > {mat} > {col}' ({deleted} unit(s)) from inventory.",
        category="inventory",
        level="warn",
    )
    await check_and_notify_low_stock(force=False)
    return {"ok": True, "deleted_spools": deleted, "message": f"Removed {proc} → {mat} → {col} ({deleted} units)"}


@router.get("/api/inventory/barcodes")
async def list_barcode_catalog() -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM barcode_catalog ORDER BY updated_at DESC").fetchall()
    return [dict(r) for r in rows]


@router.get("/api/inventory/barcodes/{barcode:path}")
async def lookup_barcode(barcode: str) -> dict[str, Any]:
    code = barcode.strip()
    if not code:
        raise HTTPException(status_code=400, detail="Barcode is required")
    with db_session() as conn:
        cat_row = conn.execute(
            "SELECT * FROM barcode_catalog WHERE LOWER(barcode) = LOWER(?)", (code,)
        ).fetchone()
        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
        spool_rows = conn.execute(
            """
            SELECT * FROM material_spools
            WHERE LOWER(barcode) = LOWER(?) OR LOWER(material_label) = LOWER(?) OR LOWER(name) = LOWER(?)
            ORDER BY updated_at DESC LIMIT 20
            """,
            (code, code, code),
        ).fetchall()
    matching_spools = [_row_to_spool(r, p_map).model_dump() for r in spool_rows]
    return {
        "barcode": code,
        "found": bool(cat_row),
        "mapping": dict(cat_row) if cat_row else None,
        "matching_spools": matching_spools,
    }


@router.delete("/api/inventory/barcodes/{barcode:path}")
async def delete_barcode_mapping(barcode: str) -> dict[str, Any]:
    code = barcode.strip()
    with db_session() as conn:
        cur = conn.execute("DELETE FROM barcode_catalog WHERE LOWER(barcode) = LOWER(?)", (code,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Barcode mapping not found")
    return {"ok": True, "barcode": code}


@router.get("/api/inventory/library")
async def get_material_color_library() -> dict[str, Any]:
    """Return the centralized master library of standard Materials (FDM & SLA) and Colors."""
    with db_session() as conn:
        mats = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM material_library ORDER BY process ASC, sort_order ASC, name ASC"
            ).fetchall()
        ]
        cols = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM color_library ORDER BY sort_order ASC, name ASC"
            ).fetchall()
        ]
    return {"materials": mats, "colors": cols}


@router.post("/api/inventory/library/materials")
async def add_library_material(body: MaterialLibraryCreate) -> dict[str, Any]:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Material name is required")
    mid = f"mat-{body.process.lower()}-{uuid.uuid4().hex[:6]}"
    now = utc_now_iso()
    with db_session() as conn:
        dup = conn.execute(
            "SELECT id FROM material_library WHERE UPPER(process) = UPPER(?) AND LOWER(name) = LOWER(?)",
            (body.process, name),
        ).fetchone()
        if dup:
            raise HTTPException(status_code=400, detail=f"Material '{name}' already exists for {body.process}")
        conn.execute(
            """
            INSERT INTO material_library (
                id, process, name, default_brand, default_cost, default_unit_amount, notes, sort_order, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 200, ?)
            """,
            (
                mid,
                body.process,
                name,
                body.default_brand.strip() or ("Formlabs" if body.process == "SLA" else "Bambu Lab"),
                body.default_cost,
                body.default_unit_amount,
                body.notes.strip(),
                now,
            ),
        )
        row = conn.execute("SELECT * FROM material_library WHERE id = ?", (mid,)).fetchone()
    log_activity(f"Added '{name}' ({body.process}) to centralized Material Library.", category="inventory")
    return dict(row)


@router.delete("/api/inventory/library/materials/{mat_id}")
async def delete_library_material(mat_id: str) -> dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM material_library WHERE id = ?", (mat_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Library material not found")
    return {"ok": True}


@router.post("/api/inventory/library/colors")
async def add_library_color(body: ColorLibraryCreate) -> dict[str, Any]:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Color name is required")
    cid = f"col-{uuid.uuid4().hex[:6]}"
    now = utc_now_iso()
    hex_val = body.hex.strip() or "#71717a"
    if not hex_val.startswith("#"):
        hex_val = f"#{hex_val}"
    proc_scope = body.processes.strip().upper()
    if proc_scope not in ("ALL", "FDM", "SLA"):
        proc_scope = "ALL"
    with db_session() as conn:
        dup = conn.execute("SELECT id FROM color_library WHERE LOWER(name) = LOWER(?)", (name,)).fetchone()
        if dup:
            raise HTTPException(status_code=400, detail=f"Color '{name}' already exists in library")
        conn.execute(
            """
            INSERT INTO color_library (id, name, hex, processes, sort_order, created_at)
            VALUES (?, ?, ?, ?, 200, ?)
            """,
            (cid, name, hex_val, proc_scope, now),
        )
        row = conn.execute("SELECT * FROM color_library WHERE id = ?", (cid,)).fetchone()
    log_activity(f"Added color '{name}' ({hex_val}) to centralized Color Library.", category="inventory")
    return dict(row)


@router.delete("/api/inventory/library/colors/{col_id}")
async def delete_library_color(col_id: str) -> dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM color_library WHERE id = ?", (col_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Library color not found")
    return {"ok": True}


@router.post("/api/inventory/assign")
async def scan_assign_material_to_printer(body: AssignMaterialRequest) -> dict[str, Any]:
    """Assign a scanned MAT-label / SKU / spool directly to a printer (and optional Bambu AMS slot)."""
    now = utc_now_iso()
    code = body.barcode_or_label.strip()
    with db_session() as conn:
        p_row = conn.execute("SELECT * FROM printers WHERE id = ?", (body.printer_id,)).fetchone()
        if not p_row:
            raise HTTPException(status_code=404, detail="Target printer not found")
        printer = dict(p_row)

        sp_row = None
        if body.spool_id:
            sp_row = conn.execute("SELECT * FROM material_spools WHERE id = ?", (body.spool_id,)).fetchone()
        elif code:
            sp_row = conn.execute(
                """
                SELECT * FROM material_spools
                WHERE remaining_amount > 0
                  AND (LOWER(material_label) = LOWER(?) OR LOWER(barcode) = LOWER(?) OR LOWER(name) = LOWER(?))
                ORDER BY CASE container_state WHEN 'opened' THEN 0 WHEN 'sealed' THEN 1 ELSE 2 END, updated_at DESC
                LIMIT 1
                """,
                (code, code, code),
            ).fetchone()
        if not sp_row:
            raise HTTPException(
                status_code=404,
                detail=f"No in-stock spool/cartridge found matching '{code or body.spool_id}'. Receive it into inventory first.",
            )
        spool = dict(sp_row)
        if spool["process"] != printer["process"]:
            raise HTTPException(
                status_code=400,
                detail=f"Process mismatch: cannot load {spool['process']} material ({spool['material']}) onto {printer['process']} printer {printer['name']}.",
            )

        # Mark spool as loaded on the target printer
        conn.execute(
            """
            UPDATE material_spools
            SET assigned_printer_id = ?, container_state = 'loaded', updated_at = ?
            WHERE id = ?
            """,
            (printer["id"], now, spool["id"]),
        )

        # Update printer's active loaded material/color & optional AMS slot
        try:
            ams_slots = json.loads(printer.get("ams_slots_json") or "[]")
            if not isinstance(ams_slots, list):
                ams_slots = []
        except Exception:
            ams_slots = []

        slot_msg = ""
        if body.ams_slot is not None and printer["process"] == "FDM":
            slot_num = int(body.ams_slot)
            slot_entry = {
                "slot": slot_num,
                "material": spool["material"],
                "color": spool["color"],
                "hex": spool["hex"],
            }
            replaced = False
            for idx, s_item in enumerate(ams_slots):
                if int(s_item.get("slot", -1)) == slot_num:
                    ams_slots[idx] = slot_entry
                    replaced = True
                    break
            if not replaced:
                ams_slots.append(slot_entry)
                ams_slots.sort(key=lambda x: int(x.get("slot", 99)))
            slot_msg = f" (AMS Slot #{slot_num})"

        conn.execute(
            """
            UPDATE printers
            SET loaded_material = ?, loaded_color = ?, ams_slots_json = ?, last_seen = ?
            WHERE id = ?
            """,
            (spool["material"], spool["color"], json.dumps(ams_slots), now, printer["id"]),
        )

        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
        updated_sp = conn.execute("SELECT * FROM material_spools WHERE id = ?", (spool["id"],)).fetchone()

    label_disp = spool.get("material_label") or spool["name"]
    msg = f"Assigned {label_disp} ({spool['material']} {spool['color']}) → {printer['name']}{slot_msg}"
    log_activity(msg, category="inventory", level="success")
    await fleet_manager.broadcast_snapshot()
    return {
        "ok": True,
        "message": msg,
        "spool": _row_to_spool(updated_sp, p_map).model_dump(),
        "printer_id": printer["id"],
        "printer_name": printer["name"],
        "ams_slot": body.ams_slot,
    }


@router.post("/api/inventory/receive")
async def receive_material_barcode(body: BarcodeReceiveRequest) -> dict[str, Any]:
    """Receive 1..N spools/bottles via Barcode Terminal, auto-learn SKU, and assign MAT-YYYY_MM_DD-BRAND-TYPE label."""
    now_local = datetime.now()
    rec_date = body.received_date.strip() or now_local.strftime("%Y-%m-%d")
    rec_time = body.received_time.strip() or now_local.strftime("%H:%M")
    shipment = body.shipment_type.strip() or "Standard"
    barcode = body.barcode.strip()
    brand = body.brand.strip() or "Generic"
    material = body.material.strip()
    color = body.color.strip() or "Black"
    if not material:
        raise HTTPException(status_code=400, detail="Material type is required")

    unit = "mL" if body.process == "SLA" else "g"
    label = generate_material_label(rec_date, brand, material)
    now_iso = utc_now_iso()
    created_ids: list[str] = []
    catalog_saved = False

    with db_session() as conn:
        if barcode and body.remember_barcode:
            conn.execute(
                """
                INSERT INTO barcode_catalog (
                    barcode, process, brand, material, color, hex,
                    unit_amount, unit, cost_per_unit, low_stock_threshold,
                    default_location, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(barcode) DO UPDATE SET
                    process = excluded.process,
                    brand = excluded.brand,
                    material = excluded.material,
                    color = excluded.color,
                    hex = excluded.hex,
                    unit_amount = excluded.unit_amount,
                    unit = excluded.unit,
                    cost_per_unit = excluded.cost_per_unit,
                    low_stock_threshold = excluded.low_stock_threshold,
                    default_location = excluded.default_location,
                    updated_at = excluded.updated_at
                """,
                (
                    barcode,
                    body.process,
                    brand,
                    material,
                    color,
                    body.hex,
                    body.amount,
                    unit,
                    body.cost_per_unit,
                    body.low_stock_threshold,
                    body.location.strip() or "Shop Rack",
                    now_iso,
                ),
            )
            catalog_saved = True

        c_type = body.container_type.strip() or _default_container_type(body.process, body.amount)
        c_state = "loaded" if body.assigned_printer_id else (body.container_state.strip() or "sealed")
        exp_date = _resolve_expiry(body.process, body.production_date, body.expiry_date)

        for _ in range(body.quantity):
            sid = f"sp-{uuid.uuid4().hex[:8]}"
            conn.execute(
                """
                INSERT INTO material_spools (
                    id, name, process, material, color, hex, brand,
                    initial_amount, remaining_amount, unit, cost_per_unit,
                    low_stock_threshold, location, assigned_printer_id,
                    barcode, material_label, received_date, received_time,
                    shipment_type, container_state, container_type,
                    production_date, expiry_date, min_sealed_rolls, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sid,
                    label,
                    body.process,
                    material,
                    color,
                    body.hex,
                    brand,
                    body.amount,
                    body.amount,
                    unit,
                    body.cost_per_unit,
                    body.low_stock_threshold,
                    body.location.strip() or "Shop Rack",
                    body.assigned_printer_id or None,
                    barcode,
                    label,
                    rec_date,
                    rec_time,
                    shipment,
                    c_state,
                    c_type,
                    body.production_date.strip(),
                    exp_date,
                    body.min_sealed_rolls,
                    now_iso,
                ),
            )
            created_ids.append(sid)

        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
        placeholders = ",".join("?" for _ in created_ids)
        rows = conn.execute(
            f"SELECT * FROM material_spools WHERE id IN ({placeholders})",
            created_ids,
        ).fetchall()

    spools_out = [_row_to_spool(r, p_map).model_dump() for r in rows]
    log_activity(
        f"Received ×{body.quantity} {label} ({color}, {body.amount}{unit}, {shipment} on {rec_date} {rec_time}).",
        category="inventory",
        level="success",
    )
    await check_and_notify_low_stock(force=False)
    return {
        "ok": True,
        "material_label": label,
        "received_count": len(spools_out),
        "received_date": rec_date,
        "received_time": rec_time,
        "shipment_type": shipment,
        "barcode": barcode,
        "catalog_saved": catalog_saved,
        "spools": spools_out,
    }


@router.post("/api/inventory", response_model=SpoolOut)
async def create_spool(body: SpoolCreate) -> SpoolOut:
    sid = f"sp-{uuid.uuid4().hex[:8]}"
    now = utc_now_iso()
    unit = "mL" if body.process == "SLA" else body.unit
    c_type = body.container_type.strip() or _default_container_type(body.process, body.initial_amount)
    c_state = (
        "empty"
        if body.remaining_amount <= 0
        else "loaded"
        if body.assigned_printer_id
        else (body.container_state.strip() or ("opened" if body.remaining_amount < body.initial_amount else "sealed"))
    )
    exp_date = _resolve_expiry(body.process, body.production_date, body.expiry_date)
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO material_spools (
                id, name, process, material, color, hex, brand,
                initial_amount, remaining_amount, unit, cost_per_unit,
                low_stock_threshold, location, assigned_printer_id,
                barcode, material_label, received_date, received_time,
                shipment_type, container_state, container_type,
                production_date, expiry_date, min_sealed_rolls, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sid,
                body.name,
                body.process,
                body.material,
                body.color,
                body.hex,
                body.brand,
                body.initial_amount,
                body.remaining_amount,
                unit,
                body.cost_per_unit,
                body.low_stock_threshold,
                body.location,
                body.assigned_printer_id or None,
                body.barcode.strip(),
                body.material_label.strip(),
                body.received_date.strip(),
                body.received_time.strip(),
                body.shipment_type.strip(),
                c_state,
                c_type,
                body.production_date.strip(),
                exp_date,
                body.min_sealed_rolls,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM material_spools WHERE id = ?", (sid,)).fetchone()
        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
    log_activity(f"Added inventory item '{body.name}' ({body.remaining_amount}{unit}).", category="inventory")
    await check_and_notify_low_stock(force=False)
    return _row_to_spool(row, p_map)


@router.patch("/api/inventory/{spool_id}", response_model=SpoolOut)
async def update_spool(spool_id: str, body: SpoolUpdate) -> SpoolOut:
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM material_spools WHERE id = ?", (spool_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Spool/Resin not found")
        data = body.model_dump(exclude_unset=True)
        # Auto-derive container_state when remaining_amount or assigned_printer_id changes (unless explicitly set)
        if "container_state" not in data:
            eff_rem = float(data["remaining_amount"]) if "remaining_amount" in data and data["remaining_amount"] is not None else float(existing["remaining_amount"])
            eff_init = float(existing["initial_amount"])
            eff_pid = data["assigned_printer_id"] if "assigned_printer_id" in data else existing["assigned_printer_id"]
            if eff_rem <= 0:
                data["container_state"] = "empty"
            elif eff_pid:
                data["container_state"] = "loaded"
            elif eff_rem < eff_init and existing["container_state"] == "sealed":
                data["container_state"] = "opened"
        if "production_date" in data and "expiry_date" not in data:
            auto_exp = _resolve_expiry(existing["process"], str(data["production_date"] or ""), "")
            if auto_exp:
                data["expiry_date"] = auto_exp

        updates: list[str] = []
        params: list[Any] = []
        for k in (
            "name",
            "remaining_amount",
            "cost_per_unit",
            "low_stock_threshold",
            "location",
            "assigned_printer_id",
            "barcode",
            "material_label",
            "received_date",
            "received_time",
            "shipment_type",
            "container_state",
            "container_type",
            "production_date",
            "expiry_date",
            "min_sealed_rolls",
        ):
            if k in data:
                updates.append(f"{k} = ?")
                params.append(data[k] if (data[k] != "" or k != "assigned_printer_id") else None)
        if updates:
            updates.append("updated_at = ?")
            params.append(utc_now_iso())
            params.append(spool_id)
            conn.execute(f"UPDATE material_spools SET {', '.join(updates)} WHERE id = ?", params)
        row = conn.execute("SELECT * FROM material_spools WHERE id = ?", (spool_id,)).fetchone()
        p_map = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM printers").fetchall()}
    await check_and_notify_low_stock(force=False)
    return _row_to_spool(row, p_map)


@router.delete("/api/inventory/{spool_id}")
async def delete_spool(spool_id: str) -> dict[str, bool]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM material_spools WHERE id = ?", (spool_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Spool/Resin not found")
    await check_and_notify_low_stock(force=False)
    return {"ok": True}


@router.get("/api/analytics")
async def get_farm_analytics() -> dict[str, Any]:
    with db_session() as conn:
        jobs = [dict(r) for r in conn.execute("SELECT * FROM jobs ORDER BY created_at DESC").fetchall()]
        printers = [dict(r) for r in conn.execute("SELECT id, name, model, process, status FROM printers").fetchall()]
        spools = [dict(r) for r in conn.execute("SELECT * FROM material_spools").fetchall()]

    completed = [j for j in jobs if j["status"] == "completed"]
    failed = [j for j in jobs if j["status"] in ("failed", "cancelled")]
    finished_total = len(completed) + len(failed)
    success_rate = round((len(completed) / finished_total) * 100.0, 1) if finished_total else 100.0

    total_fdm_g = round(sum(float(j.get("estimated_material_amount") or 0) for j in completed if j["process"] == "FDM"), 1)
    total_sla_ml = round(sum(float(j.get("estimated_material_amount") or 0) for j in completed if j["process"] == "SLA"), 1)
    total_print_hours = round(sum(int(j.get("estimated_time_min") or 0) for j in completed) / 60.0, 1)

    by_material: dict[str, dict[str, Any]] = {}
    for j in completed:
        m = j["material"]
        entry = by_material.setdefault(m, {"material": m, "process": j["process"], "jobs": 0, "amount": 0.0, "unit": j["material_unit"]})
        entry["jobs"] += 1
        entry["amount"] = round(entry["amount"] + float(j.get("estimated_material_amount") or 0), 1)

    by_printer: list[dict[str, Any]] = []
    for p in printers:
        p_jobs = [j for j in completed if j.get("assigned_printer_id") == p["id"]]
        by_printer.append(
            {
                "printer_id": p["id"],
                "name": p["name"],
                "model": p["model"],
                "process": p["process"],
                "status": p["status"],
                "completed_jobs": len(p_jobs),
                "print_hours": round(sum(int(j.get("estimated_time_min") or 0) for j in p_jobs) / 60.0, 1),
                "material_used": round(sum(float(j.get("estimated_material_amount") or 0) for j in p_jobs), 1),
                "unit": "mL" if p["process"] == "SLA" else "g",
            }
        )

    low_stock_count = sum(1 for s in spools if float(s["remaining_amount"]) <= float(s["low_stock_threshold"]))

    return {
        "summary": {
            "total_jobs": len(jobs),
            "completed_jobs": len(completed),
            "failed_or_cancelled": len(failed),
            "success_rate_pct": success_rate,
            "total_print_hours": total_print_hours,
            "total_fdm_grams": total_fdm_g,
            "total_sla_ml": total_sla_ml,
            "low_stock_spools": low_stock_count,
        },
        "by_material": sorted(by_material.values(), key=lambda x: x["amount"], reverse=True),
        "by_printer": sorted(by_printer, key=lambda x: x["completed_jobs"], reverse=True),
        "recent_history": [
            {
                "id": j["id"],
                "part_name": j["part_name"],
                "customer_name": j["customer_name"],
                "process": j["process"],
                "material": j["material"],
                "color": j["color"],
                "status": j["status"],
                "estimated_time_min": j["estimated_time_min"],
                "estimated_material_amount": j["estimated_material_amount"],
                "material_unit": j["material_unit"],
                "completed_at": j["completed_at"] or j["updated_at"],
            }
            for j in jobs[:25]
        ],
    }
