import React, { useEffect, useState } from "react";
import { Upload, X } from "lucide-react";
import { api } from "../api";
import type {
  DetailLevel,
  MaterialColorLibraryPayload,
  Printer,
  PriorityTier,
  ProcessType,
} from "../types";

interface Props {
  printers: Printer[];
  onClose: () => void;
  onCreated: (msg: string) => void;
}

const FDM_MATERIALS = ["PLA", "PETG", "ABS", "ASA", "PA-CF", "TPU", "PC", "PET-CF"];
const SLA_MATERIALS = ["Grey V5", "Clear V5", "Black V5", "White V5", "Tough 2000", "Tough 1500", "Draft V2"];

export const NewQuoteModal: React.FC<Props> = ({ printers, onClose, onCreated }) => {
  const [customerName, setCustomerName] = useState("Website Customer");
  const [partName, setPartName] = useState("");
  const [process, setProcess] = useState<ProcessType>("FDM");
  const [material, setMaterial] = useState("PLA");
  const [color, setColor] = useState("Black");
  const [detailLevel, setDetailLevel] = useState<DetailLevel>("standard");
  const [infillDensity, setInfillDensity] = useState(20);
  const [quantity, setQuantity] = useState(1);
  const [priorityTier, setPriorityTier] = useState<PriorityTier>("normal");
  const [preferredPrinterId, setPreferredPrinterId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [library, setLibrary] = useState<MaterialColorLibraryPayload>({ materials: [], colors: [] });

  useEffect(() => {
    api
      .getMaterialColorLibrary()
      .then((lib) => setLibrary(lib))
      .catch(() => {});
  }, []);

  const handleProcessChange = (p: ProcessType) => {
    setProcess(p);
    if (p === "SLA") {
      setMaterial("Grey V5");
      setColor("Grey");
      setInfillDensity(100);
    } else {
      setMaterial("PLA");
      setColor("Black");
      setInfillDensity(20);
    }
    setPreferredPrinterId("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("customer_name", customerName);
      fd.append("part_name", partName || file?.name || "Custom_Part.stl");
      fd.append("process", process);
      fd.append("material", material);
      fd.append("color", color);
      fd.append("detail_level", detailLevel);
      fd.append("infill_density", String(infillDensity));
      fd.append("quantity", String(quantity));
      fd.append("priority_tier", priorityTier);
      fd.append("preferred_printer_id", preferredPrinterId);
      fd.append("auto_slice", "true");
      if (file) fd.append("file", file);

      const created = await api.uploadJob(fd);
      onCreated(`Queued '${created.part_name}' — auto-slicing via ${process === "SLA" ? "PreForm" : "OrcaSlicer"}`);
      onClose();
    } catch (err) {
      onCreated(`Error: ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const compatiblePrinters = printers.filter((p) => p.process === process);
  const libMats = library.materials.filter((m) => m.process === process).map((m) => m.name);
  const materialChoices = libMats.length > 0 ? libMats : process === "SLA" ? SLA_MATERIALS : FDM_MATERIALS;
  const colorChoices = library.colors
    .filter((c) => c.processes === "ALL" || c.processes === process)
    .map((c) => c.name);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-surface-900 border border-slate-700 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white">New Manufacturing Quote / Order</h2>
            <p className="text-xs text-slate-400">
              Automatically routes to OrcaSlicer CLI (FDM) or Formlabs PreForm API (SLA)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-surface-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Process Switch */}
          <div className="grid grid-cols-2 gap-2">
            {(["FDM", "SLA"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handleProcessChange(p)}
                className={`py-2.5 rounded-xl border text-sm font-semibold transition-all ${
                  process === p
                    ? p === "SLA"
                      ? "bg-purple-500/20 border-purple-500 text-purple-200"
                      : "bg-sky-500/20 border-sky-500 text-sky-200"
                    : "bg-surface-950 border-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                {p === "FDM" ? "FDM (OrcaSlicer CLI)" : "SLA (PreForm Server API)"}
              </button>
            ))}
          </div>

          {/* File Upload */}
          <label className="block border-2 border-dashed border-slate-700 hover:border-sky-500/60 rounded-xl p-4 text-center cursor-pointer bg-surface-950/60">
            <input
              type="file"
              accept=".stl,.3mf,.step,.stp,.obj"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setFile(f);
                if (f && !partName) setPartName(f.name);
              }}
            />
            <Upload className="w-5 h-5 mx-auto text-sky-400 mb-1" />
            <div className="text-xs font-medium text-slate-200">
              {file ? file.name : "Drop or click to attach .STL / .3MF / .STEP / .OBJ (optional for simulation)"}
            </div>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-400">Part Name</label>
              <input
                required
                value={partName}
                onChange={(e) => setPartName(e.target.value)}
                placeholder="Housing_RevC.stl"
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Customer Name</label>
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-400">Material</label>
              <select
                value={material}
                onChange={(e) => setMaterial(e.target.value)}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              >
                {materialChoices.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400">Color</label>
              <select
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              >
                {(colorChoices.length > 0 ? colorChoices : ["Black", "White", "Grey", "Clear", "Blue", "Red"]).map(
                  (c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  )
                )}
                {color && !colorChoices.includes(color) && <option value={color}>{color}</option>}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-slate-400">Part Detail Level</label>
              <select
                value={detailLevel}
                onChange={(e) => setDetailLevel(e.target.value as DetailLevel)}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="draft">{process === "SLA" ? "Draft (100µm)" : "Draft (0.28mm)"}</option>
                <option value="standard">{process === "SLA" ? "Standard (50µm)" : "Standard (0.20mm)"}</option>
                <option value="fine">{process === "SLA" ? "Fine (25µm)" : "Fine (0.12mm)"}</option>
                {process === "FDM" && <option value="ultra">Ultra (0.08mm)</option>}
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400">Infill Density ({infillDensity}%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={infillDensity}
                onChange={(e) => setInfillDensity(Number(e.target.value))}
                disabled={process === "SLA"}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white disabled:opacity-50"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">Quantity</label>
              <input
                type="number"
                min={1}
                max={500}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-400">Priority Tier</label>
              <select
                value={priorityTier}
                onChange={(e) => setPriorityTier(e.target.value as PriorityTier)}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="urgent">Urgent (Jump to Front)</option>
                <option value="high">High Priority</option>
                <option value="normal">Normal</option>
                <option value="low">Low Priority</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400">Printer Routing</label>
              <select
                value={preferredPrinterId}
                onChange={(e) => setPreferredPrinterId(e.target.value)}
                className="mt-1 w-full bg-surface-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
              >
                <option value="">Auto-Match Best Printer</option>
                {compatiblePrinters.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.loaded_material} / {p.loaded_color})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-surface-950/70 border-t border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-surface-800 text-slate-300"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Create Quote & Auto-Slice"}
          </button>
        </div>
      </form>
    </div>
  );
};
