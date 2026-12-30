import React, { useEffect, useMemo, useState } from "react";
import { Cpu, ExternalLink, Plus, RefreshCw, X } from "lucide-react";
import { api } from "../api";
import type { CatalogModel, CatalogVendor, ProcessType } from "../types";

interface Props {
  onClose: () => void;
  onCreated: (msg: string, newPrinterId: string) => void;
}

export const AddPrinterModal: React.FC<Props> = ({ onClose, onCreated }) => {
  const [catalog, setCatalog] = useState<CatalogVendor[]>([]);
  const [syncedCount, setSyncedCount] = useState(0);
  const [syncingOrca, setSyncingOrca] = useState(false);

  const [process, setProcess] = useState<ProcessType>("FDM");
  const [brand, setBrand] = useState("Bambu Lab");
  const [orcaModels, setOrcaModels] = useState<CatalogModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [model, setModel] = useState("P1S");
  const [customModel, setCustomModel] = useState("");
  const [name, setName] = useState("");

  const [ipAddress, setIpAddress] = useState("");
  const [port, setPort] = useState("8883");
  const [serialNumber, setSerialNumber] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [cameraUrl, setCameraUrl] = useState("");

  const [buildX, setBuildX] = useState(256);
  const [buildY, setBuildY] = useState(256);
  const [buildZ, setBuildZ] = useState(256);
  const [heatedChamber, setHeatedChamber] = useState(false);
  const [loadedMaterial, setLoadedMaterial] = useState("PLA");
  const [loadedColor, setLoadedColor] = useState("Black");
  const [submitting, setSubmitting] = useState(false);

  const loadCatalog = async () => {
    try {
      const res = await api.getPrinterCatalog();
      setCatalog(res.catalog);
      setSyncedCount(res.orca_synced_vendors);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const vendorsForProcess = useMemo(
    () => catalog.filter((v) => v.process === process),
    [catalog, process]
  );

  const selectedVendor = useMemo(
    () => vendorsForProcess.find((v) => v.brand === brand) || vendorsForProcess[0] || null,
    [vendorsForProcess, brand]
  );

  // Sync brand when switching FDM <-> SLA
  useEffect(() => {
    if (vendorsForProcess.length > 0 && !vendorsForProcess.some((v) => v.brand === brand)) {
      setBrand(vendorsForProcess[0].brand);
    }
    if (process === "SLA") {
      setLoadedMaterial("Grey V5");
      setLoadedColor("Grey");
    } else {
      setLoadedMaterial("PLA");
      setLoadedColor("Black");
    }
  }, [process, vendorsForProcess]);

  // Update default port & fetch OrcaSlicer GitHub models if vendor has none built-in
  useEffect(() => {
    if (!selectedVendor) return;
    setPort(String(selectedVendor.default_port));
    setOrcaModels([]);
    if (selectedVendor.models.length > 0) {
      setModel(selectedVendor.models[0].model);
    } else if (selectedVendor.orca_vendor) {
      setLoadingModels(true);
      api
        .getOrcaVendorModels(selectedVendor.orca_vendor)
        .then((res) => {
          setOrcaModels(res.models);
          if (res.models.length > 0) setModel(res.models[0].model);
          else setModel("__custom__");
        })
        .catch(() => setModel("__custom__"))
        .finally(() => setLoadingModels(false));
    } else {
      setModel("__custom__");
    }
  }, [selectedVendor?.brand, selectedVendor?.process]);

  const allModels = useMemo(() => {
    const base = selectedVendor?.models || [];
    const seen = new Set(base.map((m) => m.model.toLowerCase()));
    const extra = orcaModels.filter((m) => !seen.has(m.model.toLowerCase()));
    return [...base, ...extra];
  }, [selectedVendor, orcaModels]);

  // Apply build volume & heated chamber defaults when model changes
  useEffect(() => {
    const found = allModels.find((m) => m.model === model);
    if (found) {
      setBuildX(found.build_x_mm);
      setBuildY(found.build_y_mm);
      setBuildZ(found.build_z_mm);
      setHeatedChamber(found.has_heated_chamber);
      if (found.materials.length > 0) {
        setLoadedMaterial(found.materials[0]);
      }
    }
  }, [model, allModels]);

  const handleSyncOrca = async () => {
    setSyncingOrca(true);
    try {
      const res = await api.syncOrcaCatalog();
      setCatalog(res.catalog);
      setSyncedCount(res.orca_synced_vendors);
    } finally {
      setSyncingOrca(false);
    }
  };

  const handleLoadMoreOrcaModels = async () => {
    if (!selectedVendor?.orca_vendor) return;
    setLoadingModels(true);
    try {
      const res = await api.getOrcaVendorModels(selectedVendor.orca_vendor);
      setOrcaModels(res.models);
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalModel = model === "__custom__" ? customModel.trim() || "Custom" : model;
    const finalBrand = selectedVendor?.brand || brand;
    const finalName = name.trim() || `${finalBrand} ${finalModel}`;
    const adapterType = selectedVendor?.adapter_type || (process === "SLA" ? "formlabs_local" : "qidi_moonraker");
    const foundModel = allModels.find((m) => m.model === finalModel);

    setSubmitting(true);
    try {
      const created = await api.createPrinter({
        name: finalName,
        brand: finalBrand,
        model: finalModel,
        process,
        adapter_type: adapterType,
        ip_address: ipAddress,
        port: Number(port) || selectedVendor?.default_port || 7125,
        serial_number: serialNumber,
        access_code: accessCode,
        api_key: apiKey,
        camera_url: cameraUrl,
        build_x_mm: buildX,
        build_y_mm: buildY,
        build_z_mm: buildZ,
        has_heated_chamber: heatedChamber,
        supported_materials: foundModel?.materials || (process === "SLA" ? ["Grey V5", "Clear V5"] : ["PLA", "PETG", "ABS"]),
        loaded_material: loadedMaterial,
        loaded_color: loadedColor,
      });
      onCreated(`Added printer '${created.name}' (${created.adapter_type})`, created.id);
      onClose();
    } catch (err) {
      alert(`Failed to add printer: ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const adapterType = selectedVendor?.adapter_type || "qidi_moonraker";
  const effectiveModel = model === "__custom__" ? customModel : model;
  const isP1OrA1 =
    effectiveModel.toUpperCase().includes("P1") ||
    effectiveModel.toUpperCase().startsWith("A1");

  const updateBambuCam = (nextIp: string, nextCode: string) => {
    if (adapterType !== "bambu_mqtt") return;
    const ipClean = nextIp.trim().replace(/[<>]/g, "");
    const codeClean = nextCode.trim();
    if (!ipClean || !codeClean) return;
    if (isP1OrA1) {
      const isAuto =
        !cameraUrl.trim() ||
        cameraUrl.startsWith("bambu6000://") ||
        (cameraUrl.startsWith("rtsps://bblp:") && cameraUrl.includes(":322/streaming/live/1"));
      if (isAuto) setCameraUrl(`bambu6000://${ipClean}`);
      return;
    }
    const isTemplate =
      !cameraUrl.trim() ||
      (cameraUrl.startsWith("rtsps://bblp:") && cameraUrl.includes(":322/streaming/live/1"));
    if (isTemplate) {
      setCameraUrl(`rtsps://bblp:${codeClean}@${ipClean}:322/streaming/live/1`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="ms-panel w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-2xl"
      >
        <div className="ms-panel-header sticky top-0 z-10">
          <span className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#1677FF]" /> Create New Printer (OrcaSlicer Catalog)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={syncingOrca}
              onClick={handleSyncOrca}
              className="px-2.5 py-1 rounded bg-[#1E1E1E] hover:bg-[#323232] text-[#69B1FF] border border-[#383838] text-[11px] font-medium normal-case tracking-normal flex items-center gap-1 disabled:opacity-40"
              title="Pull latest printer manufacturers from github.com/OrcaSlicer/OrcaSlicer"
            >
              <RefreshCw className={`w-3 h-3 ${syncingOrca ? "animate-spin" : ""}`} />
              {syncingOrca
                ? "Syncing GitHub..."
                : syncedCount > 0
                ? `OrcaSlicer Synced (${syncedCount})`
                : "Sync OrcaSlicer GitHub"}
            </button>
            <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[#333333] text-neutral-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* 1. Printer Type (FDM / SLA) */}
          <div>
            <label className="text-[11px] uppercase tracking-wider text-neutral-400 font-semibold">
              1. Printer Type
            </label>
            <div className="grid grid-cols-2 gap-2 mt-1.5">
              {(["FDM", "SLA"] as const).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => setProcess(pt)}
                  className={`py-2.5 rounded-md border text-xs font-bold transition-colors ${
                    process === pt
                      ? "bg-[#1677FF]/20 border-[#1677FF] text-white"
                      : "bg-[#161616] border-[#2E2E2E] text-neutral-400 hover:text-white"
                  }`}
                >
                  {pt === "FDM" ? "FDM (Filament — OrcaSlicer CLI)" : "SLA (Resin — PreForm / SLA)"}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Make & 3. Model */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] uppercase tracking-wider text-neutral-400 font-semibold">
                2. Printer Make
              </label>
              <select
                value={selectedVendor?.brand || brand}
                onChange={(e) => setBrand(e.target.value)}
                className="mt-1.5 w-full bg-[#141414] border border-[#363636] rounded px-3 py-2 text-xs text-white"
              >
                {vendorsForProcess.map((v) => (
                  <option key={v.brand} value={v.brand}>
                    {v.brand} {v.from_orca_github ? "(OrcaSlicer GitHub)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] uppercase tracking-wider text-neutral-400 font-semibold">
                  3. Printer Model
                </label>
                {selectedVendor?.orca_vendor && (
                  <button
                    type="button"
                    disabled={loadingModels}
                    onClick={handleLoadMoreOrcaModels}
                    className="text-[10px] text-[#69B1FF] hover:underline flex items-center gap-0.5"
                  >
                    {loadingModels ? "Loading..." : "Fetch GitHub models"}
                    <ExternalLink className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="mt-1.5 w-full bg-[#141414] border border-[#363636] rounded px-3 py-2 text-xs text-white"
              >
                {allModels.map((m) => (
                  <option key={m.model} value={m.model}>
                    {m.model} ({m.build_x_mm}×{m.build_y_mm}×{m.build_z_mm}mm)
                  </option>
                ))}
                <option value="__custom__">+ Custom Model Name...</option>
              </select>
            </div>
          </div>

          {model === "__custom__" && (
            <div>
              <label className="text-[11px] text-neutral-400">Custom Model Name</label>
              <input
                required
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                placeholder="e.g. X-Max 4 Pro"
                className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-2 text-xs text-white"
              />
            </div>
          )}

          {/* Auto-Established Connection Protocol Banner */}
          {selectedVendor && (
            <div className="bg-[#161616] border border-[#1677FF]/40 rounded-lg px-3.5 py-2.5 flex items-center justify-between text-xs">
              <div>
                <div className="text-[10px] uppercase font-mono text-[#69B1FF] font-semibold">
                  Auto-Selected Connection Protocol
                </div>
                <div className="text-neutral-200 font-medium mt-0.5">
                  {selectedVendor.connection_label}
                </div>
              </div>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#272727] text-neutral-300 border border-[#383838]">
                {adapterType}
              </span>
            </div>
          )}

          {/* Display Name & Material */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] text-neutral-400">Display Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`${selectedVendor?.brand || brand} ${model === "__custom__" ? customModel || "Custom" : model}`}
                className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-neutral-400">Loaded Material</label>
              <input
                value={loadedMaterial}
                onChange={(e) => setLoadedMaterial(e.target.value)}
                className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-neutral-400">Color</label>
              <input
                value={loadedColor}
                onChange={(e) => setLoadedColor(e.target.value)}
                className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          {/* Connection Credentials */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="text-[11px] text-neutral-400">LAN IP Address</label>
              <input
                value={ipAddress}
                onChange={(e) => {
                  setIpAddress(e.target.value);
                  updateBambuCam(e.target.value, accessCode);
                }}
                placeholder="10.0.0.xxx"
                className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-neutral-400">Port</label>
              <input
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs font-mono text-white"
              />
            </div>
          </div>

          {adapterType === "bambu_mqtt" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] text-neutral-400">Bambu Serial Number</label>
                  <input
                    value={serialNumber}
                    onChange={(e) => setSerialNumber(e.target.value)}
                    placeholder="01P00A..."
                    className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">LAN Access Code (8 chars)</label>
                  <input
                    value={accessCode}
                    onChange={(e) => {
                      setAccessCode(e.target.value);
                      updateBambuCam(ipAddress, e.target.value);
                    }}
                    placeholder="8-character code"
                    className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs font-mono text-white"
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">
                  Live Camera URL (auto-filled from IP &amp; Access Code)
                </label>
                <input
                  value={cameraUrl}
                  onChange={(e) => setCameraUrl(e.target.value)}
                  placeholder="rtsps://bblp:<ACCESS_CODE>@<PRINTER_IP>:322/streaming/live/1"
                  className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs font-mono text-emerald-300"
                />
              </div>
            </div>
          )}

          {adapterType === "qidi_moonraker" && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-neutral-400">Moonraker API Key (optional)</label>
                <input
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Camera URL (blank = auto-discover)</label>
                <input
                  value={cameraUrl}
                  onChange={(e) => setCameraUrl(e.target.value)}
                  placeholder="Auto via /server/webcams/list"
                  className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-3 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>
          )}

          {/* Build Volume */}
          <div className="grid grid-cols-4 gap-2 items-end">
            <div>
              <label className="text-[11px] text-neutral-400">Build X (mm)</label>
              <input type="number" value={buildX} onChange={(e) => setBuildX(Number(e.target.value))} className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
            </div>
            <div>
              <label className="text-[11px] text-neutral-400">Build Y (mm)</label>
              <input type="number" value={buildY} onChange={(e) => setBuildY(Number(e.target.value))} className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
            </div>
            <div>
              <label className="text-[11px] text-neutral-400">Build Z (mm)</label>
              <input type="number" value={buildZ} onChange={(e) => setBuildZ(Number(e.target.value))} className="mt-1 w-full bg-[#141414] border border-[#363636] rounded px-2.5 py-1.5 text-xs font-mono text-white" />
            </div>
            <label className="flex items-center gap-2 text-xs text-neutral-300 pb-2 cursor-pointer">
              <input type="checkbox" checked={heatedChamber} onChange={(e) => setHeatedChamber(e.target.checked)} className="accent-[#1677FF]" />
              Heated Chm
            </label>
          </div>
        </div>

        <div className="px-5 py-3 bg-[#181818] border-t border-[#2E2E2E] flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-1.5 text-xs rounded bg-[#272727] text-neutral-300">
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-1.5 text-xs font-semibold rounded bg-[#1677FF] hover:bg-[#4096FF] text-white flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" /> {submitting ? "Adding..." : "Add Printer to Fleet"}
          </button>
        </div>
      </form>
    </div>
  );
};
