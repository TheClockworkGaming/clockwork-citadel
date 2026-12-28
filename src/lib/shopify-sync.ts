import { resolveVariant } from "./justtcg";
import { publishLineToShopify, ShopifyPublishError, shopifyMode } from "./shopify";
import { skuFor, barcodeFor, tcgIdFromVariantId } from "./catalog-ids";
import { lookupShopifyIds, reconcilePendingUnlistsForPush, reconcileShopifyQuantity } from "./shopify-unlist";
import { attachShopifyIds, citadelAvailableQty } from "./stock-store";
import { getBuy, updateBuyShopify } from "./store";
import type { Condition } from "./types";
import type { BuyRecord, CardVariant, ShopifySyncState } from "./types";

function lineCost(buy: BuyRecord, line: BuyRecord["lines"][number]): number {
  return buy.payoutMode === "cash" ? Number(line.cashEach) : Number(line.creditEach);
}

async function variantForLine(line: BuyRecord["lines"][number]): Promise<CardVariant | null> {
  if (line.variantId) {
    const found = await resolveVariant(line.variantId);
    if (found) return found;
  }
  if (!line.prefix || !line.name || !line.finish || !line.condition) return null;
  return {
    id: line.variantId ?? line.id,
    cardId: line.variantId ?? line.id,
    prefix: line.prefix,
    name: line.name,
    setName: line.setName ?? "",
    setCode: line.setCode ?? "",
    number: line.number ?? "",
    tcgId: tcgIdFromVariantId(line.variantId, line.prefix) || line.id,
    finish: line.finish,
    market: line.market,
    rarity: "",
    imageUrl: line.imageUrl,
    imageTcgId: line.imageTcgId,
    scryfallId: line.scryfallId,
  };
}

export async function remainingQtyForLine(line: BuyRecord["lines"][number], variant: CardVariant): Promise<number> {
  return citadelAvailableQty({
    barcode: barcodeFor(variant.prefix, variant.tcgId, variant.finish),
    name: variant.name,
    finish: variant.finish,
    condition: line.condition ?? "",
  });
}

export async function buyStillActive(buyId: string): Promise<boolean> {
  return Boolean(await getBuy(buyId));
}

export async function reconcileAfterShopifyPush(input: {
  buyId: string;
  line: BuyRecord["lines"][number];
  variant: CardVariant;
  productId?: string;
  inventoryItemId?: string;
}): Promise<{ aborted: boolean; remainingQty: number }> {
  const active = await buyStillActive(input.buyId);
  const remainingQty = active ? await remainingQtyForLine(input.line, input.variant) : 0;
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
    await reconcileShopifyQuantity({ ...ids, remainingQty: 0 });
  }
  return { aborted: true, remainingQty: 0 };
}

export async function syncBuyToShopify(buy: BuyRecord): Promise<BuyRecord> {
  if (shopifyMode() === "demo") {
    return updateBuyShopify(buy.id, {
      status: "failed",
      error: "Shopify credentials are not configured on this server.",
      products: [],
    });
  }

  if (!(await buyStillActive(buy.id))) {
    return buy;
  }

  const previous = new Map((buy.shopify?.products ?? []).map((product) => [product.lineId, product]));
  const products: NonNullable<ShopifySyncState["products"]> = [];
  for (const line of buy.lines) {
    if (!(await buyStillActive(buy.id))) break;
    const prior = previous.get(line.id);
    if (prior?.productId && !prior.error) {
      products.push(prior);
      continue;
    }
    if (line.kind !== "single" || !line.condition) {
      products.push({
        lineId: line.id,
        title: line.title,
        error: "Only single cards are pushed to Shopify POS.",
      });
      continue;
    }
    const variant = await variantForLine(line);
    if (!variant) {
      products.push({ lineId: line.id, title: line.title, error: "Could not resolve this card for Shopify." });
      continue;
    }

    const beforeQty = await remainingQtyForLine(line, variant);
    if (beforeQty <= 0) {
      products.push({
        lineId: line.id,
        title: line.title,
        error: "Skipped Shopify push because this card is no longer in stock.",
      });
      continue;
    }

    try {
      const published = await publishLineToShopify({
        variant,
        condition: line.condition as Condition,
        retailPrice: line.market,
        cost: lineCost(buy, line),
        quantity: beforeQty,
        distributor: buy.payoutMode === "credit" ? "Trade-In" : "Buylist",
        existing: {
          productId: prior?.productId,
          variantId: prior?.variantId,
          inventoryItemId: prior?.inventoryItemId,
        },
        onProgress: async (ids) => {
          const index = products.findIndex((product) => product.lineId === line.id);
          const progress = {
            lineId: line.id,
            title: line.title,
            productId: ids.productId,
            variantId: ids.variantId,
            inventoryItemId: ids.inventoryItemId,
          };
          if (index >= 0) products[index] = progress;
          else products.push(progress);
          if (await buyStillActive(buy.id)) {
            await updateBuyShopify(buy.id, { status: "pending", products: [...products] });
          }
        },
      });
      await attachShopifyIds({
        sourceBuyId: buy.id,
        sourceLineKey: line.id,
        productId: published.result?.productId,
        variantId: published.result?.variantId,
        inventoryItemId: published.result?.inventoryItemId,
      });
      await reconcileAfterShopifyPush({
        buyId: buy.id,
        line,
        variant,
        productId: published.result?.productId,
        inventoryItemId: published.result?.inventoryItemId,
      });
      await reconcilePendingUnlistsForPush({
        buyId: buy.id,
        sku: skuFor(variant.prefix, variant.tcgId, variant.finish, line.condition as Condition),
        barcode: barcodeFor(variant.prefix, variant.tcgId, variant.finish),
        productId: published.result?.productId,
        inventoryItemId: published.result?.inventoryItemId,
      });
      const finished = {
        lineId: line.id,
        title: line.title,
        productId: published.result?.productId,
        variantId: published.result?.variantId,
        inventoryItemId: published.result?.inventoryItemId,
      };
      const index = products.findIndex((product) => product.lineId === line.id);
      if (index >= 0) products[index] = finished;
      else products.push(finished);
    } catch (error) {
      const partial = error instanceof ShopifyPublishError ? error : undefined;
      const failedLine = {
        lineId: line.id,
        title: line.title,
        productId: partial?.productId ?? prior?.productId,
        variantId: partial?.variantId ?? prior?.variantId,
        inventoryItemId: partial?.inventoryItemId ?? prior?.inventoryItemId,
        error: error instanceof Error ? error.message : "Shopify sync failed",
      };
      const index = products.findIndex((product) => product.lineId === line.id);
      if (index >= 0) products[index] = failedLine;
      else products.push(failedLine);
      if (partial?.productId) {
        await reconcileAfterShopifyPush({
          buyId: buy.id,
          line,
          variant,
          productId: partial.productId,
          inventoryItemId: partial.inventoryItemId,
        });
        await reconcilePendingUnlistsForPush({
          buyId: buy.id,
          sku: skuFor(variant.prefix, variant.tcgId, variant.finish, line.condition as Condition),
          barcode: barcodeFor(variant.prefix, variant.tcgId, variant.finish),
          productId: partial.productId,
          inventoryItemId: partial.inventoryItemId,
        });
      }
    }
    if (await buyStillActive(buy.id)) {
      await updateBuyShopify(buy.id, {
        status: "pending",
        products,
      });
    }
  }

  if (!(await buyStillActive(buy.id))) return buy;

  const failed = products.filter((product) => product.error);
  const synced = products.filter((product) => product.productId && !product.error);
  const status: ShopifySyncState["status"] =
    synced.length === 0 ? "failed" : failed.length ? "failed" : "synced";
  return updateBuyShopify(buy.id, {
    status,
    error: failed.map((product) => `${product.title}: ${product.error}`).join(" | ") || undefined,
    products,
  });
}
