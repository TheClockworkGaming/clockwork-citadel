import { describe, expect, it } from "vitest";
import {
  formatQuoteId,
  quoteIsAging,
  quoteShouldExpire,
  remainingQuoteLines,
  selectedQuoteLines,
} from "../src/lib/quote-lifecycle";
import { priceSingle } from "../src/lib/buy-scale";

describe("phase 1 quote lifecycle", () => {
  it("formats numbered quote ids", () => {
    expect(formatQuoteId(2026, 1)).toBe("Q-2026-0001");
    expect(formatQuoteId(2026, 42)).toBe("Q-2026-0042");
  });

  it("flags quotes older than 7 days and expires them after 30", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    expect(quoteIsAging("2026-12-21T12:00:00.000Z", "Draft", now)).toBe(false);
    expect(quoteIsAging("2026-12-20T12:00:00.000Z", "Sent", now)).toBe(true);
    expect(quoteShouldExpire("2026-11-27T12:00:00.000Z", "Draft", now)).toBe(true);
    expect(quoteShouldExpire("2026-11-20T12:00:00.000Z", "Accepted", now)).toBe(false);
  });

  it("keeps only checked lines for partial accept", () => {
    const lines = [
      { id: "a", accepted: true },
      { id: "b", accepted: false },
      { id: "c" },
    ];
    expect(selectedQuoteLines(lines).map((line) => line.id)).toEqual(["a", "c"]);
    expect(remainingQuoteLines(lines)).toEqual([{ id: "b", accepted: false }]);
  });

  it("still prices NM cash from the locked scale", () => {
    expect(priceSingle({ prefix: "MTG", market: 10, condition: "NM", payout: "cash" }).offer).toBe(5);
  });
});
