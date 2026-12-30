import React, { useEffect, useState } from "react";
import { ChevronsDownUp, ChevronsUpDown, QrCode } from "lucide-react";
import type { Job, Printer } from "../types";
import { PrinterCard } from "./PrinterCard";
import { PrinterQrModal } from "./PrinterQrModal";

interface Props {
  printers: Printer[];
  jobs: Job[];
  camTick: number;
  onOpenDetail: (printer: Printer) => void;
  onControl: (id: string, action: "pause" | "resume" | "cancel" | "bed_cleared") => void;
  onNotify: (msg: string) => void;
}

type FilterKey = "all" | "FDM" | "SLA" | "printing" | "idle" | "bed_clear_wait";

export const FleetOverview: React.FC<Props> = ({
  printers,
  jobs,
  camTick,
  onOpenDetail,
  onControl,
  onNotify,
}) => {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrInitialPrinterId, setQrInitialPrinterId] = useState<string | null>(null);
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem("additiv3_collapsed_cards");
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("additiv3_collapsed_cards", JSON.stringify(collapsedMap));
    } catch {
      /* ignore storage errors */
    }
  }, [collapsedMap]);

  const toggleCard = (id: string) =>
    setCollapsedMap((prev) => ({ ...prev, [id]: !prev[id] }));

  const setAllCollapsed = (val: boolean) => {
    const next: Record<string, boolean> = {};
    for (const p of printers) next[p.id] = val;
    setCollapsedMap(next);
  };

  const running = printers.filter((p) => p.status === "printing").length;
  const idle = printers.filter((p) => p.status === "idle").length;
  const bedWait = printers.filter((p) => p.status === "bed_clear_wait").length;
  const queued = jobs.filter((j) => ["queued", "pending_slice", "slicing"].includes(j.status)).length;
  const completed = jobs.filter((j) => j.status === "completed").length;

  const filtered = printers.filter((p) => {
    if (filter === "all") return true;
    if (filter === "FDM" || filter === "SLA") return p.process === filter;
    return p.status === filter;
  });

  const filterButtons: Array<{ key: FilterKey; label: string }> = [
    { key: "all", label: `All Fleet (${printers.length})` },
    { key: "FDM", label: `FDM (${printers.filter((p) => p.process === "FDM").length})` },
    { key: "SLA", label: `SLA (${printers.filter((p) => p.process === "SLA").length})` },
    { key: "printing", label: `Running (${running})` },
    { key: "idle", label: `Idle (${idle})` },
    { key: "bed_clear_wait", label: `Clear Bed (${bedWait})` },
  ];

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-xs text-slate-400">Running Now</div>
          <div className="text-2xl font-bold font-mono text-emerald-400 mt-1">
            {running} <span className="text-sm font-normal text-slate-500">/ {printers.length}</span>
          </div>
        </div>
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-xs text-slate-400">Idle & Ready</div>
          <div className="text-2xl font-bold font-mono text-sky-400 mt-1">{idle}</div>
        </div>
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-xs text-slate-400">Waiting Bed Clear</div>
          <div className="text-2xl font-bold font-mono text-amber-400 mt-1">{bedWait}</div>
        </div>
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-xs text-slate-400">Queued Orders</div>
          <div className="text-2xl font-bold font-mono text-indigo-400 mt-1">{queued}</div>
        </div>
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-3.5">
          <div className="text-xs text-slate-400">Completed Jobs</div>
          <div className="text-2xl font-bold font-mono text-slate-200 mt-1">{completed}</div>
        </div>
      </div>

      {/* Filters & Collapse Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {filterButtons.map((btn) => (
            <button
              key={btn.key}
              onClick={() => setFilter(btn.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                filter === btn.key
                  ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                  : "bg-surface-900 text-slate-400 border-slate-800 hover:text-white"
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setQrInitialPrinterId(null);
              setQrModalOpen(true);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#1677FF]/15 hover:bg-[#1677FF]/25 text-[#69B1FF] border border-[#1677FF]/40 flex items-center gap-1.5"
          >
            <QrCode className="w-3.5 h-3.5" /> Printer QRs (4×6)
          </button>
          <button
            type="button"
            onClick={() => setAllCollapsed(true)}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#1E1E1E] hover:bg-[#2A2A2A] text-neutral-300 border border-[#333333] flex items-center gap-1.5"
          >
            <ChevronsDownUp className="w-3.5 h-3.5" /> Collapse All
          </button>
          <button
            type="button"
            onClick={() => setAllCollapsed(false)}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#1E1E1E] hover:bg-[#2A2A2A] text-neutral-300 border border-[#333333] flex items-center gap-1.5"
          >
            <ChevronsUpDown className="w-3.5 h-3.5" /> Expand All
          </button>
        </div>
      </div>

      {/* 12-Printer Fleet Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4 items-start">
        {filtered.map((printer) => (
          <PrinterCard
            key={printer.id}
            printer={printer}
            camTick={camTick}
            collapsed={Boolean(collapsedMap[printer.id])}
            onToggleCollapse={() => toggleCard(printer.id)}
            onOpenDetail={onOpenDetail}
            onOpenQr={(p) => {
              setQrInitialPrinterId(p.id);
              setQrModalOpen(true);
            }}
            onControl={onControl}
            onNotify={onNotify}
          />
        ))}
      </div>

      {qrModalOpen && (
        <PrinterQrModal
          printers={printers}
          initialPrinterId={qrInitialPrinterId}
          onClose={() => setQrModalOpen(false)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
