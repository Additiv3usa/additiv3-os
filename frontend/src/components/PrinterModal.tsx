import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Droplets,
  ExternalLink,
  Fan,
  Flame,
  Gauge,
  Home,
  Lightbulb,
  Minus,
  Pause,
  Play,
  Plus,
  Save,
  Snowflake,
  Square,
  Thermometer,
  Wind,
  X,
} from "lucide-react";
import { api, colorToCss } from "../api";
import type { AmsSlot, Printer } from "../types";
import { CameraPlayer } from "./CameraPlayer";

interface Props {
  printer: Printer;
  camTick: number;
  onClose: () => void;
  onSaved: (msg: string) => void;
  onControl: (id: string, action: "pause" | "resume" | "cancel" | "bed_cleared") => void;
}

export const PrinterModal: React.FC<Props> = ({
  printer,
  camTick,
  onClose,
  onSaved,
  onControl,
}) => {
  const isSla = printer.process === "SLA";
  const telem = printer.telemetry || {};
  const hmsErrors = telem.hms_errors || [];
  const amsUnits = telem.ams_units || [];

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

  const [nozzleTarget, setNozzleTarget] = useState(Math.round(printer.nozzle_target));
  const [bedTarget, setBedTarget] = useState(Math.round(printer.bed_target));
  const [chamberTarget, setChamberTarget] = useState(Math.round(printer.chamber_target));
  const [tempBusy, setTempBusy] = useState(false);

  const [partFan, setPartFan] = useState(telem.cooling_fan_pct ?? 0);
  const [auxFan, setAuxFan] = useState(telem.aux_fan_pct ?? 0);
  const [exhaustFan, setExhaustFan] = useState(telem.chamber_fan_pct ?? 0);
  const [jogStep, setJogStep] = useState<1 | 10 | 50>(10);
  const [cmdBusy, setCmdBusy] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  const [testingConn, setTestingConn] = useState(false);
  const [connReport, setConnReport] = useState<{
    ok: boolean;
    suggested_camera_url?: string;
    checks: Array<{ step: string; ok: boolean; detail: string }>;
  } | null>(null);

  const sendCmd = async (command: string, params: Record<string, unknown> = {}) => {
    setCmdBusy(true);
    try {
      const res = await api.sendPrinterCommand(printer.id, command, params);
      onSaved(res.message);
    } catch (err) {
      onSaved(`Command error: ${(err as Error).message}`);
    } finally {
      setCmdBusy(false);
    }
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
      onSaved(`Test failed: ${(err as Error).message}`);
    } finally {
      setTestingConn(false);
    }
  };

  const applyTemperatures = async (override?: {
    nozzle_target?: number;
    bed_target?: number;
    chamber_target?: number;
  }) => {
    setTempBusy(true);
    try {
      const payload =
        override ??
        (isSla
          ? { chamber_target: Math.max(0, Math.min(80, chamberTarget)) }
          : {
              nozzle_target: Math.max(0, Math.min(350, nozzleTarget)),
              bed_target: Math.max(0, Math.min(140, bedTarget)),
              chamber_target: Math.max(0, Math.min(80, chamberTarget)),
            });
      if (payload.nozzle_target !== undefined) setNozzleTarget(payload.nozzle_target);
      if (payload.bed_target !== undefined) setBedTarget(payload.bed_target);
      if (payload.chamber_target !== undefined) setChamberTarget(payload.chamber_target);
      const res = await api.setPrinterTemperatures(printer.id, payload);
      onSaved(res.message);
    } catch (err) {
      onSaved(`Temperature error: ${(err as Error).message}`);
    } finally {
      setTempBusy(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.updatePrinter(printer.id, {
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
      onSaved(`Saved configuration for ${printer.name}`);
      onClose();
    } catch (err) {
      onSaved(`Error: ${(err as Error).message}`);
    } finally {
      setSaving(false);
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

  const lightIsOn = (telem.chamber_light || "").toLowerCase() === "on";
  const curSpeed = telem.speed_level || 2;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-900 border border-slate-700 rounded-2xl w-full max-w-5xl max-h-[93vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between sticky top-0 bg-surface-900/95 backdrop-blur z-20">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2 flex-wrap">
              {printer.name}
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                {printer.brand} {printer.model} • {printer.process}
              </span>
              {telem.total_layer_num ? (
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-[#1677FF]/15 text-[#69B1FF] border border-[#1677FF]/30">
                  Layer {telem.layer_num || 0} / {telem.total_layer_num}
                </span>
              ) : null}
              {telem.wifi_signal ? (
                <span className="text-[11px] font-mono text-slate-400">Wi-Fi {telem.wifi_signal}</span>
              ) : null}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Build Volume: {printer.build_x_mm}×{printer.build_y_mm}×{printer.build_z_mm} mm • Adapter:{" "}
              <span className="font-mono text-[#69B1FF]">{printer.adapter_type}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-surface-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* HMS Error Alerts Banner (ha-bambulab inspired) */}
        {hmsErrors.length > 0 && (
          <div className="mx-5 mt-4 bg-rose-500/10 border border-rose-500/40 rounded-xl p-3.5 space-y-2">
            <div className="text-xs font-bold text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" /> Active HMS Diagnostics ({hmsErrors.length})
            </div>
            {hmsErrors.map((err, i) => (
              <div
                key={i}
                className="flex flex-wrap items-center justify-between gap-2 text-xs bg-surface-950/80 border border-rose-500/20 rounded-lg px-3 py-2"
              >
                <div>
                  <span className="font-mono font-bold text-rose-300 mr-2">{err.code}</span>
                  <span className="text-slate-200">{err.description}</span>
                </div>
                <a
                  href={err.wiki_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-[#69B1FF] hover:underline flex items-center gap-1 shrink-0"
                >
                  Bambu Wiki <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))}
          </div>
        )}

        <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* LEFT COLUMN: Live Video, Plate Preview, Temps, Machine Controls */}
          <div className="space-y-4">
            <div className="relative rounded-xl overflow-hidden border border-slate-800 bg-surface-950 aspect-[16/10]">
              <CameraPlayer printer={printer} camTick={camTick} />
              {printer.current_job_id && !previewFailed && (
                <img
                  src={`/api/jobs/${printer.current_job_id}/preview`}
                  alt="Plate Preview"
                  onError={() => setPreviewFailed(true)}
                  className="absolute bottom-2 right-2 w-20 h-20 rounded-lg border border-slate-600 bg-surface-950/90 object-contain shadow-xl"
                />
              )}
            </div>

            {/* Live Temperature Readout (including H2D Dual-Nozzle L/R) */}
            <div className={`grid ${telem.is_dual_nozzle ? "grid-cols-4" : "grid-cols-3"} gap-2`}>
              <div className="bg-surface-950 border border-slate-800 rounded-xl p-2.5">
                <div className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-orange-400" /> {telem.is_dual_nozzle ? "Nozzle L" : "Nozzle"}
                </div>
                <div className="text-sm font-mono font-bold text-white mt-1">
                  {isSla ? "N/A" : `${printer.nozzle_temp.toFixed(0)}°/${printer.nozzle_target.toFixed(0)}°`}
                </div>
              </div>
              {telem.is_dual_nozzle && (
                <div className="bg-surface-950 border border-slate-800 rounded-xl p-2.5">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 text-amber-400" /> Nozzle R
                  </div>
                  <div className="text-sm font-mono font-bold text-white mt-1">
                    {telem.nozzle2_temp != null
                      ? `${telem.nozzle2_temp.toFixed(0)}°/${(telem.nozzle2_target || 0).toFixed(0)}°`
                      : "—"}
                  </div>
                </div>
              )}
              <div className="bg-surface-950 border border-slate-800 rounded-xl p-2.5">
                <div className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Thermometer className="w-3.5 h-3.5 text-rose-400" /> Bed
                </div>
                <div className="text-sm font-mono font-bold text-white mt-1">
                  {isSla ? "N/A" : `${printer.bed_temp.toFixed(0)}°/${printer.bed_target.toFixed(0)}°`}
                </div>
              </div>
              <div className="bg-surface-950 border border-slate-800 rounded-xl p-2.5">
                <div className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Wind className="w-3.5 h-3.5 text-[#13C2C2]" /> {isSla ? "Tank" : "Chamber"}
                </div>
                <div className="text-sm font-mono font-bold text-white mt-1">
                  {printer.chamber_temp.toFixed(0)}°/{printer.chamber_target.toFixed(0)}°
                </div>
              </div>
            </div>

            {/* Temperature Control Panel */}
            <div className="bg-surface-950/80 border border-slate-800 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Temperature Controls
                </h3>
                <button
                  disabled={tempBusy}
                  onClick={() =>
                    applyTemperatures(
                      isSla
                        ? { chamber_target: 0 }
                        : { nozzle_target: 0, bed_target: 0, chamber_target: 0 }
                    )
                  }
                  className="px-2 py-1 text-[11px] font-medium rounded-md bg-surface-800 hover:bg-slate-700 text-sky-300 border border-slate-700 flex items-center gap-1"
                >
                  <Snowflake className="w-3 h-3" /> Cooldown All (0°C)
                </button>
              </div>

              <div className="space-y-2">
                {!isSla && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-orange-300 w-20 flex items-center gap-1">
                        <Flame className="w-3.5 h-3.5" /> Nozzle
                      </span>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => setNozzleTarget((v) => Math.max(0, v - 5))} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200"><Minus className="w-3 h-3" /></button>
                        <input type="number" min={0} max={350} value={nozzleTarget} onChange={(e) => setNozzleTarget(Math.max(0, Math.min(350, Number(e.target.value) || 0)))} className="w-16 text-center bg-surface-900 border border-slate-700 rounded py-1 text-xs font-mono text-white" />
                        <button type="button" onClick={() => setNozzleTarget((v) => Math.min(350, v + 5))} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200"><Plus className="w-3 h-3" /></button>
                      </div>
                      <button disabled={tempBusy} onClick={() => applyTemperatures({ nozzle_target: nozzleTarget })} className="px-2.5 py-1 text-xs font-semibold rounded bg-orange-500/20 text-orange-200 border border-orange-500/40">Set</button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-rose-300 w-20 flex items-center gap-1">
                        <Thermometer className="w-3.5 h-3.5" /> Bed
                      </span>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => setBedTarget((v) => Math.max(0, v - 5))} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200"><Minus className="w-3 h-3" /></button>
                        <input type="number" min={0} max={140} value={bedTarget} onChange={(e) => setBedTarget(Math.max(0, Math.min(140, Number(e.target.value) || 0)))} className="w-16 text-center bg-surface-900 border border-slate-700 rounded py-1 text-xs font-mono text-white" />
                        <button type="button" onClick={() => setBedTarget((v) => Math.min(140, v + 5))} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200"><Plus className="w-3 h-3" /></button>
                      </div>
                      <button disabled={tempBusy} onClick={() => applyTemperatures({ bed_target: bedTarget })} className="px-2.5 py-1 text-xs font-semibold rounded bg-rose-500/20 text-rose-200 border border-rose-500/40">Set</button>
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#13C2C2] w-20 flex items-center gap-1">
                    <Wind className="w-3.5 h-3.5" /> {isSla ? "Tank" : "Chamber"}
                  </span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setChamberTarget((v) => Math.max(0, v - 5))} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200"><Minus className="w-3 h-3" /></button>
                    <input type="number" min={0} max={80} value={chamberTarget} onChange={(e) => setChamberTarget(Math.max(0, Math.min(80, Number(e.target.value) || 0)))} className="w-16 text-center bg-surface-900 border border-slate-700 rounded py-1 text-xs font-mono text-white" />
                    <button type="button" onClick={() => setChamberTarget((v) => Math.min(80, v + 5))} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200"><Plus className="w-3 h-3" /></button>
                  </div>
                  <button disabled={tempBusy} onClick={() => applyTemperatures({ chamber_target: chamberTarget })} className="px-2.5 py-1 text-xs font-semibold rounded bg-[#13C2C2]/20 text-[#13C2C2] border border-[#13C2C2]/40">Set</button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-1.5">
                {isSla ? (
                  <button disabled={tempBusy} onClick={() => applyTemperatures({ chamber_target: 35 })} className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-purple-500/20 text-purple-200 border border-purple-500/30">
                    Preheat Resin 35°C
                  </button>
                ) : (
                  [
                    { label: "PLA (215/60/32°)", n: 215, b: 60, c: 32 },
                    { label: "PETG (245/75/38°)", n: 245, b: 75, c: 38 },
                    { label: "ABS (265/100/58°)", n: 265, b: 100, c: 58 },
                    { label: "PA-CF (290/100/62°)", n: 290, b: 100, c: 62 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      disabled={tempBusy}
                      onClick={() => applyTemperatures({ nozzle_target: p.n, bed_target: p.b, chamber_target: p.c })}
                      className="px-2 py-1 text-[11px] font-mono rounded-md bg-surface-800 hover:bg-surface-700 text-slate-200 border border-slate-700"
                    >
                      {p.label}
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Machine Controls: Light, Speed Profile, Fans, Axis Jog & Filament (ha-bambulab) */}
            {!isSla && (
              <div className="bg-surface-950/80 border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Machine Controls
                  </h3>
                  <button
                    disabled={cmdBusy}
                    onClick={() => sendCmd("chamber_light", { on: !lightIsOn })}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border flex items-center gap-1.5 ${
                      lightIsOn
                        ? "bg-amber-500/20 text-amber-200 border-amber-500/40"
                        : "bg-surface-800 text-slate-300 border-slate-700"
                    }`}
                  >
                    <Lightbulb className="w-3.5 h-3.5" /> Chamber Light: {lightIsOn ? "ON" : "OFF"}
                  </button>
                </div>

                {/* Speed Profile */}
                <div className="space-y-1">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5 text-[#1677FF]" /> Print Speed Profile
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { lvl: 1, name: "Silent", pct: "50%" },
                      { lvl: 2, name: "Standard", pct: "100%" },
                      { lvl: 3, name: "Sport", pct: "124%" },
                      { lvl: 4, name: "Ludicrous", pct: "166%" },
                    ].map((s) => (
                      <button
                        key={s.lvl}
                        disabled={cmdBusy}
                        onClick={() => sendCmd("speed_profile", { level: s.lvl })}
                        className={`py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                          curSpeed === s.lvl
                            ? "bg-[#1677FF]/20 border-[#1677FF] text-[#69B1FF]"
                            : "bg-surface-900 border-slate-800 text-slate-400 hover:text-white"
                        }`}
                      >
                        <div>{s.name}</div>
                        <div className="text-[9px] font-mono opacity-75">{s.pct}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Fans */}
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  <div className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Fan className="w-3.5 h-3.5 text-[#13C2C2]" /> Fan Speeds
                  </div>
                  {(
                    [
                      ["part", "Part Cooling", partFan, setPartFan],
                      ["aux", "Aux Fan", auxFan, setAuxFan],
                      ["exhaust", "Exhaust / Chm", exhaustFan, setExhaustFan],
                    ] as const
                  ).map(([key, label, val, setter]) => (
                    <div key={key} className="flex items-center gap-2 text-xs">
                      <span className="w-24 text-slate-300 text-[11px]">{label}</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={10}
                        value={val}
                        onChange={(e) => setter(Number(e.target.value))}
                        className="flex-1 accent-[#1677FF]"
                      />
                      <span className="w-9 text-right font-mono text-[11px] text-slate-300">{val}%</span>
                      <button
                        disabled={cmdBusy}
                        onClick={() => sendCmd("set_fan", { fan: key, pct: val })}
                        className="px-2 py-0.5 text-[10px] rounded bg-surface-800 hover:bg-surface-700 text-slate-200 border border-slate-700"
                      >
                        Set
                      </button>
                    </div>
                  ))}
                </div>

                {/* Manual Motion Jog & Filament Load/Unload */}
                <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      disabled={cmdBusy}
                      onClick={() => sendCmd("home")}
                      className="px-2 py-1.5 text-[11px] font-semibold rounded bg-surface-800 hover:bg-surface-700 text-white border border-slate-700 flex items-center gap-1"
                    >
                      <Home className="w-3.5 h-3.5" /> Home
                    </button>
                    {([1, 10, 50] as const).map((mm) => (
                      <button
                        key={mm}
                        type="button"
                        onClick={() => setJogStep(mm)}
                        className={`px-1.5 py-1 text-[10px] font-mono rounded border ${
                          jogStep === mm
                            ? "bg-[#1677FF]/20 border-[#1677FF] text-[#69B1FF]"
                            : "bg-surface-900 border-slate-800 text-slate-400"
                        }`}
                      >
                        {mm}mm
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <button disabled={cmdBusy} onClick={() => sendCmd("jog", { axis: "X", distance: -jogStep })} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200" title={`X -${jogStep}mm`}><ArrowLeft className="w-3.5 h-3.5" /></button>
                    <button disabled={cmdBusy} onClick={() => sendCmd("jog", { axis: "X", distance: jogStep })} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200" title={`X +${jogStep}mm`}><ArrowRight className="w-3.5 h-3.5" /></button>
                    <button disabled={cmdBusy} onClick={() => sendCmd("jog", { axis: "Y", distance: jogStep })} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200" title={`Y +${jogStep}mm`}><ArrowUp className="w-3.5 h-3.5" /></button>
                    <button disabled={cmdBusy} onClick={() => sendCmd("jog", { axis: "Y", distance: -jogStep })} className="p-1.5 rounded bg-surface-800 border border-slate-700 text-slate-200" title={`Y -${jogStep}mm`}><ArrowDown className="w-3.5 h-3.5" /></button>
                    <button disabled={cmdBusy} onClick={() => sendCmd("jog", { axis: "Z", distance: -jogStep })} className="px-1.5 py-1 text-[10px] font-mono rounded bg-surface-800 border border-slate-700 text-slate-200">Z-</button>
                    <button disabled={cmdBusy} onClick={() => sendCmd("jog", { axis: "Z", distance: jogStep })} className="px-1.5 py-1 text-[10px] font-mono rounded bg-surface-800 border border-slate-700 text-slate-200">Z+</button>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    disabled={cmdBusy}
                    onClick={() => sendCmd("filament", { action: "load", tray_id: 0 })}
                    className="flex-1 py-1.5 text-xs font-medium rounded-lg bg-surface-800 hover:bg-surface-700 text-emerald-300 border border-slate-700"
                  >
                    Load Filament
                  </button>
                  <button
                    disabled={cmdBusy}
                    onClick={() => sendCmd("filament", { action: "unload" })}
                    className="flex-1 py-1.5 text-xs font-medium rounded-lg bg-surface-800 hover:bg-surface-700 text-amber-300 border border-slate-700"
                  >
                    Unload Filament
                  </button>
                </div>
              </div>
            )}

            {/* Print Job Playback Controls */}
            <div className="flex flex-wrap gap-2">
              {printer.status === "printing" && (
                <>
                  <button onClick={() => onControl(printer.id, "pause")} className="px-3 py-2 text-xs font-medium rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1.5"><Pause className="w-3.5 h-3.5" /> Pause</button>
                  <button onClick={() => onControl(printer.id, "cancel")} className="px-3 py-2 text-xs font-medium rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1.5"><Square className="w-3.5 h-3.5" /> Cancel Job</button>
                </>
              )}
              {printer.status === "paused" && (
                <button onClick={() => onControl(printer.id, "resume")} className="px-3 py-2 text-xs font-medium rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5"><Play className="w-3.5 h-3.5" /> Resume</button>
              )}
              {printer.status === "bed_clear_wait" && (
                <button onClick={() => onControl(printer.id, "bed_cleared")} className="px-3 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-slate-950 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> Mark Bed Cleared</button>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Rich AMS / AMS 2 Pro Panel, Material Editor, LAN Connection & Diagnostics */}
          <div className="space-y-4">
            {/* Rich AMS / AMS 2 Pro Live Panel */}
            {amsUnits.length > 0 && (
              <div className="bg-surface-950/80 border border-slate-800 rounded-xl p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Live AMS / AMS 2 Pro Telemetry
                </h3>
                {amsUnits.map((unit) => (
                  <div key={unit.id} className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-white font-semibold">AMS Unit #{Number(unit.id) + 1}</span>
                      <div className="flex items-center gap-2 text-[11px] text-slate-400">
                        <span className="flex items-center gap-1 text-[#13C2C2]">
                          <Droplets className="w-3 h-3" />
                          {unit.humidity_raw != null ? `${unit.humidity_raw}% RH` : `Lvl ${unit.humidity || "—"}`}
                        </span>
                        {unit.temp > 0 && <span>{unit.temp.toFixed(1)}°C</span>}
                        {unit.dry_time > 0 && (
                          <span className="text-amber-300">Drying {unit.dry_time}m</span>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {unit.slots.map((slot) => (
                        <div
                          key={slot.slot}
                          className={`rounded-lg p-2 border text-xs space-y-1.5 ${
                            slot.active
                              ? "bg-[#1677FF]/15 border-[#1677FF]"
                              : "bg-surface-900 border-slate-800"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-mono text-slate-400">A{slot.slot}</span>
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-white/30"
                              style={{ backgroundColor: slot.hex || colorToCss(slot.color) }}
                            />
                          </div>
                          <div className="font-semibold text-white truncate text-[11px]">{slot.material}</div>
                          {slot.remain_pct != null && (
                            <div className="space-y-0.5">
                              <div className="text-[10px] font-mono text-slate-400">{slot.remain_pct}% left</div>
                              <div className="h-1 bg-surface-950 rounded-full overflow-hidden">
                                <div className="h-full bg-[#1677FF]" style={{ width: `${slot.remain_pct}%` }} />
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {telem.external_spool && (
                  <div className="flex items-center justify-between text-xs bg-surface-900 border border-slate-800 rounded-lg px-3 py-1.5">
                    <span className="text-slate-400">External Spool</span>
                    <span className="text-white font-medium flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-full border border-white/30" style={{ backgroundColor: telem.external_spool.hex }} />
                      {telem.external_spool.material} ({telem.external_spool.color})
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Loaded Material Override */}
            <div className="bg-surface-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Loaded Material & Dispatcher Slots
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400">Active Material</label>
                  <input value={loadedMaterial} onChange={(e) => setLoadedMaterial(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white" />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Active Color</label>
                  <input value={loadedColor} onChange={(e) => setLoadedColor(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white" />
                </div>
              </div>
              {amsSlots.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  <div className="text-xs text-slate-400 font-medium">AMS Slots (Auto-Matched by Dispatcher)</div>
                  {amsSlots.map((slot, idx) => (
                    <div key={slot.slot} className="grid grid-cols-[40px_1fr_1fr] gap-2 items-center">
                      <span className="text-xs font-mono text-slate-400">#{slot.slot}</span>
                      <input value={slot.material} onChange={(e) => updateSlot(idx, "material", e.target.value)} className="bg-surface-900 border border-slate-700 rounded px-2 py-1 text-xs text-white" />
                      <input value={slot.color} onChange={(e) => updateSlot(idx, "color", e.target.value)} className="bg-surface-900 border border-slate-700 rounded px-2 py-1 text-xs text-white" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Hardware LAN Connection */}
            <div className="bg-surface-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Hardware LAN Connection
                </h3>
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
                  <span className={simulationMode ? "text-amber-200" : "text-slate-500"}>DEV</span>
                  <span className={`relative inline-flex h-3.5 w-7 items-center rounded-full ${!simulationMode ? "bg-emerald-500" : "bg-amber-500"}`}>
                    <span className={`inline-block h-2.5 w-2.5 transform rounded-full bg-slate-950 transition-transform ${!simulationMode ? "translate-x-3.5" : "translate-x-0.5"}`} />
                  </span>
                  <span className={!simulationMode ? "text-emerald-200" : "text-slate-500"}>PROD</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-xs text-slate-400">LAN IP Address</label>
                  <input value={ipAddress} onChange={(e) => setIpAddress(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white" />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Port</label>
                  <input value={port} onChange={(e) => setPort(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white" />
                </div>
              </div>

              {printer.adapter_type === "bambu_mqtt" && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-slate-400">Bambu Serial Number</label>
                    <input value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400">LAN Access Code (8 chars)</label>
                    <input value={accessCode} onChange={(e) => setAccessCode(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white" />
                  </div>
                </div>
              )}

              {printer.adapter_type === "qidi_moonraker" && (
                <div>
                  <label className="text-xs text-slate-400">Moonraker API Key (optional)</label>
                  <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white" />
                </div>
              )}

              {printer.adapter_type === "formlabs_local" && (
                <div>
                  <label className="text-xs text-slate-400">Formlabs Serial / Device ID</label>
                  <input value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white" />
                </div>
              )}

              <div>
                <label className="text-xs text-slate-400">Camera Stream URL (blank = auto-detect)</label>
                <input
                  value={cameraUrl}
                  onChange={(e) => setCameraUrl(e.target.value)}
                  placeholder={
                    printer.adapter_type === "qidi_moonraker"
                      ? `http://${ipAddress || "10.0.0.121"}/webcam/?action=stream`
                      : printer.model.includes("P1")
                      ? "Auto: native Bambu TLS Port 6000"
                      : `rtsps://bblp:<ACCESS_CODE>@${ipAddress || "10.0.0.135"}:322/streaming/live/1`
                  }
                  className="mt-1 w-full bg-surface-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
                />
              </div>

              {connReport && (
                <div className="bg-surface-900 border border-slate-800 rounded-lg p-2.5 space-y-1.5 text-xs">
                  {connReport.checks.map((chk, idx) => (
                    <div key={idx} className="flex items-start justify-between gap-2">
                      <span className={chk.ok ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>
                        {chk.ok ? "✓" : "✗"} {chk.step}
                      </span>
                      <span className="text-slate-300 text-right font-mono text-[11px]">{chk.detail}</span>
                    </div>
                  ))}
                  {connReport.suggested_camera_url && (
                    <button
                      type="button"
                      onClick={() => setCameraUrl(connReport.suggested_camera_url || "")}
                      className="mt-1 text-[11px] text-[#69B1FF] hover:underline font-mono"
                    >
                      Use discovered webcam: {connReport.suggested_camera_url}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={testingConn}
                onClick={handleTestConnection}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#1677FF]/15 hover:bg-[#1677FF]/25 text-[#69B1FF] border border-[#1677FF]/40 disabled:opacity-50"
              >
                {testingConn ? "Testing LAN..." : "Save & Test Connection"}
              </button>
              <div className="flex gap-2">
                <button onClick={onClose} className="px-4 py-2 text-xs font-medium rounded-lg bg-surface-800 hover:bg-surface-700 text-slate-300">Cancel</button>
                <button disabled={saving} onClick={handleSave} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center gap-1.5 disabled:opacity-50">
                  <Save className="w-3.5 h-3.5" /> {saving ? "Saving..." : "Save Printer"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
