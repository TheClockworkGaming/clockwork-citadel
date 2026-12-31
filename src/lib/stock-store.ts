import { barcodeFor, tcgplayerIdFromStock, tcgplayerImageUrl, variantIdFromBarcode } from "./catalog-ids";
import { backfillScanCodes, resolveScanCode, scanCodeForPrinting } from "./scan-code";
import { sql } from "./db";
import { listAllBuys } from "./store";
import { stockFromBuyLine, type StockIntakeInput, type StockSourceType } from "./stock-intake";
import type { CsvStockRow } from "./inventory-csv";
import type { PayoutMode } from "./types";

export type StockStatus = "in_stock" | "tcgplayer" | "sold" | "pulled";

export type StockItem = {
  id: string;
  name: string;
  prefix: string;
  category: string;
  status: StockStatus;
  qty: number;
  condition: string;
  finish: string;
  setName: string;
  number: string;
  barcode: string;
  scanCode: string;
  scanAliases?: string[];
  buyMarket: number;
  costPaid: number;
  currentMarket: number;
  intakeAt: string;
  soldAt: string | null;
  soldPrice: number | null;
  saleOrderName?: string | null;
  sourceBuyId: string | null;
  sourceQuoteNumber: string | null;
  sourceType: StockSourceType;
  payoutType: PayoutMode;
  boughtAt: string;
  loggedBy: string;
  imageUrl: string;
  lastPricedAt: string | null;
  sourceLineKey: string | null;
  shopifyProductId: string | null;
  shopifyVariantId: string | null;
  shopifyInventoryItemId: string | null;
  listedAt: string | null;
  pulledAt: string | null;
  pullBatchId: string | null;
  variantId: string | null;
};

type StockRow = {
  id: string;
  name: string;
  prefix: string;
  category: string;
  status: StockStatus;
  qty: number;
  condition: string;
  finish: string;
  set_name: string;
  collector_number: string;
  barcode: string;
  scan_code: string | null;
  buy_market: string | number;
  cost_paid: string | number;
  current_market: string | number;
  intake_at: string | Date;
  sold_at: string | Date | null;
  sold_price: string | number | null;
  sale_order_name?: string | null;
  source_buy_id: string | null;
  source_quote_number: string | null;
  source_type: string | null;
  payout_type: string | null;
  bought_at: string | Date | null;
  logged_by: string | null;
  image_url: string | null;
  last_priced_at: string | Date | null;
  source_line_key: string | null;
  shopify_product_id: string | null;
  shopify_variant_id: string | null;
  shopify_inventory_item_id: string | null;
  listed_at: string | Date | null;
  pulled_at: string | Date | null;
  pull_batch_id: string | null;
  variant_id: string | null;
};

function asSourceType(value: string | null | undefined): StockSourceType {
  if (value === "quote" || value === "receiving" || value === "import" || value === "quick_buy") return value;
  return "quick_buy";
}

function toItem(row: StockRow): StockItem {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    category: row.category,
    status: row.status,
    qty: Number(row.qty),
    condition: row.condition,
    finish: row.finish,
    setName: row.set_name,
    number: row.collector_number,
    barcode: row.barcode,
    scanCode: row.scan_code ?? "",
    buyMarket: Number(row.buy_market),
    costPaid: Number(row.cost_paid),
    currentMarket: Number(row.current_market),
    intakeAt: new Date(row.intake_at).toISOString(),
    soldAt: row.sold_at ? new Date(row.sold_at).toISOString() : null,
    soldPrice: row.sold_price == null ? null : Number(row.sold_price),
    saleOrderName: row.sale_order_name ?? null,
    sourceBuyId: row.source_buy_id,
    sourceQuoteNumber: row.source_quote_number,
    sourceType: asSourceType(row.source_type),
    payoutType: row.payout_type === "credit" ? "credit" : "cash",
    boughtAt: new Date(row.bought_at ?? row.intake_at).toISOString(),
    loggedBy: row.logged_by ?? "",
    imageUrl: row.image_url ?? "",
    lastPricedAt: row.last_priced_at ? new Date(row.last_priced_at).toISOString() : null,
    sourceLineKey: row.source_line_key,
    shopifyProductId: row.shopify_product_id,
    shopifyVariantId: row.shopify_variant_id,
    shopifyInventoryItemId: row.shopify_inventory_item_id,
    listedAt: row.listed_at ? new Date(row.listed_at).toISOString() : null,
    pulledAt: row.pulled_at ? new Date(row.pulled_at).toISOString() : null,
    pullBatchId: row.pull_batch_id,
    variantId: row.variant_id,
  };
}

export async function backfillMissingStockImages(): Promise<number> {
  const rows = await sql<{
    id: string;
    prefix: string;
    variant_id: string | null;
    barcode: string;
    source_line_key: string | null;
    source_buy_id: string | null;
    customer_name: string | null;
  }>(
    `select stock_items.id, stock_items.prefix, stock_items.variant_id, stock_items.barcode, stock_items.source_line_key, stock_items.source_buy_id, buys.customer_name
     from stock_items
     left join buys on buys.id = stock_items.source_buy_id
     where stock_items.image_url is null or stock_items.image_url = ''`,
  );
  let updated = 0;
  for (const row of rows) {
    if ((row.customer_name ?? "").trim().toUpperCase().startsWith("TAXXIS TEST")) continue;
    const imageUrl = tcgplayerImageUrl(tcgplayerIdFromStock({ prefix: row.prefix, variantId: row.variant_id, barcode: row.barcode, sourceLineKey: row.source_line_key }));
    if (!imageUrl) continue;
    await sql("update stock_items set image_url = $2 where id = $1 and (image_url is null or image_url = '')", [row.id, imageUrl]);
    updated += 1;
  }
  return updated;
}

async function withAliases(items: StockItem[]): Promise<StockItem[]> {
  const { aliasesForScanCode } = await import("./scan-code");
  const cache = new Map<string, string[]>();
  for (const item of items) {
    if (!item.scanCode) continue;
    if (!cache.has(item.scanCode)) cache.set(item.scanCode, await aliasesForScanCode(item.scanCode));
    item.scanAliases = cache.get(item.scanCode) ?? [];
  }
  return items;
}

export async function listStock(): Promise<StockItem[]> {
  await backfillScanCodes().catch(() => 0);
  await backfillMissingStockImages().catch(() => 0);
  const rows = await sql<StockRow>("select * from stock_items order by intake_at desc");
  return withAliases(rows.map(toItem));
}

export async function listStockByBuy(buyId: string): Promise<StockItem[]> {
  await backfillScanCodes().catch(() => 0);
  const rows = await sql<StockRow>("select * from stock_items where source_buy_id = $1 order by intake_at desc", [buyId]);
  return rows.map(toItem);
}

export async function listStockByQuote(quoteNumber: string): Promise<StockItem[]> {
  const rows = await sql<StockRow>(
    "select * from stock_items where source_quote_number = $1 and status <> 'sold' order by intake_at desc",
    [quoteNumber],
  );
  return rows.map(toItem);
}

export async function getCopyCounts(): Promise<Record<string, number>> {
  const rows = await sql<{ variant_id: string | null; barcode: string; qty: number }>(
    `select variant_id, barcode, qty from stock_items
     where status = 'in_stock' and category = 'single'`,
  );
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const key = row.variant_id || variantIdFromBarcode(row.barcode);
    if (!key) continue;
    counts[key] = (counts[key] ?? 0) + Number(row.qty);
  }
  return counts;
}

export async function remainingAvailableQty(item: Pick<StockItem, "barcode" | "name" | "finish" | "condition" | "shopifyProductId" | "variantId" | "setName" | "number">): Promise<number> {
  const productId = item.shopifyProductId ?? "";
  const barcode = item.barcode ?? "";
  const variantId = item.variantId ?? "";
  if (productId || barcode || variantId) {
    const rows = await sql<{ n: string }>(
      `select coalesce(sum(qty), 0)::text as n from stock_items
       where status = 'in_stock'
         and (
           ($1 <> '' and shopify_product_id = $1)
           or ($2 <> '' and barcode = $2)
           or ($3 <> '' and variant_id = $3 and condition = $4)
         )`,
      [productId, barcode, variantId, item.condition],
    );
    return Number(rows[0]?.n ?? 0);
  }
  const rows = await sql<{ n: string }>(
    `select coalesce(sum(qty), 0)::text as n from stock_items
     where status = 'in_stock'
       and lower(name) = lower($1)
       and lower(set_name) = lower($2)
       and collector_number = $3
       and lower(finish) = lower($4)
       and condition = $5`,
    [item.name, item.setName ?? "", item.number ?? "", item.finish, item.condition],
  );
  return Number(rows[0]?.n ?? 0);
}

export async function getStock(id: string): Promise<StockItem | null> {
  await backfillScanCodes().catch(() => 0);
  const rows = await sql<StockRow>("select * from stock_items where id = $1", [id]);
  return rows[0] ? toItem(rows[0]) : null;
}

const backfillState = globalThis as unknown as { citadelStockBackfill?: Promise<void> };

export async function ensureLegacyStockBackfill(): Promise<void> {
  backfillState.citadelStockBackfill ??= (async () => {
    const done = await sql<{ value: unknown }>("select value from settings where key = $1", ["stock_backfill_v1"]);
    if (done[0]) return;
    await backfillFromBuys();
    await sql(
      `insert into settings (key, value) values ($1, $2::jsonb)
       on conflict (key) do update set value = excluded.value`,
      ["stock_backfill_v1", JSON.stringify(true)],
    );
  })().catch((error: unknown) => {
    backfillState.citadelStockBackfill = undefined;
    throw error;
  });
  await backfillState.citadelStockBackfill;
}

export async function backfillFromBuys(): Promise<void> {
  const buys = await listAllBuys();
  const existing = await sql<{ source_buy_id: string | null; source_line_key: string | null }>(
    "select source_buy_id, source_line_key from stock_items where source_buy_id is not null",
  );
  const deleted = await sql<{ source_buy_id: string; source_line_key: string }>(
    "select source_buy_id, source_line_key from stock_deletions",
  );
  const deletedKeys = new Set(deleted.map((row) => `${row.source_buy_id}::${row.source_line_key}`));
  for (const buy of buys) {
    const rowsForBuy = existing.filter((row) => row.source_buy_id === buy.id);
    const keyed = new Set(rowsForBuy.map((row) => row.source_line_key).filter((key): key is string => Boolean(key)));
    let unkeyed = rowsForBuy.filter((row) => !row.source_line_key).length;
    if (rowsForBuy.length) {
      for (const [index, line] of buy.lines.entries()) {
        const input = stockFromBuyLine(buy, line, index);
        await sql(
          `update stock_items set
             source_line_key = coalesce(source_line_key, $3),
             source_type = case when source_type is null or source_type = '' or source_type = 'quick_buy' then $4 else source_type end,
             source_quote_number = coalesce(source_quote_number, $5),
             payout_type = coalesce(nullif(payout_type, ''), $6),
             image_url = case when image_url is null or image_url = '' then $7 else image_url end,
             bought_at = coalesce(bought_at, intake_at)
           where source_buy_id = $1 and (source_line_key = $3 or source_line_key is null)
             and name = $2`,
          [buy.id, input.name.slice(0, 160), input.sourceLineKey ?? "", input.sourceType ?? "quick_buy", input.sourceQuoteNumber ?? null, input.payoutType ?? "cash", input.imageUrl ?? ""],
        );
      }
    }
    if (unkeyed >= buy.lines.length && keyed.size === 0) continue;
    for (const [index, line] of buy.lines.entries()) {
      const input = stockFromBuyLine(buy, line, index);
      const lineKey = input.sourceLineKey ?? "";
      if (deletedKeys.has(`${buy.id}::${lineKey}`) || deletedKeys.has(`${buy.id}::${line.id}`)) continue;
      if (keyed.has(lineKey)) continue;
      if (unkeyed > 0) {
        unkeyed -= 1;
        continue;
      }
      await insertStock(input);
      keyed.add(lineKey);
    }
  }
}

export async function recordBuyIntoStock(
  buy: Parameters<typeof stockFromBuyLine>[0],
  options: { quoteNumber?: string | null; loggedBy?: string; sourceType?: StockSourceType } = {},
): Promise<StockItem[]> {
  const saved: StockItem[] = [];
  for (const [index, line] of buy.lines.entries()) {
    const input = stockFromBuyLine(buy, line, index, options);
    const existing = await sql<StockRow>(
      "select * from stock_items where source_buy_id = $1 and source_line_key = $2 limit 1",
      [buy.id, input.sourceLineKey ?? ""],
    );
    if (existing[0]) {
      saved.push(toItem(existing[0]));
      continue;
    }
    saved.push(await insertStock(input));
  }
  return saved;
}

export async function insertStock(input: StockIntakeInput): Promise<StockItem> {
  const id = `STK-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const intakeAt = input.intakeAt ?? new Date().toISOString();
  const barcode = input.barcode?.trim() || barcodeFor(input.prefix || "UNK", input.variantId || id, input.finish || "Normal", id);
  const scanCode = await scanCodeForPrinting({
    prefix: input.prefix,
    variantId: input.variantId,
    barcode,
    finish: input.finish,
    condition: input.condition,
  });
  await sql(
    `insert into stock_items (
      id, name, prefix, category, status, qty, condition, finish, set_name, collector_number, barcode, scan_code,
      buy_market, cost_paid, current_market, intake_at, source_buy_id, source_quote_number, source_type,
      payout_type, bought_at, logged_by, image_url, last_priced_at, source_line_key, variant_id
    ) values ($1,$2,$3,$4,'in_stock',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
    [
      id,
      input.name.slice(0, 160),
      input.prefix,
      input.category,
      input.qty,
      input.condition,
      input.finish,
      input.setName,
      input.number,
      barcode,
      scanCode,
      input.buyMarket,
      input.costPaid,
      input.currentMarket,
      intakeAt,
      input.sourceBuyId ?? null,
      input.sourceQuoteNumber ?? null,
      input.sourceType ?? "import",
      input.payoutType ?? "cash",
      input.boughtAt ?? intakeAt,
      input.loggedBy ?? "",
      input.imageUrl ?? "",
      intakeAt,
      input.sourceLineKey ?? null,
      input.variantId ?? null,
    ],
  );
  const rows = await sql<StockRow>("select * from stock_items where id = $1", [id]);
  return toItem(rows[0]);
}

export async function citadelAvailableQty(input: { barcode?: string; name: string; finish: string; condition: string }): Promise<number> {
  const code = input.barcode ? await resolveScanCode(input.barcode) : "";
  const rows = await sql<{ n: string }>(
    `select coalesce(sum(qty), 0)::text as n from stock_items
     where status = 'in_stock'
       and (
         ($1 <> '' and (barcode = $1 or scan_code = $1 or scan_code = $5))
         or ($1 = '' and lower(name) = lower($2) and lower(finish) = lower($3) and condition = $4)
       )`,
    [input.barcode ?? "", input.name, input.finish, input.condition, code],
  );
  return Number(rows[0]?.n ?? 0);
}

export async function attachShopifyIds(input: {
  sourceBuyId: string;
  sourceLineKey: string;
  productId?: string;
  variantId?: string;
  inventoryItemId?: string;
}): Promise<void> {
  await sql(
    `update stock_items set
      shopify_product_id = coalesce($3, shopify_product_id),
      shopify_variant_id = coalesce($4, shopify_variant_id),
      shopify_inventory_item_id = coalesce($5, shopify_inventory_item_id),
      listed_at = coalesce(listed_at, now())
     where source_buy_id = $1 and source_line_key = $2`,
    [input.sourceBuyId, input.sourceLineKey, input.productId ?? null, input.variantId ?? null, input.inventoryItemId ?? null],
  );
}

export async function markStockPulled(ids: string[], batchId: string): Promise<void> {
  for (const id of ids) {
    await sql(
      `update stock_items set status = 'pulled', pulled_at = now(), pull_batch_id = $2 where id = $1`,
      [id, batchId],
    );
  }
}

export async function updateStockStatus(id: string, status: StockStatus, soldPrice?: number): Promise<void> {
  await sql(
    `update stock_items set status = $2, sold_at = case when $2 = 'sold' then now() else null end,
      sold_price = case when $2 = 'sold' then $3 else sold_price end where id = $1`,
    [id, status, soldPrice ?? null],
  );
}

export async function updateStockItem(
  id: string,
  patch: {
    condition?: string;
    finish?: string;
    qty?: number;
    costPaid?: number;
    payoutType?: PayoutMode;
    name?: string;
    setName?: string;
    number?: string;
    prefix?: string;
    buyMarket?: number;
    currentMarket?: number;
    imageUrl?: string;
    barcode?: string;
  },
): Promise<StockItem | null> {
  const current = await getStock(id);
  if (!current) return null;
  await sql(
    `update stock_items set
      condition = $2, finish = $3, qty = $4, cost_paid = $5, payout_type = $6,
      name = $7, set_name = $8, collector_number = $9, prefix = $10,
      buy_market = $11, current_market = $12, image_url = $13, barcode = $14
     where id = $1`,
    [
      id,
      patch.condition ?? current.condition,
      patch.finish ?? current.finish,
      patch.qty ?? current.qty,
      patch.costPaid ?? current.costPaid,
      patch.payoutType ?? current.payoutType,
      (patch.name ?? current.name).slice(0, 160),
      patch.setName ?? current.setName,
      patch.number ?? current.number,
      patch.prefix ?? current.prefix,
      patch.buyMarket ?? current.buyMarket,
      patch.currentMarket ?? current.currentMarket,
      patch.imageUrl ?? current.imageUrl,
      patch.barcode ?? current.barcode,
    ],
  );
  return getStock(id);
}

export async function deleteStockItem(id: string): Promise<boolean> {
  const current = await getStock(id);
  if (!current) return false;
  if (current.sourceBuyId) {
    await sql(
      `insert into stock_deletions (source_buy_id, source_line_key) values ($1, $2)
       on conflict (source_buy_id, source_line_key) do nothing`,
      [current.sourceBuyId, current.sourceLineKey || current.id],
    );
  }
  await sql("delete from stock_items where id = $1", [id]);
  const gone = await getStock(id);
  return !gone;
}

export async function refreshStockMarket(input: {
  name: string;
  setName?: string;
  number?: string;
  finish?: string;
  condition?: string;
  market: number;
}): Promise<number> {
  const rows = await sql<{ id: string }>(
    `update stock_items
     set current_market = $1, last_priced_at = now()
     where status <> 'sold'
       and lower(name) = lower($2)
       and ($3 = '' or lower(set_name) = lower($3))
       and ($4 = '' or collector_number = $4)
       and ($5 = '' or lower(finish) = lower($5))
       and ($6 = '' or condition = $6)
     returning id`,
    [input.market, input.name, input.setName ?? "", input.number ?? "", input.finish ?? "", input.condition ?? ""],
  );
  return rows.length;
}

export async function replaceOrMergeStock(rows: CsvStockRow[], mode: "merge" | "replace"): Promise<void> {
  if (mode === "replace") await sql("delete from stock_items");
  for (const row of rows) {
    if (mode === "merge" && row.barcode) {
      const found = await sql<StockRow>("select * from stock_items where barcode = $1 and status <> 'sold' limit 1", [row.barcode]);
      if (found[0]) {
        await sql("update stock_items set qty = qty + $2 where id = $1", [found[0].id, row.qty]);
        continue;
      }
    }
    const item = await insertStock({ ...row, sourceType: "import" });
    if (row.status === "tcgplayer" || row.status === "sold") {
      await updateStockStatus(item.id, row.status, row.currentMarket);
    }
  }
}

export function stockToCsvRow(item: StockItem): CsvStockRow {
  return {
    name: item.name,
    prefix: item.prefix,
    category: item.category,
    status: item.status,
    qty: item.qty,
    condition: item.condition,
    finish: item.finish,
    setName: item.setName,
    number: item.number,
    barcode: item.barcode,
    buyMarket: item.buyMarket,
    costPaid: item.costPaid,
    currentMarket: item.currentMarket,
    intakeAt: item.intakeAt,
  };
}
