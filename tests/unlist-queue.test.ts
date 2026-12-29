import { beforeEach, describe, expect, it, vi } from "vitest";
import { commitBuy } from "../src/lib/buy-commit";
import { sql } from "../src/lib/db";
import { deleteStockItem, insertStock, listStockByBuy, recordBuyIntoStock } from "../src/lib/stock-store";
import { getBuy, saveBuy, updateBuyShopify } from "../src/lib/store";
import type { QuoteLine } from "../src/lib/types";

const shopify = vi.hoisted(() => ({
  setShopifyAvailable: vi.fn(async () => undefined),
  draftShopifyProduct: vi.fn(async () => undefined),
  deleteShopifyProduct: vi.fn(async () => undefined),
  shopifyGraphql: vi.fn(async () => ({ data: { productVariants: { nodes: [] } } })),
  shopifyMode: vi.fn(() => "live" as const),
  publishLineToShopify: vi.fn(async () => ({
    mode: "live" as const,
    preview: {},
    result: {
      productId: "gid://shopify/Product/queue",
      variantId: "gid://shopify/ProductVariant/queue",
      inventoryItemId: "gid://shopify/InventoryItem/queue",
      sku: "MTG-QUEUE-NORMAL-NM",
      barcode: "CW-MTG-QUEUE-NORMAL",
    },
  })),
}));

vi.mock("../src/lib/shopify", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/shopify")>("../src/lib/shopify");
  return {
    ...actual,
    shopifyMode: shopify.shopifyMode,
    setShopifyAvailable: shopify.setShopifyAvailable,
    draftShopifyProduct: shopify.draftShopifyProduct,
    deleteShopifyProduct: shopify.deleteShopifyProduct,
    shopifyGraphql: shopify.shopifyGraphql,
    publishLineToShopify: shopify.publishLineToShopify,
  };
});

function line(overrides: Partial<QuoteLine> = {}): QuoteLine {
  return {
    id: "unlist-line",
    kind: "single",
    variantId: "MTG-VOIDQ-NORMAL",
    title: "Void Queue Card · Test #1",
    prefix: "MTG",
    finish: "Normal",
    condition: "NM",
    qty: 1,
    market: 20,
    hotlist: false,
    newSet: false,
    cashEach: 10,
    creditEach: 12,
    bulk: false,
    paused: false,
    ownerApproval: false,
    cap: 2,
    capUsed: 1,
    name: "Void Queue Card",
    setName: "Test",
    number: "1",
    ...overrides,
  };
}

describe("unlist queue", () => {
  beforeEach(async () => {
    shopify.setShopifyAvailable.mockClear();
    shopify.draftShopifyProduct.mockClear();
    shopify.deleteShopifyProduct.mockClear();
    shopify.shopifyGraphql.mockClear();
    shopify.publishLineToShopify.mockClear();
    shopify.shopifyGraphql.mockImplementation(async () => ({ data: { productVariants: { nodes: [] } } }));
    const { setDryRun } = await import("../src/lib/app-settings");
    await setDryRun(false);
  });

  it("voids a buy after its stock row was already deleted and still unlists Shopify from saved IDs", async () => {
    const { voidBuyAndCleanupShopify } = await import("../src/lib/void-buy");
    const buy = await saveBuy({
      id: `CWBUY-VOIDGONE-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 10,
      cashTotal: 10,
      creditTotal: 12,
      customer: { name: "Void", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "void-gone-line" })],
    });
    const stock = await recordBuyIntoStock(buy, { sourceType: "quick_buy" });
    await sql(
      "update stock_items set shopify_product_id = $2, shopify_inventory_item_id = $3 where id = $1",
      [stock[0]!.id, "gid://shopify/Product/void-gone", "gid://shopify/InventoryItem/void-gone"],
    );
    await updateBuyShopify(buy.id, {
      status: "synced",
      products: [{
        lineId: "void-gone-line",
        title: buy.lines[0]!.title,
        productId: "gid://shopify/Product/void-gone",
        variantId: "gid://shopify/ProductVariant/void-gone",
        inventoryItemId: "gid://shopify/InventoryItem/void-gone",
      }],
    });
    expect(await deleteStockItem(stock[0]!.id)).toBe(true);
    expect(await listStockByBuy(buy.id)).toEqual([]);

    const result = await voidBuyAndCleanupShopify(buy.id);
    expect(result.ok).toBe(true);
    expect((await getBuy(buy.id))?.voidedAt).toBeTruthy();
    expect(shopify.deleteShopifyProduct).toHaveBeenCalledWith("gid://shopify/Product/void-gone");
    expect(shopify.draftShopifyProduct).not.toHaveBeenCalled();
  });

  it("enqueues a missed fast-delete and the sweep drafts, zeros, and resolves it", async () => {
    const { syncShopifyAfterStockChange, sweepPendingUnlists } = await import("../src/lib/shopify-unlist");
    const { listUnresolvedUnlists, getPendingUnlist } = await import("../src/lib/shopify-unlist-queue");
    const item = await insertStock({
      name: "Queue Sweep Card",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "9",
      barcode: "CW-MTG-QUEUESWEEP-NORMAL",
      buyMarket: 10,
      costPaid: 4,
      currentMarket: 10,
      variantId: "MTG-QUEUESWEEP-NORMAL",
      sourceType: "quick_buy",
      sourceBuyId: `CWBUY-QUEUESWEEP-${Date.now().toString(36).toUpperCase()}`,
    });
    expect(await deleteStockItem(item.id)).toBe(true);
    const missed = await syncShopifyAfterStockChange(item);
    expect(missed.shopifySynced).toBe(false);
    const queued = (await listUnresolvedUnlists()).filter((row) => row.barcode === "CW-MTG-QUEUESWEEP-NORMAL");
    expect(queued).toHaveLength(1);
    expect(queued[0]?.sku).toBe("MTG-QUEUESWEEP-NORMAL-NM");
    expect(queued[0]?.resolvedAt).toBeNull();

    shopify.shopifyGraphql.mockImplementation(async (_query: string, variables: { query?: string }) => {
      if (String(variables.query ?? "").includes("QUEUESWEEP")) {
        return {
          data: {
            productVariants: {
              nodes: [{
                sku: "MTG-QUEUESWEEP-NORMAL-NM",
                product: { id: "gid://shopify/Product/queue-sweep" },
                inventoryItem: { id: "gid://shopify/InventoryItem/queue-sweep" },
              }],
            },
          },
        };
      }
      return { data: { productVariants: { nodes: [] } } };
    });

    const swept = await sweepPendingUnlists();
    expect(swept.swept).toBeGreaterThan(0);
    expect(shopify.deleteShopifyProduct).toHaveBeenCalledWith("gid://shopify/Product/queue-sweep");
    expect(shopify.draftShopifyProduct).not.toHaveBeenCalled();
    const resolved = await getPendingUnlist(queued[0]!.id);
    expect(resolved?.resolvedAt).toBeTruthy();
    expect((await listUnresolvedUnlists()).some((row) => row.id === queued[0]!.id)).toBe(false);
  }, 15000);

  it("reconciles a queued unlist as soon as the background push records a product", async () => {
    const { reconcilePendingUnlistsForPush, syncShopifyAfterStockChange } = await import("../src/lib/shopify-unlist");
    const { listUnresolvedUnlists } = await import("../src/lib/shopify-unlist-queue");
    const committed = await commitBuy({
      id: `CWBUY-QUEUEPUSH-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 12,
      cashTotal: 12,
      creditTotal: 14,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: `queue-push-${Date.now()}`, variantId: "MTG-QUEUEPUSH-NORMAL", name: "Queue Push" })],
      sourceType: "quick_buy",
    });
    const stock = committed.stock[0]!;
    expect(await deleteStockItem(stock.id)).toBe(true);
    await syncShopifyAfterStockChange(stock);
    expect((await listUnresolvedUnlists()).some((row) => row.buyId === committed.buy.id)).toBe(true);

    await reconcilePendingUnlistsForPush({
      buyId: committed.buy.id,
      sku: "MTG-QUEUEPUSH-NORMAL-NM",
      barcode: stock.barcode,
      productId: "gid://shopify/Product/queue-push",
      inventoryItemId: "gid://shopify/InventoryItem/queue-push",
    });
    expect(shopify.deleteShopifyProduct).toHaveBeenCalledWith("gid://shopify/Product/queue-push");
    expect(shopify.draftShopifyProduct).not.toHaveBeenCalled();
    expect((await listUnresolvedUnlists()).some((row) => row.buyId === committed.buy.id)).toBe(false);
  }, 15000);
});
