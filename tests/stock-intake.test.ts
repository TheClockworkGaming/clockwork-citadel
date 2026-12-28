import { describe, expect, it } from "vitest";
import { buyTotals } from "../src/lib/buy-validate";
import { remainingQuoteLines, selectedQuoteLines } from "../src/lib/quote-lifecycle";
import { sourceBadge, stockFromBuyLine } from "../src/lib/stock-intake";
import { buildDashboard } from "../src/lib/dashboard";
import { insertStock, listStock, recordBuyIntoStock, deleteStockItem, updateStockItem } from "../src/lib/stock-store";
import { buildDashboard as buildFilteredDashboard } from "../src/lib/dashboard";
import { deleteBuy, getBuy, listAllBuys, saveBuy } from "../src/lib/store";
import { createPullBatch, deletePullBatch, listPullBatches } from "../src/lib/handoff-store";
import { setDryRun } from "../src/lib/app-settings";
import type { BuyRecord, QuoteLine } from "../src/lib/types";

function line(overrides: Partial<QuoteLine> = {}): QuoteLine {
  return {
    id: "line-1",
    kind: "single",
    variantId: "MTG-12345-NORMAL",
    title: "Sheoldred, the Apocalypse · Dominaria United #290",
    prefix: "MTG",
    finish: "Normal",
    condition: "NM",
    qty: 1,
    market: 70,
    hotlist: false,
    newSet: false,
    cashEach: 38.5,
    creditEach: 45.5,
    bulk: false,
    paused: false,
    ownerApproval: false,
    cap: 2,
    capUsed: 1,
    name: "Sheoldred, the Apocalypse",
    setName: "Dominaria United",
    number: "290",
    ...overrides,
  };
}

describe("stock intake and payout rules", () => {
  it("badges quick buys and numbered quotes", () => {
    expect(sourceBadge("quick_buy", null)).toBe("Quick Buy");
    expect(sourceBadge("quote", "Q-2026-0001")).toBe("Q-2026-0001");
  });

  it("keeps unchecked lines after a partial accept", () => {
    const lines = [
      { id: "a", accepted: true },
      { id: "b", accepted: false },
    ];
    expect(selectedQuoteLines(lines).map((item) => item.id)).toEqual(["a"]);
    expect(remainingQuoteLines(lines).map((item) => item.id)).toEqual(["b"]);
  });

  it("requires a cash agreement from cash-payout lines only", () => {
    const mixed = buyTotals(
      [
        line({ id: "cash", linePayout: "cash", cashEach: 210, qty: 1, market: 300 }),
        line({ id: "credit", linePayout: "credit", creditEach: 400, qty: 1, market: 500 }),
      ],
      "cash",
    );
    expect(mixed.cashTotal).toBe(210);
    expect(mixed.creditTotal).toBe(400);
    expect(mixed.agreementRequired).toBe(true);

    const creditOnly = buyTotals([line({ linePayout: "credit", creditEach: 250, cashEach: 220, market: 300 })], "cash");
    expect(creditOnly.cashTotal).toBe(0);
    expect(creditOnly.agreementRequired).toBe(false);
  });
});

describe("buys flow into stock_items", () => {
  it("inserts a completed buy after stock already has rows and updates dashboard totals", async () => {
    await insertStock({
      name: "Existing Stock",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "1",
      barcode: "CW-EXISTING",
      buyMarket: 10,
      costPaid: 4,
      currentMarket: 10,
      sourceType: "import",
    });

    const before = await listStock();
    expect(before.length).toBeGreaterThan(0);
    const beforeDash = await buildDashboard("all");

    const buy = await saveBuy({
      id: `CWBUY-TEST-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 38.5,
      cashTotal: 38.5,
      creditTotal: 45.5,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line()],
    });

    const inserted = await recordBuyIntoStock(buy, { sourceType: "quick_buy", loggedBy: "staff@clockwork" });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.sourceType).toBe("quick_buy");
    expect(sourceBadge(inserted[0]?.sourceType, inserted[0]?.sourceQuoteNumber)).toBe("Quick Buy");

    const after = await listStock();
    expect(after.some((item) => item.sourceBuyId === buy.id && item.name.includes("Sheoldred"))).toBe(true);

    const again = await recordBuyIntoStock(buy, { sourceType: "quick_buy" });
    expect(again).toHaveLength(1);
    expect((await listStock()).filter((item) => item.sourceBuyId === buy.id)).toHaveLength(1);

    const afterDash = await buildDashboard("all");
    expect(afterDash.allTime.inventoryValue).toBeGreaterThan(beforeDash.allTime.inventoryValue);

    const quoteBuy: BuyRecord = await saveBuy({
      id: `CWBUY-QUOTE-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "credit",
      payoutTotal: 45.5,
      cashTotal: 38.5,
      creditTotal: 45.5,
      customer: { name: "Noah", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "line-quote" })],
    });
    const quoted = await recordBuyIntoStock(quoteBuy, { sourceType: "quote", quoteNumber: "Q-2026-0001" });
    expect(sourceBadge(quoted[0]?.sourceType, quoted[0]?.sourceQuoteNumber)).toBe("Q-2026-0001");

    const patched = await updateStockItem(inserted[0]!.id, { condition: "LP", qty: 2, costPaid: 30, payoutType: "credit" });
    expect(patched?.condition).toBe("LP");
    expect(patched?.qty).toBe(2);
    expect(patched?.payoutType).toBe("credit");
    expect(await deleteStockItem(inserted[0]!.id)).toBe(true);
    expect((await listStock()).some((item) => item.id === inserted[0]!.id)).toBe(false);

    const doomed = await recordBuyIntoStock(buy, { sourceType: "quick_buy" });
    expect(doomed.length).toBeGreaterThan(0);
    expect(await deleteStockItem(doomed[0]!.id)).toBe(true);
    expect((await listStock()).some((item) => item.id === doomed[0]!.id || item.sourceBuyId === buy.id)).toBe(false);
  });

  it("filters period rollup spend by game", async () => {
    await saveBuy({
      id: `CWBUY-MTG-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 10,
      cashTotal: 10,
      creditTotal: 12,
      customer: { name: "MTG Buyer", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "mtg-line", prefix: "MTG", cashEach: 10, market: 20 })],
    });
    await saveBuy({
      id: `CWBUY-PKM-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 40,
      cashTotal: 40,
      creditTotal: 44,
      customer: { name: "PKM Buyer", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "pkm-line", prefix: "PKMN", name: "Pikachu", cashEach: 40, market: 80 })],
    });
    const all = await buildFilteredDashboard("all");
    const mtg = await buildFilteredDashboard("all", undefined, undefined, { game: "MTG" });
    expect(mtg.current.combined.spent).toBeLessThan(all.current.combined.spent);
    expect(mtg.current.combined.spent).toBeGreaterThanOrEqual(10);
    expect(mtg.current.groups.singles.spent).toBe(mtg.current.combined.spent);
  });

  it("voids a buy so dashboard spend and recent activity drop after reload", async () => {
    const id = `CWBUY-VOID-${Date.now().toString(36).toUpperCase()}`;
    await saveBuy({
      id,
      payoutMode: "cash",
      payoutTotal: 77,
      cashTotal: 77,
      creditTotal: 80,
      customer: { name: "Void Test", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "void-line", cashEach: 77, market: 100 })],
    });
    const before = await buildDashboard("all");
    expect(await deleteBuy(id)).toBe(true);
    expect((await getBuy(id))?.voidedAt).toBeTruthy();
    expect((await listAllBuys()).some((buy) => buy.id === id)).toBe(false);
    const after = await buildDashboard("all");
    expect(after.current.combined.spent).toBeLessThan(before.current.combined.spent);
    expect(after.recent.some((item) => item.id === id)).toBe(false);
  });

  it("deletes a pull batch and keeps it gone after reload", async () => {
    const item = await insertStock({
      name: "Stale Foil",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Foil",
      setName: "Test",
      number: "9",
      barcode: "CW-STALE",
      buyMarket: 40,
      costPaid: 20,
      currentMarket: 40,
      intakeAt: "2026-11-01T00:00:00.000Z",
      sourceType: "import",
    });
    await setDryRun(true);
    const batch = await createPullBatch([item.id]);
    expect((await listPullBatches()).some((entry) => entry.id === batch.id)).toBe(true);
    expect(await deletePullBatch(batch.id)).toBe(true);
    expect((await listPullBatches()).some((entry) => entry.id === batch.id)).toBe(false);
  });

  it("maps buy lines onto stock intake fields", () => {
    const buy: BuyRecord = {
      id: "CWBUY-1",
      createdAt: "2026-12-27T12:00:00.000Z",
      payoutMode: "cash",
      payoutTotal: 38.5,
      cashTotal: 38.5,
      creditTotal: 45.5,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line()],
    };
    const mapped = stockFromBuyLine(buy, buy.lines[0]!, 0, { sourceType: "quick_buy" });
    expect(mapped.costPaid).toBe(38.5);
    expect(mapped.sourceType).toBe("quick_buy");
    expect(mapped.barcode).toContain("CW-MTG-12345");
  });
});
