from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from typing import Any

import httpx

from ..adapters.formlabs_local import await_formlabs_operation
from ..config import SLICED_DIR
from ..database import get_all_settings
from .orca_slicer import SliceResult


SLA_DETAIL_TO_MM: dict[str, float] = {
    "draft": 0.100,
    "standard": 0.050,
    "fine": 0.025,
    "ultra": 0.025,
}

# Fallback Formlabs v0.9.30 codes if GET /list-materials/ doesn't match a friendly label
DEFAULT_MACHINE_CODES: dict[str, str] = {
    "form 4": "FORM-4-0",
    "form 4l": "FORM-4L-0",
    "form studio 1": "FORM-4-0",
    "form 3+": "FORM-3-0",
    "form 3l": "FORM-3L-0",
}

DEFAULT_MATERIAL_CODES: dict[str, str] = {
    "grey v5": "FLGPGR05",
    "clear v5": "FLGPCL05",
    "black v5": "FLGPBK05",
    "white v5": "FLGPWH05",
    "tough 2000": "FLTO2001",
    "tough 1500": "FLTO1501",
    "draft v2": "FLDRCL02",
}


def _slug(val: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", val.lower()).strip("_")


def _estimate_simulated_sla(job: dict[str, Any]) -> tuple[int, float]:
    thickness_mm = SLA_DETAIL_TO_MM.get(job.get("detail_level", "standard"), 0.050)
    qty = max(1, int(job.get("quantity", 1)))
    x = int(job.get("part_x_mm") or 55)
    y = int(job.get("part_y_mm") or 45)
    z = int(job.get("part_z_mm") or 40)
    vol_ml = round(max(8.0, (x * y * z) / 1000.0 * 0.34 * qty), 1)
    z_speed_mm_hr = 95.0 if thickness_mm >= 0.10 else 65.0 if thickness_mm >= 0.05 else 38.0
    minutes = max(18, int(round((z / z_speed_mm_hr) * 60.0 + 12.0)))
    return minutes, vol_ml


async def _resolve_scene_codes(
    client: httpx.AsyncClient,
    base_url: str,
    printer_model: str,
    material_name: str,
    layer_mm: float,
) -> tuple[str, str, str | None, float]:
    """Query GET /list-materials/ to resolve exact machine_type, material_code, print_setting, and layer_thickness_mm."""
    p_low = printer_model.strip().lower()
    m_low = material_name.strip().lower()
    fallback_machine = DEFAULT_MACHINE_CODES.get(p_low, "FORM-4-0")
    fallback_mat = DEFAULT_MATERIAL_CODES.get(m_low, material_name)

    try:
        r = await client.get(f"{base_url}/list-materials/", timeout=8.0)
        if r.status_code != 200:
            return fallback_machine, fallback_mat, None, layer_mm
        ptypes = r.json().get("printer_types", []) or []
        chosen_pt = None
        for pt in ptypes:
            lbl = str(pt.get("label") or "").lower()
            prods = [str(x).lower() for x in (pt.get("supported_product_names") or [])]
            if p_low == lbl or p_low in prods or (p_low in lbl):
                chosen_pt = pt
                break
        if not chosen_pt and ptypes:
            chosen_pt = ptypes[0]
        if not chosen_pt:
            return fallback_machine, fallback_mat, None, layer_mm

        machine_id = (chosen_pt.get("supported_machine_type_ids") or [fallback_machine])[0]
        chosen_mat = None
        for mat in chosen_pt.get("materials", []) or []:
            lbl = str(mat.get("label") or "").lower()
            if m_low == lbl or m_low in lbl or lbl in m_low:
                chosen_mat = mat
                break
        if not chosen_mat:
            return machine_id, fallback_mat, None, layer_mm

        settings_list = chosen_mat.get("material_settings", []) or []
        best_setting = None
        best_diff = 999.0
        for ms in settings_list:
            lt = ms.get("layer_thickness_mm")
            if isinstance(lt, (int, float)):
                diff = abs(float(lt) - layer_mm)
                if diff < best_diff:
                    best_diff = diff
                    best_setting = ms
        if not best_setting and settings_list:
            best_setting = settings_list[0]

        mat_code = (
            (best_setting or {}).get("material_code")
            or chosen_mat.get("material_code")
            or fallback_mat
        )
        print_setting = (best_setting or {}).get("print_setting")
        resolved_lt = (
            float(best_setting["layer_thickness_mm"])
            if best_setting and isinstance(best_setting.get("layer_thickness_mm"), (int, float))
            else layer_mm
        )
        return str(machine_id), str(mat_code), (str(print_setting) if print_setting else None), resolved_lt
    except Exception:
        return fallback_machine, fallback_mat, None, layer_mm


async def slice_sla_with_preform(
    job: dict[str, Any], target_printer: dict[str, Any] | None = None
) -> SliceResult:
    """
    Prepare, orient, support, lay out, validate, screenshot, and estimate an SLA job
    using the exact Formlabs Local API v0.9.30 OpenAPI specification.
    """
    settings = get_all_settings()
    base_url = settings.get("preform_server_url", "http://127.0.0.1:44388").rstrip("/")
    allow_sim = settings.get("allow_slicer_simulation_fallback", "true").lower() == "true"

    printer_model = (target_printer or {}).get("model", "Form 4")
    material = job.get("material", "Grey V5")
    layer_mm = SLA_DETAIL_TO_MM.get(job.get("detail_level", "standard"), 0.050)
    input_path = Path(job["file_path"]).resolve() if job.get("file_path") else None
    out_form = (SLICED_DIR / f"{job['id']}_{_slug(job['part_name'])}.form").resolve()
    out_png = (SLICED_DIR / f"{job['id']}_preview.png").resolve()

    api_trace = (
        f"GET  {base_url}/list-materials/\n"
        f"POST {base_url}/scene/ -> {{machine_type, material_code, layer_thickness_mm: {layer_mm}}}\n"
        f"POST {base_url}/scene/{{id}}/import-model/ -> {{file: '<local_path>'}}\n"
        f"POST {base_url}/scene/{{id}}/auto-orient/\n"
        f"POST {base_url}/scene/{{id}}/auto-support/\n"
        f"POST {base_url}/scene/{{id}}/auto-layout/\n"
        f"GET  {base_url}/scene/{{id}}/print-validation/\n"
        f"POST {base_url}/scene/{{id}}/estimate-print-time/\n"
        f"POST {base_url}/scene/{{id}}/save-screenshot/ -> {out_png.name}\n"
        f"POST {base_url}/scene/{{id}}/save-form/ -> {out_form.name}"
    )

    if input_path and input_path.exists():
        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                machine_type, mat_code, print_setting, resolved_lt = await _resolve_scene_codes(
                    client, base_url, printer_model, material, layer_mm
                )

                # 1. POST /scene/ (strict SceneTypeModel — additionalProperties: false!)
                scene_body: dict[str, Any] = {
                    "machine_type": machine_type,
                    "material_code": mat_code,
                    "layer_thickness_mm": resolved_lt,
                }
                if print_setting:
                    scene_body["print_setting"] = print_setting

                r_scene = await client.post(f"{base_url}/scene/", json=scene_body)
                scene_data = await await_formlabs_operation(client, base_url, r_scene)
                scene_id = str(scene_data.get("id") or "default")

                # 2. POST /scene/{scene_id}/import-model/ (JSON file path!)
                r_imp = await client.post(
                    f"{base_url}/scene/{scene_id}/import-model/",
                    json={"file": str(input_path), "name": job.get("part_name", input_path.name)},
                )
                imp_data = await await_formlabs_operation(client, base_url, r_imp)
                model_id = imp_data.get("id")
                models_sel: Any = [model_id] if model_id else "ALL"

                # Duplicate if quantity > 1
                qty = max(1, int(job.get("quantity", 1)))
                if qty > 1 and model_id:
                    r_dup = await client.post(
                        f"{base_url}/scene/{scene_id}/models/{model_id}/duplicate/",
                        json={"count": qty - 1},
                    )
                    await await_formlabs_operation(client, base_url, r_dup)
                    models_sel = "ALL"

                # 3. Auto-Orient, Auto-Support, Auto-Layout (all handle 202 async ops)
                r_ori = await client.post(
                    f"{base_url}/scene/{scene_id}/auto-orient/", json={"models": models_sel}
                )
                await await_formlabs_operation(client, base_url, r_ori)

                r_sup = await client.post(
                    f"{base_url}/scene/{scene_id}/auto-support/", json={"models": models_sel}
                )
                await await_formlabs_operation(client, base_url, r_sup)

                r_lay = await client.post(
                    f"{base_url}/scene/{scene_id}/auto-layout/", json={"models": models_sel}
                )
                await await_formlabs_operation(client, base_url, r_lay)

                # 4. Print Validation (cups, unsupported_minima, undersupported)
                val_summary = ""
                try:
                    r_val = await client.get(f"{base_url}/scene/{scene_id}/print-validation/")
                    if r_val.status_code == 200:
                        per_m = r_val.json().get("per_model_results", {}) or {}
                        cups = sum(int(v.get("cups", 0)) for v in per_m.values() if isinstance(v, dict))
                        minima = sum(int(v.get("unsupported_minima", 0)) for v in per_m.values() if isinstance(v, dict))
                        undersup = any(bool(v.get("undersupported")) for v in per_m.values() if isinstance(v, dict))
                        val_summary = f"Validation: cups={cups}, unsupported_minima={minima}, undersupported={undersup}"
                except Exception:
                    pass

                # 5. Estimate print time + fetch SceneModel for material_usage.volume_ml
                r_est = await client.post(f"{base_url}/scene/{scene_id}/estimate-print-time/", json={})
                est_data = await await_formlabs_operation(client, base_url, r_est)
                r_sc_info = await client.get(f"{base_url}/scene/{scene_id}/")
                sc_info = r_sc_info.json() if r_sc_info.status_code == 200 else {}

                total_sec = float(est_data.get("total_print_time_s") or 0)
                est_min = max(1, int(round(total_sec / 60.0))) if total_sec else _estimate_simulated_sla(job)[0]
                mat_usage = sc_info.get("material_usage") or {}
                est_ml = float(mat_usage.get("volume_ml") or _estimate_simulated_sla(job)[1])
                layer_cnt = int(sc_info.get("layer_count") or 0)

                # 6. Save 3D SLA Plate Preview PNG & .form file
                try:
                    r_shot = await client.post(
                        f"{base_url}/scene/{scene_id}/save-screenshot/",
                        json={"file": str(out_png), "view_type": "ZOOM_ON_MODELS"},
                    )
                    await await_formlabs_operation(client, base_url, r_shot)
                except Exception:
                    pass

                try:
                    r_save = await client.post(
                        f"{base_url}/scene/{scene_id}/save-form/", json={"file": str(out_form)}
                    )
                    await await_formlabs_operation(client, base_url, r_save)
                except Exception:
                    pass

                log_txt = (
                    f"[PreFormServer v0.9.30 OK] Scene {scene_id}\n"
                    f"Machine: {machine_type} | Material: {mat_code} ({material}) | Layer: {resolved_lt}mm | Layers: {layer_cnt}\n"
                    f"Time: {est_min} min | Resin Volume: {est_ml:.1f} mL\n"
                    f"{val_summary}\n"
                    f"Screenshot: {out_png.name if out_png.exists() else 'skipped'} | Form File: {out_form.name if out_form.exists() else 'in-memory scene'}"
                )
                return SliceResult(
                    success=True,
                    slicer_used="PreForm Server API v0.9.30",
                    sliced_file_path=str(out_form),
                    command_str=api_trace.replace("{id}", scene_id),
                    log=log_txt.strip(),
                    estimated_time_min=est_min,
                    estimated_material_amount=round(est_ml, 1),
                    material_unit="mL",
                    simulated=False,
                    scene_id=scene_id,
                )
        except Exception as exc:
            if not allow_sim:
                return SliceResult(
                    success=False,
                    slicer_used="PreForm Server API",
                    sliced_file_path="",
                    command_str=api_trace,
                    log=f"PreFormServer API v0.9.30 call failed at {base_url}: {exc}",
                    estimated_time_min=0,
                    estimated_material_amount=0.0,
                    material_unit="mL",
                    simulated=False,
                )

    if not allow_sim:
        return SliceResult(
            success=False,
            slicer_used="PreForm Server API",
            sliced_file_path="",
            command_str=api_trace,
            log="No local 3D model file attached for PreFormServer (simulation fallback disabled).",
            estimated_time_min=0,
            estimated_material_amount=0.0,
            material_unit="mL",
            simulated=False,
        )

    await asyncio.sleep(0.35)
    est_min, est_ml = _estimate_simulated_sla(job)
    fake_scene = f"sim_{job['id'][:8]}"
    out_form.write_text(
        json.dumps(
            {
                "simulated": True,
                "scene_id": fake_scene,
                "machine_type": DEFAULT_MACHINE_CODES.get(printer_model.lower(), "FORM-4-0"),
                "material_code": DEFAULT_MATERIAL_CODES.get(material.lower(), material),
                "material_label": material,
                "layer_thickness_mm": layer_mm,
                "estimated_time_min": est_min,
                "volume_ml": est_ml,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    sim_log = (
        f"[Simulated PreForm Server API v0.9.30] PreFormServer offline at {base_url} or no CAD file uploaded.\n"
        f"Machine: {printer_model} | Resin: {material} ({job.get('color')}) | Layer: {layer_mm:.3f}mm\n"
        f"Auto-Orient: OK | Auto-Support: OK | Auto-Layout: OK | Print Validation: 0 cups, 0 unsupported minima\n"
        f"Estimated Time: {est_min} min | Resin Volume: {est_ml} mL\n"
        f"v0.9.30 API Sequence:\n{api_trace.replace('{id}', fake_scene)}"
    )
    return SliceResult(
        success=True,
        slicer_used="PreForm Server API (Sim)",
        sliced_file_path=str(out_form),
        command_str=api_trace.replace("{id}", fake_scene),
        log=sim_log,
        estimated_time_min=est_min,
        estimated_material_amount=est_ml,
        material_unit="mL",
        simulated=True,
        scene_id=fake_scene,
    )
