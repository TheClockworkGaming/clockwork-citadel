import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { barcodeFor, tcgIdFromVariantId } from "../src/lib/catalog-ids";
import { commitBuy } from "../src/lib/buy-commit";
import { buildDymoPdf, DYMO_PAGE_HEIGHT, DYMO_PAGE_WIDTH } from "../src/lib/dymo-pdf";
import { deleteStockItem, getCopyCounts, insertStock, listStock, listStockByBuy } from "../src/lib/stock-store";
import { deleteBuy, getBuy, saveBuy } from "../src/lib/store";
import { withTransaction } from "../src/lib/db";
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
      productId: "gid://shopify/Product/race",
      variantId: "gid://shopify/ProductVariant/race",
      inventoryItemId: "gid://shopify/InventoryItem/race",
      sku: "MTG-12345-NORMAL-NM",
      barcode: "CW-MTG-12345-NORMAL",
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

describe("day-1 hardening", () => {
  beforeEach(() => {
    shopify.setShopifyAvailable.mockClear();
    shopify.draftShopifyProduct.mockClear();
    shopify.deleteShopifyProduct.mockClear();
    shopify.shopifyGraphql.mockClear();
    shopify.publishLineToShopify.mockClear();
  });

  it("returns the same buy and stock when an idempotency key is reused", async () => {
    const key = `idem-${Date.now()}`;
    const first = await commitBuy({
      id: `CWBUY-IDEM-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 38.5,
      cashTotal: 38.5,
      creditTotal: 45.5,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: `idem-line-${Date.now()}` })],
      idempotencyKey: key,
      sourceType: "quick_buy",
    });
    const second = await commitBuy({
      id: `CWBUY-IDEM2-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 38.5,
      cashTotal: 38.5,
      creditTotal: 45.5,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: `idem-line-b-${Date.now()}` })],
      idempotencyKey: key,
      sourceType: "quick_buy",
    });
    expect(second.replay).toBe(true);
    expect(second.buy.id).toBe(first.buy.id);
    expect(second.stock.map((item) => item.id)).toEqual(first.stock.map((item) => item.id));
    expect((await listStockByBuy(first.buy.id)).length).toBe(1);
  });

  it("builds 144x72 DYMO PDFs and never blanks or truncates barcodes", async () => {
    expect(tcgIdFromVariantId("MTG-abc-def-NORMAL", "MTG")).toBe("abc-def");
    expect(barcodeFor("MTG", "abc-def", "Normal")).toBe("CW-MTG-abc-def-NORMAL");
    expect(barcodeFor("MTG", "", "Foil", "STK-FALLBACK")).toBe("CW-STK-FALLBACK");
    expect(barcodeFor("PKMN", "", "")).not.toBe("");

    const one = await buildDymoPdf([{
      name: "Old Gnawbone",
      setName: "Adventures in the Forgotten Realms",
      number: "197",
      finish: "Normal",
      condition: "NM",
      barcode: "CW-MTG-abc-def-NORMAL",
      scanCode: "10000001",
      price: 49.12,
    }]);
    const oneDoc = await PDFDocument.load(one);
    expect(oneDoc.getPageCount()).toBe(1);
    expect(oneDoc.getPage(0).getWidth()).toBe(DYMO_PAGE_WIDTH);
    expect(oneDoc.getPage(0).getHeight()).toBe(DYMO_PAGE_HEIGHT);

    const many = await buildDymoPdf([
      { name: "A", setName: "Set", number: "1", finish: "Normal", condition: "NM", barcode: "CW-MTG-1-NORMAL", scanCode: "10000001", price: 1 },
      { name: "B", setName: "Set", number: "2", finish: "Foil", condition: "LP", barcode: "CW-MTG-2-FOIL", scanCode: "10000002", price: 2 },
    ]);
    const manyDoc = await PDFDocument.load(many);
    expect(manyDoc.getPageCount()).toBe(2);
    expect(manyDoc.getPage(1).getWidth()).toBe(144);
    expect(manyDoc.getPage(1).getHeight()).toBe(72);
  });

  it("unlists Shopify and frees copy caps when stock is deleted or a buy is voided", async () => {
    const { setDryRun } = await import("../src/lib/app-settings");
    const { syncShopifyAfterStockChange, syncShopifyAfterStockChanges } = await import("../src/lib/shopify-unlist");
    await setDryRun(false);

    const first = await insertStock({
      name: "Cap Card",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "1",
      barcode: "CW-MTG-CAP1-NORMAL",
      buyMarket: 10,
      costPaid: 4,
      currentMarket: 10,
      variantId: "MTG-CAP1-NORMAL",
      sourceType: "import",
    });
    await sqlAttach(first.id, "gid://shopify/Product/1", "gid://shopify/InventoryItem/1");
    const second = await insertStock({
      name: "Cap Card",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "1",
      barcode: "CW-MTG-CAP1-NORMAL",
      buyMarket: 10,
      costPaid: 4,
      currentMarket: 10,
      variantId: "MTG-CAP1-NORMAL",
      sourceType: "import",
    });
    expect((await getCopyCounts())["MTG-CAP1-NORMAL"]).toBe(2);

    const deleted = await listStock().then((items) => items.find((item) => item.id === first.id)!);
    expect(await deleteStockItem(first.id)).toBe(true);
    await syncShopifyAfterStockChange({ ...deleted, shopifyProductId: "gid://shopify/Product/1", shopifyInventoryItemId: "gid://shopify/InventoryItem/1" });
    expect(shopify.setShopifyAvailable).toHaveBeenCalled();
    expect((await getCopyCounts())["MTG-CAP1-NORMAL"]).toBe(1);

    const buy = await saveBuy({
      id: `CWBUY-VOIDCAP-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 10,
      cashTotal: 10,
      creditTotal: 12,
      customer: { name: "Void", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: "void-cap", variantId: "MTG-CAP1-NORMAL", name: "Cap Card" })],
    });
    const { recordBuyIntoStock } = await import("../src/lib/stock-store");
    const stock = await recordBuyIntoStock(buy, { sourceType: "quick_buy" });
    await sqlAttach(stock[0]!.id, "gid://shopify/Product/2", "gid://shopify/InventoryItem/2");
    const beforeVoid = await getCopyCounts();
    const doomed = await listStockByBuy(buy.id);
    await withTransaction(async () => {
      for (const item of doomed) await deleteStockItem(item.id);
      await deleteBuy(buy.id);
    });
    await syncShopifyAfterStockChanges(doomed.map((item) => ({ ...item, shopifyProductId: "gid://shopify/Product/2", shopifyInventoryItemId: "gid://shopify/InventoryItem/2" })));
    expect(shopify.deleteShopifyProduct.mock.calls.length + shopify.setShopifyAvailable.mock.calls.length).toBeGreaterThan(1);
    expect((await getCopyCounts())["MTG-CAP1-NORMAL"] ?? 0).toBeLessThan((beforeVoid["MTG-CAP1-NORMAL"] ?? 0) + 1);
    expect((await getBuy(buy.id))?.voidedAt).toBeTruthy();
    expect(second.id).toBeTruthy();
  });

  it("drafts Shopify when stock is deleted before or during the background push", async () => {
    const { setDryRun } = await import("../src/lib/app-settings");
    const { syncBuyToShopify } = await import("../src/lib/shopify-sync");
    const { syncShopifyAfterStockChange } = await import("../src/lib/shopify-unlist");
    await setDryRun(false);

    const beforePush = await commitBuy({
      id: `CWBUY-RACEA-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 12,
      cashTotal: 12,
      creditTotal: 14,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: `race-before-${Date.now()}`, variantId: "MTG-RACEA-NORMAL", name: "Race Before" })],
      sourceType: "quick_buy",
    });
    expect(await deleteStockItem(beforePush.stock[0]!.id)).toBe(true);
    await syncBuyToShopify(beforePush.buy);
    expect(shopify.publishLineToShopify).not.toHaveBeenCalled();

    const during = await commitBuy({
      id: `CWBUY-RACEB-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 12,
      cashTotal: 12,
      creditTotal: 14,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line({ id: `race-during-${Date.now()}`, variantId: "MTG-RACEB-NORMAL", name: "Race During" })],
      sourceType: "quick_buy",
    });
    shopify.publishLineToShopify.mockImplementationOnce(async () => {
      const current = await listStockByBuy(during.buy.id);
      if (current[0]) await deleteStockItem(current[0].id);
      return {
        mode: "live" as const,
        preview: {},
        result: {
          productId: "gid://shopify/Product/race",
          variantId: "gid://shopify/ProductVariant/race",
          inventoryItemId: "gid://shopify/InventoryItem/race",
          sku: "MTG-RACEB-NORMAL-NM",
          barcode: "CW-MTG-RACEB-NORMAL",
        },
      };
    });
    await syncBuyToShopify(during.buy);
    expect(shopify.publishLineToShopify).toHaveBeenCalled();
    expect(shopify.deleteShopifyProduct).toHaveBeenCalledWith("gid://shopify/Product/race");
    expect(shopify.draftShopifyProduct).not.toHaveBeenCalled();

    shopify.shopifyGraphql.mockImplementation(async (_query: string, variables: { query?: string }) => {
      if (String(variables.query ?? "").includes("sku:MTG-RACEC-NORMAL-NM")) {
        return {
          data: {
            productVariants: {
              nodes: [{
                sku: "MTG-RACEC-NORMAL-NM",
                product: { id: "gid://shopify/Product/sku" },
                inventoryItem: { id: "gid://shopify/InventoryItem/sku" },
              }],
            },
          },
        };
      }
      return { data: { productVariants: { nodes: [] } } };
    });
    const skuOnly = await insertStock({
      name: "Race SKU",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "3",
      barcode: "CW-MTG-RACEC-NORMAL",
      buyMarket: 10,
      costPaid: 4,
      currentMarket: 10,
      variantId: "MTG-RACEC-NORMAL",
      sourceType: "quick_buy",
    });
    expect(await deleteStockItem(skuOnly.id)).toBe(true);
    const synced = await syncShopifyAfterStockChange(skuOnly);
    expect(synced.shopifySynced).toBe(true);
    expect(shopify.deleteShopifyProduct).toHaveBeenCalledWith("gid://shopify/Product/sku");
    expect(shopify.draftShopifyProduct).not.toHaveBeenCalled();
  });

  it("does not backfill stock on every listStock read", () => {
    const source = readFileSync("src/lib/stock-store.ts", "utf8");
    const start = source.indexOf("export async function listStock()");
    const end = source.indexOf("export async function listStockByBuy");
    expect(source.slice(start, end)).not.toContain("backfillFromBuys");
    expect(source).toContain("ensureLegacyStockBackfill");
  });
});

async function sqlAttach(id: string, productId: string, inventoryItemId: string) {
  const { sql } = await import("../src/lib/db");
  await sql(
    "update stock_items set shopify_product_id = $2, shopify_inventory_item_id = $3 where id = $1",
    [id, productId, inventoryItemId],
  );
}
