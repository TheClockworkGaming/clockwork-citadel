import { describe, expect, it } from "vitest";
import { autoSyncDecision, maybeRunDailyAutoSync } from "../src/lib/price-sync-scheduler";
import { sql } from "../src/lib/db";

describe("daily auto price sync", () => {
  it("does not fire before 8:00 AM America/New_York and fires once at or after 8:00 AM", () => {
    const before = new Date("2026-12-28T12:30:00.000Z"); // 7:30 AM ET
    const atEight = new Date("2026-12-28T13:00:00.000Z"); // 8:00 AM ET
    const after = new Date("2026-12-28T13:30:00.000Z"); // 8:30 AM ET
    expect(autoSyncDecision({ now: before, credentialsReady: true }).reason).toBe("before_window");
    expect(autoSyncDecision({ now: atEight, credentialsReady: true })).toEqual({ due: true, reason: "due" });
    expect(autoSyncDecision({ now: after, credentialsReady: true }).due).toBe(true);
    expect(
      autoSyncDecision({
        now: after,
        credentialsReady: true,
        lock: { status: "completed" },
      }).reason,
    ).toBe("already_ran");
    expect(
      autoSyncDecision({
        now: after,
        credentialsReady: true,
        lock: { status: "running", startedAt: new Date(after.getTime() - 46 * 60 * 1000).toISOString(), heartbeatAt: new Date(after.getTime() - 46 * 60 * 1000).toISOString() },
      }).reason,
    ).toBe("due");
    expect(
      autoSyncDecision({
        now: after,
        credentialsReady: true,
        runs: [
          {
            id: "reprice-1",
            startedAt: after.toISOString(),
            finishedAt: after.toISOString(),
            trigger: "auto",
            status: "ok",
            checkedCount: 1,
            updatedCount: 0,
            unchangedCount: 1,
            skippedOutOfStockCount: 0,
            errorCount: 0,
            changes: [],
            errors: [],
          },
        ],
      }).reason,
    ).toBe("already_ran");
  });

  it("lets only one concurrent daily trigger acquire the lock", async () => {
    const dateEt = "2099-01-02";
    await sql("delete from price_sync_daily_locks where sync_date_et = $1", [dateEt]);
    const insert = () =>
      sql<{ sync_date_et: string }>(
        `insert into price_sync_daily_locks (sync_date_et, status, trigger, started_at)
         values ($1, 'running', 'auto', now())
         on conflict (sync_date_et) do nothing
         returning sync_date_et`,
        [dateEt],
      );
    const [first, second] = await Promise.all([insert(), insert()]);
    const winners = [first, second].filter((rows) => rows[0]);
    expect(winners).toHaveLength(1);

    const now = new Date("2026-12-28T13:30:00.000Z");
    const [a, b] = await Promise.all([maybeRunDailyAutoSync(now), maybeRunDailyAutoSync(now)]);
    const ran = [a, b].filter((result) => result.ran);
    expect(ran.length).toBeLessThanOrEqual(1);
  });
});
