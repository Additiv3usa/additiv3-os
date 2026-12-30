import React, { useState } from "react";
import { BookOpen, Palette, Plus, Trash2, X } from "lucide-react";
import { api } from "../api";
import type { MaterialColorLibraryPayload, ProcessType } from "../types";

interface Props {
  library: MaterialColorLibraryPayload;
  onChanged: () => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const MaterialLibraryModal: React.FC<Props> = ({
  library,
  onChanged,
  onClose,
  onNotify,
}) => {
  const [matTab, setMatTab] = useState<ProcessType>("FDM");
  const [matName, setMatName] = useState("");
  const [matBrand, setMatBrand] = useState("Bambu Lab");
  const [matCost, setMatCost] = useState(25);
  const [matNotes, setMatNotes] = useState("");

  const [colName, setColName] = useState("");
  const [colHex, setColHex] = useState("#1677ff");
  const [colProc, setColProc] = useState("ALL");
  const [busy, setBusy] = useState(false);

  const visibleMaterials = library.materials.filter((m) => m.process === matTab);

  const handleAddMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matName.trim()) return;
    setBusy(true);
    try {
      await api.addLibraryMaterial({
        process: matTab,
        name: matName.trim(),
        default_brand: matBrand.trim() || (matTab === "SLA" ? "Formlabs" : "Bambu Lab"),
        default_cost: matCost,
        default_unit_amount: 1000,
        notes: matNotes.trim(),
      });
      setMatName("");
      setMatNotes("");
      await onChanged();
      onNotify(`Added '${matName.trim()}' (${matTab}) to Material Library`);
    } catch (err) {
      onNotify(`Add material failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMaterial = async (id: string, name: string) => {
    try {
      await api.deleteLibraryMaterial(id);
      await onChanged();
      onNotify(`Removed '${name}' from Material Library`);
    } catch (err) {
      onNotify(`Remove failed: ${(err as Error).message}`);
    }
  };

  const handleAddColor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!colName.trim()) return;
    setBusy(true);
    try {
      await api.addLibraryColor({
        name: colName.trim(),
        hex: colHex,
        processes: colProc,
      });
      setColName("");
      await onChanged();
      onNotify(`Added color '${colName.trim()}' to Color Library`);
    } catch (err) {
      onNotify(`Add color failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveColor = async (id: string, name: string) => {
    try {
      await api.deleteLibraryColor(id);
      await onChanged();
      onNotify(`Removed color '${name}' from Color Library`);
    } catch (err) {
      onNotify(`Remove failed: ${(err as Error).message}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#1C1C1C] border border-[#343434] rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-[#252525] border-b border-[#343434] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#1677FF]" /> Centralized Material & Color Library
            </h3>
            <p className="text-[11px] text-neutral-400 mt-0.5">
              Master dropdown catalog shared across Material Inventory, Barcode Terminal, and New Quote forms.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[#363636] text-neutral-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* LEFT: STANDARD MATERIALS LIBRARY */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-300">
                Standard Materials ({visibleMaterials.length})
              </span>
              <div className="flex items-center gap-1">
                {(["FDM", "SLA"] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setMatTab(p);
                      setMatBrand(p === "SLA" ? "Formlabs" : "Bambu Lab");
                      setMatCost(p === "SLA" ? 149 : 25);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-mono font-bold border ${
                      matTab === p
                        ? p === "SLA"
                          ? "bg-purple-500/20 text-purple-300 border-purple-500/50"
                          : "bg-[#1677FF]/20 text-[#69B1FF] border-[#1677FF]/50"
                        : "bg-[#161616] text-neutral-400 border-[#2E2E2E]"
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <form
              onSubmit={handleAddMaterial}
              className="bg-[#151515] border border-[#2C2C2C] rounded-lg p-3 space-y-2"
            >
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={matName}
                  onChange={(e) => setMatName(e.target.value)}
                  placeholder={matTab === "SLA" ? "e.g. Silicone 40A" : "e.g. PLA-CF, PPS-CF"}
                  className="bg-[#111] border border-[#343434] focus:border-[#1677FF] outline-none rounded px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  value={matBrand}
                  onChange={(e) => setMatBrand(e.target.value)}
                  placeholder="Default Brand"
                  className="bg-[#111] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  value={matCost}
                  onChange={(e) => setMatCost(Number(e.target.value))}
                  placeholder="Default $"
                  className="w-24 bg-[#111] border border-[#343434] rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
                <input
                  value={matNotes}
                  onChange={(e) => setMatNotes(e.target.value)}
                  placeholder="Optional notes..."
                  className="flex-1 bg-[#111] border border-[#343434] rounded px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-1.5 rounded bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-semibold flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </form>

            <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
              {visibleMaterials.map((m) => (
                <div
                  key={m.id}
                  className="bg-[#161616] border border-[#2B2B2B] rounded px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-white flex items-center gap-2">
                      <span>{m.name}</span>
                      <span className="text-[10px] font-mono text-neutral-400">
                        {m.default_brand} • ${m.default_cost}
                      </span>
                    </div>
                    {m.notes && <div className="text-[10px] text-neutral-500 truncate">{m.notes}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveMaterial(m.id, m.name)}
                    title="Remove from library"
                    className="p-1 text-neutral-500 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* RIGHT: STANDARD COLORS LIBRARY */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-300 flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-[#13C2C2]" /> Standard Colors ({library.colors.length})
              </span>
            </div>

            <form
              onSubmit={handleAddColor}
              className="bg-[#151515] border border-[#2C2C2C] rounded-lg p-3 space-y-2"
            >
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={colHex}
                  onChange={(e) => setColHex(e.target.value)}
                  title="Pick color swatch"
                  className="w-9 h-8 bg-[#111] border border-[#343434] rounded cursor-pointer p-0.5 shrink-0"
                />
                <input
                  required
                  value={colName}
                  onChange={(e) => setColName(e.target.value)}
                  placeholder="e.g. Olive Green, Cobalt Blue"
                  className="flex-1 bg-[#111] border border-[#343434] focus:border-[#1677FF] outline-none rounded px-2.5 py-1.5 text-xs text-white"
                />
                <select
                  value={colProc}
                  onChange={(e) => setColProc(e.target.value)}
                  className="bg-[#111] border border-[#343434] rounded px-2 py-1.5 text-xs text-neutral-200"
                >
                  <option value="ALL">FDM & SLA</option>
                  <option value="FDM">FDM Only</option>
                  <option value="SLA">SLA Only</option>
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-1.5 rounded bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-semibold flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </form>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-72 overflow-y-auto pr-1">
              {library.colors.map((c) => (
                <div
                  key={c.id}
                  className="bg-[#161616] border border-[#2B2B2B] rounded px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-4 h-4 rounded-full border border-white/30 shrink-0"
                      style={{ backgroundColor: c.hex }}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">{c.name}</div>
                      <div className="text-[10px] font-mono text-neutral-500">
                        {c.hex} • {c.processes}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveColor(c.id, c.name)}
                    title="Remove color"
                    className="p-1 text-neutral-500 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
