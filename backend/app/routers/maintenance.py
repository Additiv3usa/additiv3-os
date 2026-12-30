from __future__ import annotations

from datetime import datetime, timezone
import html
import json
import uuid
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..database import db_session, get_all_settings, log_activity, utc_now_iso
from ..services.email_alerts import get_email_pipeline_status, send_smtp_email

router = APIRouter(prefix="/api/maintenance", tags=["maintenance"])


class MaintenanceTaskCreate(BaseModel):
    printer_id: str | None = None
    title: str
    category: str = "General"
    description: str = ""
    interval_days: int = Field(default=30, ge=0)
    interval_hours: float = Field(default=0.0, ge=0.0)
    interval_layers: int = Field(default=0, ge=0)
    notes: str = ""


class MaintenanceTaskUpdate(BaseModel):
    printer_id: str | None = None
    title: str | None = None
    category: str | None = None
    description: str | None = None
    interval_days: int | None = Field(default=None, ge=0)
    interval_hours: float | None = Field(default=None, ge=0.0)
    interval_layers: int | None = Field(default=None, ge=0)
    notes: str | None = None
    enabled: bool | None = None


class PartUsageItem(BaseModel):
    part_id: str
    quantity: int = Field(default=1, ge=1)


class CompleteTaskRequest(BaseModel):
    performed_by: str = "Operator"
    notes: str = ""
    parts_used: list[PartUsageItem] = Field(default_factory=list)
    extra_cost: float = Field(default=0.0, ge=0.0)


class PrinterCountersUpdate(BaseModel):
    total_print_hours: float | None = Field(default=None, ge=0.0)
    total_layers: int | None = Field(default=None, ge=0)
    nozzle_hours: float | None = Field(default=None, ge=0.0)
    filament_extruded_kg: float | None = Field(default=None, ge=0.0)
    carbon_filter_hours: float | None = Field(default=None, ge=0.0)
    resin_consumed_l: float | None = Field(default=None, ge=0.0)
    ipa_wash_cycles: int | None = Field(default=None, ge=0)
    optical_last_cleaned: str | None = None
    pump_tubing_installed_at: str | None = None


class SparePartCreate(BaseModel):
    name: str
    sku: str = ""
    category: str = "General"
    process: str = "ALL"
    compatible_models: str = ""
    quantity: int = Field(default=1, ge=0)
    min_quantity: int = Field(default=2, ge=0)
    unit_cost: float = Field(default=0.0, ge=0.0)
    location: str = "Parts Bin"
    supplier: str = ""
    reorder_url: str = ""
    notes: str = ""


class SparePartUpdate(BaseModel):
    name: str | None = None
    sku: str | None = None
    category: str | None = None
    process: str | None = None
    compatible_models: str | None = None
    quantity: int | None = Field(default=None, ge=0)
    min_quantity: int | None = Field(default=None, ge=0)
    unit_cost: float | None = Field(default=None, ge=0.0)
    location: str | None = None
    supplier: str | None = None
    reorder_url: str | None = None
    notes: str | None = None


class MaintenanceLogCreate(BaseModel):
    printer_id: str | None = None
    activity_type: str = "repair"
    title: str
    performed_by: str = "Operator"
    parts_used: list[PartUsageItem] = Field(default_factory=list)
    extra_cost: float = Field(default=0.0, ge=0.0)
    notes: str = ""


def _parse_iso(ts: str) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None


def _evaluate_task(row: dict[str, Any], p_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    pid = row.get("printer_id")
    printer = p_map.get(pid) if pid else None
    p_name = printer["name"] if printer else "Fleet-Wide"
    p_process = printer["process"] if printer else "ALL"
    p_hours = float(printer.get("total_print_hours") or 0.0) if printer else 0.0
    p_layers = int(printer.get("total_layers") or 0) if printer else 0

    now = datetime.now(timezone.utc)
    last_dt = _parse_iso(str(row.get("last_completed_at") or ""))
    i_days = int(row.get("interval_days") or 0)
    i_hours = float(row.get("interval_hours") or 0.0)
    i_layers = int(row.get("interval_layers") or 0)

    severity = 0  # 0=healthy, 1=due_soon, 2=overdue
    parts: list[str] = []

    days_remaining: float | None = None
    if i_days > 0:
        if last_dt is None:
            days_remaining = 0.0
        else:
            elapsed_days = (now - last_dt).total_seconds() / 86400.0
            days_remaining = round(i_days - elapsed_days, 1)
        if days_remaining <= 0:
            severity = max(severity, 2)
            parts.append(f"Overdue {abs(days_remaining):.0f}d")
        elif days_remaining <= max(3.0, i_days * 0.15):
            severity = max(severity, 1)
            parts.append(f"Due in {days_remaining:.0f}d")
        else:
            parts.append(f"{days_remaining:.0f}d left")

    hours_remaining: float | None = None
    hours_since = max(0.0, round(p_hours - float(row.get("last_completed_hours") or 0.0), 1))
    if i_hours > 0 and printer:
        hours_remaining = round(i_hours - hours_since, 1)
        if hours_remaining <= 0:
            severity = max(severity, 2)
            parts.append(f"Overdue {abs(hours_remaining):.1f}h")
        elif hours_remaining <= max(10.0, i_hours * 0.15):
            severity = max(severity, 1)
            parts.append(f"Due in {hours_remaining:.1f}h")
        else:
            parts.append(f"{hours_since:.0f}/{i_hours:.0f}h")

    layers_remaining: int | None = None
    layers_since = max(0, p_layers - int(row.get("last_completed_layers") or 0))
    if i_layers > 0 and printer:
        layers_remaining = i_layers - layers_since
        if layers_remaining <= 0:
            severity = max(severity, 2)
            parts.append(f"Overdue {abs(layers_remaining):,} layers")
        elif layers_remaining <= max(5000, int(i_layers * 0.15)):
            severity = max(severity, 1)
            parts.append(f"{layers_remaining:,} layers left")
        else:
            parts.append(f"{layers_since:,}/{i_layers:,} layers")

    status = "overdue" if severity == 2 else "due_soon" if severity == 1 else "healthy"
    return {
        **row,
        "enabled": bool(row.get("enabled", 1)),
        "printer_name": p_name,
        "printer_process": p_process,
        "printer_hours": round(p_hours, 1),
        "printer_layers": p_layers,
        "hours_since": hours_since,
        "layers_since": layers_since,
        "days_remaining": days_remaining,
        "hours_remaining": hours_remaining,
        "layers_remaining": layers_remaining,
        "due_status": status,
        "due_summary": " • ".join(parts) if parts else "As needed",
    }


def _enrich_part(row: dict[str, Any]) -> dict[str, Any]:
    qty = int(row["quantity"])
    min_q = int(row["min_quantity"])
    cost = round(float(row["unit_cost"]), 2)
    return {
        **row,
        "quantity": qty,
        "min_quantity": min_q,
        "unit_cost": cost,
        "total_value": round(qty * cost, 2),
        "low_stock": qty <= min_q,
    }


def _days_since_date(iso_or_date: str) -> int | None:
    if not iso_or_date:
        return None
    dt = _parse_iso(iso_or_date)
    if dt is None:
        try:
            dt = datetime.fromisoformat(iso_or_date[:10]).replace(tzinfo=timezone.utc)
        except Exception:
            return None
    return max(0, int((datetime.now(timezone.utc) - dt).total_seconds() // 86400))


def _load_dashboard_payload() -> dict[str, Any]:
    with db_session() as conn:
        p_rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, name, brand, model, process, status,
                       total_print_hours, total_layers,
                       nozzle_hours, filament_extruded_kg, carbon_filter_hours,
                       resin_consumed_l, ipa_wash_cycles, optical_last_cleaned, pump_tubing_installed_at
                FROM printers
                ORDER BY process DESC, name ASC
                """
            ).fetchall()
        ]
        t_rows = [dict(r) for r in conn.execute("SELECT * FROM maintenance_tasks ORDER BY title ASC").fetchall()]
        sp_rows = [
            dict(r) for r in conn.execute("SELECT * FROM spare_parts ORDER BY category ASC, name ASC").fetchall()
        ]
        log_rows = [
            dict(r) for r in conn.execute("SELECT * FROM maintenance_logs ORDER BY created_at DESC LIMIT 80").fetchall()
        ]

    p_map = {p["id"]: p for p in p_rows}
    tasks = [_evaluate_task(t, p_map) for t in t_rows]
    # Sort tasks: overdue -> due_soon -> healthy, then printer name
    rank = {"overdue": 0, "due_soon": 1, "healthy": 2}
    tasks.sort(key=lambda x: (rank.get(x["due_status"], 3), x["printer_name"], x["title"]))

    parts = [_enrich_part(sp) for sp in sp_rows]
    logs: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc)
    services_30d = 0
    for lg in log_rows:
        try:
            used = json.loads(lg.get("parts_used_json") or "[]")
        except Exception:
            used = []
        dt = _parse_iso(str(lg.get("created_at") or ""))
        if dt and (now - dt).days <= 30:
            services_30d += 1
        pid = lg.get("printer_id")
        pr_proc = p_map[pid]["process"] if pid and pid in p_map else "ALL"
        logs.append({**lg, "printer_process": pr_proc, "parts_used": used})

    def _proc_summary(proc_key: str) -> dict[str, Any]:
        p_tasks = [t for t in tasks if t["enabled"] and t["printer_process"] in (proc_key, "ALL")]
        p_parts = [sp for sp in parts if (sp.get("process") or "ALL").upper() in (proc_key, "ALL")]
        p_printers = [p for p in p_rows if p["process"] == proc_key]
        return {
            "printer_count": len(p_printers),
            "total_tasks": len(p_tasks),
            "overdue_tasks": sum(1 for t in p_tasks if t["due_status"] == "overdue"),
            "due_soon_tasks": sum(1 for t in p_tasks if t["due_status"] == "due_soon"),
            "healthy_tasks": sum(1 for t in p_tasks if t["due_status"] == "healthy"),
            "total_spare_parts": len(p_parts),
            "low_spare_parts": sum(1 for sp in p_parts if sp["low_stock"]),
            "total_spares_value": round(sum(sp["total_value"] for sp in p_parts), 2),
        }

    overdue_cnt = sum(1 for t in tasks if t["enabled"] and t["due_status"] == "overdue")
    due_soon_cnt = sum(1 for t in tasks if t["enabled"] and t["due_status"] == "due_soon")
    low_parts_cnt = sum(1 for sp in parts if sp["low_stock"])
    spares_val = round(sum(sp["total_value"] for sp in parts), 2)

    printers_out = []
    for p in p_rows:
        t_layers = int(p.get("total_layers") or 0)
        opt_date = str(p.get("optical_last_cleaned") or "")
        pump_date = str(p.get("pump_tubing_installed_at") or "")
        printers_out.append(
            {
                "id": p["id"],
                "name": p["name"],
                "brand": p["brand"],
                "model": p["model"],
                "process": p["process"],
                "status": p["status"],
                # FDM metrics
                "total_print_hours": round(float(p.get("total_print_hours") or 0.0), 1),
                "nozzle_hours": round(float(p.get("nozzle_hours") or 0.0), 1),
                "filament_extruded_kg": round(float(p.get("filament_extruded_kg") or 0.0), 2),
                "carbon_filter_hours": round(float(p.get("carbon_filter_hours") or 0.0), 1),
                # SLA metrics
                "total_layers": t_layers,
                "tank_wear_pct": min(100, int(round((t_layers / 75000.0) * 100.0))),
                "resin_consumed_l": round(float(p.get("resin_consumed_l") or 0.0), 2),
                "ipa_wash_cycles": int(p.get("ipa_wash_cycles") or 0),
                "optical_last_cleaned": opt_date,
                "optical_days_since": _days_since_date(opt_date),
                "pump_tubing_installed_at": pump_date,
                "pump_tubing_days": _days_since_date(pump_date),
            }
        )

    return {
        "summary": {
            "total_tasks": len(tasks),
            "overdue_tasks": overdue_cnt,
            "due_soon_tasks": due_soon_cnt,
            "healthy_tasks": sum(1 for t in tasks if t["enabled"] and t["due_status"] == "healthy"),
            "total_spare_parts": len(parts),
            "low_spare_parts": low_parts_cnt,
            "total_spares_value": spares_val,
            "services_last_30d": services_30d,
        },
        "fdm_summary": _proc_summary("FDM"),
        "sla_summary": _proc_summary("SLA"),
        "printers": printers_out,
        "tasks": tasks,
        "spare_parts": parts,
        "logs": logs,
        "email_pipeline": get_email_pipeline_status(),
    }


@router.get("/dashboard")
async def get_maintenance_dashboard() -> dict[str, Any]:
    return _load_dashboard_payload()


@router.patch("/printers/{printer_id}/counters")
async def update_printer_counters(printer_id: str, body: PrinterCountersUpdate) -> dict[str, Any]:
    data = body.model_dump(exclude_unset=True)
    with db_session() as conn:
        row = conn.execute("SELECT id, name FROM printers WHERE id = ?", (printer_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Printer not found")
        updates: list[str] = []
        params: list[Any] = []
        for col in (
            "total_print_hours",
            "total_layers",
            "nozzle_hours",
            "filament_extruded_kg",
            "carbon_filter_hours",
            "resin_consumed_l",
            "ipa_wash_cycles",
            "optical_last_cleaned",
            "pump_tubing_installed_at",
        ):
            if col in data and data[col] is not None:
                updates.append(f"{col} = ?")
                params.append(data[col])
        if updates:
            params.append(printer_id)
            conn.execute(f"UPDATE printers SET {', '.join(updates)} WHERE id = ?", params)
    log_activity(f"Updated maintenance metrics for {row['name']}.", category="maintenance")
    return {"ok": True, "printer_id": printer_id, **data}


@router.post("/tasks")
async def create_maintenance_task(body: MaintenanceTaskCreate) -> dict[str, Any]:
    tid = f"pm-{uuid.uuid4().hex[:8]}"
    now = utc_now_iso()
    p_hours = 0.0
    p_layers = 0
    with db_session() as conn:
        if body.printer_id:
            pr = conn.execute(
                "SELECT total_print_hours, total_layers FROM printers WHERE id = ?", (body.printer_id,)
            ).fetchone()
            if pr:
                p_hours = float(pr["total_print_hours"] or 0.0)
                p_layers = int(pr["total_layers"] or 0)
        conn.execute(
            """
            INSERT INTO maintenance_tasks (
                id, printer_id, title, category, description,
                interval_days, interval_hours, interval_layers,
                last_completed_at, last_completed_hours, last_completed_layers,
                notes, enabled, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (
                tid,
                body.printer_id or None,
                body.title.strip(),
                body.category.strip() or "General",
                body.description.strip(),
                body.interval_days,
                body.interval_hours,
                body.interval_layers,
                now,
                p_hours,
                p_layers,
                body.notes.strip(),
                now,
                now,
            ),
        )
    log_activity(f"Added maintenance schedule '{body.title.strip()}'.", category="maintenance")
    return {"ok": True, "id": tid}


@router.patch("/tasks/{task_id}")
async def update_maintenance_task(task_id: str, body: MaintenanceTaskUpdate) -> dict[str, Any]:
    data = body.model_dump(exclude_unset=True)
    if not data:
        return {"ok": True, "id": task_id}
    updates: list[str] = []
    params: list[Any] = []
    for k in ("printer_id", "title", "category", "description", "interval_days", "interval_hours", "interval_layers", "notes"):
        if k in data:
            updates.append(f"{k} = ?")
            params.append(data[k] if (data[k] != "" or k != "printer_id") else None)
    if "enabled" in data and data["enabled"] is not None:
        updates.append("enabled = ?")
        params.append(1 if data["enabled"] else 0)
    updates.append("updated_at = ?")
    params.append(utc_now_iso())
    params.append(task_id)
    with db_session() as conn:
        cur = conn.execute(f"UPDATE maintenance_tasks SET {', '.join(updates)} WHERE id = ?", params)
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Maintenance task not found")
    return {"ok": True, "id": task_id}


@router.delete("/tasks/{task_id}")
async def delete_maintenance_task(task_id: str) -> dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM maintenance_tasks WHERE id = ?", (task_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Maintenance task not found")
    return {"ok": True}


@router.post("/tasks/{task_id}/complete")
async def complete_maintenance_task(task_id: str, body: CompleteTaskRequest) -> dict[str, Any]:
    now = utc_now_iso()
    parts_summary: list[dict[str, Any]] = []
    parts_cost = 0.0

    with db_session() as conn:
        task = conn.execute("SELECT * FROM maintenance_tasks WHERE id = ?", (task_id,)).fetchone()
        if not task:
            raise HTTPException(status_code=404, detail="Maintenance task not found")
        pid = task["printer_id"]
        p_name = "Fleet-Wide"
        p_hours = 0.0
        p_layers = 0
        if pid:
            pr = conn.execute(
                "SELECT name, total_print_hours, total_layers FROM printers WHERE id = ?", (pid,)
            ).fetchone()
            if pr:
                p_name = pr["name"]
                p_hours = float(pr["total_print_hours"] or 0.0)
                p_layers = int(pr["total_layers"] or 0)

        # Deduct any consumed spare parts
        for item in body.parts_used:
            sp = conn.execute("SELECT * FROM spare_parts WHERE id = ?", (item.part_id,)).fetchone()
            if sp:
                new_q = max(0, int(sp["quantity"]) - item.quantity)
                conn.execute(
                    "UPDATE spare_parts SET quantity = ?, updated_at = ? WHERE id = ?",
                    (new_q, now, sp["id"]),
                )
                line_cost = round(float(sp["unit_cost"]) * item.quantity, 2)
                parts_cost += line_cost
                parts_summary.append(
                    {"part_id": sp["id"], "part_name": sp["name"], "quantity": item.quantity, "cost": line_cost}
                )

        conn.execute(
            """
            UPDATE maintenance_tasks
            SET last_completed_at = ?, last_completed_hours = ?, last_completed_layers = ?, updated_at = ?
            WHERE id = ?
            """,
            (now, p_hours, p_layers, now, task_id),
        )

        lid = f"mlog-{uuid.uuid4().hex[:8]}"
        total_cost = round(parts_cost + float(body.extra_cost or 0.0), 2)
        conn.execute(
            """
            INSERT INTO maintenance_logs (
                id, task_id, printer_id, printer_name, activity_type, title,
                performed_by, parts_used_json, cost, hours_at_service, layers_at_service,
                notes, created_at
            ) VALUES (?, ?, ?, ?, 'pm_completed', ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                lid,
                task_id,
                pid,
                p_name,
                task["title"],
                body.performed_by.strip() or "Operator",
                json.dumps(parts_summary),
                total_cost,
                p_hours,
                p_layers,
                body.notes.strip(),
                now,
            ),
        )

    log_activity(
        f"Completed PM '{task['title']}' on {p_name} (by {body.performed_by.strip() or 'Operator'}).",
        category="maintenance",
        level="success",
    )
    return {"ok": True, "log_id": lid, "total_cost": total_cost, "parts_used": parts_summary}


@router.post("/parts")
async def create_spare_part(body: SparePartCreate) -> dict[str, Any]:
    pid = f"part-{uuid.uuid4().hex[:8]}"
    now = utc_now_iso()
    proc_val = body.process.strip().upper()
    if proc_val not in ("FDM", "SLA", "ALL"):
        proc_val = "ALL"
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO spare_parts (
                id, name, sku, category, process, compatible_models, quantity, min_quantity,
                unit_cost, location, supplier, reorder_url, notes, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                pid,
                body.name.strip(),
                body.sku.strip(),
                body.category.strip() or "General",
                proc_val,
                body.compatible_models.strip(),
                body.quantity,
                body.min_quantity,
                body.unit_cost,
                body.location.strip() or "Parts Bin",
                body.supplier.strip(),
                body.reorder_url.strip(),
                body.notes.strip(),
                now,
            ),
        )
        row = conn.execute("SELECT * FROM spare_parts WHERE id = ?", (pid,)).fetchone()
    log_activity(f"Added spare part '{body.name.strip()}' ({proc_val}, qty {body.quantity}).", category="maintenance")
    return _enrich_part(dict(row))


@router.patch("/parts/{part_id}")
async def update_spare_part(part_id: str, body: SparePartUpdate) -> dict[str, Any]:
    data = body.model_dump(exclude_unset=True)
    updates: list[str] = []
    params: list[Any] = []
    for k in (
        "name",
        "sku",
        "category",
        "process",
        "compatible_models",
        "quantity",
        "min_quantity",
        "unit_cost",
        "location",
        "supplier",
        "reorder_url",
        "notes",
    ):
        if k in data and data[k] is not None:
            updates.append(f"{k} = ?")
            params.append(data[k])
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM spare_parts WHERE id = ?", (part_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Spare part not found")
        if updates:
            updates.append("updated_at = ?")
            params.append(utc_now_iso())
            params.append(part_id)
            conn.execute(f"UPDATE spare_parts SET {', '.join(updates)} WHERE id = ?", params)
        row = conn.execute("SELECT * FROM spare_parts WHERE id = ?", (part_id,)).fetchone()
    return _enrich_part(dict(row))


@router.delete("/parts/{part_id}")
async def delete_spare_part(part_id: str) -> dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM spare_parts WHERE id = ?", (part_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Spare part not found")
    return {"ok": True}


@router.post("/logs")
async def create_maintenance_log(body: MaintenanceLogCreate) -> dict[str, Any]:
    now = utc_now_iso()
    lid = f"mlog-{uuid.uuid4().hex[:8]}"
    parts_summary: list[dict[str, Any]] = []
    parts_cost = 0.0

    with db_session() as conn:
        p_name = "Fleet-Wide"
        p_hours = 0.0
        p_layers = 0
        if body.printer_id:
            pr = conn.execute(
                "SELECT name, total_print_hours, total_layers FROM printers WHERE id = ?", (body.printer_id,)
            ).fetchone()
            if pr:
                p_name = pr["name"]
                p_hours = float(pr["total_print_hours"] or 0.0)
                p_layers = int(pr["total_layers"] or 0)

        for item in body.parts_used:
            sp = conn.execute("SELECT * FROM spare_parts WHERE id = ?", (item.part_id,)).fetchone()
            if sp:
                new_q = max(0, int(sp["quantity"]) - item.quantity)
                conn.execute(
                    "UPDATE spare_parts SET quantity = ?, updated_at = ? WHERE id = ?",
                    (new_q, now, sp["id"]),
                )
                line_cost = round(float(sp["unit_cost"]) * item.quantity, 2)
                parts_cost += line_cost
                parts_summary.append(
                    {"part_id": sp["id"], "part_name": sp["name"], "quantity": item.quantity, "cost": line_cost}
                )

        total_cost = round(parts_cost + float(body.extra_cost or 0.0), 2)
        conn.execute(
            """
            INSERT INTO maintenance_logs (
                id, task_id, printer_id, printer_name, activity_type, title,
                performed_by, parts_used_json, cost, hours_at_service, layers_at_service,
                notes, created_at
            ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                lid,
                body.printer_id or None,
                p_name,
                body.activity_type.strip() or "repair",
                body.title.strip(),
                body.performed_by.strip() or "Operator",
                json.dumps(parts_summary),
                total_cost,
                p_hours,
                p_layers,
                body.notes.strip(),
                now,
            ),
        )

    log_activity(f"Logged maintenance ({body.activity_type}) on {p_name}: {body.title.strip()}.", category="maintenance")
    return {"ok": True, "id": lid, "total_cost": total_cost}


@router.delete("/logs/{log_id}")
async def delete_maintenance_log(log_id: str) -> dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM maintenance_logs WHERE id = ?", (log_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Maintenance log not found")
    return {"ok": True}


@router.post("/alerts/send")
async def send_maintenance_alert_email() -> dict[str, Any]:
    """Email overdue/due-soon maintenance tasks and low-stock spare parts to admin@additiv3.com."""
    dash = _load_dashboard_payload()
    cfg = get_all_settings()
    recipient = (cfg.get("low_stock_email_to") or "admin@additiv3.com").strip()
    shop_name = (cfg.get("shop_name") or "Additiv3 OS").strip()

    action_tasks = [t for t in dash["tasks"] if t["enabled"] and t["due_status"] in ("overdue", "due_soon")]
    low_parts = [sp for sp in dash["spare_parts"] if sp["low_stock"]]

    if not action_tasks and not low_parts:
        return {
            "ok": True,
            "sent": False,
            "recipient": recipient,
            "message": "All machines are healthy and all spare parts are above minimum stock.",
        }

    subject = (
        f"[{shop_name}] Maintenance & Spare Parts Alert — "
        f"{len(action_tasks)} task(s), {len(low_parts)} low part(s)"
    )
    lines = [f"{shop_name} — Machine Maintenance & Spare Parts Report", ""]
    if action_tasks:
        lines.append("DUE / OVERDUE MAINTENANCE TASKS:")
        for t in action_tasks:
            lines.append(f"- [{t['due_status'].upper()}] {t['printer_name']} — {t['title']} ({t['due_summary']})")
        lines.append("")
    if low_parts:
        lines.append("LOW-STOCK SPARE PARTS TO REORDER:")
        for sp in low_parts:
            lines.append(
                f"- {sp['name']} ({sp['sku'] or sp['category']}): {sp['quantity']} left (min {sp['min_quantity']}) • ${sp['unit_cost']:.2f}/ea"
            )
    text_body = "\n".join(lines)

    task_rows_html = "".join(
        f"<tr><td style='padding:8px;border-bottom:1px solid #2b2b2b;color:{'#fb7185' if t['due_status']=='overdue' else '#fbbf24'};font-weight:700;'>{html.escape(t['due_status'].upper())}</td>"
        f"<td style='padding:8px;border-bottom:1px solid #2b2b2b;color:#fff;'>{html.escape(t['printer_name'])}</td>"
        f"<td style='padding:8px;border-bottom:1px solid #2b2b2b;color:#e5e5e5;'>{html.escape(t['title'])}</td>"
        f"<td style='padding:8px;border-bottom:1px solid #2b2b2b;font-family:monospace;color:#a3a3a3;'>{html.escape(t['due_summary'])}</td></tr>"
        for t in action_tasks
    )
    part_rows_html = "".join(
        f"<tr><td style='padding:8px;border-bottom:1px solid #2b2b2b;color:#fff;'>{html.escape(sp['name'])}</td>"
        f"<td style='padding:8px;border-bottom:1px solid #2b2b2b;color:#a3a3a3;'>{html.escape(sp['compatible_models'])}</td>"
        f"<td style='padding:8px;border-bottom:1px solid #2b2b2b;font-family:monospace;color:#fbbf24;font-weight:700;'>{sp['quantity']} / min {sp['min_quantity']}</td>"
        f"<td style='padding:8px;border-bottom:1px solid #2b2b2b;font-family:monospace;color:#13C2C2;'>${sp['unit_cost']:.2f}</td></tr>"
        for sp in low_parts
    )
    html_body = f"""
    <div style="background:#121212;color:#e5e5e5;font-family:Inter,Segoe UI,Arial,sans-serif;padding:24px;">
      <div style="max-width:720px;margin:0 auto;background:#1e1e1e;border:1px solid #303030;border-radius:10px;overflow:hidden;">
        <div style="background:#272727;padding:16px 20px;border-bottom:1px solid #333;">
          <h2 style="margin:0;color:#fff;font-size:18px;">{html.escape(shop_name)} — Maintenance & Spare Parts Alert</h2>
        </div>
        <div style="padding:18px 20px;">
          {f"<h3 style='color:#69B1FF;font-size:13px;text-transform:uppercase;'>Maintenance Tasks ({len(action_tasks)})</h3><table style='width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px;'><tbody>{task_rows_html}</tbody></table>" if action_tasks else ""}
          {f"<h3 style='color:#fbbf24;font-size:13px;text-transform:uppercase;'>Low Spare Parts ({len(low_parts)})</h3><table style='width:100%;border-collapse:collapse;font-size:12px;'><tbody>{part_rows_html}</tbody></table>" if low_parts else ""}
        </div>
      </div>
    </div>
    """

    ok, detail = await send_smtp_email(subject, text_body, html_body, cfg)
    log_activity(
        f"Maintenance alert email ({len(action_tasks)} tasks, {len(low_parts)} low parts) to {recipient}: {detail}",
        category="maintenance",
        level="success" if ok else "warn",
    )
    return {
        "ok": ok,
        "sent": ok,
        "recipient": recipient,
        "tasks_count": len(action_tasks),
        "low_parts_count": len(low_parts),
        "message": detail,
    }
