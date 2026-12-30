export type ProcessType = "FDM" | "SLA";
export type DetailLevel = "draft" | "standard" | "fine" | "ultra";
export type PriorityTier = "urgent" | "high" | "normal" | "low";

export interface AmsSlot {
  slot: number;
  material: string;
  color: string;
  hex: string;
}

export interface HmsError {
  code: string;
  severity: "fatal" | "serious" | "common" | "info" | string;
  description: string;
  wiki_url: string;
}

export interface AmsUnitSlot {
  slot: number;
  tray_id: number;
  material: string;
  color: string;
  hex: string;
  remain_pct: number | null;
  active: boolean;
}

export interface AmsUnit {
  id: string;
  humidity: string;
  humidity_raw?: number | null;
  temp: number;
  dry_time: number;
  slots: AmsUnitSlot[];
}

export interface PrinterExtraTelemetry {
  layer_num?: number;
  total_layer_num?: number;
  speed_level?: number;
  speed_mag?: number;
  chamber_light?: string;
  work_light?: string;
  cooling_fan_pct?: number;
  aux_fan_pct?: number;
  chamber_fan_pct?: number;
  heatbreak_fan_pct?: number;
  hms_errors?: HmsError[];
  ams_units?: AmsUnit[];
  external_spool?: { material: string; color: string; hex: string; active: boolean } | null;
  wifi_signal?: string;
  subtask_name?: string;
  is_dual_nozzle?: boolean;
  nozzle2_temp?: number | null;
  nozzle2_target?: number | null;
  active_extruder?: number;
  // Formlabs Local API v0.9.30 SLA fields
  formlabs_device_id?: string;
  product_name?: string;
  firmware_version?: string;
  connection_type?: string;
  ready_to_print_now?: boolean;
  is_remote_print_enabled?: boolean;
  tank_id?: string;
  tank_material_code?: string;
  tank_material_label?: string;
  cartridges?: Array<{
    id: string;
    material_code: string;
    material_label: string;
    remaining_ml: number;
    original_ml: number;
    dispensed_ml: number;
    remaining_pct: number;
  }>;
}

export interface Printer {
  id: string;
  name: string;
  brand: string;
  model: string;
  process: ProcessType;
  adapter_type: string;
  simulation_mode: boolean;
  enabled: boolean;
  ip_address: string;
  port: number;
  serial_number: string;
  access_code: string;
  api_key: string;
  camera_url: string;
  build_x_mm: number;
  build_y_mm: number;
  build_z_mm: number;
  has_heated_chamber: boolean;
  supported_materials: string[];
  loaded_material: string;
  loaded_color: string;
  ams_slots: AmsSlot[];
  status: string;
  nozzle_temp: number;
  nozzle_target: number;
  bed_temp: number;
  bed_target: number;
  chamber_temp: number;
  chamber_target: number;
  progress_pct: number;
  eta_minutes: number;
  current_job_id: string | null;
  current_job_name: string | null;
  telemetry?: PrinterExtraTelemetry;
  camera_stream_mode?: "sim" | "mse" | "mjpeg" | "cover";
  last_error: string;
  last_seen: string;
}

export interface Job {
  id: string;
  external_quote_id: string;
  source: string;
  customer_name: string;
  part_name: string;
  file_path: string;
  file_url: string;
  process: ProcessType;
  material: string;
  color: string;
  detail_level: DetailLevel;
  infill_density: number;
  quantity: number;
  part_x_mm: number;
  part_y_mm: number;
  part_z_mm: number;
  priority_tier: PriorityTier;
  queue_position: number;
  preferred_printer_id: string | null;
  assigned_printer_id: string | null;
  assigned_printer_name: string | null;
  status: string;
  slicer_used: string;
  sliced_file_path: string;
  slicer_command: string;
  slicer_log: string;
  estimated_time_min: number;
  estimated_material_amount: number;
  material_unit: string;
  notes: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface ActivityEntry {
  id: number;
  level: string;
  category: string;
  message: string;
  created_at: string;
}

export interface PrinterMatch {
  printer_id: string;
  printer_name: string;
  model: string;
  status: string;
  loaded_material: string;
  loaded_color: string;
  score: number;
  exact_material: boolean;
  exact_color: boolean;
  reasons: string[];
}

export type AppMode = "dev" | "prod";
export type BambuConnectionMode = "network_plugin" | "developer_mode" | "local_server";

export interface BambuPluginInfo {
  connection_mode: BambuConnectionMode;
  plugin_found: boolean;
  plugin_path: string;
  dll_loadable: boolean;
  dll_status: string;
  bambu_source_found: boolean;
  bambu_source_path: string;
  bambu_connect_found: boolean;
  bambu_connect_path: string;
  local_server_url: string;
  wiki_url: string;
}

export interface DiscoveredBambuDevice {
  ip_address: string;
  serial_number: string;
  name: string;
  model: string;
  connect_mode: string;
}

export interface SettingsPayload {
  values: Record<string, string>;
  diagnostics: {
    orca_slicer_found: boolean;
    preform_server_online: boolean;
    ffmpeg_found: boolean;
    bambu_plugin_found?: boolean;
    bambu_source_found?: boolean;
    bambu_connect_found?: boolean;
  };
  bambu_plugin?: BambuPluginInfo;
}

export interface Spool {
  id: string;
  name: string;
  process: ProcessType;
  material: string;
  color: string;
  hex: string;
  brand: string;
  initial_amount: number;
  remaining_amount: number;
  unit: string;
  cost_per_unit: number;
  low_stock_threshold: number;
  low_stock: boolean;
  location: string;
  assigned_printer_id: string | null;
  assigned_printer_name?: string | null;
  barcode?: string;
  material_label?: string;
  received_date?: string;
  received_time?: string;
  shipment_type?: string;
  container_state?: "sealed" | "opened" | "loaded" | "empty" | string;
  container_type?: string;
  production_date?: string;
  expiry_date?: string;
  expiring_soon?: boolean;
  expired?: boolean;
  min_sealed_rolls?: number;
  updated_at: string;
}

export interface BarcodeCatalogEntry {
  barcode: string;
  process: ProcessType;
  brand: string;
  material: string;
  color: string;
  hex: string;
  unit_amount: number;
  unit: string;
  cost_per_unit: number;
  low_stock_threshold: number;
  default_location: string;
  updated_at: string;
}

export interface BarcodeLookupResponse {
  barcode: string;
  found: boolean;
  mapping: BarcodeCatalogEntry | null;
  matching_spools: Spool[];
}

export interface BarcodeReceiveResponse {
  ok: boolean;
  material_label: string;
  received_count: number;
  received_date: string;
  received_time: string;
  shipment_type: string;
  barcode: string;
  catalog_saved: boolean;
  spools: Spool[];
}

export interface InventoryColorNode {
  group_key: string;
  process: ProcessType;
  material: string;
  color: string;
  hex: string;
  unit: string;
  spool_count: number;
  sealed_count: number;
  opened_count: number;
  loaded_count: number;
  empty_count: number;
  expiring_count: number;
  expired_count: number;
  effective_units: number;
  total_initial: number;
  total_remaining: number;
  pct_remaining: number;
  estimated_value: number;
  low_stock_threshold: number;
  min_sealed_rolls: number;
  low_stock: boolean;
  low_stock_reason?: string;
  recommended_order_units: number;
  recommended_order_unit_label: string;
  estimated_reorder_cost: number;
  last_alert_sent_at: string | null;
  last_alert_status: string | null;
  spools: Spool[];
}

export interface InventoryMaterialNode {
  process: ProcessType;
  material: string;
  unit: string;
  color_count: number;
  spool_count: number;
  sealed_count: number;
  opened_count: number;
  loaded_count: number;
  expiring_count: number;
  expired_count: number;
  total_initial: number;
  total_remaining: number;
  pct_remaining: number;
  estimated_value: number;
  low_stock_count: number;
  colors: InventoryColorNode[];
}

export interface InventoryProcessNode {
  process: ProcessType;
  label: string;
  unit: string;
  material_count: number;
  color_count: number;
  spool_count: number;
  sealed_count: number;
  opened_count: number;
  loaded_count: number;
  expiring_count: number;
  expired_count: number;
  total_initial: number;
  total_remaining: number;
  pct_remaining: number;
  estimated_value: number;
  low_stock_count: number;
  materials: InventoryMaterialNode[];
}

export interface EmailPipelineStatus {
  enabled: boolean;
  configured: boolean;
  recipient: string;
  smtp_host: string;
  smtp_port: number;
  cooldown_hours: number;
}

export interface LowStockAlertLogEntry {
  group_key: string;
  process: ProcessType;
  material: string;
  color: string;
  remaining_amount: number;
  threshold_amount: number;
  unit: string;
  recipient: string;
  status: string;
  detail: string;
  sent_at: string;
}

export interface InventoryTreePayload {
  processes: InventoryProcessNode[];
  low_stock_groups: InventoryColorNode[];
  available_filters: {
    brands: string[];
    materials: string[];
    colors: string[];
    locations: string[];
    shipment_types: string[];
    container_types: string[];
  };
  summary: {
    total_spools: number;
    total_materials: number;
    total_color_groups: number;
    low_stock_group_count: number;
    total_sealed: number;
    total_opened: number;
    total_loaded: number;
    expiring_soon_count: number;
    expired_count: number;
    total_inventory_value: number;
    fdm_total_remaining: number;
    fdm_total_initial: number;
    fdm_pct_remaining: number;
    fdm_value: number;
    fdm_sealed_rolls: number;
    fdm_open_rolls: number;
    sla_total_remaining: number;
    sla_total_initial: number;
    sla_pct_remaining: number;
    sla_value: number;
    sla_sealed_cartridges: number;
    sla_open_cartridges: number;
    estimated_total_reorder_cost: number;
  };
  email_pipeline: EmailPipelineStatus;
  alert_history: LowStockAlertLogEntry[];
}

export interface FarmAnalytics {
  summary: {
    total_jobs: number;
    completed_jobs: number;
    failed_or_cancelled: number;
    success_rate_pct: number;
    total_print_hours: number;
    total_fdm_grams: number;
    total_sla_ml: number;
    low_stock_spools: number;
  };
  by_material: Array<{
    material: string;
    process: ProcessType;
    jobs: number;
    amount: number;
    unit: string;
  }>;
  by_printer: Array<{
    printer_id: string;
    name: string;
    model: string;
    process: ProcessType;
    status: string;
    completed_jobs: number;
    print_hours: number;
    material_used: number;
    unit: string;
  }>;
  recent_history: Array<{
    id: string;
    part_name: string;
    customer_name: string;
    process: ProcessType;
    material: string;
    color: string;
    status: string;
    estimated_time_min: number;
    estimated_material_amount: number;
    material_unit: string;
    completed_at: string;
  }>;
}

export interface CatalogModel {
  model: string;
  build_x_mm: number;
  build_y_mm: number;
  build_z_mm: number;
  has_heated_chamber: boolean;
  materials: string[];
}

export interface CatalogVendor {
  process: ProcessType;
  brand: string;
  orca_vendor: string;
  adapter_type: string;
  connection_label: string;
  default_port: number;
  models: CatalogModel[];
  from_orca_github?: boolean;
}

export interface PrinterCatalogPayload {
  source_repo: string;
  orca_synced_vendors: number;
  synced_now?: number;
  catalog: CatalogVendor[];
}

export interface MaterialLibraryItem {
  id: string;
  process: ProcessType;
  name: string;
  default_brand: string;
  default_cost: number;
  default_unit_amount: number;
  notes: string;
  sort_order: number;
  created_at: string;
}

export interface ColorLibraryItem {
  id: string;
  name: string;
  hex: string;
  processes: "ALL" | "FDM" | "SLA" | string;
  sort_order: number;
  created_at: string;
}

export interface MaterialColorLibraryPayload {
  materials: MaterialLibraryItem[];
  colors: ColorLibraryItem[];
}

export interface MaintenanceProcessSummary {
  printer_count: number;
  total_tasks: number;
  overdue_tasks: number;
  due_soon_tasks: number;
  healthy_tasks: number;
  total_spare_parts: number;
  low_spare_parts: number;
  total_spares_value: number;
}

export interface MaintenancePrinterCounter {
  id: string;
  name: string;
  brand: string;
  model: string;
  process: ProcessType;
  status: string;
  total_print_hours: number;
  nozzle_hours: number;
  filament_extruded_kg: number;
  carbon_filter_hours: number;
  total_layers: number;
  tank_wear_pct: number;
  resin_consumed_l: number;
  ipa_wash_cycles: number;
  optical_last_cleaned: string;
  optical_days_since: number | null;
  pump_tubing_installed_at: string;
  pump_tubing_days: number | null;
}

export interface MaintenanceTask {
  id: string;
  printer_id: string | null;
  printer_name: string;
  printer_process: string;
  printer_hours: number;
  printer_layers: number;
  title: string;
  category: string;
  description: string;
  interval_days: number;
  interval_hours: number;
  interval_layers: number;
  last_completed_at: string;
  last_completed_hours: number;
  last_completed_layers: number;
  hours_since: number;
  layers_since: number;
  days_remaining: number | null;
  hours_remaining: number | null;
  layers_remaining: number | null;
  due_status: "overdue" | "due_soon" | "healthy";
  due_summary: string;
  notes: string;
  enabled: boolean;
}

export interface SparePart {
  id: string;
  name: string;
  sku: string;
  category: string;
  process: "FDM" | "SLA" | "ALL" | string;
  compatible_models: string;
  quantity: number;
  min_quantity: number;
  unit_cost: number;
  total_value: number;
  low_stock: boolean;
  location: string;
  supplier: string;
  reorder_url: string;
  notes: string;
  updated_at: string;
}

export interface MaintenanceLogEntry {
  id: string;
  task_id: string | null;
  printer_id: string | null;
  printer_name: string;
  printer_process?: string;
  activity_type: string;
  title: string;
  performed_by: string;
  parts_used: Array<{ part_id: string; part_name: string; quantity: number; cost: number }>;
  cost: number;
  hours_at_service: number;
  layers_at_service: number;
  notes: string;
  created_at: string;
}

export interface MaintenanceDashboardPayload {
  summary: {
    total_tasks: number;
    overdue_tasks: number;
    due_soon_tasks: number;
    healthy_tasks: number;
    total_spare_parts: number;
    low_spare_parts: number;
    total_spares_value: number;
    services_last_30d: number;
  };
  fdm_summary: MaintenanceProcessSummary;
  sla_summary: MaintenanceProcessSummary;
  printers: MaintenancePrinterCounter[];
  tasks: MaintenanceTask[];
  spare_parts: SparePart[];
  logs: MaintenanceLogEntry[];
  email_pipeline: EmailPipelineStatus;
}

export interface OrcaProfileEntry {
  id: string;
  name: string;
  vendor: string;
  source: "user" | "system" | "local" | "builtin" | string;
  path: string;
  bed_x?: number;
  bed_y?: number;
  bed_z?: number;
  layer_height?: number;
  infill_density?: number;
  wall_loops?: number;
  material?: string;
  nozzle_temp?: number;
  bed_temp?: number;
  density?: number;
}

export interface OrcaProfilesPayload {
  installed: boolean;
  exe_path: string;
  appdata_dir: string;
  watch_dir: string;
  user_profile_count: number;
  system_profile_count: number;
  machines: OrcaProfileEntry[];
  processes: OrcaProfileEntry[];
  filaments: OrcaProfileEntry[];
}

export interface UploadedSlicerModel {
  model_id: string;
  filename: string;
  stored_name: string;
  ext: string;
  size_kb: number;
  bounds_mm: { x: number; y: number; z: number };
  download_url: string;
}

export interface StudioSliceResult {
  slice_id: string;
  part_name: string;
  sliced_file_path: string;
  source_file_path: string;
  printer_id: string | null;
  printer_name: string;
  material: string;
  color: string;
  layer_height: number;
  infill_density: number;
  infill_pattern: string;
  wall_loops: number;
  enable_support: boolean;
  support_type: string;
  brim_type: string;
  nozzle_temp: number;
  bed_temp: number;
  estimated_time_min: number;
  estimated_material_g: number;
  estimated_filament_m: number;
  estimated_cost_usd: number;
  total_layers: number;
  total_segments: number;
  real_orca_slice: boolean;
  command_str: string;
  log: string;
  created_at: string;
}

export interface GcodeToolpathLayer {
  z: number;
  segs: number[]; // flat [x1, y1, x2, y2, typeId, ...]
}

export interface GcodeToolpathPayload {
  layers: GcodeToolpathLayer[];
  bounds: { min_x: number; max_x: number; min_y: number; max_y: number; max_z: number } | null;
  total_segments: number;
  simulated: boolean;
}

export interface WatchExportItem {
  filename: string;
  path: string;
  size_kb: number;
  modified_ts: number;
  estimated_time_min: number;
  estimated_material_g: number;
  estimated_filament_m: number;
  estimated_cost_usd: number;
  total_layers: number;
  has_thumbnail: boolean;
  is_sliced_gcode: boolean;
}

export interface WatchFolderPayload {
  watch_dir: string;
  files: WatchExportItem[];
  recent_sessions: Array<{
    session_id: string;
    job_id: string | null;
    part_name: string;
    printer_id: string | null;
    launched_at: string;
  }>;
}

export type TabKey = "fleet" | "slicer" | "queue" | "cameras" | "inventory" | "maintenance" | "analytics" | "settings";
