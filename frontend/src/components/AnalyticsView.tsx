import React, { useEffect, useState } from "react";
import { BarChart3, CheckCircle2, Clock, Droplets, Layers } from "lucide-react";
import { api } from "../api";
import type { FarmAnalytics } from "../types";

interface Props {
  onNotify: (msg: string) => void;
}

export const AnalyticsView: React.FC<Props> = ({ onNotify }) => {
  const [data, setData] = useState<FarmAnalytics | null>(null);

  useEffect(() => {
    api
      .getAnalytics()
      .then(setData)
      .catch((err) => onNotify(`Analytics error: ${(err as Error).message}`));
  }, []);

  if (!data) {
    return <div className="text-sm text-slate-400">Loading farm analytics...</div>;
  }

  const { summary } = data;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-[#13C2C2]" /> Print Archive & Farm Analytics
        </h2>
        <p className="text-xs text-slate-400">
          Production throughput, success rates, print hours, and material usage across your 12-printer fleet.
        </p>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Success Rate
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-400 mt-1">
            {summary.success_rate_pct}%
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.completed_jobs} completed / {summary.failed_or_cancelled} failed
          </div>
        </div>

        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#1677FF]" /> Total Print Hours
          </div>
          <div className="text-2xl font-bold font-mono text-[#69B1FF] mt-1">
            {summary.total_print_hours}h
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{summary.total_jobs} total orders logged</div>
        </div>

        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-amber-400" /> FDM Filament Used
          </div>
          <div className="text-2xl font-bold font-mono text-white mt-1">
            {summary.total_fdm_grams} <span className="text-sm font-normal text-slate-400">g</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Across 10 Bambu & Qidi printers</div>
        </div>

        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Droplets className="w-3.5 h-3.5 text-[#13C2C2]" /> SLA Resin Used
          </div>
          <div className="text-2xl font-bold font-mono text-[#13C2C2] mt-1">
            {summary.total_sla_ml} <span className="text-sm font-normal text-slate-400">mL</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Across 2 Formlabs SLA printers</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Per-Printer Utilization */}
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-white">Output by Printer</h3>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {data.by_printer.map((p) => (
              <div
                key={p.printer_id}
                className="flex items-center justify-between text-xs bg-surface-950 border border-slate-800/80 rounded-lg px-3 py-2"
              >
                <div>
                  <div className="font-semibold text-white">{p.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {p.process} • {p.model}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-slate-200">
                    {p.completed_jobs} jobs • {p.print_hours}h
                  </div>
                  <div className="text-[11px] text-[#69B1FF]">
                    {p.material_used} {p.unit}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Recent Print History */}
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-white">Recent Print History</h3>
          {data.recent_history.length === 0 ? (
            <p className="text-xs text-slate-500">No print jobs recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {data.recent_history.map((j) => (
                <div
                  key={j.id}
                  className="flex items-center justify-between gap-2 text-xs bg-surface-950 border border-slate-800/80 rounded-lg px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">{j.part_name}</div>
                    <div className="text-[11px] text-slate-400">
                      {j.customer_name} • {j.material} ({j.color})
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                        j.status === "completed"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : j.status === "printing"
                          ? "bg-[#1677FF]/20 text-[#69B1FF]"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {j.status}
                    </span>
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                      {j.estimated_time_min}m • {j.estimated_material_amount}
                      {j.material_unit}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
