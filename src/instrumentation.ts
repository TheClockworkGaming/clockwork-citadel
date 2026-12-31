export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { invalidateShopifyToken } = await import("./lib/shopify");
  invalidateShopifyToken();
  const { startPriceSyncTicker } = await import("./lib/price-sync-ticker");
  startPriceSyncTicker();
  const { maybeRunDailyAutoSync } = await import("./lib/price-sync-scheduler");
  const { syncShopifySales } = await import("./lib/shopify-sales");
  void syncShopifySales()
    .then((report) => {
      console.error(`sales-sync: startup backfill last ${report.lastOrderName ?? "none"}`);
    })
    .catch((error: unknown) => {
      console.error("sales-sync: startup backfill failed", error instanceof Error ? error.message : error);
    });
  void maybeRunDailyAutoSync()
    .then((result) => {
      console.error(`price-sync: startup catch-up ${result.reason}${result.run ? ` ${result.run.status}` : ""}`);
    })
    .catch((error: unknown) => {
      console.error("price-sync: startup catch-up failed", error instanceof Error ? error.message : error);
    });
}
