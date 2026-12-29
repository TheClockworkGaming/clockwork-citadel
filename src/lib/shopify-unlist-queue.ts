import { skuForStockItem } from "./catalog-ids";
import { sql, withAdvisoryLock } from "./db";
import { getDryRun } from "./app-settings";
import { shopifyMode } from "./shopify";
import type { StockItem } from "./stock-store";

export const UNLIST_SWEEP_LOCK_KEY = 8040801;
export const UNLIST_ABANDON_AFTER_MS = 15 * 60 * 1000;
export const UNLIST_MAX_ATTEMPTS = 4;

export type PendingUnlist = {
  id: string;
  buyId: string | null;
  sku: string;
  barcode: string;
  shopifyProductId: string | null;
  shopifyInventoryItemId: string | null;
  attempts: number;
  createdAt: string;
  lastAttemptAt: string | null;
  resolvedAt: string | null;
  lastError: string | null;
  emptyAction: "draft" | "delete";
};

type PendingRow = {
  id: string;
  buy_id: string | null;
  sku: string | null;
  barcode: string | null;
  shopify_product_id: string | null;
  shopify_inventory_item_id: string | null;
  attempts: number | string;
  created_at: string | Date;
  last_attempt_at: string | Date | null;
  resolved_at: string | Date | null;
  last_error: string | null;
  empty_action?: string | null;
};

function toPending(row: PendingRow): PendingUnlist {
  return {
    id: row.id,
    buyId: row.buy_id,
    sku: row.sku ?? "",
    barcode: row.barcode ?? "",
    shopifyProductId: row.shopify_product_id,
    shopifyInventoryItemId: row.shopify_inventory_item_id,
    attempts: Number(row.attempts ?? 0),
    createdAt: new Date(row.created_at).toISOString(),
    lastAttemptAt: row.last_attempt_at ? new Date(row.last_attempt_at).toISOString() : null,
    resolvedAt: row.resolved_at ? new Date(row.resolved_at).toISOString() : null,
    lastError: row.last_error,
    emptyAction: row.empty_action === "delete" ? "delete" : "draft",
  };
}

function unlistId(): string {
  return `UNLIST-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

export function keysForStockItem(item: Pick<StockItem, "prefix" | "variantId" | "barcode" | "finish" | "condition" | "sourceBuyId" | "shopifyProductId" | "shopifyInventoryItemId">): {
  buyId: string | null;
  sku: string;
  barcode: string;
  shopifyProductId: string | null;
  shopifyInventoryItemId: string | null;
} {
  return {
    buyId: item.sourceBuyId ?? null,
    sku: skuForStockItem(item),
    barcode: item.barcode ?? "",
    shopifyProductId: item.shopifyProductId ?? null,
    shopifyInventoryItemId: item.shopifyInventoryItemId ?? null,
  };
}

export async function listUnresolvedUnlists(): Promise<PendingUnlist[]> {
  const rows = await sql<PendingRow>(
    `select * from pending_shopify_unlists
     where resolved_at is null
     order by created_at asc
     limit 50`,
  );
  return rows.map(toPending);
}

export async function getPendingUnlist(id: string): Promise<PendingUnlist | null> {
  const rows = await sql<PendingRow>("select * from pending_shopify_unlists where id = $1", [id]);
  return rows[0] ? toPending(rows[0]) : null;
}

export async function findMatchingUnlists(input: {
  buyId?: string | null;
  sku?: string | null;
  barcode?: string | null;
}): Promise<PendingUnlist[]> {
  const sku = input.sku ?? "";
  const barcode = input.barcode ?? "";
  const buyId = input.buyId ?? "";
  const rows = await sql<PendingRow>(
    `select * from pending_shopify_unlists
     where resolved_at is null
       and (
         ($1 <> '' and sku = $1)
         or ($2 <> '' and barcode = $2)
         or ($3 <> '' and buy_id = $3 and ($1 = '' or sku = $1 or sku is null or sku = ''))
       )
     order by created_at asc`,
    [sku, barcode, buyId],
  );
  return rows.map(toPending);
}

export async function enqueuePendingUnlist(input: {
  buyId?: string | null;
  sku?: string | null;
  barcode?: string | null;
  shopifyProductId?: string | null;
  shopifyInventoryItemId?: string | null;
  lastError?: string | null;
  emptyAction?: "draft" | "delete";
}): Promise<PendingUnlist | null> {
  if (await getDryRun()) return null;
  if (shopifyMode() === "demo") return null;
  const sku = input.sku ?? "";
  const barcode = input.barcode ?? "";
  if (!sku && !barcode && !input.shopifyProductId) return null;

  const existing = (await findMatchingUnlists({ buyId: input.buyId, sku, barcode }))[0];
  if (existing) {
    await sql(
      `update pending_shopify_unlists
       set shopify_product_id = coalesce($2, shopify_product_id),
           shopify_inventory_item_id = coalesce($3, shopify_inventory_item_id),
           last_error = coalesce($4, last_error),
           empty_action = case when $5 = 'delete' then 'delete' else empty_action end
       where id = $1`,
      [existing.id, input.shopifyProductId ?? null, input.shopifyInventoryItemId ?? null, input.lastError ?? null, input.emptyAction ?? "draft"],
    );
    return (await getPendingUnlist(existing.id)) ?? existing;
  }

  const id = unlistId();
  await sql(
    `insert into pending_shopify_unlists (
       id, buy_id, sku, barcode, shopify_product_id, shopify_inventory_item_id, attempts, last_error, empty_action
     ) values ($1, $2, $3, $4, $5, $6, 0, $7, $8)`,
    [
      id,
      input.buyId ?? null,
      sku || null,
      barcode || null,
      input.shopifyProductId ?? null,
      input.shopifyInventoryItemId ?? null,
      input.lastError ?? null,
      input.emptyAction === "delete" ? "delete" : "draft",
    ],
  );
  return getPendingUnlist(id);
}

export async function markUnlistAttempt(id: string, error?: string | null): Promise<void> {
  await sql(
    `update pending_shopify_unlists
     set attempts = attempts + 1,
         last_attempt_at = now(),
         last_error = $2
     where id = $1`,
    [id, error ?? null],
  );
}

export async function noteUnlistError(id: string, error: string): Promise<void> {
  await sql(`update pending_shopify_unlists set last_error = $2 where id = $1`, [id, error]);
}

export async function recordUnlistShopifyIds(
  id: string,
  ids: { productId?: string | null; inventoryItemId?: string | null },
): Promise<void> {
  await sql(
    `update pending_shopify_unlists
     set shopify_product_id = coalesce($2, shopify_product_id),
         shopify_inventory_item_id = coalesce($3, shopify_inventory_item_id)
     where id = $1`,
    [id, ids.productId ?? null, ids.inventoryItemId ?? null],
  );
}

export async function resolvePendingUnlist(id: string, error?: string | null): Promise<void> {
  await sql(
    `update pending_shopify_unlists
     set resolved_at = now(),
         last_attempt_at = now(),
         last_error = $2
     where id = $1 and resolved_at is null`,
    [id, error ?? null],
  );
}

export async function remainingQtyForUnlist(input: {
  barcode?: string | null;
  shopifyProductId?: string | null;
}): Promise<number> {
  const rows = await sql<{ n: string }>(
    `select coalesce(sum(qty), 0)::text as n from stock_items
     where status = 'in_stock'
       and (
         ($1 <> '' and barcode = $1)
         or ($2 <> '' and shopify_product_id = $2)
       )`,
    [input.barcode ?? "", input.shopifyProductId ?? ""],
  );
  return Number(rows[0]?.n ?? 0);
}

export function shouldAbandonUnlist(row: PendingUnlist, now = Date.now()): boolean {
  const age = now - new Date(row.createdAt).getTime();
  return age >= UNLIST_ABANDON_AFTER_MS && row.attempts >= UNLIST_MAX_ATTEMPTS;
}

export async function withUnlistSweepLock<T>(fn: () => Promise<T>): Promise<T | null> {
  return withAdvisoryLock(UNLIST_SWEEP_LOCK_KEY, fn);
}
