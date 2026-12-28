import { resolveVariant } from "./justtcg";
import { barcodeFor, tcgIdFromVariantId } from "./catalog-ids";
import { publishLineToShopify, ShopifyPublishError, shopifyMode } from "./shopify";
import { attachShopifyIds, citadelAvailableQty } from "./stock-store";
import { updateBuyShopify } from "./store";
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

export async function syncBuyToShopify(buy: BuyRecord): Promise<BuyRecord> {
  if (shopifyMode() === "demo") {
    return updateBuyShopify(buy.id, {
      status: "failed",
      error: "Shopify credentials are not configured on this server.",
      products: [],
    });
  }

  const previous = new Map((buy.shopify?.products ?? []).map((product) => [product.lineId, product]));
  const products: NonNullable<ShopifySyncState["products"]> = [];
  for (const line of buy.lines) {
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
    try {
      const barcode = barcodeFor(variant.prefix, variant.tcgId, variant.finish);
      const citadelQty = await citadelAvailableQty({
        barcode,
        name: variant.name,
        finish: variant.finish,
        condition: line.condition,
      });
      const published = await publishLineToShopify({
        variant,
        condition: line.condition as Condition,
        retailPrice: line.market,
        cost: lineCost(buy, line),
        quantity: Math.max(line.qty, citadelQty),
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
          await updateBuyShopify(buy.id, { status: "pending", products: [...products] });
        },
      });
      await attachShopifyIds({
        sourceBuyId: buy.id,
        sourceLineKey: line.id,
        productId: published.result?.productId,
        variantId: published.result?.variantId,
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
    }
    await updateBuyShopify(buy.id, {
      status: "pending",
      products,
    });
  }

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
