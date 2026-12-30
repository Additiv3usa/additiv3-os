import React from "react";

export interface PieSlice {
  label: string;
  value: number;
  color: string;
  unit?: string;
}

/** Boost near-black colors slightly for dark-UI chart readability while keeping a dark metallic tone. */
function visibleSliceColor(hex: string): string {
  const clean = (hex || "").trim().toLowerCase();
  if (clean === "#18181b" || clean === "#000000" || clean === "#0f172a" || clean === "#111111" || clean === "black") {
    return "#52525b";
  }
  return hex || "#1677FF";
}

/**
 * Radial pie/donut gauge for an individual Color group (Remaining % vs Used).
 */
export const ColorRemainingPie: React.FC<{
  pct: number;
  colorHex: string;
  lowStock?: boolean;
  size?: number;
}> = ({ pct, colorHex, lowStock = false, size = 64 }) => {
  const clamped = Math.max(0, Math.min(100, pct));
  const stroke = 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (clamped / 100) * c;
  const arcColor = lowStock ? "#fbbf24" : visibleSliceColor(colorHex);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        {/* Used / empty track */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="#141414"
          stroke="#2c2c2c"
          strokeWidth={stroke}
        />
        {/* Remaining slice */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={arcColor}
          strokeWidth={stroke}
          strokeDasharray={`${dash} ${c}`}
          strokeLinecap={clamped > 0 && clamped < 100 ? "round" : "butt"}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span
          className={`text-[11px] font-mono font-bold leading-none ${
            lowStock ? "text-amber-300" : "text-white"
          }`}
        >
          {clamped}%
        </span>
        <span
          className="w-2 h-2 rounded-full border border-white/30 mt-1"
          style={{ backgroundColor: colorHex }}
        />
      </div>
    </div>
  );
};

/**
 * Multi-slice SVG donut pie chart for Process-level or Material-level remaining stock breakdown.
 */
export const MultiSlicePieChart: React.FC<{
  slices: PieSlice[];
  emptyValue?: number;
  centerTop: string;
  centerBottom: string;
  size?: number;
  strokeWidth?: number;
}> = ({
  slices,
  emptyValue = 0,
  centerTop,
  centerBottom,
  size = 112,
  strokeWidth = 14,
}) => {
  const positiveSlices = slices.filter((s) => s.value > 0);
  const used = Math.max(0, emptyValue);
  const total = positiveSlices.reduce((acc, s) => acc + s.value, 0) + used;

  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="#141414"
          stroke="#262626"
          strokeWidth={strokeWidth}
        />
        {total > 0 &&
          positiveSlices.map((s, idx) => {
            const frac = s.value / total;
            const segLen = frac * c;
            const curOffset = offset;
            offset += segLen;
            return (
              <circle
                key={`${s.label}-${idx}`}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={visibleSliceColor(s.color)}
                strokeWidth={strokeWidth}
                strokeDasharray={`${Math.max(0, segLen - 0.8)} ${c}`}
                strokeDashoffset={-curOffset}
              >
                <title>
                  {s.label}: {s.value}
                  {s.unit || ""} ({Math.round(frac * 100)}%)
                </title>
              </circle>
            );
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2 pointer-events-none">
        <span className="text-xs font-mono font-bold text-white leading-tight">{centerTop}</span>
        <span className="text-[9px] font-mono text-neutral-400 leading-tight mt-0.5 truncate max-w-full">
          {centerBottom}
        </span>
      </div>
    </div>
  );
};
