import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Droplets,
  ExternalLink,
  Globe,
  LogIn,
  LogOut,
  Mail,
  Plug,
  Radar,
  RefreshCw,
  Save,
  Scissors,
  Send,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type { AppMode, DiscoveredBambuDevice, Printer, SettingsPayload } from "../types";

interface Props {
  printers: Printer[];
  appMode: AppMode;
  onToggleAppMode: () => void;
  onNotify: (msg: string) => void;
}

export const SettingsView: React.FC<Props> = ({
  printers,
  appMode,
  onToggleAppMode,
  onNotify,
}) => {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredBambuDevice[]>([]);
  const [bindTargets, setBindTargets] = useState<Record<string, string>>({});

  // Formlabs Local API v0.9.30 state
  const [flStatus, setFlStatus] = useState<{
    online: boolean;
    base_url: string;
    api_version: string;
    logged_in_user: { email?: string; username?: string } | null;
    device_count: number;
  } | null>(null);
  const [flScanning, setFlScanning] = useState(false);
  const [flScanIp, setFlScanIp] = useState("");
  const [flDevices, setFlDevices] = useState<
    Array<{
      id: string;
      product_name: string;
      status: string;
      ip_address: string;
      is_connected: boolean;
      ready_to_print_now?: boolean;
      tank_material_label?: string;
    }>
  >([]);
  const [flBindTargets, setFlBindTargets] = useState<Record<string, string>>({});
  const [flUser, setFlUser] = useState("");
  const [flPass, setFlPass] = useState("");
  const [flAuthBusy, setFlAuthBusy] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const load = async () => {
    try {
      const [res, fl] = await Promise.all([api.getSettings(), api.getFormlabsStatus()]);
      setData(res);
      setValues(res.values);
      setFlStatus(fl);
    } catch (err) {
      onNotify(`Failed to load settings: ${(err as Error).message}`);
    }
  };

  useEffect(() => {
    load();
  }, [appMode]);

  const setVal = (key: string, val: string) =>
    setValues((prev) => ({ ...prev, [key]: val }));

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.saveSettings(values);
      await load();
      onNotify("Shop settings & Bambu Network Plugin configuration saved");
    } catch (err) {
      onNotify(`Save failed: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleTestSync = async () => {
    try {
      const res = await api.syncWebsiteQuotes();
      onNotify(res.message);
    } catch (err) {
      onNotify(`Sync error: ${(err as Error).message}`);
    }
  };

  const handleDiscoverBambu = async () => {
    setScanning(true);
    try {
      const res = await api.discoverBambuPrinters();
      setDiscovered(res.devices);
      onNotify(
        res.count > 0
          ? `Discovered ${res.count} Bambu Lab printer(s) on your LAN!`
          : "No Bambu Lab SSDP beacons detected on LAN (ensure printers are powered on in LAN Mode on the same subnet)."
      );
    } catch (err) {
      onNotify(`LAN scan failed: ${(err as Error).message}`);
    } finally {
      setScanning(false);
    }
  };

  const handleBindDiscovered = async (dev: DiscoveredBambuDevice) => {
    const key = dev.serial_number || dev.ip_address;
    const printerId = bindTargets[key];
    if (!printerId) {
      onNotify("Select a fleet printer slot first");
      return;
    }
    try {
      await api.updatePrinter(printerId, {
        ip_address: dev.ip_address,
        serial_number: dev.serial_number,
      });
      onNotify(`Bound ${dev.ip_address} (${dev.serial_number}) to fleet printer`);
    } catch (err) {
      onNotify(`Bind failed: ${(err as Error).message}`);
    }
  };

  const handleDiscoverFormlabs = async () => {
    setFlScanning(true);
    try {
      const res = await api.discoverFormlabsDevices(flScanIp, 5);
      setFlDevices(res.devices);
      onNotify(
        res.count > 0
          ? `Discovered ${res.count} Formlabs printer(s) via PreFormServer!`
          : "PreFormServer responded, but no Formlabs printers were found on LAN."
      );
      await load();
    } catch (err) {
      onNotify(`Formlabs discover: ${(err as Error).message}`);
    } finally {
      setFlScanning(false);
    }
  };

  const handleBindFormlabs = async (dev: { id: string; ip_address: string; tank_material_label?: string }) => {
    const targetId = flBindTargets[dev.id];
    if (!targetId) {
      onNotify("Select an SLA fleet slot first");
      return;
    }
    try {
      await api.updatePrinter(targetId, {
        serial_number: dev.id,
        ip_address: dev.ip_address,
        ...(dev.tank_material_label ? { loaded_material: dev.tank_material_label } : {}),
      });
      onNotify(`Bound Formlabs ${dev.id} (${dev.ip_address}) to fleet slot`);
    } catch (err) {
      onNotify(`Bind failed: ${(err as Error).message}`);
    }
  };

  const handleFormlabsLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFlAuthBusy(true);
    try {
      const res = await api.formlabsLogin({ username: flUser, password: flPass });
      setFlPass("");
      onNotify(res.message);
      await load();
    } catch (err) {
      onNotify(`Formlabs login: ${(err as Error).message}`);
    } finally {
      setFlAuthBusy(false);
    }
  };

  const handleFormlabsLogout = async () => {
    setFlAuthBusy(true);
    try {
      const res = await api.formlabsLogout();
      onNotify(res.message);
      await load();
    } catch (err) {
      onNotify(`Formlabs logout: ${(err as Error).message}`);
    } finally {
      setFlAuthBusy(false);
    }
  };

  const handleTestSmtp = async () => {
    setSmtpTesting(true);
    setSmtpTestResult(null);
    try {
      await api.saveSettings(values);
      const res = await api.sendTestLowStockEmail(values.low_stock_email_to || "admin@additiv3.com");
      setSmtpTestResult({ ok: res.ok, message: res.message });
      onNotify(res.message);
    } catch (err) {
      const msg = (err as Error).message;
      setSmtpTestResult({ ok: false, message: msg });
      onNotify(`Test email failed: ${msg}`);
    } finally {
      setSmtpTesting(false);
    }
  };

  if (!data) {
    return <div className="text-sm text-slate-400">Loading settings...</div>;
  }

  const webhookUrl = `${window.location.origin}/api/webhooks/quotes`;
  const bambuPrinters = printers.filter((p) => p.adapter_type === "bambu_mqtt");
  const bp = data.bambu_plugin;
  const connMode = values.bambu_connection_mode || "network_plugin";

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Global DEV / PROD Mode Banner */}
      <div
        className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
          appMode === "prod"
            ? "bg-emerald-500/10 border-emerald-500/40"
            : "bg-amber-500/10 border-amber-500/40"
        }`}
      >
        <div>
          <div className="text-sm font-bold text-white flex items-center gap-2">
            Shop Environment Mode:
            <span
              className={`font-mono text-xs px-2 py-0.5 rounded-full ${
                appMode === "prod"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-amber-500/20 text-amber-200"
              }`}
            >
              {appMode === "prod" ? "PRODUCTION (LIVE HARDWARE)" : "DEVELOPMENT (SIMULATOR)"}
            </span>
          </div>
          <p className="text-xs text-slate-300 mt-1">
            {appMode === "prod"
              ? "All 12 printers connect to real LAN hardware (Bambu Network Plugin / MQTT, Qidi Moonraker, Formlabs PreFormServer) and require real slicers."
              : "All 12 printers run in physics Simulation Mode with simulated OrcaSlicer/PreForm fallback for safe testing."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={appMode === "prod"}
          onClick={onToggleAppMode}
          className={`flex items-center gap-2.5 px-3.5 py-2 rounded-full border text-xs font-mono font-bold transition-all ${
            appMode === "prod"
              ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
              : "bg-amber-500/20 border-amber-400 text-amber-200"
          }`}
        >
          <span>DEV</span>
          <span
            className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${
              appMode === "prod" ? "bg-emerald-500" : "bg-amber-500"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-slate-950 transition-transform ${
                appMode === "prod" ? "translate-x-5" : "translate-x-1"
              }`}
            />
          </span>
          <span>PROD</span>
        </button>
      </div>

      {/* Diagnostics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: "Bambu Network Plugin", ok: Boolean(data.diagnostics.bambu_plugin_found) },
          { label: "Bambu Connect App", ok: Boolean(data.diagnostics.bambu_connect_found) },
          { label: "OrcaSlicer CLI", ok: data.diagnostics.orca_slicer_found },
          { label: "PreFormServer API", ok: data.diagnostics.preform_server_online },
        ].map((item) => (
          <div
            key={item.label}
            className="bg-surface-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2"
          >
            <span className="text-xs font-medium text-slate-300">{item.label}</span>
            {item.ok ? (
              <span className="flex items-center gap-1 text-[11px] font-mono text-emerald-400 shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" /> READY
              </span>
            ) : (
              <span className="flex items-center gap-1 text-[11px] font-mono text-amber-400 shrink-0">
                <XCircle className="w-3.5 h-3.5" /> NOT FOUND
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Bambu Lab Network Plugin & Third-Party Integration */}
      <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plug className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">
              Bambu Lab Network Plugin & Connection Mode (H2D / P2S / P1S)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="https://wiki.bambulab.com/en/software/third-party-integration"
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1.5 text-xs rounded-lg bg-surface-800 hover:bg-surface-700 text-slate-300 border border-slate-700 flex items-center gap-1"
            >
              Bambu Wiki <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              disabled={scanning}
              onClick={handleDiscoverBambu}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 flex items-center gap-1.5 disabled:opacity-50"
            >
              <Radar className="w-3.5 h-3.5" />
              {scanning ? "Scanning LAN..." : "Discover Bambu Printers"}
            </button>
          </div>
        </div>

        {/* 3-Way Bambu Integration Selector */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {[
            {
              key: "network_plugin",
              title: "Network Plugin + Bambu Connect",
              desc: "Authorized firmware: live LAN MQTT telemetry + official bambu-connect://import-file handoff & Live View plugin.",
            },
            {
              key: "developer_mode",
              title: "LAN Developer Mode",
              desc: "Unrestricted direct FTPS + MQTT print start & M104/M140/M141 temp control (enable Developer Mode on printer).",
            },
            {
              key: "local_server",
              title: "Bambu Local Server",
              desc: "Enterprise on-prem HTTP API server for 24/7 multi-printer farm control (requires Bambu SDK access).",
            },
          ].map((opt) => {
            const active = connMode === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setVal("bambu_connection_mode", opt.key)}
                className={`text-left p-3 rounded-xl border transition-all ${
                  active
                    ? "bg-sky-500/15 border-sky-500 text-white"
                    : "bg-surface-950 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                }`}
              >
                <div className="text-xs font-bold">{opt.title}</div>
                <div className="text-[11px] text-slate-400 mt-1 leading-relaxed">{opt.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Plugin Detection Readout */}
        {bp && (
          <div className="bg-surface-950 border border-slate-800 rounded-lg p-3 text-xs space-y-1 font-mono">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">bambu_networking.dll:</span>
              <span className={bp.plugin_found ? "text-emerald-400" : "text-amber-400"}>
                {bp.plugin_found ? bp.plugin_path : "Auto-scan did not find DLL (install Bambu Studio / OrcaSlicer)"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">DLL Status:</span>
              <span className="text-slate-300">{bp.dll_status}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">BambuSource.dll (Live View):</span>
              <span className={bp.bambu_source_found ? "text-emerald-400" : "text-slate-500"}>
                {bp.bambu_source_found ? "Detected" : "Not detected"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Bambu Connect:</span>
              <span className={bp.bambu_connect_found ? "text-emerald-400" : "text-amber-400"}>
                {bp.bambu_connect_found ? bp.bambu_connect_path : "Not detected (URL scheme bambu-connect:// still available)"}
              </span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-slate-400">
              Custom bambu_networking.dll Path (blank = auto-detect)
            </label>
            <input
              value={values.bambu_network_plugin_path || ""}
              onChange={(e) => setVal("bambu_network_plugin_path", e.target.value)}
              placeholder="%APPDATA%\BambuStudio\plugins\bambu_networking.dll"
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">
              Custom Bambu Connect.exe Path (blank = auto-detect)
            </label>
            <input
              value={values.bambu_connect_path || ""}
              onChange={(e) => setVal("bambu_connect_path", e.target.value)}
              placeholder="C:\Program Files\Bambu Connect\Bambu Connect.exe"
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          {connMode === "local_server" && (
            <>
              <div>
                <label className="text-xs text-slate-400">Bambu Local Server HTTP URL</label>
                <input
                  value={values.bambu_local_server_url || ""}
                  onChange={(e) => setVal("bambu_local_server_url", e.target.value)}
                  placeholder="http://127.0.0.1:8080"
                  className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Bambu Local Server API Key</label>
                <input
                  type="password"
                  value={values.bambu_local_server_api_key || ""}
                  onChange={(e) => setVal("bambu_local_server_api_key", e.target.value)}
                  className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
                />
              </div>
            </>
          )}
        </div>

        {/* Discovered LAN Printers Table */}
        {discovered.length > 0 && (
          <div className="bg-surface-950 border border-emerald-500/30 rounded-lg p-3 space-y-2">
            <div className="text-xs font-semibold text-emerald-300">
              Discovered Bambu Printers on Shop LAN ({discovered.length})
            </div>
            {discovered.map((dev) => {
              const key = dev.serial_number || dev.ip_address;
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs bg-surface-900 border border-slate-800 rounded-lg px-3 py-2"
                >
                  <div>
                    <span className="font-semibold text-white">{dev.name}</span>{" "}
                    <span className="font-mono text-sky-400">{dev.ip_address}</span>{" "}
                    {dev.serial_number && (
                      <span className="font-mono text-slate-400">SN: {dev.serial_number}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={bindTargets[key] || ""}
                      onChange={(e) =>
                        setBindTargets((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      className="bg-surface-950 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                    >
                      <option value="">Assign to fleet slot...</option>
                      {bambuPrinters.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleBindDiscovered(dev)}
                      className="px-2.5 py-1 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
                    >
                      Bind
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Formlabs Local API v0.9.30 (PreFormServer) */}
      <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Droplets className="w-4 h-4 text-[#13C2C2]" />
            <h3 className="text-sm font-bold text-white">
              Formlabs Local API v0.9.30 (Form 4 / Form Studio 1)
            </h3>
            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                flStatus?.online
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                  : "bg-amber-500/15 text-amber-300 border-amber-500/40"
              }`}
            >
              {flStatus?.online ? `ONLINE (${flStatus.api_version})` : "PREFORMSERVER OFFLINE"}
            </span>
          </div>
          <a
            href="https://formlabs-dashboard-api-resources.s3.amazonaws.com/formlabs-local-api-latest.html"
            target="_blank"
            rel="noreferrer"
            className="px-2.5 py-1.5 text-xs rounded-lg bg-surface-800 hover:bg-surface-700 text-slate-300 border border-slate-700 flex items-center gap-1"
          >
            Local API Spec <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {/* LAN Discovery via POST /discover-devices/ */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={flScanIp}
            onChange={(e) => setFlScanIp(e.target.value)}
            placeholder="Optional printer IP (e.g. 10.0.0.105 — blank = full LAN scan)"
            className="flex-1 min-w-[220px] bg-surface-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
          />
          <button
            type="button"
            disabled={flScanning}
            onClick={handleDiscoverFormlabs}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#13C2C2]/20 hover:bg-[#13C2C2]/30 text-[#13C2C2] border border-[#13C2C2]/40 flex items-center gap-1.5 disabled:opacity-50"
          >
            <Radar className="w-3.5 h-3.5" />
            {flScanning ? "Discovering..." : "Discover Formlabs Printers"}
          </button>
        </div>

        {flDevices.length > 0 && (
          <div className="bg-surface-950 border border-[#13C2C2]/30 rounded-lg p-3 space-y-2">
            <div className="text-xs font-semibold text-[#13C2C2]">
              Discovered Formlabs Printers ({flDevices.length})
            </div>
            {flDevices.map((dev) => (
              <div
                key={dev.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs bg-surface-900 border border-slate-800 rounded-lg px-3 py-2"
              >
                <div>
                  <span className="font-semibold text-white">{dev.id}</span>{" "}
                  <span className="text-slate-400">({dev.product_name})</span>{" "}
                  <span className="font-mono text-[#69B1FF]">{dev.ip_address}</span>{" "}
                  <span className="font-mono text-slate-400">
                    • {dev.status} {dev.tank_material_label ? `• Tank: ${dev.tank_material_label}` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={flBindTargets[dev.id] || ""}
                    onChange={(e) =>
                      setFlBindTargets((prev) => ({ ...prev, [dev.id]: e.target.value }))
                    }
                    className="bg-surface-950 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                  >
                    <option value="">Assign to SLA slot...</option>
                    {printers
                      .filter((p) => p.process === "SLA")
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleBindFormlabs(dev)}
                    className="px-2.5 py-1 rounded bg-[#1677FF] text-white font-semibold text-xs"
                  >
                    Bind
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Optional Formlabs Account Login (POST /login/ for Fleet Control / Dashboard printers) */}
        <div className="bg-surface-950 border border-slate-800 rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-slate-200">
                Optional Formlabs Dashboard / Fleet Control Sign-In (POST /login/)
              </div>
              <div className="text-[11px] text-slate-400">
                Local LAN printers work without signing in. Sign in to include Dashboard-registered printers or Fleet Control queues.
              </div>
            </div>
            {flStatus?.logged_in_user && (
              <button
                type="button"
                disabled={flAuthBusy}
                onClick={handleFormlabsLogout}
                className="px-2.5 py-1 text-xs rounded bg-surface-800 hover:bg-rose-500/20 text-rose-300 border border-slate-700 flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            )}
          </div>

          {flStatus?.logged_in_user ? (
            <div className="text-xs font-mono text-emerald-400">
              Signed in as {flStatus.logged_in_user.email || flStatus.logged_in_user.username || "Formlabs Account"}
            </div>
          ) : (
            <form onSubmit={handleFormlabsLogin} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
              <input
                type="email"
                value={flUser}
                onChange={(e) => setFlUser(e.target.value)}
                placeholder="Formlabs email"
                className="bg-surface-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="password"
                value={flPass}
                onChange={(e) => setFlPass(e.target.value)}
                placeholder="Password"
                className="bg-surface-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                disabled={flAuthBusy || !flUser || !flPass}
                className="px-3 py-1.5 text-xs font-semibold rounded bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center justify-center gap-1 disabled:opacity-40"
              >
                <LogIn className="w-3.5 h-3.5" /> Sign In
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Website Admin Dashboard Intake */}
      <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-bold text-white">Website Admin Dashboard Quote Sync</h3>
          </div>
          <button
            onClick={handleTestSync}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-surface-800 hover:bg-surface-700 text-sky-300 border border-slate-700 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Test Pull Now
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="md:col-span-2">
            <label className="text-xs text-slate-400">Admin Dashboard Quotes REST API URL (GET)</label>
            <input
              value={values.website_api_url || ""}
              onChange={(e) => setVal("website_api_url", e.target.value)}
              placeholder="https://yourshop.com/api/admin/quotes?status=approved"
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">Auth Header Name</label>
            <input
              value={values.website_auth_header || ""}
              onChange={(e) => setVal("website_auth_header", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">Auth Token / Bearer Value</label>
            <input
              type="password"
              value={values.website_auth_token || ""}
              onChange={(e) => setVal("website_auth_token", e.target.value)}
              placeholder="Bearer sk_live_..."
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">Poll Interval (seconds)</label>
            <input
              value={values.website_poll_interval_sec || "60"}
              onChange={(e) => setVal("website_poll_interval_sec", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={values.website_sync_enabled === "true"}
                onChange={(e) => setVal("website_sync_enabled", e.target.checked ? "true" : "false")}
                className="accent-sky-500"
              />
              Enable Automatic Background Polling
            </label>
          </div>
          <div className="md:col-span-2">
            <label className="text-xs text-slate-400">JSON Field Map (maps your website JSON keys to PrintFlow)</label>
            <textarea
              rows={2}
              value={values.website_field_map || ""}
              onChange={(e) => setVal("website_field_map", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-200"
            />
          </div>
        </div>

        <div className="bg-surface-950 border border-slate-800 rounded-lg p-3 space-y-1.5">
          <div className="text-xs font-semibold text-slate-300">Or Push Directly via Webhook:</div>
          <div className="text-xs font-mono text-sky-400 break-all">POST {webhookUrl}</div>
          <div className="text-[11px] text-slate-400">
            Header: <code className="text-slate-200">X-Webhook-Secret: {values.webhook_secret}</code>
          </div>
        </div>
      </div>

      {/* Slicer Paths & Automation */}
      <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Scissors className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-bold text-white">Slicers (Windows MiniPC) & Automation Rules</h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-slate-400">OrcaSlicer CLI Executable Path (FDM)</label>
            <input
              value={values.orca_slicer_path || ""}
              onChange={(e) => setVal("orca_slicer_path", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">Formlabs PreFormServer URL (SLA)</label>
            <input
              value={values.preform_server_url || ""}
              onChange={(e) => setVal("preform_server_url", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">OrcaSlicer Profiles Directory</label>
            <input
              value={values.orca_profiles_dir || ""}
              onChange={(e) => setVal("orca_profiles_dir", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">FFmpeg Path (for Bambu RTSP Camera Proxy)</label>
            <input
              value={values.ffmpeg_path || "ffmpeg"}
              onChange={(e) => setVal("ffmpeg_path", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
          {[
            ["auto_slice_incoming_quotes", "Auto-slice incoming FDM & SLA quotes"],
            ["auto_dispatch_enabled", "Auto-dispatch queued jobs to best idle printer"],
            ["require_exact_color_match", "Require exact material + color match for auto-dispatch"],
            ["allow_slicer_simulation_fallback", "Allow simulated slicing when OrcaSlicer/PreForm is offline"],
          ].map(([k, label]) => (
            <label
              key={k}
              className="flex items-center gap-2 text-xs text-slate-200 bg-surface-950 border border-slate-800 rounded-lg px-3 py-2.5 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={values[k] === "true"}
                onChange={(e) => setVal(k, e.target.checked ? "true" : "false")}
                className="accent-sky-500"
              />
              {label}
            </label>
          ))}
        </div>

        <div className="flex justify-end">
          <button
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 flex items-center gap-1.5 disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {saving ? "Saving..." : "Save All Settings"}
          </button>
        </div>
      </div>

      {/* Low-Stock Material Reorder Email Pipeline (SMTP) */}
      <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#1677FF]" />
            <h3 className="text-sm font-bold text-white">Low-Stock Material Email Pipeline (SMTP)</h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400 mr-1">Presets:</span>
            <button
              type="button"
              onClick={() => {
                setVal("smtp_host", "smtp.gmail.com");
                setVal("smtp_port", "587");
                setVal("smtp_use_tls", "true");
              }}
              className="px-2 py-1 rounded bg-surface-950 hover:bg-surface-800 text-slate-200 border border-slate-700"
            >
              Google Workspace / Gmail
            </button>
            <button
              type="button"
              onClick={() => {
                setVal("smtp_host", "smtp.office365.com");
                setVal("smtp_port", "587");
                setVal("smtp_use_tls", "true");
              }}
              className="px-2 py-1 rounded bg-surface-950 hover:bg-surface-800 text-slate-200 border border-slate-700"
            >
              Microsoft 365
            </button>
            <button
              type="button"
              onClick={() => {
                setVal("smtp_host", "smtp.zoho.com");
                setVal("smtp_port", "587");
                setVal("smtp_use_tls", "true");
              }}
              className="px-2 py-1 rounded bg-surface-950 hover:bg-surface-800 text-slate-200 border border-slate-700"
            >
              Zoho Mail
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-400">
          Automatically emails a consolidated reorder table when any <strong className="text-slate-200">Process → Material → Color</strong> stock total drops at or below its threshold. For Google Workspace / Gmail, create a 16-char <strong className="text-slate-200">App Password</strong> under Google Account → Security → 2-Step Verification.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-slate-400">Alert Recipient Email</label>
            <input
              value={values.low_stock_email_to || "admin@additiv3.com"}
              onChange={(e) => setVal("low_stock_email_to", e.target.value)}
              placeholder="admin@additiv3.com"
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">Alert Cooldown (hours per color group)</label>
            <input
              type="number"
              min={0}
              value={values.low_stock_cooldown_hours || "24"}
              onChange={(e) => setVal("low_stock_cooldown_hours", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">SMTP Host</label>
            <input
              value={values.smtp_host || "smtp.gmail.com"}
              onChange={(e) => setVal("smtp_host", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">SMTP Port (587 STARTTLS / 465 SSL)</label>
            <input
              value={values.smtp_port || "587"}
              onChange={(e) => setVal("smtp_port", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">SMTP Username</label>
            <input
              value={values.smtp_username || "admin@additiv3.com"}
              onChange={(e) => setVal("smtp_username", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">SMTP Password / App Password</label>
            <input
              type="password"
              value={values.smtp_password || ""}
              onChange={(e) => setVal("smtp_password", e.target.value)}
              placeholder="xxxx xxxx xxxx xxxx"
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-xs text-slate-400">From Header</label>
            <input
              value={values.smtp_from || "Additiv3 OS <admin@additiv3.com>"}
              onChange={(e) => setVal("smtp_from", e.target.value)}
              className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            ["low_stock_email_enabled", "Automatically send reorder emails when color totals run low"],
            ["smtp_use_tls", "Use STARTTLS encryption (recommended for port 587)"],
          ].map(([k, label]) => (
            <label
              key={k}
              className="flex items-center gap-2 text-xs text-slate-200 bg-surface-950 border border-slate-800 rounded-lg px-3 py-2.5 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={values[k] === "true"}
                onChange={(e) => setVal(k, e.target.checked ? "true" : "false")}
                className="accent-sky-500"
              />
              {label}
            </label>
          ))}
        </div>

        {smtpTestResult && (
          <div
            className={`text-xs font-mono rounded-lg px-3 py-2 border ${
              smtpTestResult.ok
                ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-300"
                : "bg-rose-500/10 border-rose-500/40 text-rose-300"
            }`}
          >
            {smtpTestResult.ok ? "✓ " : "✗ "}
            {smtpTestResult.message}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={smtpTesting}
            onClick={handleTestSmtp}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#272727] hover:bg-[#343434] text-[#69B1FF] border border-[#3A3A3A] flex items-center gap-1.5 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" /> {smtpTesting ? "Sending..." : "Save & Send Test Email"}
          </button>
          <button
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 flex items-center gap-1.5 disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {saving ? "Saving..." : "Save All Settings"}
          </button>
        </div>
      </div>
    </div>
  );
};
