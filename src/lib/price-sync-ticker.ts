const TICK_MS = 5 * 60 * 1000;
const PUBLISH_TICK_MS = 8 * 1000;

const tickerState = globalThis as unknown as {
  citadelPriceSyncTicker?: ReturnType<typeof setInterval>;
  citadelPublishTicker?: ReturnType<typeof setInterval>;
  citadelPriceSyncTickRunning?: boolean;
  citadelUnlistSweepRunning?: boolean;
  citadelPublishSweepRunning?: boolean;
};

function tick(): void {
  if (!tickerState.citadelPriceSyncTickRunning) {
    tickerState.citadelPriceSyncTickRunning = true;
    void import("./price-sync-scheduler")
      .then((mod) => mod.maybeRunDailyAutoSync())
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
      .then(() => import("./shopify-scan-sync"))
      .then((mod) => mod.syncScanBarcodesToShopify())
      .catch(() => undefined)
      .finally(() => {
        tickerState.citadelUnlistSweepRunning = false;
      });
  }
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
  tickerState.citadelPriceSyncTicker = setInterval(tick, TICK_MS);
  tickerState.citadelPublishTicker = setInterval(publishTick, PUBLISH_TICK_MS);
  tick();
  publishTick();
}
