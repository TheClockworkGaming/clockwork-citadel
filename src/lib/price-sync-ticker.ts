const TICK_MS = 5 * 60 * 1000;

const tickerState = globalThis as unknown as {
  citadelPriceSyncTicker?: ReturnType<typeof setInterval>;
  citadelPriceSyncTickRunning?: boolean;
  citadelUnlistSweepRunning?: boolean;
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
      .catch(() => undefined)
      .finally(() => {
        tickerState.citadelUnlistSweepRunning = false;
      });
  }
}

export function startPriceSyncTicker(): void {
  if (process.env.VITEST || process.env.NEXT_PHASE === "phase-production-build") return;
  if (tickerState.citadelPriceSyncTicker) return;
  tickerState.citadelPriceSyncTicker = setInterval(tick, TICK_MS);
  tick();
}
