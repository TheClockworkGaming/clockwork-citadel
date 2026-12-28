import { describe, expect, it } from "vitest";
import { BUILD_BADGE, BUILD_TITLE, BUILD_VERSION } from "../src/lib/build";
import { handoffCsv, isStaleSingle } from "../src/lib/handoff";
import { inventorySetInput, nextAvailableQuantity, shouldSkipShopifyPush } from "../src/lib/shopify-inventory";
import { formatSyncBadge } from "../src/lib/sync-badge";

describe("clockwork core", () => {
  it("exposes the v1.2 build badge", () => {
    expect(BUILD_VERSION).toBe("v1.2.2");
    expect(BUILD_TITLE).toBe("Print & Audit Polish");
    expect(BUILD_BADGE).toBe("v1.2.2 · Print & Audit Polish");
  });

  it("sets Shopify available quantity from Citadel stock", () => {
    expect(nextAvailableQuantity(0, 3)).toBe(3);
    const input = inventorySetInput({
      inventoryItemId: "gid://shopify/InventoryItem/1",
      locationId: "gid://shopify/Location/88410489030",
      quantity: 3,
    });
    expect(input.name).toBe("available");
    expect((input.quantities as Array<{ quantity: number; changeFromQuantity: null }>)[0]?.quantity).toBe(3);
    expect((input.quantities as Array<{ changeFromQuantity: null }>)[0]?.changeFromQuantity).toBeNull();
  });

  it("skips Shopify writes in dry run for quick buy and quote accept", () => {
    expect(shouldSkipShopifyPush(true, false)).toBe(true);
    expect(shouldSkipShopifyPush(false, true)).toBe(true);
    expect(shouldSkipShopifyPush(false, false)).toBe(false);
  });

  it("filters 21+ day stale singles and builds Carson CSV", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    expect(isStaleSingle({ status: "in_stock", category: "single", intakeAt: "2026-12-01T12:00:00.000Z", listedAt: "2026-12-01T12:00:00.000Z", currentMarket: 25, buyMarket: 25 }, 21, 20, now)).toBe(true);
    expect(isStaleSingle({ status: "in_stock", category: "single", intakeAt: "2026-12-20T12:00:00.000Z", listedAt: "2026-12-20T12:00:00.000Z", currentMarket: 25, buyMarket: 25 }, 21, 20, now)).toBe(false);
    expect(isStaleSingle({ status: "in_stock", category: "single", intakeAt: "2026-12-01T12:00:00.000Z", listedAt: "2026-12-01T12:00:00.000Z", currentMarket: 12, buyMarket: 12 }, 21, 20, now)).toBe(false);
    const csv = handoffCsv([{
      id: "STK-1",
      name: "Sheoldred",
      setName: "Dominaria United",
      number: "107",
      finish: "Foil",
      condition: "NM",
      qty: 1,
      barcode: "CW-MTG-1-FOIL",
      daysListed: 26,
      listPrice: 70,
      costPaid: 40,
      shopifyProductId: "gid://shopify/Product/1",
      shopifyInventoryItemId: "gid://shopify/InventoryItem/1",
    }], "2026-12-27T12:00:00.000Z");
    expect(csv).toContain("Card Name,Set,Collector #");
    expect(csv).toContain("Sheoldred");
    expect(csv).toContain("CW-MTG-1-FOIL");
  });

  it("reads the latest completed sync for the header badge", () => {
    expect(formatSyncBadge(null).label).toBe("Sync: Not run");
    const badge = formatSyncBadge({ status: "ok", finishedAt: "2026-12-27T13:09:00.000Z" });
    expect(badge.live).toBe(true);
    expect(badge.label).toMatch(/^Sync: Live · /);
    expect(badge.label).toContain("ET");
  });
});
