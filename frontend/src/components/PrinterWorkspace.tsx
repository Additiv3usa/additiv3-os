import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Droplets,
  ExternalLink,
  Fan,
  Layers,
  Lightbulb,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Save,
  Send,
  Settings2,
  Square,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import { api, colorToCss } from "../api";
import type { AmsSlot, Printer } from "../types";
import { CameraPlayer } from "./CameraPlayer";
import { MotionXyzPanel } from "./MotionXyzPanel";
import { TempChartPanel } from "./TempChartPanel";

interface Props {
  printer: Printer;
  printers: Printer[];
  camTick: number;
  onSelectPrinter: (id: string) => void;
  onBack: () => void;
  onNotify: (msg: string) => void;
  onControl: (id: string, action: "pause" | "resume" | "cancel" | "bed_cleared") => void;
}

export const PrinterWorkspace: React.FC<Props> = ({
  printer,
  printers,
  camTick,
  onSelectPrinter,
  onBack,
  onNotify,
  onControl,
}) => {
  const isSla = printer.process === "SLA";
  const telem = printer.telemetry || {};
  const hmsErrors = telem.hms_errors || [];
  const amsUnits = telem.ams_units || [];
  const lightIsOn = (telem.chamber_light || "").toLowerCase() === "on";

  const [cmdBusy, setCmdBusy] = useState(false);
  const [camRefresh, setCamRefresh] = useState(0);
  const [partFan, setPartFan] = useState(telem.cooling_fan_pct ?? 0);
  const [auxFan, setAuxFan] = useState(telem.aux_fan_pct ?? 0);
  const [exhaustFan, setExhaustFan] = useState(telem.chamber_fan_pct ?? 0);
  const [previewFailed, setPreviewFailed] = useState(false);

  // Rename state
  const [renaming, setRenaming] = useState(false);
  const [printerName, setPrinterName] = useState(printer.name);
  const [syncingName, setSyncingName] = useState(false);

  // G-Code Console
  const [consoleLogs, setConsoleLogs] = useState<Array<{ ts: string; dir: string; text: string }>>([]);
  const [gcodeInput, setGcodeInput] = useState("");

  // Hardware & Material Settings Panel + Modular Panel Collapse Persistence
  const [configOpen, setConfigOpen] = useState(false);
  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem("additiv3_collapsed_panels");
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("additiv3_collapsed_panels", JSON.stringify(collapsedPanels));
    } catch {
      /* ignore */
    }
  }, [collapsedPanels]);

  const togglePanel = (key: string) =>
    setCollapsedPanels((prev) => ({ ...prev, [key]: !prev[key] }));

  const setAllPanelsCollapsed = (val: boolean) => {
    const keys = ["status", "webcam", "motion", "macros", "temperatures", "ams", "fans", "console"];
    const next: Record<string, boolean> = {};
    for (const k of keys) next[k] = val;
    setCollapsedPanels(next);
    setConfigOpen(!val);
  };
  const [loadedMaterial, setLoadedMaterial] = useState(printer.loaded_material);
  const [loadedColor, setLoadedColor] = useState(printer.loaded_color);
  const [amsSlots, setAmsSlots] = useState<AmsSlot[]>(printer.ams_slots);
  const [simulationMode, setSimulationMode] = useState(printer.simulation_mode);
  const [ipAddress, setIpAddress] = useState(printer.ip_address);
  const [port, setPort] = useState(String(printer.port));
  const [serialNumber, setSerialNumber] = useState(printer.serial_number);
  const [accessCode, setAccessCode] = useState(printer.access_code);
  const [apiKey, setApiKey] = useState(printer.api_key);
  const [cameraUrl, setCameraUrl] = useState(printer.camera_url);
  const [saving, setSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [connReport, setConnReport] = useState<{
    ok: boolean;
    suggested_camera_url?: string;
    checks: Array<{ step: string; ok: boolean; detail: string }>;
  } | null>(null);

  // Sync local form state when switching printers via top switcher bar
  useEffect(() => {
    setPrinterName(printer.name);
    setRenaming(false);
    setLoadedMaterial(printer.loaded_material);
    setLoadedColor(printer.loaded_color);
    setAmsSlots(printer.ams_slots);
    setSimulationMode(printer.simulation_mode);
    setIpAddress(printer.ip_address);
    setPort(String(printer.port));
    setSerialNumber(printer.serial_number);
    setAccessCode(printer.access_code);
    setApiKey(printer.api_key);
    setCameraUrl(printer.camera_url);
    setPartFan(printer.telemetry?.cooling_fan_pct ?? 0);
    setAuxFan(printer.telemetry?.aux_fan_pct ?? 0);
    setExhaustFan(printer.telemetry?.chamber_fan_pct ?? 0);
    setPreviewFailed(false);
    setConnReport(null);
    api
      .getConsoleLogs(printer.id)
      .then(setConsoleLogs)
      .catch(() => setConsoleLogs([]));
  }, [printer.id]);

  // Reflect live auto-synced device names when not editing the rename box
  useEffect(() => {
    if (!renaming) {
      setPrinterName(printer.name);
    }
  }, [printer.name, renaming]);

  const sendCmd = async (command: string, params: Record<string, unknown> = {}) => {
    setCmdBusy(true);
    try {
      const res = await api.sendPrinterCommand(printer.id, command, params);
      if (res.console) setConsoleLogs(res.console);
      onNotify(res.message);
    } catch (err) {
      onNotify(`Command error: ${(err as Error).message}`);
    } finally {
      setCmdBusy(false);
    }
  };

  const handleSendGcode = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = gcodeInput.trim();
    if (!trimmed) return;
    setGcodeInput("");
    await sendCmd("gcode", { script: trimmed });
  };

  const isP1OrA1 =
    printer.model.toUpperCase().includes("P1") ||
    printer.model.toUpperCase().startsWith("A1");

  const updateBambuAutoCam = (nextIp: string, nextCode: string) => {
    if (printer.adapter_type !== "bambu_mqtt") return;
    const ipClean = nextIp.trim().replace(/[<>]/g, "");
    const codeClean = nextCode.trim();
    if (!ipClean || !codeClean) return;
    if (isP1OrA1) {
      const isAuto =
        !cameraUrl.trim() ||
        cameraUrl.startsWith("bambu6000://") ||
        (cameraUrl.startsWith("rtsps://bblp:") && cameraUrl.includes(":322/streaming/live/1"));
      if (isAuto) {
        setCameraUrl(`bambu6000://${ipClean}`);
      }
      return;
    }
    const isTemplate =
      !cameraUrl.trim() ||
      cameraUrl.includes("<ACCESS_CODE>") ||
      cameraUrl.includes("<PRINTER_IP>") ||
      (cameraUrl.startsWith("rtsps://bblp:") && cameraUrl.includes(":322/streaming/live/1"));
    if (isTemplate) {
      setCameraUrl(`rtsps://bblp:${codeClean}@${ipClean}:322/streaming/live/1`);
    }
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await api.uploadPrinterCover(printer.id, file);
      setCamRefresh((n) => n + 1);
      onNotify(`Uploaded custom cover image for ${printer.name}`);
    } catch (err) {
      onNotify(`Cover upload failed: ${(err as Error).message}`);
    } finally {
      e.target.value = "";
    }
  };

  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      await api.updatePrinter(printer.id, {
        name: printerName.trim() || printer.name,
        loaded_material: loadedMaterial,
        loaded_color: loadedColor,
        ams_slots: amsSlots,
        simulation_mode: simulationMode,
        ip_address: ipAddress,
        port: Number(port) || printer.port,
        serial_number: serialNumber,
        access_code: accessCode,
        api_key: apiKey,
        camera_url: cameraUrl,
      });
      setRenaming(false);
      onNotify(`Saved configuration for ${printerName.trim() || printer.name}`);
    } catch (err) {
      onNotify(`Save error: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = printerName.trim();
    if (!trimmed) return;
    try {
      await api.updatePrinter(printer.id, { name: trimmed });
      setRenaming(false);
      onNotify(`Renamed printer to '${trimmed}'`);
    } catch (err) {
      onNotify(`Rename failed: ${(err as Error).message}`);
    }
  };

  const handleSyncDeviceName = async () => {
    setSyncingName(true);
    try {
      const res = await api.syncPrinterName(printer.id);
      if (res.synced && res.device_name) {
        setPrinterName(res.device_name);
      }
      onNotify(res.message);
    } catch (err) {
      onNotify(`Name sync failed: ${(err as Error).message}`);
    } finally {
      setSyncingName(false);
    }
  };

  const handleDeletePrinter = async () => {
    if (!window.confirm(`Delete '${printer.name}' from your fleet? This cannot be undone.`)) {
      return;
    }
    try {
      const res = await api.deletePrinter(printer.id);
      onNotify(res.message);
      onBack();
    } catch (err) {
      onNotify(`Delete failed: ${(err as Error).message}`);
    }
  };

  const handleAllFans = async (pct: number) => {
    setPartFan(pct);
    setAuxFan(pct);
    setExhaustFan(pct);
    await sendCmd("set_all_fans", { pct });
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setConnReport(null);
    try {
      await api.updatePrinter(printer.id, {
        simulation_mode: simulationMode,
        ip_address: ipAddress,
        port: Number(port) || printer.port,
        serial_number: serialNumber,
        access_code: accessCode,
        api_key: apiKey,
        camera_url: cameraUrl,
      });
      const rep = await api.testPrinterConnection(printer.id);
      setConnReport(rep);
      if (rep.suggested_camera_url && !cameraUrl) {
        setCameraUrl(rep.suggested_camera_url);
      }
    } catch (err) {
      onNotify(`Test failed: ${(err as Error).message}`);
    } finally {
      setTestingConn(false);
    }
  };

  const updateSlot = (idx: number, field: keyof AmsSlot, value: string) => {
    setAmsSlots((prev) =>
      prev.map((s, i) =>
        i === idx
          ? { ...s, [field]: value, ...(field === "color" ? { hex: colorToCss(value) } : {}) }
          : s
      )
    );
  };

  const statusDot = (st: string) =>
    st === "printing"
      ? "bg-emerald-400"
      : st === "idle"
      ? "bg-[#1677FF]"
      : st === "bed_clear_wait" || st === "paused"
      ? "bg-amber-400"
      : st === "error"
      ? "bg-rose-500"
      : "bg-neutral-600";

  return (
    <div className="space-y-4">
      {/* Top 12-Printer Mainsail Quick Switcher Strip */}
      <div className="bg-[#1A1A1A] border border-[#2E2E2E] rounded-lg px-3 py-2 flex items-center gap-2 overflow-x-auto">
        <button
          onClick={onBack}
          className="px-2.5 py-1.5 rounded bg-[#272727] hover:bg-[#333333] text-neutral-200 text-xs font-medium flex items-center gap-1.5 shrink-0 border border-[#383838]"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Fleet Grid
        </button>
        <div className="h-5 w-px bg-[#303030] shrink-0" />
        <div className="flex items-center gap-1.5 flex-1">
          {printers.map((p) => {
            const active = p.id === printer.id;
            return (
              <button
                key={p.id}
                onClick={() => onSelectPrinter(p.id)}
                className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 shrink-0 border transition-colors ${
                  active
                    ? "bg-[#1677FF]/20 border-[#1677FF] text-white"
                    : "bg-[#222222] border-[#2E2E2E] text-neutral-400 hover:text-white hover:bg-[#2A2A2A]"
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${statusDot(p.status)}`} />
                <span className="truncate max-w-[130px]">{p.name.replace("Bambu Lab ", "").replace("Formlabs ", "")}</span>
              </button>
            );
          })}
        </div>
        <div className="h-5 w-px bg-[#303030] shrink-0" />
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setAllPanelsCollapsed(true)}
            title="Collapse all panels"
            className="px-2 py-1.5 rounded bg-[#272727] hover:bg-[#333333] text-neutral-300 text-[11px] font-medium flex items-center gap-1 border border-[#383838]"
          >
            <ChevronsDownUp className="w-3.5 h-3.5" /> Collapse
          </button>
          <button
            type="button"
            onClick={() => setAllPanelsCollapsed(false)}
            title="Expand all panels"
            className="px-2 py-1.5 rounded bg-[#272727] hover:bg-[#333333] text-neutral-300 text-[11px] font-medium flex items-center gap-1 border border-[#383838]"
          >
            <ChevronsUpDown className="w-3.5 h-3.5" /> Expand
          </button>
        </div>
      </div>

      {/* Active HMS Alerts Banner */}
      {hmsErrors.length > 0 && (
        <div className="bg-rose-500/10 border border-rose-500/40 rounded-lg p-3.5 space-y-2">
          <div className="text-xs font-bold text-rose-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> Active HMS Alerts ({hmsErrors.length})
          </div>
          {hmsErrors.map((err, i) => (
            <div
              key={i}
              className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#181818] border border-rose-500/20 rounded px-3 py-2"
            >
              <div>
                <span className="font-mono font-bold text-rose-300 mr-2">{err.code}</span>
                <span className="text-neutral-200">{err.description}</span>
              </div>
              <a
                href={err.wiki_url}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-[#69B1FF] hover:underline flex items-center gap-1"
              >
                Bambu Wiki <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ))}
        </div>
      )}

      {/* Main 2-Column Mainsail Modular Panel Dashboard */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN (6 cols): Status, Live Webcam, H2D Motion XYZ, Quick Macros */}
        <div className="xl:col-span-6 space-y-4">
          {/* Status Panel */}
          <div className="ms-panel">
            <div
              onClick={() => !renaming && togglePanel("status")}
              className={`ms-panel-header select-none ${
                !renaming ? "cursor-pointer hover:bg-[#2E2E2E] transition-colors" : ""
              }`}
            >
              {renaming ? (
                <form
                  onSubmit={handleQuickRename}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-1.5 flex-1 mr-2"
                >
                  <input
                    autoFocus
                    value={printerName}
                    onChange={(e) => setPrinterName(e.target.value)}
                    className="bg-[#141414] border border-[#1677FF] rounded px-2 py-0.5 text-xs text-white normal-case tracking-normal font-medium flex-1"
                  />
                  <button type="submit" className="px-2 py-0.5 rounded bg-[#1677FF] text-white text-[11px] normal-case">
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPrinterName(printer.name);
                      setRenaming(false);
                    }}
                    className="px-2 py-0.5 rounded bg-[#333333] text-neutral-300 text-[11px] normal-case"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <span className="flex items-center gap-2 min-w-0">
                  <span className="-ml-1 text-neutral-400 shrink-0">
                    {collapsedPanels.status ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </span>
                  <Activity className="w-4 h-4 text-[#1677FF] shrink-0" />
                  <span className="truncate">{printer.name}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenaming(true);
                    }}
                    title="Rename Printer"
                    className="p-1 rounded hover:bg-[#363636] text-neutral-400 hover:text-white"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  {printer.process === "FDM" && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSyncDeviceName();
                      }}
                      disabled={syncingName}
                      title="Sync Device Name from Printer"
                      className="p-1 rounded hover:bg-[#363636] text-neutral-400 hover:text-[#69B1FF] disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${syncingName ? "animate-spin" : ""}`} />
                    </button>
                  )}
                </span>
              )}
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#181818] border border-[#343434] text-neutral-300">
                  {printer.process} • {printer.build_x_mm}×{printer.build_y_mm}×{printer.build_z_mm}mm
                </span>
                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded uppercase ${
                    printer.status === "printing"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : printer.status === "idle"
                      ? "bg-[#1677FF]/20 text-[#69B1FF]"
                      : printer.status === "bed_clear_wait"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-neutral-700 text-neutral-300"
                  }`}
                >
                  {printer.status.replace("_", " ")}
                </span>
              </div>
            </div>

            {!collapsedPanels.status && <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    {printer.current_job_name || telem.subtask_name || "Standby — Ready for next job"}
                  </div>
                  <div className="text-xs text-neutral-400 font-mono mt-0.5 flex flex-wrap gap-3">
                    <span>
                      Material: <strong className="text-neutral-200">{printer.loaded_material} ({printer.loaded_color})</strong>
                    </span>
                    {telem.total_layer_num ? (
                      <span>
                        Layer <strong className="text-[#69B1FF]">{telem.layer_num || 0} / {telem.total_layer_num}</strong>
                      </span>
                    ) : null}
                    {printer.status === "printing" && (
                      <span>
                        ETA: <strong className="text-emerald-400">{printer.eta_minutes}m</strong>
                      </span>
                    )}
                  </div>
                </div>
                {printer.current_job_id && !previewFailed && (
                  <img
                    src={`/api/jobs/${printer.current_job_id}/preview`}
                    alt="Plate"
                    onError={() => setPreviewFailed(true)}
                    className="w-14 h-14 rounded border border-[#343434] bg-[#141414] object-contain shrink-0"
                  />
                )}
              </div>

              {(printer.status === "printing" || printer.status === "paused") && (
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-neutral-400">Progress</span>
                    <span className="text-white font-bold">{printer.progress_pct.toFixed(1)}%</span>
                  </div>
                  <div className="h-2 bg-[#141414] rounded-full overflow-hidden border border-[#2E2E2E]">
                    <div
                      className={`h-full transition-all duration-500 ${
                        printer.status === "paused" ? "bg-amber-400" : "bg-[#1677FF]"
                      }`}
                      style={{ width: `${Math.min(100, printer.progress_pct)}%` }}
                    />
                  </div>
                </div>
              )}

              {printer.last_error && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded px-3 py-2 font-mono">
                  {printer.last_error}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {printer.status === "printing" && (
                  <>
                    <button onClick={() => onControl(printer.id, "pause")} className="px-3 py-1.5 text-xs font-semibold rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 flex items-center gap-1.5"><Pause className="w-3.5 h-3.5" /> Pause</button>
                    <button onClick={() => onControl(printer.id, "cancel")} className="px-3 py-1.5 text-xs font-semibold rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 flex items-center gap-1.5"><Square className="w-3.5 h-3.5" /> Cancel</button>
                  </>
                )}
                {printer.status === "paused" && (
                  <>
                    <button onClick={() => onControl(printer.id, "resume")} className="px-3 py-1.5 text-xs font-semibold rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 flex items-center gap-1.5"><Play className="w-3.5 h-3.5" /> Resume</button>
                    <button onClick={() => onControl(printer.id, "cancel")} className="px-3 py-1.5 text-xs font-semibold rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 flex items-center gap-1.5"><Square className="w-3.5 h-3.5" /> Cancel</button>
                  </>
                )}
                {printer.status === "bed_clear_wait" && (
                  <button onClick={() => onControl(printer.id, "bed_cleared")} className="px-3.5 py-1.5 text-xs font-bold rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Bed Cleared — Ready Next Job</button>
                )}
                <button
                  type="button"
                  onClick={() => setConfigOpen((v) => !v)}
                  className="ml-auto px-3 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-[#333333] text-neutral-200 border border-[#383838] flex items-center gap-1.5"
                >
                  <Settings2 className="w-3.5 h-3.5" /> LAN & Config
                </button>
              </div>
            </div>}
          </div>

          {/* Live Webcam / Cover Image Panel */}
          <div className="ms-panel">
            <div
              onClick={() => togglePanel("webcam")}
              className="ms-panel-header cursor-pointer hover:bg-[#2E2E2E] transition-colors select-none"
            >
              <span className="flex items-center gap-2">
                <span className="-ml-1 text-neutral-400">
                  {collapsedPanels.webcam ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </span>
                <Camera className="w-4 h-4 text-[#1677FF]" />{" "}
                {printer.camera_stream_mode === "cover" ? "Printer Cover" : "Webcam"}
              </span>
              <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                <span className="text-[10px] font-mono text-neutral-400 uppercase">
                  {printer.camera_stream_mode === "cover"
                    ? "SLA COVER"
                    : printer.simulation_mode
                    ? "SIMULATED HUD"
                    : printer.camera_stream_mode === "mse"
                    ? "RTSPS H.264 (MSE)"
                    : isP1OrA1
                    ? "P1S TLS PORT 6000"
                    : "LIVE MJPEG"}
                </span>
                {printer.camera_stream_mode === "cover" ? (
                  <label className="px-2 py-0.5 rounded bg-[#1E1E1E] hover:bg-[#333333] text-neutral-300 border border-[#383838] text-[10px] normal-case tracking-normal cursor-pointer">
                    Upload Photo
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={handleCoverUpload}
                    />
                  </label>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCamRefresh((n) => n + 1)}
                    title="Reconnect live camera feed"
                    className="px-2 py-0.5 rounded bg-[#1E1E1E] hover:bg-[#333333] text-neutral-300 border border-[#383838] text-[10px] normal-case tracking-normal flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> Reconnect
                  </button>
                )}
              </div>
            </div>
            {!collapsedPanels.webcam && (
              <div className="aspect-[16/10] bg-[#101010] relative">
                <CameraPlayer printer={printer} camTick={camTick} reconnectNonce={camRefresh} />
              </div>
            )}
          </div>

          {/* Bambu H2D-inspired MOTION XYZ Panel (ALL FDM Printers) */}
          {!isSla && (
            <MotionXyzPanel
              busy={cmdBusy}
              collapsed={Boolean(collapsedPanels.motion)}
              onToggleCollapse={() => togglePanel("motion")}
              onCommand={sendCmd}
            />
          )}

          {/* Mainsail Quick Macros Panel */}
          {!isSla && (
            <div className="ms-panel">
              <div
                onClick={() => togglePanel("macros")}
                className="ms-panel-header cursor-pointer hover:bg-[#2E2E2E] transition-colors select-none"
              >
                <span className="flex items-center gap-2">
                  <span className="-ml-1 text-neutral-400">
                    {collapsedPanels.macros ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </span>
                  <Wrench className="w-4 h-4 text-[#1677FF]" /> Macros
                </span>
              </div>
              {!collapsedPanels.macros && (
              <div className="p-3.5 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  { label: "Home All (G28)", fn: () => sendCmd("home") },
                  { label: "Cooldown All", fn: () => sendCmd("macro", { name: "cooldown" }) },
                  { label: "Park Head", fn: () => sendCmd("macro", { name: "park" }) },
                  { label: "Bed Level", fn: () => sendCmd("macro", { name: "bed_level" }) },
                  { label: "Motors Off (M84)", fn: () => sendCmd("motors_off") },
                  {
                    label: lightIsOn ? "Light: ON" : "Light: OFF",
                    fn: () => sendCmd("chamber_light", { on: !lightIsOn }),
                  },
                ].map((m) => (
                  <button
                    key={m.label}
                    type="button"
                    disabled={cmdBusy}
                    onClick={m.fn}
                    className="py-2 px-3 rounded bg-[#272727] hover:bg-[#1677FF]/25 border border-[#363636] hover:border-[#1677FF]/50 text-xs font-medium text-neutral-100 transition-colors disabled:opacity-40"
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (6 cols): Live Temp Chart + Table, AMS, Fans, G-Code Console, Hardware Config */}
        <div className="xl:col-span-6 space-y-4">
          {/* Mainsail Temperatures Table + Live Rolling Chart */}
          <TempChartPanel
            printer={printer}
            collapsed={Boolean(collapsedPanels.temperatures)}
            onToggleCollapse={() => togglePanel("temperatures")}
            onNotify={onNotify}
          />

          {/* AMS / AMS 2 Pro & Material Panel */}
          <div className="ms-panel">
            <div
              onClick={() => togglePanel("ams")}
              className="ms-panel-header cursor-pointer hover:bg-[#2E2E2E] transition-colors select-none"
            >
              <span className="flex items-center gap-2">
                <span className="-ml-1 text-neutral-400">
                  {collapsedPanels.ams ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </span>
                <Layers className="w-4 h-4 text-[#1677FF]" />{" "}
                {isSla ? "Loaded Resin Tank & Cartridge" : "AMS / Filament Slots"}
              </span>
              <span className="text-[11px] font-mono text-neutral-400">
                {printer.loaded_material} ({printer.loaded_color})
              </span>
            </div>
            {!collapsedPanels.ams && <div className="p-4 space-y-3">
              {isSla && (telem.tank_id || (telem.cartridges && telem.cartridges.length > 0)) ? (
                <div className="space-y-3">
                  {/* Formlabs Resin Tank Telemetry */}
                  <div className="bg-[#171717] border border-[#2E2E2E] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="text-[10px] font-mono uppercase text-neutral-400">Resin Tank</div>
                      <div className="text-sm font-semibold text-white mt-0.5">
                        {telem.tank_material_label || printer.loaded_material}
                        {telem.tank_material_code && (
                          <span className="ml-2 text-[11px] font-mono text-neutral-400">
                            ({telem.tank_material_code})
                          </span>
                        )}
                      </div>
                      {telem.tank_id && (
                        <div className="text-[10px] font-mono text-neutral-500 mt-0.5">
                          Tank ID: {telem.tank_id} {telem.firmware_version ? `• FW ${telem.firmware_version}` : ""}
                        </div>
                      )}
                    </div>
                    <span
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded border ${
                        telem.ready_to_print_now
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                          : "bg-amber-500/15 text-amber-300 border-amber-500/40"
                      }`}
                    >
                      {telem.ready_to_print_now ? "READY TO PRINT NOW" : "QUEUE ONLY"}
                    </span>
                  </div>

                  {/* Formlabs Resin Cartridge Remaining mL & % Gauges */}
                  {telem.cartridges && telem.cartridges.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-mono uppercase text-neutral-400">
                        Resin Cartridge Level
                      </div>
                      {telem.cartridges.map((cart) => (
                        <div
                          key={cart.id}
                          className="bg-[#171717] border border-[#2E2E2E] rounded-lg p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-white">{cart.material_label}</span>
                            <span className="font-mono text-[#13C2C2] font-bold">
                              {cart.remaining_ml} / {cart.original_ml} mL ({cart.remaining_pct}%)
                            </span>
                          </div>
                          <div className="h-2 bg-[#121212] rounded-full overflow-hidden border border-[#2E2E2E]">
                            <div
                              className={`h-full transition-all ${
                                cart.remaining_pct <= 20 ? "bg-amber-400" : "bg-[#13C2C2]"
                              }`}
                              style={{ width: `${cart.remaining_pct}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : amsUnits.length > 0 ? (
                amsUnits.map((unit) => (
                  <div key={unit.id} className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-neutral-200 font-semibold">AMS #{Number(unit.id) + 1}</span>
                      <div className="flex items-center gap-3 text-[11px] text-neutral-400">
                        <span className="flex items-center gap-1 text-[#13C2C2]">
                          <Droplets className="w-3 h-3" />
                          {unit.humidity_raw != null ? `${unit.humidity_raw}% RH` : `Lvl ${unit.humidity || "—"}`}
                        </span>
                        {unit.temp > 0 && <span>{unit.temp.toFixed(1)}°C</span>}
                        {unit.dry_time > 0 && <span className="text-amber-300">Drying {unit.dry_time}m</span>}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {unit.slots.map((slot) => (
                        <div
                          key={slot.slot}
                          className={`rounded-lg p-2.5 border text-xs space-y-1.5 ${
                            slot.active
                              ? "bg-[#1677FF]/15 border-[#1677FF]"
                              : "bg-[#171717] border-[#2E2E2E]"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-mono text-neutral-400">A{slot.slot}</span>
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-white/30"
                              style={{ backgroundColor: slot.hex || colorToCss(slot.color) }}
                            />
                          </div>
                          <div className="font-semibold text-white truncate">{slot.material}</div>
                          {slot.remain_pct != null && (
                            <div className="space-y-0.5">
                              <div className="text-[10px] font-mono text-neutral-400">{slot.remain_pct}%</div>
                              <div className="h-1 bg-[#121212] rounded-full overflow-hidden">
                                <div className="h-full bg-[#1677FF]" style={{ width: `${slot.remain_pct}%` }} />
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-neutral-400">Loaded Material</label>
                    <input
                      value={loadedMaterial}
                      onChange={(e) => setLoadedMaterial(e.target.value)}
                      className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400">Color</label>
                    <input
                      value={loadedColor}
                      onChange={(e) => setLoadedColor(e.target.value)}
                      className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              )}

              {telem.external_spool && (
                <div className="flex items-center justify-between text-xs bg-[#171717] border border-[#2E2E2E] rounded px-3 py-2">
                  <span className="text-neutral-400">External Spool</span>
                  <span className="text-white font-medium flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full border border-white/30" style={{ backgroundColor: telem.external_spool.hex }} />
                    {telem.external_spool.material} ({telem.external_spool.color})
                  </span>
                </div>
              )}
            </div>}
          </div>

          {/* Mainsail Fans & Miscellaneous Panel */}
          {!isSla && (
            <div className="ms-panel">
              <div
                onClick={() => togglePanel("fans")}
                className="ms-panel-header flex-wrap cursor-pointer hover:bg-[#2E2E2E] transition-colors select-none"
              >
                <span className="flex items-center gap-2">
                  <span className="-ml-1 text-neutral-400">
                    {collapsedPanels.fans ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </span>
                  <Fan className="w-4 h-4 text-[#1677FF]" /> Fans & Miscellaneous
                </span>
                <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    disabled={cmdBusy}
                    onClick={() => handleAllFans(0)}
                    className="px-2 py-1 rounded text-[11px] font-semibold normal-case tracking-normal bg-[#1E1E1E] hover:bg-rose-500/20 text-neutral-200 hover:text-rose-300 border border-[#383838] disabled:opacity-40"
                  >
                    All Fans OFF
                  </button>
                  <button
                    type="button"
                    disabled={cmdBusy}
                    onClick={() => handleAllFans(100)}
                    className="px-2 py-1 rounded text-[11px] font-semibold normal-case tracking-normal bg-[#1677FF]/20 hover:bg-[#1677FF]/35 text-[#69B1FF] border border-[#1677FF]/50 disabled:opacity-40"
                  >
                    All Fans 100%
                  </button>
                  <button
                    type="button"
                    disabled={cmdBusy}
                    onClick={() => sendCmd("chamber_light", { on: !lightIsOn })}
                    className={`px-2 py-1 rounded text-[11px] font-medium normal-case tracking-normal border flex items-center gap-1 ${
                      lightIsOn
                        ? "bg-amber-500/20 text-amber-200 border-amber-500/40"
                        : "bg-[#1E1E1E] text-neutral-300 border-[#383838]"
                    }`}
                  >
                    <Lightbulb className="w-3 h-3" /> {lightIsOn ? "ON" : "OFF"}
                  </button>
                </div>
              </div>
              {!collapsedPanels.fans && <div className="p-4 space-y-2.5">
                {(
                  [
                    ["part", "Part Cooling Fan", partFan, setPartFan],
                    ["aux", "Auxiliary Fan", auxFan, setAuxFan],
                    ["exhaust", "Chamber / Exhaust", exhaustFan, setExhaustFan],
                  ] as const
                ).map(([key, label, val, setter]) => (
                  <div key={key} className="flex items-center gap-3 text-xs">
                    <span className="w-32 text-neutral-300">{label}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={val}
                      onChange={(e) => setter(Number(e.target.value))}
                      className="flex-1 accent-[#1677FF]"
                    />
                    <span className="w-10 text-right font-mono text-neutral-200">{val}%</span>
                    <button
                      disabled={cmdBusy}
                      onClick={() => sendCmd("set_fan", { fan: key, pct: val })}
                      className="px-2.5 py-1 rounded bg-[#272727] hover:bg-[#1677FF] text-neutral-200 hover:text-white border border-[#383838] text-[11px] font-semibold transition-colors"
                    >
                      Set
                    </button>
                  </div>
                ))}
              </div>}
            </div>
          )}

          {/* Mainsail G-Code Console Panel */}
          {!isSla && (
            <div className="ms-panel">
              <div
                onClick={() => togglePanel("console")}
                className="ms-panel-header cursor-pointer hover:bg-[#2E2E2E] transition-colors select-none"
              >
                <span className="flex items-center gap-2">
                  <span className="-ml-1 text-neutral-400">
                    {collapsedPanels.console ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </span>
                  <Terminal className="w-4 h-4 text-[#1677FF]" /> Console
                </span>
                <span className="text-[10px] font-mono text-neutral-400">G-CODE TERMINAL</span>
              </div>
              {!collapsedPanels.console && (
              <>
              <div className="p-3 bg-[#141414] font-mono text-[11px] space-y-1 max-h-44 overflow-y-auto">
                {consoleLogs.length === 0 ? (
                  <div className="text-neutral-500">
                    Ready — send any G-code command below (e.g. G28, M105, M84, M106 S255).
                  </div>
                ) : (
                  consoleLogs.map((entry, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span
                        className={`shrink-0 ${
                          entry.dir === "tx"
                            ? "text-[#69B1FF]"
                            : entry.dir === "err"
                            ? "text-rose-400"
                            : "text-emerald-400"
                        }`}
                      >
                        {entry.dir === "tx" ? ">" : entry.dir === "err" ? "!" : "<"}
                      </span>
                      <span className="text-neutral-200 break-all">{entry.text}</span>
                    </div>
                  ))
                )}
              </div>
              <form
                onSubmit={handleSendGcode}
                className="p-2 bg-[#1A1A1A] border-t border-[#2C2C2C] flex items-center gap-2"
              >
                <input
                  value={gcodeInput}
                  onChange={(e) => setGcodeInput(e.target.value)}
                  placeholder="Send G-code command (e.g. G28, M104 S215)..."
                  className="flex-1 bg-[#121212] border border-[#343434] focus:border-[#1677FF] outline-none rounded px-3 py-1.5 text-xs font-mono text-white"
                />
                <button
                  type="submit"
                  disabled={cmdBusy}
                  className="px-3 py-1.5 rounded bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </form>
              </>
              )}
            </div>
          )}

          {/* Collapsible Hardware LAN & Dispatcher Configuration Panel */}
          <div className="ms-panel">
            <button
              type="button"
              onClick={() => setConfigOpen((v) => !v)}
              className="w-full ms-panel-header hover:bg-[#2E2E2E] transition-colors"
            >
              <span className="flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-[#1677FF]" /> Hardware LAN & Material Config
              </span>
              {configOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>

            {configOpen && (
              <div className="p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-neutral-400">Per-Printer Runtime Mode</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!simulationMode}
                    onClick={() => setSimulationMode((v) => !v)}
                    className={`flex items-center gap-2 px-2.5 py-1 rounded-full border text-[11px] font-mono font-semibold ${
                      !simulationMode
                        ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-300"
                        : "bg-amber-500/15 border-amber-500/50 text-amber-300"
                    }`}
                  >
                    <span>DEV</span>
                    <span className={`relative inline-flex h-3.5 w-7 items-center rounded-full ${!simulationMode ? "bg-emerald-500" : "bg-amber-500"}`}>
                      <span className={`inline-block h-2.5 w-2.5 transform rounded-full bg-neutral-950 transition-transform ${!simulationMode ? "translate-x-3.5" : "translate-x-0.5"}`} />
                    </span>
                    <span>PROD</span>
                  </button>
                </div>

                <div>
                  <label className="text-[11px] text-neutral-400">Printer Display Name</label>
                  <input
                    value={printerName}
                    onChange={(e) => setPrinterName(e.target.value)}
                    className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] text-neutral-400">Active Material</label>
                    <input value={loadedMaterial} onChange={(e) => setLoadedMaterial(e.target.value)} className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400">Active Color</label>
                    <input value={loadedColor} onChange={(e) => setLoadedColor(e.target.value)} className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white" />
                  </div>
                </div>

                {amsSlots.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-neutral-400">AMS Dispatcher Slot Mapping</div>
                    {amsSlots.map((slot, idx) => (
                      <div key={slot.slot} className="grid grid-cols-[36px_1fr_1fr] gap-2 items-center">
                        <span className="text-xs font-mono text-neutral-400">#{slot.slot}</span>
                        <input value={slot.material} onChange={(e) => updateSlot(idx, "material", e.target.value)} className="bg-[#141414] border border-[#343434] rounded px-2 py-1 text-xs text-white" />
                        <input value={slot.color} onChange={(e) => updateSlot(idx, "color", e.target.value)} className="bg-[#141414] border border-[#343434] rounded px-2 py-1 text-xs text-white" />
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="text-[11px] text-neutral-400">LAN IP Address</label>
                    <input
                      value={ipAddress}
                      onChange={(e) => {
                        setIpAddress(e.target.value);
                        updateBambuAutoCam(e.target.value, accessCode);
                      }}
                      className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400">Port</label>
                    <input value={port} onChange={(e) => setPort(e.target.value)} className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
                  </div>
                </div>

                {printer.adapter_type === "bambu_mqtt" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-neutral-400">Serial Number</label>
                      <input value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
                    </div>
                    <div>
                      <label className="text-[11px] text-neutral-400">LAN Access Code (8 chars)</label>
                      <input
                        value={accessCode}
                        onChange={(e) => {
                          setAccessCode(e.target.value);
                          updateBambuAutoCam(ipAddress, e.target.value);
                        }}
                        className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                      />
                    </div>
                  </div>
                )}

                {printer.adapter_type === "qidi_moonraker" && (
                  <div>
                    <label className="text-[11px] text-neutral-400">Moonraker API Key (optional)</label>
                    <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
                  </div>
                )}

                {printer.adapter_type === "formlabs_local" && (
                  <div>
                    <label className="text-[11px] text-neutral-400">Formlabs Serial / Device ID</label>
                    <input value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
                  </div>
                )}

                <div>
                  <label className="text-[11px] text-neutral-400">Camera Stream URL (blank = auto-detect)</label>
                  <input value={cameraUrl} onChange={(e) => setCameraUrl(e.target.value)} className="mt-1 w-full bg-[#141414] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
                </div>

                {connReport && (
                  <div className="bg-[#141414] border border-[#2E2E2E] rounded p-2.5 space-y-1.5 text-xs">
                    {connReport.checks.map((chk, i) => (
                      <div key={i} className="flex items-start justify-between gap-2">
                        <span className={chk.ok ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>
                          {chk.ok ? "✓" : "✗"} {chk.step}
                        </span>
                        <span className="text-neutral-300 text-right font-mono text-[11px]">{chk.detail}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={testingConn}
                      onClick={handleTestConnection}
                      className="px-3 py-1.5 text-xs font-semibold rounded bg-[#272727] hover:bg-[#333333] text-[#69B1FF] border border-[#383838] disabled:opacity-40"
                    >
                      {testingConn ? "Testing LAN..." : "Save & Test Connection"}
                    </button>
                    <button
                      type="button"
                      onClick={handleDeletePrinter}
                      className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#272727] hover:bg-rose-500/20 text-rose-400 border border-[#383838] flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveConfig}
                    className="px-4 py-1.5 text-xs font-semibold rounded bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Save className="w-3.5 h-3.5" /> {saving ? "Saving..." : "Save Config"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
