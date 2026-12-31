import { PDFDocument, PDFName, StandardFonts, rgb } from "pdf-lib";
import { code128CBars, code128CModuleCount } from "./code128";

export const DYMO_PAGE_WIDTH = 144;
export const DYMO_PAGE_HEIGHT = 72;
export const DYMO_MODULE_PT = 0.72;
export const DYMO_QUIET_MODULES = 10;
export const DYMO_EDGE_PT = 4;
export const DYMO_BAR_HEIGHT = 29;

export type DymoLabelInput = {
  name: string;
  setName: string;
  number: string;
  finish: string;
  condition: string;
  barcode: string;
  scanCode: string;
  price: number;
};

function truncate(text: string, max: number): string {
  const value = text.trim();
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

export function dymoBarcodeLayout(scanCode: string): {
  originX: number;
  barY: number;
  bars: Array<{ x: number; width: number; height: number }>;
  quietLeft: number;
  quietRight: number;
} {
  const modules = code128CModuleCount(scanCode);
  const barWidth = modules * DYMO_MODULE_PT;
  const quiet = DYMO_QUIET_MODULES * DYMO_MODULE_PT;
  const block = barWidth + quiet * 2;
  const startModule = Math.round((DYMO_PAGE_WIDTH - block) / 2 / DYMO_MODULE_PT);
  const quietLeft = startModule * DYMO_MODULE_PT;
  const originX = quietLeft + quiet;
  const bars = code128CBars(scanCode).map((bar) => ({
    x: originX + bar.x * DYMO_MODULE_PT,
    width: bar.width * DYMO_MODULE_PT,
    height: DYMO_BAR_HEIGHT,
  }));
  const quietRight = DYMO_PAGE_WIDTH - (originX + barWidth);
  return { originX, barY: 16, bars, quietLeft, quietRight };
}

export async function buildDymoPdf(labels: DymoLabelInput[]): Promise<Uint8Array> {
  if (!labels.length) throw new Error("No labels to print.");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const prefs = pdf.catalog.getOrCreateViewerPreferences();
  prefs.dict.set(PDFName.of("PrintScaling"), PDFName.of("None"));

  for (const label of labels) {
    const scanCode = label.scanCode.trim();
    if (!/^\d{8}$/.test(scanCode)) throw new Error("Label is missing its numeric scan barcode.");
    const page = pdf.addPage([DYMO_PAGE_WIDTH, DYMO_PAGE_HEIGHT]);
    page.drawRectangle({ x: 0, y: 0, width: DYMO_PAGE_WIDTH, height: DYMO_PAGE_HEIGHT, color: rgb(1, 1, 1) });
    page.drawText(truncate(label.name || "Card", 32), {
      x: DYMO_EDGE_PT,
      y: 61,
      size: 8,
      font: bold,
      color: rgb(0, 0, 0),
    });
    page.drawText(truncate(`${label.setName} #${label.number} · ${label.finish} · ${label.condition}`, 42), {
      x: DYMO_EDGE_PT,
      y: 54,
      size: 7,
      font,
      color: rgb(0, 0, 0),
    });
    page.drawText(truncate(label.barcode.trim() || "CW-UNK-SKU-NA", 32), {
      x: DYMO_EDGE_PT,
      y: 47.5,
      size: 5,
      font,
      color: rgb(0, 0, 0),
    });

    const layout = dymoBarcodeLayout(scanCode);
    for (const bar of layout.bars) {
      page.drawRectangle({
        x: bar.x,
        y: layout.barY,
        width: bar.width,
        height: bar.height,
        color: rgb(0, 0, 0),
      });
    }

    page.drawText(scanCode, {
      x: (DYMO_PAGE_WIDTH - bold.widthOfTextAtSize(scanCode, 8)) / 2,
      y: 6,
      size: 8,
      font: bold,
      color: rgb(0, 0, 0),
    });
  }

  return pdf.save();
}

export function dymoPdfResponse(bytes: Uint8Array): Response {
  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": 'inline; filename="citadel-dymo-labels.pdf"',
      "cache-control": "private, no-store",
    },
  });
}
