from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from ..database import db_session, get_all_settings, log_activity, utc_now_iso
from ..slicers.orca_slicer import slice_fdm_with_orca
from ..slicers.preform_slicer import slice_sla_with_preform
from .fleet_manager import fleet_manager

ENGINEERING_MATERIALS = {"ABS", "ASA", "PA-CF", "PC", "PET-CF"}

PRIORITY_BASE_POSITION = {
    "urgent": 10,
    "high": 100,
    "normal": 500,
    "low": 900,
}


@dataclass
class MatchCandidate:
    printer: dict[str, Any]
    score: int
    reasons: list[str]
    exact_material: bool
    exact_color: bool


def _printer_has_material(printer: dict[str, Any], material: str, color: str) -> tuple[bool, bool]:
    """Check both active spool/resin tank AND all Bambu AMS slots."""
    mat_u = material.strip().lower()
    col_u = color.strip().lower()

    active_mat = (printer.get("loaded_material") or "").strip().lower()
    active_col = (printer.get("loaded_color") or "").strip().lower()
    if active_mat == mat_u and (not col_u or active_col == col_u):
        return True, True

    ams = json.loads(printer.get("ams_slots_json") or "[]")
    mat_found = active_mat == mat_u
    for slot in ams:
        s_mat = str(slot.get("material", "")).strip().lower()
        s_col = str(slot.get("color", "")).strip().lower()
        if s_mat == mat_u:
            mat_found = True
            if not col_u or s_col == col_u:
                return True, True
    return mat_found, False


def rank_printers_for_job(
    job: dict[str, Any],
    printers: list[dict[str, Any]],
    only_idle: bool = False,
) -> list[MatchCandidate]:
    """Score every compatible printer in the 12-printer fleet for a given job."""
    candidates: list[MatchCandidate] = []
    pref_id = job.get("preferred_printer_id")
    mat_upper = (job.get("material") or "").strip().upper()
    needs_chamber = mat_upper in ENGINEERING_MATERIALS
    px = int(job.get("part_x_mm") or 0)
    py = int(job.get("part_y_mm") or 0)
    pz = int(job.get("part_z_mm") or 0)

    for p in printers:
        if not p.get("enabled"):
            continue
        if p["process"] != job["process"]:
            continue
        if p["status"] in ("offline", "error"):
            continue
        if only_idle and p["status"] != "idle":
            continue
        if pref_id and p["id"] != pref_id:
            continue

        # Check build volume fit
        if px > p["build_x_mm"] or py > p["build_y_mm"] or pz > p["build_z_mm"]:
            continue

        supported = [m.lower() for m in json.loads(p.get("supported_materials_json") or "[]")]
        if supported and mat_upper.lower() not in supported:
            # Allow generic match if material is a resin/filament variant not listed verbatim
            if not any(mat_upper.lower() in s or s in mat_upper.lower() for s in supported):
                continue

        score = 0
        reasons: list[str] = []

        if p["status"] == "idle":
            score += 100
            reasons.append("Idle now")
        elif p["status"] == "bed_clear_wait":
            score += 35
            reasons.append("Needs bed clear")
        elif p["status"] == "printing":
            eta = int(p.get("eta_minutes") or 60)
            score += max(5, 30 - eta // 10)
            reasons.append(f"Printing ({eta}m left)")

        exact_mat, exact_col = _printer_has_material(p, job["material"], job["color"])
        if exact_mat and exact_col:
            score += 70
            reasons.append(f"Loaded {job['material']} ({job['color']})")
        elif exact_mat:
            score += 30
            reasons.append(f"Loaded {job['material']} (color swap needed)")

        if needs_chamber:
            if p.get("has_heated_chamber"):
                score += 25
                reasons.append("Active heated chamber")
            else:
                score -= 10
                reasons.append("Passive enclosure")

        # Prefer right-sized build volume (save large X-Max 4 / H2D for larger parts)
        volume = p["build_x_mm"] * p["build_y_mm"] * p["build_z_mm"]
        if volume <= 260 * 260 * 260:
            score += 10
            reasons.append("Right-sized build plate")
        elif px >= 250 or py >= 250 or pz >= 250:
            score += 20
            reasons.append("Large format fit")

        if pref_id and p["id"] == pref_id:
            score += 200
            reasons.append("Pinned printer")

        candidates.append(
            MatchCandidate(
                printer=p,
                score=score,
                reasons=reasons,
                exact_material=exact_mat,
                exact_color=exact_col,
            )
        )

    candidates.sort(key=lambda c: c.score, reverse=True)
    return candidates


def compute_next_queue_position(priority_tier: str) -> int:
    base = PRIORITY_BASE_POSITION.get(priority_tier, 500)
    with db_session() as conn:
        row = conn.execute(
            "SELECT MAX(queue_position) AS max_pos FROM jobs WHERE queue_position >= ? AND queue_position < ?",
            (base, base + 90),
        ).fetchone()
    max_pos = row["max_pos"] if row and row["max_pos"] is not None else base - 1
    return int(max_pos) + 1


async def slice_job(job_id: str) -> tuple[bool, str]:
    """Run OrcaSlicer CLI (FDM) or PreFormServer API (SLA) for a job."""
    with db_session() as conn:
        j_row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not j_row:
            return False, "Job not found"
        job = dict(j_row)
        p_rows = conn.execute("SELECT * FROM printers WHERE enabled = 1").fetchall()
        printers = [dict(r) for r in p_rows]
        conn.execute(
            "UPDATE jobs SET status = 'slicing', updated_at = ? WHERE id = ?",
            (utc_now_iso(), job_id),
        )

    await fleet_manager.broadcast_snapshot()

    ranked = rank_printers_for_job(job, printers, only_idle=False)
    best_printer = ranked[0].printer if ranked else None

    if job["process"] == "SLA":
        result = await slice_sla_with_preform(job, best_printer)
    else:
        result = await slice_fdm_with_orca(job, best_printer)

    now = utc_now_iso()
    notes = job.get("notes") or ""
    if result.scene_id and f"preform_scene:{result.scene_id}" not in notes:
        notes = f"{notes} preform_scene:{result.scene_id}".strip()

    with db_session() as conn:
        conn.execute(
            """
            UPDATE jobs
            SET status = ?, slicer_used = ?, sliced_file_path = ?,
                slicer_command = ?, slicer_log = ?,
                estimated_time_min = ?, estimated_material_amount = ?,
                material_unit = ?, notes = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                "queued" if result.success else "failed",
                result.slicer_used,
                result.sliced_file_path,
                result.command_str,
                result.log,
                result.estimated_time_min,
                result.estimated_material_amount,
                result.material_unit,
                notes,
                now,
                job_id,
            ),
        )

    if result.success:
        log_activity(
            f"Sliced '{job['part_name']}' ({job['process']}) via {result.slicer_used}: "
            f"{result.estimated_time_min}m, {result.estimated_material_amount}{result.material_unit}.",
            category="slicer",
            level="success",
        )
        await fleet_manager.broadcast_snapshot()
        settings = get_all_settings()
        if settings.get("auto_dispatch_enabled", "true").lower() == "true":
            await run_auto_dispatch()
        return True, f"Sliced via {result.slicer_used}"

    log_activity(
        f"Slicing failed for '{job['part_name']}': {result.log[:160]}",
        category="slicer",
        level="error",
    )
    await fleet_manager.broadcast_snapshot()
    return False, result.log


async def run_auto_dispatch() -> list[dict[str, str]]:
    """Assign highest-priority queued jobs to the best matching idle printers."""
    settings = get_all_settings()
    require_exact_color = settings.get("require_exact_color_match", "true").lower() == "true"

    dispatched: list[dict[str, str]] = []
    with db_session() as conn:
        queued_jobs = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM jobs WHERE status = 'queued' ORDER BY queue_position ASC, created_at ASC"
            ).fetchall()
        ]
        printers = [dict(r) for r in conn.execute("SELECT * FROM printers WHERE enabled = 1").fetchall()]

    used_printers: set[str] = set()
    for job in queued_jobs:
        available = [p for p in printers if p["id"] not in used_printers]
        ranked = rank_printers_for_job(job, available, only_idle=True)
        if not ranked:
            continue

        chosen: MatchCandidate | None = None
        for cand in ranked:
            if job.get("preferred_printer_id") == cand.printer["id"]:
                chosen = cand
                break
            if require_exact_color:
                if cand.exact_material and cand.exact_color:
                    chosen = cand
                    break
            else:
                if cand.exact_material:
                    chosen = cand
                    break

        if not chosen:
            continue

        ok, msg = await fleet_manager.start_job_on_printer(chosen.printer["id"], job["id"])
        if ok:
            used_printers.add(chosen.printer["id"])
            dispatched.append(
                {
                    "job_id": job["id"],
                    "part_name": job["part_name"],
                    "printer_id": chosen.printer["id"],
                    "printer_name": chosen.printer["name"],
                    "reason": ", ".join(chosen.reasons),
                }
            )
    return dispatched
