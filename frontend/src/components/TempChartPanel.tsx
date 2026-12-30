import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Snowflake, Thermometer } from "lucide-react";
import { api } from "../api";
import type { Printer } from "../types";

interface TempPoint {
  t: number;
  nozzle: number;
  nozzle_target: number;
  nozzle2?: number | null;
  bed: number;
  bed_target: number;
  chamber: number;
  chamber_target: number;
}

interface Props {
  printer: Printer;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onNotify: (msg: string) => void;
}

export const TempChartPanel: React.FC<Props> = ({ printer, collapsed = false, onToggleCollapse, onNotify }) => {
  const isSla = printer.process === "SLA";
  const telem = printer.telemetry || {};

  const [history, setHistory] = useState<TempPoint[]>([]);
  const [nozzleInput, setNozzleInput] = useState(String(Math.round(printer.nozzle_target)));
  const [bedInput, setBedInput] = useState(String(Math.round(printer.bed_target)));
  const [chamberInput, setChamberInput] = useState(String(Math.round(printer.chamber_target)));
  const [busy, setBusy] = useState(false);

  // Load initial rolling history when switching printers
  useEffect(() => {
    setNozzleInput(String(Math.round(printer.nozzle_target)));
    setBedInput(String(Math.round(printer.bed_target)));
    setChamberInput(String(Math.round(printer.chamber_target)));
    api
      .getTempHistory(printer.id)
      .then((pts) => setHistory(pts))
      .catch(() => setHistory([]));
  }, [printer.id]);

  // Append live WebSocket updates into chart smoothly
  useEffect(() => {
    setHistory((prev) => {
      const next: TempPoint = {
        t: Math.floor(Date.now() / 1000),
        nozzle: printer.nozzle_temp,
        nozzle_target: printer.nozzle_target,
        nozzle2: telem.nozzle2_temp ?? null,
        bed: printer.bed_temp,
        bed_target: printer.bed_target,
        chamber: printer.chamber_temp,
        chamber_target: printer.chamber_target,
      };
      const combined = [...prev, next];
      return combined.slice(-60);
    });
  }, [printer.last_seen]);

  const applyTemps = async (payload: {
    nozzle_target?: number;
    bed_target?: number;
    chamber_target?: number;
  }) => {
    setBusy(true);
    try {
      if (payload.nozzle_target !== undefined) setNozzleInput(String(payload.nozzle_target));
      if (payload.bed_target !== undefined) setBedInput(String(payload.bed_target));
      if (payload.chamber_target !== undefined) setChamberInput(String(payload.chamber_target));
      const res = await api.setPrinterTemperatures(printer.id, payload);
      onNotify(res.message);
    } catch (err) {
      onNotify(`Temp error: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  // Build SVG polyline helper
  const maxTemp = isSla ? 60 : Math.max(260, printer.nozzle_target + 20, printer.nozzle_temp + 20);
  const w = 520;
  const h = 150;
  const padL = 34;
  const padR = 10;
  const padT = 10;
  const padB = 18;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const toLine = (vals: number[]) => {
    if (vals.length < 2) return "";
    return vals
      .map((v, i) => {
        const x = padL + (i / Math.max(1, vals.length - 1)) * plotW;
        const y = padT + plotH - (Math.min(maxTemp, Math.max(0, v)) / maxTemp) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  };

  const yTicks = isSla ? [0, 20, 40, 60] : [0, 75, 150, 225, 300].filter((t) => t <= maxTemp + 15);

  const heaterState = (cur: number, tgt: number) => {
    if (tgt <= 0) return { label: "off", cls: "text-neutral-500" };
    if (Math.abs(cur - tgt) <= 2.5) return { label: "ready", cls: "text-emerald-400" };
    return cur < tgt
      ? { label: "heating", cls: "text-orange-400" }
      : { label: "cooling", cls: "text-sky-400" };
  };

  return (
    <div className="ms-panel">
      <div
        onClick={onToggleCollapse}
        className={`ms-panel-header select-none ${
          onToggleCollapse ? "cursor-pointer hover:bg-[#2E2E2E] transition-colors" : ""
        }`}
      >
        <span className="flex items-center gap-2">
          {onToggleCollapse && (
            <span className="-ml-1 text-neutral-400">
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          )}
          <Thermometer className="w-4 h-4 text-[#1677FF]" /> Temperatures
          {collapsed && (
            <span className="text-[11px] font-mono text-neutral-400 normal-case tracking-normal ml-1">
              {!isSla ? `Noz ${Math.round(printer.nozzle_temp)}° • Bed ${Math.round(printer.bed_temp)}° • ` : ""}
              {isSla ? "Tank" : "Chm"} {Math.round(printer.chamber_temp)}°
            </span>
          )}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            applyTemps(
              isSla
                ? { chamber_target: 0 }
                : { nozzle_target: 0, bed_target: 0, chamber_target: 0 }
            );
          }}
          className="px-2.5 py-1 rounded bg-[#1E1E1E] hover:bg-[#303030] text-sky-300 border border-[#383838] text-[11px] font-medium normal-case tracking-normal flex items-center gap-1 disabled:opacity-40"
        >
          <Snowflake className="w-3 h-3" /> Cooldown
        </button>
      </div>

      {!collapsed && (
      <>
      {/* Mainsail Heater Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-neutral-400 border-b border-[#2C2C2C] bg-[#1A1A1A]">
              <th className="text-left py-2 px-4 font-medium">Name</th>
              <th className="text-left py-2 px-2 font-medium">State</th>
              <th className="text-right py-2 px-3 font-medium">Current</th>
              <th className="text-right py-2 px-4 font-medium">Target</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#292929]">
            {!isSla && (
              <tr className="hover:bg-[#232323]">
                <td className="py-2.5 px-4 font-medium text-neutral-100 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-orange-500 shrink-0" />
                  {telem.is_dual_nozzle ? "Extruder L (Nozzle)" : "Extruder (Nozzle)"}
                </td>
                <td className={`py-2.5 px-2 font-mono text-[11px] ${heaterState(printer.nozzle_temp, printer.nozzle_target).cls}`}>
                  {heaterState(printer.nozzle_temp, printer.nozzle_target).label}
                </td>
                <td className="py-2.5 px-3 text-right font-mono font-semibold text-white">
                  {printer.nozzle_temp.toFixed(1)}°C
                </td>
                <td className="py-2 px-4 text-right">
                  <div className="inline-flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={350}
                      value={nozzleInput}
                      onChange={(e) => setNozzleInput(e.target.value)}
                      onKeyDown={(e) =>
                        e.key === "Enter" &&
                        applyTemps({ nozzle_target: Math.max(0, Math.min(350, Number(nozzleInput) || 0)) })
                      }
                      className="w-16 text-right bg-[#141414] border border-[#383838] focus:border-[#1677FF] outline-none rounded px-2 py-1 font-mono text-white"
                    />
                    <button
                      disabled={busy}
                      onClick={() =>
                        applyTemps({ nozzle_target: Math.max(0, Math.min(350, Number(nozzleInput) || 0)) })
                      }
                      className="px-2 py-1 rounded bg-[#2A2A2A] hover:bg-[#1677FF] text-neutral-200 hover:text-white font-semibold transition-colors"
                    >
                      Set
                    </button>
                  </div>
                </td>
              </tr>
            )}

            {!isSla && telem.is_dual_nozzle && (
              <tr className="hover:bg-[#232323]">
                <td className="py-2 px-4 font-medium text-neutral-100 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                  Extruder R (Nozzle 2)
                </td>
                <td className="py-2 px-2 font-mono text-[11px] text-neutral-400">sensor</td>
                <td className="py-2 px-3 text-right font-mono font-semibold text-white">
                  {telem.nozzle2_temp != null ? `${telem.nozzle2_temp.toFixed(1)}°C` : "—"}
                </td>
                <td className="py-2 px-4 text-right font-mono text-neutral-400">
                  {telem.nozzle2_target != null ? `${telem.nozzle2_target.toFixed(0)}°C` : "0°C"}
                </td>
              </tr>
            )}

            {!isSla && (
              <tr className="hover:bg-[#232323]">
                <td className="py-2.5 px-4 font-medium text-neutral-100 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                  Heater Bed
                </td>
                <td className={`py-2.5 px-2 font-mono text-[11px] ${heaterState(printer.bed_temp, printer.bed_target).cls}`}>
                  {heaterState(printer.bed_temp, printer.bed_target).label}
                </td>
                <td className="py-2.5 px-3 text-right font-mono font-semibold text-white">
                  {printer.bed_temp.toFixed(1)}°C
                </td>
                <td className="py-2 px-4 text-right">
                  <div className="inline-flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={140}
                      value={bedInput}
                      onChange={(e) => setBedInput(e.target.value)}
                      onKeyDown={(e) =>
                        e.key === "Enter" &&
                        applyTemps({ bed_target: Math.max(0, Math.min(140, Number(bedInput) || 0)) })
                      }
                      className="w-16 text-right bg-[#141414] border border-[#383838] focus:border-[#1677FF] outline-none rounded px-2 py-1 font-mono text-white"
                    />
                    <button
                      disabled={busy}
                      onClick={() =>
                        applyTemps({ bed_target: Math.max(0, Math.min(140, Number(bedInput) || 0)) })
                      }
                      className="px-2 py-1 rounded bg-[#2A2A2A] hover:bg-[#1677FF] text-neutral-200 hover:text-white font-semibold transition-colors"
                    >
                      Set
                    </button>
                  </div>
                </td>
              </tr>
            )}

            <tr className="hover:bg-[#232323]">
              <td className="py-2.5 px-4 font-medium text-neutral-100 flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#13C2C2] shrink-0" />
                {isSla ? "Resin Tank" : "Chamber"}
              </td>
              <td className={`py-2.5 px-2 font-mono text-[11px] ${heaterState(printer.chamber_temp, printer.chamber_target).cls}`}>
                {heaterState(printer.chamber_temp, printer.chamber_target).label}
              </td>
              <td className="py-2.5 px-3 text-right font-mono font-semibold text-white">
                {printer.chamber_temp.toFixed(1)}°C
              </td>
              <td className="py-2 px-4 text-right">
                <div className="inline-flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    max={80}
                    value={chamberInput}
                    onChange={(e) => setChamberInput(e.target.value)}
                    onKeyDown={(e) =>
                      e.key === "Enter" &&
                      applyTemps({ chamber_target: Math.max(0, Math.min(80, Number(chamberInput) || 0)) })
                    }
                    className="w-16 text-right bg-[#141414] border border-[#383838] focus:border-[#1677FF] outline-none rounded px-2 py-1 font-mono text-white"
                  />
                  <button
                    disabled={busy}
                    onClick={() =>
                      applyTemps({ chamber_target: Math.max(0, Math.min(80, Number(chamberInput) || 0)) })
                    }
                    className="px-2 py-1 rounded bg-[#2A2A2A] hover:bg-[#1677FF] text-neutral-200 hover:text-white font-semibold transition-colors"
                  >
                    Set
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Preheat Presets */}
      <div className="px-4 py-2.5 bg-[#181818] border-t border-[#2A2A2A] flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-mono uppercase text-neutral-500 mr-1">Presets:</span>
        {isSla ? (
          <button
            disabled={busy}
            onClick={() => applyTemps({ chamber_target: 35 })}
            className="px-2.5 py-1 text-[11px] font-mono rounded bg-[#272727] hover:bg-[#1677FF]/25 text-neutral-200 border border-[#363636]"
          >
            Resin 35°C
          </button>
        ) : (
          [
            { label: "PLA 215/60", n: 215, b: 60, c: 32 },
            { label: "PETG 245/75", n: 245, b: 75, c: 38 },
            { label: "ABS 265/100/58", n: 265, b: 100, c: 58 },
            { label: "PA-CF 290/100/62", n: 290, b: 100, c: 62 },
          ].map((pr) => (
            <button
              key={pr.label}
              disabled={busy}
              onClick={() =>
                applyTemps({ nozzle_target: pr.n, bed_target: pr.b, chamber_target: pr.c })
              }
              className="px-2 py-1 text-[11px] font-mono rounded bg-[#272727] hover:bg-[#1677FF]/25 text-neutral-200 border border-[#363636]"
            >
              {pr.label}
            </button>
          ))
        )}
      </div>

      {/* Live Rolling SVG Temperature Chart */}
      <div className="p-3 bg-[#151515] border-t border-[#2A2A2A]">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 overflow-visible">
          {yTicks.map((tick) => {
            const y = padT + plotH - (tick / maxTemp) * plotH;
            return (
              <g key={tick}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#262626" strokeWidth="1" />
                <text x={padL - 5} y={y + 3} textAnchor="end" fill="#737373" fontSize="9" fontFamily="Consolas, monospace">
                  {tick}°
                </text>
              </g>
            );
          })}

          {!isSla && history.length >= 2 && (
            <>
              <polyline
                fill="none"
                stroke="#F97316"
                strokeOpacity="0.35"
                strokeDasharray="4 3"
                strokeWidth="1.2"
                points={toLine(history.map((p) => p.nozzle_target))}
              />
              <polyline
                fill="none"
                stroke="#F97316"
                strokeWidth="2"
                points={toLine(history.map((p) => p.nozzle))}
              />
              <polyline
                fill="none"
                stroke="#F43F5E"
                strokeOpacity="0.35"
                strokeDasharray="4 3"
                strokeWidth="1.2"
                points={toLine(history.map((p) => p.bed_target))}
              />
              <polyline
                fill="none"
                stroke="#F43F5E"
                strokeWidth="2"
                points={toLine(history.map((p) => p.bed))}
              />
            </>
          )}
          {history.length >= 2 && (
            <polyline
              fill="none"
              stroke="#13C2C2"
              strokeWidth="2"
              points={toLine(history.map((p) => p.chamber))}
            />
          )}
        </svg>
        <div className="flex items-center justify-between text-[10px] font-mono text-neutral-500 px-1 mt-1">
          <span>Rolling Live Thermal History (~90s)</span>
          <div className="flex items-center gap-3">
            {!isSla && <span className="text-orange-400">● Nozzle</span>}
            {!isSla && <span className="text-rose-400">● Bed</span>}
            <span className="text-[#13C2C2]">● {isSla ? "Tank" : "Chamber"}</span>
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
};
