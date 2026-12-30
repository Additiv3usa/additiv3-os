from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, Field


ProcessType = Literal["FDM", "SLA"]
DetailLevel = Literal["draft", "standard", "fine", "ultra"]
PriorityTier = Literal["urgent", "high", "normal", "low"]
PrinterStatus = Literal[
    "idle", "printing", "paused", "slicing", "bed_clear_wait", "error", "offline"
]
JobStatus = Literal[
    "pending_slice",
    "slicing",
    "queued",
    "printing",
    "paused",
    "completed",
    "failed",
    "cancelled",
]


class AmsSlot(BaseModel):
    slot: int
    material: str
    color: str
    hex: str = "#71717a"


class PrinterOut(BaseModel):
    id: str
    name: str
    brand: str
    model: str
    process: ProcessType
    adapter_type: str
    simulation_mode: bool
    enabled: bool
    ip_address: str
    port: int
    serial_number: str
    access_code: str
    api_key: str
    camera_url: str
    build_x_mm: int
    build_y_mm: int
    build_z_mm: int
    has_heated_chamber: bool
    supported_materials: list[str]
    loaded_material: str
    loaded_color: str
    ams_slots: list[AmsSlot]
    status: str
    nozzle_temp: float
    nozzle_target: float
    bed_temp: float
    bed_target: float
    chamber_temp: float
    chamber_target: float
    progress_pct: float
    eta_minutes: int
    current_job_id: str | None = None
    current_job_name: str | None = None
    telemetry: dict[str, Any] = Field(default_factory=dict)
    camera_stream_mode: str = "sim"  # sim | mse | mjpeg
    last_error: str = ""
    last_seen: str


class PrinterCreate(BaseModel):
    name: str
    brand: str
    model: str
    process: ProcessType = "FDM"
    adapter_type: str = "qidi_moonraker"
    simulation_mode: bool | None = None
    ip_address: str = ""
    port: int = 0
    serial_number: str = ""
    access_code: str = ""
    api_key: str = ""
    camera_url: str = ""
    build_x_mm: int = Field(default=256, ge=50, le=2000)
    build_y_mm: int = Field(default=256, ge=50, le=2000)
    build_z_mm: int = Field(default=256, ge=50, le=2000)
    has_heated_chamber: bool = False
    supported_materials: list[str] = Field(default_factory=lambda: ["PLA", "PETG"])
    loaded_material: str = "PLA"
    loaded_color: str = "Black"


class PrinterUpdate(BaseModel):
    name: str | None = None
    enabled: bool | None = None
    simulation_mode: bool | None = None
    ip_address: str | None = None
    port: int | None = None
    serial_number: str | None = None
    access_code: str | None = None
    api_key: str | None = None
    camera_url: str | None = None
    loaded_material: str | None = None
    loaded_color: str | None = None
    ams_slots: list[AmsSlot] | None = None
    supported_materials: list[str] | None = None


class JobCreate(BaseModel):
    external_quote_id: str = ""
    source: str = "manual"
    customer_name: str = "Direct Customer"
    part_name: str
    file_path: str = ""
    file_url: str = ""
    process: ProcessType = "FDM"
    material: str = "PLA"
    color: str = "Black"
    detail_level: DetailLevel = "standard"
    infill_density: int = Field(default=20, ge=0, le=100)
    quantity: int = Field(default=1, ge=1, le=500)
    part_x_mm: int = Field(default=0, ge=0)
    part_y_mm: int = Field(default=0, ge=0)
    part_z_mm: int = Field(default=0, ge=0)
    priority_tier: PriorityTier = "normal"
    preferred_printer_id: str | None = None
    notes: str = ""
    auto_slice: bool = True


class JobUpdate(BaseModel):
    priority_tier: PriorityTier | None = None
    preferred_printer_id: str | None = None
    material: str | None = None
    color: str | None = None
    detail_level: DetailLevel | None = None
    infill_density: int | None = Field(default=None, ge=0, le=100)
    notes: str | None = None


class JobReorderRequest(BaseModel):
    ordered_job_ids: list[str]


class JobOut(BaseModel):
    id: str
    external_quote_id: str
    source: str
    customer_name: str
    part_name: str
    file_path: str
    file_url: str
    process: ProcessType
    material: str
    color: str
    detail_level: str
    infill_density: int
    quantity: int
    part_x_mm: int
    part_y_mm: int
    part_z_mm: int
    priority_tier: str
    queue_position: int
    preferred_printer_id: str | None
    assigned_printer_id: str | None
    assigned_printer_name: str | None = None
    status: str
    slicer_used: str
    sliced_file_path: str
    slicer_command: str
    slicer_log: str
    estimated_time_min: int
    estimated_material_amount: float
    material_unit: str
    notes: str
    created_at: str
    updated_at: str
    started_at: str | None
    completed_at: str | None


class SettingsUpdate(BaseModel):
    values: dict[str, str]


class SpoolCreate(BaseModel):
    name: str
    process: ProcessType = "FDM"
    material: str
    color: str = "Black"
    hex: str = "#71717a"
    brand: str = "Generic"
    initial_amount: float = Field(default=1000.0, gt=0)
    remaining_amount: float = Field(default=1000.0, ge=0)
    unit: str = "g"
    cost_per_unit: float = Field(default=25.0, ge=0)
    low_stock_threshold: float = Field(default=200.0, ge=0)
    location: str = "Shop Rack"
    assigned_printer_id: str | None = None
    barcode: str = ""
    material_label: str = ""
    received_date: str = ""
    received_time: str = ""
    shipment_type: str = ""
    container_state: str = "sealed"
    container_type: str = ""
    production_date: str = ""
    expiry_date: str = ""
    min_sealed_rolls: int = Field(default=0, ge=0)


class SpoolUpdate(BaseModel):
    name: str | None = None
    remaining_amount: float | None = Field(default=None, ge=0)
    cost_per_unit: float | None = Field(default=None, ge=0)
    low_stock_threshold: float | None = Field(default=None, ge=0)
    location: str | None = None
    assigned_printer_id: str | None = None
    barcode: str | None = None
    material_label: str | None = None
    received_date: str | None = None
    received_time: str | None = None
    shipment_type: str | None = None
    container_state: str | None = None
    container_type: str | None = None
    production_date: str | None = None
    expiry_date: str | None = None
    min_sealed_rolls: int | None = Field(default=None, ge=0)


class SpoolOut(BaseModel):
    id: str
    name: str
    process: ProcessType
    material: str
    color: str
    hex: str
    brand: str
    initial_amount: float
    remaining_amount: float
    unit: str
    cost_per_unit: float
    low_stock_threshold: float
    low_stock: bool
    location: str
    assigned_printer_id: str | None
    assigned_printer_name: str | None = None
    barcode: str = ""
    material_label: str = ""
    received_date: str = ""
    received_time: str = ""
    shipment_type: str = ""
    container_state: str = "sealed"
    container_type: str = "1kg Roll"
    production_date: str = ""
    expiry_date: str = ""
    expiring_soon: bool = False
    expired: bool = False
    min_sealed_rolls: int = 0
    updated_at: str


def _detect_camera_mode(row: Any) -> str:
    cam = (row["camera_url"] or "").strip().lower()
    if row["adapter_type"] == "formlabs_local" and not cam:
        return "cover"
    if bool(row["simulation_mode"]):
        return "sim"
    if row["adapter_type"] == "bambu_mqtt":
        model = (row["model"] or "").upper()
        if "P1" in model or model.startswith("A1"):
            return "mjpeg"
        return "mse"
    if cam.startswith(("rtsp://", "rtsps://")):
        return "mse"
    return "mjpeg"


def row_to_printer(row: Any, job_name_map: dict[str, str] | None = None) -> PrinterOut:
    cur_job_id = row["current_job_id"]
    raw_telem = row["telemetry_json"] if "telemetry_json" in row.keys() else "{}"
    try:
        telem_dict = json.loads(raw_telem or "{}")
    except Exception:
        telem_dict = {}
    return PrinterOut(
        id=row["id"],
        name=row["name"],
        brand=row["brand"],
        model=row["model"],
        process=row["process"],
        adapter_type=row["adapter_type"],
        simulation_mode=bool(row["simulation_mode"]),
        enabled=bool(row["enabled"]),
        ip_address=row["ip_address"] or "",
        port=int(row["port"] or 0),
        serial_number=row["serial_number"] or "",
        access_code=row["access_code"] or "",
        api_key=row["api_key"] or "",
        camera_url=row["camera_url"] or "",
        build_x_mm=int(row["build_x_mm"]),
        build_y_mm=int(row["build_y_mm"]),
        build_z_mm=int(row["build_z_mm"]),
        has_heated_chamber=bool(row["has_heated_chamber"]),
        supported_materials=json.loads(row["supported_materials_json"] or "[]"),
        loaded_material=row["loaded_material"],
        loaded_color=row["loaded_color"],
        ams_slots=[AmsSlot(**s) for s in json.loads(row["ams_slots_json"] or "[]")],
        status=row["status"],
        nozzle_temp=round(float(row["nozzle_temp"]), 1),
        nozzle_target=round(float(row["nozzle_target"]), 1),
        bed_temp=round(float(row["bed_temp"]), 1),
        bed_target=round(float(row["bed_target"]), 1),
        chamber_temp=round(float(row["chamber_temp"]), 1),
        chamber_target=round(float(row["chamber_target"]), 1),
        progress_pct=round(float(row["progress_pct"]), 1),
        eta_minutes=int(row["eta_minutes"]),
        current_job_id=cur_job_id,
        current_job_name=(job_name_map or {}).get(cur_job_id) if cur_job_id else None,
        telemetry=telem_dict,
        camera_stream_mode=_detect_camera_mode(row),
        last_error=row["last_error"] or "",
        last_seen=row["last_seen"],
    )


def row_to_job(row: Any, printer_name_map: dict[str, str] | None = None) -> JobOut:
    assigned_id = row["assigned_printer_id"]
    return JobOut(
        id=row["id"],
        external_quote_id=row["external_quote_id"] or "",
        source=row["source"],
        customer_name=row["customer_name"],
        part_name=row["part_name"],
        file_path=row["file_path"] or "",
        file_url=row["file_url"] or "",
        process=row["process"],
        material=row["material"],
        color=row["color"],
        detail_level=row["detail_level"],
        infill_density=int(row["infill_density"]),
        quantity=int(row["quantity"]),
        part_x_mm=int(row["part_x_mm"] or 0),
        part_y_mm=int(row["part_y_mm"] or 0),
        part_z_mm=int(row["part_z_mm"] or 0),
        priority_tier=row["priority_tier"],
        queue_position=int(row["queue_position"]),
        preferred_printer_id=row["preferred_printer_id"],
        assigned_printer_id=assigned_id,
        assigned_printer_name=(printer_name_map or {}).get(assigned_id) if assigned_id else None,
        status=row["status"],
        slicer_used=row["slicer_used"] or "",
        sliced_file_path=row["sliced_file_path"] or "",
        slicer_command=row["slicer_command"] or "",
        slicer_log=row["slicer_log"] or "",
        estimated_time_min=int(row["estimated_time_min"] or 0),
        estimated_material_amount=round(float(row["estimated_material_amount"] or 0.0), 1),
        material_unit=row["material_unit"] or ("mL" if row["process"] == "SLA" else "g"),
        notes=row["notes"] or "",
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        started_at=row["started_at"],
        completed_at=row["completed_at"],
    )
