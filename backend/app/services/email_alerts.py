from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import html
import json
import math
import smtplib
import ssl
from typing import Any

from ..database import db_session, get_all_settings, get_setting, log_activity, utc_now_iso


def load_material_order() -> dict[str, list[str]]:
    raw = get_setting("inventory_material_order", "{}")
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return {
                str(k).upper(): [str(m).strip().lower() for m in v if str(m).strip()]
                for k, v in parsed.items()
                if isinstance(v, list)
            }
    except Exception:
        pass
    return {}


def make_group_key(process: str, material: str, color: str) -> str:
    return f"{process.strip().upper()}|{material.strip().lower()}|{color.strip().lower()}"


def compute_inventory_hierarchy(
    spools: list[dict[str, Any]],
    alert_map: dict[str, dict[str, Any]] | None = None,
    material_order: dict[str, list[str]] | None = None,
) -> dict[str, Any]:
    """Build 3-level inventory hierarchy: Process -> Material -> Color with custom ordering & summary metrics."""
    alert_map = alert_map or {}
    material_order = material_order if material_order is not None else load_material_order()
    proc_buckets: dict[str, dict[str, dict[str, list[dict[str, Any]]]]] = {"FDM": {}, "SLA": {}}
    for sp in spools:
        proc = str(sp.get("process") or "FDM").upper()
        if proc not in proc_buckets:
            proc_buckets[proc] = {}
        mat_label = str(sp.get("material") or "Other").strip() or "Other"
        col_label = str(sp.get("color") or "Unassigned").strip() or "Unassigned"
        mat_key = mat_label.lower()
        col_key = col_label.lower()
        mat_dict = proc_buckets[proc].setdefault(mat_key, {})
        mat_dict.setdefault(col_key, []).append(sp)

    processes_out: list[dict[str, Any]] = []
    low_groups_out: list[dict[str, Any]] = []
    total_color_groups = 0
    total_inventory_value = 0.0
    total_sealed_all = 0
    total_opened_all = 0
    total_loaded_all = 0
    total_expiring_all = 0
    total_expired_all = 0

    brands_set: set[str] = set()
    materials_set: set[str] = set()
    colors_set: set[str] = set()
    locations_set: set[str] = set()
    shipments_set: set[str] = set()
    ctypes_set: set[str] = set()
    for sp in spools:
        if sp.get("brand"):
            brands_set.add(str(sp["brand"]).strip())
        if sp.get("material"):
            materials_set.add(str(sp["material"]).strip())
        if sp.get("color"):
            colors_set.add(str(sp["color"]).strip())
        if sp.get("location"):
            locations_set.add(str(sp["location"]).strip())
        if sp.get("shipment_type"):
            shipments_set.add(str(sp["shipment_type"]).strip())
        if sp.get("container_type"):
            ctypes_set.add(str(sp["container_type"]).strip())

    for proc in ("FDM", "SLA"):
        mat_map = proc_buckets.get(proc, {})
        unit = "mL" if proc == "SLA" else "g"
        order_list = material_order.get(proc, [])
        order_rank = {m: idx for idx, m in enumerate(order_list)}

        sorted_mats = sorted(
            mat_map.items(),
            key=lambda kv: (order_rank.get(kv[0], 10_000), kv[0]),
        )

        materials_out: list[dict[str, Any]] = []
        proc_total_rem = 0.0
        proc_total_init = 0.0
        proc_spool_count = 0
        proc_low_count = 0
        proc_value = 0.0
        proc_sealed = 0
        proc_opened = 0
        proc_loaded = 0
        proc_expiring = 0
        proc_expired = 0

        for _mkey, col_map in sorted_mats:
            colors_out: list[dict[str, Any]] = []
            mat_display = ""
            mat_rem = 0.0
            mat_init = 0.0
            mat_spools = 0
            mat_low_count = 0
            mat_value = 0.0
            mat_sealed = 0
            mat_opened = 0
            mat_loaded = 0
            mat_expiring = 0
            mat_expired = 0

            for _ckey, group_spools in sorted(col_map.items(), key=lambda kv: kv[0]):
                first = group_spools[0]
                mat_display = mat_display or str(first.get("material") or "Other").strip()
                col_display = str(first.get("color") or "Unassigned").strip()
                hex_col = str(first.get("hex") or "#71717a")
                g_key = make_group_key(proc, mat_display, col_display)

                total_rem = round(sum(float(s.get("remaining_amount") or 0.0) for s in group_spools), 1)
                total_init = round(sum(float(s.get("initial_amount") or 0.0) for s in group_spools), 1)
                group_value = round(
                    sum(
                        (float(s.get("remaining_amount") or 0.0) / max(1.0, float(s.get("initial_amount") or 1000.0)))
                        * float(s.get("cost_per_unit") or 0.0)
                        for s in group_spools
                    ),
                    2,
                )
                group_threshold = round(
                    max((float(s.get("low_stock_threshold") or 0.0) for s in group_spools), default=200.0),
                    1,
                )
                min_sealed = max((int(s.get("min_sealed_rolls") or 0) for s in group_spools), default=0)

                sealed_cnt = sum(1 for s in group_spools if str(s.get("container_state") or "sealed") == "sealed" and float(s.get("remaining_amount") or 0) > 0)
                opened_cnt = sum(1 for s in group_spools if str(s.get("container_state") or "") == "opened" and float(s.get("remaining_amount") or 0) > 0)
                loaded_cnt = sum(1 for s in group_spools if str(s.get("container_state") or "") == "loaded" and float(s.get("remaining_amount") or 0) > 0)
                empty_cnt = sum(1 for s in group_spools if str(s.get("container_state") or "") == "empty" or float(s.get("remaining_amount") or 0) <= 0)
                expiring_cnt = sum(1 for s in group_spools if bool(s.get("expiring_soon")) and not bool(s.get("expired")))
                expired_cnt = sum(1 for s in group_spools if bool(s.get("expired")))

                low_by_weight = total_rem <= group_threshold
                low_by_rolls = min_sealed > 0 and sealed_cnt < min_sealed
                is_low = low_by_weight or low_by_rolls
                reasons: list[str] = []
                if low_by_weight:
                    reasons.append(f"≤ {group_threshold:g}{unit}")
                if low_by_rolls:
                    reasons.append(f"< {min_sealed} sealed {'cartridge' if proc == 'SLA' else 'roll'}{'' if min_sealed == 1 else 's'}")
                low_reason = " & ".join(reasons)

                pct = min(100, int(round((total_rem / max(1.0, total_init)) * 100.0)))

                avg_unit_size = (
                    sum(float(s.get("initial_amount") or 1000.0) for s in group_spools) / len(group_spools)
                )
                avg_cost = sum(float(s.get("cost_per_unit") or 0.0) for s in group_spools) / len(group_spools)
                target_stock = max(group_threshold * 2.5, avg_unit_size * max(2.0, float(min_sealed + 1)))
                deficit = max(0.0, target_stock - total_rem)
                rec_units = max(1, int(math.ceil(deficit / max(250.0, avg_unit_size)))) if is_low else 0
                if low_by_rolls:
                    rec_units = max(rec_units, max(1, min_sealed - sealed_cnt + 1))
                est_cost = round(rec_units * avg_cost, 2)

                alert_info = alert_map.get(g_key)
                color_node = {
                    "group_key": g_key,
                    "process": proc,
                    "material": mat_display,
                    "color": col_display,
                    "hex": hex_col,
                    "unit": unit,
                    "spool_count": len(group_spools),
                    "sealed_count": sealed_cnt,
                    "opened_count": opened_cnt,
                    "loaded_count": loaded_cnt,
                    "empty_count": empty_cnt,
                    "expiring_count": expiring_cnt,
                    "expired_count": expired_cnt,
                    "effective_units": round(total_rem / max(1.0, avg_unit_size), 2),
                    "total_initial": total_init,
                    "total_remaining": total_rem,
                    "pct_remaining": pct,
                    "estimated_value": group_value,
                    "low_stock_threshold": group_threshold,
                    "min_sealed_rolls": min_sealed,
                    "low_stock": is_low,
                    "low_stock_reason": low_reason,
                    "recommended_order_units": rec_units,
                    "recommended_order_unit_label": "cartridges (1L)" if proc == "SLA" else "rolls (1kg)",
                    "estimated_reorder_cost": est_cost,
                    "last_alert_sent_at": alert_info["sent_at"] if alert_info else None,
                    "last_alert_status": alert_info["status"] if alert_info else None,
                    "spools": group_spools,
                }
                colors_out.append(color_node)
                total_color_groups += 1
                mat_rem += total_rem
                mat_init += total_init
                mat_spools += len(group_spools)
                mat_value += group_value
                mat_sealed += sealed_cnt
                mat_opened += opened_cnt
                mat_loaded += loaded_cnt
                mat_expiring += expiring_cnt
                mat_expired += expired_cnt
                if is_low:
                    mat_low_count += 1
                    low_groups_out.append(color_node)

            mat_pct = min(100, int(round((mat_rem / max(1.0, mat_init)) * 100.0)))
            materials_out.append(
                {
                    "process": proc,
                    "material": mat_display,
                    "unit": unit,
                    "color_count": len(colors_out),
                    "spool_count": mat_spools,
                    "sealed_count": mat_sealed,
                    "opened_count": mat_opened,
                    "loaded_count": mat_loaded,
                    "expiring_count": mat_expiring,
                    "expired_count": mat_expired,
                    "total_initial": round(mat_init, 1),
                    "total_remaining": round(mat_rem, 1),
                    "pct_remaining": mat_pct,
                    "estimated_value": round(mat_value, 2),
                    "low_stock_count": mat_low_count,
                    "colors": colors_out,
                }
            )
            proc_total_rem += mat_rem
            proc_total_init += mat_init
            proc_spool_count += mat_spools
            proc_low_count += mat_low_count
            proc_value += mat_value
            proc_sealed += mat_sealed
            proc_opened += mat_opened
            proc_loaded += mat_loaded
            proc_expiring += mat_expiring
            proc_expired += mat_expired

        proc_pct = min(100, int(round((proc_total_rem / max(1.0, proc_total_init)) * 100.0)))
        total_inventory_value += proc_value
        total_sealed_all += proc_sealed
        total_opened_all += proc_opened
        total_loaded_all += proc_loaded
        total_expiring_all += proc_expiring
        total_expired_all += proc_expired
        processes_out.append(
            {
                "process": proc,
                "label": "FDM Filaments" if proc == "FDM" else "SLA Resins",
                "unit": unit,
                "material_count": len(materials_out),
                "color_count": sum(m["color_count"] for m in materials_out),
                "spool_count": proc_spool_count,
                "sealed_count": proc_sealed,
                "opened_count": proc_opened,
                "loaded_count": proc_loaded,
                "expiring_count": proc_expiring,
                "expired_count": proc_expired,
                "total_initial": round(proc_total_init, 1),
                "total_remaining": round(proc_total_rem, 1),
                "pct_remaining": proc_pct,
                "estimated_value": round(proc_value, 2),
                "low_stock_count": proc_low_count,
                "materials": materials_out,
            }
        )

    fdm_node = next((p for p in processes_out if p["process"] == "FDM"), None)
    sla_node = next((p for p in processes_out if p["process"] == "SLA"), None)

    return {
        "processes": processes_out,
        "low_stock_groups": low_groups_out,
        "available_filters": {
            "brands": sorted(brands_set, key=str.lower),
            "materials": sorted(materials_set, key=str.lower),
            "colors": sorted(colors_set, key=str.lower),
            "locations": sorted(locations_set, key=str.lower),
            "shipment_types": sorted(shipments_set, key=str.lower),
            "container_types": sorted(ctypes_set, key=str.lower),
        },
        "summary": {
            "total_spools": len(spools),
            "total_materials": sum(p["material_count"] for p in processes_out),
            "total_color_groups": total_color_groups,
            "low_stock_group_count": len(low_groups_out),
            "total_sealed": total_sealed_all,
            "total_opened": total_opened_all,
            "total_loaded": total_loaded_all,
            "expiring_soon_count": total_expiring_all,
            "expired_count": total_expired_all,
            "total_inventory_value": round(total_inventory_value, 2),
            "fdm_total_remaining": fdm_node["total_remaining"] if fdm_node else 0.0,
            "fdm_total_initial": fdm_node["total_initial"] if fdm_node else 0.0,
            "fdm_pct_remaining": fdm_node["pct_remaining"] if fdm_node else 0,
            "fdm_value": fdm_node["estimated_value"] if fdm_node else 0.0,
            "fdm_sealed_rolls": fdm_node["sealed_count"] if fdm_node else 0,
            "fdm_open_rolls": (fdm_node["opened_count"] + fdm_node["loaded_count"]) if fdm_node else 0,
            "sla_total_remaining": sla_node["total_remaining"] if sla_node else 0.0,
            "sla_total_initial": sla_node["total_initial"] if sla_node else 0.0,
            "sla_pct_remaining": sla_node["pct_remaining"] if sla_node else 0,
            "sla_value": sla_node["estimated_value"] if sla_node else 0.0,
            "sla_sealed_cartridges": sla_node["sealed_count"] if sla_node else 0,
            "sla_open_cartridges": (sla_node["opened_count"] + sla_node["loaded_count"]) if sla_node else 0,
            "estimated_total_reorder_cost": round(
                sum(float(g["estimated_reorder_cost"]) for g in low_groups_out), 2
            ),
        },
    }


def _build_reorder_email_bodies(
    low_groups: list[dict[str, Any]],
    shop_name: str,
) -> tuple[str, str, str]:
    count = len(low_groups)
    est_total = sum(float(g["estimated_reorder_cost"]) for g in low_groups)
    subject = f"[{shop_name}] Low Material Alert — {count} color{'s' if count != 1 else ''} need reorder"

    text_lines = [
        f"{shop_name} — Low Material Inventory Reorder Alert",
        f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
        "",
        "The following Process -> Material -> Color groups are at or below their low-stock threshold:",
        "",
    ]
    for g in low_groups:
        text_lines.append(
            f"- {g['process']} > {g['material']} > {g['color']}: "
            f"{g['total_remaining']} {g['unit']} remaining "
            f"(threshold: {g['low_stock_threshold']} {g['unit']}) "
            f"| Order {g['recommended_order_units']} {g['recommended_order_unit_label']} "
            f"(~${g['estimated_reorder_cost']:.2f})"
        )
    text_lines.extend(
        [
            "",
            f"Estimated Total Reorder Cost: ${est_total:.2f}",
            "Open Additiv3 OS -> Material Inventory to review stock levels and restock.",
        ]
    )
    text_body = "\n".join(text_lines)

    rows_html = []
    for g in low_groups:
        swatch = html.escape(str(g.get("hex") or "#71717a"))
        rows_html.append(
            f"""
            <tr>
              <td style="padding:10px 12px;border-bottom:1px solid #2b2b2b;font-family:monospace;color:#69B1FF;">{html.escape(g['process'])}</td>
              <td style="padding:10px 12px;border-bottom:1px solid #2b2b2b;color:#ffffff;font-weight:600;">{html.escape(g['material'])}</td>
              <td style="padding:10px 12px;border-bottom:1px solid #2b2b2b;color:#e5e5e5;">
                <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:{swatch};border:1px solid #666;margin-right:6px;vertical-align:middle;"></span>
                {html.escape(g['color'])}
              </td>
              <td style="padding:10px 12px;border-bottom:1px solid #2b2b2b;font-family:monospace;color:#fbbf24;font-weight:700;">{g['total_remaining']} {html.escape(g['unit'])}</td>
              <td style="padding:10px 12px;border-bottom:1px solid #2b2b2b;font-family:monospace;color:#a3a3a3;">{g['low_stock_threshold']} {html.escape(g['unit'])}</td>
              <td style="padding:10px 12px;border-bottom:1px solid #2b2b2b;color:#13C2C2;font-weight:600;">{g['recommended_order_units']} {html.escape(g['recommended_order_unit_label'])}</td>
              <td style="padding:10px 12px;border-bottom:1px solid #2b2b2b;font-family:monospace;color:#e5e5e5;">${g['estimated_reorder_cost']:.2f}</td>
            </tr>
            """
        )

    html_body = f"""
    <div style="background:#121212;color:#e5e5e5;font-family:Inter,Segoe UI,Arial,sans-serif;padding:24px;">
      <div style="max-width:740px;margin:0 auto;background:#1e1e1e;border:1px solid #303030;border-radius:10px;overflow:hidden;">
        <div style="background:#272727;padding:16px 20px;border-bottom:1px solid #333;">
          <h2 style="margin:0;color:#ffffff;font-size:18px;">{html.escape(shop_name)} — Low Material Reorder Alert</h2>
          <p style="margin:4px 0 0;color:#a3a3a3;font-size:12px;">
            {count} material color group{'s' if count != 1 else ''} reached low-stock threshold.
          </p>
        </div>
        <div style="padding:18px 20px;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead>
              <tr style="text-align:left;color:#a3a3a3;font-size:11px;text-transform:uppercase;border-bottom:1px solid #3a3a3a;">
                <th style="padding:8px 12px;">Process</th>
                <th style="padding:8px 12px;">Material</th>
                <th style="padding:8px 12px;">Color</th>
                <th style="padding:8px 12px;">Remaining</th>
                <th style="padding:8px 12px;">Threshold</th>
                <th style="padding:8px 12px;">Suggested Order</th>
                <th style="padding:8px 12px;">Est. Cost</th>
              </tr>
            </thead>
            <tbody>
              {''.join(rows_html)}
            </tbody>
          </table>
          <div style="margin-top:16px;padding:12px 14px;background:#161616;border:1px solid #2f2f2f;border-radius:8px;font-size:13px;">
            <strong style="color:#ffffff;">Estimated Total Reorder Cost:</strong>
            <span style="color:#13C2C2;font-family:monospace;font-weight:700;margin-left:6px;">${est_total:.2f}</span>
          </div>
        </div>
      </div>
    </div>
    """
    return subject, text_body, html_body


def _send_smtp_sync(
    subject: str,
    text_body: str,
    html_body: str,
    cfg: dict[str, str],
    to_override: str | None = None,
) -> tuple[bool, str]:
    host = (cfg.get("smtp_host") or "").strip()
    port = int(cfg.get("smtp_port") or 587)
    use_tls = (cfg.get("smtp_use_tls") or "true").lower() == "true"
    username = (cfg.get("smtp_username") or "").strip()
    password = (cfg.get("smtp_password") or "").strip()
    to_addr = (to_override or cfg.get("low_stock_email_to") or "admin@additiv3.com").strip()
    from_addr = (cfg.get("smtp_from") or username or "Additiv3 OS <admin@additiv3.com>").strip()

    if not host:
        return False, "SMTP host is not configured (open Settings -> Email Alerts)."
    if not to_addr:
        return False, "Recipient email is not configured."
    if not password:
        return (
            False,
            "SMTP password / App Password is not configured yet (open Settings -> Low-Stock Email Pipeline).",
        )

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_addr
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        ctx = ssl.create_default_context()
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=15, context=ctx) as server:
                if username:
                    server.login(username, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=15) as server:
                server.ehlo()
                if use_tls:
                    server.starttls(context=ctx)
                    server.ehlo()
                if username:
                    server.login(username, password)
                server.send_message(msg)
        return True, f"Sent reorder alert email to {to_addr} via {host}:{port}"
    except Exception as exc:
        return False, f"SMTP send failed ({host}:{port}): {exc}"


async def send_smtp_email(
    subject: str,
    text_body: str,
    html_body: str,
    cfg: dict[str, str],
    to_override: str | None = None,
) -> tuple[bool, str]:
    return await asyncio.to_thread(_send_smtp_sync, subject, text_body, html_body, cfg, to_override)


def get_email_pipeline_status(cfg: dict[str, str] | None = None) -> dict[str, Any]:
    cfg = cfg or get_all_settings()
    host = (cfg.get("smtp_host") or "").strip()
    pwd = (cfg.get("smtp_password") or "").strip()
    return {
        "enabled": (cfg.get("low_stock_email_enabled") or "true").lower() == "true",
        "configured": bool(host and pwd),
        "recipient": (cfg.get("low_stock_email_to") or "admin@additiv3.com").strip(),
        "smtp_host": host,
        "smtp_port": int(cfg.get("smtp_port") or 587),
        "cooldown_hours": float(cfg.get("low_stock_cooldown_hours") or 24),
    }


def _parse_iso(ts: str) -> datetime | None:
    try:
        dt = datetime.fromisoformat(ts)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None


async def check_and_notify_low_stock(
    *,
    force: bool = False,
    group_keys: list[str] | None = None,
) -> dict[str, Any]:
    """Evaluate Process -> Material -> Color stock totals and email consolidated reorder alert when low."""
    cfg = get_all_settings()
    enabled = (cfg.get("low_stock_email_enabled") or "true").lower() == "true"
    recipient = (cfg.get("low_stock_email_to") or "admin@additiv3.com").strip()
    shop_name = (cfg.get("shop_name") or "Additiv3 OS").strip()
    try:
        cooldown_hours = max(0.0, float(cfg.get("low_stock_cooldown_hours") or 24))
    except ValueError:
        cooldown_hours = 24.0

    with db_session() as conn:
        spools = [dict(r) for r in conn.execute("SELECT * FROM material_spools").fetchall()]
        alert_rows = [dict(r) for r in conn.execute("SELECT * FROM low_stock_alert_log").fetchall()]

    alert_map = {r["group_key"]: r for r in alert_rows}
    tree = compute_inventory_hierarchy(spools, alert_map)
    low_groups = tree["low_stock_groups"]
    low_keys = {g["group_key"] for g in low_groups}

    # Clear cooldown entries for any groups that have been restocked above threshold
    restocked_keys = [k for k in alert_map if k not in low_keys]
    if restocked_keys:
        with db_session() as conn:
            for k in restocked_keys:
                conn.execute("DELETE FROM low_stock_alert_log WHERE group_key = ?", (k,))

    if group_keys is not None:
        wanted = set(group_keys)
        candidates = [g for g in low_groups if g["group_key"] in wanted]
    else:
        candidates = list(low_groups)

    if not candidates:
        return {
            "ok": True,
            "sent": False,
            "count": 0,
            "recipient": recipient,
            "message": "All material color groups are currently above low-stock thresholds.",
        }

    if not force and not enabled:
        return {
            "ok": True,
            "sent": False,
            "count": len(candidates),
            "recipient": recipient,
            "message": "Automatic low-stock email alerts are disabled in Settings.",
        }

    now_dt = datetime.now(timezone.utc)
    to_notify: list[dict[str, Any]] = []
    for g in candidates:
        if force:
            to_notify.append(g)
            continue
        prev = alert_map.get(g["group_key"])
        if prev and prev.get("status") == "sent":
            prev_dt = _parse_iso(str(prev.get("sent_at") or ""))
            if prev_dt and (now_dt - prev_dt) < timedelta(hours=cooldown_hours):
                continue
        to_notify.append(g)

    if not to_notify:
        return {
            "ok": True,
            "sent": False,
            "count": 0,
            "recipient": recipient,
            "message": f"Low-stock alert already emailed within the last {cooldown_hours:g}h cooldown window.",
        }

    subject, text_body, html_body = _build_reorder_email_bodies(to_notify, shop_name)
    ok, detail = await send_smtp_email(subject, text_body, html_body, cfg)
    now_iso = utc_now_iso()
    status_str = "sent" if ok else "failed"

    with db_session() as conn:
        for g in to_notify:
            conn.execute(
                """
                INSERT INTO low_stock_alert_log (
                    group_key, process, material, color, remaining_amount,
                    threshold_amount, unit, recipient, status, detail, sent_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(group_key) DO UPDATE SET
                    remaining_amount = excluded.remaining_amount,
                    threshold_amount = excluded.threshold_amount,
                    recipient = excluded.recipient,
                    status = excluded.status,
                    detail = excluded.detail,
                    sent_at = excluded.sent_at
                """,
                (
                    g["group_key"],
                    g["process"],
                    g["material"],
                    g["color"],
                    g["total_remaining"],
                    g["low_stock_threshold"],
                    g["unit"],
                    recipient,
                    status_str,
                    detail,
                    now_iso,
                ),
            )

    log_activity(
        f"Low-stock reorder email ({len(to_notify)} group{'s' if len(to_notify) != 1 else ''}) to {recipient}: {detail}",
        category="inventory",
        level="success" if ok else "warn",
    )
    return {
        "ok": ok,
        "sent": ok,
        "count": len(to_notify),
        "recipient": recipient,
        "groups": [f"{g['process']} > {g['material']} > {g['color']}" for g in to_notify],
        "message": detail,
    }


async def send_test_alert_email(to_override: str | None = None) -> dict[str, Any]:
    cfg = get_all_settings()
    shop_name = (cfg.get("shop_name") or "Additiv3 OS").strip()
    recipient = (to_override or cfg.get("low_stock_email_to") or "admin@additiv3.com").strip()
    subject = f"[{shop_name}] Test Low-Stock Email Alert"
    text_body = (
        f"This is a test email from {shop_name}.\n\n"
        "Your SMTP low-stock material reorder pipeline is connected and ready.\n"
        "Whenever any Process -> Material -> Color stock total drops at or below its threshold, "
        f"{shop_name} will send a consolidated reorder table to {recipient}."
    )
    html_body = f"""
    <div style="background:#121212;color:#e5e5e5;font-family:Inter,Segoe UI,Arial,sans-serif;padding:24px;">
      <div style="max-width:560px;margin:0 auto;background:#1e1e1e;border:1px solid #303030;border-radius:10px;padding:20px;">
        <h2 style="margin:0 0 8px;color:#ffffff;font-size:17px;">{html.escape(shop_name)} — SMTP Connected</h2>
        <p style="margin:0;color:#cbd5e1;font-size:13px;line-height:1.5;">
          Your low-stock reorder email pipeline is verified. Whenever a <strong>Process → Material → Color</strong>
          group drops at or below its threshold, a consolidated reorder table will be emailed to
          <strong style="color:#69B1FF;">{html.escape(recipient)}</strong>.
        </p>
      </div>
    </div>
    """
    ok, detail = await send_smtp_email(subject, text_body, html_body, cfg, to_override=recipient)
    log_activity(f"SMTP test email to {recipient}: {detail}", category="inventory", level="success" if ok else "warn")
    return {"ok": ok, "recipient": recipient, "message": detail}
