import { skuForStockItem } from "./catalog-ids";
import { getDryRun } from "./app-settings";
import { draftShopifyProduct, FIND_VARIANT_QUERY, setShopifyAvailable, shopifyGraphql, shopifyMode } from "./shopify";
import { remainingAvailableQty, type StockItem } from "./stock-store";

export type ShopifySyncResult = { shopifySynced: boolean; warning?: string };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function lookupShopifyIds(item: StockItem): Promise<{ productId?: string; inventoryItemId?: string }> {
  const sku = skuForStockItem(item);
  if (item.shopifyProductId) {
    return { productId: item.shopifyProductId, inventoryItemId: item.shopifyInventoryItemId ?? undefined };
  }

  const queries = [sku ? `sku:${sku}` : "", item.barcode ? `barcode:${item.barcode}` : ""].filter(Boolean);
  for (const query of queries) {
    const found = (await shopifyGraphql(FIND_VARIANT_QUERY, { query })) as {
      data?: { productVariants?: { nodes?: Array<{ sku?: string | null; product?: { id?: string }; inventoryItem?: { id?: string } }> } };
    };
    const match = found.data?.productVariants?.nodes?.find((node) => node.product?.id && (!sku || !node.sku || node.sku === sku));
    if (match?.product?.id) {
      return { productId: match.product.id, inventoryItemId: match.inventoryItem?.id };
    }
  }
  return {};
}

async function lookupWithRetry(item: StockItem, remaining: number): Promise<{ productId?: string; inventoryItemId?: string }> {
  let ids = await lookupShopifyIds(item);
  if (ids.productId || ids.inventoryItemId || remaining > 0) return ids;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await sleep(400);
    ids = await lookupShopifyIds(item);
    if (ids.productId || ids.inventoryItemId) return ids;
  }
  return ids;
}

export async function reconcileShopifyQuantity(input: {
  productId?: string;
  inventoryItemId?: string;
  remainingQty: number;
}): Promise<void> {
  if (input.remainingQty > 0) {
    if (!input.inventoryItemId) throw new Error("Shopify inventory item is missing.");
    await setShopifyAvailable(input.inventoryItemId, input.remainingQty);
    return;
  }
  if (!input.productId) throw new Error("Shopify product is missing.");
  await draftShopifyProduct(input.productId, input.inventoryItemId);
}

export async function syncShopifyAfterStockChange(item: StockItem): Promise<ShopifySyncResult> {
  if (await getDryRun()) return { shopifySynced: false, warning: "Dry Run Mode skipped the Shopify stock update." };
  if (shopifyMode() === "demo") return { shopifySynced: false, warning: "Shopify credentials are not configured on this server." };

  try {
    const remaining = await remainingAvailableQty(item);
    const ids = await lookupWithRetry(item, remaining);
    if (!ids.productId && !ids.inventoryItemId) {
      return { shopifySynced: false, warning: `${item.name}: no Shopify product is linked yet.` };
    }
    await reconcileShopifyQuantity({ ...ids, remainingQty: remaining });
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
    const key = item.shopifyProductId || item.barcode || skuForStockItem(item) || item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const result = await syncShopifyAfterStockChange(item);
    if (!result.shopifySynced) synced = false;
    if (result.warning) warnings.push(result.warning);
  }
  return { shopifySynced: synced, warning: warnings.join(" ") || undefined };
}
