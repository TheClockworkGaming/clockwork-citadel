import { describe, expect, it } from "vitest";
import { agingLabel, matchesAging, realizedProfit, unrealizedGain } from "../src/lib/inventory-aging";
import { inventoryToCsv, parseInventoryCsv } from "../src/lib/inventory-csv";

describe("phase 2 inventory", () => {
  it("buckets aging and gain", () => {
    const now = new Date("2026-12-27T00:00:00.000Z");
    expect(matchesAging("2026-11-01T00:00:00.000Z", "30-60", now)).toBe(true);
    expect(matchesAging("2026-12-20T00:00:00.000Z", "7-30", now)).toBe(true);
    expect(matchesAging("2026-12-24T00:00:00.000Z", "0-7", now)).toBe(true);
    expect(agingLabel(400)).toBe("90+ days");
    expect(agingLabel(3)).toBe("0–7 days");
    expect(unrealizedGain(12, 5, 2)).toBe(14);
    expect(realizedProfit(20, 8)).toBe(12);
  });

  it("round-trips inventory CSV and rejects bad rows", () => {
    const csv = inventoryToCsv([
      {
        name: "Sheoldred",
        prefix: "MTG",
        category: "single",
        status: "in_stock",
        qty: 1,
        condition: "NM",
        finish: "Foil",
        setName: "Dominaria United",
        number: "290",
        barcode: "CW-1",
        buyMarket: 70,
        costPaid: 40,
        currentMarket: 72,
        intakeAt: "2026-12-01T00:00:00.000Z",
      },
    ]);
    const parsed = parseInventoryCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.name).toBe("Sheoldred");
    expect(parseInventoryCsv("name,qty\n,0").errors.length).toBeGreaterThan(0);
  });
});
