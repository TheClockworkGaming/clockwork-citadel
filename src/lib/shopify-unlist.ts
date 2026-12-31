import { skuForStockItem } from "./catalog-ids";
import { getDryRun } from "./app-settings";
import { deleteShopifyProduct, draftShopifyProduct, FIND_VARIANT_QUERY, setShopifyAvailable, shopifyGraphql, shopifyMode } from "./shopify";
import {
  enqueuePendingUnlist,
  findMatchingUnlists,
  keysForStockItem,
  listUnresolvedUnlists,
  markUnlistAttempt,
  noteUnlistError,
  recordUnlistShopifyIds,
  remainingQtyForUnlist,
  resolvePendingUnlist,
  shouldAbandonUnlist,
  withUnlistSweepLock,
  type PendingUnlist,
} from "./shopify-unlist-queue";
import { remainingAvailableQty, type StockItem } from "./stock-store";

export type ShopifySyncResult = { shopifySynced: boolean; warning?: string };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function lookupShopifyIds(item: StockItem): Promise<{ productId?: string; inventoryItemId?: string }> {
  const sku = skuForStockItem(item);
  if (item.shopifyProductId) {
    if (item.shopifyInventoryItemId) {
      return { productId: item.shopifyProductId, inventoryItemId: item.shopifyInventoryItemId };
    }
  }

  const queries = [sku ? `sku:${sku}` : "", item.scanCode ? `barcode:${item.scanCode}` : "", item.barcode ? `barcode:${item.barcode}` : ""].filter(Boolean);
  for (const query of queries) {
    const found = (await shopifyGraphql(FIND_VARIANT_QUERY, { query })) as {
      data?: { productVariants?: { nodes?: Array<{ sku?: string | null; product?: { id?: string }; inventoryItem?: { id?: string } }> } };
    };
    const match = found.data?.productVariants?.nodes?.find((node) => node.product?.id && (!sku || !node.sku || node.sku === sku));
    if (match?.product?.id) {
      return { productId: match.product.id, inventoryItemId: match.inventoryItem?.id };
    }
  }
  if (item.shopifyProductId) {
    return { productId: item.shopifyProductId, inventoryItemId: item.shopifyInventoryItemId ?? undefined };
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

export type EmptyShopifyAction = "draft" | "delete";

export async function reconcileShopifyQuantity(input: {
  productId?: string;
  inventoryItemId?: string;
  remainingQty: number;
  whenEmpty?: EmptyShopifyAction;
}): Promise<void> {
  if (input.remainingQty > 0) {
    if (!input.inventoryItemId) throw new Error("Shopify inventory item is missing.");
    await setShopifyAvailable(input.inventoryItemId, input.remainingQty);
    return;
  }
  if (!input.productId) throw new Error("Shopify product is missing.");
  if (input.whenEmpty === "draft") {
    await draftShopifyProduct(input.productId, input.inventoryItemId);
    return;
  }
  await deleteShopifyProduct(input.productId);
}

async function enqueueFromStock(item: StockItem, error: string, whenEmpty: EmptyShopifyAction = "delete"): Promise<void> {
  const keys = keysForStockItem(item);
  await enqueuePendingUnlist({
    ...keys,
    lastError: error,
    emptyAction: whenEmpty,
  });
}

export async function syncShopifyAfterStockChange(
  item: StockItem,
  options: { whenEmpty?: EmptyShopifyAction } = {},
): Promise<ShopifySyncResult> {
  const whenEmpty = options.whenEmpty ?? "delete";
  if (await getDryRun()) return { shopifySynced: false, warning: "Dry Run Mode skipped the Shopify stock update." };
  if (shopifyMode() === "demo") return { shopifySynced: false, warning: "Shopify credentials are not configured on this server." };

  try {
    const remaining = await remainingAvailableQty(item);
    const ids = await lookupWithRetry(item, remaining);
    if (!ids.productId && !ids.inventoryItemId) {
      await enqueueFromStock(item, `${item.name}: no Shopify product is linked yet.`, whenEmpty);
      return { shopifySynced: false, warning: `${item.name}: no Shopify product is linked yet.` };
    }
    await reconcileShopifyQuantity({ ...ids, remainingQty: remaining, whenEmpty });
    const matches = await findMatchingUnlists(keysForStockItem(item));
    for (const row of matches) await resolvePendingUnlist(row.id);
    return { shopifySynced: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shopify stock update failed.";
    await enqueueFromStock(item, message, whenEmpty);
    return { shopifySynced: false, warning: message };
  }
}

export async function syncShopifyAfterStockChanges(
  items: StockItem[],
  options: { whenEmpty?: EmptyShopifyAction } = {},
): Promise<ShopifySyncResult> {
  const warnings: string[] = [];
  let synced = true;
  const seen = new Set<string>();
  for (const item of items) {
    const key = item.shopifyProductId || item.barcode || skuForStockItem(item) || item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const result = await syncShopifyAfterStockChange(item, options);
    if (!result.shopifySynced) synced = false;
    if (result.warning) warnings.push(result.warning);
  }
  return { shopifySynced: synced, warning: warnings.join(" ") || undefined };
}

function stockFromPending(row: PendingUnlist): StockItem {
  return {
    id: row.id,
    name: row.sku || row.barcode || row.id,
    prefix: row.sku.split("-")[0] || "MTG",
    category: "single",
    status: "in_stock",
    qty: 0,
    condition: row.sku.split("-").at(-1) || "NM",
    finish: "Normal",
    setName: "",
    number: "",
    barcode: row.barcode,
    scanCode: "",
    buyMarket: 0,
    costPaid: 0,
    currentMarket: 0,
    intakeAt: row.createdAt,
    soldAt: null,
    soldPrice: null,
    sourceBuyId: row.buyId,
    sourceQuoteNumber: null,
    sourceType: "quick_buy",
    payoutType: "cash",
    boughtAt: row.createdAt,
    loggedBy: "",
    imageUrl: "",
    lastPricedAt: null,
    sourceLineKey: null,
    shopifyProductId: row.shopifyProductId,
    shopifyVariantId: null,
    shopifyInventoryItemId: row.shopifyInventoryItemId,
    listedAt: null,
    pulledAt: null,
    pullBatchId: null,
    variantId: null,
  };
}

async function lookupPendingIds(row: PendingUnlist): Promise<{ productId?: string; inventoryItemId?: string }> {
  return lookupShopifyIds(stockFromPending(row));
}

export async function reconcilePendingUnlist(row: PendingUnlist): Promise<"resolved" | "retry" | "abandoned"> {
  await markUnlistAttempt(row.id);
  const current = { ...row, attempts: row.attempts + 1 };
  try {
    const remaining = await remainingQtyForUnlist({
      barcode: row.barcode,
      shopifyProductId: row.shopifyProductId,
    });
    const ids = await lookupPendingIds(row);
    if (ids.productId || ids.inventoryItemId) {
      await recordUnlistShopifyIds(row.id, ids);
      await reconcileShopifyQuantity({ ...ids, remainingQty: remaining, whenEmpty: row.emptyAction });
      await resolvePendingUnlist(row.id);
      return "resolved";
    }
    if (shouldAbandonUnlist(current)) {
      await resolvePendingUnlist(row.id, "Shopify product never appeared.");
      return "abandoned";
    }
    await noteUnlistError(row.id, "Shopify product is not linked yet.");
    return "retry";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shopify unlist sweep failed.";
    await noteUnlistError(row.id, message);
    return "retry";
  }
}

export async function reconcilePendingUnlistsForPush(input: {
  buyId: string;
  sku: string;
  barcode: string;
  productId?: string;
  inventoryItemId?: string;
}): Promise<void> {
  const matches = await findMatchingUnlists(input);
  for (const row of matches) {
    if (input.productId || input.inventoryItemId) {
      await recordUnlistShopifyIds(row.id, { productId: input.productId, inventoryItemId: input.inventoryItemId });
    }
    await reconcilePendingUnlist({
      ...row,
      shopifyProductId: input.productId ?? row.shopifyProductId,
      shopifyInventoryItemId: input.inventoryItemId ?? row.shopifyInventoryItemId,
    });
  }
}

export async function sweepPendingUnlists(): Promise<{ swept: number; resolved: number }> {
  if (await getDryRun()) return { swept: 0, resolved: 0 };
  if (shopifyMode() === "demo") return { swept: 0, resolved: 0 };
  const result = await withUnlistSweepLock(async () => {
    const rows = await listUnresolvedUnlists();
    let resolved = 0;
    for (const row of rows) {
      const status = await reconcilePendingUnlist(row);
      if (status === "resolved" || status === "abandoned") resolved += 1;
    }
    return { swept: rows.length, resolved };
  });
  return result ?? { swept: 0, resolved: 0 };
}
