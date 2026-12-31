import { inventoryToCsv, parseInventoryCsv } from "@/lib/inventory-csv";
import { listStock, replaceOrMergeStock, stockToCsvRow, updateStockStatus, type StockStatus } from "@/lib/stock-store";
import { catchUpDailyPriceSync } from "@/lib/price-sync-scheduler";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  catchUpDailyPriceSync();
  const items = await listStock();
  const url = new URL(request.url);
  if (url.searchParams.get("format") === "csv") {
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
    const rows = (ids.length ? items.filter((item) => ids.includes(item.id)) : items).map(stockToCsvRow);
    return new Response(inventoryToCsv(rows), {
      headers: { "content-type": "text/csv", "cache-control": "private, no-store" },
    });
  }
  return Response.json({ items }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot change inventory." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as {
    action?: string;
    id?: string;
    status?: StockStatus;
    soldPrice?: number;
    csv?: string;
    mode?: "merge" | "replace";
    apply?: boolean;
  } | null;
  if (body?.action === "status" && body.id && body.status) {
    await updateStockStatus(body.id, body.status, body.soldPrice);
    return Response.json({ items: await listStock() });
  }
  if (body?.action === "import" && body.csv) {
    const parsed = parseInventoryCsv(body.csv);
    if (body.apply && parsed.errors.length === 0) {
      await replaceOrMergeStock(parsed.rows, body.mode === "replace" ? "replace" : "merge");
    }
    return Response.json({ preview: parsed.rows, errors: parsed.errors, applied: Boolean(body.apply && parsed.errors.length === 0), items: await listStock() });
  }
  return Response.json({ error: "Unknown inventory action." }, { status: 400 });
}
