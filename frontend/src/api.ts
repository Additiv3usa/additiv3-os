import type {
  ActivityEntry,
  AppMode,
  BambuPluginInfo,
  BarcodeCatalogEntry,
  BarcodeLookupResponse,
  BarcodeReceiveResponse,
  CatalogModel,
  ColorLibraryItem,
  DiscoveredBambuDevice,
  FarmAnalytics,
  GcodeToolpathPayload,
  InventoryTreePayload,
  Job,
  MaintenanceDashboardPayload,
  MaterialColorLibraryPayload,
  MaterialLibraryItem,
  OrcaProfilesPayload,
  Printer,
  PrinterCatalogPayload,
  PrinterMatch,
  SettingsPayload,
  SparePart,
  Spool,
  StudioSliceResult,
  UploadedSlicerModel,
  WatchFolderPayload,
} from "./types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      detail = data.detail || JSON.stringify(data);
    } catch {
      detail = await resp.text();
    }
    throw new Error(detail);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  getPrinters: () => req<Printer[]>("/api/printers"),
  getPrinterCatalog: () => req<PrinterCatalogPayload>("/api/printers/catalog"),
  syncOrcaCatalog: () =>
    req<PrinterCatalogPayload>("/api/printers/catalog/sync", { method: "POST" }),
  getOrcaVendorModels: (vendor: string) =>
    req<{ vendor: string; models: CatalogModel[] }>(
      `/api/printers/catalog/orca/${encodeURIComponent(vendor)}`
    ),
  createPrinter: (body: Record<string, unknown>) =>
    req<Printer>("/api/printers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deletePrinter: (id: string) =>
    req<{ ok: boolean; message: string }>(`/api/printers/${id}`, { method: "DELETE" }),
  uploadPrinterCover: (id: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return req<{ ok: boolean; url: string }>(`/api/printers/${id}/cover`, {
      method: "POST",
      body: fd,
    });
  },
  updatePrinter: (id: string, body: Partial<Printer>) =>
    req<Printer>(`/api/printers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  syncPrinterName: (id: string) =>
    req<{
      ok: boolean;
      synced: boolean;
      device_name: string | null;
      message: string;
      printer: Printer;
    }>(`/api/printers/${id}/sync-name`, { method: "POST" }),
  controlPrinter: (id: string, action: "pause" | "resume" | "cancel" | "bed_cleared") =>
    req<{ ok: boolean; message: string; dispatched?: unknown[] }>(`/api/printers/${id}/control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    }),
  setPrinterTemperatures: (
    id: string,
    body: { nozzle_target?: number; bed_target?: number; chamber_target?: number }
  ) =>
    req<{ ok: boolean; message: string; printer: Printer }>(`/api/printers/${id}/temperatures`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  testPrinterConnection: (id: string) =>
    req<{
      ok: boolean;
      suggested_camera_url?: string;
      checks: Array<{ step: string; ok: boolean; detail: string }>;
    }>(`/api/printers/${id}/test-connection`, {
      method: "POST",
    }),
  sendPrinterCommand: (id: string, command: string, params: Record<string, unknown> = {}) =>
    req<{ ok: boolean; message: string; console?: Array<{ ts: string; dir: string; text: string }> }>(
      `/api/printers/${id}/command`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, params }),
      }
    ),
  getTempHistory: (id: string) =>
    req<
      Array<{
        t: number;
        nozzle: number;
        nozzle_target: number;
        nozzle2?: number | null;
        bed: number;
        bed_target: number;
        chamber: number;
        chamber_target: number;
      }>
    >(`/api/printers/${id}/temp-history`),
  getConsoleLogs: (id: string) =>
    req<Array<{ ts: string; dir: string; text: string }>>(`/api/printers/${id}/console`),

  getInventory: () => req<Spool[]>("/api/inventory"),
  getInventoryTree: () => req<InventoryTreePayload>("/api/inventory/tree"),
  updateInventoryGroupThreshold: (body: {
    process: string;
    material: string;
    color: string;
    low_stock_threshold: number;
    min_sealed_rolls?: number;
  }) =>
    req<{ ok: boolean; updated_spools: number; threshold: number }>("/api/inventory/group-threshold", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  saveMaterialOrder: (process: "FDM" | "SLA", ordered_materials: string[]) =>
    req<{ ok: boolean; process: string; ordered_materials: string[] }>("/api/inventory/materials/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ process, ordered_materials }),
    }),
  deleteMaterialGroup: (process: string, material: string) =>
    req<{ ok: boolean; deleted_spools: number; message: string }>(
      `/api/inventory/materials?process=${encodeURIComponent(process)}&material=${encodeURIComponent(material)}`,
      { method: "DELETE" }
    ),
  deleteColorGroup: (process: string, material: string, color: string) =>
    req<{ ok: boolean; deleted_spools: number; message: string }>(
      `/api/inventory/colors?process=${encodeURIComponent(process)}&material=${encodeURIComponent(
        material
      )}&color=${encodeURIComponent(color)}`,
      { method: "DELETE" }
    ),
  listBarcodeCatalog: () => req<BarcodeCatalogEntry[]>("/api/inventory/barcodes"),
  lookupBarcode: (barcode: string) =>
    req<BarcodeLookupResponse>(`/api/inventory/barcodes/${encodeURIComponent(barcode)}`),
  deleteBarcodeMapping: (barcode: string) =>
    req<{ ok: boolean; barcode: string }>(`/api/inventory/barcodes/${encodeURIComponent(barcode)}`, {
      method: "DELETE",
    }),
  receiveMaterialBarcode: (body: {
    barcode: string;
    process: "FDM" | "SLA";
    brand: string;
    material: string;
    color: string;
    hex: string;
    amount: number;
    quantity: number;
    cost_per_unit: number;
    low_stock_threshold: number;
    location: string;
    assigned_printer_id?: string | null;
    received_date: string;
    received_time: string;
    shipment_type: string;
    container_state?: string;
    container_type?: string;
    production_date?: string;
    expiry_date?: string;
    min_sealed_rolls?: number;
    remember_barcode: boolean;
  }) =>
    req<BarcodeReceiveResponse>("/api/inventory/receive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  getMaterialColorLibrary: () => req<MaterialColorLibraryPayload>("/api/inventory/library"),
  addLibraryMaterial: (body: {
    process: "FDM" | "SLA";
    name: string;
    default_brand: string;
    default_cost: number;
    default_unit_amount?: number;
    notes?: string;
  }) =>
    req<MaterialLibraryItem>("/api/inventory/library/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteLibraryMaterial: (id: string) =>
    req<{ ok: boolean }>(`/api/inventory/library/materials/${id}`, { method: "DELETE" }),
  addLibraryColor: (body: { name: string; hex: string; processes: string }) =>
    req<ColorLibraryItem>("/api/inventory/library/colors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteLibraryColor: (id: string) =>
    req<{ ok: boolean }>(`/api/inventory/library/colors/${id}`, { method: "DELETE" }),
  assignScannedMaterial: (body: {
    barcode_or_label?: string;
    spool_id?: string;
    printer_id: string;
    ams_slot?: number | null;
  }) =>
    req<{
      ok: boolean;
      message: string;
      spool: Spool;
      printer_id: string;
      printer_name: string;
      ams_slot?: number | null;
    }>("/api/inventory/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  // Maintenance Dashboard & Spare Parts API
  getMaintenanceDashboard: () => req<MaintenanceDashboardPayload>("/api/maintenance/dashboard"),
  updatePrinterCounters: (
    printerId: string,
    body: {
      total_print_hours?: number;
      total_layers?: number;
      nozzle_hours?: number;
      filament_extruded_kg?: number;
      carbon_filter_hours?: number;
      resin_consumed_l?: number;
      ipa_wash_cycles?: number;
      optical_last_cleaned?: string;
      pump_tubing_installed_at?: string;
    }
  ) =>
    req<{ ok: boolean; printer_id: string }>(`/api/maintenance/printers/${printerId}/counters`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  createMaintenanceTask: (body: Record<string, unknown>) =>
    req<{ ok: boolean; id: string }>("/api/maintenance/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteMaintenanceTask: (id: string) =>
    req<{ ok: boolean }>(`/api/maintenance/tasks/${id}`, { method: "DELETE" }),
  completeMaintenanceTask: (
    id: string,
    body: {
      performed_by: string;
      notes: string;
      parts_used: Array<{ part_id: string; quantity: number }>;
      extra_cost?: number;
    }
  ) =>
    req<{ ok: boolean; log_id: string; total_cost: number }>(`/api/maintenance/tasks/${id}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  createSparePart: (body: Record<string, unknown>) =>
    req<SparePart>("/api/maintenance/parts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateSparePart: (id: string, body: Record<string, unknown>) =>
    req<SparePart>(`/api/maintenance/parts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteSparePart: (id: string) =>
    req<{ ok: boolean }>(`/api/maintenance/parts/${id}`, { method: "DELETE" }),
  createMaintenanceLog: (body: Record<string, unknown>) =>
    req<{ ok: boolean; id: string; total_cost: number }>("/api/maintenance/logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteMaintenanceLog: (id: string) =>
    req<{ ok: boolean }>(`/api/maintenance/logs/${id}`, { method: "DELETE" }),
  sendMaintenanceAlertEmail: () =>
    req<{
      ok: boolean;
      sent: boolean;
      recipient: string;
      tasks_count?: number;
      low_parts_count?: number;
      message: string;
    }>("/api/maintenance/alerts/send", { method: "POST" }),
  sendLowStockAlerts: (body?: { group_keys?: string[]; force?: boolean }) =>
    req<{
      ok: boolean;
      sent: boolean;
      count: number;
      recipient: string;
      groups?: string[];
      message: string;
    }>("/api/inventory/alerts/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || { force: true }),
    }),
  sendTestLowStockEmail: (recipient?: string) =>
    req<{ ok: boolean; recipient: string; message: string }>("/api/inventory/alerts/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(recipient ? { recipient } : {}),
    }),
  createSpool: (body: Record<string, unknown>) =>
    req<Spool>("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateSpool: (id: string, body: Record<string, unknown>) =>
    req<Spool>(`/api/inventory/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteSpool: (id: string) =>
    req<{ ok: boolean }>(`/api/inventory/${id}`, { method: "DELETE" }),
  getAnalytics: () => req<FarmAnalytics>("/api/analytics"),

  getJobs: () => req<Job[]>("/api/jobs"),
  uploadJob: (formData: FormData) =>
    req<Job>("/api/jobs/upload", {
      method: "POST",
      body: formData,
    }),
  updateJob: (id: string, body: Record<string, unknown>) =>
    req<Job>(`/api/jobs/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteJob: (id: string) =>
    req<{ ok: boolean }>(`/api/jobs/${id}`, { method: "DELETE" }),
  reorderJobs: (ordered_job_ids: string[]) =>
    req<{ ok: boolean; count: number }>("/api/jobs/reorder", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ordered_job_ids }),
    }),
  sliceJob: (id: string) =>
    req<{ ok: boolean; message: string }>(`/api/jobs/${id}/slice`, { method: "POST" }),
  getJobMatches: (id: string) => req<PrinterMatch[]>(`/api/jobs/${id}/matches`),
  dispatchJob: (id: string, printer_id?: string) =>
    req<{ ok: boolean; printer_id: string; message: string }>(`/api/jobs/${id}/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ printer_id: printer_id || null }),
    }),
  autoDispatch: () =>
    req<{ ok: boolean; count: number; dispatched: Array<{ part_name: string; printer_name: string }> }>(
      "/api/jobs/auto-dispatch",
      { method: "POST" }
    ),

  syncWebsiteQuotes: () =>
    req<{ imported: number; skipped: number; message: string }>("/api/website/sync", {
      method: "POST",
    }),
  simulateWebsiteQuote: () =>
    req<Job>("/api/website/simulate-quote", { method: "POST" }),

  getSettings: () => req<SettingsPayload>("/api/settings"),
  saveSettings: (values: Record<string, string>) =>
    req<{ ok: boolean; values: Record<string, string> }>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values }),
    }),
  setAppMode: (mode: AppMode) =>
    req<{ ok: boolean; mode: AppMode; message: string }>("/api/settings/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
    }),
  getBambuPluginStatus: () => req<BambuPluginInfo>("/api/bambu/plugin-status"),
  discoverBambuPrinters: () =>
    req<{ ok: boolean; count: number; devices: DiscoveredBambuDevice[] }>("/api/bambu/discover", {
      method: "POST",
    }),
  openInBambuConnect: (job_id: string) =>
    req<{ ok: boolean; message: string; uri: string }>("/api/bambu/connect-open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job_id }),
    }),
  getFormlabsStatus: () =>
    req<{
      online: boolean;
      base_url: string;
      api_version: string;
      logged_in_user: { email?: string; username?: string } | null;
      device_count: number;
    }>("/api/formlabs/status"),
  discoverFormlabsDevices: (ip_address = "", timeout_seconds = 5) =>
    req<{
      ok: boolean;
      count: number;
      devices: Array<{
        id: string;
        product_name: string;
        status: string;
        ip_address: string;
        is_connected: boolean;
        ready_to_print_now?: boolean;
        tank_material_label?: string;
        tank_material_code?: string;
        cartridges_parsed?: Array<{
          id: string;
          material_label: string;
          remaining_ml: number;
          original_ml: number;
          remaining_pct: number;
        }>;
      }>;
    }>("/api/formlabs/discover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ip_address, timeout_seconds }),
    }),
  formlabsLogin: (body: { username?: string; password?: string; access_token?: string }) =>
    req<{ ok: boolean; message: string }>("/api/formlabs/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  formlabsLogout: () =>
    req<{ ok: boolean; message: string }>("/api/formlabs/logout", { method: "POST" }),
  getActivity: () => req<ActivityEntry[]>("/api/activity"),

  // OrcaSlicer Studio + Desktop Launcher & Watch Folder
  getOrcaProfiles: () => req<OrcaProfilesPayload>("/api/slicer/profiles"),
  uploadSlicerModel: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return req<UploadedSlicerModel>("/api/slicer/upload", { method: "POST", body: fd });
  },
  sliceStudioPlate: (formData: FormData) =>
    req<StudioSliceResult>("/api/slicer/slice", { method: "POST", body: formData }),
  getSliceToolpath: (sliceId: string) =>
    req<GcodeToolpathPayload>(`/api/slicer/result/${encodeURIComponent(sliceId)}/toolpath`),
  launchDesktopOrca: (body: { model_id?: string | null; job_id?: string | null; printer_id?: string | null }) =>
    req<{ ok: boolean; watch_dir: string; message: string }>("/api/slicer/launch-desktop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  openWatchFolder: () =>
    req<{ ok: boolean; watch_dir: string }>("/api/slicer/open-watch-folder", { method: "POST" }),
  getWatchFolder: () => req<WatchFolderPayload>("/api/slicer/watch"),
  getWatchFileToolpath: (filename: string) =>
    req<GcodeToolpathPayload>(`/api/slicer/watch/${encodeURIComponent(filename)}/toolpath`),
  deleteWatchFile: (filename: string) =>
    req<{ ok: boolean }>(`/api/slicer/watch/${encodeURIComponent(filename)}`, { method: "DELETE" }),
  commitSlicedJob: (body: {
    slice_id?: string | null;
    watch_filename?: string | null;
    action: "print_now" | "add_to_queue" | "attach_to_job";
    printer_id?: string | null;
    attach_job_id?: string | null;
    customer_name?: string;
    part_name?: string;
    material?: string;
    color?: string;
    detail_level?: string;
    infill_density?: number;
    quantity?: number;
    priority_tier?: string;
    notes?: string;
  }) =>
    req<{ ok: boolean; message: string; job: Job }>("/api/slicer/commit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
};

export function colorToCss(colorName: string): string {
  const c = colorName.toLowerCase();
  if (c.includes("black")) return "#18181b";
  if (c.includes("white")) return "#f4f4f5";
  if (c.includes("grey") || c.includes("gray")) return "#71717a";
  if (c.includes("red")) return "#ef4444";
  if (c.includes("blue")) return "#3b82f6";
  if (c.includes("green")) return "#22c55e";
  if (c.includes("orange")) return "#f97316";
  if (c.includes("yellow")) return "#eab308";
  if (c.includes("clear") || c.includes("trans")) return "#bae6fd";
  return "#64748b";
}
