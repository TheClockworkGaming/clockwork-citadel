import { after } from "next/server";
import { getDryRun } from "./app-settings";
import { sql, withAdvisoryLock } from "./db";
import { justTcgConfigured } from "./justtcg";
import {
  etDateKey,
  etHour,
  listPriceSyncRuns,
  runPriceSync,
  savePriceSyncRun,
  type PriceSyncRun,
} from "./reprice";
import { shopifyMode } from "./shopify";

export const AUTO_SYNC_LABEL = "Auto-Sync: Daily 8:00 AM ET (Built-in)";
const STALE_RUNNING_MS = 45 * 60 * 1000;
const STALE_HEARTBEAT_MS = 2 * 60 * 1000;
const ADVISORY_LOCK_KEY = 8040800;

export type AutoSyncDecision = {
  due: boolean;
  reason: "before_window" | "already_ran" | "already_running" | "dry_run" | "waiting_for_credentials" | "due";
};

type LockRow = {
  sync_date_et: string;
  status: string;
  trigger: string;
  reason: string | null;
  started_at: string | Date;
  finished_at: string | Date | null;
  heartbeat_at: string | Date | null;
};

export function etMinute(date: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      minute: "2-digit",
    }).format(date),
  );
}

export function isAutoSyncWindow(now: Date): boolean {
  return etHour(now) > 8 || (etHour(now) === 8 && etMinute(now) >= 0);
}

export function autoSyncDecision(input: {
  now: Date;
  lock?: { status: string; startedAt?: string | Date | null; heartbeatAt?: string | Date | null } | null;
  runs?: PriceSyncRun[];
  dryRun?: boolean;
  credentialsReady?: boolean;
}): AutoSyncDecision {
  if (!isAutoSyncWindow(input.now)) return { due: false, reason: "before_window" };
  const today = etDateKey(input.now);
  const ranToday = (input.runs ?? []).some((run) => {
    const stamp = run.finishedAt ?? run.startedAt;
    return (run.trigger === "auto" || run.trigger === "scheduled") && stamp && etDateKey(new Date(stamp)) === today && Boolean(run.finishedAt);
  });
  if (input.lock?.status === "completed" || ranToday) return { due: false, reason: "already_ran" };
  if (input.lock?.status === "running") {
    const started = input.lock.startedAt ? new Date(input.lock.startedAt).getTime() : Date.now();
    const beat = input.lock.heartbeatAt ? new Date(input.lock.heartbeatAt).getTime() : started;
    if (Date.now() - started < STALE_RUNNING_MS && Date.now() - beat < STALE_HEARTBEAT_MS) {
      return { due: false, reason: "already_running" };
    }
  }
  if (input.dryRun) return { due: false, reason: "dry_run" };
  if (input.credentialsReady === false) return { due: false, reason: "waiting_for_credentials" };
  return { due: true, reason: "due" };
}

async function expireStaleLock(dateEt: string): Promise<void> {
  const lock = await readLock(dateEt);
  if (!lock || lock.status !== "running") return;
  const started = new Date(lock.started_at).getTime();
  const beat = lock.heartbeat_at ? new Date(lock.heartbeat_at).getTime() : started;
  const heartbeatStale = Date.now() - beat >= STALE_HEARTBEAT_MS;
  const runStale = Date.now() - started >= STALE_RUNNING_MS;
  if (!heartbeatStale && !runStale) return;
  const message = heartbeatStale
    ? "Auto-sync stopped updating its heartbeat before the run finished."
    : "Auto-sync lock expired before the run finished.";
  console.error(`price-sync: finalizing stale lock for ${dateEt}: ${message}`);
  await finishLock(dateEt, "failed", message);
  await savePriceSyncRun({
    id: `reprice-stale-${Date.now().toString(36)}`,
    startedAt: new Date(lock.started_at).toISOString(),
    finishedAt: new Date().toISOString(),
    trigger: "auto",
    status: "failed",
    checkedCount: 0,
    updatedCount: 0,
    unchangedCount: 0,
    skippedOutOfStockCount: 0,
    errorCount: 1,
    changes: [],
    errors: [{ title: "Price sync", message }],
  }).catch(() => undefined);
}

async function readLock(dateEt: string): Promise<LockRow | null> {
  const rows = await sql<LockRow>("select * from price_sync_daily_locks where sync_date_et = $1", [dateEt]);
  return rows[0] ?? null;
}

async function tryAcquireDailyLock(dateEt: string): Promise<boolean> {
  const existing = await readLock(dateEt);
  if (existing?.status === "completed") return false;
  if (existing?.status === "running") {
    const started = new Date(existing.started_at).getTime();
    const beat = existing.heartbeat_at ? new Date(existing.heartbeat_at).getTime() : started;
    if (Date.now() - started < STALE_RUNNING_MS && Date.now() - beat < STALE_HEARTBEAT_MS) return false;
    const taken = await sql<{ sync_date_et: string }>(
      `update price_sync_daily_locks
       set status = 'running', trigger = 'auto', reason = null, started_at = now(), finished_at = null
       where sync_date_et = $1 and status = 'running'
         and (started_at < now() - interval '45 minutes' or coalesce(heartbeat_at, started_at) < now() - interval '2 minutes')
       returning sync_date_et`,
      [dateEt],
    );
    return Boolean(taken[0]);
  }
  const inserted = await sql<{ sync_date_et: string }>(
    `insert into price_sync_daily_locks (sync_date_et, status, trigger, started_at)
     values ($1, 'running', 'auto', now())
     on conflict (sync_date_et) do update set
       status = 'running',
       trigger = 'auto',
       reason = null,
       started_at = now(),
       finished_at = null
     where price_sync_daily_locks.status in ('failed', 'skipped')
     returning sync_date_et`,
    [dateEt],
  );
  return Boolean(inserted[0]);
}

async function finishLock(dateEt: string, status: "completed" | "failed" | "skipped", reason?: string): Promise<void> {
  await sql(
    `update price_sync_daily_locks
     set status = $2, reason = $3, finished_at = now()
     where sync_date_et = $1`,
    [dateEt, status, reason ?? null],
  );
}

async function withPostgresAdvisoryLock<T>(fn: () => Promise<T>): Promise<T | null> {
  return withAdvisoryLock(ADVISORY_LOCK_KEY, fn);
}

export async function maybeRunDailyAutoSync(now = new Date()): Promise<{ ran: boolean; reason: string; run?: PriceSyncRun }> {
  const dateEt = etDateKey(now);
  await expireStaleLock(dateEt);
  const [lock, runs, dryRun] = await Promise.all([readLock(dateEt), listPriceSyncRuns(20), getDryRun()]);
  const credentialsReady = justTcgConfigured() && shopifyMode() === "live";
  const decision = autoSyncDecision({
    now,
    lock: lock ? { status: lock.status, startedAt: lock.started_at, heartbeatAt: lock.heartbeat_at } : null,
    runs,
    dryRun,
    credentialsReady,
  });

  if (decision.reason === "dry_run") {
    if (lock?.status !== "skipped") {
      await sql(
        `insert into price_sync_daily_locks (sync_date_et, status, trigger, reason, started_at, finished_at)
         values ($1, 'skipped', 'auto', $2, now(), now())
         on conflict (sync_date_et) do update set status = 'skipped', reason = excluded.reason, finished_at = now()`,
        [dateEt, "Dry Run Mode skipped the daily auto-sync."],
      );
    }
    return { ran: false, reason: decision.reason };
  }
  if (!decision.due) return { ran: false, reason: decision.reason };

  const result = await withPostgresAdvisoryLock(async () => {
    const acquired = await tryAcquireDailyLock(dateEt);
    if (!acquired) return { ran: false, reason: "already_running" };
    try {
      console.error(`price-sync: starting daily auto-sync for ${dateEt}`);
      const heartbeat = setInterval(() => {
        void sql("update price_sync_daily_locks set heartbeat_at = now() where sync_date_et = $1 and status = 'running'", [dateEt]).catch(() => undefined);
      }, 15000);
      await sql("update price_sync_daily_locks set heartbeat_at = now() where sync_date_et = $1", [dateEt]).catch(() => undefined);
      let run: PriceSyncRun;
      try {
        run = await runPriceSync("auto");
      } finally {
        clearInterval(heartbeat);
      }
      console.error(`price-sync: daily auto-sync for ${dateEt} finished ${run.status}; checked ${run.checkedCount}, updated ${run.updatedCount}, errors ${run.errorCount}`);
      await finishLock(dateEt, run.status === "failed" ? "failed" : "completed", run.status === "ok" ? undefined : run.errors[0]?.message);
      return { ran: true, reason: "due", run };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Daily auto-sync failed";
      await savePriceSyncRun({
        id: `reprice-auto-${Date.now().toString(36)}`,
        startedAt: now.toISOString(),
        finishedAt: new Date().toISOString(),
        trigger: "auto",
        status: "failed",
        checkedCount: 0,
        updatedCount: 0,
        unchangedCount: 0,
        skippedOutOfStockCount: 0,
        errorCount: 1,
        changes: [],
        errors: [{ title: "Price sync", message }],
      }).catch(() => undefined);
      await finishLock(dateEt, "failed", message);
      return { ran: false, reason: message };
    }
  });

  return result ?? { ran: false, reason: "already_running" };
}

export async function dailyAutoSyncStatus(now = new Date()): Promise<{
  label: string;
  todayEt: string;
  ranToday: boolean;
  running: boolean;
  skipReason: string | null;
}> {
  const todayEt = etDateKey(now);
  await expireStaleLock(todayEt).catch(() => undefined);
  const lock = await readLock(todayEt).catch(() => null);
  const latest = (await listPriceSyncRuns(1).catch(() => []))[0];
  const laterSuccess = Boolean(
    latest?.status === "ok" &&
      latest.finishedAt &&
      lock?.finished_at &&
      new Date(latest.finishedAt).getTime() >= new Date(lock.finished_at).getTime(),
  );
  return {
    label: AUTO_SYNC_LABEL,
    todayEt,
    ranToday: lock?.status === "completed" || lock?.status === "skipped" || laterSuccess,
    running:
      lock?.status === "running" &&
      Date.now() - new Date(lock.started_at).getTime() < STALE_RUNNING_MS &&
      Date.now() - new Date(lock.heartbeat_at ?? lock.started_at).getTime() < STALE_HEARTBEAT_MS,
    skipReason: laterSuccess || latest?.status === "ok" ? null : lock?.reason ?? null,
  };
}


export function catchUpDailyPriceSync(): void {
  void import("./price-sync-ticker")
    .then((mod) => mod.startPriceSyncTicker())
    .catch(() => undefined);
  try {
    after(() => {
      void maybeRunDailyAutoSync().catch(() => undefined);
    });
  } catch {
    void maybeRunDailyAutoSync().catch(() => undefined);
  }
}
