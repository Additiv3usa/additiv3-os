import React, { useEffect, useState } from "react";
import { Cpu, Plus, RefreshCw, Sparkles, Zap } from "lucide-react";
import { api } from "./api";
import { AddPrinterModal } from "./components/AddPrinterModal";
import { AnalyticsView } from "./components/AnalyticsView";
import { CameraWall } from "./components/CameraWall";
import { FleetOverview } from "./components/FleetOverview";
import { InventoryView } from "./components/InventoryView";
import { MaintenanceView } from "./components/MaintenanceView";
import { NewQuoteModal } from "./components/NewQuoteModal";
import { PrinterWorkspace } from "./components/PrinterWorkspace";
import { ProductionQueue } from "./components/ProductionQueue";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { SlicerStudioView } from "./components/SlicerStudioView";
import type { ActivityEntry, AppMode, Job, Printer, TabKey } from "./types";

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>("fleet");
  const [appMode, setAppMode] = useState<AppMode>("dev");
  const [modeSwitching, setModeSwitching] = useState(false);
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [camTick, setCamTick] = useState(0);
  const [selectedPrinterId, setSelectedPrinterId] = useState<string | null>(null);
  const [showNewQuote, setShowNewQuote] = useState(false);
  const [showAddPrinter, setShowAddPrinter] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4500);
  };

  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const loadInitial = async () => {
      try {
        const [p, j, a, s] = await Promise.all([
          api.getPrinters(),
          api.getJobs(),
          api.getActivity(),
          api.getSettings(),
        ]);
        if (!closed) {
          setPrinters(p);
          setJobs(j);
          setActivity(a);
          setAppMode(s.values.app_mode === "prod" ? "prod" : "dev");
        }
      } catch {
        /* wait for ws */
      }
    };

    const connectWs = () => {
      if (closed) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${window.location.host}/ws/live`);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) reconnectTimer = setTimeout(connectWs, 2500);
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === "snapshot") {
            setPrinters(msg.printers || []);
            setJobs(msg.jobs || []);
            setActivity(msg.activity || []);
            if (msg.app_mode === "dev" || msg.app_mode === "prod") {
              setAppMode(msg.app_mode);
            }
          }
        } catch {
          /* ignore */
        }
      };
    };

    loadInitial();
    connectWs();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setCamTick((t) => t + 1), 1600);
    return () => clearInterval(id);
  }, []);

  const selectedPrinter = printers.find((p) => p.id === selectedPrinterId) || null;

  const handleSelectTab = (tab: TabKey) => {
    setSelectedPrinterId(null);
    setActiveTab(tab);
  };

  const handleControl = async (
    id: string,
    action: "pause" | "resume" | "cancel" | "bed_cleared"
  ) => {
    try {
      const res = await api.controlPrinter(id, action);
      notify(res.message);
    } catch (err) {
      notify(`Control failed: ${(err as Error).message}`);
    }
  };

  const handleSimulateQuote = async () => {
    try {
      const job = await api.simulateWebsiteQuote();
      notify(
        `Pulled demo quote '${job.part_name}' (${job.process} / ${job.material} ${job.color}) — auto-slicing & routing!`
      );
    } catch (err) {
      notify(`Simulate failed: ${(err as Error).message}`);
    }
  };

  const handleSyncWebsite = async () => {
    try {
      const res = await api.syncWebsiteQuotes();
      notify(res.message);
    } catch (err) {
      notify(`Sync failed: ${(err as Error).message}`);
    }
  };

  const handleToggleAppMode = async () => {
    const nextMode: AppMode = appMode === "dev" ? "prod" : "dev";
    setModeSwitching(true);
    try {
      const res = await api.setAppMode(nextMode);
      setAppMode(res.mode);
      notify(res.message);
    } catch (err) {
      notify(`Mode switch failed: ${(err as Error).message}`);
    } finally {
      setModeSwitching(false);
    }
  };

  const handleAutoDispatch = async () => {
    try {
      const res = await api.autoDispatch();
      notify(
        res.count > 0
          ? `Auto-dispatched ${res.count} job(s) to best matching idle printers`
          : "No idle matching printers available for queued jobs right now"
      );
    } catch (err) {
      notify(`Dispatch error: ${(err as Error).message}`);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#121212] text-neutral-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        printers={printers}
        jobs={jobs}
        wsConnected={wsConnected}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Compact Mainsail-style Top AppBar */}
        <header className="h-14 px-5 bg-[#1F1F1F] border-b border-[#2E2E2E] flex items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-sm font-semibold tracking-wide uppercase text-neutral-200 truncate">
              {selectedPrinter
                ? `Printer Control • ${selectedPrinter.name}`
                : activeTab === "fleet"
                ? "Fleet Dashboard"
                : activeTab === "slicer"
                ? "OrcaSlicer Studio — 3D Plate & G-Code Preview"
                : activeTab === "queue"
                ? "Priority Queue & Auto-Slicing"
                : activeTab === "cameras"
                ? "Multi-Printer Webcams"
                : activeTab === "inventory"
                ? "Filament & Resin Inventory"
                : activeTab === "maintenance"
                ? "Machine Maintenance & Spare Parts"
                : activeTab === "analytics"
                ? "Print History & Analytics"
                : "Machine & Website Sync Settings"}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Global DEV / PROD Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={appMode === "prod"}
              disabled={modeSwitching}
              onClick={handleToggleAppMode}
              title="Toggle between DEV (Simulator) and PROD (Live Hardware)"
              className={`flex items-center gap-2 px-2.5 py-1 rounded-full border text-[11px] font-mono font-semibold transition-all disabled:opacity-50 ${
                appMode === "prod"
                  ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-300"
                  : "bg-amber-500/15 border-amber-500/50 text-amber-300"
              }`}
            >
              <span className={appMode === "dev" ? "text-amber-200" : "text-neutral-500"}>DEV</span>
              <span
                className={`relative inline-flex h-3.5 w-7 items-center rounded-full transition-colors ${
                  appMode === "prod" ? "bg-emerald-500" : "bg-amber-500"
                }`}
              >
                <span
                  className={`inline-block h-2.5 w-2.5 transform rounded-full bg-neutral-950 transition-transform ${
                    appMode === "prod" ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
              <span className={appMode === "prod" ? "text-emerald-200" : "text-neutral-500"}>PROD</span>
            </button>

            {appMode === "dev" && (
              <button
                onClick={handleSimulateQuote}
                className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-[#333333] text-indigo-300 border border-[#383838] flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" /> Sim Quote
              </button>
            )}
            <button
              onClick={handleSyncWebsite}
              className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-[#333333] text-neutral-200 border border-[#383838] flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Sync
            </button>
            <button
              onClick={handleAutoDispatch}
              className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-emerald-500/20 text-emerald-300 border border-[#383838] flex items-center gap-1.5"
            >
              <Zap className="w-3.5 h-3.5" /> Dispatch
            </button>
            <button
              onClick={() => setShowAddPrinter(true)}
              className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-[#333333] text-[#69B1FF] border border-[#383838] flex items-center gap-1.5"
            >
              <Cpu className="w-3.5 h-3.5" /> + Add Printer
            </button>
            <button
              onClick={() => setShowNewQuote(true)}
              className="px-3 py-1.5 text-xs font-semibold rounded bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> New Quote
            </button>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="p-5 flex-1 overflow-y-auto">
          {selectedPrinter ? (
            <PrinterWorkspace
              printer={selectedPrinter}
              printers={printers}
              camTick={camTick}
              onSelectPrinter={(id) => setSelectedPrinterId(id)}
              onBack={() => setSelectedPrinterId(null)}
              onNotify={notify}
              onControl={handleControl}
            />
          ) : (
            <>
              {activeTab === "fleet" && (
                <FleetOverview
                  printers={printers}
                  jobs={jobs}
                  camTick={camTick}
                  onOpenDetail={(p) => setSelectedPrinterId(p.id)}
                  onControl={handleControl}
                  onNotify={notify}
                />
              )}
              {activeTab === "slicer" && (
                <SlicerStudioView printers={printers} jobs={jobs} onNotify={notify} />
              )}
              {activeTab === "queue" && (
                <ProductionQueue
                  jobs={jobs}
                  printers={printers}
                  activity={activity}
                  onNotify={notify}
                />
              )}
              {activeTab === "cameras" && (
                <CameraWall
                  printers={printers}
                  camTick={camTick}
                  onOpenDetail={(p) => setSelectedPrinterId(p.id)}
                />
              )}
              {activeTab === "inventory" && (
                <InventoryView printers={printers} onNotify={notify} />
              )}
              {activeTab === "maintenance" && <MaintenanceView onNotify={notify} />}
              {activeTab === "analytics" && <AnalyticsView onNotify={notify} />}
              {activeTab === "settings" && (
                <SettingsView
                  printers={printers}
                  appMode={appMode}
                  onToggleAppMode={handleToggleAppMode}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      {showNewQuote && (
        <NewQuoteModal
          printers={printers}
          onClose={() => setShowNewQuote(false)}
          onCreated={notify}
        />
      )}

      {showAddPrinter && (
        <AddPrinterModal
          onClose={() => setShowAddPrinter(false)}
          onCreated={(msg, newId) => {
            notify(msg);
            setSelectedPrinterId(newId);
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#272727] border border-[#1677FF]/60 text-white text-xs font-medium px-4 py-3 rounded-lg shadow-2xl max-w-md">
          {toast}
        </div>
      )}
    </div>
  );
}
