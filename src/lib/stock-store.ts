import { sql } from "./db";
import { listAllBuys } from "./store";
import type { CsvStockRow } from "./inventory-csv";

export type StockStatus = "in_stock" | "tcgplayer" | "sold";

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
  buyMarket: number;
  costPaid: number;
  currentMarket: number;
  intakeAt: string;
  soldAt: string | null;
  soldPrice: number | null;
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
  buy_market: string | number;
  cost_paid: string | number;
  current_market: string | number;
  intake_at: string | Date;
  sold_at: string | Date | null;
  sold_price: string | number | null;
};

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
    buyMarket: Number(row.buy_market),
    costPaid: Number(row.cost_paid),
    currentMarket: Number(row.current_market),
    intakeAt: new Date(row.intake_at).toISOString(),
    soldAt: row.sold_at ? new Date(row.sold_at).toISOString() : null,
    soldPrice: row.sold_price == null ? null : Number(row.sold_price),
  };
}

export async function listStock(): Promise<StockItem[]> {
  await backfillFromBuys();
  const rows = await sql<StockRow>("select * from stock_items order by intake_at desc");
  return rows.map(toItem);
}

async function backfillFromBuys(): Promise<void> {
  const existing = await sql<{ n: string }>("select count(*)::text as n from stock_items");
  if (Number(existing[0]?.n ?? 0) > 0) return;
  const buys = await listAllBuys();
  for (const buy of buys) {
    for (const line of buy.lines) {
      await insertStock({
        name: line.name ?? line.title,
        prefix: line.prefix ?? "",
        category: line.kind === "sealed" ? "sealed_box" : line.kind === "slab" ? "single" : "single",
        qty: line.qty,
        condition: line.condition ?? "",
        finish: line.finish ?? "",
        setName: line.setName ?? "",
        number: line.number ?? "",
        barcode: "",
        buyMarket: line.market,
        costPaid: buy.payoutMode === "cash" ? line.cashEach : line.creditEach,
        currentMarket: line.market,
        intakeAt: buy.createdAt,
        sourceBuyId: buy.id,
      });
    }
  }
}

export async function insertStock(input: {
  name: string;
  prefix: string;
  category: string;
  qty: number;
  condition: string;
  finish: string;
  setName: string;
  number: string;
  barcode: string;
  buyMarket: number;
  costPaid: number;
  currentMarket: number;
  intakeAt?: string;
  sourceBuyId?: string;
}): Promise<StockItem> {
  const id = `STK-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  await sql(
    `insert into stock_items (
      id, name, prefix, category, status, qty, condition, finish, set_name, collector_number, barcode,
      buy_market, cost_paid, current_market, intake_at, source_buy_id
    ) values ($1,$2,$3,$4,'in_stock',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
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
      input.barcode,
      input.buyMarket,
      input.costPaid,
      input.currentMarket,
      input.intakeAt ?? new Date().toISOString(),
      input.sourceBuyId ?? null,
    ],
  );
  const rows = await sql<StockRow>("select * from stock_items where id = $1", [id]);
  return toItem(rows[0]);
}

export async function updateStockStatus(id: string, status: StockStatus, soldPrice?: number): Promise<void> {
  await sql(
    `update stock_items set status = $2, sold_at = case when $2 = 'sold' then now() else null end,
      sold_price = case when $2 = 'sold' then $3 else sold_price end where id = $1`,
    [id, status, soldPrice ?? null],
  );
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
    const item = await insertStock(row);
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
