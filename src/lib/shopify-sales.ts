import { skuForStockItem } from "./catalog-ids";
import { sql } from "./db";
import { realizedProfit } from "./inventory-aging";
import { shopifyGrantedScopes, shopifyGraphql, shopifyMode } from "./shopify";
import { listStock, type StockItem } from "./stock-store";

export const SALES_BACKFILL_START = "2026-12-31";
export const SALES_ORDER_QUERY = "created_at:>=2026-12-31";

export type ShopifySaleLine = {
  orderId: string;
  orderName: string;
  lineId: string;
  soldAt: string;
  title: string;
  sku: string;
  barcodes: string[];
  quantity: number;
  unitPrice: number;
  cancelled: boolean;
  financialStatus: string;
  restockedQuantity: number;
};

export type SalesSyncReport = {
  lastOrderName: string | null;
  lastOrderId: string | null;
  lastSyncedAt: string | null;
  matched: Array<{ orderName: string; title: string; quantity: number; unitPrice: number; stockIds: string[] }>;
  unmatched: Array<{ orderName: string; title: string; quantity: number; note: string }>;
  lastError: string | null;
  grantedScopes: string[];
};

type SaleLineRow = {
  order_id: string;
  line_id: string;
  order_name: string;
  status: string;
  stock_ids: string[] | string;
  title: string;
  quantity: number;
  unit_price: string | number;
};

const ORDERS_QUERY = `query CitadelSalesOrders($first: Int!, $after: String, $query: String!) {
  orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      name
      createdAt
      cancelledAt
      displayFinancialStatus
      lineItems(first: 50) {
        nodes {
          id
          name
          sku
          quantity
          discountedUnitPriceSet { shopMoney { amount } }
          variant { sku barcodes(first: 10) { nodes { value } } }
        }
      }
      refunds {
        refundLineItems(first: 50) {
          nodes { quantity restocked lineItem { id } }
        }
      }
    }
  }
}`;

export function lineMatchesStock(line: Pick<ShopifySaleLine, "sku" | "barcodes">, item: StockItem): boolean {
  const sku = (line.sku || "").trim().toUpperCase();
  const itemSku = skuForStockItem(item).toUpperCase();
  if (sku && itemSku && sku === itemSku) return true;
  const codes = new Set(
    [item.scanCode, item.barcode, ...(item.scanAliases ?? [])].map((value) => value.trim()).filter(Boolean),
  );
  return line.barcodes.some((code) => codes.has(code.trim()));
}

export function fifoRows(stock: StockItem[], line: Pick<ShopifySaleLine, "sku" | "barcodes">): StockItem[] {
  return stock
    .filter((item) => item.status === "in_stock" && item.qty > 0 && lineMatchesStock(line, item))
    .sort((a, b) => a.intakeAt.localeCompare(b.intakeAt) || a.id.localeCompare(b.id));
}

function parseIds(value: string[] | string): string[] {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value) as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function recordLine(line: ShopifySaleLine, status: string, stockIds: string[], note: string | null): Promise<void> {
  await sql(
    `insert into shopify_sale_lines (
      order_id, line_id, order_name, sold_at, sku, barcode, title, quantity, unit_price, status, stock_ids, note
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)
    on conflict (order_id, line_id) do update set
      status = excluded.status,
      stock_ids = excluded.stock_ids,
      note = excluded.note`,
    [
      line.orderId,
      line.lineId,
      line.orderName,
      line.soldAt,
      line.sku || null,
      line.barcodes[0] ?? null,
      line.title,
      line.quantity,
      line.unitPrice,
      status,
      JSON.stringify(stockIds),
      note,
    ],
  );
}

async function sellUnit(item: StockItem, line: ShopifySaleLine): Promise<string> {
  if (item.qty > 1) {
    const soldId = `${item.id}-sold-${line.lineId.split("/").pop()}`;
    await sql("update stock_items set qty = qty - 1 where id = $1 and qty > 1", [item.id]);
    await sql(
      `insert into stock_items (
        id, name, prefix, category, status, qty, condition, finish, set_name, collector_number, barcode, scan_code,
        buy_market, cost_paid, current_market, intake_at, sold_at, sold_price, source_buy_id, source_quote_number,
        source_type, payout_type, bought_at, logged_by, image_url, last_priced_at, source_line_key, variant_id,
        shopify_product_id, shopify_variant_id, shopify_inventory_item_id, sale_order_name, sale_line_id
      )
      select $2, name, prefix, category, 'sold', 1, condition, finish, set_name, collector_number, barcode, scan_code,
        buy_market, cost_paid, current_market, intake_at, $3, $4, source_buy_id, source_quote_number,
        source_type, payout_type, bought_at, logged_by, image_url, last_priced_at, source_line_key, variant_id,
        shopify_product_id, shopify_variant_id, shopify_inventory_item_id, $5, $6
      from stock_items where id = $1
      on conflict (id) do nothing`,
      [item.id, soldId, line.soldAt, line.unitPrice, line.orderName, line.lineId],
    );
    item.qty -= 1;
    await sql(
      "insert into tcg_sales (id, stock_id, sold_at, sale_price, cost, profit, payload) values ($1,$2,$3,$4,$5,$6,$7::jsonb) on conflict (id) do nothing",
      [
        `SHOP-${line.lineId}-${soldId}`,
        soldId,
        line.soldAt,
        line.unitPrice,
        item.costPaid,
        realizedProfit(line.unitPrice, item.costPaid),
        JSON.stringify({ source: "shopify", orderName: line.orderName, orderId: line.orderId, lineId: line.lineId }),
      ],
    );
    return soldId;
  }

  await sql(
    `update stock_items
     set status = 'sold', qty = 1, sold_at = $2, sold_price = $3, sale_order_name = $4, sale_line_id = $5
     where id = $1 and status = 'in_stock'`,
    [item.id, line.soldAt, line.unitPrice, line.orderName, line.lineId],
  );
  await sql(
    "insert into tcg_sales (id, stock_id, sold_at, sale_price, cost, profit, payload) values ($1,$2,$3,$4,$5,$6,$7::jsonb) on conflict (id) do nothing",
    [
      `SHOP-${line.lineId}-${item.id}`,
      item.id,
      line.soldAt,
      line.unitPrice,
      item.costPaid,
      realizedProfit(line.unitPrice, item.costPaid),
      JSON.stringify({ source: "shopify", orderName: line.orderName, orderId: line.orderId, lineId: line.lineId }),
    ],
  );
  item.status = "sold";
  item.qty = 0;
  return item.id;
}

async function restockLine(row: SaleLineRow): Promise<void> {
  const ids = parseIds(row.stock_ids);
  for (const id of ids) {
    await sql(
      `update stock_items
       set status = 'in_stock', sold_at = null, sold_price = null, sale_order_name = null, sale_line_id = null
       where id = $1 and sale_line_id = $2`,
      [id, row.line_id],
    );
    await sql("delete from tcg_sales where stock_id = $1 and id like $2", [id, `SHOP-${row.line_id}-%`]);
  }
  await sql("update shopify_sale_lines set status = 'refunded' where order_id = $1 and line_id = $2", [row.order_id, row.line_id]);
}

export async function applyShopifySaleLines(lines: ShopifySaleLine[], stock?: StockItem[]): Promise<SalesSyncReport> {
  const rows = stock ?? (await listStock());
  const existing = await sql<SaleLineRow>("select order_id, line_id, order_name, status, stock_ids, title, quantity, unit_price from shopify_sale_lines");
  const seen = new Map(existing.map((row) => [`${row.order_id}|${row.line_id}`, row]));

  for (const line of lines) {
    const key = `${line.orderId}|${line.lineId}`;
    const prior = seen.get(key);
    const shouldRestock = line.restockedQuantity > 0 && (line.cancelled || line.restockedQuantity > 0);
    if (prior?.status === "matched" && line.restockedQuantity > 0) {
      await restockLine(prior);
      continue;
    }
    if (prior) continue;
    if (line.restockedQuantity >= line.quantity && line.quantity > 0) {
      await recordLine(line, "refunded", [], "Shopify restocked this line.");
      continue;
    }
    if (line.cancelled && line.restockedQuantity <= 0) {
      await recordLine(line, "cancelled", [], "Order cancelled without a Shopify restock.");
      continue;
    }
    if (!line.sku && line.barcodes.length === 0) {
      await recordLine(line, "unmatched", [], "not a Citadel item");
      continue;
    }
    const candidates = fifoRows(rows, line);
    const available = candidates.reduce((sum, item) => sum + item.qty, 0);
    if (!candidates.length || available <= 0) {
      await recordLine(line, "unmatched", [], "not a Citadel item");
      continue;
    }
    const stockIds: string[] = [];
    let remaining = Math.max(0, line.quantity - line.restockedQuantity);
    for (const item of candidates) {
      while (remaining > 0 && item.status === "in_stock" && item.qty > 0) {
        stockIds.push(await sellUnit(item, line));
        remaining -= 1;
      }
      if (remaining <= 0) break;
    }
    if (!stockIds.length) {
      await recordLine(line, "unmatched", [], "not a Citadel item");
      continue;
    }
    await recordLine(
      line,
      remaining > 0 ? "partial" : "matched",
      stockIds,
      remaining > 0 ? `Matched ${stockIds.length} of ${line.quantity}.` : null,
    );
    void shouldRestock;
  }

  return readSalesSyncReport();
}

export async function readSalesSyncReport(): Promise<SalesSyncReport> {
  const [state, lines] = await Promise.all([
    sql<{ last_order_name: string | null; last_order_id: string | null; last_synced_at: string | Date | null; last_error: string | null }>(
      "select last_order_name, last_order_id, last_synced_at, last_error from shopify_sales_sync where id = 'latest'",
    ).catch(() => []),
    sql<SaleLineRow & { sold_at: string | Date }>(
      "select order_id, line_id, order_name, status, stock_ids, title, quantity, unit_price, sold_at from shopify_sale_lines order by sold_at desc",
    ).catch(() => []),
  ]);
  return {
    lastOrderName: state[0]?.last_order_name ?? null,
    lastOrderId: state[0]?.last_order_id ?? null,
    lastSyncedAt: state[0]?.last_synced_at ? new Date(state[0].last_synced_at).toISOString() : null,
    lastError: state[0]?.last_error ?? null,
    grantedScopes: shopifyGrantedScopes(),
    matched: lines
      .filter((line) => line.status === "matched" || line.status === "partial")
      .map((line) => ({
        orderName: line.order_name,
        title: line.title,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unit_price),
        stockIds: parseIds(line.stock_ids),
      })),
    unmatched: lines
      .filter((line) => line.status === "unmatched")
      .map((line) => ({
        orderName: line.order_name,
        title: line.title,
        quantity: Number(line.quantity),
        note: "not a Citadel item",
      })),
  };
}

function financialStatusOpen(status: string): boolean {
  return ["PAID", "PARTIALLY_PAID", "AUTHORIZED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(status);
}

export async function fetchShopifySaleLines(since = SALES_BACKFILL_START): Promise<ShopifySaleLine[]> {
  const lines: ShopifySaleLine[] = [];
  let after: string | null = null;
  for (let page = 0; page < 10; page += 1) {
    const json = (await shopifyGraphql(ORDERS_QUERY, {
      first: 50,
      after,
      query: since === SALES_BACKFILL_START ? SALES_ORDER_QUERY : `created_at:>=${since}`,
    })) as {
      data?: {
        orders?: {
          pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
          nodes?: Array<{
            id: string;
            name: string;
            createdAt: string;
            cancelledAt: string | null;
            displayFinancialStatus: string;
            lineItems?: { nodes?: Array<{
              id: string;
              name: string;
              sku: string | null;
              quantity: number;
              discountedUnitPriceSet?: { shopMoney?: { amount?: string } };
              variant?: { sku?: string | null; barcodes?: { nodes?: Array<{ value?: string }> } } | null;
            }> };
            refunds?: Array<{ refundLineItems?: { nodes?: Array<{ quantity?: number; restocked?: boolean; lineItem?: { id?: string } }> } }>;
          }>;
        };
      };
    };
    for (const order of json.data?.orders?.nodes ?? []) {
      if (!order.cancelledAt && !financialStatusOpen(order.displayFinancialStatus)) continue;
      const restocked = new Map<string, number>();
      for (const refund of order.refunds ?? []) {
        for (const item of refund.refundLineItems?.nodes ?? []) {
          if (!item.restocked || !item.lineItem?.id) continue;
          restocked.set(item.lineItem.id, (restocked.get(item.lineItem.id) ?? 0) + Number(item.quantity ?? 0));
        }
      }
      for (const item of order.lineItems?.nodes ?? []) {
        const barcodes = (item.variant?.barcodes?.nodes ?? []).map((node) => node.value ?? "").filter(Boolean);
        lines.push({
          orderId: order.id,
          orderName: order.name,
          lineId: item.id,
          soldAt: order.createdAt,
          title: item.name,
          sku: item.sku || item.variant?.sku || "",
          barcodes,
          quantity: Number(item.quantity) || 0,
          unitPrice: Number(item.discountedUnitPriceSet?.shopMoney?.amount ?? 0),
          cancelled: Boolean(order.cancelledAt),
          financialStatus: order.displayFinancialStatus,
          restockedQuantity: restocked.get(item.id) ?? 0,
        });
      }
    }
    if (!json.data?.orders?.pageInfo?.hasNextPage) break;
    after = json.data.orders.pageInfo.endCursor ?? null;
    if (!after) break;
  }
  return lines;
}

async function readGrantedScopes(): Promise<string[]> {
  const minted = shopifyGrantedScopes();
  try {
    const json = (await shopifyGraphql(
      "query CitadelGrantedScopes { currentAppInstallation { accessScopes { handle } } }",
      {},
    )) as { data?: { currentAppInstallation?: { accessScopes?: Array<{ handle?: string }> } } };
    const handles = (json.data?.currentAppInstallation?.accessScopes ?? []).map((scope) => scope.handle ?? "").filter(Boolean);
    return handles.length ? handles : minted;
  } catch {
    return minted;
  }
}

const syncLock = globalThis as unknown as { citadelSalesSyncRunning?: boolean };

async function saveSalesState(input: {
  lastOrderName: string | null;
  lastOrderId: string | null;
  unmatched: SalesSyncReport["unmatched"];
  lastError: string | null;
  cursor: number;
}): Promise<void> {
  await sql(
    `insert into shopify_sales_sync (id, last_order_name, last_order_id, last_synced_at, unmatched, last_error, cursor_line, lease_until)
     values ('latest', $1, $2, now(), $3::jsonb, $4, $5, null)
     on conflict (id) do update set
       last_order_name = excluded.last_order_name,
       last_order_id = excluded.last_order_id,
       last_synced_at = excluded.last_synced_at,
       unmatched = excluded.unmatched,
       last_error = excluded.last_error,
       cursor_line = excluded.cursor_line,
       lease_until = null`,
    [input.lastOrderName, input.lastOrderId, JSON.stringify(input.unmatched), input.lastError, input.cursor],
  );
}

export function salesSyncFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Sales sync failed";
  if (/access denied|not approved|read_orders|permission/i.test(message)) {
    return "Shopify token lacks read_orders. The app version with read_orders is released in the Dev Dashboard; the store may need to approve the updated app permissions in Shopify Admin → Settings → Apps.";
  }
  return message;
}

export async function syncShopifySales(): Promise<SalesSyncReport> {
  if (syncLock.citadelSalesSyncRunning) return readSalesSyncReport();
  syncLock.citadelSalesSyncRunning = true;
  try {
    if (shopifyMode() !== "live") {
      await saveSalesState({
        lastOrderName: null,
        lastOrderId: null,
        unmatched: [],
        lastError: "Shopify credentials are not configured on this server.",
        cursor: 0,
      }).catch(() => undefined);
      return readSalesSyncReport();
    }
    const claimed = await sql<{ cursor_line: number }>(
      `insert into shopify_sales_sync (id, cursor_line, lease_until)
       values ('latest', 0, now() + interval '30 seconds')
       on conflict (id) do update set lease_until = now() + interval '30 seconds'
       where shopify_sales_sync.lease_until is null or shopify_sales_sync.lease_until < now()
       returning cursor_line`,
    );
    if (!claimed[0]) return readSalesSyncReport();
    const lines = await fetchShopifySaleLines();
    const scopes = await readGrantedScopes();
    let cursor = Number(claimed[0].cursor_line ?? 0);
    const deadline = Date.now() + 10000;
    while (cursor < lines.length && Date.now() < deadline) {
      const chunk = lines.slice(cursor, cursor + 8);
      await applyShopifySaleLines(chunk);
      cursor += chunk.length;
    }
    const done = cursor >= lines.length;
    const report = await readSalesSyncReport();
    const last = [...lines].sort((a, b) => a.soldAt.localeCompare(b.soldAt)).at(-1);
    await saveSalesState({
      lastOrderName: done ? last?.orderName ?? null : report.lastOrderName,
      lastOrderId: done ? last?.orderId ?? null : report.lastOrderId,
      unmatched: report.unmatched,
      lastError: lines.length === 0 ? "Shopify returned no orders on or after Dec 31, 2026." : null,
      cursor: done ? 0 : cursor,
    });
    console.error(`sales-sync: applied through ${cursor} of ${lines.length} lines; scopes ${scopes.join(",") || "unknown"}`);
    return { ...(await readSalesSyncReport()), grantedScopes: scopes };
  } catch (error) {
    const message = salesSyncFailureMessage(error);
    console.error(`sales-sync: ${message}`);
    const previous = await readSalesSyncReport().catch(() => null);
    await saveSalesState({
      lastOrderName: previous?.lastOrderName ?? null,
      lastOrderId: previous?.lastOrderId ?? null,
      unmatched: previous?.unmatched ?? [],
      lastError: message,
      cursor: 0,
    }).catch(() => undefined);
    return readSalesSyncReport();
  } finally {
    syncLock.citadelSalesSyncRunning = false;
  }
}
