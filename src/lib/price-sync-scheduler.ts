import { after } from "next/server";
import { getDryRun } from "./app-settings";
import { sql, withAdvisoryLock } from "./db";
import { justTcgConfigured } from "./justtcg";
import {
  etDateKey,
  etHour,
  listPriceSyncRuns,
  PriceSyncBusyError,
  runPriceSyncChunk,
  savePriceSyncRun,
  trackedSinglesFromStock,
  type PriceSyncRun,
  type TrackedSingle,
} from "./reprice";
import { listStock } from "./stock-store";
import { shopifyMode } from "./shopify";

export const AUTO_SYNC_LABEL = "Auto-Sync: Daily 8:00 AM ET (Built-in)";
const STALE_RUNNING_MS = 45 * 60 * 1000;
const STALE_HEARTBEAT_MS = 2 * 60 * 1000;
const ADVISORY_LOCK_KEY = 8040800;
const CHUNK_SIZE = 4;
const MAX_CHUNK_ATTEMPTS = 8;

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
  if (input.lock?.status === "completed" || (ranToday && input.lock?.status !== "failed" && input.lock?.status !== "running")) return { due: false, reason: "already_ran" };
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
  const open = await sql<{ cursor: number; attempts: number; tracked: unknown[] | string }>(
    "select cursor, attempts, tracked from price_sync_progress where sync_date_et = $1",
    [dateEt],
  ).catch(() => []);
  const trackedCount = open[0]
    ? (typeof open[0].tracked === "string" ? (JSON.parse(open[0].tracked) as unknown[]).length : open[0].tracked.length)
    : 0;
  if (open[0] && open[0].cursor < trackedCount && open[0].attempts < MAX_CHUNK_ATTEMPTS) {
    console.error(`price-sync: leaving ${dateEt} open so the next chunk can resume at ${open[0].cursor}`);
    return;
  }
  const lease = await sql<{ lease_until: string | Date | null }>(
    "select lease_until from price_sync_progress where sync_date_et = $1",
    [dateEt],
  ).catch(() => []);
  if (lease[0]?.lease_until && new Date(lease[0].lease_until).getTime() > Date.now()) return;
  const progress = await sql<{ last_error: string | null; run: { errors?: Array<{ title?: string; message?: string }> } | string }>(
    "select last_error, run from price_sync_progress where sync_date_et = $1",
    [dateEt],
  ).catch(() => []);
  const saved = progress[0]?.run;
  const parsed = typeof saved === "string" ? JSON.parse(saved) as { errors?: Array<{ title?: string; message?: string }> } : saved;
  const last = progress[0]?.last_error || parsed?.errors?.[0]?.message;
  const card = parsed?.errors?.[0]?.title;
  const message = last
    ? `${card && card !== "Price sync" ? `${card}: ` : ""}${last}`
    : heartbeatStale
      ? "Auto-sync stopped before the run finished, and no card error was recorded."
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
  const progress = await sql<{ cursor: number }>("select cursor from price_sync_progress where sync_date_et = $1", [dateEt]).catch(() => []);
  if (existing?.status === "failed" && progress[0]) {
    await sql(
      `update price_sync_daily_locks set status = 'running', reason = null, heartbeat_at = now(), finished_at = null where sync_date_et = $1`,
      [dateEt],
    );
    return true;
  }
  if (existing?.status === "running") {
    const started = new Date(existing.started_at).getTime();
    const beat = existing.heartbeat_at ? new Date(existing.heartbeat_at).getTime() : started;
    if (progress[0]) return true;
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

async function advanceAutoPriceSync(dateEt: string): Promise<{ run: PriceSyncRun; done: boolean }> {
  const existing = await sql<{
    run_id: string;
    cursor: number;
    attempts: number;
    tracked: TrackedSingle[] | string;
    run: PriceSyncRun | string;
  }>("select run_id, cursor, attempts, tracked, run from price_sync_progress where sync_date_et = $1", [dateEt]);
  const started = new Date();
  let tracked = existing[0] ? (typeof existing[0].tracked === "string" ? JSON.parse(existing[0].tracked) as TrackedSingle[] : existing[0].tracked) : [];
  let cursor = Number(existing[0]?.cursor ?? 0);
  const attempts = existing[0]?.attempts ?? 0;
  let run = existing[0] ? (typeof existing[0].run === "string" ? JSON.parse(existing[0].run) as PriceSyncRun : existing[0].run) : null;
  if (run && !run.id) run = null;
  if (!existing[0]) {
    tracked = trackedSinglesFromStock(await listStock());
    run = null;
    cursor = 0;
    await sql(
      `insert into price_sync_progress (sync_date_et, run_id, cursor, attempts, tracked, run, updated_at)
       values ($1, $2, 0, 0, $3::jsonb, '{}'::jsonb, now())
       on conflict (sync_date_et) do nothing`,
      [dateEt, `reprice-${started.getTime().toString(36)}`, JSON.stringify(tracked)],
    );
  } else {
    const known = new Set(tracked.map((item) => item.variantId || item.productId));
    for (const item of trackedSinglesFromStock(await listStock())) {
      const key = item.variantId || item.productId;
      if (!known.has(key)) {
        tracked.push(item);
        known.add(key);
      }
    }
  }
  const owner = `chunk-${started.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const claimed = await sql<{ cursor: number }>(
    `update price_sync_progress
     set lease_until = now() + interval '3 minutes', lease_owner = $2, tracked = $3::jsonb, updated_at = now()
     where sync_date_et = $1
       and (lease_until is null or lease_until < now())
     returning cursor`,
    [dateEt, owner, JSON.stringify(tracked)],
  );
  if (!claimed[0]) {
    const current = run ?? {
      id: existing[0]?.run_id ?? `reprice-${started.getTime().toString(36)}`,
      startedAt: started.toISOString(),
      finishedAt: null,
      trigger: "auto" as const,
      status: "partial" as const,
      checkedCount: cursor,
      updatedCount: 0,
      unchangedCount: 0,
      skippedOutOfStockCount: 0,
      errorCount: 0,
      changes: [],
      errors: [],
    };
    return { run: current, done: false };
  }
  cursor = Number(claimed[0].cursor ?? cursor);
  if (attempts >= MAX_CHUNK_ATTEMPTS) {
    const failed = run ?? {
      id: `reprice-${started.getTime().toString(36)}`,
      startedAt: started.toISOString(),
      finishedAt: started.toISOString(),
      trigger: "auto" as const,
      status: "failed" as const,
      checkedCount: 0,
      updatedCount: 0,
      unchangedCount: 0,
      skippedOutOfStockCount: 0,
      errorCount: 1,
      changes: [],
      errors: [{ title: "Price sync", message: "Daily auto-sync stopped after too many chunk retries." }],
    };
    failed.status = "failed";
    failed.finishedAt = new Date().toISOString();
    await savePriceSyncRun(failed);
    await sql(
      "update price_sync_progress set lease_until = null, lease_owner = null where sync_date_et = $1 and lease_owner = $2",
      [dateEt, owner],
    );
    return { run: failed, done: true };
  }
  console.error(`price-sync: chunk ${cursor} of ${tracked.length} for ${dateEt}`);
  try {
    const next = await runPriceSyncChunk("auto", cursor, CHUNK_SIZE, run, tracked);
    if (!next.done) {
      next.run.status = "partial";
      next.run.finishedAt = null;
      await savePriceSyncRun(next.run);
    }
    const saved = await sql<{ cursor: number }>(
      `update price_sync_progress
       set run_id = $2, cursor = $3, attempts = $4, tracked = $5::jsonb, run = $6::jsonb,
           last_error = null, lease_until = null, lease_owner = null, updated_at = now()
       where sync_date_et = $1 and cursor = $7 and lease_owner = $8
       returning cursor`,
      [dateEt, next.run.id, next.cursor, attempts, JSON.stringify(tracked), JSON.stringify(next.run), cursor, owner],
    );
    if (!saved[0]) {
      console.error(`price-sync: ignored a stale chunk write at cursor ${cursor} for ${dateEt}`);
      return { run: next.run, done: false };
    }
    await sql("update price_sync_daily_locks set heartbeat_at = now() where sync_date_et = $1", [dateEt]);
    if (next.done) {
      next.run.finishedAt = new Date().toISOString();
      await savePriceSyncRun(next.run);
    }
    return next;
  } catch (error) {
    if (error instanceof PriceSyncBusyError) {
      await sql(
        "update price_sync_progress set lease_until = null, lease_owner = null where sync_date_et = $1 and lease_owner = $2",
        [dateEt, owner],
      ).catch(() => undefined);
      const current = run ?? {
        id: `reprice-${started.getTime().toString(36)}`,
        startedAt: started.toISOString(),
        finishedAt: null,
        trigger: "auto" as const,
        status: "partial" as const,
        checkedCount: cursor,
        updatedCount: 0,
        unchangedCount: 0,
        skippedOutOfStockCount: 0,
        errorCount: 0,
        changes: [],
        errors: [],
      };
      return { run: current, done: false };
    }
    const message = error instanceof Error ? error.message : "Price sync chunk failed";
    const card = tracked[cursor]?.title || tracked[cursor]?.name || "Price sync";
    console.error(`price-sync: chunk failed on ${card}: ${message}`);
    await sql(
      "update price_sync_progress set lease_until = null, lease_owner = null where sync_date_et = $1 and lease_owner = $2",
      [dateEt, owner],
    ).catch(() => undefined);
    await sql(
      `insert into price_sync_progress (sync_date_et, run_id, cursor, attempts, tracked, run, last_error, updated_at)
       values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, now())
       on conflict (sync_date_et) do update set attempts = excluded.attempts, last_error = excluded.last_error, updated_at = now()`,
      [dateEt, run?.id ?? `reprice-${started.getTime().toString(36)}`, cursor, attempts + 1, JSON.stringify(tracked), JSON.stringify(run ?? {}), `${card}: ${message}`],
    );
    throw new Error(`${card}: ${message}`);
  }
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
  const openProgress = await sql<{ cursor: number; tracked: unknown[] | string }>(
    "select cursor, tracked from price_sync_progress where sync_date_et = $1",
    [dateEt],
  ).catch(() => []);
  const trackedCount = openProgress[0]
    ? (typeof openProgress[0].tracked === "string" ? (JSON.parse(openProgress[0].tracked) as unknown[]).length : openProgress[0].tracked.length)
    : 0;
  const resume = Boolean(openProgress[0] && openProgress[0].cursor < trackedCount);
  if (!decision.due && !resume) return { ran: false, reason: decision.reason };

  const result = await withPostgresAdvisoryLock(async () => {
    const acquired = await tryAcquireDailyLock(dateEt);
    if (!acquired) return { ran: false, reason: "already_running" };
    try {
      const chunk = await advanceAutoPriceSync(dateEt);
      if (!chunk.done) {
        await sql("update price_sync_daily_locks set status = 'running', heartbeat_at = now() where sync_date_et = $1", [dateEt]);
        return { ran: true, reason: "chunk", run: chunk.run };
      }
      console.error(`price-sync: daily auto-sync for ${dateEt} finished ${chunk.run.status}; checked ${chunk.run.checkedCount}, updated ${chunk.run.updatedCount}, errors ${chunk.run.errorCount}`);
      await finishLock(dateEt, chunk.run.status === "failed" ? "failed" : "completed", chunk.run.status === "ok" ? undefined : chunk.run.errors[0]?.message);
      return { ran: true, reason: "due", run: chunk.run };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Daily auto-sync failed";
      const progress = await sql<{ attempts: number }>(
        "select attempts from price_sync_progress where sync_date_et = $1",
        [dateEt],
      ).catch(() => []);
      if ((progress[0]?.attempts ?? 0) < MAX_CHUNK_ATTEMPTS) {
        await sql(
          "update price_sync_daily_locks set status = 'running', reason = $2, heartbeat_at = now() where sync_date_et = $1",
          [dateEt, message],
        );
        return { ran: false, reason: message };
      }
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
    skipReason:
      laterSuccess || latest?.status === "ok" || (lock?.reason ?? "").includes("already running")
        ? null
        : lock?.reason ?? null,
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
