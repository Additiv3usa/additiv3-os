import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Flame,
  Maximize2,
  Pause,
  Play,
  QrCode,
  Settings2,
  Snowflake,
  Square,
  Thermometer,
  Trash2,
  Wind,
} from "lucide-react";
import { api, colorToCss } from "../api";
import type { Printer } from "../types";
import { CameraPlayer } from "./CameraPlayer";

interface Props {
  printer: Printer;
  camTick: number;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenDetail: (printer: Printer) => void;
  onOpenQr?: (printer: Printer) => void;
  onControl: (id: string, action: "pause" | "resume" | "cancel" | "bed_cleared") => void;
  onNotify: (msg: string) => void;
}

const STATUS_STYLES: Record<string, string> = {
  printing: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  idle: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  paused: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  bed_clear_wait: "bg-amber-500/20 text-amber-200 border-amber-400/50 animate-pulse",
  error: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  offline: "bg-slate-700/40 text-slate-400 border-slate-700",
};

const STATUS_LABELS: Record<string, string> = {
  printing: "RUNNING",
  idle: "IDLE",
  paused: "PAUSED",
  bed_clear_wait: "CLEAR BED",
  error: "ERROR",
  offline: "OFFLINE",
};

export const PrinterCard: React.FC<Props> = ({
  printer,
  camTick,
  collapsed = false,
  onToggleCollapse,
  onOpenDetail,
  onOpenQr,
  onControl,
  onNotify,
}) => {
  const isSla = printer.process === "SLA";
  const [editingTemp, setEditingTemp] = useState(false);
  const [nozInput, setNozInput] = useState(String(Math.round(printer.nozzle_target)));
  const [bedInput, setBedInput] = useState(String(Math.round(printer.bed_target)));
  const [chmInput, setChmInput] = useState(String(Math.round(printer.chamber_target)));
  const [tempBusy, setTempBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  const handleRemovePrinter = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (printer.status === "printing") {
      onNotify(`Cancel or finish the active print on '${printer.name}' before removing it.`);
      return;
    }
    if (!window.confirm(`Remove '${printer.name}' from your fleet? This cannot be undone.`)) {
      return;
    }
    setRemoving(true);
    try {
      const res = await api.deletePrinter(printer.id);
      onNotify(res.message);
    } catch (err) {
      onNotify(`Remove failed: ${(err as Error).message}`);
    } finally {
      setRemoving(false);
    }
  };

  const openTempEditor = () => {
    if (!editingTemp) {
      setNozInput(String(Math.round(printer.nozzle_target)));
      setBedInput(String(Math.round(printer.bed_target)));
      setChmInput(String(Math.round(printer.chamber_target)));
    }
    setEditingTemp((v) => !v);
  };

  const applyTemps = async (cooldown = false) => {
    setTempBusy(true);
    try {
      const payload = cooldown
        ? isSla
          ? { chamber_target: 0 }
          : { nozzle_target: 0, bed_target: 0, chamber_target: 0 }
        : isSla
        ? { chamber_target: Math.max(0, Math.min(80, Number(chmInput) || 0)) }
        : {
            nozzle_target: Math.max(0, Math.min(350, Number(nozInput) || 0)),
            bed_target: Math.max(0, Math.min(140, Number(bedInput) || 0)),
            chamber_target: Math.max(0, Math.min(80, Number(chmInput) || 0)),
          };
      const res = await api.setPrinterTemperatures(printer.id, payload);
      onNotify(res.message);
      setEditingTemp(false);
    } catch (err) {
      onNotify(`Temp update failed: ${(err as Error).message}`);
    } finally {
      setTempBusy(false);
    }
  };

  const statusCls = STATUS_STYLES[printer.status] || STATUS_STYLES.offline;
  const statusLabel = STATUS_LABELS[printer.status] || printer.status.toUpperCase();
  const telem = printer.telemetry || {};
  const hmsCount = telem.hms_errors?.length || 0;
  const hasLayers = Boolean(telem.total_layer_num && telem.total_layer_num > 0);

  return (
    <div className="ms-panel hover:border-[#424242] transition-all flex flex-col self-start">
      {/* Mainsail Card Header — click anywhere on bar to collapse/expand */}
      <div
        onClick={onToggleCollapse}
        role={onToggleCollapse ? "button" : undefined}
        tabIndex={onToggleCollapse ? 0 : undefined}
        onKeyDown={(e) => {
          if (onToggleCollapse && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onToggleCollapse();
          }
        }}
        title={onToggleCollapse ? (collapsed ? "Click bar to expand" : "Click bar to collapse") : undefined}
        className={`px-3.5 py-2.5 bg-[#272727] border-b border-[#323232] flex items-center justify-between gap-2 select-none ${
          onToggleCollapse ? "cursor-pointer hover:bg-[#2F2F2F] transition-colors" : ""
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {onToggleCollapse && (
            <span className="p-0.5 -ml-1 text-neutral-400 shrink-0">
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="text-sm font-semibold text-white truncate">{printer.name}</h3>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                  isSla
                    ? "bg-purple-500/20 text-purple-300 border border-purple-500/30"
                    : "bg-blue-500/20 text-blue-300 border border-blue-500/30"
                }`}
              >
                {printer.process}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
              <span>
                {printer.build_x_mm}×{printer.build_y_mm}×{printer.build_z_mm}mm
              </span>
              <span>•</span>
              <span className={printer.simulation_mode ? "text-amber-400/90" : "text-emerald-400"}>
                {printer.simulation_mode ? "SIM" : "LAN LIVE"}
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded-full border ${statusCls}`}>
            {statusLabel}
          </span>
          {onOpenQr && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenQr(printer);
              }}
              title={`Print QR code for ${printer.name}`}
              className="p-1 rounded hover:bg-[#1677FF]/20 text-neutral-400 hover:text-[#69B1FF] transition-colors"
            >
              <QrCode className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={removing}
            onClick={handleRemovePrinter}
            title={`Remove ${printer.name}`}
            className="p-1 rounded hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 transition-colors disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {collapsed ? (
        <div className="px-3.5 py-2.5 bg-[#1B1B1B] space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
            <div className="flex items-center gap-2.5 text-neutral-300 truncate">
              {!isSla && (
                <span className="flex items-center gap-1">
                  <Flame className="w-3 h-3 text-orange-400" />
                  {Math.round(printer.nozzle_temp)}°
                </span>
              )}
              {!isSla && (
                <span className="flex items-center gap-1">
                  <Thermometer className="w-3 h-3 text-rose-400" />
                  {Math.round(printer.bed_temp)}°
                </span>
              )}
              <span className="flex items-center gap-1">
                <Wind className="w-3 h-3 text-[#13C2C2]" />
                {Math.round(printer.chamber_temp)}°
              </span>
              <span className="flex items-center gap-1 truncate text-neutral-400">
                <span
                  className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
                  style={{ backgroundColor: colorToCss(printer.loaded_color) }}
                />
                <span className="truncate">{printer.loaded_material}</span>
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {hmsCount > 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40">
                  {hmsCount} HMS
                </span>
              )}
              {printer.status === "bed_clear_wait" && (
                <button
                  type="button"
                  onClick={() => onControl(printer.id, "bed_cleared")}
                  className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-sans font-semibold text-[10px]"
                >
                  Clear Bed
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenDetail(printer)}
                title="Open printer workspace"
                className="p-1 rounded bg-[#272727] hover:bg-[#363636] text-neutral-300 hover:text-white border border-[#383838]"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </div>
          </div>
          {(printer.status === "printing" || printer.status === "paused") && (
            <div className="flex items-center gap-2">
              <div className="flex-1 h-1.5 bg-[#121212] rounded-full overflow-hidden border border-[#2E2E2E]">
                <div
                  className={`h-full ${printer.status === "paused" ? "bg-amber-400" : "bg-[#1677FF]"}`}
                  style={{ width: `${Math.min(100, printer.progress_pct)}%` }}
                />
              </div>
              <span className="text-[10px] font-mono text-neutral-300 shrink-0">
                {Math.round(printer.progress_pct)}%
              </span>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Live Camera Preview */}
      <div
        onClick={() => onOpenDetail(printer)}
        className="relative aspect-[16/10] bg-surface-950 cursor-pointer group overflow-hidden"
      >
        <CameraPlayer printer={printer} camTick={camTick} />
        {hmsCount > 0 && (
          <span className="absolute top-2 right-2 z-10 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-rose-500/90 text-white flex items-center gap-1 shadow">
            <AlertTriangle className="w-3 h-3" /> {hmsCount} HMS
          </span>
        )}
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center pointer-events-none">
          <span className="opacity-0 group-hover:opacity-100 transition-opacity bg-surface-950/90 text-white text-xs px-2.5 py-1 rounded-md border border-slate-700 flex items-center gap-1.5">
            <Maximize2 className="w-3.5 h-3.5" /> Inspect & Control
          </span>
        </div>
      </div>

      {/* Body: Temps, Material, Progress */}
      <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between">
        {/* Temperatures (click any tile to quick-adjust targets) */}
        <div className="space-y-1.5">
          <div
            onClick={openTempEditor}
            title="Click to adjust Nozzle / Bed / Chamber targets"
            className="grid grid-cols-3 gap-1.5 cursor-pointer group"
          >
            <div className="bg-surface-950/80 border border-slate-800/80 group-hover:border-orange-500/40 rounded-lg px-2 py-1.5 transition-colors">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Flame className="w-3 h-3 text-orange-400" />{" "}
                {telem.is_dual_nozzle ? "Noz L/R" : "Nozzle"}
              </div>
              <div className="text-xs font-mono font-semibold text-white mt-0.5">
                {isSla ? (
                  <span className="text-slate-500">N/A</span>
                ) : telem.is_dual_nozzle && telem.nozzle2_temp != null ? (
                  <>
                    {printer.nozzle_temp.toFixed(0)}°
                    <span className="text-slate-500">/</span>
                    <span className="text-orange-300">{telem.nozzle2_temp.toFixed(0)}°</span>
                  </>
                ) : (
                  <>
                    {printer.nozzle_temp.toFixed(0)}°
                    <span className="text-orange-300/80 font-normal">/{printer.nozzle_target.toFixed(0)}°</span>
                  </>
                )}
              </div>
            </div>

            <div className="bg-surface-950/80 border border-slate-800/80 group-hover:border-rose-500/40 rounded-lg px-2 py-1.5 transition-colors">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Thermometer className="w-3 h-3 text-rose-400" /> Bed
              </div>
              <div className="text-xs font-mono font-semibold text-white mt-0.5">
                {isSla ? (
                  <span className="text-slate-500">N/A</span>
                ) : (
                  <>
                    {printer.bed_temp.toFixed(0)}°
                    <span className="text-rose-300/80 font-normal">/{printer.bed_target.toFixed(0)}°</span>
                  </>
                )}
              </div>
            </div>

            <div className="bg-surface-950/80 border border-slate-800/80 group-hover:border-sky-500/40 rounded-lg px-2 py-1.5 transition-colors">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Wind className="w-3 h-3 text-sky-400" /> {isSla ? "Tank" : "Chm"}
              </div>
              <div className="text-xs font-mono font-semibold text-white mt-0.5">
                {printer.chamber_temp.toFixed(0)}°
                <span className="text-sky-300/80 font-normal">/{printer.chamber_target.toFixed(0)}°</span>
              </div>
            </div>
          </div>

          {editingTemp && (
            <div className="bg-surface-950 border border-sky-500/40 rounded-lg p-2 space-y-2">
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="text-[10px] text-orange-300 block">Nozzle °C</label>
                  <input
                    type="number"
                    min={0}
                    max={350}
                    disabled={isSla}
                    value={isSla ? 0 : nozInput}
                    onChange={(e) => setNozInput(e.target.value)}
                    className="mt-0.5 w-full bg-surface-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white disabled:opacity-40"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-rose-300 block">Bed °C</label>
                  <input
                    type="number"
                    min={0}
                    max={140}
                    disabled={isSla}
                    value={isSla ? 0 : bedInput}
                    onChange={(e) => setBedInput(e.target.value)}
                    className="mt-0.5 w-full bg-surface-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white disabled:opacity-40"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-sky-300 block">{isSla ? "Tank °C" : "Chm °C"}</label>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    value={chmInput}
                    onChange={(e) => setChmInput(e.target.value)}
                    className="mt-0.5 w-full bg-surface-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  disabled={tempBusy}
                  onClick={() => applyTemps(false)}
                  className="flex-1 py-1 text-[11px] font-semibold rounded bg-sky-500 hover:bg-sky-400 text-slate-950 disabled:opacity-50"
                >
                  Set Temps
                </button>
                <button
                  disabled={tempBusy}
                  onClick={() => applyTemps(true)}
                  className="px-2 py-1 text-[11px] font-medium rounded bg-surface-800 hover:bg-slate-700 text-sky-300 border border-slate-700 flex items-center gap-1"
                  title="Turn off heaters (0°C)"
                >
                  <Snowflake className="w-3 h-3" /> Cool
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Loaded Material + AMS */}
        <div className="flex items-center justify-between gap-2 text-xs bg-surface-850/70 rounded-lg px-2.5 py-1.5 border border-slate-800/70">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-3 h-3 rounded-full border border-white/30 shrink-0"
              style={{ backgroundColor: colorToCss(printer.loaded_color) }}
            />
            <span className="font-medium text-slate-200 truncate">
              {printer.loaded_material}
            </span>
            <span className="text-slate-400 truncate">({printer.loaded_color})</span>
          </div>
          {printer.ams_slots.length > 0 && (
            <div className="flex items-center gap-1 shrink-0" title="AMS Loaded Slots">
              {printer.ams_slots.map((s) => (
                <span
                  key={s.slot}
                  className="w-2.5 h-2.5 rounded-sm border border-white/30"
                  style={{ backgroundColor: s.hex || colorToCss(s.color) }}
                  title={`Slot ${s.slot}: ${s.material} (${s.color})`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Active Job & Progress */}
        {printer.status === "printing" || printer.status === "paused" ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-200 font-medium truncate pr-2">
                {printer.current_job_name || telem.subtask_name || printer.current_job_id || "Active Job"}
              </span>
              <span className="font-mono text-emerald-400 shrink-0">
                {printer.progress_pct.toFixed(0)}% • {printer.eta_minutes}m
              </span>
            </div>
            {hasLayers && (
              <div className="text-[10px] font-mono text-neutral-400">
                Layer {telem.layer_num || 0} / {telem.total_layer_num}
              </div>
            )}
            <div className="h-2 bg-surface-950 rounded-full overflow-hidden border border-slate-800">
              <div
                className={`h-full transition-all duration-500 ${
                  printer.status === "paused" ? "bg-amber-400" : "bg-[#1677FF]"
                }`}
                style={{ width: `${Math.min(100, printer.progress_pct)}%` }}
              />
            </div>
          </div>
        ) : printer.status === "bed_clear_wait" ? (
          <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
            Print complete! Clear plate to auto-start next queued job.
          </div>
        ) : (
          <div className="text-xs text-slate-500">
            {printer.last_error ? (
              <span className="text-rose-400">{printer.last_error}</span>
            ) : (
              "Ready for automatic dispatch"
            )}
          </div>
        )}

        {/* Quick Controls */}
        <div className="flex items-center gap-1.5 pt-1">
          {printer.status === "printing" && (
            <>
              <button
                onClick={() => onControl(printer.id, "pause")}
                className="flex-1 py-1.5 text-xs font-medium rounded-lg bg-surface-800 hover:bg-surface-700 text-amber-300 border border-slate-700 flex items-center justify-center gap-1"
              >
                <Pause className="w-3.5 h-3.5" /> Pause
              </button>
              <button
                onClick={() => onControl(printer.id, "cancel")}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-surface-800 hover:bg-rose-500/20 text-rose-300 border border-slate-700 flex items-center justify-center"
                title="Cancel Print"
              >
                <Square className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          {printer.status === "paused" && (
            <>
              <button
                onClick={() => onControl(printer.id, "resume")}
                className="flex-1 py-1.5 text-xs font-medium rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 flex items-center justify-center gap-1"
              >
                <Play className="w-3.5 h-3.5" /> Resume
              </button>
              <button
                onClick={() => onControl(printer.id, "cancel")}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-surface-800 hover:bg-rose-500/20 text-rose-300 border border-slate-700"
                title="Cancel Print"
              >
                <Square className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          {printer.status === "bed_clear_wait" && (
            <button
              onClick={() => onControl(printer.id, "bed_cleared")}
              className="flex-1 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Bed Cleared — Next Job
            </button>
          )}
          <button
            onClick={() => onOpenDetail(printer)}
            className={`${
              printer.status === "idle" || printer.status === "offline" || printer.status === "error"
                ? "flex-1"
                : "px-2.5"
            } py-1.5 text-xs font-medium rounded-lg bg-surface-800 hover:bg-surface-700 text-slate-200 border border-slate-700 flex items-center justify-center gap-1.5`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            {(printer.status === "idle" || printer.status === "offline" || printer.status === "error") &&
              "Material & LAN"}
          </button>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
