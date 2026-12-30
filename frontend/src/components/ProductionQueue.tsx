import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUp,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  GripVertical,
  Play,
  Scissors,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, colorToCss } from "../api";
import type { ActivityEntry, Job, Printer, PrinterMatch, PriorityTier } from "../types";

interface Props {
  jobs: Job[];
  printers: Printer[];
  activity: ActivityEntry[];
  onNotify: (msg: string) => void;
}

const PRIO_BADGE: Record<string, string> = {
  urgent: "bg-rose-500/20 text-rose-300 border-rose-500/40",
  high: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  normal: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  low: "bg-slate-700/40 text-slate-400 border-slate-700",
};

export const ProductionQueue: React.FC<Props> = ({ jobs, printers, activity, onNotify }) => {
  const [dragId, setDragId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [matchesMap, setMatchesMap] = useState<Record<string, PrinterMatch[]>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const queueJobs = jobs.filter((j) =>
    ["queued", "pending_slice", "slicing", "failed"].includes(j.status)
  );
  const activeJobs = jobs.filter((j) => ["printing", "paused"].includes(j.status));
  const completedJobs = jobs.filter((j) => ["completed", "cancelled"].includes(j.status));

  const persistOrder = async (newOrdered: Job[]) => {
    try {
      await api.reorderJobs(newOrdered.map((j) => j.id));
      onNotify("Updated production priority order");
    } catch (err) {
      onNotify(`Reorder failed: ${(err as Error).message}`);
    }
  };

  const moveJob = (index: number, targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= queueJobs.length) return;
    const copy = [...queueJobs];
    const [item] = copy.splice(index, 1);
    copy.splice(targetIndex, 0, item);
    persistOrder(copy);
  };

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const fromIdx = queueJobs.findIndex((j) => j.id === dragId);
    const toIdx = queueJobs.findIndex((j) => j.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    moveJob(fromIdx, toIdx);
    setDragId(null);
  };

  const toggleExpand = async (jobId: string) => {
    if (expandedId === jobId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(jobId);
    try {
      const m = await api.getJobMatches(jobId);
      setMatchesMap((prev) => ({ ...prev, [jobId]: m }));
    } catch {
      /* ignore */
    }
  };

  const handleSlice = async (jobId: string) => {
    setBusyId(jobId);
    try {
      const res = await api.sliceJob(jobId);
      onNotify(res.message);
    } catch (err) {
      onNotify(`Slice error: ${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleDispatch = async (jobId: string, printerId?: string) => {
    setBusyId(jobId);
    try {
      const res = await api.dispatchJob(jobId, printerId);
      onNotify(res.message);
    } catch (err) {
      onNotify(`Dispatch: ${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handlePriorityChange = async (jobId: string, tier: PriorityTier) => {
    try {
      await api.updateJob(jobId, { priority_tier: tier });
      onNotify(`Changed priority tier to ${tier.toUpperCase()}`);
    } catch (err) {
      onNotify(`Update failed: ${(err as Error).message}`);
    }
  };

  const handleDelete = async (jobId: string) => {
    try {
      await api.deleteJob(jobId);
      onNotify("Removed job from queue");
    } catch (err) {
      onNotify(`Delete failed: ${(err as Error).message}`);
    }
  };

  const handleOpenBambuConnect = async (jobId: string) => {
    setBusyId(jobId);
    try {
      const res = await api.openInBambuConnect(jobId);
      onNotify(res.message);
    } catch (err) {
      onNotify(`Bambu Connect: ${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Priority Queue Section */}
      <div className="bg-surface-900 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-white">
              Changeable Priority Queue ({queueJobs.length})
            </h2>
            <p className="text-xs text-slate-400">
              Drag rows or use arrow buttons to push orders to the front — the auto-dispatcher always pulls top-down.
            </p>
          </div>
        </div>

        {queueJobs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            Queue is empty. Click <span className="text-sky-400 font-medium">Simulate Website Quote</span> or{" "}
            <span className="text-sky-400 font-medium">+ New Quote</span> to add FDM/SLA orders.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {queueJobs.map((job, idx) => {
              const isOpen = expandedId === job.id;
              const matches = matchesMap[job.id] || [];
              return (
                <div
                  key={job.id}
                  draggable
                  onDragStart={() => setDragId(job.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDrop(job.id)}
                  className={`transition-colors ${
                    dragId === job.id ? "bg-sky-500/10" : "hover:bg-surface-850/70"
                  }`}
                >
                  <div className="px-4 py-3 flex flex-wrap items-center gap-3">
                    {/* Drag & Order Controls */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <GripVertical className="w-4 h-4 text-slate-500 cursor-grab" />
                      <span className="w-6 text-center text-xs font-mono font-bold text-slate-400">
                        #{idx + 1}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          onClick={() => moveJob(idx, 0)}
                          disabled={idx === 0}
                          title="Move to Top"
                          className="p-1 rounded hover:bg-surface-800 text-slate-400 hover:text-white disabled:opacity-30"
                        >
                          <ChevronsUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => moveJob(idx, idx - 1)}
                          disabled={idx === 0}
                          title="Move Up"
                          className="p-1 rounded hover:bg-surface-800 text-slate-400 hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => moveJob(idx, idx + 1)}
                          disabled={idx === queueJobs.length - 1}
                          title="Move Down"
                          className="p-1 rounded hover:bg-surface-800 text-slate-400 hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Part & Quote Info */}
                    <div className="flex-1 min-w-[210px]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          onClick={() => toggleExpand(job.id)}
                          className="text-sm font-semibold text-white hover:text-sky-300 flex items-center gap-1"
                        >
                          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          {job.part_name}
                        </button>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                            job.process === "SLA"
                              ? "bg-purple-500/20 text-purple-300 border-purple-500/30"
                              : "bg-blue-500/20 text-blue-300 border-blue-500/30"
                          }`}
                        >
                          {job.process} → {job.process === "SLA" ? "PreForm" : "OrcaSlicer"}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">×{job.quantity}</span>
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                        <span>{job.customer_name}</span>
                        {job.external_quote_id && (
                          <span className="font-mono text-slate-500">({job.external_quote_id})</span>
                        )}
                        <span>•</span>
                        <span className="inline-flex items-center gap-1 text-slate-200">
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-white/30"
                            style={{ backgroundColor: colorToCss(job.color) }}
                          />
                          {job.material} ({job.color})
                        </span>
                        <span>•</span>
                        <span>Detail: {job.detail_level}</span>
                        {job.process === "FDM" && (
                          <>
                            <span>•</span>
                            <span>Infill: {job.infill_density}%</span>
                          </>
                        )}
                        {job.estimated_time_min > 0 && (
                          <>
                            <span>•</span>
                            <span className="font-mono text-emerald-400">
                              ~{job.estimated_time_min}m / {job.estimated_material_amount}
                              {job.material_unit}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Priority Selector */}
                    <select
                      value={job.priority_tier}
                      onChange={(e) => handlePriorityChange(job.id, e.target.value as PriorityTier)}
                      className={`text-xs font-mono font-semibold uppercase px-2 py-1 rounded-lg border bg-surface-950 ${
                        PRIO_BADGE[job.priority_tier] || PRIO_BADGE.normal
                      }`}
                    >
                      <option value="urgent">URGENT</option>
                      <option value="high">HIGH</option>
                      <option value="normal">NORMAL</option>
                      <option value="low">LOW</option>
                    </select>

                    {/* Status Pill */}
                    <span className="text-[11px] font-mono px-2 py-1 rounded-md bg-surface-950 border border-slate-800 text-slate-300 uppercase">
                      {job.status.replace("_", " ")}
                    </span>

                    {/* Actions */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        disabled={busyId === job.id}
                        onClick={() => handleSlice(job.id)}
                        className="px-2.5 py-1.5 text-xs rounded-lg bg-surface-800 hover:bg-surface-700 text-slate-200 border border-slate-700 flex items-center gap-1"
                        title="Slice via OrcaSlicer / PreForm"
                      >
                        <Scissors className="w-3.5 h-3.5" /> Slice
                      </button>
                      <button
                        disabled={busyId === job.id}
                        onClick={() => handleDispatch(job.id)}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 flex items-center gap-1"
                        title="Dispatch to Best Idle Printer"
                      >
                        <Play className="w-3.5 h-3.5" /> Auto-Send
                      </button>
                      {job.process === "FDM" && (
                        <button
                          disabled={busyId === job.id}
                          onClick={async () => {
                            try {
                              const res = await api.launchDesktopOrca({
                                job_id: job.id,
                                printer_id: job.preferred_printer_id || null,
                              });
                              onNotify(res.message);
                            } catch (err) {
                              onNotify(`Launch OrcaSlicer failed: ${(err as Error).message}`);
                            }
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#13C2C2]/15 hover:bg-[#13C2C2]/25 text-[#13C2C2] border border-[#13C2C2]/35 flex items-center gap-1"
                          title="Open this job in local Desktop OrcaSlicer (export .gcode.3mf to Watch Folder to re-import)"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> OrcaSlicer
                        </button>
                      )}
                      {job.process === "FDM" && job.sliced_file_path && (
                        <button
                          disabled={busyId === job.id}
                          onClick={() => handleOpenBambuConnect(job.id)}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 flex items-center gap-1"
                          title="Send sliced 3MF to Bambu Connect (bambu-connect://import-file)"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Bambu Connect
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(job.id)}
                        className="p-1.5 rounded-lg bg-surface-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-700"
                        title="Delete Job"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Slicer Log + Smart Printer Matcher */}
                  {isOpen && (
                    <div className="px-5 pb-4 pt-2 bg-surface-950/60 border-t border-slate-800/80 grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div>
                        <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                          <Terminal className="w-3.5 h-3.5 text-sky-400" /> Slicer Output ({job.slicer_used || "Not sliced yet"})
                        </div>
                        <pre className="text-[11px] font-mono text-slate-300 bg-surface-950 border border-slate-800 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap max-h-48">
                          {job.slicer_log || "Click 'Slice' to run OrcaSlicer CLI or PreFormServer API."}
                        </pre>
                      </div>

                      <div>
                        <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                          <Cpu className="w-3.5 h-3.5 text-emerald-400" /> Smart Fleet Matching Scores
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {matches.length === 0 ? (
                            <div className="text-xs text-slate-500">No compatible enabled printers found.</div>
                          ) : (
                            matches.slice(0, 5).map((m) => (
                              <div
                                key={m.printer_id}
                                className="flex items-center justify-between gap-2 bg-surface-900 border border-slate-800 rounded-lg px-3 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-white flex items-center gap-2">
                                    {m.printer_name}
                                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                                      Score {m.score}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-400 truncate">
                                    {m.reasons.join(" • ")}
                                  </div>
                                </div>
                                <button
                                  disabled={m.status !== "idle" || busyId === job.id}
                                  onClick={() => handleDispatch(job.id, m.printer_id)}
                                  className="px-2.5 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-[11px] disabled:opacity-40 shrink-0"
                                >
                                  {m.status === "idle" ? "Send Here" : m.status}
                                </button>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Currently Printing + Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-white">Active Prints ({activeJobs.length})</h3>
          {activeJobs.length === 0 ? (
            <p className="text-xs text-slate-500">No active prints running right now.</p>
          ) : (
            <div className="space-y-2">
              {activeJobs.map((j) => {
                const p = printers.find((pr) => pr.id === j.assigned_printer_id);
                return (
                  <div
                    key={j.id}
                    className="bg-surface-950 border border-slate-800 rounded-lg p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">{j.part_name}</span>
                      <span className="font-mono text-emerald-400">
                        {p ? `${p.progress_pct.toFixed(0)}% • ${p.eta_minutes}m` : j.status}
                      </span>
                    </div>
                    <div className="text-slate-400 flex items-center justify-between">
                      <span>{j.assigned_printer_name || j.assigned_printer_id}</span>
                      <span>
                        {j.material} ({j.color}) • {j.detail_level}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {completedJobs.length > 0 && (
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Recent Completed ({completedJobs.length})
              </h4>
              {completedJobs.slice(0, 6).map((j) => (
                <div
                  key={j.id}
                  className="flex items-center justify-between text-xs text-slate-400 py-1"
                >
                  <span className="truncate text-slate-300">{j.part_name}</span>
                  <span className="font-mono text-[11px] shrink-0">
                    {j.assigned_printer_name || "—"} • {j.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-white">Shop Automation Log</h3>
          <div className="space-y-1.5 max-h-72 overflow-y-auto font-mono text-[11px]">
            {activity.map((a) => (
              <div
                key={a.id}
                className="px-2.5 py-1.5 rounded bg-surface-950 border border-slate-800/80 flex items-start gap-2"
              >
                <span
                  className={`uppercase px-1.5 py-0.5 rounded text-[9px] shrink-0 ${
                    a.level === "error"
                      ? "bg-rose-500/20 text-rose-300"
                      : a.level === "success"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : a.level === "warn"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-sky-500/15 text-sky-300"
                  }`}
                >
                  {a.category}
                </span>
                <span className="text-slate-300 leading-relaxed">{a.message}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
