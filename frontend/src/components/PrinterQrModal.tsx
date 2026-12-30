import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Printer as PrinterIcon,
  QrCode,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { Printer } from "../types";
import {
  buildPrinterQrItem,
  buildQrSvg,
  downloadQrSvgFile,
  isBambuAmsPrinter,
  openPrintPrinterQrSheet4x6,
  type PrinterQrLabelItem,
} from "../utils/qrcode";

interface Props {
  printers: Printer[];
  /** Optional single printer to pre-select on open (still lets user add more printers or AMS slots). */
  initialPrinterId?: string | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const PrinterQrModal: React.FC<Props> = ({
  printers,
  initialPrinterId = null,
  onClose,
  onNotify,
}) => {
  const [selectedItems, setSelectedItems] = useState<PrinterQrLabelItem[]>(() => {
    if (initialPrinterId) {
      const target = printers.find((p) => p.id === initialPrinterId);
      if (target) return [buildPrinterQrItem(target, null)];
    }
    return printers.slice(0, 4).map((p) => buildPrinterQrItem(p, null));
  });
  const [search, setSearch] = useState("");
  const [pageIdx, setPageIdx] = useState(0);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const selectedKeys = useMemo(() => new Set(selectedItems.map((i) => i.key)), [selectedItems]);

  const pages = useMemo(() => {
    const out: PrinterQrLabelItem[][] = [];
    for (let i = 0; i < selectedItems.length; i += 4) {
      out.push(selectedItems.slice(i, i + 4));
    }
    return out;
  }, [selectedItems]);

  useEffect(() => {
    if (pageIdx >= pages.length && pages.length > 0) {
      setPageIdx(pages.length - 1);
    } else if (pages.length === 0) {
      setPageIdx(0);
    }
  }, [pages.length, pageIdx]);

  const toggleItem = (printer: Printer, amsSlot: number | null) => {
    const item = buildPrinterQrItem(printer, amsSlot);
    setSelectedItems((prev) =>
      prev.some((x) => x.key === item.key)
        ? prev.filter((x) => x.key !== item.key)
        : [...prev, item]
    );
  };

  const toggleAllSlotsForPrinter = (printer: Printer) => {
    const allForPrinter = isBambuAmsPrinter(printer)
      ? [null, 1, 2, 3, 4].map((slot) => buildPrinterQrItem(printer, slot))
      : [buildPrinterQrItem(printer, null)];
    const allSelected = allForPrinter.every((it) => selectedKeys.has(it.key));
    setSelectedItems((prev) => {
      if (allSelected) {
        const drop = new Set(allForPrinter.map((it) => it.key));
        return prev.filter((x) => !drop.has(x.key));
      }
      const existing = new Set(prev.map((x) => x.key));
      return [...prev, ...allForPrinter.filter((it) => !existing.has(it.key))];
    });
  };

  const selectPreset = (mode: "all" | "fdm" | "sla" | "bambu_ams" | "clear") => {
    if (mode === "clear") {
      setSelectedItems([]);
      setPageIdx(0);
      return;
    }
    if (mode === "all") {
      setSelectedItems(printers.map((p) => buildPrinterQrItem(p, null)));
    } else if (mode === "fdm") {
      setSelectedItems(
        printers.filter((p) => p.process === "FDM").map((p) => buildPrinterQrItem(p, null))
      );
    } else if (mode === "sla") {
      setSelectedItems(
        printers.filter((p) => p.process === "SLA").map((p) => buildPrinterQrItem(p, null))
      );
    } else if (mode === "bambu_ams") {
      const list: PrinterQrLabelItem[] = [];
      for (const p of printers) {
        if (isBambuAmsPrinter(p)) {
          list.push(buildPrinterQrItem(p, null));
          for (const slot of [1, 2, 3, 4]) list.push(buildPrinterQrItem(p, slot));
        }
      }
      setSelectedItems(list);
    }
    setPageIdx(0);
  };

  const filteredPrinters = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return printers;
    return printers.filter((p) =>
      `${p.name} ${p.brand} ${p.model} ${p.process} ${p.id}`.toLowerCase().includes(q)
    );
  }, [printers, search]);

  const activePage = pages[pageIdx] || [];

  const handlePrint = () => {
    if (!selectedItems.length) {
      onNotify("Select at least 1 printer QR code to print.");
      return;
    }
    const ok = openPrintPrinterQrSheet4x6(selectedItems);
    if (!ok) {
      onNotify("Popup blocked — allow popups for Additiv3 OS to print 4×6 QR labels.");
    } else {
      onNotify(
        `Opened 4×6 thermal label sheet (${selectedItems.length} QR${
          selectedItems.length === 1 ? "" : "s"
        } across ${pages.length} sheet${pages.length === 1 ? "" : "s"}).`
      );
    }
  };

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1400);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] bg-[#1A1A1A] border border-[#343434] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#242424] border-b border-[#343434] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#1677FF]/20 border border-[#1677FF]/40 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5 text-[#69B1FF]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                Printer QR Code Studio — 4×6 Thermal Labels
              </h2>
              <p className="text-[11px] text-neutral-400 truncate">
                4 QR stickers per 4&quot;×6&quot; thermal label (2×2 grid) • Pick 1 printer, multiple printers, or Bambu AMS 1–4 slots
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#333] text-neutral-400 hover:text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main 2-column body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#2E2E2E]">
          {/* Left: Printer & AMS Slot Selector */}
          <div className="lg:col-span-7 p-4 flex flex-col gap-3">
            {/* Quick Batch Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => selectPreset("all")}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#1677FF]/20 hover:bg-[#1677FF]/30 text-[#69B1FF] border border-[#1677FF]/40"
              >
                All Fleet ({printers.length})
              </button>
              <button
                type="button"
                onClick={() => selectPreset("fdm")}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#222] hover:bg-[#2F2F2F] text-neutral-200 border border-[#363636]"
              >
                All FDM
              </button>
              <button
                type="button"
                onClick={() => selectPreset("sla")}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#222] hover:bg-[#2F2F2F] text-neutral-200 border border-[#363636]"
              >
                All SLA
              </button>
              <button
                type="button"
                onClick={() => selectPreset("bambu_ams")}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#13C2C2]/15 hover:bg-[#13C2C2]/25 text-[#13C2C2] border border-[#13C2C2]/35"
              >
                All Bambu + AMS 1–4
              </button>
              <button
                type="button"
                onClick={() => selectPreset("clear")}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#222] hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 border border-[#363636] ml-auto flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" /> Clear
              </button>
            </div>

            {/* Search bar */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter printers by name, brand, model..."
                className="w-full bg-[#121212] border border-[#323232] focus:border-[#1677FF] outline-none rounded-lg pl-8 pr-3 py-1.5 text-xs text-white"
              />
            </div>

            {/* Printer rows */}
            <div className="space-y-2 max-h-[54vh] overflow-y-auto pr-1">
              {filteredPrinters.map((p) => {
                const isBambu = isBambuAmsPrinter(p);
                const mainKey = `${p.id}::main`;
                const mainSelected = selectedKeys.has(mainKey);
                const allFiveSelected =
                  isBambu &&
                  [null, 1, 2, 3, 4].every((s) => selectedKeys.has(`${p.id}::${s ?? "main"}`));

                return (
                  <div
                    key={p.id}
                    className={`rounded-lg border p-2.5 transition-colors ${
                      mainSelected || (isBambu && [1, 2, 3, 4].some((s) => selectedKeys.has(`${p.id}::${s}`)))
                        ? "bg-[#1F2633] border-[#1677FF]/50"
                        : "bg-[#141414] border-[#2B2B2B] hover:border-[#3A3A3A]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-white truncate">{p.name}</span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              p.process === "SLA"
                                ? "bg-purple-500/20 text-purple-300 border border-purple-500/30"
                                : "bg-blue-500/20 text-blue-300 border border-blue-500/30"
                            }`}
                          >
                            {p.process}
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-400 truncate">
                          {p.brand} {p.model} • <span className="font-mono text-neutral-500">ADDITIV3-PRN:{p.id}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleItem(p, null)}
                          className={`px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors ${
                            mainSelected
                              ? "bg-[#1677FF] text-white border-[#4096FF]"
                              : "bg-[#222] text-neutral-300 border-[#383838] hover:border-[#1677FF]"
                          }`}
                        >
                          {mainSelected ? "✓ Main QR" : "+ Main QR"}
                        </button>
                        {isBambu && (
                          <button
                            type="button"
                            onClick={() => toggleAllSlotsForPrinter(p)}
                            className={`px-2 py-1 rounded text-[11px] font-semibold border transition-colors ${
                              allFiveSelected
                                ? "bg-[#13C2C2] text-neutral-950 border-[#36cfc9]"
                                : "bg-[#1C1C1C] text-[#13C2C2] border-[#13C2C2]/40 hover:bg-[#13C2C2]/15"
                            }`}
                          >
                            {allFiveSelected ? "✓ All 5" : "+ All 5"}
                          </button>
                        )}
                      </div>
                    </div>

                    {isBambu && (
                      <div className="mt-2 pt-2 border-t border-white/5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-mono uppercase text-neutral-500 mr-1">
                          Optional AMS Slot Stickers:
                        </span>
                        {[1, 2, 3, 4].map((slot) => {
                          const on = selectedKeys.has(`${p.id}::${slot}`);
                          return (
                            <button
                              key={slot}
                              type="button"
                              onClick={() => toggleItem(p, slot)}
                              className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold border transition-colors ${
                                on
                                  ? "bg-[#13C2C2] text-neutral-950 border-[#36cfc9]"
                                  : "bg-[#1B1B1B] text-neutral-400 border-[#333] hover:text-white hover:border-[#13C2C2]/60"
                              }`}
                            >
                              {on ? `✓ AMS #${slot}` : `+ AMS #${slot}`}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Live 4" x 6" Thermal Label Preview (2x2 Grid) */}
          <div className="lg:col-span-5 p-4 bg-[#141414] flex flex-col items-center justify-between gap-3">
            <div className="w-full flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-white">
                  4&quot; × 6&quot; Thermal Sheet Preview
                </div>
                <div className="text-[11px] text-neutral-400 font-mono">
                  {selectedItems.length} QR{selectedItems.length === 1 ? "" : "s"} •{" "}
                  {pages.length || 1} thermal sheet{(pages.length || 1) === 1 ? "" : "s"} (4 per sheet)
                </div>
              </div>
              {pages.length > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={pageIdx === 0}
                    onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
                    className="p-1 rounded bg-[#242424] hover:bg-[#333] text-neutral-300 disabled:opacity-30"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-[11px] font-mono text-neutral-300 px-1.5">
                    {pageIdx + 1}/{pages.length}
                  </span>
                  <button
                    type="button"
                    disabled={pageIdx >= pages.length - 1}
                    onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
                    className="p-1 rounded bg-[#242424] hover:bg-[#333] text-neutral-300 disabled:opacity-30"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Proportional 4x6 (2:3 aspect) thermal label sheet preview */}
            <div className="w-full max-w-[300px] aspect-[2/3] bg-white rounded-md shadow-xl p-1.5 grid grid-cols-2 grid-rows-2 gap-0.5 text-black">
              {Array.from({ length: 4 }, (_, idx) => {
                const item = activePage[idx];
                if (!item) {
                  return (
                    <div
                      key={idx}
                      className="border border-dashed border-neutral-300 bg-neutral-50 rounded-sm flex items-center justify-center text-[10px] font-mono text-neutral-400"
                    >
                      Open Slot {idx + 1}
                    </div>
                  );
                }
                const svg = buildQrSvg(item.code, { quietModules: 2 });
                return (
                  <div
                    key={item.key}
                    className="group relative border border-dashed border-neutral-400 rounded-sm p-1.5 flex flex-col items-center justify-between text-center overflow-hidden bg-white"
                  >
                    {/* Hover quick actions */}
                    <div className="absolute top-1 right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity bg-black/80 rounded p-0.5 z-10">
                      <button
                        type="button"
                        onClick={() => handleCopyCode(item.code)}
                        title="Copy QR code text"
                        className="p-0.5 text-white hover:text-[#13C2C2]"
                      >
                        {copiedCode === item.code ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadQrSvgFile(item)}
                        title="Download individual SVG"
                        className="p-0.5 text-white hover:text-[#69B1FF]"
                      >
                        <Download className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedItems((prev) => prev.filter((x) => x.key !== item.key))
                        }
                        title="Remove from sheet"
                        className="p-0.5 text-white hover:text-rose-400"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="w-full flex items-center justify-between border-b border-black pb-0.5 text-[7px] font-black tracking-wide">
                      <span>ADDITIV3 OS</span>
                      {item.amsSlot ? (
                        <span className="bg-black text-white px-1 rounded-[2px]">
                          AMS #{item.amsSlot}
                        </span>
                      ) : (
                        <span className="border border-black px-1 rounded-[2px]">
                          {item.process}
                        </span>
                      )}
                    </div>

                    <div
                      className="w-[82px] h-[82px] my-0.5 shrink-0"
                      dangerouslySetInnerHTML={{ __html: svg }}
                    />

                    <div className="w-full leading-tight">
                      <div className="text-[10px] font-black truncate">{item.printerName}</div>
                      <div className="text-[6.5px] text-neutral-700 truncate">
                        {item.brand} {item.model}
                      </div>
                      <div className="text-[5.8px] font-mono font-bold text-neutral-800 truncate border-t border-neutral-300 mt-0.5 pt-0.5">
                        {item.code}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="w-full text-[11px] text-neutral-400 bg-[#1B1B1B] border border-[#2C2C2C] rounded-lg px-3 py-2">
              <strong className="text-[#13C2C2]">Shop Tip:</strong> Stick these on each printer (and AMS slot lid). In{" "}
              <strong className="text-white">Inventory → Scan to Assign</strong>, scan any material + scan the printer QR in{" "}
              <strong>either order</strong> to load it automatically.
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#202020] border-t border-[#333] flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-neutral-400">
            Selected:{" "}
            <strong className="text-white font-mono">{selectedItems.length}</strong> QR sticker
            {selectedItems.length === 1 ? "" : "s"} ({pages.length} × 4&quot;×6&quot; thermal page
            {pages.length === 1 ? "" : "s"})
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-[#2A2A2A] hover:bg-[#363636] text-neutral-200 text-xs font-medium"
            >
              Close
            </button>
            <button
              type="button"
              disabled={selectedItems.length === 0}
              onClick={handlePrint}
              className="px-4 py-1.5 rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
            >
              <PrinterIcon className="w-3.5 h-3.5" />
              Print 4×6 Thermal Labels ({selectedItems.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
