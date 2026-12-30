import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Cog,
  Cpu,
  Droplets,
  ExternalLink,
  Gauge,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  MaintenanceDashboardPayload,
  MaintenancePrinterCounter,
  MaintenanceTask,
  ProcessType,
  SparePart,
} from "../types";

interface Props {
  onNotify: (msg: string) => void;
}

type SubTab = "metrics" | "schedule" | "parts" | "logs";

const FDM_TASK_CATEGORIES = [
  "Build Plate & Calibration",
  "Motion & Lubrication",
  "Extruder & Hotend",
  "Filtration & Fans",
  "General",
];

const SLA_TASK_CATEGORIES = [
  "Optics & Tank",
  "Build Plate & Calibration",
  "Resin Pump & Tubing",
  "Wash / IPA & Post-Cure",
  "General",
];

const FDM_PART_CATEGORIES = [
  "Hotend & Nozzle",
  "Extruder & PTFE",
  "Motion & Belts",
  "Filtration",
  "Build Plate",
  "Consumables & Lube",
  "Electronics",
  "General",
];

const SLA_PART_CATEGORIES = [
  "SLA Tank & Optics",
  "Resin Pump & Tubing",
  "Wash / IPA & Post-Cure",
  "Build Plate",
  "Consumables & Lube",
  "General",
];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export const MaintenanceView: React.FC<Props> = ({ onNotify }) => {
  const [data, setData] = useState<MaintenanceDashboardPayload | null>(null);
  const [track, setTrack] = useState<ProcessType>("FDM");
  const [subTab, setSubTab] = useState<SubTab>("metrics");
  const [emailBusy, setEmailBusy] = useState(false);

  // Schedule Filters
  const [printerFilter, setPrinterFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "overdue" | "due_soon" | "healthy">("all");
  const [taskSearch, setTaskSearch] = useState("");

  // Parts Filters
  const [partCategoryFilter, setPartCategoryFilter] = useState("");
  const [partsLowOnly, setPartsLowOnly] = useState(false);
  const [partSearch, setPartSearch] = useState("");

  // Forms / Modals
  const [showAddTask, setShowAddTask] = useState(false);
  const [tPrinterId, setTPrinterId] = useState("");
  const [tTitle, setTTitle] = useState("");
  const [tCat, setTCat] = useState("Motion & Lubrication");
  const [tDesc, setTDesc] = useState("");
  const [tDays, setTDays] = useState(30);
  const [tHours, setTHours] = useState(150);
  const [tLayers, setTLayers] = useState(0);

  const [completingTask, setCompletingTask] = useState<MaintenanceTask | null>(null);
  const [compBy, setCompBy] = useState("Operator");
  const [compNotes, setCompNotes] = useState("");
  const [compPartId, setCompPartId] = useState("");
  const [compPartQty, setCompPartQty] = useState(1);
  const [compExtraCost, setCompExtraCost] = useState(0);

  const [showAddPart, setShowAddPart] = useState(false);
  const [pName, setPName] = useState("");
  const [pSku, setPSku] = useState("");
  const [pCat, setPCat] = useState("Hotend & Nozzle");
  const [pCompat, setPCompat] = useState("");
  const [pQty, setPQty] = useState(2);
  const [pMinQty, setPMinQty] = useState(1);
  const [pCost, setPCost] = useState(20);
  const [pLoc, setPLoc] = useState("Parts Bin");
  const [pSupplier, setPSupplier] = useState("");
  const [pUrl, setPUrl] = useState("");

  const [showAddLog, setShowAddLog] = useState(false);
  const [lPrinterId, setLPrinterId] = useState("");
  const [lType, setLType] = useState("repair");
  const [lTitle, setLTitle] = useState("");
  const [lBy, setLBy] = useState("Operator");
  const [lPartId, setLPartId] = useState("");
  const [lPartQty, setLPartQty] = useState(1);
  const [lExtraCost, setLExtraCost] = useState(0);
  const [lNotes, setLNotes] = useState("");

  // Per-printer editable metric drafts
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        total_print_hours: string;
        nozzle_hours: string;
        filament_extruded_kg: string;
        carbon_filter_hours: string;
        total_layers: string;
        resin_consumed_l: string;
        ipa_wash_cycles: string;
      }
    >
  >({});

  const load = async () => {
    try {
      const res = await api.getMaintenanceDashboard();
      setData(res);
      const nextDrafts: typeof drafts = {};
      for (const pr of res.printers) {
        nextDrafts[pr.id] = {
          total_print_hours: String(pr.total_print_hours),
          nozzle_hours: String(pr.nozzle_hours),
          filament_extruded_kg: String(pr.filament_extruded_kg),
          carbon_filter_hours: String(pr.carbon_filter_hours),
          total_layers: String(pr.total_layers),
          resin_consumed_l: String(pr.resin_consumed_l),
          ipa_wash_cycles: String(pr.ipa_wash_cycles),
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      onNotify(`Maintenance load failed: ${(err as Error).message}`);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const switchTrack = (next: ProcessType) => {
    setTrack(next);
    setPrinterFilter("");
    setPartCategoryFilter("");
    setTCat(next === "SLA" ? SLA_TASK_CATEGORIES[0] : FDM_TASK_CATEGORIES[0]);
    setPCat(next === "SLA" ? SLA_PART_CATEGORIES[0] : FDM_PART_CATEGORIES[0]);
    setTHours(next === "SLA" ? 0 : 150);
    setTLayers(next === "SLA" ? 75000 : 0);
  };

  const handleSaveFdmMetrics = async (pr: MaintenancePrinterCounter) => {
    const d = drafts[pr.id];
    if (!d) return;
    try {
      await api.updatePrinterCounters(pr.id, {
        total_print_hours: Math.max(0, Number(d.total_print_hours) || 0),
        nozzle_hours: Math.max(0, Number(d.nozzle_hours) || 0),
        filament_extruded_kg: Math.max(0, Number(d.filament_extruded_kg) || 0),
        carbon_filter_hours: Math.max(0, Number(d.carbon_filter_hours) || 0),
      });
      await load();
      onNotify(`Updated FDM wear metrics for ${pr.name}`);
    } catch (err) {
      onNotify(`Update failed: ${(err as Error).message}`);
    }
  };

  const handleSaveSlaMetrics = async (pr: MaintenancePrinterCounter) => {
    const d = drafts[pr.id];
    if (!d) return;
    try {
      await api.updatePrinterCounters(pr.id, {
        total_layers: Math.max(0, Math.round(Number(d.total_layers) || 0)),
        resin_consumed_l: Math.max(0, Number(d.resin_consumed_l) || 0),
        ipa_wash_cycles: Math.max(0, Math.round(Number(d.ipa_wash_cycles) || 0)),
      });
      await load();
      onNotify(`Updated SLA tank & resin metrics for ${pr.name}`);
    } catch (err) {
      onNotify(`Update failed: ${(err as Error).message}`);
    }
  };

  const handleQuickReset = async (
    pr: MaintenancePrinterCounter,
    payload: Parameters<typeof api.updatePrinterCounters>[1],
    label: string
  ) => {
    try {
      await api.updatePrinterCounters(pr.id, payload);
      await load();
      onNotify(`${pr.name}: ${label}`);
    } catch (err) {
      onNotify(`Reset failed: ${(err as Error).message}`);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tTitle.trim()) return;
    try {
      await api.createMaintenanceTask({
        printer_id: tPrinterId || null,
        title: tTitle.trim(),
        category: tCat,
        description: tDesc.trim(),
        interval_days: tDays,
        interval_hours: track === "FDM" ? tHours : 0,
        interval_layers: track === "SLA" ? tLayers : 0,
      });
      setTTitle("");
      setTDesc("");
      setShowAddTask(false);
      await load();
      onNotify(`Added ${track} maintenance schedule`);
    } catch (err) {
      onNotify(`Create task failed: ${(err as Error).message}`);
    }
  };

  const handleCompleteTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingTask) return;
    try {
      await api.completeMaintenanceTask(completingTask.id, {
        performed_by: compBy.trim() || "Operator",
        notes: compNotes.trim(),
        parts_used: compPartId ? [{ part_id: compPartId, quantity: Math.max(1, compPartQty) }] : [],
        extra_cost: compExtraCost,
      });
      onNotify(`Completed '${completingTask.title}' on ${completingTask.printer_name}`);
      setCompletingTask(null);
      setCompNotes("");
      setCompPartId("");
      setCompPartQty(1);
      setCompExtraCost(0);
      await load();
    } catch (err) {
      onNotify(`Complete failed: ${(err as Error).message}`);
    }
  };

  const handleDeleteTask = async (id: string) => {
    if (!window.confirm("Delete this maintenance schedule?")) return;
    try {
      await api.deleteMaintenanceTask(id);
      await load();
      onNotify("Deleted maintenance task");
    } catch (err) {
      onNotify(`Delete failed: ${(err as Error).message}`);
    }
  };

  const handleCreatePart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim()) return;
    try {
      await api.createSparePart({
        name: pName.trim(),
        sku: pSku.trim(),
        category: pCat,
        process: track,
        compatible_models: pCompat.trim(),
        quantity: pQty,
        min_quantity: pMinQty,
        unit_cost: pCost,
        location: pLoc.trim() || "Parts Bin",
        supplier: pSupplier.trim(),
        reorder_url: pUrl.trim(),
      });
      setPName("");
      setPSku("");
      setShowAddPart(false);
      await load();
      onNotify(`Added ${track} spare part`);
    } catch (err) {
      onNotify(`Create spare part failed: ${(err as Error).message}`);
    }
  };

  const adjustPartQty = async (part: SparePart, delta: number) => {
    const next = Math.max(0, part.quantity + delta);
    try {
      await api.updateSparePart(part.id, { quantity: next });
      await load();
    } catch (err) {
      onNotify(`Part update failed: ${(err as Error).message}`);
    }
  };

  const handleDeletePart = async (id: string, name: string) => {
    if (!window.confirm(`Remove spare part '${name}'?`)) return;
    try {
      await api.deleteSparePart(id);
      await load();
      onNotify(`Removed '${name}'`);
    } catch (err) {
      onNotify(`Delete failed: ${(err as Error).message}`);
    }
  };

  const handleCreateLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lTitle.trim()) return;
    try {
      await api.createMaintenanceLog({
        printer_id: lPrinterId || null,
        activity_type: lType,
        title: lTitle.trim(),
        performed_by: lBy.trim() || "Operator",
        parts_used: lPartId ? [{ part_id: lPartId, quantity: Math.max(1, lPartQty) }] : [],
        extra_cost: lExtraCost,
        notes: lNotes.trim(),
      });
      setLTitle("");
      setLNotes("");
      setLPartId("");
      setLPartQty(1);
      setLExtraCost(0);
      setShowAddLog(false);
      await load();
      onNotify("Logged maintenance activity");
    } catch (err) {
      onNotify(`Log failed: ${(err as Error).message}`);
    }
  };

  const handleSendAlertEmail = async () => {
    setEmailBusy(true);
    try {
      const res = await api.sendMaintenanceAlertEmail();
      onNotify(res.message);
    } catch (err) {
      onNotify(`Email failed: ${(err as Error).message}`);
    } finally {
      setEmailBusy(false);
    }
  };

  if (!data) {
    return <div className="text-sm text-neutral-400">Loading maintenance dashboard...</div>;
  }

  const isSla = track === "SLA";
  const trackSummary = isSla ? data.sla_summary : data.fdm_summary;
  const trackPrinters = data.printers.filter((p) => p.process === track);
  const trackTasks = data.tasks.filter((t) => t.printer_process === track || t.printer_process === "ALL");
  const trackParts = data.spare_parts.filter((sp) => (sp.process || "ALL") === track || (sp.process || "ALL") === "ALL");
  const trackLogs = data.logs.filter((lg) => (lg.printer_process || "ALL") === track || (lg.printer_process || "ALL") === "ALL");

  const filteredTasks = trackTasks.filter((t) => {
    if (printerFilter && (t.printer_id || "fleet") !== printerFilter) return false;
    if (statusFilter !== "all" && t.due_status !== statusFilter) return false;
    if (taskSearch.trim()) {
      const q = taskSearch.toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        t.printer_name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredParts = trackParts.filter((sp) => {
    if (partCategoryFilter && sp.category !== partCategoryFilter) return false;
    if (partsLowOnly && !sp.low_stock) return false;
    if (partSearch.trim()) {
      const q = partSearch.toLowerCase();
      return (
        sp.name.toLowerCase().includes(q) ||
        sp.sku.toLowerCase().includes(q) ||
        sp.compatible_models.toLowerCase().includes(q) ||
        sp.category.toLowerCase().includes(q) ||
        sp.location.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const partCats = Array.from(new Set(trackParts.map((p) => p.category))).sort();

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Wrench className="w-5 h-5 text-[#1677FF]" /> Machine Maintenance & Spare Parts
          </h2>
          <p className="text-xs text-neutral-400">
            Dedicated <strong className="text-[#69B1FF]">FDM</strong> (hours, nozzle wear, filament kg, carbon filter) and{" "}
            <strong className="text-purple-300">SLA</strong> (75k-layer resin tank, optics, 5L pump tubing, IPA wash) maintenance tracks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={emailBusy}
            onClick={handleSendAlertEmail}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#272727] hover:bg-[#343434] text-amber-300 border border-amber-500/40 flex items-center gap-1.5 disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" /> Email Alerts ({data.email_pipeline.recipient})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab("logs");
              setShowAddLog((v) => !v);
            }}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#272727] hover:bg-[#343434] text-neutral-100 border border-[#383838] flex items-center gap-1.5"
          >
            <ClipboardList className="w-3.5 h-3.5" /> Log {track} Service
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab("schedule");
              setShowAddTask((v) => !v);
            }}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Add {track} PM Task
          </button>
        </div>
      </div>

      {/* SEPARATED FDM vs. SLA PROCESS TRACK SWITCHER */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => switchTrack("FDM")}
          className={`rounded-xl p-4 border text-left transition-all flex items-center justify-between gap-3 ${
            track === "FDM"
              ? "bg-[#1677FF]/15 border-[#1677FF] shadow-[0_0_0_1px_rgba(22,119,255,0.4)]"
              : "bg-[#1B1B1B] border-[#2E2E2E] hover:border-[#404040]"
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-[#1677FF]/20 text-[#69B1FF] border border-[#1677FF]/40">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">FDM Maintenance Track</div>
              <div className="text-[11px] text-neutral-400">
                Bambu H2D / P2S / P1S & Qidi • Print hrs, Nozzle hrs, Filament kg, Carbon filter
              </div>
            </div>
          </div>
          <div className="text-right font-mono text-xs shrink-0">
            <div className="text-white font-bold">{data.fdm_summary.printer_count} machines</div>
            <div className={data.fdm_summary.overdue_tasks > 0 ? "text-rose-400 font-bold" : "text-emerald-400"}>
              {data.fdm_summary.overdue_tasks} overdue • {data.fdm_summary.low_spare_parts} low parts
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchTrack("SLA")}
          className={`rounded-xl p-4 border text-left transition-all flex items-center justify-between gap-3 ${
            track === "SLA"
              ? "bg-purple-500/15 border-purple-500 shadow-[0_0_0_1px_rgba(168,85,247,0.4)]"
              : "bg-[#1B1B1B] border-[#2E2E2E] hover:border-[#404040]"
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-purple-500/20 text-purple-300 border border-purple-500/40">
              <Droplets className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">SLA Maintenance Track</div>
              <div className="text-[11px] text-neutral-400">
                Formlabs Form 4 & Studio 1 • 75k tank layers, Resin L, LPU optics, 5L pump, IPA wash
              </div>
            </div>
          </div>
          <div className="text-right font-mono text-xs shrink-0">
            <div className="text-white font-bold">{data.sla_summary.printer_count} machines</div>
            <div className={data.sla_summary.overdue_tasks > 0 ? "text-rose-400 font-bold" : "text-emerald-400"}>
              {data.sla_summary.overdue_tasks} overdue • {data.sla_summary.low_spare_parts} low parts
            </div>
          </div>
        </button>
      </div>

      {/* Track-Specific KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          className={`ms-panel p-3.5 border ${
            trackSummary.overdue_tasks > 0 ? "border-rose-500/50 bg-rose-500/10" : "border-[#2C2C2C]"
          }`}
        >
          <div className="text-[11px] text-neutral-400">{track} Overdue PM Tasks</div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              trackSummary.overdue_tasks > 0 ? "text-rose-400" : "text-emerald-400"
            }`}
          >
            {trackSummary.overdue_tasks}
          </div>
        </div>
        <div
          className={`ms-panel p-3.5 border ${
            trackSummary.due_soon_tasks > 0 ? "border-amber-500/50 bg-amber-500/10" : "border-[#2C2C2C]"
          }`}
        >
          <div className="text-[11px] text-neutral-400">{track} Due Soon</div>
          <div className="text-2xl font-bold font-mono text-amber-300 mt-1">{trackSummary.due_soon_tasks}</div>
        </div>
        <div
          className={`ms-panel p-3.5 border ${
            trackSummary.low_spare_parts > 0 ? "border-amber-500/50 bg-amber-500/10" : "border-[#2C2C2C]"
          }`}
        >
          <div className="text-[11px] text-neutral-400">{track} Low Spare Parts</div>
          <div className="text-2xl font-bold font-mono text-white mt-1">
            <span className={trackSummary.low_spare_parts > 0 ? "text-amber-300" : "text-emerald-400"}>
              {trackSummary.low_spare_parts}
            </span>{" "}
            <span className="text-xs font-normal text-neutral-500">/ {trackSummary.total_spare_parts}</span>
          </div>
        </div>
        <div className="ms-panel p-3.5">
          <div className="text-[11px] text-neutral-400">{track} Spare Parts Value</div>
          <div className="text-2xl font-bold font-mono text-[#13C2C2] mt-1">
            ${trackSummary.total_spares_value.toFixed(0)}
          </div>
        </div>
      </div>

      {/* Sub-Tab Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#2C2C2C] pb-3">
        {(
          [
            ["metrics", `${track} Hardware Metrics (${trackPrinters.length})`, <Gauge className="w-4 h-4" key="m" />],
            ["schedule", `${track} PM Schedule (${trackTasks.length})`, <CalendarClock className="w-4 h-4" key="s" />],
            ["parts", `${track} Spare Parts (${trackParts.length})`, <Cog className="w-4 h-4" key="p" />],
            ["logs", `${track} Service Log (${trackLogs.length})`, <ClipboardList className="w-4 h-4" key="l" />],
          ] as const
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border flex items-center gap-2 transition-colors ${
              subTab === key
                ? isSla
                  ? "bg-purple-500/20 text-purple-200 border-purple-500/60"
                  : "bg-[#1677FF]/20 text-[#69B1FF] border-[#1677FF]/60"
                : "bg-[#1C1C1C] text-neutral-400 border-[#2F2F2F] hover:text-white"
            }`}
          >
            {icon} {label}
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: DEDICATED FDM OR SLA HARDWARE METRICS ==================== */}
      {subTab === "metrics" && !isSla && (
        <div className="ms-panel overflow-hidden">
          <div className="ms-panel-header">
            <span className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#1677FF]" /> FDM Mechanical & Thermal Wear Metrics (Bambu & Qidi)
            </span>
            <span className="text-[11px] font-mono text-neutral-400 normal-case tracking-normal">
              Nozzle wear ≥ 400h • Carbon filter ≥ 300h • Auto-updated on print finish
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[10px] font-mono uppercase text-neutral-400 border-b border-[#2C2C2C] bg-[#181818]">
                  <th className="text-left py-2.5 px-4">FDM Printer</th>
                  <th className="text-right py-2.5 px-3">Total Print Hrs</th>
                  <th className="text-right py-2.5 px-3">Nozzle / Hotend Hrs</th>
                  <th className="text-right py-2.5 px-3">Filament Extruded</th>
                  <th className="text-right py-2.5 px-3">Carbon Filter Hrs</th>
                  <th className="text-right py-2.5 px-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#282828]">
                {trackPrinters.map((pr) => {
                  const d = drafts[pr.id];
                  if (!d) return null;
                  const nozWarn = pr.nozzle_hours >= 400;
                  const filtWarn = pr.carbon_filter_hours >= 300;
                  return (
                    <tr key={pr.id} className="hover:bg-[#222222]">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-white">{pr.name}</div>
                        <div className="text-[10px] font-mono text-neutral-500">
                          {pr.brand} {pr.model}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={d.total_print_hours}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [pr.id]: { ...d, total_print_hours: e.target.value } }))
                          }
                          className="w-20 text-right bg-[#141414] border border-[#343434] rounded px-2 py-1 font-mono text-white"
                        />
                        <span className="text-neutral-500 ml-1">h</span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            value={d.nozzle_hours}
                            onChange={(e) =>
                              setDrafts((prev) => ({ ...prev, [pr.id]: { ...d, nozzle_hours: e.target.value } }))
                            }
                            className={`w-20 text-right bg-[#141414] border rounded px-2 py-1 font-mono ${
                              nozWarn ? "border-amber-500 text-amber-300" : "border-[#343434] text-white"
                            }`}
                          />
                          <button
                            type="button"
                            title="Reset Nozzle Hours (swapped hotend)"
                            onClick={() => handleQuickReset(pr, { nozzle_hours: 0 }, "Reset nozzle hours to 0h")}
                            className="p-1 rounded bg-[#262626] hover:bg-[#363636] text-neutral-400 hover:text-[#69B1FF]"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          step="0.1"
                          min={0}
                          value={d.filament_extruded_kg}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [pr.id]: { ...d, filament_extruded_kg: e.target.value },
                            }))
                          }
                          className="w-20 text-right bg-[#141414] border border-[#343434] rounded px-2 py-1 font-mono text-white"
                        />
                        <span className="text-neutral-500 ml-1">kg</span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            step="1"
                            min={0}
                            value={d.carbon_filter_hours}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [pr.id]: { ...d, carbon_filter_hours: e.target.value },
                              }))
                            }
                            className={`w-20 text-right bg-[#141414] border rounded px-2 py-1 font-mono ${
                              filtWarn ? "border-amber-500 text-amber-300" : "border-[#343434] text-white"
                            }`}
                          />
                          <button
                            type="button"
                            title="Reset Carbon Filter Hours (replaced cartridge)"
                            onClick={() =>
                              handleQuickReset(pr, { carbon_filter_hours: 0 }, "Reset carbon filter hours to 0h")
                            }
                            className="p-1 rounded bg-[#262626] hover:bg-[#363636] text-neutral-400 hover:text-[#13C2C2]"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleSaveFdmMetrics(pr)}
                          className="px-2.5 py-1 rounded bg-[#272727] hover:bg-[#1677FF] text-neutral-200 hover:text-white border border-[#383838] text-[11px] font-semibold"
                        >
                          Save
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === "metrics" && isSla && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {trackPrinters.map((pr) => {
            const d = drafts[pr.id];
            if (!d) return null;
            const optWarn = pr.optical_days_since !== null && pr.optical_days_since >= 30;
            const pumpWarn = pr.pump_tubing_days !== null && pr.pump_tubing_days >= 150;
            const ipaWarn = pr.ipa_wash_cycles >= 50;
            return (
              <div key={pr.id} className="ms-panel overflow-hidden border-purple-500/35">
                <div className="ms-panel-header">
                  <span className="flex items-center gap-2 text-white font-bold normal-case tracking-normal">
                    <Droplets className="w-4 h-4 text-purple-400" /> {pr.name}
                  </span>
                  <span className="text-[11px] font-mono text-purple-300">
                    {pr.brand} {pr.model}
                  </span>
                </div>
                <div className="p-4 space-y-4">
                  {/* 75,000-Layer Dual-Film Resin Tank Wear Bar */}
                  <div className="bg-[#151515] border border-[#2C2C2C] rounded-lg p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-neutral-200">
                        Resin Tank Film Lifetime (Target 75,000 layers)
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          pr.tank_wear_pct >= 90
                            ? "text-rose-400"
                            : pr.tank_wear_pct >= 75
                            ? "text-amber-300"
                            : "text-purple-300"
                        }`}
                      >
                        {pr.total_layers.toLocaleString()} / 75,000 ({pr.tank_wear_pct}%)
                      </span>
                    </div>
                    <div className="h-2.5 bg-[#101010] rounded-full overflow-hidden border border-[#2E2E2E]">
                      <div
                        className={`h-full transition-all ${
                          pr.tank_wear_pct >= 90
                            ? "bg-rose-500"
                            : pr.tank_wear_pct >= 75
                            ? "bg-amber-400"
                            : "bg-purple-500"
                        }`}
                        style={{ width: `${pr.tank_wear_pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-neutral-400">Layers:</span>
                        <input
                          type="number"
                          step={500}
                          min={0}
                          value={d.total_layers}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [pr.id]: { ...d, total_layers: e.target.value } }))
                          }
                          className="w-24 bg-[#111] border border-[#343434] rounded px-2 py-1 font-mono text-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleQuickReset(pr, { total_layers: 0 }, "Installed new Form 4 resin tank (0 layers)")
                        }
                        className="px-2.5 py-1 rounded bg-[#272727] hover:bg-purple-500/30 text-purple-200 border border-purple-500/40 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" /> New Tank (Reset)
                      </button>
                    </div>
                  </div>

                  {/* Optical Window, 5L Pump Tubing, Resin Consumed & IPA Wash */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="bg-[#151515] border border-[#2C2C2C] rounded-lg p-3 space-y-1.5">
                      <div className="text-[11px] text-neutral-400">LPU / Optical Window Clean</div>
                      <div className={`font-mono font-bold ${optWarn ? "text-amber-300" : "text-white"}`}>
                        {pr.optical_days_since !== null ? `${pr.optical_days_since}d ago` : "Not recorded"}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleQuickReset(
                            pr,
                            { optical_last_cleaned: todayIso() },
                            "Marked optical window cleaned today"
                          )
                        }
                        className="w-full py-1 rounded bg-[#252525] hover:bg-[#343434] text-[#13C2C2] border border-[#363636] text-[11px] font-semibold"
                      >
                        Mark Cleaned Today
                      </button>
                    </div>

                    <div className="bg-[#151515] border border-[#2C2C2C] rounded-lg p-3 space-y-1.5">
                      <div className="text-[11px] text-neutral-400">5L Pump Tubing (180d limit)</div>
                      <div className={`font-mono font-bold ${pumpWarn ? "text-amber-300" : "text-white"}`}>
                        {pr.pump_tubing_days !== null ? `${pr.pump_tubing_days} / 180d` : "Not recorded"}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleQuickReset(
                            pr,
                            { pump_tubing_installed_at: todayIso() },
                            "Marked 5L pump tubing replaced today"
                          )
                        }
                        className="w-full py-1 rounded bg-[#252525] hover:bg-[#343434] text-purple-300 border border-[#363636] text-[11px] font-semibold"
                      >
                        Mark Tubing Swapped
                      </button>
                    </div>

                    <div className="bg-[#151515] border border-[#2C2C2C] rounded-lg p-3 space-y-1.5">
                      <div className="text-[11px] text-neutral-400">Resin Consumed (L)</div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step="0.1"
                          min={0}
                          value={d.resin_consumed_l}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [pr.id]: { ...d, resin_consumed_l: e.target.value },
                            }))
                          }
                          className="w-20 bg-[#111] border border-[#343434] rounded px-2 py-1 font-mono text-white"
                        />
                        <span className="font-mono text-neutral-400">L</span>
                      </div>
                    </div>

                    <div className="bg-[#151515] border border-[#2C2C2C] rounded-lg p-3 space-y-1.5">
                      <div className="text-[11px] text-neutral-400">IPA Wash Bath Cycles</div>
                      <div className="flex items-center justify-between gap-1">
                        <input
                          type="number"
                          min={0}
                          value={d.ipa_wash_cycles}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [pr.id]: { ...d, ipa_wash_cycles: e.target.value },
                            }))
                          }
                          className={`w-16 bg-[#111] border rounded px-2 py-1 font-mono ${
                            ipaWarn ? "border-amber-500 text-amber-300" : "border-[#343434] text-white"
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleQuickReset(pr, { ipa_wash_cycles: 0 }, "Refreshed IPA wash bath (0 cycles)")
                          }
                          className="px-2 py-1 rounded bg-[#252525] hover:bg-[#343434] text-neutral-200 border border-[#363636] text-[10px]"
                        >
                          Refresh IPA
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleSaveSlaMetrics(pr)}
                      className="px-3.5 py-1.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold"
                    >
                      Save SLA Metrics
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ==================== TAB 2: PREVENTIVE SCHEDULE ==================== */}
      {subTab === "schedule" && (
        <div className="space-y-4">
          {showAddTask && (
            <form onSubmit={handleCreateTask} className="ms-panel border-[#1677FF]/50 p-4 space-y-3">
              <div className="text-xs font-bold text-white flex items-center justify-between">
                <span>Add {track} Preventive Maintenance Schedule</span>
                <button type="button" onClick={() => setShowAddTask(false)} className="text-neutral-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] text-neutral-400">{track} Printer</label>
                  <select
                    value={tPrinterId}
                    onChange={(e) => setTPrinterId(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">All {track} Fleet</option>
                    {trackPrinters.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Task Title</label>
                  <input
                    required
                    value={tTitle}
                    onChange={(e) => setTTitle(e.target.value)}
                    placeholder={
                      isSla
                        ? "e.g. Clean LPU Optical Window with PEC*PAD"
                        : "e.g. Clean X Carbon Rods & Oil Y Rails"
                    }
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Category</label>
                  <select
                    value={tCat}
                    onChange={(e) => setTCat(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    {(isSla ? SLA_TASK_CATEGORIES : FDM_TASK_CATEGORIES).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Calendar Interval (days, 0 = off)</label>
                  <input
                    type="number"
                    min={0}
                    value={tDays}
                    onChange={(e) => setTDays(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                {!isSla ? (
                  <div>
                    <label className="text-[11px] text-neutral-400">FDM Print Hours Interval (0 = off)</label>
                    <input
                      type="number"
                      min={0}
                      value={tHours}
                      onChange={(e) => setTHours(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="text-[11px] text-neutral-400">SLA Tank Layers Interval (0 = off)</label>
                    <input
                      type="number"
                      min={0}
                      step={5000}
                      value={tLayers}
                      onChange={(e) => setTLayers(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                )}
                <div>
                  <label className="text-[11px] text-neutral-400">Procedure Notes</label>
                  <input
                    value={tDesc}
                    onChange={(e) => setTDesc(e.target.value)}
                    placeholder="Tools, solvent, lubricant..."
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddTask(false)}
                  className="px-3 py-1.5 text-xs rounded bg-[#272727] text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-semibold rounded bg-[#1677FF] text-white"
                >
                  Save Schedule
                </button>
              </div>
            </form>
          )}

          {completingTask && (
            <form
              onSubmit={handleCompleteTask}
              className="ms-panel border-emerald-500/50 bg-[#1B221D] p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" /> Complete PM: {completingTask.title} ({completingTask.printer_name})
                </div>
                <button type="button" onClick={() => setCompletingTask(null)} className="text-neutral-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] text-neutral-400">Performed By</label>
                  <input
                    value={compBy}
                    onChange={(e) => setCompBy(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Spare Part Consumed</label>
                  <select
                    value={compPartId}
                    onChange={(e) => setCompPartId(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">None</option>
                    {trackParts.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name} ({sp.quantity} in stock)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Qty Used</label>
                  <input
                    type="number"
                    min={1}
                    value={compPartQty}
                    onChange={(e) => setCompPartQty(Math.max(1, Number(e.target.value) || 1))}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Extra Cost ($)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={compExtraCost}
                    onChange={(e) => setCompExtraCost(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <label className="text-[11px] text-neutral-400">Service Notes</label>
                  <input
                    value={compNotes}
                    onChange={(e) => setCompNotes(e.target.value)}
                    placeholder="Observations, wear condition..."
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCompletingTask(null)}
                  className="px-3 py-1.5 text-xs rounded bg-[#272727] text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-bold rounded bg-emerald-500 hover:bg-emerald-400 text-neutral-950"
                >
                  Mark Completed & Log
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={taskSearch}
                onChange={(e) => setTaskSearch(e.target.value)}
                placeholder={`Search ${track} tasks, printers...`}
                className="w-full pl-8 pr-3 py-1.5 bg-[#181818] border border-[#323232] rounded-lg text-xs text-white outline-none focus:border-[#1677FF]"
              />
            </div>
            <select
              value={printerFilter}
              onChange={(e) => setPrinterFilter(e.target.value)}
              className="bg-[#181818] border border-[#323232] rounded-lg px-2.5 py-1.5 text-xs text-neutral-200"
            >
              <option value="">All {track} Printers ({trackPrinters.length})</option>
              {trackPrinters.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name}
                </option>
              ))}
            </select>
            {(["all", "overdue", "due_soon", "healthy"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border ${
                  statusFilter === st
                    ? "bg-[#1677FF]/20 text-[#69B1FF] border-[#1677FF]/50"
                    : "bg-[#1C1C1C] text-neutral-400 border-[#303030]"
                }`}
              >
                {st === "all" ? "All" : st === "due_soon" ? "Due Soon" : st.charAt(0).toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {filteredTasks.map((t) => (
              <div
                key={t.id}
                className={`ms-panel p-3.5 space-y-2.5 border ${
                  t.due_status === "overdue"
                    ? "border-rose-500/60"
                    : t.due_status === "due_soon"
                    ? "border-amber-500/60"
                    : "border-[#2D2D2D]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded uppercase ${
                          t.due_status === "overdue"
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                            : t.due_status === "due_soon"
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                            : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                        }`}
                      >
                        {t.due_status.replace("_", " ")}
                      </span>
                      <span className={`text-xs font-mono font-semibold ${isSla ? "text-purple-300" : "text-[#69B1FF]"}`}>
                        {t.printer_name}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#252525] text-neutral-400">
                        {t.category}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-white mt-1">{t.title}</h4>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCompletingTask(t)}
                      className="px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500 text-emerald-300 hover:text-neutral-950 border border-emerald-500/40 text-xs font-semibold flex items-center gap-1 transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Done
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(t.id)}
                      className="p-1.5 rounded hover:bg-rose-500/20 text-neutral-500 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {t.description && <p className="text-xs text-neutral-400 leading-relaxed">{t.description}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono pt-1 border-t border-[#2A2A2A]">
                  <span
                    className={
                      t.due_status === "overdue"
                        ? "text-rose-300 font-bold"
                        : t.due_status === "due_soon"
                        ? "text-amber-300 font-bold"
                        : "text-[#13C2C2]"
                    }
                  >
                    {t.due_summary}
                  </span>
                  <span className="text-neutral-500">
                    Last: {t.last_completed_at ? new Date(t.last_completed_at).toLocaleDateString() : "Never"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: TRACK-SPECIFIC SPARE PARTS ==================== */}
      {subTab === "parts" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative min-w-[200px] flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={partSearch}
                  onChange={(e) => setPartSearch(e.target.value)}
                  placeholder={`Search ${track} parts, SKU, model...`}
                  className="w-full pl-8 pr-3 py-1.5 bg-[#181818] border border-[#323232] rounded-lg text-xs text-white outline-none focus:border-[#1677FF]"
                />
              </div>
              <select
                value={partCategoryFilter}
                onChange={(e) => setPartCategoryFilter(e.target.value)}
                className="bg-[#181818] border border-[#323232] rounded-lg px-2.5 py-1.5 text-xs text-neutral-200"
              >
                <option value="">All {track} Categories</option>
                {partCats.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setPartsLowOnly((v) => !v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                  partsLowOnly
                    ? "bg-amber-500/20 text-amber-300 border-amber-500/50"
                    : "bg-[#1C1C1C] text-neutral-400 border-[#303030]"
                }`}
              >
                Low Stock ({trackSummary.low_spare_parts})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowAddPart((v) => !v)}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Add {track} Spare Part
            </button>
          </div>

          {showAddPart && (
            <form
              onSubmit={handleCreatePart}
              className="ms-panel border-[#1677FF]/50 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
            >
              <div>
                <label className="text-[11px] text-neutral-400">Part Name</label>
                <input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">SKU / Part #</label>
                <input
                  value={pSku}
                  onChange={(e) => setPSku(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Category</label>
                <select
                  value={pCat}
                  onChange={(e) => setPCat(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                >
                  {(isSla ? SLA_PART_CATEGORIES : FDM_PART_CATEGORIES).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Compatible Printers</label>
                <input
                  value={pCompat}
                  onChange={(e) => setPCompat(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Qty In Stock</label>
                <input
                  type="number"
                  min={0}
                  value={pQty}
                  onChange={(e) => setPQty(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Min Alert Qty</label>
                <input
                  type="number"
                  min={0}
                  value={pMinQty}
                  onChange={(e) => setPMinQty(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Unit Cost ($)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={pCost}
                  onChange={(e) => setPCost(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Bin / Location</label>
                <input
                  value={pLoc}
                  onChange={(e) => setPLoc(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Supplier</label>
                <input
                  value={pSupplier}
                  onChange={(e) => setPSupplier(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] text-neutral-400">Reorder URL</label>
                <input
                  value={pUrl}
                  onChange={(e) => setPUrl(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="flex items-end justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddPart(false)}
                  className="px-3 py-1.5 text-xs rounded bg-[#272727] text-neutral-300"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-1.5 text-xs font-semibold rounded bg-[#1677FF] text-white">
                  Save Part
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredParts.map((sp) => (
              <div
                key={sp.id}
                className={`ms-panel p-3.5 space-y-2.5 border ${
                  sp.low_stock ? "border-amber-500/60" : "border-[#2D2D2D]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#252525] ${
                          isSla ? "text-purple-300" : "text-[#69B1FF]"
                        }`}
                      >
                        {sp.category}
                      </span>
                      {sp.sku && <span className="text-[10px] font-mono text-neutral-500">{sp.sku}</span>}
                      {sp.low_stock && (
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-0.5">
                          <AlertTriangle className="w-2.5 h-2.5" /> LOW
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-white mt-1 truncate">{sp.name}</h4>
                    <div className="text-[11px] text-neutral-400 truncate">{sp.compatible_models}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeletePart(sp.id, sp.name)}
                    className="p-1 text-neutral-500 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between text-xs font-mono bg-[#141414] border border-[#2A2A2A] rounded px-3 py-2">
                  <div>
                    <span className={sp.low_stock ? "text-amber-300 font-bold text-base" : "text-white font-bold text-base"}>
                      {sp.quantity}
                    </span>
                    <span className="text-neutral-500 text-[11px] ml-1">/ min {sp.min_quantity}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[-1, 1, 5].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => adjustPartQty(sp, d)}
                        className="px-2 py-0.5 rounded bg-[#252525] hover:bg-[#363636] text-neutral-200 border border-[#383838] text-[11px]"
                      >
                        {d > 0 ? `+${d}` : d}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400">
                  <span>
                    {sp.location} • ${sp.unit_cost.toFixed(2)}/ea (${sp.total_value.toFixed(0)})
                  </span>
                  {sp.reorder_url && (
                    <a
                      href={sp.reorder_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#69B1FF] hover:underline flex items-center gap-0.5"
                    >
                      Reorder <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== TAB 4: TRACK-SPECIFIC SERVICE LOG ==================== */}
      {subTab === "logs" && (
        <div className="space-y-4">
          {showAddLog && (
            <form onSubmit={handleCreateLog} className="ms-panel border-[#1677FF]/50 p-4 space-y-3">
              <div className="text-xs font-bold text-white flex items-center justify-between">
                <span>Log {track} Repair, Calibration, or Inspection</span>
                <button type="button" onClick={() => setShowAddLog(false)} className="text-neutral-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] text-neutral-400">{track} Printer</label>
                  <select
                    value={lPrinterId}
                    onChange={(e) => setLPrinterId(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">All {track} Fleet</option>
                    {trackPrinters.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Activity Type</label>
                  <select
                    value={lType}
                    onChange={(e) => setLType(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="repair">Repair / Fix</option>
                    <option value="part_replaced">Part Replacement</option>
                    <option value="calibration">Calibration</option>
                    <option value="cleaning">Deep Cleaning</option>
                    <option value="inspection">Inspection</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] text-neutral-400">Title / Summary</label>
                  <input
                    required
                    value={lTitle}
                    onChange={(e) => setLTitle(e.target.value)}
                    placeholder={
                      isSla
                        ? "e.g. Ran tank cleaning sheet & wiped LPU optical glass"
                        : "e.g. Swapped clogged 0.4mm nozzle & cleared AMS PTFE"
                    }
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Performed By</label>
                  <input
                    value={lBy}
                    onChange={(e) => setLBy(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Spare Part Used</label>
                  <select
                    value={lPartId}
                    onChange={(e) => setLPartId(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="">None</option>
                    {trackParts.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name} ({sp.quantity} left)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Qty Used</label>
                  <input
                    type="number"
                    min={1}
                    value={lPartQty}
                    onChange={(e) => setLPartQty(Math.max(1, Number(e.target.value) || 1))}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Extra Cost ($)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={lExtraCost}
                    onChange={(e) => setLExtraCost(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <label className="text-[11px] text-neutral-400">Detailed Notes</label>
                  <input
                    value={lNotes}
                    onChange={(e) => setLNotes(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddLog(false)}
                  className="px-3 py-1.5 text-xs rounded bg-[#272727] text-neutral-300"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-1.5 text-xs font-semibold rounded bg-[#1677FF] text-white">
                  Save Activity Log
                </button>
              </div>
            </form>
          )}

          <div className="ms-panel overflow-hidden">
            <div className="ms-panel-header">
              <span className="flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-[#1677FF]" /> {track} Service & Repair History
              </span>
              <span className="text-[11px] font-mono text-neutral-400 normal-case tracking-normal">
                {trackLogs.length} events
              </span>
            </div>
            <div className="p-4 space-y-2">
              {trackLogs.length === 0 ? (
                <div className="text-xs text-neutral-500">
                  No {track} service activities logged yet.
                </div>
              ) : (
                trackLogs.map((lg) => (
                  <div
                    key={lg.id}
                    className="bg-[#151515] border border-[#2B2B2B] rounded-lg px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#1677FF]/20 text-[#69B1FF]">
                          {lg.activity_type.replace("_", " ")}
                        </span>
                        <span className="font-bold text-white">{lg.title}</span>
                        <span className="font-mono text-neutral-400">({lg.printer_name})</span>
                      </div>
                      {lg.notes && <div className="text-neutral-400">{lg.notes}</div>}
                      {lg.parts_used.length > 0 && (
                        <div className="text-[11px] font-mono text-[#13C2C2]">
                          Parts used: {lg.parts_used.map((pu) => `${pu.part_name} ×${pu.quantity}`).join(", ")}
                        </div>
                      )}
                    </div>
                    <div className="text-right font-mono text-[11px] text-neutral-400 shrink-0">
                      <div>
                        By <strong className="text-neutral-200">{lg.performed_by}</strong>
                        {lg.cost > 0 && <span className="text-amber-300 ml-2">${lg.cost.toFixed(2)}</span>}
                      </div>
                      <div className="text-[10px] text-neutral-500">
                        {new Date(lg.created_at).toLocaleString()} •{" "}
                        {isSla ? `${lg.layers_at_service.toLocaleString()} layers` : `${lg.hours_at_service}h`}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
