export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startPriceSyncTicker } = await import("./lib/price-sync-ticker");
  startPriceSyncTicker();
  const { maybeRunDailyAutoSync } = await import("./lib/price-sync-scheduler");
  void maybeRunDailyAutoSync()
    .then((result) => {
      console.error(`price-sync: startup catch-up ${result.reason}${result.run ? ` ${result.run.status}` : ""}`);
    })
    .catch((error: unknown) => {
      console.error("price-sync: startup catch-up failed", error instanceof Error ? error.message : error);
    });
}
