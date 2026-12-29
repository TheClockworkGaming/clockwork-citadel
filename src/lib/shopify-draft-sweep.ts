import { skuForStockItem } from "./catalog-ids";
import { sql } from "./db";
import { deleteShopifyProduct, listDraftShopifyProducts, shopifyMode, type DraftShopifyProduct } from "./shopify";
import { getDryRun } from "./app-settings";

const CITADEL_SINGLE_SKU = /^(MTG|PKMN|OP|RB|LOR)-[A-Z0-9]+-[A-Z0-9]+-(NM|LP|MP|HP|DMG)$/i;

export function isProtectedDec26Product(product: Pick<DraftShopifyProduct, "createdAt" | "sku" | "title">): boolean {
  if (product.createdAt.startsWith("2026-12-26")) return true;
  if (/play booster|secret lair/i.test(product.title)) return true;
  if (product.sku && !CITADEL_SINGLE_SKU.test(product.sku) && !product.sku.startsWith("CW-")) return true;
  return false;
}

export function isCitadelDraftCandidate(product: DraftShopifyProduct): boolean {
  if (product.status !== "DRAFT") return false;
  if (product.totalInventory > 0) return false;
  if (isProtectedDec26Product(product)) return false;
  return CITADEL_SINGLE_SKU.test(product.sku) || product.handle.startsWith("citadel-");
}

async function stockRemains(product: DraftShopifyProduct): Promise<boolean> {
  const rows = await sql<{ n: string }>(
    `select count(*)::text as n from stock_items
     where status = 'in_stock'
       and (
         shopify_product_id = $1
         or ($2 <> '' and barcode = $2)
       )`,
    [product.id, product.sku ? `CW-${product.sku.replace(/-(NM|LP|MP|HP|DMG)$/i, "")}` : ""],
  );
  if (Number(rows[0]?.n ?? 0) > 0) return true;
  if (!product.sku) return false;
  const stock = await sql<{ prefix: string; variant_id: string | null; barcode: string; finish: string; condition: string }>(
    `select prefix, variant_id, barcode, finish, condition from stock_items where status = 'in_stock'`,
  );
  return stock.some((row) => skuForStockItem(row) === product.sku);
}

export async function sweepOrphanDraftProducts(): Promise<{ deleted: Array<{ id: string; title: string; sku: string }> }> {
  if (await getDryRun()) return { deleted: [] };
  if (shopifyMode() !== "live") return { deleted: [] };
  const drafts = await listDraftShopifyProducts();
  const deleted: Array<{ id: string; title: string; sku: string }> = [];
  for (const product of drafts) {
    if (!isCitadelDraftCandidate(product)) continue;
    if (await stockRemains(product)) continue;
    await deleteShopifyProduct(product.id);
    deleted.push({ id: product.id, title: product.title, sku: product.sku });
  }
  if (deleted.length) {
    await sql(
      `insert into settings (key, value) values ('draft_sweep_last', $1::jsonb)
       on conflict (key) do update set value = excluded.value`,
      [JSON.stringify({ at: new Date().toISOString(), deleted })],
    );
  }
  return { deleted };
}
