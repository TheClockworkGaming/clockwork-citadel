import { resolveVariant } from "./justtcg";
import { publishLineToShopify, shopifyMode } from "./shopify";
import { updateBuyShopify } from "./store";
import type { BuyRecord, CardVariant, Condition, ShopifySyncState } from "./types";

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
    tcgId: line.variantId?.split("-")[1] ?? line.id,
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

  const products: NonNullable<ShopifySyncState["products"]> = [];
  for (const line of buy.lines) {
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
      const published = await publishLineToShopify({
        variant,
        condition: line.condition as Condition,
        retailPrice: line.market,
        cost: lineCost(buy, line),
        quantity: line.qty,
        distributor: buy.payoutMode === "credit" ? "Trade-In" : "Buylist",
      });
      const productId = (published.result as { productId?: string } | undefined)?.productId;
      products.push({ lineId: line.id, title: line.title, productId });
    } catch (error) {
      products.push({
        lineId: line.id,
        title: line.title,
        error: error instanceof Error ? error.message : "Shopify sync failed",
      });
    }
  }

  const failed = products.filter((product) => product.error);
  const synced = products.filter((product) => product.productId);
  const status: ShopifySyncState["status"] =
    synced.length === 0 ? "failed" : failed.length ? "failed" : "synced";
  return updateBuyShopify(buy.id, {
    status,
    error: failed.map((product) => `${product.title}: ${product.error}`).join(" | ") || undefined,
    products,
  });
}
