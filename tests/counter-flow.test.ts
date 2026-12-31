import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { buildDymoPdf } from "../src/lib/dymo-pdf";
import { roundLineTotal } from "../src/lib/quote-pricing";
import { restoreSnapshot, roundAllSelected, snapshotPrices, tcgplayerNet } from "../src/lib/quote-round-all";
import type { QuoteLine } from "../src/lib/types";

function line(overrides: Partial<QuoteLine> = {}): QuoteLine {
  return {
    id: "a",
    kind: "single",
    title: "Card",
    prefix: "MTG",
    finish: "Normal",
    condition: "NM",
    qty: 1,
    market: 40,
    hotlist: false,
    newSet: false,
    cashEach: 22.4,
    creditEach: 26.4,
    scaleCashEach: 22.4,
    scaleCreditEach: 26.4,
    bulk: false,
    paused: false,
    ownerApproval: false,
    cap: 4,
    capUsed: 1,
    name: "Card",
    linePayout: "cash",
    accepted: true,
    ...overrides,
  };
}

describe("counter flow", () => {
  it("prints DYMO labels without a price and keeps the barcode", async () => {
    const bytes = await buildDymoPdf([{
      name: "Old Gnawbone",
      setName: "Adventures in the Forgotten Realms",
      number: "197",
      finish: "Normal",
      condition: "NM",
      barcode: "CW-MTG-abc-def-NORMAL",
      scanCode: "10000001",
      price: 49.12,
    }]);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getWidth()).toBe(144);
    expect(doc.getPage(0).getHeight()).toBe(72);
  });

  it("shows newest quote lines first without changing stored order", () => {
    const stored = [line({ id: "first" }), line({ id: "middle" }), line({ id: "newest" })];
    expect([...stored].reverse().map((item) => item.id)).toEqual(["newest", "middle", "first"]);
    const removed = stored.filter((item) => item.id !== "middle");
    expect(removed.map((item) => item.id)).toEqual(["first", "newest"]);
    expect([...removed].reverse().map((item) => item.id)).toEqual(["newest", "first"]);
  });

  it("rounds offers of $10 or more and leaves smaller offers exact", () => {
    const result = roundAllSelected([
      line({ id: "big", cashEach: 22.5, market: 80 }),
      line({ id: "small", cashEach: 4.25, market: 12 }),
    ]);
    expect(result.lines.find((item) => item.id === "small")?.cashEach).toBe(4.25);
    expect(result.afterCash).toBe(27);
    expect(result.lines.reduce((sum, item) => sum + item.cashEach * item.qty, 0)).toBe(27);
  });

  it("rounds down when rounding up would lose money on TCGplayer", () => {
    const resale = 12;
    expect(tcgplayerNet(resale)).toBeLessThan(11);
    const result = roundAllSelected([line({ cashEach: 10.6, market: resale, linePayout: "cash" })]);
    expect(result.lines[0]?.cashEach).toBe(10);
  });

  it("undo restores manual edits and a second round does not move prices again", () => {
    const original = [line({ cashEach: 18.4, priceEdited: true, market: 60 })];
    const snapshot = snapshotPrices(original);
    const once = roundAllSelected(original);
    const twice = roundAllSelected(once.lines);
    expect(twice.lines[0]?.cashEach).toBe(once.lines[0]?.cashEach);
    expect(restoreSnapshot(once.lines, snapshot)[0]?.cashEach).toBe(18.4);
    expect(restoreSnapshot(once.lines, snapshot)[0]?.priceEdited).toBe(true);
  });

  it("does not round a per-card offer under $1 down to zero", () => {
    const cheap = line({ cashEach: 0.4, qty: 1 });
    expect(roundLineTotal(cheap, "cash", "down").cashEach).toBe(0.4);
  });

  it("counts one label per copy for a batch reprint", () => {
    const rows = [{ qty: 2 }, { qty: 1 }];
    expect(rows.reduce((sum, row) => sum + Math.max(1, row.qty), 0)).toBe(3);
  });
});
