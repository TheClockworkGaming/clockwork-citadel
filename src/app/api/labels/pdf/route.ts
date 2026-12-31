import { requireStaff } from "@/lib/staff-auth";
import { barcodeFor } from "@/lib/catalog-ids";
import { buildDymoPdf, dymoPdfResponse, type DymoLabelInput } from "@/lib/dymo-pdf";
import { backfillScanCodes } from "@/lib/scan-code";
import { getStock, listStockByBuy, listStockByQuote, type StockItem } from "@/lib/stock-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function labelsFromStock(items: StockItem[]): DymoLabelInput[] {
  const labels: DymoLabelInput[] = [];
  for (const item of items) {
    const copies = Math.max(1, Math.floor(item.qty || 1));
    for (let i = 0; i < copies; i += 1) {
      labels.push({
        name: item.name,
        setName: item.setName,
        number: item.number,
        finish: item.finish,
        condition: item.condition,
        barcode: item.barcode || barcodeFor(item.prefix || "UNK", item.variantId || item.id, item.finish || "Normal", item.id),
        scanCode: item.scanCode,
        price: item.currentMarket || item.buyMarket,
      });
    }
  }
  return labels;
}

async function loadItems(url: URL, body?: { ids?: string[]; buyId?: string; quoteId?: string } | null): Promise<StockItem[]> {
  const ids = (body?.ids ?? (url.searchParams.get("ids") ?? "").split(",")).map((id) => id.trim()).filter(Boolean);
  const buyId = body?.buyId ?? url.searchParams.get("buyId") ?? "";
  const quoteId = body?.quoteId ?? url.searchParams.get("quoteId") ?? "";
  if (ids.length) {
    const items: StockItem[] = [];
    for (const id of ids) {
      const item = await getStock(id);
      if (item) items.push(item);
    }
    return items;
  }
  if (buyId) return listStockByBuy(buyId);
  if (quoteId) return listStockByQuote(quoteId);
  return [];
}

async function pdfFor(request: Request, body?: { ids?: string[]; buyId?: string; quoteId?: string } | null) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  await backfillScanCodes();
  const items = await loadItems(new URL(request.url), body);
  if (!items.length) return Response.json({ error: "No stock items found for these labels." }, { status: 404 });
  const labels = labelsFromStock(items);
  if (labels.length > 120) {
    return Response.json({ error: "Print at most 120 labels in one batch." }, { status: 400 });
  }
  return dymoPdfResponse(await buildDymoPdf(labels));
}

export async function GET(request: Request) {
  return pdfFor(request);
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { ids?: string[]; buyId?: string; quoteId?: string } | null;
  return pdfFor(request, body);
}
