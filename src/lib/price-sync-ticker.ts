const TICK_MS = 5 * 60 * 1000;
const PRICE_CHUNK_MS = 20 * 1000;
const PUBLISH_TICK_MS = 8 * 1000;

const tickerState = globalThis as unknown as {
  citadelPriceSyncTicker?: ReturnType<typeof setInterval>;
  citadelPublishTicker?: ReturnType<typeof setInterval>;
  citadelPriceChunkTicker?: ReturnType<typeof setInterval>;
  citadelPriceSyncTickRunning?: boolean;
  citadelPriceChunkRunning?: boolean;
  citadelUnlistSweepRunning?: boolean;
  citadelScanSyncRunning?: boolean;
  citadelPublishSweepRunning?: boolean;
  citadelSalesSyncRunning?: boolean;
};

function tick(): void {
  if (!tickerState.citadelPriceSyncTickRunning) {
    tickerState.citadelPriceSyncTickRunning = true;
    void import("./price-sync-scheduler")
      .then(async (mod) => {
        await mod.dailyAutoSyncStatus();
        return mod.maybeRunDailyAutoSync();
      })
      .catch(() => undefined)
      .finally(() => {
        tickerState.citadelPriceSyncTickRunning = false;
      });
  }
  if (!tickerState.citadelUnlistSweepRunning) {
    tickerState.citadelUnlistSweepRunning = true;
    void import("./shopify-unlist")
      .then((mod) => mod.sweepPendingUnlists())
      .then(() => import("./shopify-draft-sweep"))
      .then((mod) => mod.sweepOrphanDraftProducts())
      .catch(() => undefined)
      .finally(() => {
        tickerState.citadelUnlistSweepRunning = false;
      });
  }
}

function scanTick(): void {
  if (tickerState.citadelScanSyncRunning) return;
  tickerState.citadelScanSyncRunning = true;
  void import("./shopify-scan-sync")
    .then((mod) => mod.syncScanBarcodesToShopify())
    .catch((error: unknown) => {
      console.error("Scan barcode sync failed", error instanceof Error ? error.message : error);
    })
    .finally(() => {
      tickerState.citadelScanSyncRunning = false;
    });
}

function salesTick(): void {
  if (tickerState.citadelSalesSyncRunning) return;
  tickerState.citadelSalesSyncRunning = true;
  void import("./shopify-sales")
    .then((mod) => mod.syncShopifySales())
    .catch((error: unknown) => {
      console.error("sales-sync: poll failed", error instanceof Error ? error.message : error);
    })
    .finally(() => {
      tickerState.citadelSalesSyncRunning = false;
    });
}

function publishTick(): void {
  if (tickerState.citadelPublishSweepRunning) return;
  tickerState.citadelPublishSweepRunning = true;
  void import("./shopify-publish-worker")
    .then((mod) => mod.sweepPublishJobs())
    .catch(() => undefined)
    .finally(() => {
      tickerState.citadelPublishSweepRunning = false;
    });
}

export function startPriceSyncTicker(): void {
  if (process.env.VITEST || process.env.NEXT_PHASE === "phase-production-build") return;
  if (tickerState.citadelPriceSyncTicker) return;
  tickerState.citadelPriceSyncTicker = setInterval(() => {
    tick();
    scanTick();
    salesTick();
  }, TICK_MS);
  tickerState.citadelPublishTicker = setInterval(publishTick, PUBLISH_TICK_MS);
  tickerState.citadelPriceChunkTicker = setInterval(() => {
    if (tickerState.citadelPriceChunkRunning) return;
    tickerState.citadelPriceChunkRunning = true;
    void import("./price-sync-scheduler")
      .then((mod) => mod.maybeRunDailyAutoSync())
      .catch((error: unknown) => {
        console.error("price-sync: chunk tick failed", error instanceof Error ? error.message : error);
      })
      .finally(() => {
        tickerState.citadelPriceChunkRunning = false;
      });
  }, PRICE_CHUNK_MS);
  tick();
  scanTick();
  salesTick();
  publishTick();
}
