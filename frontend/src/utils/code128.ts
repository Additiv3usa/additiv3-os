/**
 * 100% offline ISO/IEC 15417 Code 128 Subset B SVG encoder & thermal sticker label printer.
 * Encodes exact Additiv3 OS receiving labels (e.g. MAT-2026_12_23-BAMBU_LAB-PLA).
 */

const CODE128_PATTERNS: readonly string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232",
];
const CODE128_STOP = "2331112";
const START_CODE_B = 104;

export function formatMaterialLabel(receivedDate: string, brand: string, material: string): string {
  const m = (receivedDate || "").trim().match(/^(\d{4})[-/_](\d{1,2})[-/_](\d{1,2})/);
  const now = new Date();
  const datePart = m
    ? `${m[1]}_${String(Number(m[2])).padStart(2, "0")}_${String(Number(m[3])).padStart(2, "0")}`
    : `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, "0")}_${String(now.getDate()).padStart(2, "0")}`;

  const cleanToken = (v: string, fallback: string) =>
    v
      .trim()
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toUpperCase() || fallback;

  return `MAT-${datePart}-${cleanToken(brand, "GENERIC")}-${cleanToken(material, "MATERIAL")}`;
}

export function buildCode128Svg(
  text: string,
  opts?: { barHeight?: number; quietModules?: number; fg?: string; bg?: string }
): string {
  const barHeight = opts?.barHeight ?? 48;
  const quiet = opts?.quietModules ?? 10;
  const fg = opts?.fg ?? "#000000";
  const bg = opts?.bg ?? "#ffffff";

  // Keep printable ASCII (32..126) for Code 128 Subset B
  const safe = (text || "MAT").replace(/[^\x20-\x7e]/g, "_");
  const codes: number[] = [START_CODE_B];
  let checksum = START_CODE_B;
  for (let i = 0; i < safe.length; i++) {
    const val = safe.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);

  const patterns = codes.map((c) => CODE128_PATTERNS[c] || CODE128_PATTERNS[0]);
  patterns.push(CODE128_STOP);

  let x = quiet;
  const rects: string[] = [];
  for (const pat of patterns) {
    for (let i = 0; i < pat.length; i++) {
      const w = Number(pat[i]);
      if (i % 2 === 0) {
        rects.push(`<rect x="${x}" y="0" width="${w}" height="${barHeight}" fill="${fg}"/>`);
      }
      x += w;
    }
  }
  const totalWidth = x + quiet;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${barHeight}" preserveAspectRatio="none" style="width:100%;height:${barHeight}px;display:block;background:${bg};"><rect width="${totalWidth}" height="${barHeight}" fill="${bg}"/>${rects.join("")}</svg>`;
}

export interface StickerLabelData {
  material_label: string;
  process: string;
  brand: string;
  material: string;
  color: string;
  amount: number;
  unit: string;
  received_date: string;
  received_time: string;
  shipment_type: string;
  barcode?: string;
}

function escapeHtml(s: string): string {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Opens a clean print-ready thermal sticker window (62mm x 32mm / 2.25" x 1.25")
 * with a scannable Code128-B SVG barcode and Additiv3 OS receiving metadata.
 */
export function openPrintStickerWindow(label: StickerLabelData): boolean {
  const win = window.open("", "_blank", "width=540,height=380");
  if (!win) return false;

  const barcodeSvg = buildCode128Svg(label.material_label, { barHeight: 54, quietModules: 10 });
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(label.material_label)} — Additiv3 OS Sticker</title>
  <style>
    @page { size: 62mm 34mm; margin: 2mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: 'Segoe UI', Arial, sans-serif;
      background: #181818;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
    }
    .sticker {
      width: 320px;
      background: #ffffff;
      color: #000000;
      border: 1.5px solid #000;
      border-radius: 6px;
      padding: 10px 12px;
    }
    .top-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      border-bottom: 1px solid #000;
      padding-bottom: 4px;
      margin-bottom: 6px;
    }
    .label-id {
      font-family: Consolas, 'Courier New', monospace;
      font-size: 13px;
      font-weight: 800;
      text-align: center;
      word-break: break-all;
      margin-bottom: 6px;
    }
    .barcode-box {
      padding: 2px 0 4px;
    }
    .meta {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 2px 8px;
      font-size: 10px;
      margin-top: 4px;
      border-top: 1px dashed #666;
      padding-top: 5px;
    }
    .meta strong { font-weight: 700; }
    .sku {
      grid-column: 1 / -1;
      font-family: Consolas, monospace;
      font-size: 9px;
      color: #333;
      margin-top: 2px;
    }
    .actions {
      display: flex;
      gap: 8px;
    }
    .btn {
      padding: 8px 16px;
      border-radius: 6px;
      border: none;
      cursor: pointer;
      font-size: 12px;
      font-weight: 700;
    }
    .btn-print { background: #1677FF; color: #fff; }
    .btn-close { background: #333; color: #eee; }
    @media print {
      body { background: #fff; padding: 0; }
      .actions { display: none; }
      .sticker { width: 100%; border: none; border-radius: 0; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="sticker">
    <div class="top-row">
      <span>ADDITIV3 OS • ${escapeHtml(label.process)}</span>
      <span>${escapeHtml(label.shipment_type || "STANDARD")}</span>
    </div>
    <div class="label-id">${escapeHtml(label.material_label)}</div>
    <div class="barcode-box">${barcodeSvg}</div>
    <div class="meta">
      <div><strong>Material:</strong> ${escapeHtml(label.material)}</div>
      <div><strong>Color:</strong> ${escapeHtml(label.color)}</div>
      <div><strong>Qty:</strong> ${escapeHtml(String(label.amount))}${escapeHtml(label.unit)}</div>
      <div><strong>Rcvd:</strong> ${escapeHtml(label.received_date)} ${escapeHtml(label.received_time)}</div>
      ${label.barcode ? `<div class="sku">SKU: ${escapeHtml(label.barcode)}</div>` : ""}
    </div>
  </div>
  <div class="actions">
    <button class="btn btn-print" onclick="window.print()">Print Sticker Label</button>
    <button class="btn btn-close" onclick="window.close()">Close</button>
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
