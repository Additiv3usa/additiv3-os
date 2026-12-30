from __future__ import annotations

from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app import config, database
from app.main import app


@pytest.fixture(autouse=True)
def isolated_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    test_db = tmp_path / "test_printflow.db"
    monkeypatch.setattr(config, "DB_PATH", test_db)
    monkeypatch.setattr(database, "DB_PATH", test_db)
    database.init_db()


def test_fleet_seed_has_exact_12_printers() -> None:
    with TestClient(app) as client:
        resp = client.get("/api/printers")
        assert resp.status_code == 200
        printers = resp.json()
        assert len(printers) == 12
        models = [p["model"] for p in printers]
        assert models.count("Form 4") == 1
        assert models.count("Form Studio 1") == 1
        assert models.count("H2D") == 2
        assert models.count("P2S") == 3
        assert models.count("P1S") == 3
        assert models.count("Q2") == 1
        assert models.count("X-Max 4") == 1


def test_fdm_and_sla_webhook_slice_and_smart_matching() -> None:
    with TestClient(app) as client:
        # Disable auto-dispatch temporarily to test explicit slicing & matching
        client.put("/api/settings", json={"values": {"auto_dispatch_enabled": "false"}})

        r_fdm = client.post(
            "/api/webhooks/quotes",
            json={
                "id": "TEST-FDM-1",
                "customer_name": "Test Robotics",
                "part_name": "Bracket_PA_CF.stl",
                "manufacturing_process": "FDM",
                "material": "PA-CF",
                "color": "Black",
                "detail_level": "fine",
                "infill_density": 40,
                "quantity": 1,
                "priority": "urgent",
            },
        )
        assert r_fdm.status_code == 200
        fdm_job = r_fdm.json()
        assert fdm_job["process"] == "FDM"

        r_slice_fdm = client.post(f"/api/jobs/{fdm_job['id']}/slice")
        assert r_slice_fdm.status_code == 200

        matches = client.get(f"/api/jobs/{fdm_job['id']}/matches").json()
        assert len(matches) > 0
        # Bambu Lab H2D #1 has PA-CF Black loaded and heated chamber -> must rank #1
        assert matches[0]["printer_id"] == "bambu-h2d-1"

        r_sla = client.post(
            "/api/webhooks/quotes",
            json={
                "id": "TEST-SLA-1",
                "customer_name": "Test Med",
                "part_name": "Lens_Clear.stl",
                "manufacturing_process": "SLA",
                "material": "Clear V5",
                "color": "Clear",
                "detail_level": "fine",
                "infill_density": 100,
                "quantity": 2,
                "priority": "high",
            },
        )
        assert r_sla.status_code == 200
        sla_job = r_sla.json()
        r_slice_sla = client.post(f"/api/jobs/{sla_job['id']}/slice")
        assert r_slice_sla.status_code == 200

        sla_matches = client.get(f"/api/jobs/{sla_job['id']}/matches").json()
        assert sla_matches[0]["printer_id"] == "formstudio1-1"

        # Test changeable priority reorder
        reorder = client.patch(
            "/api/jobs/reorder",
            json={"ordered_job_ids": [sla_job["id"], fdm_job["id"]]},
        )
        assert reorder.status_code == 200

        # Test camera snapshot endpoint
        cam = client.get("/api/printers/bambu-h2d-1/camera/snapshot")
        assert cam.status_code == 200
        assert "image/svg+xml" in cam.headers["content-type"]

        # Test manual nozzle, bed, and chamber temperature adjustment
        temp_resp = client.post(
            "/api/printers/bambu-h2d-1/temperatures",
            json={"nozzle_target": 245, "bed_target": 80, "chamber_target": 55},
        )
        assert temp_resp.status_code == 200
        updated_p = temp_resp.json()["printer"]
        assert updated_p["nozzle_target"] == 245.0
        assert updated_p["bed_target"] == 80.0
        assert updated_p["chamber_target"] == 55.0

        # Reset temps back to 0
        client.post(
            "/api/printers/bambu-h2d-1/temperatures",
            json={"nozzle_target": 0, "bed_target": 0, "chamber_target": 0},
        )

        # Clean up test jobs
        client.delete(f"/api/jobs/{fdm_job['id']}")
        client.delete(f"/api/jobs/{sla_job['id']}")
        client.put("/api/settings", json={"values": {"auto_dispatch_enabled": "true"}})


def test_dev_prod_mode_toggle_and_bambu_plugin_endpoints() -> None:
    with TestClient(app) as client:
        # Toggle to PROD
        r_prod = client.post("/api/settings/mode", json={"mode": "prod"})
        assert r_prod.status_code == 200
        assert r_prod.json()["mode"] == "prod"
        printers_prod = client.get("/api/printers").json()
        assert all(not p["simulation_mode"] for p in printers_prod)

        # Toggle back to DEV
        r_dev = client.post("/api/settings/mode", json={"mode": "dev"})
        assert r_dev.status_code == 200
        assert r_dev.json()["mode"] == "dev"
        printers_dev = client.get("/api/printers").json()
        assert all(p["simulation_mode"] for p in printers_dev)

        # Bambu Network Plugin status & URL scheme check
        bp = client.get("/api/bambu/plugin-status")
        assert bp.status_code == 200
        assert bp.json()["connection_mode"] in ("network_plugin", "developer_mode", "local_server")
        assert "third-party-integration" in bp.json()["wiki_url"]


def test_hms_decoder_machine_commands_inventory_and_analytics() -> None:
    from app.adapters.bambu_hms import decode_hms_list

    decoded = decode_hms_list([{"attr": 0x07002000, "code": 0x00020002}])
    assert len(decoded) == 1
    assert decoded[0]["code"] == "HMS_0700_2000_0002_0002"
    assert "wiki.bambulab.com" in decoded[0]["wiki_url"]

    with TestClient(app) as client:
        # Motion XYZ & G-Code Console commands on simulated printer
        cmd_r = client.post(
            "/api/printers/bambu-h2d-1/command",
            json={"command": "motors_off", "params": {}},
        )
        assert cmd_r.status_code == 200
        assert "M84" in cmd_r.json()["message"]

        gc_r = client.post(
            "/api/printers/bambu-h2d-1/command",
            json={"command": "gcode", "params": {"script": "G28"}},
        )
        assert gc_r.status_code == 200
        assert len(gc_r.json()["console"]) >= 2

        th_r = client.get("/api/printers/bambu-h2d-1/temp-history")
        assert th_r.status_code == 200

        # Inventory seeded + CRUD
        inv = client.get("/api/inventory")
        assert inv.status_code == 200
        assert len(inv.json()) >= 10

        # Analytics endpoint
        an = client.get("/api/analytics")
        assert an.status_code == 200
        assert "summary" in an.json()
        assert len(an.json()["by_printer"]) == 12


def test_create_rename_delete_printer_all_fans_and_bed_clear_ack() -> None:
    from app.adapters.bambu_mqtt import BambuMqttAdapter

    # Verify Bambu FINISH acknowledgment stays idle until new print starts
    adapter = BambuMqttAdapter()
    adapter.acknowledge_bed_cleared({"id": "bambu-h2d-1"})
    assert "bambu-h2d-1" in adapter._cleared_finish

    with TestClient(app) as client:
        # Catalog check
        cat = client.get("/api/printers/catalog")
        assert cat.status_code == 200
        brands = {v["brand"] for v in cat.json()["catalog"]}
        assert {"Bambu Lab", "Qidi", "Elegoo", "Formlabs", "HeyGears"}.issubset(brands)

        # Create new printer
        cr = client.post(
            "/api/printers",
            json={
                "name": "Elegoo Neptune 4 #1",
                "brand": "Elegoo",
                "model": "Neptune 4 Pro",
                "process": "FDM",
                "adapter_type": "qidi_moonraker",
                "ip_address": "10.0.0.200",
            },
        )
        assert cr.status_code == 200
        new_id = cr.json()["id"]

        # Rename printer
        rn = client.patch(f"/api/printers/{new_id}", json={"name": "Shop Neptune Pro"})
        assert rn.status_code == 200
        assert rn.json()["name"] == "Shop Neptune Pro"

        # All Fans 100% & OFF
        f_on = client.post(
            f"/api/printers/{new_id}/command",
            json={"command": "set_all_fans", "params": {"pct": 100}},
        )
        assert f_on.status_code == 200
        f_off = client.post(
            f"/api/printers/{new_id}/command",
            json={"command": "set_all_fans", "params": {"pct": 0}},
        )
        assert f_off.status_code == 200

        # Delete printer
        dl = client.delete(f"/api/printers/{new_id}")
        assert dl.status_code == 200
        assert client.get(f"/api/printers/{new_id}").status_code == 404

        # Formlabs v0.9.30 status & cartridge parser verification
        from app.adapters.formlabs_local import FormlabsLocalAdapter

        fl = FormlabsLocalAdapter()
        parsed = fl._parse_cartridges(
            {
                "cart-1": {
                    "cartridgeMaterialCode": "FLGPGR05",
                    "cartridgeOriginalVolume_mL": 1000.0,
                    "cartridgeEstimatedVolumeDispensed_mL": 250.0,
                }
            },
            {"FLGPGR05": "Grey V5"},
        )
        assert len(parsed) == 1
        assert parsed[0]["material_label"] == "Grey V5"
        assert parsed[0]["remaining_ml"] == 750.0
        assert parsed[0]["remaining_pct"] == 75

        fl_st = client.get("/api/formlabs/status")
        assert fl_st.status_code == 200
        assert "base_url" in fl_st.json()


def test_formlabs_cover_mode_and_bambu_p1s_port_6000_autofill() -> None:
    with TestClient(app) as client:
        # Formlabs Form 4 and Form Studio 1 default to cover image mode
        f4 = client.get("/api/printers/form4-1").json()
        fs1 = client.get("/api/printers/formstudio1-1").json()
        assert f4["camera_stream_mode"] == "cover"
        assert fs1["camera_stream_mode"] == "cover"

        # Bambu P1S auto-fills bambu6000://<ip> and uses MJPEG (TLS Port 6000 JPEG stream)
        p1s = client.patch(
            "/api/printers/bambu-p1s-1",
            json={
                "ip_address": "10.0.0.83",
                "access_code": "12345678",
                "camera_url": "",
                "simulation_mode": False,
            },
        )
        assert p1s.status_code == 200
        assert p1s.json()["camera_url"] == "bambu6000://10.0.0.83"
        assert p1s.json()["camera_stream_mode"] == "mjpeg"

        # Bambu H2D auto-fills rtsps://bblp:<code@ip>:322/streaming/live/1 and uses MSE
        h2d = client.patch(
            "/api/printers/bambu-h2d-1",
            json={
                "ip_address": "10.0.0.135",
                "access_code": "87654321",
                "camera_url": "",
                "simulation_mode": False,
            },
        )
        assert h2d.status_code == 200
        assert h2d.json()["camera_url"] == "rtsps://bblp:87654321@10.0.0.135:322/streaming/live/1"
        assert h2d.json()["camera_stream_mode"] == "mse"


def test_fdm_device_name_auto_sync_and_manual_rename_lock(monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio
    from app.adapters.base import PrinterTelemetry
    from app.services.fleet_manager import fleet_manager

    bambu_adapter = fleet_manager.adapters["bambu_mqtt"]

    async def fake_poll(printer: dict) -> PrinterTelemetry:
        if printer["id"] == "bambu-h2d-1":
            return PrinterTelemetry(status="idle", device_name="H2Dx01")
        return PrinterTelemetry(status="idle")

    async def fake_fetch(printer: dict) -> str | None:
        return "H2Dx01" if printer["id"] == "bambu-h2d-1" else None

    monkeypatch.setattr(bambu_adapter, "poll", fake_poll)
    monkeypatch.setattr(bambu_adapter, "fetch_device_name", fake_fetch)

    with TestClient(app) as client:
        # Put bambu-h2d-1 into PROD mode (without changing its name -> stays unlocked)
        r = client.patch("/api/printers/bambu-h2d-1", json={"simulation_mode": False})
        assert r.status_code == 200

        # Poll auto-syncs device name to H2Dx01
        asyncio.run(fleet_manager.poll_all_printers())
        assert client.get("/api/printers/bambu-h2d-1").json()["name"] == "H2Dx01"

        # Manual rename locks the name so subsequent polls don't overwrite it
        r_ren = client.patch("/api/printers/bambu-h2d-1", json={"name": "Custom H2D Bay"})
        assert r_ren.status_code == 200
        assert r_ren.json()["name"] == "Custom H2D Bay"
        asyncio.run(fleet_manager.poll_all_printers())
        assert client.get("/api/printers/bambu-h2d-1").json()["name"] == "Custom H2D Bay"

        # Explicit Sync Device Name button re-pulls H2Dx01 and unlocks auto-sync
        r_sync = client.post("/api/printers/bambu-h2d-1/sync-name")
        assert r_sync.status_code == 200
        assert r_sync.json()["synced"] is True
        assert r_sync.json()["printer"]["name"] == "H2Dx01"


def test_inventory_hierarchy_and_low_stock_email_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services import email_alerts

    sent_emails: list[dict[str, str]] = []

    async def fake_send_smtp(subject: str, text_body: str, html_body: str, cfg: dict, to_override: str | None = None):
        to_addr = to_override or cfg.get("low_stock_email_to", "admin@additiv3.com")
        sent_emails.append({"to": to_addr, "subject": subject, "text": text_body})
        return True, f"Sent reorder alert email to {to_addr}"

    monkeypatch.setattr(email_alerts, "send_smtp_email", fake_send_smtp)

    with TestClient(app) as client:
        # 1. Verify 3-level Process -> Material -> Color hierarchy & default recipient
        tree = client.get("/api/inventory/tree").json()
        assert [p["process"] for p in tree["processes"]] == ["FDM", "SLA"]
        assert tree["email_pipeline"]["recipient"] == "admin@additiv3.com"

        # 2. Add a unique FDM -> TPU -> Orange spool below threshold -> triggers automatic reorder email!
        sp_r = client.post(
            "/api/inventory",
            json={
                "name": "Bambu TPU 95A Orange",
                "process": "FDM",
                "material": "TPU",
                "color": "Orange",
                "hex": "#f97316",
                "brand": "Bambu Lab",
                "initial_amount": 1000,
                "remaining_amount": 150,
                "unit": "g",
                "cost_per_unit": 35,
                "low_stock_threshold": 250,
                "location": "Shelf B2",
            },
        )
        assert sp_r.status_code == 200
        assert len(sent_emails) >= 1
        assert sent_emails[-1]["to"] == "admin@additiv3.com"
        assert "TPU" in sent_emails[-1]["text"] and "Orange" in sent_emails[-1]["text"]

        # 3. Cooldown prevents duplicate non-forced auto email right away
        before_count = len(sent_emails)
        r_cd = client.post("/api/inventory/alerts/send", json={"force": False})
        assert r_cd.status_code == 200
        assert r_cd.json()["sent"] is False
        assert len(sent_emails) == before_count

        # 4. Group total check: adding a second 1kg TPU Orange spool restores group total (1150g > 250g)
        sp2_r = client.post(
            "/api/inventory",
            json={
                "name": "Bambu TPU 95A Orange #2",
                "process": "FDM",
                "material": "TPU",
                "color": "Orange",
                "hex": "#f97316",
                "brand": "Bambu Lab",
                "initial_amount": 1000,
                "remaining_amount": 1000,
                "unit": "g",
                "cost_per_unit": 35,
                "low_stock_threshold": 250,
                "location": "Shelf B2",
            },
        )
        assert sp2_r.status_code == 200
        tree2 = client.get("/api/inventory/tree").json()
        low_keys = [g["group_key"] for g in tree2["low_stock_groups"]]
        assert "FDM|tpu|orange" not in low_keys

        # 5. Update group threshold above 1150g -> marks group low again & emails!
        r_th = client.patch(
            "/api/inventory/group-threshold",
            json={"process": "FDM", "material": "TPU", "color": "Orange", "low_stock_threshold": 1200},
        )
        assert r_th.status_code == 200
        assert r_th.json()["updated_spools"] == 2
        assert len(sent_emails) == before_count + 1

        # 6. Test email endpoint
        r_test = client.post("/api/inventory/alerts/test", json={})
        assert r_test.status_code == 200
        assert r_test.json()["ok"] is True
        assert r_test.json()["recipient"] == "admin@additiv3.com"

        # 7. Custom Material tab reordering persisted in SQLite
        r_ord = client.put(
            "/api/inventory/materials/order",
            json={"process": "FDM", "ordered_materials": ["TPU", "PLA", "PETG"]},
        )
        assert r_ord.status_code == 200
        tree3 = client.get("/api/inventory/tree").json()
        fdm_mats = [m["material"] for m in tree3["processes"][0]["materials"]]
        assert fdm_mats[:3] == ["TPU", "PLA", "PETG"]
        assert tree3["summary"]["total_inventory_value"] > 0

        # 8. Delete entire Color group and entire Material group
        r_del_col = client.delete("/api/inventory/colors?process=FDM&material=TPU&color=Orange")
        assert r_del_col.status_code == 200
        assert r_del_col.json()["deleted_spools"] == 2

        r_del_mat = client.delete("/api/inventory/materials?process=FDM&material=ABS")
        assert r_del_mat.status_code == 200
        assert r_del_mat.json()["deleted_spools"] >= 1
        tree4 = client.get("/api/inventory/tree").json()
        fdm_mats_after = [m["material"] for m in tree4["processes"][0]["materials"]]
        assert "ABS" not in fdm_mats_after


def test_barcode_receiving_terminal_label_and_sku_catalog() -> None:
    with TestClient(app) as client:
        # 1. Unknown barcode lookup returns found=False
        lk0 = client.get("/api/inventory/barcodes/6975337030123")
        assert lk0.status_code == 200
        assert lk0.json()["found"] is False

        # 2. Receive 2 spools via Barcode Terminal -> generates exact MAT-YYYY_MM_DD-BRAND-TYPE label
        rec = client.post(
            "/api/inventory/receive",
            json={
                "barcode": "6975337030123",
                "process": "FDM",
                "brand": "Bambu Lab",
                "material": "PA-CF",
                "color": "Black",
                "hex": "#18181b",
                "amount": 1000,
                "quantity": 2,
                "cost_per_unit": 65,
                "low_stock_threshold": 300,
                "location": "Dry Box A",
                "received_date": "2026-12-23",
                "received_time": "20:47",
                "shipment_type": "Express",
                "remember_barcode": True,
            },
        )
        assert rec.status_code == 200
        body = rec.json()
        assert body["material_label"] == "MAT-2026_12_23-BAMBU_LAB-PA_CF"
        assert body["received_count"] == 2
        assert body["catalog_saved"] is True
        assert body["spools"][0]["received_date"] == "2026-12-23"
        assert body["spools"][0]["received_time"] == "20:47"
        assert body["spools"][0]["shipment_type"] == "Express"
        assert body["spools"][0]["barcode"] == "6975337030123"

        # 3. Subsequent scan of the same barcode auto-matches the learned SKU catalog
        lk1 = client.get("/api/inventory/barcodes/6975337030123").json()
        assert lk1["found"] is True
        assert lk1["mapping"]["brand"] == "Bambu Lab"
        assert lk1["mapping"]["material"] == "PA-CF"
        assert len(lk1["matching_spools"]) == 2

        # 4. Deleting the learned SKU mapping works cleanly
        dl = client.delete("/api/inventory/barcodes/6975337030123")
        assert dl.status_code == 200
        assert client.get("/api/inventory/barcodes/6975337030123").json()["found"] is False


def test_fdm_roll_sla_cartridge_expiry_and_maintenance_dashboard(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.routers import maintenance as maint_router

    sent: list[dict[str, str]] = []

    async def fake_smtp(subject: str, text_body: str, html_body: str, cfg: dict, to_override: str | None = None):
        sent.append({"subject": subject, "text": text_body})
        return True, "Sent test maintenance alert"

    monkeypatch.setattr(maint_router, "send_smtp_email", fake_smtp)

    with TestClient(app) as client:
        # 1. SLA Cartridge auto-computes 24-month expiry from production_date & counts sealed rolls
        sla_sp = client.post(
            "/api/inventory",
            json={
                "name": "Formlabs Black V5 Cartridge",
                "process": "SLA",
                "material": "Black V5",
                "color": "Black",
                "brand": "Formlabs",
                "initial_amount": 1000,
                "remaining_amount": 1000,
                "container_state": "sealed",
                "container_type": "1L Cartridge",
                "production_date": "2024-01-01",
                "min_sealed_rolls": 2,
            },
        )
        assert sla_sp.status_code == 200
        sp_json = sla_sp.json()
        assert sp_json["expiry_date"] == "2025-12-31"
        assert sp_json["expired"] is True

        tree = client.get("/api/inventory/tree").json()
        assert "Formlabs" in tree["available_filters"]["brands"]
        # Only 1 sealed Black V5 cartridge vs min_sealed_rolls=2 -> flagged low_stock!
        low_keys = [g["group_key"] for g in tree["low_stock_groups"]]
        assert "SLA|black v5|black" in low_keys

        # 2. Maintenance Dashboard pre-seeded with OEM fleet tasks & spare parts
        dash = client.get("/api/maintenance/dashboard").json()
        assert dash["summary"]["total_tasks"] >= 36
        assert dash["summary"]["total_spare_parts"] >= 12

        # 3. Advance Form 4 tank layers past 75,000 -> Resin Tank task becomes OVERDUE!
        c_upd = client.patch(
            "/api/maintenance/printers/form4-1/counters",
            json={"total_print_hours": 160.0, "total_layers": 78000},
        )
        assert c_upd.status_code == 200
        dash2 = client.get("/api/maintenance/dashboard").json()
        assert dash2["summary"]["overdue_tasks"] >= 1

        # 4. Complete an overdue task consuming 1 Form 4 Resin Tank -> stock auto-deducts & service logged
        tank_task = next(t for t in dash2["tasks"] if t["printer_id"] == "form4-1" and t["interval_layers"] == 75000)
        assert tank_task["due_status"] == "overdue"
        tank_part = next(p for p in dash2["spare_parts"] if p["id"] == "part-form4-tank")
        before_qty = tank_part["quantity"]

        done_r = client.post(
            f"/api/maintenance/tasks/{tank_task['id']}/complete",
            json={
                "performed_by": "Shop Tech",
                "notes": "Replaced tank & mixer after 78k layers",
                "parts_used": [{"part_id": "part-form4-tank", "quantity": 1}],
            },
        )
        assert done_r.status_code == 200
        dash3 = client.get("/api/maintenance/dashboard").json()
        tank_part_after = next(p for p in dash3["spare_parts"] if p["id"] == "part-form4-tank")
        assert tank_part_after["quantity"] == before_qty - 1
        assert len(dash3["logs"]) >= 1

        # 5. Send maintenance & low spare parts email alert to admin@additiv3.com
        mail_r = client.post("/api/maintenance/alerts/send")
        assert mail_r.status_code == 200
        assert mail_r.json()["sent"] is True
        assert len(sent) == 1

        # 6. Verify separated FDM & SLA maintenance summaries + dedicated metrics
        upd_fdm = client.patch(
            "/api/maintenance/printers/bambu-h2d-1/counters",
            json={"nozzle_hours": 420.5, "filament_extruded_kg": 14.2, "carbon_filter_hours": 310.0},
        )
        assert upd_fdm.status_code == 200
        upd_sla = client.patch(
            "/api/maintenance/printers/form4-1/counters",
            json={"resin_consumed_l": 4.5, "ipa_wash_cycles": 38, "optical_last_cleaned": "2026-12-20"},
        )
        assert upd_sla.status_code == 200
        dash4 = client.get("/api/maintenance/dashboard").json()
        assert dash4["fdm_summary"]["printer_count"] == 10
        assert dash4["sla_summary"]["printer_count"] == 2
        h2d_m = next(p for p in dash4["printers"] if p["id"] == "bambu-h2d-1")
        f4_m = next(p for p in dash4["printers"] if p["id"] == "form4-1")
        assert h2d_m["nozzle_hours"] == 420.5
        assert h2d_m["filament_extruded_kg"] == 14.2
        assert f4_m["resin_consumed_l"] == 4.5
        assert f4_m["ipa_wash_cycles"] == 38


def test_centralized_material_color_library_and_scan_assign_to_printer() -> None:
    with TestClient(app) as client:
        # 1. Pre-seeded standard FDM & SLA materials and colors
        lib = client.get("/api/inventory/library").json()
        fdm_names = {m["name"] for m in lib["materials"] if m["process"] == "FDM"}
        sla_names = {m["name"] for m in lib["materials"] if m["process"] == "SLA"}
        col_names = {c["name"] for c in lib["colors"]}
        assert {"PLA", "PETG", "PA-CF"}.issubset(fdm_names)
        assert {"Grey V5", "Clear V5", "Tough 2000"}.issubset(sla_names)
        assert {"Black", "White", "Clear"}.issubset(col_names)

        # 2. Add & remove a custom material and custom color
        add_m = client.post(
            "/api/inventory/library/materials",
            json={"process": "FDM", "name": "PPS-CF", "default_brand": "Bambu Lab", "default_cost": 120},
        )
        assert add_m.status_code == 200
        add_c = client.post(
            "/api/inventory/library/colors",
            json={"name": "Olive Drab", "hex": "#556b2f", "processes": "FDM"},
        )
        assert add_c.status_code == 200

        # 3. Receive a spool via Barcode Terminal then Scan-to-Assign to Bambu H2D #1 AMS Slot #2
        rec = client.post(
            "/api/inventory/receive",
            json={
                "barcode": "TEST-PPS-OLIVE",
                "process": "FDM",
                "brand": "Bambu Lab",
                "material": "PPS-CF",
                "color": "Olive Drab",
                "hex": "#556b2f",
                "amount": 1000,
                "quantity": 1,
                "received_date": "2026-12-24",
                "received_time": "01:45",
                "shipment_type": "Express",
            },
        )
        assert rec.status_code == 200
        mat_label = rec.json()["material_label"]
        assert mat_label == "MAT-2026_12_24-BAMBU_LAB-PPS_CF"

        asgn = client.post(
            "/api/inventory/assign",
            json={"barcode_or_label": mat_label, "printer_id": "bambu-h2d-1", "ams_slot": 2},
        )
        assert asgn.status_code == 200
        assert asgn.json()["spool"]["container_state"] == "loaded"
        assert asgn.json()["spool"]["assigned_printer_id"] == "bambu-h2d-1"

        p_after = client.get("/api/printers/bambu-h2d-1").json()
        assert p_after["loaded_material"] == "PPS-CF"
        assert p_after["loaded_color"] == "Olive Drab"
        slot2 = next(s for s in p_after["ams_slots"] if s["slot"] == 2)
        assert slot2["material"] == "PPS-CF" and slot2["color"] == "Olive Drab"

        # Clean up custom library entries
        assert client.delete(f"/api/inventory/library/materials/{add_m.json()['id']}").status_code == 200
        assert client.delete(f"/api/inventory/library/colors/{add_c.json()['id']}").status_code == 200
