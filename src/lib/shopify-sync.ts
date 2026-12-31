import { barcodeFor } from "./catalog-ids";
import { lookupShopifyIds, reconcileShopifyQuantity } from "./shopify-unlist";
import { citadelAvailableQty } from "./stock-store";
import { getBuy } from "./store";
import type { BuyRecord, CardVariant } from "./types";

export async function remainingQtyForLine(line: BuyRecord["lines"][number], variant: CardVariant): Promise<number> {
  return citadelAvailableQty({
    barcode: barcodeFor(variant.prefix, variant.tcgId, variant.finish),
    name: variant.name,
    finish: variant.finish,
    condition: line.condition ?? "",
  });
}

export async function buyStillActive(buyId: string): Promise<boolean> {
  const buy = await getBuy(buyId);
  return Boolean(buy && !buy.voidedAt);
}

export async function reconcileAfterShopifyPush(input: {
  buyId: string;
  line: BuyRecord["lines"][number];
  variant: CardVariant;
  productId?: string;
  inventoryItemId?: string;
}): Promise<{ aborted: boolean; remainingQty: number }> {
  const active = await buyStillActive(input.buyId);
  const remainingQty = await remainingQtyForLine(input.line, input.variant);
  if (active && remainingQty > 0) {
    if (remainingQty !== input.line.qty) {
      await reconcileShopifyQuantity({
        productId: input.productId,
        inventoryItemId: input.inventoryItemId,
        remainingQty,
      });
    }
    return { aborted: false, remainingQty };
  }
  if (!active && remainingQty > 0) {
    await reconcileShopifyQuantity({
      productId: input.productId,
      inventoryItemId: input.inventoryItemId,
      remainingQty,
    });
    return { aborted: true, remainingQty };
  }

  const ids = input.productId
    ? { productId: input.productId, inventoryItemId: input.inventoryItemId }
    : await lookupShopifyIds({
        id: input.line.id,
        name: input.variant.name,
        prefix: input.variant.prefix,
        category: "single",
        status: "in_stock",
        qty: 0,
        condition: input.line.condition ?? "",
        finish: input.variant.finish,
        setName: input.variant.setName,
        number: input.variant.number,
        barcode: barcodeFor(input.variant.prefix, input.variant.tcgId, input.variant.finish),
        scanCode: "",
        buyMarket: input.variant.market,
        costPaid: 0,
        currentMarket: input.variant.market,
        intakeAt: new Date().toISOString(),
        soldAt: null,
        soldPrice: null,
        sourceBuyId: input.buyId,
        sourceQuoteNumber: null,
        sourceType: "quick_buy",
        payoutType: "cash",
        boughtAt: new Date().toISOString(),
        loggedBy: "",
        imageUrl: "",
        lastPricedAt: null,
        sourceLineKey: input.line.id,
        shopifyProductId: input.productId ?? null,
        shopifyVariantId: null,
        shopifyInventoryItemId: input.inventoryItemId ?? null,
        listedAt: null,
        pulledAt: null,
        pullBatchId: null,
        variantId: input.variant.id,
      });
  if (ids.productId || ids.inventoryItemId) {
    await reconcileShopifyQuantity({ ...ids, remainingQty: 0, whenEmpty: "delete" });
  }
  return { aborted: true, remainingQty: 0 };
}

export async function syncBuyToShopify(buy: BuyRecord): Promise<BuyRecord> {
  if (!(await buyStillActive(buy.id))) {
    return buy;
  }
  const { enqueuePublishJobsForBuy, requeueIncompletePublishJobs } = await import("./shopify-publish-queue");
  const { drainPublishJobs, refreshBuyPublishState } = await import("./shopify-publish-worker");
  await enqueuePublishJobsForBuy(buy);
  await requeueIncompletePublishJobs(buy.id);
  await drainPublishJobs({ buyId: buy.id });
  return (await refreshBuyPublishState(buy.id)) ?? buy;
}
