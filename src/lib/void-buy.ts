import { skuForStockItem } from "./catalog-ids";
import { withTransaction } from "./db";
import { stockFromBuyLine } from "./stock-intake";
import { deleteStockItem, listStockByBuy, type StockItem } from "./stock-store";
import { deleteBuy, getBuy } from "./store";
import { cancelPublishJobsForBuy } from "./shopify-publish-queue";
import { syncShopifyAfterStockChanges, type ShopifySyncResult } from "./shopify-unlist";
import type { BuyRecord } from "./types";

const ACTIVE = new Set(["in_stock", "pulled", "tcgplayer"]);

function syntheticStockFromBuyLine(buy: BuyRecord, line: BuyRecord["lines"][number], index: number): StockItem {
  const intake = stockFromBuyLine(buy, line, index);
  const product = (buy.shopify?.products ?? []).find((entry) => entry.lineId === line.id);
  return {
    id: `VOID-${buy.id}-${line.id || index}`,
    name: intake.name,
    prefix: intake.prefix,
    category: intake.category,
    status: "in_stock",
    qty: intake.qty,
    condition: intake.condition,
    finish: intake.finish,
    setName: intake.setName,
    number: intake.number,
    barcode: intake.barcode,
    scanCode: "",
    buyMarket: intake.buyMarket,
    costPaid: intake.costPaid,
    currentMarket: intake.currentMarket,
    intakeAt: intake.intakeAt ?? buy.createdAt,
    soldAt: null,
    soldPrice: null,
    sourceBuyId: buy.id,
    sourceQuoteNumber: intake.sourceQuoteNumber ?? null,
    sourceType: intake.sourceType ?? "quick_buy",
    payoutType: intake.payoutType ?? buy.payoutMode,
    boughtAt: intake.boughtAt ?? buy.createdAt,
    loggedBy: intake.loggedBy ?? "",
    imageUrl: intake.imageUrl ?? "",
    lastPricedAt: null,
    sourceLineKey: intake.sourceLineKey ?? line.id,
    shopifyProductId: product?.productId ?? null,
    shopifyVariantId: product?.variantId ?? null,
    shopifyInventoryItemId: product?.inventoryItemId ?? null,
    listedAt: null,
    pulledAt: null,
    pullBatchId: null,
    variantId: intake.variantId ?? line.variantId ?? null,
  };
}

export function cleanupTargetsFromBuy(buy: BuyRecord, stock: StockItem[]): StockItem[] {
  const remaining = stock.filter((item) => ACTIVE.has(item.status));
  const covered = new Set(
    remaining.flatMap((item) => [item.sourceLineKey, item.barcode, skuForStockItem(item)].filter(Boolean) as string[]),
  );
  const targets = [...remaining];
  buy.lines.forEach((line, index) => {
    if (line.kind !== "single") return;
    const synthetic = syntheticStockFromBuyLine(buy, line, index);
    const keys = [synthetic.sourceLineKey, synthetic.barcode, skuForStockItem(synthetic)].filter(Boolean) as string[];
    if (keys.some((key) => covered.has(key))) return;
    targets.push(synthetic);
    for (const key of keys) covered.add(key);
  });
  for (const product of buy.shopify?.products ?? []) {
    if (!product.productId) continue;
    if (targets.some((item) => item.shopifyProductId === product.productId || item.sourceLineKey === product.lineId)) continue;
    const lineIndex = buy.lines.findIndex((line) => line.id === product.lineId);
    const line = lineIndex >= 0 ? buy.lines[lineIndex] : undefined;
    if (line) {
      targets.push(syntheticStockFromBuyLine(buy, line, lineIndex));
      continue;
    }
    targets.push({
      ...syntheticStockFromBuyLine(
        buy,
        {
          id: product.lineId,
          kind: "single",
          title: product.title,
          qty: 1,
          market: 0,
          hotlist: false,
          newSet: false,
          cashEach: 0,
          creditEach: 0,
          bulk: false,
          paused: false,
          ownerApproval: false,
          cap: 0,
          capUsed: 0,
        },
        buy.lines.length,
      ),
      shopifyProductId: product.productId,
      shopifyVariantId: product.variantId ?? null,
      shopifyInventoryItemId: product.inventoryItemId ?? null,
    });
  }
  return targets;
}

export async function voidBuyAndCleanupShopify(id: string): Promise<{
  ok: boolean;
  missing?: boolean;
  shopify: ShopifySyncResult;
}> {
  const buy = await getBuy(id);
  if (!buy || buy.voidedAt) return { ok: false, missing: true, shopify: { shopifySynced: false } };
  await cancelPublishJobsForBuy(id);
  const stock = await listStockByBuy(id);
  const targets = cleanupTargetsFromBuy(buy, stock);
  const remaining = stock.filter((item) => ACTIVE.has(item.status));
  const removed = await withTransaction(async () => {
    await cancelPublishJobsForBuy(id);
    for (const item of remaining) await deleteStockItem(item.id);
    return deleteBuy(id);
  });
  if (!removed) return { ok: false, missing: true, shopify: { shopifySynced: false } };
  const shopify = await syncShopifyAfterStockChanges(targets, { whenEmpty: "delete" });
  return { ok: true, shopify };
}
