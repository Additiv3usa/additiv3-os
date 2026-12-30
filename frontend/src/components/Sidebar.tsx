import React from "react";
import {
  BarChart3,
  Camera,
  Cpu,
  ListOrdered,
  Package,
  Scissors,
  Settings,
  Wifi,
  WifiOff,
  Wrench,
} from "lucide-react";
import type { Job, Printer, TabKey } from "../types";

interface Props {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  printers: Printer[];
  jobs: Job[];
  wsConnected: boolean;
}

export const Sidebar: React.FC<Props> = ({
  activeTab,
  onSelectTab,
  printers,
  jobs,
  wsConnected,
}) => {
  const printingCount = printers.filter((p) => p.status === "printing").length;
  const queuedCount = jobs.filter((j) =>
    ["queued", "pending_slice", "slicing"].includes(j.status)
  ).length;
  const bedWaitCount = printers.filter((p) => p.status === "bed_clear_wait").length;

  const navItems: Array<{
    key: TabKey;
    label: string;
    icon: React.ReactNode;
    badge?: string | number;
    badgeTone?: string;
  }> = [
    {
      key: "fleet",
      label: "Dashboard",
      icon: <Cpu className="w-4 h-4" />,
      badge: `${printingCount}/${printers.length}`,
      badgeTone:
        printingCount > 0
          ? "bg-[#13C2C2]/20 text-[#13C2C2]"
          : "bg-[#2C2C2C] text-neutral-400",
    },
    {
      key: "slicer",
      label: "OrcaSlicer Studio",
      icon: <Scissors className="w-4 h-4" />,
      badge: "3D",
      badgeTone: "bg-[#13C2C2]/20 text-[#13C2C2]",
    },
    {
      key: "queue",
      label: "Priority Queue",
      icon: <ListOrdered className="w-4 h-4" />,
      badge: queuedCount,
      badgeTone:
        queuedCount > 0
          ? "bg-[#1677FF]/20 text-[#69B1FF]"
          : "bg-[#2C2C2C] text-neutral-400",
    },
    {
      key: "cameras",
      label: "Webcams",
      icon: <Camera className="w-4 h-4" />,
      badge: printers.length,
      badgeTone: "bg-[#2C2C2C] text-neutral-400",
    },
    {
      key: "inventory",
      label: "Inventory",
      icon: <Package className="w-4 h-4" />,
    },
    {
      key: "maintenance",
      label: "Maintenance",
      icon: <Wrench className="w-4 h-4" />,
    },
    {
      key: "analytics",
      label: "History",
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      key: "settings",
      label: "Machine / Sync",
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  return (
    <aside className="w-60 shrink-0 bg-[#1B1B1B] border-r border-[#2C2C2C] flex flex-col justify-between">
      <div>
        {/* Uploaded Additiv3 Logo (inverted crisp white on Mainsail Matte Dark) */}
        <div className="px-4 py-4 border-b border-[#2C2C2C] bg-[#212121]">
          <div className="flex items-center gap-2">
            <img
              src="/additiv3-logo.png"
              alt="Additiv3"
              className="h-7 w-auto object-contain brightness-0 invert"
            />
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#1677FF]/20 text-[#69B1FF] border border-[#1677FF]/40">
              OS
            </span>
          </div>
          <p className="text-[11px] text-neutral-400 mt-1.5">Print farm management tool</p>
        </div>

        <nav className="p-2.5 space-y-0.5">
          {navItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => onSelectTab(item.key)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-[13px] font-medium transition-colors ${
                  active
                    ? "bg-[#1677FF]/18 text-[#69B1FF] border-l-2 border-[#1677FF]"
                    : "text-neutral-300 hover:bg-[#272727] hover:text-white border-l-2 border-transparent"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${item.badgeTone}`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {bedWaitCount > 0 && (
          <div className="mx-3 mt-2 p-2.5 rounded-md bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200">
            <div className="font-semibold flex items-center justify-between">
              <span>Beds Ready</span>
              <span className="font-mono bg-amber-500/20 px-1.5 py-0.5 rounded">{bedWaitCount}</span>
            </div>
            <p className="text-[11px] text-amber-300/80 mt-1">
              Clear completed plates to auto-dispatch next queued job.
            </p>
          </div>
        )}
      </div>

      <div className="p-3.5 border-t border-[#2C2C2C] bg-[#181818] space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-neutral-400">Moonraker / MQTT</span>
          <span
            className={`flex items-center gap-1 font-mono text-[11px] ${
              wsConnected ? "text-emerald-400" : "text-amber-400"
            }`}
          >
            {wsConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {wsConnected ? "LIVE" : "RETRY"}
          </span>
        </div>
        <div className="flex items-center justify-between text-[11px] text-neutral-500 font-mono">
          <span>12 Printers</span>
          <a
            href="https://www.additiv3.com"
            target="_blank"
            rel="noreferrer"
            className="text-[#1677FF] hover:underline"
          >
            additiv3.com
          </a>
        </div>
      </div>
    </aside>
  );
};
