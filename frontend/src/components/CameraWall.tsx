import React, { useState } from "react";
import { Maximize2 } from "lucide-react";
import type { Printer } from "../types";
import { CameraPlayer } from "./CameraPlayer";

interface Props {
  printers: Printer[];
  camTick: number;
  onOpenDetail: (printer: Printer) => void;
}

export const CameraWall: React.FC<Props> = ({ printers, camTick, onOpenDetail }) => {
  const [cols, setCols] = useState<2 | 3 | 4>(3);
  const [onlyRunning, setOnlyRunning] = useState(false);

  const visible = onlyRunning
    ? printers.filter((p) => p.status === "printing" || p.status === "paused")
    : printers;

  const gridCls =
    cols === 2
      ? "grid-cols-1 md:grid-cols-2"
      : cols === 3
      ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Live Camera Wall</h2>
          <p className="text-xs text-slate-400">
            Real-time H.264 RTSPS (Bambu H2D & P2S), TLS Port 6000 (Bambu P1S), and Crowsnest MJPEG (Qidi Q2 & X-Max 4)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-slate-300 bg-surface-900 border border-slate-800 px-3 py-1.5 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={onlyRunning}
              onChange={(e) => setOnlyRunning(e.target.checked)}
              className="accent-[#1677FF]"
            />
            Printing Only
          </label>
          <div className="flex bg-surface-900 border border-slate-800 rounded-lg p-0.5 text-xs">
            {([2, 3, 4] as const).map((n) => (
              <button
                key={n}
                onClick={() => setCols(n)}
                className={`px-2.5 py-1 rounded-md font-mono ${
                  cols === n ? "bg-[#1677FF]/20 text-[#69B1FF]" : "text-slate-400 hover:text-white"
                }`}
              >
                {n}×
              </button>
            ))}
          </div>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-10 text-center text-sm text-slate-400">
          No printers are currently running. Uncheck "Printing Only" to view standby feeds.
        </div>
      ) : (
        <div className={`grid ${gridCls} gap-3`}>
          {visible.map((p) => (
            <div
              key={p.id}
              onClick={() => onOpenDetail(p)}
              className="bg-surface-900 border border-slate-800 rounded-xl overflow-hidden cursor-pointer group hover:border-[#1677FF]/60 transition-colors"
            >
              <div className="relative aspect-[16/10] bg-surface-950">
                <CameraPlayer printer={p} camTick={camTick} />
                <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity bg-surface-950/90 p-1.5 rounded-md border border-slate-700 text-white pointer-events-none">
                  <Maximize2 className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="px-3 py-2 flex items-center justify-between text-xs border-t border-slate-800/80">
                <span className="font-semibold text-slate-200 truncate">{p.name}</span>
                <span className="font-mono text-slate-400">
                  {p.process === "SLA"
                    ? `Tank ${p.chamber_temp.toFixed(0)}°C`
                    : `N ${p.nozzle_temp.toFixed(0)}° • B ${p.bed_temp.toFixed(0)}° • C ${p.chamber_temp.toFixed(0)}°`}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
