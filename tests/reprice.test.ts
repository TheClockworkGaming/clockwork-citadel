import { describe, expect, it } from "vitest";
import {
  pricesDiffer,
  runPriceSync,
  scheduledRepriceDue,
  trackedSinglesFromBuys,
  dedupePriceSyncRuns,
  normalizeRunCounts,
  runPriceSyncChunk,
  trackedSinglesFromStock,
  usableMarketPrice,
  type LiveVariantState,
  type PriceSyncRun,
  type RepriceDeps,
  type TrackedSingle,
} from "../src/lib/reprice";
import type { BuyRecord } from "../src/lib/types";

function tracked(overrides: Partial<TrackedSingle> = {}): TrackedSingle {
  return {
    title: "Sheoldred, the Apocalypse",
    productId: "gid://shopify/Product/1",
    variantId: "gid://shopify/ProductVariant/1",
    finish: "Foil",
    condition: "NM",
    tcgplayerId: "123",
    name: "Sheoldred, the Apocalypse",
    ...overrides,
  };
}

function live(overrides: Partial<LiveVariantState> = {}): LiveVariantState {
  return {
    variantId: "gid://shopify/ProductVariant/1",
    productId: "gid://shopify/Product/1",
    title: "Sheoldred, the Apocalypse",
    status: "ACTIVE",
    price: 40,
    inventoryQuantity: 2,
    ...overrides,
  };
}

function deps(input: {
  tracked?: TrackedSingle[];
  live?: Array<LiveVariantState | null>;
  prices?: Map<string, number | null>;
  updates?: Array<{ variantId: string; price: number }>;
  runs?: PriceSyncRun[];
}): RepriceDeps {
  const updates = input.updates ?? [];
  const runs = input.runs ?? [];
  return {
    listTracked: async () => input.tracked ?? [tracked()],
    readVariants: async () => input.live ?? [live()],
    fetchPrices: async () => input.prices ?? new Map([["gid://shopify/ProductVariant/1", 44.5]]),
    updatePrice: async (_productId, variantId, price) => {
      updates.push({ variantId, price });
    },
    saveRun: async (run) => {
      runs.push(run);
    },
    now: () => new Date("2026-12-27T15:00:00.000Z"),
  };
}

describe("Shopify price sync", () => {
  it("skips sold-out variants without fetching a new price", async () => {
    const updates: Array<{ variantId: string; price: number }> = [];
    let fetched = 0;
    const runs: PriceSyncRun[] = [];
    const run = await runPriceSync("manual", {
      ...deps({ live: [live({ inventoryQuantity: 0 })], updates, runs }),
      fetchPrices: async () => {
        fetched += 1;
        return new Map();
      },
    });
    expect(fetched).toBe(0);
    expect(updates).toEqual([]);
    expect(run.skippedOutOfStockCount).toBe(1);
    expect(run.errors[0]?.title).toBe("Sheoldred, the Apocalypse");
    expect(run.errors[0]?.message).toContain("Skipped:");
    expect(run.errorCount).toBe(0);
    expect(run.updatedCount).toBe(0);
    expect(runs).toHaveLength(1);
  });

  it("leaves unchanged prices alone", async () => {
    const updates: Array<{ variantId: string; price: number }> = [];
    const run = await runPriceSync(
      "manual",
      deps({
        live: [live({ price: 44.5 })],
        prices: new Map([["gid://shopify/ProductVariant/1", 44.5]]),
        updates,
      }),
    );
    expect(updates).toEqual([]);
    expect(run.unchangedCount).toBe(1);
    expect(pricesDiffer(44.5, 44.5)).toBe(false);
  });

  it("does not overwrite Shopify when JustTCG price is missing or zero", async () => {
    expect(usableMarketPrice(0)).toBeNull();
    expect(usableMarketPrice(Number.NaN)).toBeNull();
    expect(usableMarketPrice(null)).toBeNull();
    const updates: Array<{ variantId: string; price: number }> = [];
    const run = await runPriceSync(
      "manual",
      deps({
        prices: new Map([["gid://shopify/ProductVariant/1", 0]]),
        updates,
      }),
    );
    expect(updates).toEqual([]);
    expect(run.errorCount).toBe(1);
    expect(run.errors[0]?.message).toMatch(/left unchanged/);
    expect(run.status).toBe("failed");
  });

  it("updates a changed in-stock price and records the run", async () => {
    const updates: Array<{ variantId: string; price: number }> = [];
    const runs: PriceSyncRun[] = [];
    const run = await runPriceSync("scheduled", deps({ updates, runs }));
    expect(updates).toEqual([{ variantId: "gid://shopify/ProductVariant/1", price: 44.5 }]);
    expect(run.updatedCount).toBe(1);
    expect(run.changes[0]).toMatchObject({ oldPrice: 40, newPrice: 44.5 });
    expect(run.trigger).toBe("scheduled");
    expect(runs[0]?.status).toBe("ok");
  });

  it("deduplicates synced variants and treats 8 AM ET as the daily window", () => {
    const buy = {
      id: "CWBUY-1",
      lines: [{ id: "line-1", kind: "single", variantId: "MTG-123-FOIL", finish: "Foil", condition: "NM" }],
      shopify: {
        status: "synced",
        products: [
          { lineId: "line-1", title: "Sheoldred", productId: "gid://shopify/Product/1", variantId: "gid://shopify/ProductVariant/1" },
          { lineId: "line-1", title: "Sheoldred", productId: "gid://shopify/Product/1", variantId: "gid://shopify/ProductVariant/1" },
        ],
      },
    } as unknown as BuyRecord;
    expect(trackedSinglesFromBuys([buy, buy])).toHaveLength(1);

    const before = new Date("2026-12-27T12:30:00.000Z"); // 7:30 AM ET
    const after = new Date("2026-12-27T13:30:00.000Z"); // 8:30 AM ET
    expect(scheduledRepriceDue(before, [])).toBe(false);
    expect(scheduledRepriceDue(after, [])).toBe(true);
    expect(
      scheduledRepriceDue(after, [
        {
          id: "reprice-1",
          startedAt: after.toISOString(),
          finishedAt: after.toISOString(),
          trigger: "scheduled",
          status: "ok",
          checkedCount: 1,
          updatedCount: 0,
          unchangedCount: 1,
          skippedOutOfStockCount: 0,
          errorCount: 0,
          changes: [],
          errors: [],
        },
      ]),
    ).toBe(false);
  });

  it("tracks every in-stock Shopify printing once", () => {
    const tracked = trackedSinglesFromStock([
      {
        id: "a",
        name: "Tamiyo",
        prefix: "MTG",
        category: "single",
        status: "in_stock",
        qty: 2,
        condition: "NM",
        finish: "Normal",
        setName: "Modern Horizons 3",
        number: "242",
        barcode: "CW-MTG-552333-NORMAL",
        scanCode: "10000024",
        buyMarket: 10,
        costPaid: 4,
        currentMarket: 10,
        intakeAt: new Date().toISOString(),
        soldAt: null,
        soldPrice: null,
        sourceBuyId: "buy",
        sourceQuoteNumber: null,
        sourceType: "quote",
        payoutType: "cash",
        boughtAt: new Date().toISOString(),
        loggedBy: "",
        imageUrl: "",
        lastPricedAt: null,
        sourceLineKey: "line",
        shopifyProductId: "gid://shopify/Product/1",
        shopifyVariantId: "gid://shopify/ProductVariant/1",
        shopifyInventoryItemId: null,
        listedAt: null,
        pulledAt: null,
        pullBatchId: null,
        variantId: "MTG-552333-NORMAL",
      },
    ]);
    expect(tracked).toHaveLength(1);
    expect(tracked[0]?.tcgplayerId).toBe("552333");
  });

  it("makes checked equal updated, unchanged, skipped, and errors", () => {
    const run = normalizeRunCounts({
      id: "reprice-1",
      startedAt: "2026-12-30T22:52:00.000Z",
      finishedAt: "2026-12-30T22:52:00.000Z",
      trigger: "manual",
      status: "ok",
      checkedCount: 10,
      updatedCount: 0,
      unchangedCount: 9,
      skippedOutOfStockCount: 0,
      errorCount: 0,
      changes: Array.from({ length: 8 }, (_, index) => ({
        title: `Card ${index}`,
        productId: "p",
        variantId: "v",
        oldPrice: 1,
        newPrice: 2,
      })),
      errors: [],
    });
    expect(run.updatedCount).toBe(8);
    expect(run.unchangedCount).toBe(1);
    expect(run.checkedCount).toBe(run.updatedCount + run.unchangedCount + run.skippedOutOfStockCount + run.errorCount);
  });

  it("resumes a price sync from a saved cursor and keeps one run", async () => {
    const trackedItems = [
      tracked(),
      tracked({ title: "Second", name: "Second", variantId: "gid://shopify/ProductVariant/2", productId: "gid://shopify/Product/2" }),
    ];
    const runs: PriceSyncRun[] = [];
    const shared = deps({
      live: [live(), live({ variantId: "gid://shopify/ProductVariant/2", productId: "gid://shopify/Product/2", price: 10 })],
      prices: new Map([
        ["gid://shopify/ProductVariant/1", 40],
        ["gid://shopify/ProductVariant/2", 10],
      ]),
      runs,
    });
    const first = await runPriceSyncChunk("auto", 0, 1, null, trackedItems, shared);
    expect(first.done).toBe(false);
    expect(first.cursor).toBe(1);
    expect(first.run.checkedCount).toBe(1);
    const second = await runPriceSyncChunk("auto", first.cursor, 1, first.run, trackedItems, {
      ...shared,
      readVariants: async () => [live({ variantId: "gid://shopify/ProductVariant/2", productId: "gid://shopify/Product/2", price: 10 })],
    });
    expect(second.done).toBe(true);
    expect(second.run.id).toBe(first.run.id);
    expect(second.run.checkedCount).toBe(2);
  });

  it("keeps one history row per run", () => {
    const base = {
      startedAt: "2026-12-30T22:52:10.000Z",
      finishedAt: "2026-12-30T22:52:40.000Z",
      trigger: "manual" as const,
      status: "ok" as const,
      skippedOutOfStockCount: 0,
      errorCount: 0,
      errors: [],
    };
    const kept = dedupePriceSyncRuns([
      { ...base, id: "a", checkedCount: 10, updatedCount: 0, unchangedCount: 9, changes: [] },
      { ...base, id: "b", checkedCount: 10, updatedCount: 8, unchangedCount: 1, changes: [] },
    ]);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.updatedCount).toBe(8);
  });
});
