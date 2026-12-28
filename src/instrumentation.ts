export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startPriceSyncTicker } = await import("./lib/price-sync-ticker");
  startPriceSyncTicker();
}
