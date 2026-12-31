import { describe, expect, it } from "vitest";
import { sql } from "../src/lib/db";
import { applyShopifySaleLines, fifoRows, lineMatchesStock, salesSyncFailureMessage, SALES_ORDER_QUERY, type ShopifySaleLine } from "../src/lib/shopify-sales";
import { listStock, type StockItem } from "../src/lib/stock-store";

function stock(overrides: Partial<StockItem>): StockItem {
  return {
    id: "row-1",
    name: "Snapcaster Mage",
    prefix: "MTG",
    category: "single",
    status: "in_stock",
    qty: 1,
    condition: "NM",
    finish: "Normal",
    setName: "Innistrad",
    number: "78",
    barcode: "CW-MTG-999001-NORMAL",
    scanCode: "19900059",
    scanAliases: ["10000099"],
    buyMarket: 10,
    costPaid: 4,
    currentMarket: 15,
    intakeAt: "2026-12-30T12:00:00.000Z",
    soldAt: null,
    soldPrice: null,
    sourceBuyId: "buy",
    sourceQuoteNumber: null,
    sourceType: "quick_buy",
    payoutType: "cash",
    boughtAt: "2026-12-30T12:00:00.000Z",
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
    variantId: "MTG-999001-NORMAL",
    ...overrides,
  };
}

function line(overrides: Partial<ShopifySaleLine> = {}): ShopifySaleLine {
  return {
    orderId: "gid://shopify/Order/1008",
    orderName: "#1008",
    lineId: "gid://shopify/LineItem/1",
    soldAt: "2026-12-31T17:42:57.000Z",
    title: "Snapcaster Mage",
    sku: "MTG-999001-NORMAL-NM",
    barcodes: ["19900059"],
    quantity: 1,
    unitPrice: 15.67,
    cancelled: false,
    financialStatus: "PAID",
    restockedQuantity: 0,
    ...overrides,
  };
}

describe("Shopify sales sync", () => {
  it("keeps the Dec 31 order filter and names a missing orders scope", () => {
    expect(SALES_ORDER_QUERY).toBe("created_at:>=2026-12-31");
    expect(salesSyncFailureMessage(new Error("Access denied for orders field."))).toBe(
      "Shopify token lacks read_orders. The app version with read_orders is released in the Dev Dashboard; the store may need to approve the updated app permissions in Shopify Admin → Settings → Apps.",
    );
  });

  it("matches SKU, scan code, and alias, oldest row first", () => {
    const older = stock({ id: "old", intakeAt: "2026-12-29T12:00:00.000Z" });
    const newer = stock({ id: "new", intakeAt: "2026-12-31T12:00:00.000Z", scanCode: "10000080" });
    expect(lineMatchesStock(line(), older)).toBe(true);
    expect(lineMatchesStock(line({ sku: "", barcodes: ["10000099"] }), older)).toBe(true);
    expect(fifoRows([newer, older], line()).map((item) => item.id)).toEqual(["old", "new"]);
  });

  it("marks the oldest copy sold once and records an unmatched custom line", async () => {
    const id = `sale-stock-${Date.now()}`;
    await sql(
      `insert into stock_items (
        id, name, prefix, category, status, qty, condition, finish, set_name, collector_number, barcode, scan_code,
        buy_market, cost_paid, current_market, intake_at, variant_id
      ) values ($1,'Test Sale Card','MTG','single','in_stock',1,'NM','Normal','Innistrad','78','CW-MTG-999001-NORMAL','19900059',10,4,15,now(),'MTG-999001-NORMAL')`,
      [id],
    );
    const sold = line({ lineId: `gid://shopify/LineItem/${id}`, title: "Test Sale Card" });
    const custom = line({
      lineId: `gid://shopify/LineItem/custom-${id}`,
      title: "Custom sale",
      sku: "",
      barcodes: [],
      unitPrice: 9,
    });
    await applyShopifySaleLines([sold, custom]);
    await applyShopifySaleLines([sold, custom]);
    const rows = await listStock();
    const item = rows.find((row) => row.id === id);
    expect(item?.status).toBe("sold");
    expect(item?.soldPrice).toBe(15.67);
    expect(item?.saleOrderName).toBe("#1008");
    const sales = await sql<{ n: string }>("select count(*)::text as n from tcg_sales where stock_id = $1", [id]);
    expect(sales[0]?.n).toBe("1");
    const unmatched = await sql<{ note: string }>(
      "select note from shopify_sale_lines where line_id = $1",
      [custom.lineId],
    );
    expect(unmatched[0]?.note).toBe("not a Citadel item");
  });

  it("restocks only when Shopify restocked the line", async () => {
    const id = `refund-stock-${Date.now()}`;
    await sql(
      `insert into stock_items (
        id, name, prefix, category, status, qty, condition, finish, set_name, collector_number, barcode, scan_code,
        buy_market, cost_paid, current_market, intake_at, variant_id
      ) values ($1,'Test Refund Card','MTG','single','in_stock',1,'NM','Normal','Innistrad','78','CW-MTG-999001-NORMAL','19900059',10,4,15,now(),'MTG-999001-NORMAL')`,
      [id],
    );
    const sold = line({ orderId: `order-${id}`, lineId: `line-${id}`, title: "Test Refund Card" });
    await applyShopifySaleLines([sold]);
    await applyShopifySaleLines([{ ...sold, cancelled: true, restockedQuantity: 0 }]);
    expect((await listStock()).find((row) => row.id === id)?.status).toBe("sold");
    await applyShopifySaleLines([{ ...sold, cancelled: true, restockedQuantity: 1 }]);
    expect((await listStock()).find((row) => row.id === id)?.status).toBe("in_stock");
  });
});
