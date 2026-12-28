import { skuFor, tcgIdFromVariantId } from "./catalog-ids";
import { getDryRun } from "./app-settings";
import { draftShopifyProduct, FIND_VARIANT_QUERY, setShopifyAvailable, shopifyGraphql, shopifyMode } from "./shopify";
import { remainingAvailableQty, type StockItem } from "./stock-store";
import type { Condition, GamePrefix } from "./types";

export type ShopifySyncResult = { shopifySynced: boolean; warning?: string };

async function lookupShopifyIds(item: StockItem): Promise<{ productId?: string; inventoryItemId?: string }> {
  if (item.shopifyProductId) {
    return { productId: item.shopifyProductId, inventoryItemId: item.shopifyInventoryItemId ?? undefined };
  }
  const prefix = (item.prefix || "MTG") as GamePrefix;
  const tcgId = tcgIdFromVariantId(item.variantId ?? "", item.prefix) || item.barcode.replace(/^CW-[A-Z]+-/, "").replace(/-[A-Z0-9]+$/, "");
  const sku = skuFor(prefix, tcgId, item.finish, (item.condition || "NM") as Condition);
  const queries = [item.barcode ? `barcode:${item.barcode}` : "", sku ? `sku:${sku}` : ""].filter(Boolean);
  for (const query of queries) {
    const found = (await shopifyGraphql(FIND_VARIANT_QUERY, { query })) as {
      data?: { productVariants?: { nodes?: Array<{ sku?: string | null; product?: { id?: string }; inventoryItem?: { id?: string } }> } };
    };
    const match = found.data?.productVariants?.nodes?.find((node) => node.product?.id);
    if (match?.product?.id) {
      return { productId: match.product.id, inventoryItemId: match.inventoryItem?.id };
    }
  }
  return {};
}

export async function syncShopifyAfterStockChange(item: StockItem): Promise<ShopifySyncResult> {
  if (await getDryRun()) return { shopifySynced: false, warning: "Dry Run Mode skipped the Shopify stock update." };
  if (shopifyMode() === "demo") return { shopifySynced: false, warning: "Shopify credentials are not configured on this server." };

  try {
    const remaining = await remainingAvailableQty(item);
    const ids = await lookupShopifyIds(item);
    if (!ids.productId && !ids.inventoryItemId) {
      return { shopifySynced: false, warning: `${item.name}: no Shopify product is linked yet.` };
    }
    if (remaining > 0) {
      if (!ids.inventoryItemId) return { shopifySynced: false, warning: `${item.name}: Shopify inventory item is missing.` };
      await setShopifyAvailable(ids.inventoryItemId, remaining);
      return { shopifySynced: true };
    }
    if (!ids.productId) return { shopifySynced: false, warning: `${item.name}: Shopify product is missing.` };
    await draftShopifyProduct(ids.productId, ids.inventoryItemId);
    return { shopifySynced: true };
  } catch (error) {
    return { shopifySynced: false, warning: error instanceof Error ? error.message : "Shopify stock update failed." };
  }
}

export async function syncShopifyAfterStockChanges(items: StockItem[]): Promise<ShopifySyncResult> {
  const warnings: string[] = [];
  let synced = true;
  const seen = new Set<string>();
  for (const item of items) {
    const key = item.shopifyProductId || item.barcode || item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const result = await syncShopifyAfterStockChange(item);
    if (!result.shopifySynced) synced = false;
    if (result.warning) warnings.push(result.warning);
  }
  return { shopifySynced: synced && items.length > 0 ? true : synced, warning: warnings.join(" ") || undefined };
}
