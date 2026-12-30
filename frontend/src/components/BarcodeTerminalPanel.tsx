import React, { useEffect, useRef, useState } from "react";
import {
  Barcode,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Database,
  Printer as PrinterIcon,
  QrCode,
  ScanLine,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { api, colorToCss } from "../api";
import type {
  BarcodeCatalogEntry,
  MaterialColorLibraryPayload,
  Printer,
  ProcessType,
  Spool,
} from "../types";
import {
  buildCode128Svg,
  formatMaterialLabel,
  openPrintStickerWindow,
  type StickerLabelData,
} from "../utils/code128";
import { parsePrinterQrCode } from "../utils/qrcode";
import { PrinterQrModal } from "./PrinterQrModal";

interface Props {
  printers: Printer[];
  library: MaterialColorLibraryPayload;
  onOpenLibrary: () => void;
  onReceived: () => Promise<void>;
  onNotify: (msg: string) => void;
}

interface LogLine {
  ts: string;
  kind: "scan" | "ok" | "warn" | "info";
  text: string;
}

const SHIPMENT_PRESETS = [
  "Standard",
  "Express",
  "Bulk / Freight",
  "Local Pickup",
  "Sample / RMA",
] as const;

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function nowTimeLocal(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function clockStamp(): string {
  return new Date().toLocaleTimeString([], { hour12: false });
}

export const BarcodeTerminalPanel: React.FC<Props> = ({
  printers,
  library,
  onOpenLibrary,
  onReceived,
  onNotify,
}) => {
  const [terminalMode, setTerminalMode] = useState<"receive" | "assign">("receive");
  const [assignMatches, setAssignMatches] = useState<Spool[]>([]);
  const [selectedSpoolId, setSelectedSpoolId] = useState("");
  const [assignPrinterId, setAssignPrinterId] = useState("");
  const [assignAmsSlot, setAssignAmsSlot] = useState<string>("");
  const [autoAssignOnScan, setAutoAssignOnScan] = useState(true);
  const [lastAssignBanner, setLastAssignBanner] = useState<{ ts: string; message: string } | null>(
    null
  );
  const [showQrModal, setShowQrModal] = useState(false);

  // Refs prevent stale closures during rapid back-to-back 2D handheld or webcam scans
  const terminalModeRef = useRef(terminalMode);
  const assignMatchesRef = useRef(assignMatches);
  const selectedSpoolIdRef = useRef(selectedSpoolId);
  const assignPrinterIdRef = useRef(assignPrinterId);
  const assignAmsSlotRef = useRef(assignAmsSlot);
  const autoAssignRef = useRef(autoAssignOnScan);
  const activeBarcodeRef = useRef("");
  const printersRef = useRef(printers);
  const lastCamScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });

  useEffect(() => { terminalModeRef.current = terminalMode; }, [terminalMode]);
  useEffect(() => { assignMatchesRef.current = assignMatches; }, [assignMatches]);
  useEffect(() => { selectedSpoolIdRef.current = selectedSpoolId; }, [selectedSpoolId]);
  useEffect(() => { assignPrinterIdRef.current = assignPrinterId; }, [assignPrinterId]);
  useEffect(() => { assignAmsSlotRef.current = assignAmsSlot; }, [assignAmsSlot]);
  useEffect(() => { autoAssignRef.current = autoAssignOnScan; }, [autoAssignOnScan]);
  useEffect(() => { printersRef.current = printers; }, [printers]);

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("additiv3_barcode_terminal_collapsed") === "true";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("additiv3_barcode_terminal_collapsed", String(collapsed));
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  // Terminal scanner state
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const [scanInput, setScanInput] = useState("");
  const [activeBarcode, setActiveBarcode] = useState("");
  const [barcodeMatched, setBarcodeMatched] = useState<boolean | null>(null);
  const [autoReceiveKnown, setAutoReceiveKnown] = useState(false);
  const [rememberBarcode, setRememberBarcode] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Receiving form state
  const [process, setProcess] = useState<ProcessType>("FDM");
  const [brand, setBrand] = useState("Bambu Lab");
  const [material, setMaterial] = useState("PLA");
  const [color, setColor] = useState("Black");
  const [amount, setAmount] = useState(1000);
  const [quantity, setQuantity] = useState(1);
  const [cost, setCost] = useState(24);
  const [threshold, setThreshold] = useState(250);
  const [location, setLocation] = useState("Shop Rack");
  const [assignedPrinterId, setAssignedPrinterId] = useState("");
  const [receivedDate, setReceivedDate] = useState(todayLocal);
  const [receivedTime, setReceivedTime] = useState(nowTimeLocal);
  const [shipmentType, setShipmentType] = useState<string>("Standard");

  // Last received sticker & terminal log + catalog
  const [lastSticker, setLastSticker] = useState<StickerLabelData | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([
    {
      ts: clockStamp(),
      kind: "info",
      text: "Barcode Receiving Terminal ready — scan with USB/BT scanner or click Webcam Scan.",
    },
  ]);
  const [showCatalog, setShowCatalog] = useState(false);
  const [catalog, setCatalog] = useState<BarcodeCatalogEntry[]>([]);

  // Webcam BarcodeDetector state
  const [camOpen, setCamOpen] = useState(false);
  const [camError, setCamError] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const appendLog = (kind: LogLine["kind"], text: string) => {
    setLogs((prev) => [...prev.slice(-14), { ts: clockStamp(), kind, text }]);
  };

  const loadCatalog = async () => {
    try {
      setCatalog(await api.listBarcodeCatalog());
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const stopWebcam = () => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCamOpen(false);
  };

  useEffect(() => () => stopWebcam(), []);

  const commitReceive = async (overrides?: {
    barcode?: string;
    process?: ProcessType;
    brand?: string;
    material?: string;
    color?: string;
    amount?: number;
    cost?: number;
    threshold?: number;
    location?: string;
  }) => {
    const effProc = overrides?.process ?? process;
    const effBrand = (overrides?.brand ?? brand).trim() || "Generic";
    const effMat = (overrides?.material ?? material).trim();
    const effCol = (overrides?.color ?? color).trim() || "Black";
    const effAmt = overrides?.amount ?? amount;
    const effCost = overrides?.cost ?? cost;
    const effThresh = overrides?.threshold ?? threshold;
    const effLoc = (overrides?.location ?? location).trim() || "Shop Rack";
    const effCode = (overrides?.barcode ?? activeBarcode).trim();
    const effDate = receivedDate || todayLocal();
    const effTime = receivedTime || nowTimeLocal();
    const effShip = shipmentType.trim() || "Standard";

    if (!effMat) {
      appendLog("warn", "Enter a Material Type before receiving.");
      return;
    }

    setBusy(true);
    try {
      const res = await api.receiveMaterialBarcode({
        barcode: effCode,
        process: effProc,
        brand: effBrand,
        material: effMat,
        color: effCol,
        hex: colorToCss(effCol),
        amount: effAmt,
        quantity: Math.max(1, quantity),
        cost_per_unit: effCost,
        low_stock_threshold: effThresh,
        location: effLoc,
        assigned_printer_id: assignedPrinterId || null,
        received_date: effDate,
        received_time: effTime,
        shipment_type: effShip,
        remember_barcode: rememberBarcode,
      });

      const sticker: StickerLabelData = {
        material_label: res.material_label,
        process: effProc,
        brand: effBrand,
        material: effMat,
        color: effCol,
        amount: effAmt,
        unit: effProc === "SLA" ? "mL" : "g",
        received_date: res.received_date,
        received_time: res.received_time,
        shipment_type: res.shipment_type,
        barcode: effCode,
      };
      setLastSticker(sticker);
      appendLog(
        "ok",
        `RECEIVED ×${res.received_count} → ${res.material_label} (${effCol}, ${effShip} @ ${res.received_date} ${res.received_time})${
          res.catalog_saved ? " [SKU learned]" : ""
        }`
      );
      onNotify(`Received ×${res.received_count} ${res.material_label}`);
      await Promise.all([onReceived(), loadCatalog()]);
      setScanInput("");
      setTimeout(() => scanInputRef.current?.focus(), 40);
    } catch (err) {
      const msg = (err as Error).message;
      appendLog("warn", `Receive failed: ${msg}`);
      onNotify(`Receive failed: ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAssignToPrinter = async (overrides?: {
    spoolId?: string;
    code?: string;
    printerId?: string;
    amsSlot?: number | null;
    resetAfter?: boolean;
  }): Promise<boolean> => {
    const targetPrinter = overrides?.printerId ?? assignPrinterIdRef.current;
    if (!targetPrinter) {
      appendLog("warn", "Scan a Printer QR code or select a target printer first.");
      onNotify("Select or scan a target printer first");
      return false;
    }
    const sid = overrides?.spoolId ?? (selectedSpoolIdRef.current || undefined);
    const code = overrides?.code ?? (activeBarcodeRef.current || undefined);
    if (!sid && !code) {
      appendLog("warn", "Scan a MAT-label or SKU barcode first.");
      return false;
    }
    const slotVal =
      overrides?.amsSlot !== undefined
        ? overrides.amsSlot
        : assignAmsSlotRef.current
        ? Number(assignAmsSlotRef.current)
        : null;

    setBusy(true);
    try {
      const res = await api.assignScannedMaterial({
        spool_id: sid,
        barcode_or_label: code,
        printer_id: targetPrinter,
        ams_slot: slotVal,
      });
      appendLog("ok", res.message);
      onNotify(res.message);
      setLastAssignBanner({ ts: clockStamp(), message: res.message });

      if (overrides?.resetAfter !== false) {
        setAssignMatches([]);
        assignMatchesRef.current = [];
        setSelectedSpoolId("");
        selectedSpoolIdRef.current = "";
        setActiveBarcode("");
        activeBarcodeRef.current = "";
        setBarcodeMatched(null);
        setAssignPrinterId("");
        assignPrinterIdRef.current = "";
        setAssignAmsSlot("");
        assignAmsSlotRef.current = "";
      }

      await onReceived();
      setTimeout(() => scanInputRef.current?.focus(), 40);
      return true;
    } catch (err) {
      const msg = (err as Error).message;
      appendLog("warn", `Assign failed: ${msg}`);
      onNotify(`Assign failed: ${msg}`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleScanCode = async (rawCode: string): Promise<"completed" | "waiting_second" | "done"> => {
    const code = rawCode.trim();
    if (!code) return "done";

    setScanInput("");
    setReceivedDate(todayLocal());
    setReceivedTime(nowTimeLocal());
    appendLog("scan", `SCANNED: ${code}`);

    // 1. Check if the scanned code is an Additiv3 Printer QR (ADDITIV3-PRN:<id>[:AMS1..4])
    const parsedPrinter = parsePrinterQrCode(code);
    if (parsedPrinter) {
      const matchedPrinter = printersRef.current.find(
        (p) => p.id.toLowerCase() === parsedPrinter.printerId.toLowerCase()
      );
      if (!matchedPrinter) {
        appendLog(
          "warn",
          `Printer QR '${parsedPrinter.printerId}' did not match any active printer in your fleet.`
        );
        onNotify(`Unknown printer QR: ${parsedPrinter.printerId}`);
        return "done";
      }

      if (terminalModeRef.current !== "assign") {
        setTerminalMode("assign");
        terminalModeRef.current = "assign";
        appendLog("info", "Printer QR detected → switched to Scan to Assign mode.");
      }

      const slotNum = matchedPrinter.process === "FDM" ? parsedPrinter.amsSlot : null;
      const slotStr = slotNum ? String(slotNum) : "";
      const slotSuffix = slotNum ? ` • AMS Slot #${slotNum}` : "";

      // Check if a Material spool is already staged from Scan #1
      const stagedSpool = assignMatchesRef.current.find(
        (s) => s.id === selectedSpoolIdRef.current
      );
      if (stagedSpool && stagedSpool.process !== matchedPrinter.process) {
        appendLog(
          "warn",
          `Process mismatch: cannot load ${stagedSpool.process} material (${stagedSpool.material}) onto ${matchedPrinter.process} printer ${matchedPrinter.name}. Scan a ${stagedSpool.process} printer QR instead.`
        );
        onNotify(`Process mismatch: ${stagedSpool.process} material vs ${matchedPrinter.process} printer`);
        return "waiting_second";
      }

      setAssignPrinterId(matchedPrinter.id);
      assignPrinterIdRef.current = matchedPrinter.id;
      setAssignAmsSlot(slotStr);
      assignAmsSlotRef.current = slotStr;
      appendLog("ok", `PRINTER SCANNED → ${matchedPrinter.name} (${matchedPrinter.process}${slotSuffix})`);

      if ((stagedSpool || activeBarcodeRef.current) && autoAssignRef.current) {
        const ok = await handleAssignToPrinter({
          spoolId: stagedSpool?.id,
          code: activeBarcodeRef.current || undefined,
          printerId: matchedPrinter.id,
          amsSlot: slotNum,
          resetAfter: true,
        });
        return ok ? "completed" : "waiting_second";
      }

      if (!stagedSpool) {
        appendLog("info", `Printer locked (${matchedPrinter.name}${slotSuffix}) — now scan a Material barcode to auto-assign.`);
        return "waiting_second";
      }
      return "done";
    }

    // 2. Otherwise treat scanned code as a Material sticker (MAT-...) or SKU barcode
    setActiveBarcode(code);
    activeBarcodeRef.current = code;

    try {
      const res = await api.lookupBarcode(code);
      const inStockMatches = res.matching_spools.filter((s) => s.remaining_amount > 0);
      const stagedPrinter = printersRef.current.find((p) => p.id === assignPrinterIdRef.current);

      // Prefer spools matching the staged printer's process if a printer was scanned first
      const sortedMatches = stagedPrinter
        ? [...inStockMatches].sort((a, b) =>
            a.process === stagedPrinter.process && b.process !== stagedPrinter.process
              ? -1
              : b.process === stagedPrinter.process && a.process !== stagedPrinter.process
              ? 1
              : 0
          )
        : inStockMatches;

      setAssignMatches(sortedMatches);
      assignMatchesRef.current = sortedMatches;
      const bestSpool = sortedMatches[0];
      setSelectedSpoolId(bestSpool?.id || "");
      selectedSpoolIdRef.current = bestSpool?.id || "";

      if (terminalModeRef.current === "assign") {
        if (bestSpool) {
          setBarcodeMatched(true);
          appendLog(
            "ok",
            `MATERIAL SCANNED → ${bestSpool.material_label || bestSpool.name} (${bestSpool.material} ${bestSpool.color}, ${bestSpool.remaining_amount}${bestSpool.unit})`
          );

          if (stagedPrinter) {
            if (bestSpool.process !== stagedPrinter.process) {
              appendLog(
                "warn",
                `Process mismatch: ${bestSpool.process} material (${bestSpool.material}) cannot be loaded onto ${stagedPrinter.process} printer ${stagedPrinter.name}.`
              );
              onNotify(`Process mismatch: ${bestSpool.process} material vs ${stagedPrinter.process} printer`);
              return "waiting_second";
            }
            if (autoAssignRef.current) {
              const slotNum = assignAmsSlotRef.current ? Number(assignAmsSlotRef.current) : null;
              const ok = await handleAssignToPrinter({
                spoolId: bestSpool.id,
                code,
                printerId: stagedPrinter.id,
                amsSlot: slotNum,
                resetAfter: true,
              });
              return ok ? "completed" : "waiting_second";
            }
          } else {
            appendLog(
              "info",
              `Material staged — now scan a ${bestSpool.process} Printer QR code to auto-assign.`
            );
            return "waiting_second";
          }
        } else {
          setBarcodeMatched(false);
          appendLog(
            "warn",
            `No in-stock spool/cartridge matched '${code}'. Switch to 'Receive New Stock' first.`
          );
        }
        return "done";
      }

      if (res.found && res.mapping) {
        const m = res.mapping;
        setBarcodeMatched(true);
        setProcess(m.process);
        setBrand(m.brand);
        setMaterial(m.material);
        setColor(m.color);
        setAmount(m.unit_amount);
        setCost(m.cost_per_unit);
        setThreshold(m.low_stock_threshold);
        setLocation(m.default_location || "Shop Rack");
        appendLog("ok", `Matched learned SKU → ${m.process} • ${m.brand} ${m.material} (${m.color})`);

        if (autoReceiveKnown) {
          await commitReceive({
            barcode: code,
            process: m.process,
            brand: m.brand,
            material: m.material,
            color: m.color,
            amount: m.unit_amount,
            cost: m.cost_per_unit,
            threshold: m.low_stock_threshold,
            location: m.default_location || "Shop Rack",
          });
        }
      } else {
        setBarcodeMatched(false);
        if (res.matching_spools.length > 0) {
          const sp = res.matching_spools[0];
          appendLog(
            "info",
            `Matched existing inventory label: ${sp.material_label || sp.name} (${sp.remaining_amount}${sp.unit} remaining).`
          );
        } else {
          appendLog(
            "warn",
            `New barcode '${code}' — confirm Brand, Material & Color below, then click Receive & Label to teach this SKU.`
          );
        }
      }
      return "done";
    } catch (err) {
      appendLog("warn", `Lookup error: ${(err as Error).message}`);
      return "done";
    }
  };

  const startWebcamScanner = async () => {
    setCamError("");
    if (camOpen) {
      stopWebcam();
      return;
    }
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
        };
      }
    ).BarcodeDetector;

    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("Camera access is unavailable in this browser context.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCamOpen(true);

      setTimeout(async () => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        if (!DetectorCtor) {
          setCamError(
            "Live camera opened, but this browser lacks native BarcodeDetector API — use a USB/Bluetooth scanner or Chrome/Edge."
          );
          return;
        }
        const detector = new DetectorCtor({
          formats: ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "qr_code"],
        });
        scanTimerRef.current = setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const found = await detector.detect(videoRef.current);
            if (found.length > 0 && found[0].rawValue) {
              const value = found[0].rawValue.trim();
              const nowMs = Date.now();
              if (
                lastCamScanRef.current.code === value &&
                nowMs - lastCamScanRef.current.at < 1800
              ) {
                return;
              }
              lastCamScanRef.current = { code: value, at: nowMs };
              const outcome = await handleScanCode(value);
              if (outcome !== "waiting_second") {
                stopWebcam();
              }
            }
          } catch {
            /* ignore frame decode errors */
          }
        }, 350);
      }, 60);
    } catch (err) {
      setCamError(`Could not open webcam: ${(err as Error).message}`);
      stopWebcam();
    }
  };

  const handleDeleteSku = async (code: string) => {
    try {
      await api.deleteBarcodeMapping(code);
      await loadCatalog();
      onNotify(`Removed learned SKU ${code}`);
    } catch (err) {
      onNotify(`Delete SKU failed: ${(err as Error).message}`);
    }
  };

  const previewLabel = formatMaterialLabel(receivedDate, brand, material);
  const previewBarcodeSvg = buildCode128Svg(previewLabel, { barHeight: 36, quietModules: 8 });

  const handleCopyLabel = () => {
    navigator.clipboard?.writeText(previewLabel).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="ms-panel border-[#1677FF]/35">
      {/* Whole-bar collapsible header */}
      <div
        onClick={() => setCollapsed((v) => !v)}
        className="ms-panel-header cursor-pointer hover:bg-[#2E2E2E] transition-colors select-none flex-wrap gap-2"
      >
        <span className="flex items-center gap-2">
          {collapsed ? (
            <ChevronRight className="w-4 h-4 text-neutral-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-neutral-400" />
          )}
          <Terminal className="w-4 h-4 text-[#13C2C2]" />
          <span className="text-white font-bold normal-case tracking-normal">
            Barcode Receiving Terminal
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            SCANNER READY
          </span>
        </span>

        <div
          className="flex flex-wrap items-center gap-2 normal-case tracking-normal"
          onClick={(e) => e.stopPropagation()}
        >
          <label className="flex items-center gap-1.5 text-[11px] text-neutral-300 bg-[#1B1B1B] border border-[#343434] rounded px-2 py-1 cursor-pointer">
            <input
              type="checkbox"
              checked={autoReceiveKnown}
              onChange={(e) => setAutoReceiveKnown(e.target.checked)}
              className="accent-[#13C2C2]"
            />
            Auto-Receive Known SKUs
          </label>
          <button
            type="button"
            onClick={startWebcamScanner}
            className={`px-2.5 py-1 rounded text-[11px] font-semibold border flex items-center gap-1 transition-colors ${
              camOpen
                ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                : "bg-[#1E1E1E] hover:bg-[#333333] text-[#69B1FF] border-[#383838]"
            }`}
          >
            <Camera className="w-3.5 h-3.5" /> {camOpen ? "Stop Camera" : "Webcam Scan"}
          </button>
          <button
            type="button"
            onClick={() => setShowQrModal(true)}
            className="px-2.5 py-1 rounded text-[11px] font-semibold bg-[#1677FF]/15 hover:bg-[#1677FF]/25 text-[#69B1FF] border border-[#1677FF]/40 flex items-center gap-1"
          >
            <QrCode className="w-3.5 h-3.5" /> Printer QRs (4×6)
          </button>
          <button
            type="button"
            onClick={() => setShowCatalog((v) => !v)}
            className="px-2.5 py-1 rounded text-[11px] font-medium bg-[#1E1E1E] hover:bg-[#333333] text-neutral-300 border border-[#383838] flex items-center gap-1"
          >
            <Database className="w-3.5 h-3.5" /> SKUs ({catalog.length})
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-4 space-y-4">
          {/* Terminal Mode Switcher: Receive New Stock vs. Scan to Assign Printer */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-[#141414] border border-[#2E2E2E] p-1 gap-1">
              <button
                type="button"
                onClick={() => {
                  setTerminalMode("receive");
                  setTimeout(() => scanInputRef.current?.focus(), 30);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  terminalMode === "receive"
                    ? "bg-[#1677FF] text-white"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                <ScanLine className="w-3.5 h-3.5" /> Receive New Stock
              </button>
              <button
                type="button"
                onClick={() => {
                  setTerminalMode("assign");
                  setTimeout(() => scanInputRef.current?.focus(), 30);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  terminalMode === "assign"
                    ? "bg-[#13C2C2] text-neutral-950"
                    : "text-neutral-400 hover:text-white"
                }`}
              >
                <Cpu className="w-3.5 h-3.5" /> Scan to Assign Printer
              </button>
            </div>
            {terminalMode === "assign" && (
              <label className="flex items-center gap-1.5 text-[11px] text-neutral-300 bg-[#181818] border border-[#323232] rounded px-2.5 py-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoAssignOnScan}
                  onChange={(e) => setAutoAssignOnScan(e.target.checked)}
                  className="accent-[#13C2C2]"
                />
                Auto-Assign immediately on Scan
              </label>
            )}
          </div>

          {/* Top Terminal Scan Line + Live Terminal Log */}
          <div className="bg-[#0F0F0F] border border-[#2C2C2C] rounded-lg overflow-hidden">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleScanCode(scanInput);
              }}
              className="flex items-center gap-2 px-3 py-2.5 border-b border-[#242424] bg-[#141414]"
            >
              <ScanLine className="w-4 h-4 text-[#13C2C2] shrink-0" />
              <span className="font-mono text-xs text-[#13C2C2] font-bold shrink-0">scan&gt;</span>
              <input
                ref={scanInputRef}
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder={
                  terminalMode === "assign"
                    ? "2-Scan Mode: Scan Material barcode + Printer QR (ADDITIV3-PRN:...) in either order..."
                    : "Scan barcode with USB/Bluetooth scanner (or scan a Printer QR to jump straight to Assign)..."
                }
                className="flex-1 bg-transparent outline-none text-xs font-mono text-white placeholder:text-neutral-500"
              />
              {activeBarcode && (
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                    barcodeMatched
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/35"
                  }`}
                >
                  {barcodeMatched ? "KNOWN SKU" : "NEW SKU"}: {activeBarcode}
                </span>
              )}
              <button
                type="submit"
                className="px-3 py-1 rounded bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-semibold shrink-0"
              >
                Scan
              </button>
            </form>

            {/* Live Webcam Preview when enabled */}
            {camOpen && (
              <div className="p-3 bg-black border-b border-[#242424] flex flex-col sm:flex-row items-center gap-3">
                <div className="relative w-64 aspect-video bg-[#111] rounded overflow-hidden border border-[#13C2C2]/60 shrink-0">
                  <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
                  <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 h-0.5 bg-[#13C2C2] shadow-[0_0_8px_#13C2C2]" />
                </div>
                <div className="text-xs text-neutral-300 space-y-1.5">
                  <div className="font-semibold text-[#13C2C2]">Point barcode at camera</div>
                  <p className="text-neutral-400">
                    Supports Code 128, UPC-A/E, EAN-13/8, Code 39, and QR codes. Automatically stops once scanned.
                  </p>
                  <button
                    type="button"
                    onClick={stopWebcam}
                    className="px-2.5 py-1 rounded bg-[#272727] hover:bg-[#363636] text-neutral-200 text-[11px] inline-flex items-center gap-1"
                  >
                    <X className="w-3 h-3" /> Close Camera
                  </button>
                </div>
              </div>
            )}

            {camError && (
              <div className="px-3 py-2 text-xs font-mono text-amber-300 bg-amber-500/10 border-b border-amber-500/30">
                {camError}
              </div>
            )}

            {/* Terminal Activity Feed */}
            <div className="px-3 py-2 max-h-24 overflow-y-auto font-mono text-[11px] space-y-0.5">
              {logs.map((line, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className="text-neutral-600 shrink-0">[{line.ts}]</span>
                  <span
                    className={
                      line.kind === "ok"
                        ? "text-emerald-400"
                        : line.kind === "warn"
                        ? "text-amber-300"
                        : line.kind === "scan"
                        ? "text-[#13C2C2]"
                        : "text-neutral-400"
                    }
                  >
                    {line.text}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {terminalMode === "assign" ? (
            <div className="bg-[#161616] border border-[#13C2C2]/40 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#13C2C2] flex items-center gap-1.5">
                  <Cpu className="w-4 h-4" /> 2-Scan Assignment — Scan Material + Scan Printer QR (Either Order)
                </div>
                <button
                  type="button"
                  onClick={() => setShowQrModal(true)}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold bg-[#1677FF]/15 hover:bg-[#1677FF]/25 text-[#69B1FF] border border-[#1677FF]/40 flex items-center gap-1"
                >
                  <QrCode className="w-3.5 h-3.5" /> Print Printer QRs (4×6)
                </button>
              </div>

              {/* Last Completed Assignment Confirmation Banner */}
              {lastAssignBanner && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span className="font-mono text-[11px] text-emerald-400/80 shrink-0">
                      [{lastAssignBanner.ts}]
                    </span>
                    <span className="font-semibold truncate">{lastAssignBanner.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLastAssignBanner(null)}
                    className="text-emerald-300/70 hover:text-white shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Live 2-Step Pair Status Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Slot A: Scanned Material */}
                <div
                  className={`rounded-lg border p-3 space-y-2 ${
                    selectedSpoolId
                      ? "bg-emerald-500/10 border-emerald-500/45"
                      : "bg-[#121212] border-dashed border-[#383838]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-neutral-400">
                      Scan A • Material Spool / Resin ({assignMatches.length} matched)
                    </span>
                    {selectedSpoolId && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSpoolId("");
                          selectedSpoolIdRef.current = "";
                          setAssignMatches([]);
                          assignMatchesRef.current = [];
                          setActiveBarcode("");
                          activeBarcodeRef.current = "";
                          setBarcodeMatched(null);
                          setTimeout(() => scanInputRef.current?.focus(), 20);
                        }}
                        className="text-[10px] text-neutral-400 hover:text-white flex items-center gap-0.5"
                      >
                        <X className="w-3 h-3" /> Clear
                      </button>
                    )}
                  </div>
                  <select
                    value={selectedSpoolId}
                    onChange={(e) => {
                      setSelectedSpoolId(e.target.value);
                      selectedSpoolIdRef.current = e.target.value;
                    }}
                    className="w-full bg-[#101010] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                  >
                    {assignMatches.length === 0 ? (
                      <option value="">Waiting for Material barcode (MAT-... or SKU)...</option>
                    ) : (
                      assignMatches.map((sp) => (
                        <option key={sp.id} value={sp.id}>
                          {sp.material_label || sp.name} • {sp.material} ({sp.color}) • {sp.remaining_amount}
                          {sp.unit} [{sp.container_state || "sealed"}]
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {/* Slot B: Scanned Printer QR */}
                <div
                  className={`rounded-lg border p-3 space-y-2 ${
                    assignPrinterId
                      ? "bg-[#13C2C2]/10 border-[#13C2C2]/55"
                      : "bg-[#121212] border-dashed border-[#383838]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-neutral-400 flex items-center gap-1">
                      <QrCode className="w-3 h-3 text-[#13C2C2]" /> Scan B • Target Printer QR
                    </span>
                    {assignPrinterId && (
                      <button
                        type="button"
                        onClick={() => {
                          setAssignPrinterId("");
                          assignPrinterIdRef.current = "";
                          setAssignAmsSlot("");
                          assignAmsSlotRef.current = "";
                          setTimeout(() => scanInputRef.current?.focus(), 20);
                        }}
                        className="text-[10px] text-neutral-400 hover:text-white flex items-center gap-0.5"
                      >
                        <X className="w-3 h-3" /> Clear
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={assignPrinterId}
                      onChange={(e) => {
                        setAssignPrinterId(e.target.value);
                        assignPrinterIdRef.current = e.target.value;
                        setAssignAmsSlot("");
                        assignAmsSlotRef.current = "";
                      }}
                      className="w-full bg-[#101010] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="">Waiting for Printer QR (or select)...</option>
                      {printers
                        .filter((p) => {
                          const selSp = assignMatches.find((s) => s.id === selectedSpoolId);
                          return !selSp || p.process === selSp.process;
                        })
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.process})
                          </option>
                        ))}
                    </select>
                    <select
                      value={assignAmsSlot}
                      onChange={(e) => {
                        setAssignAmsSlot(e.target.value);
                        assignAmsSlotRef.current = e.target.value;
                      }}
                      disabled={
                        !assignPrinterId ||
                        printers.find((p) => p.id === assignPrinterId)?.process === "SLA"
                      }
                      className="w-full bg-[#101010] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white disabled:opacity-40"
                    >
                      <option value="">Direct / External Spool</option>
                      <option value="1">AMS Slot #1</option>
                      <option value="2">AMS Slot #2</option>
                      <option value="3">AMS Slot #3</option>
                      <option value="4">AMS Slot #4</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-neutral-400">
                  {autoAssignOnScan
                    ? "Auto-Assign is ON — scanning both Material + Printer QR assigns immediately and resets for the next pair."
                    : "Manual Confirm mode — scan both codes, then click Assign & Load on Printer."}
                </div>
                <button
                  type="button"
                  disabled={busy || !assignPrinterId || (!selectedSpoolId && !activeBarcode)}
                  onClick={() => handleAssignToPrinter()}
                  className="px-4 py-2 rounded-lg bg-[#13C2C2] hover:bg-[#36cfc9] text-neutral-950 text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Cpu className="w-3.5 h-3.5" /> Assign & Load on Printer
                </button>
              </div>
            </div>
          ) : (
            <>
          {/* Live Generated Label Preview + Sticker Printer */}
          <div className="bg-[#161616] border border-[#2F2F2F] rounded-lg p-3.5 flex flex-col lg:flex-row items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0 flex-1 w-full">
              <div className="text-[10px] font-mono uppercase tracking-wider text-neutral-400 flex items-center gap-1.5">
                <Barcode className="w-3.5 h-3.5 text-[#1677FF]" /> Generated Label Preview
                <span className="text-neutral-500">
                  (["MAT"-YEAR_MONTH_DATE-(MATERIAL_BRAND)-(MATERIAL_TYPE)])
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-sm sm:text-base font-mono font-bold text-[#13C2C2] bg-[#101010] border border-[#2F2F2F] rounded px-2.5 py-1 break-all">
                  {previewLabel}
                </code>
                <button
                  type="button"
                  onClick={handleCopyLabel}
                  className="px-2 py-1 rounded bg-[#272727] hover:bg-[#343434] text-neutral-200 border border-[#383838] text-[11px] flex items-center gap-1"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0 w-full lg:w-auto justify-between lg:justify-end">
              <div
                className="w-48 bg-white rounded p-1.5 border border-neutral-600"
                title={previewLabel}
                dangerouslySetInnerHTML={{ __html: previewBarcodeSvg }}
              />
              <button
                type="button"
                onClick={() =>
                  openPrintStickerWindow(
                    lastSticker && lastSticker.material_label === previewLabel
                      ? lastSticker
                      : {
                          material_label: previewLabel,
                          process,
                          brand,
                          material,
                          color,
                          amount,
                          unit: process === "SLA" ? "mL" : "g",
                          received_date: receivedDate,
                          received_time: receivedTime,
                          shipment_type: shipmentType,
                          barcode: activeBarcode,
                        }
                  )
                }
                className="px-3 py-2 rounded-lg bg-[#272727] hover:bg-[#1677FF] text-white border border-[#3B3B3B] text-xs font-semibold flex items-center gap-1.5 transition-colors shrink-0"
              >
                <PrinterIcon className="w-3.5 h-3.5" /> Print Sticker
              </button>
            </div>
          </div>

          {/* Receiving Details Form: Date, Time, Shipment Type, Brand, Material, Color */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              commitReceive();
            }}
            className="space-y-3"
          >
            {/* Row 1: Receive Date, Receive Time, Shipment Type */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-3">
                <label className="text-[11px] text-neutral-400">Receive Date</label>
                <input
                  type="date"
                  required
                  value={receivedDate}
                  onChange={(e) => setReceivedDate(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="lg:col-span-3">
                <label className="text-[11px] text-neutral-400 flex items-center justify-between">
                  <span>Receive Time</span>
                  <button
                    type="button"
                    onClick={() => {
                      setReceivedDate(todayLocal());
                      setReceivedTime(nowTimeLocal());
                    }}
                    className="text-[10px] text-[#69B1FF] hover:underline flex items-center gap-0.5"
                  >
                    <Clock className="w-2.5 h-2.5" /> Now
                  </button>
                </label>
                <input
                  type="time"
                  required
                  value={receivedTime}
                  onChange={(e) => setReceivedTime(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-6">
                <label className="text-[11px] text-neutral-400">Shipment Type</label>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {SHIPMENT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setShipmentType(preset)}
                      className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                        shipmentType === preset
                          ? "bg-[#1677FF]/25 text-[#69B1FF] border-[#1677FF]"
                          : "bg-[#1A1A1A] text-neutral-400 border-[#323232] hover:text-white"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <input
                    value={shipmentType}
                    onChange={(e) => setShipmentType(e.target.value)}
                    placeholder="Custom shipment..."
                    className="flex-1 min-w-[110px] bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded px-2 py-1 text-xs text-white"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: Process, Brand, Material Type, Color, Qty & Unit */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div>
                <label className="text-[11px] text-neutral-400">Process</label>
                <select
                  value={process}
                  onChange={(e) => {
                    const nextP = e.target.value as ProcessType;
                    setProcess(nextP);
                    if (nextP === "SLA") {
                      setBrand("Formlabs");
                      setMaterial("Grey V5");
                      setColor("Grey");
                      setCost(149);
                    } else {
                      setBrand("Bambu Lab");
                      setMaterial("PLA");
                      setColor("Black");
                      setCost(24);
                    }
                  }}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="FDM">FDM (g)</option>
                  <option value="SLA">SLA (mL)</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Material Brand</label>
                <input
                  required
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Bambu Lab, Formlabs..."
                  className="mt-1 w-full bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400 flex items-center justify-between">
                  <span>Material Type</span>
                  <button
                    type="button"
                    onClick={onOpenLibrary}
                    className="text-[10px] text-[#69B1FF] hover:underline"
                  >
                    + Library
                  </button>
                </label>
                <select
                  required
                  value={material}
                  onChange={(e) => {
                    const chosen = e.target.value;
                    setMaterial(chosen);
                    const meta = library.materials.find(
                      (m) => m.process === process && m.name.toLowerCase() === chosen.toLowerCase()
                    );
                    if (meta) {
                      setBrand(meta.default_brand);
                      setCost(meta.default_cost);
                    }
                  }}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  {library.materials
                    .filter((m) => m.process === process)
                    .map((m) => (
                      <option key={m.id} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  {material &&
                    !library.materials.some(
                      (m) => m.process === process && m.name.toLowerCase() === material.toLowerCase()
                    ) && <option value={material}>{material}</option>}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-neutral-400 flex items-center justify-between">
                  <span>Color</span>
                  <button
                    type="button"
                    onClick={onOpenLibrary}
                    className="text-[10px] text-[#13C2C2] hover:underline"
                  >
                    + Colors
                  </button>
                </label>
                <select
                  required
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] focus:border-[#1677FF] outline-none rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  {library.colors
                    .filter((c) => c.processes === "ALL" || c.processes === process)
                    .map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  {color &&
                    !library.colors.some((c) => c.name.toLowerCase() === color.toLowerCase()) && (
                      <option value={color}>{color}</option>
                    )}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">
                  Size / Unit ({process === "SLA" ? "mL" : "g"})
                </label>
                <input
                  type="number"
                  min={1}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400">Qty Received</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>

            {/* Row 3: Barcode SKU, Cost, Location, Printer, Remember + Submit */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-3">
                <label className="text-[11px] text-neutral-400">Scanned Barcode / SKU</label>
                <input
                  value={activeBarcode}
                  onChange={(e) => setActiveBarcode(e.target.value)}
                  placeholder="Optional UPC / EAN / SKU"
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="text-[11px] text-neutral-400">Cost ($ / unit)</label>
                <input
                  type="number"
                  min={0}
                  value={cost}
                  onChange={(e) => setCost(Number(e.target.value))}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="text-[11px] text-neutral-400">Shelf / Location</label>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="text-[11px] text-neutral-400">Assign Printer</label>
                <select
                  value={assignedPrinterId}
                  onChange={(e) => setAssignedPrinterId(e.target.value)}
                  className="mt-1 w-full bg-[#141414] border border-[#343434] rounded-lg px-2 py-1.5 text-xs text-white"
                >
                  <option value="">In Storage</option>
                  {printers
                    .filter((p) => p.process === process)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-4 lg:col-span-3 flex items-center justify-end gap-2">
                <label className="flex items-center gap-1.5 text-[11px] text-neutral-400 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={rememberBarcode}
                    onChange={(e) => setRememberBarcode(e.target.checked)}
                    className="accent-[#1677FF]"
                  />
                  Learn SKU
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded-lg bg-[#1677FF] hover:bg-[#4096FF] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 shrink-0"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  {busy ? "Receiving..." : `Receive ×${quantity} & Label`}
                </button>
              </div>
            </div>
          </form>
            </>
          )}

          {/* Learned Barcode SKU Catalog Drawer */}
          {showCatalog && (
            <div className="border-t border-[#2E2E2E] pt-3 space-y-2">
              <div className="text-[11px] font-mono uppercase text-neutral-400">
                Learned Barcode SKUs ({catalog.length})
              </div>
              {catalog.length === 0 ? (
                <div className="text-xs text-neutral-500">
                  No barcode SKUs learned yet — scan any barcode and click Receive to auto-save its mapping.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {catalog.map((item) => (
                    <div
                      key={item.barcode}
                      className="bg-[#151515] border border-[#2C2C2C] rounded px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-[#13C2C2] truncate">{item.barcode}</div>
                        <div className="text-neutral-300 truncate">
                          {item.process} • {item.brand} {item.material} ({item.color}) • {item.unit_amount}
                          {item.unit}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteSku(item.barcode)}
                        title="Forget SKU"
                        className="p-1 rounded hover:bg-rose-500/20 text-neutral-500 hover:text-rose-300 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {showQrModal && (
        <PrinterQrModal
          printers={printers}
          onClose={() => setShowQrModal(false)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
