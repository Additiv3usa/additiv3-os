import React, { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Crosshair, Home, PowerOff } from "lucide-react";

interface Props {
  busy: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onCommand: (command: string, params?: Record<string, unknown>) => void;
}

/**
 * Bambu H2D-inspired "MOTION XYZ" dashboard pad — unified for ALL FDM printers
 * (Bambu H2D / P2S / P1S + Qidi Q2 / X-Max 4).
 */
export const MotionXyzPanel: React.FC<Props> = ({ busy, collapsed = false, onToggleCollapse, onCommand }) => {
  const [step, setStep] = useState<number>(10);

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
          <Crosshair className="w-4 h-4 text-[#1677FF]" /> Motion XYZ
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onCommand("motors_off");
          }}
          className="px-2.5 py-1 rounded bg-[#1E1E1E] hover:bg-rose-500/20 text-neutral-300 hover:text-rose-300 border border-[#383838] text-[11px] font-medium normal-case tracking-normal flex items-center gap-1 disabled:opacity-40"
          title="Disable stepper motors (M84)"
        >
          <PowerOff className="w-3 h-3" /> Motors Off
        </button>
      </div>

      {!collapsed && <div className="p-4 space-y-4">
        {/* Main H2D Motion Grid: Circular XY Ring | Bed Z Column | Extruder E Column */}
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-5 items-center justify-items-center">
          {/* Circular XY Directional Ring (Bambu H2D style) */}
          <div className="flex flex-col items-center gap-2">
            <div className="relative w-44 h-44 select-none">
              <svg viewBox="0 0 200 200" className="w-full h-full drop-shadow-md">
                {/* Outer Ring Background */}
                <circle cx="100" cy="100" r="95" fill="#171717" stroke="#333333" strokeWidth="2" />

                {/* TOP Sector: Y+ */}
                <path
                  d="M 100 100 L 35 35 A 92 92 0 0 1 165 35 Z"
                  className="fill-[#252525] hover:fill-[#1677FF]/35 active:fill-[#1677FF]/60 stroke-[#121212] stroke-[3] cursor-pointer transition-colors"
                  onClick={() => !busy && onCommand("jog", { axis: "Y", distance: step })}
                />
                {/* BOTTOM Sector: Y- */}
                <path
                  d="M 100 100 L 165 165 A 92 92 0 0 1 35 165 Z"
                  className="fill-[#252525] hover:fill-[#1677FF]/35 active:fill-[#1677FF]/60 stroke-[#121212] stroke-[3] cursor-pointer transition-colors"
                  onClick={() => !busy && onCommand("jog", { axis: "Y", distance: -step })}
                />
                {/* LEFT Sector: X- */}
                <path
                  d="M 100 100 L 35 165 A 92 92 0 0 1 35 35 Z"
                  className="fill-[#252525] hover:fill-[#1677FF]/35 active:fill-[#1677FF]/60 stroke-[#121212] stroke-[3] cursor-pointer transition-colors"
                  onClick={() => !busy && onCommand("jog", { axis: "X", distance: -step })}
                />
                {/* RIGHT Sector: X+ */}
                <path
                  d="M 100 100 L 165 35 A 92 92 0 0 1 165 165 Z"
                  className="fill-[#252525] hover:fill-[#1677FF]/35 active:fill-[#1677FF]/60 stroke-[#121212] stroke-[3] cursor-pointer transition-colors"
                  onClick={() => !busy && onCommand("jog", { axis: "X", distance: step })}
                />

                {/* Subtle Inner Guide Ring */}
                <circle cx="100" cy="100" r="64" fill="none" stroke="#363636" strokeWidth="1" strokeDasharray="3 3" className="pointer-events-none" />

                {/* Directional Arrows & Axis Labels */}
                <g className="pointer-events-none fill-neutral-200 font-mono text-[11px] font-bold">
                  {/* Y+ Top */}
                  <polygon points="100,17 93,27 107,27" fill="#69B1FF" />
                  <text x="100" y="45" textAnchor="middle">Y+</text>
                  {/* Y- Bottom */}
                  <polygon points="100,183 93,173 107,173" fill="#69B1FF" />
                  <text x="100" y="164" textAnchor="middle">Y-</text>
                  {/* X- Left */}
                  <polygon points="17,100 27,93 27,107" fill="#69B1FF" />
                  <text x="43" y="104" textAnchor="middle">X-</text>
                  {/* X+ Right */}
                  <polygon points="183,100 173,93 173,107" fill="#69B1FF" />
                  <text x="157" y="104" textAnchor="middle">X+</text>
                </g>
              </svg>

              {/* Center Circular Home Button (G28) */}
              <button
                type="button"
                disabled={busy}
                onClick={() => onCommand("home")}
                title="Home All Axes (G28)"
                className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-[#1A1A1A] hover:bg-[#1677FF] text-neutral-100 border-2 border-[#3A3A3A] hover:border-[#69B1FF] shadow-lg flex flex-col items-center justify-center transition-all disabled:opacity-40"
              >
                <Home className="w-5 h-5" />
                <span className="text-[9px] font-mono font-bold mt-0.5">HOME</span>
              </button>
            </div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
              XY Toolhead ({step} mm)
            </span>
          </div>

          {/* Vertical Bed Z Control Column */}
          <div className="flex flex-col items-center gap-2">
            <div className="w-20 bg-[#171717] border border-[#323232] rounded-2xl p-1.5 flex flex-col items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onCommand("jog", { axis: "Z", distance: -step })}
                title={`Raise Heatbed / Z -${step}mm`}
                className="w-full py-3 rounded-xl bg-[#252525] hover:bg-[#1677FF]/30 active:bg-[#1677FF]/50 text-neutral-100 flex flex-col items-center justify-center transition-colors disabled:opacity-40"
              >
                <ArrowUp className="w-4 h-4 text-[#69B1FF]" />
                <span className="text-[9px] font-mono text-neutral-300 mt-0.5">BED UP</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => onCommand("home_z")}
                title="Home Z Axis (G28 Z)"
                className="w-full py-2 rounded-lg bg-[#1E1E1E] hover:bg-[#2F2F2F] border border-[#363636] text-[10px] font-mono font-bold text-neutral-200 disabled:opacity-40"
              >
                Z HOME
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => onCommand("jog", { axis: "Z", distance: step })}
                title={`Lower Heatbed / Z +${step}mm`}
                className="w-full py-3 rounded-xl bg-[#252525] hover:bg-[#1677FF]/30 active:bg-[#1677FF]/50 text-neutral-100 flex flex-col items-center justify-center transition-colors disabled:opacity-40"
              >
                <span className="text-[9px] font-mono text-neutral-300 mb-0.5">BED DN</span>
                <ArrowDown className="w-4 h-4 text-[#69B1FF]" />
              </button>
            </div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
              Z Heatbed
            </span>
          </div>

          {/* Vertical Extruder E Column */}
          <div className="flex flex-col items-center gap-2">
            <div className="w-20 bg-[#171717] border border-[#323232] rounded-2xl p-1.5 flex flex-col items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onCommand("retract", { distance: Math.max(1, step) })}
                title={`Retract ${Math.max(1, step)}mm`}
                className="w-full py-3 rounded-xl bg-[#252525] hover:bg-amber-500/25 text-neutral-100 flex flex-col items-center justify-center transition-colors disabled:opacity-40"
              >
                <ArrowUp className="w-4 h-4 text-amber-400" />
                <span className="text-[9px] font-mono text-neutral-300 mt-0.5">RETRACT</span>
              </button>

              <div className="w-full py-2 text-center text-[10px] font-mono font-bold text-neutral-400">
                EXTRUDER
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => onCommand("extrude", { distance: Math.max(1, step) })}
                title={`Extrude ${Math.max(1, step)}mm`}
                className="w-full py-3 rounded-xl bg-[#252525] hover:bg-emerald-500/25 text-neutral-100 flex flex-col items-center justify-center transition-colors disabled:opacity-40"
              >
                <span className="text-[9px] font-mono text-neutral-300 mb-0.5">EXTRUDE</span>
                <ArrowDown className="w-4 h-4 text-emerald-400" />
              </button>
            </div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
              E Filament
            </span>
          </div>
        </div>

        {/* Step Size Selector + Filament Load/Unload Bar */}
        <div className="pt-3 border-t border-[#2E2E2E] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-[#161616] p-1 rounded-lg border border-[#2E2E2E]">
            <span className="text-[10px] font-mono text-neutral-400 px-2">STEP</span>
            {[0.1, 1, 10, 50].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setStep(val)}
                className={`px-2.5 py-1 rounded text-xs font-mono font-semibold transition-colors ${
                  step === val
                    ? "bg-[#1677FF] text-white"
                    : "text-neutral-400 hover:text-white hover:bg-[#262626]"
                }`}
              >
                {val}
              </button>
            ))}
            <span className="text-[10px] font-mono text-neutral-500 pr-1.5">mm</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => onCommand("filament", { action: "load", tray_id: 0 })}
              className="px-3 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-emerald-500/20 text-emerald-300 border border-[#383838] disabled:opacity-40"
            >
              Load
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onCommand("filament", { action: "unload" })}
              className="px-3 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-amber-500/20 text-amber-300 border border-[#383838] disabled:opacity-40"
            >
              Unload
            </button>
          </div>
        </div>
      </div>}
    </div>
  );
};
