import { sql } from "./db";
import { getDryRun } from "./app-settings";
import { handoffCsv, isStaleSingle, type HandoffItem } from "./handoff";
import { draftShopifyProduct, shopifyMode } from "./shopify";
import { listStock, markStockPulled } from "./stock-store";

export type PullBatch = {
  id: string;
  createdAt: string;
  itemCount: number;
  totalValue: number;
  dryRun: boolean;
  items: HandoffItem[];
};

export async function listStaleSingles(days: number, minPrice: number): Promise<HandoffItem[]> {
  const stock = await listStock();
  return stock
    .filter((item) => isStaleSingle(item, days, minPrice))
    .map((item) => ({
      id: item.id,
      name: item.name,
      setName: item.setName,
      number: item.number,
      finish: item.finish,
      condition: item.condition,
      qty: item.qty,
      barcode: item.barcode,
      daysListed: Math.floor((Date.now() - new Date(item.listedAt || item.intakeAt).getTime()) / 86_400_000),
      listPrice: item.currentMarket || item.buyMarket,
      costPaid: item.costPaid,
      shopifyProductId: item.shopifyProductId,
      shopifyInventoryItemId: item.shopifyInventoryItemId,
    }));
}

export async function listPullBatches(): Promise<PullBatch[]> {
  const rows = await sql<{
    id: string;
    created_at: string | Date;
    item_count: number;
    total_value: string | number;
    dry_run: boolean;
    payload: { items: HandoffItem[] } | string;
  }>("select * from pull_batches order by created_at desc limit 30");
  return rows.map((row) => {
    const payload = typeof row.payload === "string" ? (JSON.parse(row.payload) as { items: HandoffItem[] }) : row.payload;
    return {
      id: row.id,
      createdAt: new Date(row.created_at).toISOString(),
      itemCount: Number(row.item_count),
      totalValue: Number(row.total_value),
      dryRun: Boolean(row.dry_run),
      items: payload.items ?? [],
    };
  });
}

export async function createPullBatch(ids: string[]): Promise<PullBatch> {
  const stale = await listStaleSingles(0, 0);
  const items = stale.filter((item) => ids.includes(item.id));
  if (!items.length) throw new Error("Select at least one stale single.");
  const dryRun = await getDryRun();
  const errors: string[] = [];
  if (!dryRun) {
    if (shopifyMode() === "demo") throw new Error("Shopify credentials are not configured on this server.");
    for (const item of items) {
      if (!item.shopifyProductId) {
        errors.push(`${item.name}: no Shopify product is linked yet.`);
        continue;
      }
      try {
        await draftShopifyProduct(item.shopifyProductId, item.shopifyInventoryItemId ?? undefined);
      } catch (error) {
        errors.push(`${item.name}: ${error instanceof Error ? error.message : "Shopify pull failed"}`);
      }
    }
    if (errors.length) throw new Error(errors.join(" "));
  }
  const id = `PULL-${Date.now().toString(36).toUpperCase()}`;
  const totalValue = items.reduce((sum, item) => sum + item.listPrice * item.qty, 0);
  await sql(
    `insert into pull_batches (id, item_count, total_value, dry_run, payload) values ($1,$2,$3,$4,$5::jsonb)`,
    [id, items.reduce((sum, item) => sum + item.qty, 0), totalValue, dryRun, JSON.stringify({ items })],
  );
  if (!dryRun) await markStockPulled(items.map((item) => item.id), id);
  return {
    id,
    createdAt: new Date().toISOString(),
    itemCount: items.reduce((sum, item) => sum + item.qty, 0),
    totalValue,
    dryRun,
    items,
  };
}

export function batchCsv(batch: PullBatch): string {
  return handoffCsv(batch.items, batch.createdAt);
}

export async function deletePullBatch(id: string): Promise<boolean> {
  const rows = await sql<{ id: string }>("select id from pull_batches where id = $1", [id]);
  if (!rows[0]) return false;
  await sql("delete from pull_batches where id = $1", [id]);
  const gone = await sql<{ id: string }>("select id from pull_batches where id = $1", [id]);
  return !gone[0];
}
