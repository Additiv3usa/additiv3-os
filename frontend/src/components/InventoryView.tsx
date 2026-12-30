import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  DollarSign,
  Filter,
  GripVertical,
  History,
  Mail,
  Package,
  PieChart,
  Plus,
  Printer as PrinterIcon,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api, colorToCss } from "../api";
import type {
  InventoryColorNode,
  InventoryMaterialNode,
  InventoryTreePayload,
  MaterialColorLibraryPayload,
  Printer,
  ProcessType,
  Spool,
} from "../types";
import { BarcodeTerminalPanel } from "./BarcodeTerminalPanel";
import { ColorRemainingPie, MultiSlicePieChart } from "./InventoryPieCharts";
import { MaterialLibraryModal } from "./MaterialLibraryModal";
import { formatMaterialLabel, openPrintStickerWindow } from "../utils/code128";

interface Props {
  printers: Printer[];
  onNotify: (msg: string) => void;
}

const MATERIAL_PALETTE = [
  "#1677FF",
  "#13C2C2",
  "#8b5cf6",
  "#f59e0b",
  "#10b981",
  "#ec4899",
  "#f97316",
  "#06b6d4",
  "#a855f7",
  "#eab308",
];

export const InventoryView: React.FC<Props> = ({ printers, onNotify }) => {
  const [tree, setTree] = useState<InventoryTreePayload | null>(null);
  const [library, setLibrary] = useState<MaterialColorLibraryPayload>({ materials: [], colors: [] });
  const [showLibrary, setShowLibrary] = useState(false);
  const [filter, setFilter] = useState<"ALL" | "FDM" | "SLA" | "LOW">("ALL");
  const [search, setSearch] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const [materialFilter, setMaterialFilter] = useState("");
  const [colorFilter, setColorFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [shipmentFilter, setShipmentFilter] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [addModeHint, setAddModeHint] = useState<string>("Add Material / Color / Spool");
  const [showHistory, setShowHistory] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);

  // Collapsible hierarchy state (Process -> Material -> Color spools)
  const [collapsedProcesses, setCollapsedProcesses] = useState<Record<string, boolean>>({});
  const [collapsedMaterials, setCollapsedMaterials] = useState<Record<string, boolean>>({});
  const [expandedColors, setExpandedColors] = useState<Record<string, boolean>>({});

  // Drag-and-drop Material reordering state
  const [dragMat, setDragMat] = useState<{ process: ProcessType; material: string } | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  // Inline group threshold editor (weight/volume + min sealed rolls)
  const [editingThresholdKey, setEditingThresholdKey] = useState<string | null>(null);
  const [thresholdDraft, setThresholdDraft] = useState<string>("");
  const [minSealedDraft, setMinSealedDraft] = useState<string>("0");

  // Add Spool / Resin / Material / Color Form
  const [name, setName] = useState("");
  const [process, setProcess] = useState<ProcessType>("FDM");
  const [material, setMaterial] = useState("PLA");
  const [color, setColor] = useState("Black");
  const [brand, setBrand] = useState("Bambu Lab");
  const [amount, setAmount] = useState(1000);
  const [containerType, setContainerType] = useState("1kg Roll");
  const [containerState, setContainerState] = useState("sealed");
  const [productionDate, setProductionDate] = useState("");
  const [minSealedRolls, setMinSealedRolls] = useState(0);
  const [threshold, setThreshold] = useState(250);
  const [cost, setCost] = useState(24);
  const [location, setLocation] = useState("Shop Rack");
  const [assignedPrinterId, setAssignedPrinterId] = useState("");

  const load = async () => {
    try {
      const [t, lib] = await Promise.all([
        api.getInventoryTree(),
        api.getMaterialColorLibrary(),
      ]);
      setTree(t);
      setLibrary(lib);
    } catch (err) {
      onNotify(`Inventory load failed: ${(err as Error).message}`);
    }
  };

  const libHexForColor = (colName: string) => {
    const match = library.colors.find((c) => c.name.toLowerCase() === colName.trim().toLowerCase());
    return match ? match.hex : colorToCss(colName);
  };

  useEffect(() => {
    load();
  }, []);

  const openAddForm = (opts: { process?: ProcessType; material?: string; hint?: string }) => {
    const nextProc = opts.process ?? "FDM";
    const procMats = library.materials.filter((m) => m.process === nextProc);
    const chosenMat =
      opts.material !== undefined && opts.material !== ""
        ? opts.material
        : procMats[0]?.name || (nextProc === "SLA" ? "Grey V5" : "PLA");
    const matMeta = procMats.find((m) => m.name.toLowerCase() === chosenMat.toLowerCase());
    setProcess(nextProc);
    setMaterial(chosenMat);
    setColor(nextProc === "SLA" ? "Grey" : "Black");
    setBrand(matMeta?.default_brand || (nextProc === "SLA" ? "Formlabs" : "Bambu Lab"));
    setCost(matMeta?.default_cost ?? (nextProc === "SLA" ? 149 : 24));
    setAmount(1000);
    setContainerType(nextProc === "SLA" ? "1L Cartridge" : "1kg Roll");
    setContainerState("sealed");
    setProductionDate("");
    setMinSealedRolls(0);
    setThreshold(250);
    setName("");
    setAddModeHint(opts.hint || "Add Material / Color / Spool");
    setShowAdd(true);
  };

  const adjustAmount = async (spool: Spool, delta: number) => {
    const next = Math.max(0, Math.round(spool.remaining_amount + delta));
    try {
      await api.updateSpool(spool.id, { remaining_amount: next });
      await load();
    } catch (err) {
      onNotify(`Update failed: ${(err as Error).message}`);
    }
  };

  const setSpoolState = async (spool: Spool, nextState: "sealed" | "opened" | "loaded" | "empty") => {
    try {
      await api.updateSpool(spool.id, {
        container_state: nextState,
        ...(nextState === "empty" ? { remaining_amount: 0 } : {}),
      });
      await load();
    } catch (err) {
      onNotify(`State update failed: ${(err as Error).message}`);
    }
  };

  const handleQuickRestockGroup = async (group: InventoryColorNode) => {
    const unitAmt = 1000;
    const sample = group.spools[0];
    try {
      await api.createSpool({
        name: `${sample?.brand || (group.process === "SLA" ? "Formlabs" : "Bambu Lab")} ${group.material} ${group.color}`,
        process: group.process,
        material: group.material,
        color: group.color,
        hex: group.hex || colorToCss(group.color),
        brand: sample?.brand || (group.process === "SLA" ? "Formlabs" : "Bambu Lab"),
        initial_amount: unitAmt,
        remaining_amount: unitAmt,
        unit: group.unit,
        cost_per_unit: sample?.cost_per_unit ?? (group.process === "SLA" ? 149 : 24),
        low_stock_threshold: group.low_stock_threshold,
        min_sealed_rolls: group.min_sealed_rolls || 0,
        container_state: "sealed",
        container_type: group.process === "SLA" ? "1L Cartridge" : "1kg Roll",
        location: sample?.location || "Shop Rack",
        assigned_printer_id: null,
      });
      await load();
      onNotify(
        `Restocked +1 sealed ${group.process === "SLA" ? "1L cartridge" : "1kg roll"} of ${group.material} ${group.color}`
      );
    } catch (err) {
      onNotify(`Restock failed: ${(err as Error).message}`);
    }
  };

  const handleSaveGroupThreshold = async (group: InventoryColorNode) => {
    const nextVal = Math.max(0, Number(thresholdDraft) || 0);
    const nextMinSealed = Math.max(0, Number(minSealedDraft) || 0);
    try {
      await api.updateInventoryGroupThreshold({
        process: group.process,
        material: group.material,
        color: group.color,
        low_stock_threshold: nextVal,
        min_sealed_rolls: nextMinSealed,
      });
      setEditingThresholdKey(null);
      await load();
      onNotify(
        `Updated threshold for ${group.material} ${group.color}: ≤ ${nextVal}${group.unit}${
          nextMinSealed > 0 ? ` or < ${nextMinSealed} sealed` : ""
        }`
      );
    } catch (err) {
      onNotify(`Threshold update failed: ${(err as Error).message}`);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const matClean = material.trim();
    const colClean = color.trim();
    if (!matClean || !colClean) return;
    try {
      await api.createSpool({
        name: name.trim() || `${brand} ${matClean} ${colClean}`,
        process,
        material: matClean,
        color: colClean,
        hex: libHexForColor(colClean),
        brand: brand.trim() || "Generic",
        initial_amount: amount,
        remaining_amount: amount,
        unit: process === "SLA" ? "mL" : "g",
        cost_per_unit: cost,
        low_stock_threshold: threshold,
        min_sealed_rolls: minSealedRolls,
        container_type: containerType,
        container_state: assignedPrinterId ? "loaded" : containerState,
        production_date: productionDate,
        location: location.trim() || "Shop Rack",
        assigned_printer_id: assignedPrinterId || null,
      });
      setName("");
      setShowAdd(false);
      await load();
      onNotify(`Added ${process} → ${matClean} → ${colClean} to inventory`);
    } catch (err) {
      onNotify(`Create failed: ${(err as Error).message}`);
    }
  };

  const handleDeleteSpool = async (id: string) => {
    try {
      await api.deleteSpool(id);
      await load();
      onNotify("Removed spool/bottle from inventory");
    } catch (err) {
      onNotify(`Delete failed: ${(err as Error).message}`);
    }
  };

  const handleDeleteMaterial = async (proc: ProcessType, matName: string, spoolCount: number) => {
    if (
      !window.confirm(
        `Remove entire material '${proc} → ${matName}' (${spoolCount} unit${spoolCount !== 1 ? "s" : ""}) from inventory?`
      )
    ) {
      return;
    }
    try {
      const res = await api.deleteMaterialGroup(proc, matName);
      await load();
      onNotify(res.message);
    } catch (err) {
      onNotify(`Remove material failed: ${(err as Error).message}`);
    }
  };

  const handleDeleteColor = async (col: InventoryColorNode) => {
    if (
      !window.confirm(
        `Remove color '${col.process} → ${col.material} → ${col.color}' (${col.spool_count} unit${
          col.spool_count !== 1 ? "s" : ""
        }) from inventory?`
      )
    ) {
      return;
    }
    try {
      const res = await api.deleteColorGroup(col.process, col.material, col.color);
      await load();
      onNotify(res.message);
    } catch (err) {
      onNotify(`Remove color failed: ${(err as Error).message}`);
    }
  };

  const reorderMaterials = async (proc: ProcessType, fromMat: string, toMat: string) => {
    if (!tree || fromMat === toMat) return;
    const procNode = tree.processes.find((p) => p.process === proc);
    if (!procNode) return;
    const names = procNode.materials.map((m) => m.material);
    const fromIdx = names.indexOf(fromMat);
    const toIdx = names.indexOf(toMat);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const reordered = [...names];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);

    // Optimistic reorder in UI
    setTree((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        processes: prev.processes.map((p) => {
          if (p.process !== proc) return p;
          const byName = new Map(p.materials.map((m) => [m.material, m]));
          return {
            ...p,
            materials: reordered.map((n) => byName.get(n)!).filter(Boolean),
          };
        }),
      };
    });

    try {
      await api.saveMaterialOrder(proc, reordered);
      onNotify(`Saved ${proc} material order`);
    } catch (err) {
      onNotify(`Order save failed: ${(err as Error).message}`);
      await load();
    }
  };

  const nudgeMaterial = (proc: ProcessType, materials: InventoryMaterialNode[], idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= materials.length) return;
    reorderMaterials(proc, materials[idx].material, materials[target].material);
  };

  const handleSendReorderEmail = async (groupKeys?: string[]) => {
    setEmailBusy(true);
    try {
      const res = await api.sendLowStockAlerts({ force: true, group_keys: groupKeys });
      await load();
      onNotify(res.message);
    } catch (err) {
      onNotify(`Email alert failed: ${(err as Error).message}`);
    } finally {
      setEmailBusy(false);
    }
  };

  const handleSendTestEmail = async () => {
    setEmailBusy(true);
    try {
      const res = await api.sendTestLowStockEmail();
      onNotify(res.message);
    } catch (err) {
      onNotify(`Test email failed: ${(err as Error).message}`);
    } finally {
      setEmailBusy(false);
    }
  };

  const setAllExpanded = (expand: boolean) => {
    if (!tree) return;
    const pMap: Record<string, boolean> = {};
    const mMap: Record<string, boolean> = {};
    const cMap: Record<string, boolean> = {};
    for (const proc of tree.processes) {
      pMap[proc.process] = !expand;
      for (const mat of proc.materials) {
        mMap[`${proc.process}|${mat.material}`] = !expand;
        for (const col of mat.colors) {
          cMap[col.group_key] = expand;
        }
      }
    }
    setCollapsedProcesses(pMap);
    setCollapsedMaterials(mMap);
    setExpandedColors(cMap);
  };

  if (!tree) {
    return <div className="text-sm text-neutral-400">Loading material inventory...</div>;
  }

  const q = search.trim().toLowerCase();
  const activeFacetCount = [
    brandFilter,
    materialFilter,
    colorFilter,
    stateFilter,
    shipmentFilter,
    locationFilter,
    q,
  ].filter(Boolean).length;

  const clearAllFilters = () => {
    setFilter("ALL");
    setSearch("");
    setBrandFilter("");
    setMaterialFilter("");
    setColorFilter("");
    setStateFilter("");
    setShipmentFilter("");
    setLocationFilter("");
  };

  const spoolMatchesFacets = (s: Spool): boolean => {
    if (brandFilter && (s.brand || "").toLowerCase() !== brandFilter.toLowerCase()) return false;
    if (shipmentFilter && (s.shipment_type || "").toLowerCase() !== shipmentFilter.toLowerCase()) return false;
    if (locationFilter && (s.location || "").toLowerCase() !== locationFilter.toLowerCase()) return false;
    if (stateFilter) {
      if (stateFilter === "expiring") {
        if (!s.expiring_soon && !s.expired) return false;
      } else if ((s.container_state || "sealed") !== stateFilter) {
        return false;
      }
    }
    return true;
  };

  const filteredProcesses = tree.processes
    .filter((proc) => filter === "ALL" || filter === "LOW" || proc.process === filter)
    .map((proc) => {
      const mats = proc.materials
        .filter((mat) => !materialFilter || mat.material.toLowerCase() === materialFilter.toLowerCase())
        .map((mat) => {
          const cols = mat.colors
            .filter((col) => {
              if (filter === "LOW" && !col.low_stock) return false;
              if (colorFilter && col.color.toLowerCase() !== colorFilter.toLowerCase()) return false;
              const matchingSpools = col.spools.filter(spoolMatchesFacets);
              if (matchingSpools.length === 0) return false;
              if (!q) return true;
              return (
                col.material.toLowerCase().includes(q) ||
                col.color.toLowerCase().includes(q) ||
                col.process.toLowerCase().includes(q) ||
                matchingSpools.some(
                  (s) =>
                    s.name.toLowerCase().includes(q) ||
                    s.brand.toLowerCase().includes(q) ||
                    (s.material_label || "").toLowerCase().includes(q) ||
                    (s.barcode || "").toLowerCase().includes(q) ||
                    (s.shipment_type || "").toLowerCase().includes(q) ||
                    (s.container_type || "").toLowerCase().includes(q) ||
                    (s.assigned_printer_name || "").toLowerCase().includes(q)
                )
              );
            })
            .map((col) => ({
              ...col,
              spools: col.spools.filter(spoolMatchesFacets),
            }));
          return { ...mat, colors: cols };
        })
        .filter((mat) => mat.colors.length > 0);
      return { ...proc, materials: mats };
    });

  const avail = tree.available_filters || {
    brands: [],
    materials: [],
    colors: [],
    locations: [],
    shipment_types: [],
    container_types: [],
  };

  const ep = tree.email_pipeline;
  const lowCount = tree.summary.low_stock_group_count;
  const fdmProc = tree.processes.find((p) => p.process === "FDM");
  const slaProc = tree.processes.find((p) => p.process === "SLA");

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-[#1677FF]" /> Centralized Material Inventory
          </h2>
          <p className="text-xs text-neutral-400">
            <strong className="text-neutral-200">Process → Material → Color</strong> — drag material headers to rearrange order, track remaining stock with live pie charts, and auto-email low-stock reorders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLibrary(true)}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#272727] hover:bg-[#343434] text-[#13C2C2] border border-[#383838] flex items-center gap-1.5"
          >
            <BookOpen className="w-4 h-4" /> Material & Color Library ({library.materials.length}/{library.colors.length})
          </button>
          <button
            onClick={() => openAddForm({ process: "FDM", material: "", hint: "Add New Material / Color" })}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Add Material / Color
          </button>
        </div>
      </div>

      {showLibrary && (
        <MaterialLibraryModal
          library={library}
          onChanged={load}
          onClose={() => setShowLibrary(false)}
          onNotify={onNotify}
        />
      )}

      {/* CENTRALIZED INVENTORY SUMMARY DASHBOARD */}
      <div className="ms-panel">
        <div className="ms-panel-header">
          <span className="flex items-center gap-2">
            <PieChart className="w-4 h-4 text-[#1677FF]" /> Centralized Stock Overview
          </span>
          <span className="text-[11px] font-mono text-neutral-400 normal-case tracking-normal">
            {tree.summary.total_materials} materials • {tree.summary.total_color_groups} colors •{" "}
            {tree.summary.total_spools} spools/bottles
          </span>
        </div>

        <div className="p-4 space-y-4">
          {/* KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#161616] border border-[#2C2C2C] rounded-lg p-3">
              <div className="text-[11px] text-neutral-400 flex items-center gap-1">
                <DollarSign className="w-3.5 h-3.5 text-emerald-400" /> Total Stock Value
              </div>
              <div className="text-xl font-bold font-mono text-white mt-1">
                ${tree.summary.total_inventory_value.toFixed(2)}
              </div>
              <div className="text-[10px] font-mono text-neutral-500 mt-0.5">
                FDM ${tree.summary.fdm_value.toFixed(0)} • SLA ${tree.summary.sla_value.toFixed(0)}
              </div>
            </div>
            <div className="bg-[#161616] border border-[#2C2C2C] rounded-lg p-3">
              <div className="text-[11px] text-neutral-400">FDM Filament Rolls</div>
              <div className="text-xl font-bold font-mono text-[#69B1FF] mt-1">
                {(tree.summary.fdm_total_remaining / 1000).toFixed(2)}{" "}
                <span className="text-xs font-normal text-neutral-400">
                  kg ({tree.summary.fdm_pct_remaining}%)
                </span>
              </div>
              <div className="text-[10px] font-mono text-neutral-400 mt-0.5">
                <span className="text-emerald-400">{tree.summary.fdm_sealed_rolls} sealed</span> •{" "}
                <span className="text-sky-300">{tree.summary.fdm_open_rolls} open/loaded</span>
              </div>
            </div>
            <div className="bg-[#161616] border border-[#2C2C2C] rounded-lg p-3">
              <div className="text-[11px] text-neutral-400">Formlabs SLA Cartridges</div>
              <div className="text-xl font-bold font-mono text-purple-300 mt-1">
                {(tree.summary.sla_total_remaining / 1000).toFixed(2)}{" "}
                <span className="text-xs font-normal text-neutral-400">
                  L ({tree.summary.sla_pct_remaining}%)
                </span>
              </div>
              <div className="text-[10px] font-mono text-neutral-400 mt-0.5">
                <span className="text-emerald-400">{tree.summary.sla_sealed_cartridges} sealed</span> •{" "}
                <span className="text-purple-300">{tree.summary.sla_open_cartridges} active</span>
                {(tree.summary.expiring_soon_count > 0 || tree.summary.expired_count > 0) && (
                  <span className="text-rose-400 ml-1">
                    • {tree.summary.expired_count + tree.summary.expiring_soon_count} exp
                  </span>
                )}
              </div>
            </div>
            <div
              className={`rounded-lg p-3 border ${
                lowCount > 0
                  ? "bg-amber-500/10 border-amber-500/40"
                  : "bg-[#161616] border-[#2C2C2C]"
              }`}
            >
              <div className="text-[11px] text-neutral-400">Low-Stock Alerts</div>
              <div
                className={`text-xl font-bold font-mono mt-1 ${
                  lowCount > 0 ? "text-amber-300" : "text-emerald-400"
                }`}
              >
                {lowCount}{" "}
                <span className="text-xs font-normal text-neutral-400">
                  color{lowCount !== 1 ? "s" : ""}
                </span>
              </div>
              <div className="text-[10px] font-mono text-neutral-400 mt-0.5">
                {lowCount > 0
                  ? `Est. Reorder $${tree.summary.estimated_total_reorder_cost.toFixed(2)}`
                  : "All thresholds healthy"}
              </div>
            </div>
          </div>

          {/* Side-by-side Centralized FDM & SLA Pie Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {[
              { node: fdmProc, accent: "text-[#69B1FF]", title: "FDM Filament Share by Material" },
              { node: slaProc, accent: "text-purple-300", title: "SLA Resin Share by Material" },
            ].map(({ node, accent, title }) => {
              if (!node) return null;
              const slices = node.materials.map((m, idx) => ({
                label: m.material,
                value: m.total_remaining,
                color: MATERIAL_PALETTE[idx % MATERIAL_PALETTE.length],
                unit: node.unit,
              }));
              const used = Math.max(0, node.total_initial - node.total_remaining);
              return (
                <div
                  key={node.process}
                  className="bg-[#161616] border border-[#2C2C2C] rounded-lg p-3.5 flex flex-col sm:flex-row items-center gap-4"
                >
                  <MultiSlicePieChart
                    slices={slices}
                    emptyValue={used}
                    centerTop={`${node.pct_remaining}%`}
                    centerBottom={`${node.total_remaining}${node.unit}`}
                    size={112}
                    strokeWidth={14}
                  />
                  <div className="flex-1 min-w-0 w-full space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-bold uppercase tracking-wider ${accent}`}>
                        {title}
                      </span>
                      <span className="text-[11px] font-mono text-neutral-400">
                        ${node.estimated_value.toFixed(0)} value
                      </span>
                    </div>
                    {slices.length === 0 ? (
                      <div className="text-xs text-neutral-500">No {node.process} materials in stock.</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                        {slices.map((sl) => (
                          <div key={sl.label} className="flex items-center justify-between gap-1.5 min-w-0">
                            <span className="flex items-center gap-1.5 truncate text-neutral-200">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: sl.color }}
                              />
                              <span className="truncate">{sl.label}</span>
                            </span>
                            <span className="font-mono text-neutral-400 shrink-0">
                              {sl.value}
                              {sl.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* BARCODE RECEIVING TERMINAL (HID Scanner + Webcam + Scan-to-Assign + MAT-YYYY_MM_DD-BRAND-TYPE Labels) */}
      <BarcodeTerminalPanel
        printers={printers}
        library={library}
        onOpenLibrary={() => setShowLibrary(true)}
        onReceived={load}
        onNotify={onNotify}
      />

      {/* Low-Stock Email Pipeline Banner */}
      <div className={`ms-panel border ${lowCount > 0 ? "border-amber-500/50" : "border-[#2F2F2F]"}`}>
        <div className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`p-2 rounded-lg shrink-0 ${
                lowCount > 0
                  ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                  : "bg-[#1677FF]/15 text-[#69B1FF] border border-[#1677FF]/30"
              }`}
            >
              <Mail className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-white">Low-Stock Reorder Email Pipeline</span>
                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                    ep.configured
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/40"
                  }`}
                >
                  {ep.configured ? "SMTP READY" : "SMTP PASSWORD NEEDED IN SETTINGS"}
                </span>
                {lowCount > 0 ? (
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-500/40 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> {lowCount} LOW COLOR{lowCount > 1 ? "S" : ""} • EST. $
                    {tree.summary.estimated_total_reorder_cost.toFixed(2)}
                  </span>
                ) : (
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> ALL STOCK HEALTHY
                  </span>
                )}
              </div>
              <p className="text-xs text-neutral-400 mt-1">
                Alerts go to <strong className="text-[#69B1FF] font-mono">{ep.recipient}</strong> via{" "}
                <span className="font-mono text-neutral-300">
                  {ep.smtp_host}:{ep.smtp_port}
                </span>{" "}
                ({ep.enabled ? `auto-alert on, ${ep.cooldown_hours}h cooldown` : "auto-alert paused"}).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={emailBusy || lowCount === 0}
              onClick={() => handleSendReorderEmail()}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-neutral-950 flex items-center gap-1.5 disabled:opacity-40"
            >
              <Send className="w-3.5 h-3.5" /> Email Reorder List ({lowCount})
            </button>
            <button
              type="button"
              disabled={emailBusy}
              onClick={handleSendTestEmail}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#272727] hover:bg-[#343434] text-neutral-200 border border-[#3A3A3A] flex items-center gap-1.5 disabled:opacity-40"
            >
              <Mail className="w-3.5 h-3.5" /> Test Email
            </button>
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1C1C1C] hover:bg-[#2A2A2A] text-neutral-300 border border-[#343434] flex items-center gap-1.5"
            >
              <History className="w-3.5 h-3.5" /> Log ({tree.alert_history.length})
            </button>
          </div>
        </div>

        {showHistory && (
          <div className="border-t border-[#2E2E2E] bg-[#161616] p-3.5 space-y-2">
            <div className="text-[11px] font-mono uppercase text-neutral-400">
              Recent Low-Stock Email Alerts
            </div>
            {tree.alert_history.length === 0 ? (
              <div className="text-xs text-neutral-500">No reorder alerts have been triggered yet.</div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {tree.alert_history.map((a) => (
                  <div
                    key={`${a.group_key}-${a.sent_at}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#1E1E1E] border border-[#2E2E2E] rounded px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded uppercase ${
                          a.status === "sent"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {a.status}
                      </span>
                      <span className="font-semibold text-white">
                        {a.process} → {a.material} → {a.color}
                      </span>
                      <span className="font-mono text-amber-300">
                        {a.remaining_amount}/{a.threshold_amount} {a.unit}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-400 font-mono truncate max-w-md">
                      {a.detail} • {new Date(a.sent_at).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add Material / Color / Spool Form */}
      {showAdd && (
        <form onSubmit={handleCreate} className="ms-panel border-[#1677FF]/50 overflow-hidden">
          <div className="ms-panel-header">
            <span className="flex items-center gap-2 text-white normal-case tracking-normal font-semibold">
              <Plus className="w-4 h-4 text-[#1677FF]" /> {addModeHint}
            </span>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="text-xs text-neutral-400">1. Process Type</label>
              <select
                value={process}
                onChange={(e) => {
                  const nextP = e.target.value as ProcessType;
                  setProcess(nextP);
                  setBrand(nextP === "SLA" ? "Formlabs" : "Bambu Lab");
                  setCost(nextP === "SLA" ? 149 : 24);
                  setContainerType(nextP === "SLA" ? "1L Cartridge" : "1kg Roll");
                  setAmount(1000);
                }}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="FDM">FDM Filament Roll (g)</option>
                <option value="SLA">SLA Resin Cartridge / Jug (mL)</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-neutral-400 flex items-center justify-between">
                <span>2. Material Type</span>
                <button
                  type="button"
                  onClick={() => setShowLibrary(true)}
                  className="text-[10px] text-[#69B1FF] hover:underline"
                >
                  + Edit Library
                </button>
              </label>
              <select
                required
                value={material}
                onChange={(e) => {
                  const chosen = e.target.value;
                  setMaterial(chosen);
                  const meta = library.materials.find(
                    (m) => m.process === process && m.name.toLowerCase() === chosen.toLowerCase()
                  );
                  if (meta) {
                    setBrand(meta.default_brand);
                    setCost(meta.default_cost);
                  }
                }}
                className="mt-1 w-full bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {library.materials
                  .filter((m) => m.process === process)
                  .map((m) => (
                    <option key={m.id} value={m.name}>
                      {m.name} ({m.default_brand})
                    </option>
                  ))}
                {material &&
                  !library.materials.some(
                    (m) => m.process === process && m.name.toLowerCase() === material.toLowerCase()
                  ) && <option value={material}>{material}</option>}
              </select>
            </div>
            <div>
              <label className="text-xs text-neutral-400 flex items-center justify-between">
                <span>3. Color</span>
                <button
                  type="button"
                  onClick={() => setShowLibrary(true)}
                  className="text-[10px] text-[#13C2C2] hover:underline"
                >
                  + Colors
                </button>
              </label>
              <div className="mt-1 flex items-center gap-1.5">
                <span
                  className="w-6 h-6 rounded-full border border-white/30 shrink-0"
                  style={{ backgroundColor: libHexForColor(color) }}
                />
                <select
                  required
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="flex-1 bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  {library.colors
                    .filter((c) => c.processes === "ALL" || c.processes === process)
                    .map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  {color &&
                    !library.colors.some((c) => c.name.toLowerCase() === color.toLowerCase()) && (
                      <option value={color}>{color}</option>
                    )}
                </select>
              </div>
            </div>
            <div>
              <label className="text-xs text-neutral-400">Spool / Bottle Label (optional)</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`${brand} ${material || "Material"} ${color || "Color"}`}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-xs text-neutral-400">Brand</label>
              <input
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-xs text-neutral-400">
                {process === "SLA" ? "Cartridge / Jug Format" : "Roll Size Preset"}
              </label>
              <select
                value={containerType}
                onChange={(e) => {
                  const v = e.target.value;
                  setContainerType(v);
                  if (v === "250g Roll") setAmount(250);
                  else if (v === "500g Roll") setAmount(500);
                  else if (v === "1kg Roll" || v === "1L Cartridge") setAmount(1000);
                  else if (v === "2kg Roll") setAmount(2000);
                  else if (v === "5kg Roll" || v === "5L Bulk Jug") setAmount(5000);
                }}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {process === "SLA" ? (
                  <>
                    <option value="1L Cartridge">1L Smart Cartridge (1000mL)</option>
                    <option value="5L Bulk Jug">5L Bulk Pumping System (5000mL)</option>
                  </>
                ) : (
                  <>
                    <option value="250g Roll">250g Sample Roll</option>
                    <option value="500g Roll">500g Roll</option>
                    <option value="1kg Roll">1kg Standard Roll (1000g)</option>
                    <option value="2kg Roll">2kg Bulk Roll (2000g)</option>
                    <option value="5kg Roll">5kg Production Roll (5000g)</option>
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="text-xs text-neutral-400">Roll / Cartridge State</label>
              <select
                value={containerState}
                onChange={(e) => setContainerState(e.target.value)}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="sealed">Sealed (Unopened)</option>
                <option value="opened">Opened (Partial / Dry Box)</option>
                <option value="loaded">Loaded on Printer</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-neutral-400">Amount ({process === "SLA" ? "mL" : "g"})</label>
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div>
              <label className="text-xs text-neutral-400">
                Low-Stock Alert Threshold ({process === "SLA" ? "mL" : "g"})
              </label>
              <input
                type="number"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div>
              <label className="text-xs text-neutral-400">
                Min Sealed {process === "SLA" ? "Cartridges" : "Rolls"} Alert (0 = off)
              </label>
              <input
                type="number"
                min={0}
                value={minSealedRolls}
                onChange={(e) => setMinSealedRolls(Math.max(0, Number(e.target.value) || 0))}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
              />
            </div>
            {process === "SLA" && (
              <div>
                <label className="text-xs text-neutral-400">
                  Production Date (auto +24 mo Formlabs expiry)
                </label>
                <input
                  type="date"
                  value={productionDate}
                  onChange={(e) => setProductionDate(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
            )}
            <div>
              <label className="text-xs text-neutral-400">Cost ($ / spool or 1L)</label>
              <input
                type="number"
                value={cost}
                onChange={(e) => setCost(Number(e.target.value))}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div>
              <label className="text-xs text-neutral-400">Storage Location</label>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-xs text-neutral-400">Assigned Printer</label>
              <select
                value={assignedPrinterId}
                onChange={(e) => setAssignedPrinterId(e.target.value)}
                className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="">In Storage ({location})</option>
                {printers
                  .filter((p) => p.process === process)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="sm:col-span-2 flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-3 py-1.5 text-xs rounded-lg bg-[#272727] text-neutral-300 border border-[#383838]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white"
              >
                Save to Inventory
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Multi-Facet Search & Filter Toolbar */}
      <div className="ms-panel p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["ALL", `All (${tree.summary.total_color_groups} colors)`],
                ["FDM", `FDM Rolls (${fdmProc?.material_count || 0} types)`],
                ["SLA", `SLA Resins (${slaProc?.material_count || 0} types)`],
                ["LOW", `Low Stock (${lowCount})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  filter === k
                    ? "bg-[#1677FF]/20 text-[#69B1FF] border-[#1677FF]/50"
                    : "bg-[#1A1A1A] text-neutral-400 border-[#303030] hover:text-white"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAllExpanded(false)}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-[#1E1E1E] hover:bg-[#2A2A2A] text-neutral-300 border border-[#323232] flex items-center gap-1"
            >
              <ChevronsDownUp className="w-3.5 h-3.5" /> Collapse
            </button>
            <button
              type="button"
              onClick={() => setAllExpanded(true)}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-[#1E1E1E] hover:bg-[#2A2A2A] text-neutral-300 border border-[#323232] flex items-center gap-1"
            >
              <ChevronsUpDown className="w-3.5 h-3.5" /> Expand
            </button>
          </div>
        </div>

        {/* Faceted Dropdown Filters: Search, Brand, Material Type, Color, State, Shipment, Location */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 items-center">
          <div className="relative col-span-2 sm:col-span-3 lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search brand, filament, color, MAT-label, SKU..."
              className="w-full pl-8 pr-3 py-1.5 bg-[#141414] border border-[#323232] focus:border-[#1677FF] outline-none rounded-lg text-xs text-white"
            />
          </div>
          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            className="bg-[#141414] border border-[#323232] focus:border-[#1677FF] outline-none rounded-lg px-2 py-1.5 text-xs text-neutral-200"
          >
            <option value="">All Brands ({avail.brands.length})</option>
            {avail.brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <select
            value={materialFilter}
            onChange={(e) => setMaterialFilter(e.target.value)}
            className="bg-[#141414] border border-[#323232] focus:border-[#1677FF] outline-none rounded-lg px-2 py-1.5 text-xs text-neutral-200"
          >
            <option value="">All Filament / Resin ({avail.materials.length})</option>
            {avail.materials.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <select
            value={colorFilter}
            onChange={(e) => setColorFilter(e.target.value)}
            className="bg-[#141414] border border-[#323232] focus:border-[#1677FF] outline-none rounded-lg px-2 py-1.5 text-xs text-neutral-200"
          >
            <option value="">All Colors ({avail.colors.length})</option>
            {avail.colors.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="bg-[#141414] border border-[#323232] focus:border-[#1677FF] outline-none rounded-lg px-2 py-1.5 text-xs text-neutral-200"
          >
            <option value="">All Roll / Tank States</option>
            <option value="sealed">Sealed (Unopened)</option>
            <option value="opened">Opened (Partial)</option>
            <option value="loaded">Loaded on Printer</option>
            <option value="empty">Empty</option>
            <option value="expiring">Expiring / Expired Resin</option>
          </select>
          <div className="flex items-center gap-1.5">
            <select
              value={shipmentFilter || locationFilter ? (shipmentFilter ? `ship:${shipmentFilter}` : `loc:${locationFilter}`) : ""}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) {
                  setShipmentFilter("");
                  setLocationFilter("");
                } else if (v.startsWith("ship:")) {
                  setShipmentFilter(v.slice(5));
                  setLocationFilter("");
                } else if (v.startsWith("loc:")) {
                  setLocationFilter(v.slice(4));
                  setShipmentFilter("");
                }
              }}
              className="flex-1 min-w-0 bg-[#141414] border border-[#323232] focus:border-[#1677FF] outline-none rounded-lg px-2 py-1.5 text-xs text-neutral-200"
            >
              <option value="">Shipment / Rack</option>
              {avail.shipment_types.length > 0 && (
                <optgroup label="Shipment Type">
                  {avail.shipment_types.map((s) => (
                    <option key={`ship:${s}`} value={`ship:${s}`}>
                      Shipment: {s}
                    </option>
                  ))}
                </optgroup>
              )}
              {avail.locations.length > 0 && (
                <optgroup label="Storage Location">
                  {avail.locations.map((loc) => (
                    <option key={`loc:${loc}`} value={`loc:${loc}`}>
                      Rack: {loc}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {(activeFacetCount > 0 || filter !== "ALL") && (
              <button
                type="button"
                onClick={clearAllFilters}
                title="Clear all filters"
                className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
        {activeFacetCount > 0 && (
          <div className="flex items-center gap-2 text-[11px] font-mono text-[#69B1FF]">
            <Filter className="w-3 h-3" />
            <span>
              Filtering by {activeFacetCount} active criteria —{" "}
              <button type="button" onClick={clearAllFilters} className="underline hover:text-white">
                reset all
              </button>
            </span>
          </div>
        )}
      </div>

      {/* 3-Level Tree: Level 1 (Process) -> Level 2 (Draggable Material) -> Level 3 (Color with Pie Chart) */}
      <div className="space-y-4">
        {filteredProcesses.map((proc) => {
          const procCollapsed = Boolean(collapsedProcesses[proc.process]);
          const isSla = proc.process === "SLA";
          return (
            <div key={proc.process} className="ms-panel">
              {/* LEVEL 1: PROCESS HEADER (click full bar to collapse) */}
              <div
                onClick={() =>
                  setCollapsedProcesses((prev) => ({
                    ...prev,
                    [proc.process]: !prev[proc.process],
                  }))
                }
                className="w-full ms-panel-header cursor-pointer hover:bg-[#2E2E2E] transition-colors select-none"
              >
                <span className="flex items-center gap-2.5">
                  {procCollapsed ? (
                    <ChevronRight className="w-4 h-4 text-neutral-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-neutral-400" />
                  )}
                  <span
                    className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                      isSla
                        ? "bg-purple-500/20 text-purple-300 border-purple-500/40"
                        : "bg-[#1677FF]/20 text-[#69B1FF] border-[#1677FF]/40"
                    }`}
                  >
                    {proc.process}
                  </span>
                  <span className="text-sm font-bold text-white normal-case tracking-normal">
                    {proc.label}
                  </span>
                  <span className="text-xs font-mono text-neutral-400 normal-case tracking-normal hidden sm:inline">
                    {proc.material_count} materials • {proc.color_count} colors
                  </span>
                </span>
                <div
                  className="flex items-center gap-2.5 font-mono text-xs normal-case tracking-normal"
                  onClick={(e) => e.stopPropagation()}
                >
                  {proc.low_stock_count > 0 && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                      {proc.low_stock_count} LOW
                    </span>
                  )}
                  <span className="text-[#13C2C2] font-bold">
                    {proc.total_remaining} {proc.unit}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      openAddForm({
                        process: proc.process,
                        material: "",
                        hint: `Add New ${proc.process} Material`,
                      })
                    }
                    className="px-2.5 py-1 rounded bg-[#1677FF]/20 hover:bg-[#1677FF] text-[#69B1FF] hover:text-white border border-[#1677FF]/40 text-[11px] font-sans font-semibold flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3 h-3" /> Add Material
                  </button>
                </div>
              </div>

              {!procCollapsed && (
                <div className="p-4 space-y-3">
                  {proc.materials.length === 0 ? (
                    <div className="text-xs text-neutral-500 py-2">
                      No matching {proc.process} materials found.
                    </div>
                  ) : (
                    proc.materials.map((mat, matIdx) => {
                      const matKey = `${proc.process}|${mat.material}`;
                      const matCollapsed = Boolean(collapsedMaterials[matKey]);
                      const isDragOver = dragOverKey === matKey;
                      const matSlices = mat.colors.map((c) => ({
                        label: c.color,
                        value: c.total_remaining,
                        color: c.hex || colorToCss(c.color),
                        unit: mat.unit,
                      }));
                      const matEmpty = Math.max(0, mat.total_initial - mat.total_remaining);

                      return (
                        <div
                          key={matKey}
                          draggable
                          onDragStart={() => setDragMat({ process: proc.process, material: mat.material })}
                          onDragOver={(e) => {
                            if (dragMat && dragMat.process === proc.process) {
                              e.preventDefault();
                              setDragOverKey(matKey);
                            }
                          }}
                          onDragLeave={() => {
                            if (dragOverKey === matKey) setDragOverKey(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOverKey(null);
                            if (dragMat && dragMat.process === proc.process) {
                              reorderMaterials(proc.process, dragMat.material, mat.material);
                            }
                            setDragMat(null);
                          }}
                          onDragEnd={() => {
                            setDragMat(null);
                            setDragOverKey(null);
                          }}
                          className={`bg-[#171717] border rounded-lg overflow-hidden transition-all ${
                            isDragOver
                              ? "border-[#1677FF] ring-2 ring-[#1677FF]/40"
                              : "border-[#2C2C2C]"
                          }`}
                        >
                          {/* LEVEL 2: MATERIAL HEADER (click full bar to collapse, drag handle to reorder) */}
                          <div
                            onClick={() =>
                              setCollapsedMaterials((prev) => ({
                                ...prev,
                                [matKey]: !prev[matKey],
                              }))
                            }
                            className="w-full px-3.5 py-2.5 bg-[#202020] hover:bg-[#272727] border-b border-[#2C2C2C] flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                title="Drag to rearrange material order"
                                className="text-neutral-500 hover:text-neutral-200 cursor-grab active:cursor-grabbing shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <GripVertical className="w-4 h-4" />
                              </span>
                              {matCollapsed ? (
                                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0" />
                              )}
                              <span className="text-sm font-bold text-white truncate">{mat.material}</span>
                              <div className="flex items-center gap-1">
                                {mat.colors.map((c) => (
                                  <span
                                    key={c.group_key}
                                    title={`${c.color}: ${c.total_remaining}${c.unit}`}
                                    className="w-3 h-3 rounded-full border border-white/30"
                                    style={{ backgroundColor: c.hex || colorToCss(c.color) }}
                                  />
                                ))}
                              </div>
                              <span className="text-[11px] font-mono text-neutral-400">
                                {mat.colors.length} color{mat.colors.length !== 1 ? "s" : ""}
                              </span>
                            </div>

                            <div
                              className="flex flex-wrap items-center gap-2 text-xs font-mono"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {mat.low_stock_count > 0 && (
                                <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                                  {mat.low_stock_count} low
                                </span>
                              )}
                              <span className="text-neutral-200 font-semibold">
                                {mat.total_remaining} / {mat.total_initial} {mat.unit} ({mat.pct_remaining}%)
                              </span>
                              <div className="flex items-center gap-0.5 border-l border-[#333333] pl-2">
                                <button
                                  type="button"
                                  disabled={matIdx === 0}
                                  onClick={() => nudgeMaterial(proc.process, proc.materials, matIdx, -1)}
                                  title="Move material up"
                                  className="p-1 rounded hover:bg-[#333333] text-neutral-400 hover:text-white disabled:opacity-25"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={matIdx === proc.materials.length - 1}
                                  onClick={() => nudgeMaterial(proc.process, proc.materials, matIdx, 1)}
                                  title="Move material down"
                                  className="p-1 rounded hover:bg-[#333333] text-neutral-400 hover:text-white disabled:opacity-25"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  openAddForm({
                                    process: proc.process,
                                    material: mat.material,
                                    hint: `Add Color to ${proc.process} → ${mat.material}`,
                                  })
                                }
                                className="px-2 py-1 rounded bg-[#272727] hover:bg-[#1677FF] text-neutral-200 hover:text-white border border-[#383838] text-[11px] font-sans font-medium flex items-center gap-1 transition-colors"
                              >
                                <Plus className="w-3 h-3" /> Color
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteMaterial(proc.process, mat.material, mat.spool_count)}
                                title={`Remove entire ${mat.material} material`}
                                className="p-1 rounded hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* LEVEL 2 BODY: MATERIAL MULTI-COLOR PIE CHART + LEVEL 3 COLOR CARDS */}
                          {!matCollapsed && (
                            <div className="p-3.5 space-y-3.5">
                              {/* Material-Level Multi-Color Remaining Pie Chart */}
                              <div className="bg-[#141414] border border-[#282828] rounded-lg p-3 flex flex-col sm:flex-row items-center gap-4">
                                <MultiSlicePieChart
                                  slices={matSlices}
                                  emptyValue={matEmpty}
                                  centerTop={`${mat.pct_remaining}%`}
                                  centerBottom={`${mat.total_remaining}${mat.unit}`}
                                  size={88}
                                  strokeWidth={11}
                                />
                                <div className="flex-1 min-w-0 w-full space-y-1.5">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold text-neutral-200">
                                      {mat.material} Remaining Breakdown by Color
                                    </span>
                                    <span className="font-mono text-[11px] text-neutral-400">
                                      Est. Value ${mat.estimated_value.toFixed(2)}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-2">
                                    {mat.colors.map((c) => (
                                      <span
                                        key={c.group_key}
                                        className={`inline-flex items-center gap-1.5 text-[11px] font-mono px-2 py-0.5 rounded border ${
                                          c.low_stock
                                            ? "bg-amber-500/10 border-amber-500/40 text-amber-200"
                                            : "bg-[#1C1C1C] border-[#2E2E2E] text-neutral-200"
                                        }`}
                                      >
                                        <span
                                          className="w-2.5 h-2.5 rounded-full border border-white/30"
                                          style={{ backgroundColor: c.hex || colorToCss(c.color) }}
                                        />
                                        <span>{c.color}:</span>
                                        <strong>
                                          {c.total_remaining}
                                          {c.unit}
                                        </strong>
                                        <span className="text-neutral-400">({c.pct_remaining}%)</span>
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              </div>

                              {/* LEVEL 3: COLOR SUBDIVISION CARDS */}
                              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                {mat.colors.map((col) => {
                                  const spoolsOpen = Boolean(expandedColors[col.group_key]);
                                  const isEditingThresh = editingThresholdKey === col.group_key;
                                  return (
                                    <div
                                      key={col.group_key}
                                      className={`rounded-lg border bg-[#1C1C1C] p-3.5 space-y-3 ${
                                        col.low_stock ? "border-amber-500/60" : "border-[#2E2E2E]"
                                      }`}
                                    >
                                      {/* Color Header with Radial Remaining Pie Chart */}
                                      <div className="flex items-start justify-between gap-3">
                                        <div className="flex items-center gap-3 min-w-0">
                                          <ColorRemainingPie
                                            pct={col.pct_remaining}
                                            colorHex={col.hex || colorToCss(col.color)}
                                            lowStock={col.low_stock}
                                            size={62}
                                          />
                                          <div className="min-w-0 space-y-1">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <span className="text-sm font-bold text-white truncate">
                                                {col.color}
                                              </span>
                                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                                {col.sealed_count} sealed
                                              </span>
                                              {(col.opened_count > 0 || col.loaded_count > 0) && (
                                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1677FF]/15 text-[#69B1FF] border border-[#1677FF]/30">
                                                  {col.opened_count + col.loaded_count}{" "}
                                                  {col.loaded_count > 0 ? "active/loaded" : "open"}
                                                </span>
                                              )}
                                              {(col.expired_count > 0 || col.expiring_count > 0) && (
                                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40">
                                                  {col.expired_count > 0 ? "EXPIRED" : "EXPIRING"}
                                                </span>
                                              )}
                                            </div>
                                            <div
                                              className={`text-xs font-mono ${
                                                col.low_stock ? "text-amber-300 font-bold" : "text-neutral-200 font-semibold"
                                              }`}
                                            >
                                              {col.total_remaining} / {col.total_initial} {col.unit} left (~{col.effective_units}{" "}
                                              {isSla ? "cart." : "rolls"})
                                            </div>
                                            <div className="text-[11px] font-mono text-neutral-400">
                                              {isEditingThresh ? (
                                                <form
                                                  onSubmit={(e) => {
                                                    e.preventDefault();
                                                    handleSaveGroupThreshold(col);
                                                  }}
                                                  className="flex flex-wrap items-center gap-1 mt-0.5"
                                                >
                                                  <span className="text-[10px]">≤</span>
                                                  <input
                                                    type="number"
                                                    autoFocus
                                                    value={thresholdDraft}
                                                    onChange={(e) => setThresholdDraft(e.target.value)}
                                                    className="w-16 bg-[#121212] border border-[#1677FF] rounded px-1.5 py-0.5 text-[11px] text-white"
                                                  />
                                                  <span className="text-[10px]">{col.unit} | Min sealed:</span>
                                                  <input
                                                    type="number"
                                                    min={0}
                                                    value={minSealedDraft}
                                                    onChange={(e) => setMinSealedDraft(e.target.value)}
                                                    className="w-12 bg-[#121212] border border-[#1677FF] rounded px-1.5 py-0.5 text-[11px] text-white"
                                                  />
                                                  <button
                                                    type="submit"
                                                    className="px-1.5 py-0.5 rounded bg-[#1677FF] text-white text-[10px]"
                                                  >
                                                    Save
                                                  </button>
                                                </form>
                                              ) : (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setEditingThresholdKey(col.group_key);
                                                    setThresholdDraft(String(col.low_stock_threshold));
                                                    setMinSealedDraft(String(col.min_sealed_rolls || 0));
                                                  }}
                                                  title="Click to edit weight/volume & min sealed roll/cartridge alerts"
                                                  className="hover:text-[#69B1FF] underline decoration-dotted"
                                                >
                                                  Alert ≤ {col.low_stock_threshold}
                                                  {col.unit}
                                                  {col.min_sealed_rolls > 0
                                                    ? ` or < ${col.min_sealed_rolls} sealed`
                                                    : ""}{" "}
                                                  • ${col.estimated_value.toFixed(0)}
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        </div>

                                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                                          <div className="flex items-center gap-1">
                                            <button
                                              type="button"
                                              onClick={() => handleQuickRestockGroup(col)}
                                              title={`Add +1 full ${isSla ? "1L bottle" : "1kg spool"}`}
                                              className="px-2 py-1 rounded text-[11px] font-semibold bg-[#272727] hover:bg-[#1677FF] text-neutral-200 hover:text-white border border-[#383838] transition-colors"
                                            >
                                              +1 {isSla ? "1L" : "1kg"}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteColor(col)}
                                              title={`Remove ${col.material} ${col.color}`}
                                              className="p-1 rounded hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 transition-colors"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                          {col.low_stock && (
                                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
                                              <AlertTriangle className="w-3 h-3" /> ORDER MORE
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      {/* Low-Stock Reorder Suggestion + Email Button */}
                                      {col.low_stock && (
                                        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-500/10 border border-amber-500/30 rounded px-2.5 py-2 text-[11px]">
                                          <div className="text-amber-200">
                                            Suggested reorder:{" "}
                                            <strong>
                                              {col.recommended_order_units} {col.recommended_order_unit_label}
                                            </strong>{" "}
                                            (~${col.estimated_reorder_cost.toFixed(2)})
                                            {col.last_alert_sent_at && (
                                              <span className="block text-[10px] text-neutral-400 font-mono">
                                                Last alert ({col.last_alert_status}):{" "}
                                                {new Date(col.last_alert_sent_at).toLocaleString()}
                                              </span>
                                            )}
                                          </div>
                                          <button
                                            type="button"
                                            disabled={emailBusy}
                                            onClick={() => handleSendReorderEmail([col.group_key])}
                                            className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold flex items-center gap-1 shrink-0 disabled:opacity-40"
                                          >
                                            <Mail className="w-3 h-3" /> Email Order
                                          </button>
                                        </div>
                                      )}

                                      {/* Expand/Collapse Individual Spools / Bottles */}
                                      <div>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setExpandedColors((prev) => ({
                                              ...prev,
                                              [col.group_key]: !prev[col.group_key],
                                            }))
                                          }
                                          className="text-[11px] font-medium text-neutral-400 hover:text-white flex items-center gap-1"
                                        >
                                          {spoolsOpen ? (
                                            <ChevronDown className="w-3.5 h-3.5" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5" />
                                          )}
                                          {spoolsOpen ? "Hide" : "Manage"} {col.spool_count} individual{" "}
                                          {isSla ? "bottle" : "spool"}
                                          {col.spool_count !== 1 ? "s" : ""}
                                        </button>

                                        {spoolsOpen && (
                                          <div className="mt-2 space-y-2 border-t border-[#2A2A2A] pt-2.5">
                                            {col.spools.map((sp) => (
                                              <div
                                                key={sp.id}
                                                className="bg-[#141414] border border-[#292929] rounded p-2.5 space-y-2"
                                              >
                                                <div className="flex items-center justify-between gap-2 text-xs">
                                                  <div className="min-w-0">
                                                    <div className="font-semibold text-neutral-100 truncate flex flex-wrap items-center gap-1.5">
                                                      <span className="truncate font-mono">
                                                        {sp.material_label || sp.name}
                                                      </span>
                                                      <span
                                                        className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase border shrink-0 ${
                                                          sp.container_state === "sealed"
                                                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                                                            : sp.container_state === "loaded"
                                                            ? "bg-purple-500/20 text-purple-300 border-purple-500/40"
                                                            : sp.container_state === "empty"
                                                            ? "bg-neutral-700/50 text-neutral-400 border-neutral-600"
                                                            : "bg-sky-500/15 text-sky-300 border-sky-500/35"
                                                        }`}
                                                      >
                                                        {sp.container_state || "sealed"}
                                                      </span>
                                                      {sp.container_type && (
                                                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#242424] text-neutral-300 border border-[#343434] shrink-0">
                                                          {sp.container_type}
                                                        </span>
                                                      )}
                                                      {sp.shipment_type && (
                                                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#1677FF]/15 text-[#69B1FF] border border-[#1677FF]/30 shrink-0">
                                                          {sp.shipment_type}
                                                        </span>
                                                      )}
                                                      {(sp.expired || sp.expiring_soon) && (
                                                        <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 shrink-0">
                                                          {sp.expired ? `EXPIRED ${sp.expiry_date}` : `EXP ${sp.expiry_date}`}
                                                        </span>
                                                      )}
                                                    </div>
                                                    <div className="text-[10px] font-mono text-neutral-400">
                                                      {sp.brand} • {sp.assigned_printer_name || sp.location} • $
                                                      {sp.cost_per_unit}
                                                      {sp.received_date && (
                                                        <>
                                                          {" "}
                                                          • Rcvd {sp.received_date}
                                                          {sp.received_time ? ` ${sp.received_time}` : ""}
                                                        </>
                                                      )}
                                                      {sp.expiry_date && !sp.expired && !sp.expiring_soon && (
                                                        <> • Exp {sp.expiry_date}</>
                                                      )}
                                                      {sp.barcode && <> • SKU {sp.barcode}</>}
                                                    </div>
                                                  </div>
                                                  <div className="flex items-center gap-2 shrink-0">
                                                    <span className="font-mono font-bold text-neutral-200">
                                                      {sp.remaining_amount}
                                                      {sp.unit}
                                                    </span>
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        openPrintStickerWindow({
                                                          material_label:
                                                            sp.material_label ||
                                                            formatMaterialLabel(
                                                              sp.received_date || "",
                                                              sp.brand,
                                                              sp.material
                                                            ),
                                                          process: sp.process,
                                                          brand: sp.brand,
                                                          material: sp.material,
                                                          color: sp.color,
                                                          amount: sp.initial_amount,
                                                          unit: sp.unit,
                                                          received_date:
                                                            sp.received_date ||
                                                            new Date().toISOString().slice(0, 10),
                                                          received_time: sp.received_time || "",
                                                          shipment_type: sp.shipment_type || "Standard",
                                                          barcode: sp.barcode || "",
                                                        })
                                                      }
                                                      title="Print Code128 Sticker Label"
                                                      className="text-neutral-400 hover:text-[#69B1FF]"
                                                    >
                                                      <PrinterIcon className="w-3.5 h-3.5" />
                                                    </button>
                                                    <button
                                                      type="button"
                                                      onClick={() => handleDeleteSpool(sp.id)}
                                                      title="Remove spool"
                                                      className="text-neutral-500 hover:text-rose-400"
                                                    >
                                                      <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                  </div>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                  {[-100, -50, 250, 1000].map((d) => (
                                                    <button
                                                      key={d}
                                                      type="button"
                                                      onClick={() => adjustAmount(sp, d)}
                                                      className="flex-1 py-1 text-[10px] font-mono rounded bg-[#222222] hover:bg-[#303030] text-neutral-200 border border-[#323232]"
                                                    >
                                                      {d > 0 ? `+${d}` : d}
                                                      {sp.unit}
                                                    </button>
                                                  ))}
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      setSpoolState(
                                                        sp,
                                                        sp.container_state === "sealed" ? "opened" : "sealed"
                                                      )
                                                    }
                                                    className="px-2 py-1 text-[10px] font-mono rounded bg-[#1D1D1D] hover:bg-[#2E2E2E] text-[#69B1FF] border border-[#343434]"
                                                  >
                                                    {sp.container_state === "sealed" ? "Mark Open" : "Mark Sealed"}
                                                  </button>
                                                </div>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
