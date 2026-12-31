import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILD_BADGE, BUILD_TITLE, BUILD_VERSION } from "../src/lib/build";
import { handoffCsv, isStaleSingle } from "../src/lib/handoff";
import { inventorySetInput, nextAvailableQuantity, shouldSkipShopifyPush } from "../src/lib/shopify-inventory";
import { sellThroughPercent } from "../src/lib/dashboard";
import { formatSyncBadge } from "../src/lib/sync-badge";

describe("clockwork core", () => {
  it("exposes the v1.2 build badge", () => {
    expect(BUILD_VERSION).toBe("v1.8.1");
    expect(BUILD_TITLE).toBe("Dashboard Polish");
    expect(BUILD_BADGE).toBe("v1.8.1 · Dashboard Polish");
  });

  it("isolates quote, DYMO, and pull-list prints through a body portal", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    const printLib = readFileSync("src/lib/print.ts", "utf8");
    const quotes = readFileSync("src/components/QuotesPanel.tsx", "utf8");
    const inventory = readFileSync("src/components/InventoryPanel.tsx", "utf8");
    const dashboard = readFileSync("src/components/DashboardPanel.tsx", "utf8");

    expect(layout).toContain('id="root"');
    expect(layout).toContain('id="print-root"');
    expect(css).toContain("body[data-printing] > *:not(#print-root)");
    expect(css).toContain("body[data-printing] #root");
    expect(css).toContain("display: none !important");
    expect(css).toContain('body[data-printing="quote"] #print-root .print-quote');
    expect(css).toContain('body[data-printing="dymo"] #print-root .dymo-print');
    expect(css).toContain('html:has(body[data-printing="dymo"])');
    expect(css).toContain('body[data-printing="pull-list"] #print-root .pull-sheet');
    expect(printLib).toContain('body.setAttribute("data-printing", mode)');
    expect(printLib).toContain("afterprint");
    expect(printLib).toContain("size: 2in 1in");
    expect(quotes).toContain('printIsolated("quote")');
    expect(quotes).toContain("<PrintPortal>");
    expect(inventory).toContain("openDymoPdf");
    expect(quotes).toContain("openDymoPdf");
    expect(dashboard).toContain('printIsolated("pull-list")');
    expect(dashboard).toContain("<PrintPortal>");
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
    expect(isStaleSingle({ status: "in_stock", category: "single", intakeAt: "2026-12-06T12:00:00.000Z", listedAt: "2026-12-06T12:00:00.000Z", currentMarket: 25, buyMarket: 25 }, 21, 20, now)).toBe(false);
    expect(isStaleSingle({ status: "in_stock", category: "single", intakeAt: "2026-12-01T12:00:00.000Z", listedAt: "2026-12-01T12:00:00.000Z", currentMarket: 20, buyMarket: 20 }, 21, 20, now)).toBe(false);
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
    const published = formatSyncBadge(
      { status: "ok", finishedAt: "2026-12-29T14:37:00.000Z" },
      new Date(),
      { pending: 0, failed: 0, posted: 2, updatedAt: "2026-12-29T15:25:00.000Z" },
    );
    expect(published.label).toContain("10:25");
    const sales = formatSyncBadge(
      { status: "ok", finishedAt: "2026-12-31T18:34:00.000Z" },
      new Date(),
      null,
      "2026-12-31T21:08:00.000Z",
    );
    expect(sales.label).toContain("4:08");
  });

  it("caps sell-through at 100 percent", () => {
    expect(sellThroughPercent(18, 14)).toBe(100);
    expect(sellThroughPercent(0, 1)).toBe(0);
    expect(sellThroughPercent(18, 82)).toBe(22);
  });
});
