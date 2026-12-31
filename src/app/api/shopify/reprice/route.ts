import { catchUpDailyPriceSync } from "@/lib/price-sync-scheduler";
import { priceSyncStatus, refreshOpenStockMarkets, runPriceSync } from "@/lib/reprice";
import { readScanSyncReport, syncScanBarcodesToShopify } from "@/lib/shopify-scan-sync";
import { rateLimit, requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  catchUpDailyPriceSync();
  const status = await priceSyncStatus();
  const { syncShopifySales } = await import("@/lib/shopify-sales");
  const salesSync = await Promise.race([
    syncShopifySales(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 12000)),
  ]).catch(() => null);
  const salesReport = salesSync ?? (await import("@/lib/shopify-sales").then((mod) => mod.readSalesSyncReport()).catch(() => null));
  const previous = await readScanSyncReport();
  const { listStock } = await import("@/lib/stock-store");
  const stock = await listStock();
  const stockIds = stock.filter((item) => item.status === "in_stock").map((item) => `${item.id}:${item.scanCode}`).sort().join("|");
  const reportIds = (previous?.items ?? []).map((item) => `${item.id}:${item.scanCode}`).sort().join("|");
  const needsSync = !previous || previous.items.some((item) => !item.shopifyUpdated) || stockIds !== reportIds;
  const scanSync = needsSync ? await syncScanBarcodesToShopify().catch(() => previous) : previous;
  return Response.json({ ...status, scanSync, salesSync: salesReport }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot reprice Shopify products." }, { status: 403 });
  }
  if (!rateLimit(`reprice:${identity.sub}`, 4, 60_000)) {
    return Response.json({ error: "Price sync is rate limited." }, { status: 429 });
  }
  try {
    const run = await runPriceSync("manual");
    await refreshOpenStockMarkets().catch(() => 0);
    const status = await priceSyncStatus();
    return Response.json({ run, ...status }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    await refreshOpenStockMarkets().catch(() => 0);
    const message = error instanceof Error ? error.message : "Price sync failed";
    return Response.json({ error: message }, { status: 409 });
  }
}
