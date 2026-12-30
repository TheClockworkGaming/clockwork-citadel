import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { code128Bars, code128ModuleCount } from "./code128";

export const DYMO_PAGE_WIDTH = 144;
export const DYMO_PAGE_HEIGHT = 72;

export type DymoLabelInput = {
  name: string;
  setName: string;
  number: string;
  finish: string;
  condition: string;
  barcode: string;
  price: number;
};

function truncate(text: string, max: number): string {
  const value = text.trim();
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

export async function buildDymoPdf(labels: DymoLabelInput[]): Promise<Uint8Array> {
  if (!labels.length) throw new Error("No labels to print.");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  for (const label of labels) {
    const page = pdf.addPage([DYMO_PAGE_WIDTH, DYMO_PAGE_HEIGHT]);
    page.drawRectangle({ x: 0, y: 0, width: DYMO_PAGE_WIDTH, height: DYMO_PAGE_HEIGHT, color: rgb(1, 1, 1) });
    page.drawText(truncate(label.name || "Card", 32), {
      x: 4,
      y: 61,
      size: 8,
      font: bold,
      color: rgb(0, 0, 0),
    });
    page.drawText(truncate(`${label.setName} #${label.number}`, 38), {
      x: 4,
      y: 52,
      size: 7,
      font,
      color: rgb(0, 0, 0),
    });

    const barcode = label.barcode.trim() || "CW-UNK-SKU-NA";
    const modules = Math.max(1, code128ModuleCount(barcode));
    const barWidth = Math.min(1.15, 136 / modules);
    const bars = code128Bars(barcode);
    const totalWidth = modules * barWidth;
    const originX = Math.max(4, (DYMO_PAGE_WIDTH - totalWidth) / 2);
    for (const bar of bars) {
      page.drawRectangle({
        x: originX + bar.x * barWidth,
        y: 22,
        width: Math.max(0.4, bar.width * barWidth),
        height: 26,
        color: rgb(0, 0, 0),
      });
    }

    page.drawText(truncate(barcode, 28), {
      x: 4,
      y: 12,
      size: 6,
      font,
      color: rgb(0, 0, 0),
    });
    const condition = truncate(`${label.finish} · ${label.condition}`, 16);
    page.drawText(condition, {
      x: DYMO_PAGE_WIDTH - 4 - bold.widthOfTextAtSize(condition, 8),
      y: 11,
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
