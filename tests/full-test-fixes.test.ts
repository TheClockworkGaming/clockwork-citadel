import { describe, expect, it, vi } from "vitest";
import { writeAudit, listAudit } from "../src/lib/audit";
import { commitBuy } from "../src/lib/buy-commit";
import { rangeBounds } from "../src/lib/dashboard";
import { sql } from "../src/lib/db";
import { etDayEnd, etDayStart } from "../src/lib/et-range";
import { agingLabel, formatAgeDays } from "../src/lib/inventory-aging";
import { sumMoneyCents } from "../src/lib/money-cents";
import { quoteCountLabel } from "../src/lib/quote-counts";
import { backfillEmptyTerminalQuotes, deleteQuote, getQuote, saveQuote } from "../src/lib/quotes-store";
import { withTimeoutRetry } from "../src/lib/reprice";
import { latestPublishSummary } from "../src/lib/shopify-publish-queue";
import { getBuy } from "../src/lib/store";
import { formatSyncBadge } from "../src/lib/sync-badge";
import type { QuoteLine } from "../src/lib/types";

function line(overrides: Partial<QuoteLine> = {}): QuoteLine {
  return {
    id: "line-1",
    kind: "single",
    variantId: "PKMN-PIKA-NORMAL",
    title: "Pikachu",
    prefix: "PKMN",
    finish: "Normal",
    condition: "NM",
    qty: 2,
    market: 10,
    hotlist: false,
    newSet: false,
    cashEach: 4,
    creditEach: 5,
    bulk: false,
    paused: false,
    ownerApproval: false,
    cap: 8,
    capUsed: 2,
    name: "Pikachu",
    setName: "Base",
    number: "58",
    sku: "PKMN-PIKA-NORMAL-NM",
    ...overrides,
  };
}

describe("v1.5 full-test fixes", () => {
  it("keeps quote lines when a quote is accepted or declined", async () => {
    const saved = await saveQuote({
      customerName: "Gery D",
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "credit",
      lines: [line(), line({ id: "line-2", name: "Sol Ring", title: "Sol Ring", qty: 1, prefix: "MTG" })],
    });
    const accepted = await saveQuote({
      id: saved.id,
      status: "Accepted",
      customerName: saved.customerName,
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "credit",
      lines: [],
    });
    expect(accepted.lines).toHaveLength(2);
    expect(accepted.lines.reduce((sum, item) => sum + item.qty, 0)).toBe(3);

    const declined = await saveQuote({
      id: saved.id,
      status: "Declined",
      customerName: saved.customerName,
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "credit",
      lines: accepted.lines,
    });
    expect(declined.status).toBe("Declined");
    expect(declined.lines).toHaveLength(2);
  });

  it("backfills Q-2026-0003 from the Gery D buy without changing the buy", async () => {
    const buyId = "CWBUY-MY7UT0IB-PHVQ";
    const lines = Array.from({ length: 9 }, (_, index) =>
      line({ id: `gery-${index}`, name: `Gery Card ${index + 1}`, title: `Gery Card ${index + 1}`, qty: 1, cashEach: 10, creditEach: 23.78 }),
    );
    await commitBuy({
      id: buyId,
      payoutMode: "credit",
      payoutTotal: 214,
      cashTotal: 90,
      creditTotal: 214,
      customer: { name: "Gery D", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines,
      quoteNumber: "Q-2026-0003",
      sourceType: "quote",
      enqueueShopify: false,
    });
    await sql(
      `insert into quotes (id, seq, status, customer_name, customer_email, customer_phone, staff_notes, payout_mode, payload)
       values ('Q-2026-0003', 3, 'Accepted', 'Gery D', '', '', '', 'credit', '{"lines":[]}'::jsonb)
       on conflict (id) do update set status = 'Accepted', payload = '{"lines":[]}'::jsonb`,
    );
    const before = await getBuy(buyId);
    expect(await backfillEmptyTerminalQuotes()).toBeGreaterThan(0);
    const quote = await getQuote("Q-2026-0003");
    expect(quote?.lines).toHaveLength(9);
    expect(quote?.customerName).toBe("Gery D");
    const after = await getBuy(buyId);
    expect(after?.lines).toHaveLength(before?.lines.length ?? 0);
    expect(after?.payoutTotal).toBe(before?.payoutTotal);
  });

  it("deletes declined quotes and keeps accepted quotes", async () => {
    const draft = await saveQuote({
      customerName: "Delete Me",
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "cash",
      lines: [line()],
    });
    await saveQuote({
      id: draft.id,
      status: "Declined",
      customerName: draft.customerName,
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "cash",
      lines: draft.lines,
    });
    expect(await deleteQuote(draft.id)).toBe(true);
    expect(await getQuote(draft.id)).toBeNull();

    const kept = await saveQuote({
      customerName: "Keep Me",
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "cash",
      lines: [line()],
    });
    await saveQuote({
      id: kept.id,
      status: "Accepted",
      customerName: kept.customerName,
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "cash",
      lines: kept.lines,
    });
    await expect(deleteQuote(kept.id)).rejects.toThrow(/draft or declined/);
  });

  it("ignores failed publish jobs from voided buys and names a real failure", async () => {
    const live = await commitBuy({
      id: `CWBUY-LIVE-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 4,
      cashTotal: 4,
      creditTotal: 5,
      customer: { name: "Live", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "live-line", qty: 1 })],
      enqueueShopify: false,
    });
    const voided = await commitBuy({
      id: `CWBUY-VOID-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 4,
      cashTotal: 4,
      creditTotal: 5,
      customer: { name: "Void", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "void-line", qty: 1, name: "Old Failure" })],
      enqueueShopify: false,
    });
    await sql("update buys set voided_at = now() where id = $1", [voided.buy.id]);
    await sql(
      `insert into shopify_publish_jobs (id, buy_id, line_id, sku, status, stage, attempts, last_error)
       values ($1, $2, 'void-line', 'VOID-SKU', 'failed', 'failed', 8, 'stale void failure')`,
      [`PUB-${voided.buy.id}`, voided.buy.id],
    );
    await sql(
      `insert into shopify_publish_jobs (id, buy_id, line_id, sku, status, stage, attempts, last_error)
       values ($1, $2, 'live-line', 'PKMN-PIKA-NORMAL-NM', 'done', 'done', 1, null)`,
      [`PUB-${live.buy.id}`, live.buy.id],
    );
    const summary = await latestPublishSummary();
    expect(summary.failed).toBe(0);
    expect(summary.failures).toEqual([]);

    await sql(
      `insert into shopify_publish_jobs (id, buy_id, line_id, sku, status, stage, attempts, last_error)
       values ($1, $2, 'live-line-fail', 'PKMN-PIKA-NORMAL-NM', 'failed', 'failed', 8, 'Shopify POS publish failed')`,
      [`PUB-FAIL-${live.buy.id}`, live.buy.id],
    );
    const failed = await latestPublishSummary();
    expect(failed.failed).toBe(1);
    expect(failed.failures[0]?.error).toContain("Shopify POS publish failed");
    const badge = formatSyncBadge({ status: "ok", finishedAt: "2026-12-29T15:00:00.000Z" }, new Date(), failed);
    expect(badge.label).toContain("Publish failed");
    expect(badge.detail).toContain("Shopify POS publish failed");
  });

  it("includes the custom end date in America/New_York", () => {
    const bounds = rangeBounds("custom", "2026-12-29", "2026-12-29", new Date("2026-12-29T18:00:00.000Z"));
    const afternoon = new Date("2026-12-29T20:00:00.000Z").getTime();
    expect(afternoon).toBeGreaterThanOrEqual(bounds.start.getTime());
    expect(afternoon).toBeLessThanOrEqual(bounds.end.getTime());
    expect(etDayStart("2026-12-29").toISOString()).toBe("2026-12-29T05:00:00.000Z");
    expect(etDayEnd("2026-12-29").toISOString()).toBe("2026-12-30T04:59:59.999Z");
  });

  it("sums money in cents and labels quote copies", () => {
    expect(sumMoneyCents([68.71, 68.72, 68.71])).toBe(206.14);
    expect(sumMoneyCents([206.145])).toBe(206.15);
    expect(quoteCountLabel([line({ qty: 2 }), line({ id: "b", qty: 1 })])).toBe("3 cards · 2 lines");
    expect(agingLabel(0)).toBe("<1 day");
    expect(formatAgeDays(0)).toBe("<1 day");
  });

  it("finds audit rows by card name, customer, quote id, and sku", async () => {
    const buy = await commitBuy({
      id: `CWBUY-AUDIT-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 4,
      cashTotal: 4,
      creditTotal: 5,
      customer: { name: "TAXXIS", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ qty: 1 })],
      enqueueShopify: false,
    });
    await writeAudit("noah", "quick_buy", buy.buy.id);
    expect((await listAudit("Pikachu")).some((row) => row.detail === buy.buy.id)).toBe(true);
    expect((await listAudit("TAXXIS")).some((row) => row.detail === buy.buy.id)).toBe(true);
    expect((await listAudit("PKMN-PIKA-NORMAL-NM")).some((row) => row.detail === buy.buy.id)).toBe(true);
  });

  it("retries a Shopify timeout and then succeeds", async () => {
    const work = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))
      .mockResolvedValueOnce("ok");
    await expect(withTimeoutRetry(work, 3)).resolves.toBe("ok");
    expect(work).toHaveBeenCalledTimes(2);
  });
});
