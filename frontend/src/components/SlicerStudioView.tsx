import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  Layers,
  ListPlus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scissors,
  Send,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import { api, colorToCss } from "../api";
import type {
  GcodeToolpathPayload,
  Job,
  MaterialColorLibraryPayload,
  OrcaProfilesPayload,
  Printer,
  PriorityTier,
  StudioSliceResult,
  WatchExportItem,
  WatchFolderPayload,
} from "../types";
import {
  SlicerViewport3D,
  TOOLPATH_LEGEND,
  type PlatePartItem,
  type SlicerViewportHandle,
} from "./SlicerViewport3D";

interface Props {
  printers: Printer[];
  jobs: Job[];
  onNotify: (msg: string) => void;
}

const INFILL_PATTERNS = [
  { value: "gyroid", label: "Gyroid" },
  { value: "grid", label: "Grid" },
  { value: "cubic", label: "Cubic" },
  { value: "crosshatch", label: "Cross Hatch" },
  { value: "rectilinear", label: "Rectilinear" },
  { value: "triangles", label: "Triangles" },
  { value: "honeycomb", label: "Honeycomb" },
  { value: "lightning", label: "Lightning" },
];

const LAYER_PRESETS = [0.08, 0.12, 0.16, 0.20, 0.24, 0.28];

function formatDuration(mins: number): string {
  if (!mins || mins <= 0) return "—";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function layerToDetail(lh: number): "draft" | "standard" | "fine" | "ultra" {
  if (lh >= 0.24) return "draft";
  if (lh >= 0.18) return "standard";
  if (lh >= 0.11) return "fine";
  return "ultra";
}

export const SlicerStudioView: React.FC<Props> = ({ printers, jobs, onNotify }) => {
  const fdmPrinters = useMemo(
    () => printers.filter((p) => p.process === "FDM"),
    [printers]
  );

  const viewportRef = useRef<SlicerViewportHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Target printer & viewport mode
  const [selectedPrinterId, setSelectedPrinterId] = useState<string>("");
  const [viewMode, setViewMode] = useState<"prepare" | "preview">("prepare");

  // 3D build-plate parts
  const [parts, setParts] = useState<PlatePartItem[]>([]);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Real OrcaSlicer profiles + library
  const [profiles, setProfiles] = useState<OrcaProfilesPayload | null>(null);
  const [library, setLibrary] = useState<MaterialColorLibraryPayload>({ materials: [], colors: [] });
  const [machineProfId, setMachineProfId] = useState("");
  const [processProfId, setProcessProfId] = useState("");
  const [filamentProfId, setFilamentProfId] = useState("");

  // Slicing overrides
  const [material, setMaterial] = useState("PLA");
  const [color, setColor] = useState("Black");
  const [layerHeight, setLayerHeight] = useState(0.20);
  const [wallLoops, setWallLoops] = useState(2);
  const [infillDensity, setInfillDensity] = useState(20);
  const [infillPattern, setInfillPattern] = useState("gyroid");
  const [enableSupport, setEnableSupport] = useState(false);
  const [supportType, setSupportType] = useState("tree(auto)");
  const [brimType, setBrimType] = useState("no_brim");
  const [nozzleTemp, setNozzleTemp] = useState(220);
  const [bedTemp, setBedTemp] = useState(55);
  const [autoOrient, setAutoOrient] = useState(false);
  const [autoArrange, setAutoArrange] = useState(false);

  // Slice results + 3D G-code toolpath preview
  const [slicing, setSlicing] = useState(false);
  const [sliceResult, setSliceResult] = useState<StudioSliceResult | null>(null);
  const [toolpath, setToolpath] = useState<GcodeToolpathPayload | null>(null);
  const [visibleMaxLayer, setVisibleMaxLayer] = useState(1);
  const [showTravel, setShowTravel] = useState(false);
  const [playingLayers, setPlayingLayers] = useState(false);
  const [showCliLog, setShowCliLog] = useState(false);

  // Job dispatch / queue metadata
  const [customerName, setCustomerName] = useState("Studio Direct");
  const [jobPartName, setJobPartName] = useState("");
  const [priorityTier, setPriorityTier] = useState<PriorityTier>("normal");
  const [committing, setCommitting] = useState(false);

  // Desktop OrcaSlicer Watch Folder state
  const [watchOpen, setWatchOpen] = useState(true);
  const [watchData, setWatchData] = useState<WatchFolderPayload | null>(null);
  const [attachTargetJobId, setAttachTargetJobId] = useState("");

  const activePrinter = useMemo(
    () => fdmPrinters.find((p) => p.id === selectedPrinterId) || fdmPrinters[0] || null,
    [fdmPrinters, selectedPrinterId]
  );

  // Initialize target printer
  useEffect(() => {
    if (!selectedPrinterId && fdmPrinters.length > 0) {
      const idleFirst = fdmPrinters.find((p) => p.status === "idle") || fdmPrinters[0];
      setSelectedPrinterId(idleFirst.id);
    }
  }, [fdmPrinters, selectedPrinterId]);

  // Load real OrcaSlicer profiles, material library, and watch folder
  const loadWatchFolder = async () => {
    try {
      setWatchData(await api.getWatchFolder());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const [prof, lib, watch] = await Promise.all([
          api.getOrcaProfiles(),
          api.getMaterialColorLibrary(),
          api.getWatchFolder(),
        ]);
        setProfiles(prof);
        setLibrary(lib);
        setWatchData(watch);

        if (prof.processes.length > 0) {
          const defProc =
            prof.processes.find((p) => p.name.includes("0.20mm Standard")) || prof.processes[0];
          setProcessProfId(defProc.id);
        }
        if (prof.filaments.length > 0) {
          const defFil =
            prof.filaments.find((f) => f.material?.toUpperCase() === "PLA") || prof.filaments[0];
          setFilamentProfId(defFil.id);
        }
      } catch (err) {
        onNotify(`OrcaSlicer profile load failed: ${(err as Error).message}`);
      }
    })();
  }, []);

  // Poll Watch Folder every 6 seconds so Desktop OrcaSlicer exports pop in automatically
  useEffect(() => {
    const id = setInterval(() => {
      loadWatchFolder();
    }, 6000);
    return () => clearInterval(id);
  }, []);

  // Auto-select matching OrcaSlicer machine profile when active printer changes
  useEffect(() => {
    if (!profiles || !activePrinter) return;
    const modelKey = activePrinter.model.toLowerCase().replace(/[^a-z0-9]/g, "");
    const best =
      profiles.machines.find((m) =>
        m.name.toLowerCase().replace(/[^a-z0-9]/g, "").includes(modelKey)
      ) || profiles.machines[0];
    if (best) setMachineProfId(best.id);
    if (activePrinter.loaded_material) setMaterial(activePrinter.loaded_material);
    if (activePrinter.loaded_color) setColor(activePrinter.loaded_color);
  }, [activePrinter?.id, profiles]);

  // Layer scrub play animation
  useEffect(() => {
    if (!playingLayers || !toolpath || toolpath.layers.length <= 1) return;
    const id = setInterval(() => {
      setVisibleMaxLayer((cur) => {
        if (cur >= toolpath.layers.length) return 1;
        return cur + 1;
      });
    }, 90);
    return () => clearInterval(id);
  }, [playingLayers, toolpath]);

  const selectedPart = useMemo(
    () => parts.find((p) => p.id === selectedPartId) || null,
    [parts, selectedPartId]
  );

  const filamentHex = useMemo(() => {
    const libMatch = library.colors.find(
      (c) => c.name.toLowerCase() === color.trim().toLowerCase()
    );
    return libMatch ? libMatch.hex : colorToCss(color);
  }, [library.colors, color]);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(fileList)) {
        const up = await api.uploadSlicerModel(file);
        const newPart: PlatePartItem = {
          id: `part-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: up.filename,
          modelId: up.model_id,
          fileUrl: up.download_url,
          ext: up.ext,
          posX: parts.length > 0 ? Math.min(80, parts.length * 35) : 0,
          posY: 0,
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          scalePct: 100,
          sizeX: up.bounds_mm.x,
          sizeY: up.bounds_mm.y,
          sizeZ: up.bounds_mm.z,
        };
        setParts((prev) => [...prev, newPart]);
        setSelectedPartId(newPart.id);
        setJobPartName((cur) => cur || up.filename);
        setViewMode("prepare");
        onNotify(`Loaded ${up.filename} onto ${activePrinter?.name || "build plate"}`);
      }
    } catch (err) {
      onNotify(`Upload failed: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleAddSampleCube = () => {
    const cube: PlatePartItem = {
      id: `cube-${Date.now()}`,
      name: "Additiv3_20mm_TestCube.stl",
      modelId: "",
      fileUrl: "",
      ext: ".stl",
      posX: parts.length * 28,
      posY: 0,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      scalePct: 100,
      sizeX: 20,
      sizeY: 20,
      sizeZ: 20,
      isBuiltinCube: true,
    };
    setParts((prev) => [...prev, cube]);
    setSelectedPartId(cube.id);
    if (!jobPartName) setJobPartName("Additiv3_20mm_TestCube.stl");
    setViewMode("prepare");
  };

  const updateSelectedPart = (patch: Partial<PlatePartItem>) => {
    if (!selectedPartId) return;
    setParts((prev) => prev.map((p) => (p.id === selectedPartId ? { ...p, ...patch } : p)));
  };

  const duplicateSelectedPart = () => {
    if (!selectedPart) return;
    const spacing = Math.max(25, (selectedPart.sizeX || 30) * (selectedPart.scalePct / 100) + 12);
    const copy: PlatePartItem = {
      ...selectedPart,
      id: `part-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      posX: Math.min((activePrinter?.build_x_mm || 256) / 2 - 20, selectedPart.posX + spacing),
    };
    setParts((prev) => [...prev, copy]);
    setSelectedPartId(copy.id);
  };

  const autoArrangePlate = () => {
    if (parts.length === 0) return;
    const cols = Math.ceil(Math.sqrt(parts.length));
    const maxW = Math.max(30, ...parts.map((p) => (p.sizeX || 40) * (p.scalePct / 100))) + 14;
    const maxD = Math.max(30, ...parts.map((p) => (p.sizeY || 40) * (p.scalePct / 100))) + 14;
    const rows = Math.ceil(parts.length / cols);
    setParts((prev) =>
      prev.map((p, idx) => {
        const c = idx % cols;
        const r = Math.floor(idx / cols);
        return {
          ...p,
          posX: Math.round((c - (cols - 1) / 2) * maxW),
          posY: Math.round((r - (rows - 1) / 2) * maxD),
        };
      })
    );
    onNotify(`Auto-arranged ${parts.length} part(s) across the build plate`);
  };

  const handleSliceWithOrca = async () => {
    if (parts.length === 0) {
      onNotify("Load an STL/3MF/OBJ file (or click Sample Cube) before slicing.");
      return;
    }
    setSlicing(true);
    setPlayingLayers(false);
    try {
      // Export the exact transformed + duplicated build plate directly from Three.js
      const stlBlob = viewportRef.current?.exportPlateAsStlBlob();
      const fd = new FormData();
      const finalName = jobPartName.trim() || parts[0].name || "Build_Plate.stl";

      if (stlBlob) {
        fd.append("file", stlBlob, finalName.endsWith(".stl") ? finalName : `${finalName}.stl`);
      } else if (parts[0].modelId) {
        fd.append("model_id", parts[0].modelId);
      }

      const mach = profiles?.machines.find((m) => m.id === machineProfId);
      const proc = profiles?.processes.find((p) => p.id === processProfId);
      const fil = profiles?.filaments.find((f) => f.id === filamentProfId);

      fd.append("part_name", finalName);
      fd.append("printer_id", activePrinter?.id || "");
      fd.append("machine_profile_path", mach?.path || "");
      fd.append("process_profile_path", proc?.path || "");
      fd.append("filament_profile_path", fil?.path || "");
      fd.append("material", material);
      fd.append("color", color);
      fd.append("layer_height", String(layerHeight));
      fd.append("infill_density", String(infillDensity));
      fd.append("infill_pattern", infillPattern);
      fd.append("wall_loops", String(wallLoops));
      fd.append("enable_support", String(enableSupport));
      fd.append("support_type", supportType);
      fd.append("brim_type", brimType);
      fd.append("nozzle_temp", String(nozzleTemp));
      fd.append("bed_temp", String(bedTemp));
      fd.append("auto_orient", String(autoOrient));
      fd.append("auto_arrange", String(autoArrange));

      const res = await api.sliceStudioPlate(fd);
      setSliceResult(res);

      const tp = await api.getSliceToolpath(res.slice_id);
      setToolpath(tp);
      setVisibleMaxLayer(Math.max(1, tp.layers.length));
      setViewMode("preview");
      onNotify(
        `Sliced with ${res.real_orca_slice ? "OrcaSlicer CLI" : "Preview Engine"} → ${formatDuration(
          res.estimated_time_min
        )} • ${res.estimated_material_g}g ($${res.estimated_cost_usd.toFixed(2)})`
      );
    } catch (err) {
      onNotify(`Slice failed: ${(err as Error).message}`);
    } finally {
      setSlicing(false);
    }
  };

  const handleLaunchDesktop = async () => {
    try {
      const targetModelId = selectedPart?.modelId || parts[0]?.modelId || null;
      const res = await api.launchDesktopOrca({
        model_id: targetModelId,
        printer_id: activePrinter?.id || null,
      });
      setWatchOpen(true);
      onNotify(res.message);
    } catch (err) {
      onNotify(`Could not launch Desktop OrcaSlicer: ${(err as Error).message}`);
    }
  };

  const handlePreviewWatchItem = async (item: WatchExportItem) => {
    try {
      const tp = await api.getWatchFileToolpath(item.filename);
      setToolpath(tp);
      setVisibleMaxLayer(Math.max(1, tp.layers.length));
      setViewMode("preview");
      onNotify(`Loaded 3D G-code preview for ${item.filename} (${tp.layers.length} layers)`);
    } catch (err) {
      onNotify(`Preview failed: ${(err as Error).message}`);
    }
  };

  const handleCommit = async (
    action: "print_now" | "add_to_queue" | "attach_to_job",
    watchFilename?: string
  ) => {
    setCommitting(true);
    try {
      const res = await api.commitSlicedJob({
        slice_id: watchFilename ? null : sliceResult?.slice_id || null,
        watch_filename: watchFilename || null,
        action,
        printer_id: activePrinter?.id || null,
        attach_job_id: action === "attach_to_job" ? attachTargetJobId || null : null,
        customer_name: customerName,
        part_name: watchFilename || jobPartName || sliceResult?.part_name || "Sliced_Part",
        material,
        color,
        detail_level: layerToDetail(layerHeight),
        infill_density: infillDensity,
        quantity: Math.max(1, parts.length || 1),
        priority_tier: priorityTier,
      });
      onNotify(res.message);
    } catch (err) {
      onNotify(`Dispatch failed: ${(err as Error).message}`);
    } finally {
      setCommitting(false);
    }
  };

  const bedX = activePrinter?.build_x_mm || 256;
  const bedY = activePrinter?.build_y_mm || 256;
  const bedZ = activePrinter?.build_z_mm || 256;
  const totalLayers = toolpath?.layers.length || 0;
  const activeLayerZ =
    toolpath && toolpath.layers[Math.min(visibleMaxLayer - 1, totalLayers - 1)]?.z;

  const activeQueueJobs = useMemo(
    () => jobs.filter((j) => j.process === "FDM" && ["pending_slice", "queued", "slicing", "failed"].includes(j.status)),
    [jobs]
  );

  return (
    <div className="space-y-4">
      {/* Top Studio Toolbar */}
      <div className="ms-panel p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <Scissors className="w-4 h-4 text-[#13C2C2]" />
            <span className="text-sm font-bold text-white">OrcaSlicer Studio</span>
            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                profiles?.installed
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                  : "bg-amber-500/15 text-amber-300 border-amber-500/35"
              }`}
            >
              {profiles?.installed ? "CLI READY" : "CLI PATH CHECK"}
            </span>
          </div>

          <select
            value={activePrinter?.id || ""}
            onChange={(e) => setSelectedPrinterId(e.target.value)}
            className="bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white font-medium"
          >
            {fdmPrinters.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.build_x_mm}×{p.build_y_mm}×{p.build_z_mm}mm [{p.status.toUpperCase()}]
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg bg-[#141414] border border-[#2E2E2E] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("prepare")}
              className={`px-3 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                viewMode === "prepare"
                  ? "bg-[#1677FF] text-white"
                  : "text-neutral-400 hover:text-white"
              }`}
            >
              <Box className="w-3.5 h-3.5" /> Prepare Plate ({parts.length})
            </button>
            <button
              type="button"
              disabled={!toolpath}
              onClick={() => setViewMode("preview")}
              className={`px-3 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-40 ${
                viewMode === "preview"
                  ? "bg-[#13C2C2] text-neutral-950"
                  : "text-neutral-400 hover:text-white"
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> G-Code Preview {totalLayers > 0 ? `(${totalLayers}L)` : ""}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".stl,.3mf,.obj"
            multiple
            className="hidden"
            onChange={(e) => handleUploadFiles(e.target.files)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" /> {uploading ? "Loading..." : "Import STL / 3MF / OBJ"}
          </button>
          <button
            type="button"
            onClick={handleAddSampleCube}
            className="px-2.5 py-1.5 rounded-lg bg-[#252525] hover:bg-[#323232] text-neutral-200 border border-[#383838] text-xs font-medium flex items-center gap-1"
            title="Drop a 20mm test cube onto the build plate to test OrcaSlicer"
          >
            <Plus className="w-3.5 h-3.5" /> 20mm Cube
          </button>
          <button
            type="button"
            onClick={handleLaunchDesktop}
            className="px-3 py-1.5 rounded-lg bg-[#13C2C2]/15 hover:bg-[#13C2C2]/25 text-[#13C2C2] border border-[#13C2C2]/40 text-xs font-semibold flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open in Desktop OrcaSlicer
          </button>
          <button
            type="button"
            onClick={() => setWatchOpen((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg bg-[#222] hover:bg-[#2F2F2F] text-neutral-200 border border-[#383838] text-xs font-medium flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            Watch Inbox
            <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-[#333] text-amber-300">
              {watchData?.files.length || 0}
            </span>
          </button>
        </div>
      </div>

      {/* Main Studio Grid: Left Profiles/Settings + Center 3D Viewport + Right Slice Output */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN: Real OrcaSlicer Profiles & Overrides */}
        <div className="xl:col-span-3 ms-panel overflow-hidden">
          <div className="ms-panel-header">
            <span className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#1677FF]" />
              OrcaSlicer Profiles &amp; Settings
            </span>
            <span className="text-[10px] font-mono text-neutral-400">
              {(profiles?.user_profile_count || 0) + (profiles?.system_profile_count || 0)} local
            </span>
          </div>

          <div className="p-3.5 space-y-3 text-xs">
            {/* Machine Profile */}
            <div>
              <label className="text-[11px] text-neutral-400">Machine Profile</label>
              <select
                value={machineProfId}
                onChange={(e) => setMachineProfId(e.target.value)}
                className="mt-1 w-full bg-[#131313] border border-[#333] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {(profiles?.machines || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    [{m.source.toUpperCase()}] {m.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Process Profile */}
            <div>
              <label className="text-[11px] text-neutral-400">Process Profile</label>
              <select
                value={processProfId}
                onChange={(e) => {
                  const id = e.target.value;
                  setProcessProfId(id);
                  const found = profiles?.processes.find((p) => p.id === id);
                  if (found) {
                    if (found.layer_height) setLayerHeight(found.layer_height);
                    if (found.infill_density !== undefined) setInfillDensity(found.infill_density);
                    if (found.wall_loops) setWallLoops(found.wall_loops);
                  }
                }}
                className="mt-1 w-full bg-[#131313] border border-[#333] rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {(profiles?.processes || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.source.toUpperCase()}] {p.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Filament Profile + Color */}
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-400">Filament Profile</label>
                <select
                  value={filamentProfId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setFilamentProfId(id);
                    const found = profiles?.filaments.find((f) => f.id === id);
                    if (found) {
                      if (found.material) setMaterial(found.material);
                      if (found.nozzle_temp) setNozzleTemp(found.nozzle_temp);
                      if (found.bed_temp) setBedTemp(found.bed_temp);
                    }
                  }}
                  className="mt-1 w-full bg-[#131313] border border-[#333] rounded-lg px-2 py-1.5 text-xs text-white"
                >
                  {(profiles?.filaments || []).map((f) => (
                    <option key={f.id} value={f.id}>
                      [{f.source.toUpperCase()}] {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Color</label>
                <select
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="mt-1 w-full bg-[#131313] border border-[#333] rounded-lg px-2 py-1.5 text-xs text-white"
                >
                  {library.colors.length > 0
                    ? library.colors.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))
                    : ["Black", "White", "Grey", "Blue", "Red", "Orange", "Green"].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                </select>
              </div>
            </div>

            <div className="border-t border-[#2C2C2C] pt-3 space-y-2.5">
              {/* Layer Height */}
              <div>
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>Layer Height (mm)</span>
                  <span className="font-mono text-[#13C2C2] font-bold">{layerHeight.toFixed(2)} mm</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {LAYER_PRESETS.map((lh) => (
                    <button
                      key={lh}
                      type="button"
                      onClick={() => setLayerHeight(lh)}
                      className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                        Math.abs(layerHeight - lh) < 0.005
                          ? "bg-[#1677FF] text-white border-[#4096FF]"
                          : "bg-[#161616] text-neutral-400 border-[#303030] hover:text-white"
                      }`}
                    >
                      {lh.toFixed(2)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Infill Density & Pattern */}
              <div>
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>Sparse Infill Density</span>
                  <span className="font-mono text-white font-bold">{infillDensity}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={infillDensity}
                  onChange={(e) => setInfillDensity(Number(e.target.value))}
                  className="w-full accent-[#1677FF] mt-1"
                />
                <div className="grid grid-cols-2 gap-2 mt-1.5">
                  <div>
                    <label className="text-[10px] text-neutral-500">Infill Pattern</label>
                    <select
                      value={infillPattern}
                      onChange={(e) => setInfillPattern(e.target.value)}
                      className="mt-0.5 w-full bg-[#131313] border border-[#333] rounded px-2 py-1 text-xs text-white"
                    >
                      {INFILL_PATTERNS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-neutral-500">Wall Loops</label>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={wallLoops}
                      onChange={(e) => setWallLoops(Math.max(1, Math.min(12, Number(e.target.value) || 2)))}
                      className="mt-0.5 w-full bg-[#131313] border border-[#333] rounded px-2 py-1 text-xs font-mono text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Supports & Brim */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="flex items-center gap-1.5 text-[11px] text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableSupport}
                      onChange={(e) => setEnableSupport(e.target.checked)}
                      className="accent-[#13C2C2]"
                    />
                    Enable Supports
                  </label>
                  <select
                    value={supportType}
                    disabled={!enableSupport}
                    onChange={(e) => setSupportType(e.target.value)}
                    className="mt-1 w-full bg-[#131313] border border-[#333] rounded px-2 py-1 text-xs text-white disabled:opacity-40"
                  >
                    <option value="tree(auto)">Tree (Auto)</option>
                    <option value="normal(auto)">Normal (Auto)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400">Brim Type</label>
                  <select
                    value={brimType}
                    onChange={(e) => setBrimType(e.target.value)}
                    className="mt-1 w-full bg-[#131313] border border-[#333] rounded px-2 py-1 text-xs text-white"
                  >
                    <option value="no_brim">No Brim</option>
                    <option value="auto_brim">Auto Brim</option>
                    <option value="outer_only">Outer Brim Only</option>
                    <option value="outer_and_inner">Outer &amp; Inner</option>
                  </select>
                </div>
              </div>

              {/* Nozzle & Bed Temps */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-neutral-500">Nozzle Temp (°C)</label>
                  <input
                    type="number"
                    min={160}
                    max={350}
                    value={nozzleTemp}
                    onChange={(e) => setNozzleTemp(Number(e.target.value) || 220)}
                    className="mt-0.5 w-full bg-[#131313] border border-[#333] rounded px-2 py-1 text-xs font-mono text-orange-300"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-neutral-500">Bed Temp (°C)</label>
                  <input
                    type="number"
                    min={0}
                    max={130}
                    value={bedTemp}
                    onChange={(e) => setBedTemp(Number(e.target.value) || 60)}
                    className="mt-0.5 w-full bg-[#131313] border border-[#333] rounded px-2 py-1 text-xs font-mono text-rose-300"
                  />
                </div>
              </div>

              {/* Auto Orient & Auto Arrange */}
              <div className="flex items-center gap-3 pt-1">
                <label className="flex items-center gap-1.5 text-[11px] text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoOrient}
                    onChange={(e) => setAutoOrient(e.target.checked)}
                    className="accent-[#1677FF]"
                  />
                  Auto-Orient
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoArrange}
                    onChange={(e) => setAutoArrange(e.target.checked)}
                    className="accent-[#1677FF]"
                  />
                  Auto-Arrange
                </label>
              </div>
            </div>

            {/* Primary Slice CTA */}
            <button
              type="button"
              disabled={slicing || parts.length === 0}
              onClick={handleSliceWithOrca}
              className="w-full py-2.5 rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-[#1677FF]/20 disabled:opacity-40 transition-colors"
            >
              <Sparkles className={`w-4 h-4 ${slicing ? "animate-spin" : ""}`} />
              {slicing ? "Slicing via OrcaSlicer CLI..." : "Slice Plate with OrcaSlicer"}
            </button>
          </div>
        </div>

        {/* CENTER COLUMN: Interactive 3D Build Plate & Layer-by-Layer G-Code Viewer */}
        <div className="xl:col-span-6 ms-panel overflow-hidden flex flex-col">
          {/* Viewport Top Overlay Bar */}
          <div className="px-3.5 py-2 bg-[#232323] border-b border-[#323232] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-neutral-300">
              <span className="font-mono text-[11px] text-[#13C2C2] font-bold">
                {activePrinter?.name || "FDM Plate"}
              </span>
              <span className="text-neutral-500">•</span>
              <span className="font-mono text-[11px] text-neutral-400">
                {bedX} × {bedY} × {bedZ} mm
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {viewMode === "prepare" && parts.length > 1 && (
                <button
                  type="button"
                  onClick={autoArrangePlate}
                  className="px-2 py-1 rounded bg-[#1A1A1A] hover:bg-[#2F2F2F] text-neutral-200 border border-[#363636] text-[11px]"
                >
                  Auto-Arrange
                </button>
              )}
              <button
                type="button"
                onClick={() => viewportRef.current?.resetCamera()}
                className="px-2 py-1 rounded bg-[#1A1A1A] hover:bg-[#2F2F2F] text-neutral-300 border border-[#363636] text-[11px] flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset View
              </button>
            </div>
          </div>

          {/* 3D WebGL Canvas */}
          <div
            className="relative h-[470px] bg-[#0f1116]"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleUploadFiles(e.dataTransfer.files);
            }}
          >
            <SlicerViewport3D
              ref={viewportRef}
              mode={viewMode}
              bedX={bedX}
              bedY={bedY}
              bedZ={bedZ}
              parts={parts}
              selectedPartId={selectedPartId}
              onSelectPart={setSelectedPartId}
              onPartMeasured={(id, sx, sy, sz) =>
                setParts((prev) =>
                  prev.map((p) => (p.id === id ? { ...p, sizeX: sx, sizeY: sy, sizeZ: sz } : p))
                )
              }
              filamentColorHex={filamentHex}
              toolpath={toolpath}
              visibleMaxLayer={visibleMaxLayer}
              showTravel={showTravel}
            />

            {/* Empty-plate Dropzone Hint */}
            {viewMode === "prepare" && parts.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="pointer-events-auto bg-[#161616]/90 backdrop-blur border border-dashed border-[#1677FF]/60 rounded-xl px-6 py-5 text-center max-w-sm space-y-2.5">
                  <Upload className="w-7 h-7 text-[#69B1FF] mx-auto" />
                  <div className="text-sm font-bold text-white">Drop STL, 3MF, or OBJ onto the Build Plate</div>
                  <p className="text-[11px] text-neutral-400">
                    Left-drag to orbit • Right-drag to pan • Scroll to zoom • Click any part to move, rotate, scale, or duplicate.
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-semibold"
                    >
                      Browse 3D Files
                    </button>
                    <button
                      type="button"
                      onClick={handleAddSampleCube}
                      className="px-3 py-1.5 rounded-lg bg-[#262626] hover:bg-[#333] text-neutral-200 text-xs font-medium"
                    >
                      Load 20mm Test Cube
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* G-Code Preview Layer Scrubber & Legend Overlay */}
            {viewMode === "preview" && toolpath && totalLayers > 0 && (
              <div className="absolute inset-x-3 bottom-3 bg-[#141414]/92 backdrop-blur border border-[#343434] rounded-xl p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPlayingLayers((p) => !p)}
                      className="p-1.5 rounded-md bg-[#1677FF] hover:bg-[#4096FF] text-white"
                      title={playingLayers ? "Pause layer playback" : "Play layer-by-layer"}
                    >
                      {playingLayers ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    </button>
                    <span className="font-mono font-bold text-white">
                      Layer {visibleMaxLayer} / {totalLayers}
                    </span>
                    {typeof activeLayerZ === "number" && (
                      <span className="font-mono text-[11px] text-[#13C2C2]">
                        Z = {activeLayerZ.toFixed(2)} mm
                      </span>
                    )}
                    {toolpath.simulated && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/35">
                        PREVIEW FALLBACK
                      </span>
                    )}
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showTravel}
                      onChange={(e) => setShowTravel(e.target.checked)}
                      className="accent-[#3B82F6]"
                    />
                    Show Travel Moves
                  </label>
                </div>

                <input
                  type="range"
                  min={1}
                  max={totalLayers}
                  value={visibleMaxLayer}
                  onChange={(e) => {
                    setPlayingLayers(false);
                    setVisibleMaxLayer(Number(e.target.value));
                  }}
                  className="w-full accent-[#13C2C2]"
                />

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-neutral-300">
                  {TOOLPATH_LEGEND.filter((it) => it.id !== 0 || showTravel).map((it) => (
                    <span key={it.id} className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: it.color }} />
                      {it.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Part Transform Controls Bar (Prepare Mode) */}
          {viewMode === "prepare" && (
            <div className="p-3 bg-[#191919] border-t border-[#2E2E2E] space-y-2.5 text-xs">
              {selectedPart ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-white truncate flex items-center gap-2">
                      <Box className="w-3.5 h-3.5 text-[#69B1FF]" />
                      <span className="truncate">{selectedPart.name}</span>
                      {selectedPart.sizeX > 0 && (
                        <span className="font-mono text-[11px] text-neutral-400">
                          {Math.round(selectedPart.sizeX * (selectedPart.scalePct / 100))}×
                          {Math.round(selectedPart.sizeY * (selectedPart.scalePct / 100))}×
                          {Math.round(selectedPart.sizeZ * (selectedPart.scalePct / 100))} mm
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={duplicateSelectedPart}
                        className="px-2 py-1 rounded bg-[#252525] hover:bg-[#333] text-neutral-200 border border-[#383838] text-[11px] flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" /> Duplicate (+1)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedPart({ posX: 0, posY: 0, rotX: 0, rotY: 0, rotZ: 0, scalePct: 100 })
                        }
                        className="px-2 py-1 rounded bg-[#252525] hover:bg-[#333] text-neutral-300 border border-[#383838] text-[11px]"
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setParts((prev) => prev.filter((p) => p.id !== selectedPart.id));
                          setSelectedPartId(null);
                        }}
                        className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 text-[11px] flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Remove
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    <div>
                      <label className="text-[10px] text-neutral-500">Move X (mm)</label>
                      <input
                        type="number"
                        value={selectedPart.posX}
                        onChange={(e) => updateSelectedPart({ posX: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full bg-[#121212] border border-[#333] rounded px-2 py-1 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500">Move Y (mm)</label>
                      <input
                        type="number"
                        value={selectedPart.posY}
                        onChange={(e) => updateSelectedPart({ posY: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full bg-[#121212] border border-[#333] rounded px-2 py-1 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500 flex items-center justify-between">
                        <span>Rot X°</span>
                        <button
                          type="button"
                          onClick={() => updateSelectedPart({ rotX: (selectedPart.rotX + 90) % 360 })}
                          className="text-[#69B1FF] hover:underline"
                        >
                          +90
                        </button>
                      </label>
                      <input
                        type="number"
                        value={selectedPart.rotX}
                        onChange={(e) => updateSelectedPart({ rotX: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full bg-[#121212] border border-[#333] rounded px-2 py-1 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500 flex items-center justify-between">
                        <span>Rot Y°</span>
                        <button
                          type="button"
                          onClick={() => updateSelectedPart({ rotY: (selectedPart.rotY + 90) % 360 })}
                          className="text-[#69B1FF] hover:underline"
                        >
                          +90
                        </button>
                      </label>
                      <input
                        type="number"
                        value={selectedPart.rotY}
                        onChange={(e) => updateSelectedPart({ rotY: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full bg-[#121212] border border-[#333] rounded px-2 py-1 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500 flex items-center justify-between">
                        <span>Rot Z°</span>
                        <button
                          type="button"
                          onClick={() => updateSelectedPart({ rotZ: (selectedPart.rotZ + 90) % 360 })}
                          className="text-[#69B1FF] hover:underline flex items-center"
                        >
                          <RotateCw className="w-2.5 h-2.5" />
                        </button>
                      </label>
                      <input
                        type="number"
                        value={selectedPart.rotZ}
                        onChange={(e) => updateSelectedPart({ rotZ: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full bg-[#121212] border border-[#333] rounded px-2 py-1 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500">Scale (%)</label>
                      <input
                        type="number"
                        min={10}
                        max={500}
                        value={selectedPart.scalePct}
                        onChange={(e) =>
                          updateSelectedPart({ scalePct: Math.max(10, Math.min(500, Number(e.target.value) || 100)) })
                        }
                        className="mt-0.5 w-full bg-[#121212] border border-[#333] rounded px-2 py-1 font-mono text-[#13C2C2]"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-[11px] text-neutral-400 flex items-center justify-between">
                  <span>
                    {parts.length > 0
                      ? "Click any model on the 3D build plate to move, rotate, scale, or duplicate it."
                      : "Import a 3D file (.STL, .3MF, .OBJ) to start preparing your build plate."}
                  </span>
                  {parts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setParts([])}
                      className="text-rose-400 hover:underline"
                    >
                      Clear Plate
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Slice Summary, Cost, Print Now & Queue Dispatch */}
        <div className="xl:col-span-3 space-y-4">
          <div className="ms-panel overflow-hidden">
            <div className="ms-panel-header">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Slice Output &amp; Dispatch
              </span>
              {sliceResult && (
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                    sliceResult.real_orca_slice
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {sliceResult.real_orca_slice ? "REAL ORCA" : "PREVIEW"}
                </span>
              )}
            </div>

            <div className="p-3.5 space-y-3 text-xs">
              {sliceResult ? (
                <>
                  {/* KPI Cards: Time, Filament, Cost, Layers */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-[#141414] border border-[#2C2C2C] rounded-lg p-2.5">
                      <div className="text-[10px] text-neutral-400 flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#69B1FF]" /> Print Time
                      </div>
                      <div className="text-base font-bold font-mono text-white mt-0.5">
                        {formatDuration(sliceResult.estimated_time_min)}
                      </div>
                    </div>
                    <div className="bg-[#141414] border border-[#2C2C2C] rounded-lg p-2.5">
                      <div className="text-[10px] text-neutral-400">Filament Used</div>
                      <div className="text-base font-bold font-mono text-[#13C2C2] mt-0.5">
                        {sliceResult.estimated_material_g} g
                      </div>
                      <div className="text-[10px] font-mono text-neutral-500">
                        {sliceResult.estimated_filament_m} m
                      </div>
                    </div>
                    <div className="bg-[#141414] border border-[#2C2C2C] rounded-lg p-2.5">
                      <div className="text-[10px] text-neutral-400">Est. Material Cost</div>
                      <div className="text-base font-bold font-mono text-emerald-400 mt-0.5">
                        ${sliceResult.estimated_cost_usd.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-[#141414] border border-[#2C2C2C] rounded-lg p-2.5">
                      <div className="text-[10px] text-neutral-400">Total Layers</div>
                      <div className="text-base font-bold font-mono text-white mt-0.5">
                        {sliceResult.total_layers}
                      </div>
                      <div className="text-[10px] font-mono text-neutral-500">
                        {sliceResult.layer_height.toFixed(2)}mm
                      </div>
                    </div>
                  </div>

                  {/* Job Details for Dispatch */}
                  <div className="space-y-2 border-t border-[#2C2C2C] pt-3">
                    <div>
                      <label className="text-[10px] text-neutral-500">Job / Part Name</label>
                      <input
                        value={jobPartName}
                        onChange={(e) => setJobPartName(e.target.value)}
                        className="mt-0.5 w-full bg-[#131313] border border-[#333] rounded px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-neutral-500">Customer</label>
                        <input
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          className="mt-0.5 w-full bg-[#131313] border border-[#333] rounded px-2 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-neutral-500">Queue Priority</label>
                        <select
                          value={priorityTier}
                          onChange={(e) => setPriorityTier(e.target.value as PriorityTier)}
                          className="mt-0.5 w-full bg-[#131313] border border-[#333] rounded px-2 py-1.5 text-xs text-white"
                        >
                          <option value="urgent">Urgent</option>
                          <option value="high">High</option>
                          <option value="normal">Normal</option>
                          <option value="low">Low</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Dual Dispatch Buttons: Send to Printer Now + Add to Print Queue */}
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      disabled={committing || !activePrinter}
                      onClick={() => handleCommit("print_now")}
                      className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send to {activePrinter?.name || "Printer"} Now
                    </button>
                    <button
                      type="button"
                      disabled={committing}
                      onClick={() => handleCommit("add_to_queue")}
                      className="w-full py-2 rounded-lg bg-[#1677FF]/20 hover:bg-[#1677FF]/30 text-[#69B1FF] border border-[#1677FF]/45 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                      Add to Print Queue
                    </button>
                    <a
                      href={`/api/slicer/result/${encodeURIComponent(sliceResult.slice_id)}/download`}
                      className="w-full py-1.5 rounded-lg bg-[#222] hover:bg-[#2F2F2F] text-neutral-300 border border-[#363636] text-[11px] font-medium flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> Download .gcode.3mf
                    </a>
                  </div>

                  {/* Collapsible OrcaSlicer CLI Log */}
                  <div className="border-t border-[#2C2C2C] pt-2">
                    <button
                      type="button"
                      onClick={() => setShowCliLog((v) => !v)}
                      className="w-full flex items-center justify-between text-[11px] font-mono text-neutral-400 hover:text-white"
                    >
                      <span className="flex items-center gap-1">
                        <Terminal className="w-3 h-3" /> OrcaSlicer CLI Log
                      </span>
                      {showCliLog ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    </button>
                    {showCliLog && (
                      <pre className="mt-2 p-2 rounded bg-[#0d0d0d] border border-[#2a2a2a] text-[10px] font-mono text-neutral-400 max-h-40 overflow-auto whitespace-pre-wrap break-all">
                        {sliceResult.log || "No output logged."}
                      </pre>
                    )}
                  </div>
                </>
              ) : (
                <div className="py-6 text-center text-neutral-500 space-y-2">
                  <Layers className="w-7 h-7 mx-auto text-neutral-600" />
                  <div className="text-xs text-neutral-300 font-medium">No active slice yet</div>
                  <p className="text-[11px]">
                    Load a model and click <strong className="text-white">Slice Plate with OrcaSlicer</strong> to inspect 3D layers, time, weight, and cost.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Desktop OrcaSlicer Watch Folder Sync Panel (Option 3) */}
      {watchOpen && (
        <div className="ms-panel border-amber-500/30 overflow-hidden">
          <div className="ms-panel-header flex-wrap gap-2">
            <span className="flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-amber-400" />
              <span className="text-white font-bold normal-case tracking-normal">
                Desktop OrcaSlicer Watch Folder Sync
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35">
                AUTO-POLLING
              </span>
            </span>
            <div className="flex flex-wrap items-center gap-2 normal-case tracking-normal">
              <code className="text-[10px] font-mono text-neutral-400 bg-[#141414] border border-[#303030] rounded px-2 py-1 max-w-md truncate">
                {watchData?.watch_dir || "backend/data/orca_watch"}
              </code>
              <button
                type="button"
                onClick={() => api.openWatchFolder().catch(() => {})}
                className="px-2.5 py-1 rounded text-[11px] font-semibold bg-[#222] hover:bg-[#323232] text-amber-300 border border-[#3a3a3a] flex items-center gap-1"
              >
                <FolderOpen className="w-3.5 h-3.5" /> Open Folder
              </button>
              <button
                type="button"
                onClick={loadWatchFolder}
                className="px-2 py-1 rounded text-[11px] bg-[#222] hover:bg-[#323232] text-neutral-300 border border-[#3a3a3a] flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>
          </div>

          <div className="p-4 space-y-3">
            <div className="text-xs text-neutral-400">
              Need paint-on supports, seam painting, or custom modifiers? Click{" "}
              <strong className="text-[#13C2C2]">Open in Desktop OrcaSlicer</strong> above, slice in full OrcaSlicer, and save/export your{" "}
              <code className="text-neutral-200">.gcode.3mf</code> into the Watch Folder — it appears here automatically ready to preview or dispatch.
            </div>

            {activeQueueJobs.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs bg-[#151515] border border-[#2c2c2c] rounded-lg px-3 py-2">
                <span className="text-neutral-400">Optional: Attach Desktop export to existing Queue Job:</span>
                <select
                  value={attachTargetJobId}
                  onChange={(e) => setAttachTargetJobId(e.target.value)}
                  className="bg-[#101010] border border-[#343434] rounded px-2 py-1 text-xs text-white"
                >
                  <option value="">Create new job (default)</option>
                  {activeQueueJobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.id} — {j.part_name} ({j.material} {j.color})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!watchData || watchData.files.length === 0 ? (
              <div className="text-xs text-neutral-500 bg-[#141414] border border-dashed border-[#303030] rounded-lg py-6 text-center">
                No Desktop OrcaSlicer exports detected yet — save a <code>.gcode.3mf</code> or <code>.gcode</code> to{" "}
                <span className="font-mono text-neutral-300">{watchData?.watch_dir}</span>.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {watchData.files.map((item) => (
                  <div
                    key={item.filename}
                    className="bg-[#151515] border border-[#2e2e2e] rounded-lg p-3 flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2.5">
                      {item.has_thumbnail ? (
                        <img
                          src={`/api/slicer/watch/${encodeURIComponent(item.filename)}/thumbnail`}
                          alt={item.filename}
                          className="w-12 h-12 rounded bg-black object-contain border border-[#333] shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded bg-[#1f1f1f] border border-[#333] flex items-center justify-center shrink-0">
                          <Box className="w-5 h-5 text-neutral-500" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white truncate" title={item.filename}>
                          {item.filename}
                        </div>
                        <div className="text-[11px] font-mono text-neutral-400 mt-0.5">
                          {formatDuration(item.estimated_time_min)} • {item.estimated_material_g || 0}g •{" "}
                          {item.total_layers || 0} layers
                        </div>
                        <div className="text-[10px] font-mono text-neutral-500">
                          {item.size_kb} KB {item.estimated_cost_usd > 0 ? `• ~$${item.estimated_cost_usd.toFixed(2)}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteWatchFile(item.filename);
                          loadWatchFolder();
                        }}
                        title="Remove from watch folder"
                        className="p-1 rounded hover:bg-rose-500/20 text-neutral-500 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.is_sliced_gcode && (
                        <button
                          type="button"
                          onClick={() => handlePreviewWatchItem(item)}
                          className="px-2 py-1 rounded bg-[#242424] hover:bg-[#333] text-[#13C2C2] border border-[#383838] text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" /> 3D Preview
                        </button>
                      )}
                      {attachTargetJobId ? (
                        <button
                          type="button"
                          disabled={committing}
                          onClick={() => handleCommit("attach_to_job", item.filename)}
                          className="flex-1 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-bold"
                        >
                          Attach to {attachTargetJobId}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={committing || !activePrinter}
                            onClick={() => handleCommit("print_now", item.filename)}
                            className="flex-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                          >
                            Print Now
                          </button>
                          <button
                            type="button"
                            disabled={committing}
                            onClick={() => handleCommit("add_to_queue", item.filename)}
                            className="flex-1 px-2 py-1 rounded bg-[#1677FF] hover:bg-[#4096FF] text-white text-[11px] font-bold"
                          >
                            + Queue
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
