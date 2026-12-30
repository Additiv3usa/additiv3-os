/**
 * 100% offline ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1–9)
 * + Printer QR payload helpers (ADDITIV3-PRN:<id>[:AMS1..4])
 * + 4×6 thermal shipping label sheet printer (4 QR stickers per 4"×6" label, 2×2 grid).
 */

import type { Printer } from "../types";

export const PRINTER_QR_PREFIX = "ADDITIV3-PRN:";

export interface ParsedPrinterQr {
  printerId: string;
  amsSlot: number | null;
}

export interface PrinterQrLabelItem {
  key: string;
  printerId: string;
  printerName: string;
  brand: string;
  model: string;
  process: "FDM" | "SLA";
  amsSlot: number | null;
  code: string;
}

export function isBambuAmsPrinter(
  p: Pick<Printer, "brand" | "model" | "adapter_type" | "process">
): boolean {
  return (
    p.process === "FDM" &&
    /bambu/i.test(`${p.brand || ""} ${p.model || ""} ${p.adapter_type || ""}`)
  );
}

export function formatPrinterQrCode(printerId: string, amsSlot?: number | null): string {
  const cleanId = printerId.trim();
  if (amsSlot && amsSlot >= 1 && amsSlot <= 4) {
    return `${PRINTER_QR_PREFIX}${cleanId}:AMS${amsSlot}`;
  }
  return `${PRINTER_QR_PREFIX}${cleanId}`;
}

export function parsePrinterQrCode(raw: string): ParsedPrinterQr | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^ADDITIV3-PRN:([^:\s]+)(?::AMS([1-4]))?$/i);
  if (!match) return null;
  return {
    printerId: match[1].trim(),
    amsSlot: match[2] ? Number(match[2]) : null,
  };
}

export function buildPrinterQrItem(
  printer: Pick<Printer, "id" | "name" | "brand" | "model" | "process">,
  amsSlot: number | null = null
): PrinterQrLabelItem {
  const code = formatPrinterQrCode(printer.id, amsSlot);
  return {
    key: `${printer.id}::${amsSlot ?? "main"}`,
    printerId: printer.id,
    printerName: printer.name,
    brand: printer.brand,
    model: printer.model,
    process: printer.process,
    amsSlot,
    code,
  };
}

// ---------------------------------------------------------------------------
// Pure ISO/IEC 18004 QR Code Generator (ECC Level M, Versions 1–9, Byte Mode)
// ---------------------------------------------------------------------------

interface QrVersionSpec {
  version: number;
  totalCodewords: number;
  ecPerBlock: number;
  numBlocks: number;
  align: readonly number[];
}

// Exact ISO/IEC 18004 Table 9 specs for Error Correction Level M (15% recovery)
const QR_SPECS_M: readonly QrVersionSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, numBlocks: 1, align: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, numBlocks: 1, align: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, numBlocks: 1, align: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, numBlocks: 2, align: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, numBlocks: 2, align: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, numBlocks: 4, align: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, numBlocks: 4, align: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 22, numBlocks: 4, align: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 22, numBlocks: 5, align: [6, 26, 46] },
];

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsComputeRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let j = 0; j < divisor.length; j++) {
      result[j] ^= gfMul(divisor[j], factor);
    }
  }
  return result;
}

function appendBits(buf: number[], val: number, len: number): void {
  for (let i = len - 1; i >= 0; i--) {
    buf.push((val >>> i) & 1);
  }
}

function encodeUtf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text);
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    out.push(text.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(out);
}

export function encodeQrMatrix(text: string): boolean[][] {
  const payload = encodeUtf8Bytes(text || "ADDITIV3");

  // Select smallest version (1..9) that fits Byte mode payload at ECC Level M
  let spec: QrVersionSpec | null = null;
  for (const candidate of QR_SPECS_M) {
    const dataCodewords = candidate.totalCodewords - candidate.ecPerBlock * candidate.numBlocks;
    // 4-bit mode + 8-bit length + 8*N data bits <= dataCodewords * 8
    if (12 + payload.length * 8 <= dataCodewords * 8) {
      spec = candidate;
      break;
    }
  }
  if (!spec) {
    throw new Error("QR payload exceeds Version 9 capacity (180 bytes)");
  }

  const dataCodewords = spec.totalCodewords - spec.ecPerBlock * spec.numBlocks;
  const dataCapacityBits = dataCodewords * 8;

  // Build Byte mode bit stream
  const bits: number[] = [];
  appendBits(bits, 0b0100, 4); // Byte mode
  appendBits(bits, payload.length, 8); // Char count (8 bits for V1-V9)
  for (let i = 0; i < payload.length; i++) {
    appendBits(bits, payload[i], 8);
  }
  // Terminator (up to 4 zero bits)
  appendBits(bits, 0, Math.min(4, dataCapacityBits - bits.length));
  // Pad to byte boundary
  appendBits(bits, 0, (8 - (bits.length % 8)) % 8);
  // Alternating pad codewords 0xEC, 0x11
  for (let padByte = 0xec; bits.length < dataCapacityBits; padByte ^= 0xec ^ 0x11) {
    appendBits(bits, padByte, 8);
  }

  const dataBytes = new Uint8Array(dataCodewords);
  for (let i = 0; i < bits.length; i++) {
    dataBytes[i >>> 3] |= bits[i] << (7 - (i & 7));
  }

  // Split into RS blocks and interleave data + EC codewords
  const numShortBlocks = spec.numBlocks - (spec.totalCodewords % spec.numBlocks);
  const shortBlockLen = Math.floor(spec.totalCodewords / spec.numBlocks);
  const rsDiv = rsComputeDivisor(spec.ecPerBlock);

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < spec.numBlocks; b++) {
    const dLen = shortBlockLen - spec.ecPerBlock + (b < numShortBlocks ? 0 : 1);
    const block = dataBytes.subarray(offset, offset + dLen);
    offset += dLen;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, rsDiv));
  }

  const allCodewords: number[] = [];
  const maxDataLen = shortBlockLen - spec.ecPerBlock + (numShortBlocks < spec.numBlocks ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < spec.numBlocks; b++) {
      if (i < dataBlocks[b].length) allCodewords.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.numBlocks; b++) {
      allCodewords.push(ecBlocks[b][i]);
    }
  }

  // Prepare matrix and function-module mask
  const size = spec.version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFunc = (x: number, y: number, dark: boolean) => {
    modules[y][x] = dark;
    isFunc[y][x] = true;
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // 3 Finder patterns + separators
  const drawFinder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const xx = cx + dx;
        const yy = cy + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(xx, yy, dist !== 2 && dist !== 4);
        }
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Alignment patterns
  const alignPos = spec.align;
  for (let i = 0; i < alignPos.length; i++) {
    for (let j = 0; j < alignPos.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === alignPos.length - 1) ||
        (i === alignPos.length - 1 && j === 0)
      ) {
        continue;
      }
      const cx = alignPos[i];
      const cy = alignPos[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve Format Info areas + Dark Module
  const drawFormatBits = (mask: number) => {
    // ECC Level M format indicator bits = 00
    const data = (0b00 << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    const fmt = ((data << 10) | rem) ^ 0x5412;

    for (let i = 0; i <= 5; i++) setFunc(8, i, ((fmt >>> i) & 1) !== 0);
    setFunc(8, 7, ((fmt >>> 6) & 1) !== 0);
    setFunc(8, 8, ((fmt >>> 7) & 1) !== 0);
    setFunc(7, 8, ((fmt >>> 8) & 1) !== 0);
    for (let i = 9; i < 15; i++) setFunc(14 - i, 8, ((fmt >>> i) & 1) !== 0);

    for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, ((fmt >>> i) & 1) !== 0);
    for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, ((fmt >>> i) & 1) !== 0);
    setFunc(8, size - 8, true); // Mandatory dark module
  };
  drawFormatBits(0);

  // Version Info bits for Version >= 7
  if (spec.version >= 7) {
    let rem = spec.version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const verBits = (spec.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((verBits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  // Place data & EC bits in zigzag columns
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunc[y][x] && bitIdx < totalBits) {
          modules[y][x] = ((allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
          bitIdx++;
        }
      }
    }
  }

  // Apply best of the 8 standard QR masks via ISO penalty evaluation
  const applyMask = (mask: number) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (isFunc[y][x]) continue;
        let invert = false;
        switch (mask) {
          case 0: invert = (x + y) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (x + y) % 3 === 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        }
        if (invert) modules[y][x] = !modules[y][x];
      }
    }
  };

  const penaltyScore = (): number => {
    let score = 0;
    // Rule 1: adjacent modules in row/col
    for (let y = 0; y < size; y++) {
      let runColor = modules[y][0];
      let runLen = 1;
      for (let x = 1; x < size; x++) {
        if (modules[y][x] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = modules[y][x];
          runLen = 1;
        }
      }
    }
    for (let x = 0; x < size; x++) {
      let runColor = modules[0][x];
      let runLen = 1;
      for (let y = 1; y < size; y++) {
        if (modules[y][x] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = modules[y][x];
          runLen = 1;
        }
      }
    }
    // Rule 2: 2x2 blocks
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) {
          score += 3;
        }
      }
    }
    // Rule 3: finder-like 1:1:3:1:1 patterns
    const checkFinderLike = (line: boolean[]) => {
      let hits = 0;
      for (let i = 0; i <= line.length - 11; i++) {
        const a =
          line[i] && !line[i + 1] && line[i + 2] && line[i + 3] && line[i + 4] && !line[i + 5] && line[i + 6] &&
          !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10];
        const b =
          !line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3] &&
          line[i + 4] && !line[i + 5] && line[i + 6] && line[i + 7] && line[i + 8] && !line[i + 9] && line[i + 10];
        if (a || b) hits++;
      }
      return hits * 40;
    };
    for (let y = 0; y < size; y++) score += checkFinderLike(modules[y]);
    for (let x = 0; x < size; x++) {
      const col = Array.from({ length: size }, (_, y) => modules[y][x]);
      score += checkFinderLike(col);
    }
    // Rule 4: dark/light balance
    let dark = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) if (modules[y][x]) dark++;
    }
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  };

  let bestMask = 0;
  let minPenalty = Number.POSITIVE_INFINITY;
  for (let m = 0; m < 8; m++) {
    applyMask(m);
    drawFormatBits(m);
    const p = penaltyScore();
    if (p < minPenalty) {
      minPenalty = p;
      bestMask = m;
    }
    applyMask(m); // Un-apply mask
  }
  applyMask(bestMask);
  drawFormatBits(bestMask);

  return modules;
}

export function buildQrSvg(
  text: string,
  opts?: { quietModules?: number; fg?: string; bg?: string; className?: string }
): string {
  const quiet = opts?.quietModules ?? 4;
  const fg = opts?.fg ?? "#000000";
  const bg = opts?.bg ?? "#ffffff";
  const matrix = encodeQrMatrix(text);
  const size = matrix.length;
  const total = size + quiet * 2;

  const paths: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (matrix[y][x]) {
        paths.push(`M${x + quiet},${y + quiet}h1v1h-1z`);
      }
    }
  }
  const cls = opts?.className ? ` class="${opts.className}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"${cls} style="width:100%;height:100%;display:block;background:${bg};"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${paths.join("")}" fill="${fg}"/></svg>`;
}

function escapeHtml(s: string): string {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Opens a print-ready 4" x 6" thermal shipping label window with 4 QR codes per label (2x2 grid).
 * Automatically paginates into multiple 4x6 pages when > 4 stickers are selected,
 * while keeping standard 2"x3" cell size when printing 1, 2, or 3 stickers.
 */
export function openPrintPrinterQrSheet4x6(items: PrinterQrLabelItem[]): boolean {
  if (!items.length) return false;
  const win = window.open("", "_blank", "width=760,height=920");
  if (!win) return false;

  const pages: PrinterQrLabelItem[][] = [];
  for (let i = 0; i < items.length; i += 4) {
    pages.push(items.slice(i, i + 4));
  }

  const pageHtml = pages
    .map((chunk, pageIdx) => {
      const cells = Array.from({ length: 4 }, (_, slotIdx) => {
        const item = chunk[slotIdx];
        if (!item) {
          return `<div class="cell empty"></div>`;
        }
        const qrSvg = buildQrSvg(item.code, { quietModules: 3 });
        const slotBadge = item.amsSlot
          ? `<span class="slot-badge">AMS #${item.amsSlot}</span>`
          : `<span class="proc-badge">${escapeHtml(item.process)}</span>`;
        return `
          <div class="cell">
            <div class="cell-top">
              <span class="brand-tag">ADDITIV3 OS</span>
              ${slotBadge}
            </div>
            <div class="qr-box">${qrSvg}</div>
            <div class="printer-name">${escapeHtml(item.printerName)}</div>
            <div class="printer-sub">${escapeHtml(item.brand)} ${escapeHtml(item.model)}${
              item.amsSlot ? ` • AMS Slot ${item.amsSlot}` : ""
            }</div>
            <div class="code-text">${escapeHtml(item.code)}</div>
          </div>
        `;
      }).join("");

      return `
        <div class="sheet-wrap">
          <div class="sheet-caption no-print">4" × 6" Thermal Label #${pageIdx + 1} of ${pages.length} (${chunk.length}/4 QR stickers)</div>
          <div class="label-4x6">${cells}</div>
        </div>
      `;
    })
    .join("");

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Additiv3 OS — 4x6 Printer QR Labels (${items.length})</title>
  <style>
    @page {
      size: 4in 6in;
      margin: 0;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px;
      background: #141414;
      color: #e5e5e5;
      font-family: 'Segoe UI', Arial, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
    }
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      width: 4in;
      background: #1f1f1f;
      border: 1px solid #333;
      border-radius: 10px;
      padding: 10px 14px;
      font-size: 12px;
    }
    .btn {
      background: #1677ff;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn:hover { background: #4096ff; }
    .sheet-caption {
      font-size: 11px;
      color: #a3a3a3;
      margin-bottom: 6px;
      text-align: center;
      font-family: Consolas, monospace;
    }
    .label-4x6 {
      width: 4in;
      height: 6in;
      background: #ffffff;
      color: #000000;
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
      padding: 0.08in;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
      page-break-after: always;
      break-after: page;
    }
    .sheet-wrap:last-child .label-4x6 {
      page-break-after: auto;
      break-after: auto;
    }
    .cell {
      border: 1px dashed #999999;
      padding: 0.1in 0.08in;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      text-align: center;
      overflow: hidden;
    }
    .cell.empty {
      border: 1px dashed #dddddd;
      background: #fafafa;
    }
    .cell-top {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1.5px solid #000;
      padding-bottom: 3px;
      margin-bottom: 4px;
    }
    .brand-tag {
      font-size: 8.5pt;
      font-weight: 900;
      letter-spacing: 0.05em;
    }
    .proc-badge {
      font-size: 7.5pt;
      font-weight: 800;
      border: 1.5px solid #000;
      padding: 0 4px;
      border-radius: 3px;
    }
    .slot-badge {
      font-size: 8pt;
      font-weight: 900;
      background: #000;
      color: #fff;
      padding: 1px 5px;
      border-radius: 3px;
    }
    .qr-box {
      width: 1.48in;
      height: 1.48in;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 2px 0;
    }
    .printer-name {
      font-size: 11.5pt;
      font-weight: 900;
      line-height: 1.1;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .printer-sub {
      font-size: 7.2pt;
      color: #222;
      line-height: 1.15;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .code-text {
      font-family: Consolas, 'Courier New', monospace;
      font-size: 6.4pt;
      font-weight: 700;
      border-top: 1px solid #ccc;
      width: 100%;
      padding-top: 2px;
      margin-top: 2px;
      word-break: break-all;
      line-height: 1.1;
    }
    @media print {
      body {
        margin: 0;
        padding: 0;
        background: #fff;
        display: block;
      }
      .no-print { display: none !important; }
      .sheet-wrap { margin: 0; padding: 0; }
      .label-4x6 { box-shadow: none; margin: 0; }
      .cell.empty { border-color: transparent; background: #fff; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div>
      <strong>${items.length} QR sticker${items.length === 1 ? "" : "s"}</strong>
      <span style="color:#999;"> • ${pages.length} × 4"×6" thermal sheet${pages.length === 1 ? "" : "s"}</span>
    </div>
    <button class="btn" onclick="window.print()">Print 4×6 Thermal Labels</button>
  </div>
  ${pageHtml}
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

export function downloadQrSvgFile(item: PrinterQrLabelItem): void {
  const svg = buildQrSvg(item.code, { quietModules: 4 });
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safeName = `${item.printerName}${item.amsSlot ? `_AMS${item.amsSlot}` : ""}`
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  a.href = url;
  a.download = `Additiv3_QR_${safeName}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
