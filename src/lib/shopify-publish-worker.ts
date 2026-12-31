import { getDryRun } from "./app-settings";
import { barcodeFor, skuFor, tcgIdFromVariantId } from "./catalog-ids";
import { isShopifyTimeout, lookupShopifySkus, publishLineToShopify, ShopifyPublishError, shopifyMode } from "./shopify";
import {
  canRetryJob,
  claimPublishJobs,
  enqueuePublishJobsForBuy,
  hasQueuedPublishWork,
  isTransientPublishError,
  listPublishJobs,
  extendPublishJobLease,
  markPublishJobDone,
  markPublishJobFailed,
  markPublishJobFailedIfClaimed,
  publishJobStillClaimed,
  publishProgressForBuy,
  releasePublishJob,
  savePublishJobIds,
  skuForBuyLine,
  type PublishJob,
} from "./shopify-publish-queue";
import { reconcileAfterShopifyPush, remainingQtyForLine, buyStillActive } from "./shopify-sync";
import { reconcilePendingUnlistsForPush } from "./shopify-unlist";
import { attachShopifyIds, listStockByBuy } from "./stock-store";
import { getBuy, listAllBuys, updateBuyShopify } from "./store";
import type { BuyRecord, CardVariant, Condition, ShopifySyncState } from "./types";
import { resolveVariant } from "./justtcg";

const CONCURRENCY = 5;
const workerState = globalThis as unknown as { citadelPublishWorker?: Promise<void> };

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

export async function refreshBuyPublishState(buyId: string): Promise<BuyRecord | null> {
  const buy = await getBuy(buyId);
  if (!buy) return null;
  const jobs = await listPublishJobs(buyId);
  if (!jobs.length) return buy;
  const products: NonNullable<ShopifySyncState["products"]> = jobs.map((job) => {
    const line = buy.lines.find((entry) => entry.id === job.lineId);
    return {
      lineId: job.lineId,
      title: line?.title ?? job.sku,
      productId: job.shopifyProductId ?? undefined,
      variantId: job.shopifyVariantId ?? undefined,
      inventoryItemId: job.shopifyInventoryItemId ?? undefined,
      error: job.status === "failed" ? job.lastError ?? "Shopify publish failed" : undefined,
    };
  });
  const progress = await publishProgressForBuy(buyId);
  const status: ShopifySyncState["status"] =
    progress.pending > 0 ? "pending" : progress.failed > 0 ? "failed" : progress.posted === progress.total && progress.total > 0 ? "synced" : buy.shopify?.status ?? "pending";
  return updateBuyShopify(buyId, {
    status,
    error: products.filter((product) => product.error).map((product) => `${product.title}: ${product.error}`).join(" | ") || undefined,
    products,
    progress,
  });
}

async function publishStillAllowed(job: PublishJob): Promise<boolean> {
  if (!(await publishJobStillClaimed(job.id))) return false;
  if (!(await buyStillActive(job.buyId))) return false;
  return true;
}

async function processJob(job: PublishJob, lookup?: { productId?: string; variantId?: string; inventoryItemId?: string }): Promise<void> {
  const buy = await getBuy(job.buyId);
  if (!buy || buy.voidedAt || !(await publishStillAllowed(job))) {
    await markPublishJobFailedIfClaimed(job.id, "Buy was voided before Shopify publish finished.", false, job.attempts);
    return;
  }
  const line = buy.lines.find((entry) => entry.id === job.lineId);
  if (!line || line.kind !== "single" || !line.condition) {
    await markPublishJobDone(job.id);
    return;
  }
  const variant = await variantForLine(line);
  if (!variant) {
    await markPublishJobFailedIfClaimed(job.id, "Could not resolve this card for Shopify.", false, job.attempts);
    await refreshBuyPublishState(buy.id);
    return;
  }

  const remaining = await remainingQtyForLine(line, variant);
  if (!(await buyStillActive(buy.id)) || remaining <= 0) {
    await markPublishJobFailedIfClaimed(job.id, "Skipped Shopify push because this card is no longer in stock.", false, job.attempts);
    await refreshBuyPublishState(buy.id);
    return;
  }

  try {
    await extendPublishJobLease(job.id);
    if (!(await publishStillAllowed(job))) {
      await markPublishJobFailedIfClaimed(job.id, "Buy was voided before Shopify publish finished.", false, job.attempts);
      return;
    }
    const stockRows = await listStockByBuy(buy.id);
    const lineCodes = stockRows
      .filter((item) => item.sourceLineKey === line.id && item.scanCode)
      .map((item) => item.scanCode);
    const { aliasesForScanCode } = await import("./scan-code");
    const scanBarcodes = [...new Set((await Promise.all(lineCodes.map(async (code) => [code, ...(await aliasesForScanCode(code))]))).flat())];
    const published = await publishLineToShopify({
      variant,
      condition: line.condition as Condition,
      retailPrice: line.market,
      cost: lineCost(buy, line),
      quantity: remaining,
      addedQuantity: job.stage === "published" ? 0 : line.qty,
      distributor: buy.payoutMode === "credit" ? "Trade-In" : "Buylist",
      scanBarcodes,
      existing: {
        productId: job.shopifyProductId ?? undefined,
        variantId: job.shopifyVariantId ?? undefined,
        inventoryItemId: job.shopifyInventoryItemId ?? undefined,
      },
      lookup,
      onProgress: async (ids) => {
        if (!(await publishStillAllowed(job))) throw new Error("Buy was voided before Shopify publish finished.");
        await extendPublishJobLease(job.id);
        await savePublishJobIds(job.id, { ...ids, stage: "product" });
      },
    });
    if (!(await publishStillAllowed(job))) {
      await reconcileAfterShopifyPush({
        buyId: buy.id,
        line,
        variant,
        productId: published.result?.productId,
        inventoryItemId: published.result?.inventoryItemId,
      });
      return;
    }
    await savePublishJobIds(job.id, {
      productId: published.result?.productId,
      variantId: published.result?.variantId,
      inventoryItemId: published.result?.inventoryItemId,
      stage: "published",
    });
    await attachShopifyIds({
      sourceBuyId: buy.id,
      sourceLineKey: line.id,
      productId: published.result?.productId,
      variantId: published.result?.variantId,
      inventoryItemId: published.result?.inventoryItemId,
    });
    const reconciled = await reconcileAfterShopifyPush({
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
    if (reconciled.aborted) {
      await markPublishJobFailedIfClaimed(job.id, "Buy or stock was removed while Shopify publish was in flight.", false, job.attempts);
    } else {
      await markPublishJobDone(job.id);
    }
  } catch (error) {
    const partial = error instanceof ShopifyPublishError ? error : undefined;
    if (!(await publishStillAllowed(job))) {
      if (partial?.productId) {
        await reconcileAfterShopifyPush({
          buyId: buy.id,
          line,
          variant,
          productId: partial.productId,
          inventoryItemId: partial.inventoryItemId,
        });
      }
      return;
    }
    if (isShopifyTimeout(error) || partial?.productId) {
      const recovered = (await lookupShopifySkus([job.sku]).catch(() => new Map())).get(job.sku);
      if (recovered?.productId) {
        await savePublishJobIds(job.id, {
          productId: recovered.productId,
          variantId: recovered.variantId,
          inventoryItemId: recovered.inventoryItemId,
          stage: "recovered",
        });
      }
    }
    if (partial?.productId) {
      await savePublishJobIds(job.id, {
        productId: partial.productId,
        variantId: partial.variantId,
        inventoryItemId: partial.inventoryItemId,
        stage: "partial",
      });
      await reconcileAfterShopifyPush({
        buyId: buy.id,
        line,
        variant,
        productId: partial.productId,
        inventoryItemId: partial.inventoryItemId,
      });
      await reconcilePendingUnlistsForPush({
        buyId: buy.id,
        sku: skuForBuyLine(line),
        barcode: barcodeFor(variant.prefix, variant.tcgId, variant.finish),
        productId: partial.productId,
        inventoryItemId: partial.inventoryItemId,
      });
    }
    const message = error instanceof Error ? error.message : "Shopify publish failed";
    await markPublishJobFailedIfClaimed(job.id, message, (isTransientPublishError(message) || isShopifyTimeout(error)) && canRetryJob(job), job.attempts);
  }
  await refreshBuyPublishState(buy.id);
}

async function runClaimedJobs(jobs: PublishJob[]): Promise<void> {
  const lookups = shopifyMode() === "live" ? await lookupShopifySkus(jobs.map((job) => job.sku).filter(Boolean)).catch(() => new Map()) : new Map();
  const groups = new Map<string, PublishJob[]>();
  for (const job of jobs) {
    const key = job.sku || job.id;
    const list = groups.get(key) ?? [];
    list.push(job);
    groups.set(key, list);
  }
  const queues = [...groups.values()];
  let index = 0;
  async function worker(): Promise<void> {
    while (index < queues.length) {
      const current = queues[index];
      index += 1;
      if (!current) continue;
      for (const job of current) {
        await processJob(job, lookups.get(job.sku));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queues.length) }, () => worker()));
}

export async function drainPublishJobs(options: { buyId?: string; maxRounds?: number } = {}): Promise<void> {
  if (await getDryRun()) return;
  if (shopifyMode() === "demo") {
    const jobs = await listPublishJobs(options.buyId);
    for (const job of jobs.filter((entry) => entry.status !== "done" && entry.status !== "canceled")) {
      await markPublishJobFailed(job.id, "Shopify credentials are not configured on this server.", false, job.attempts);
    }
    if (options.buyId) await refreshBuyPublishState(options.buyId);
    return;
  }
  const maxRounds = options.maxRounds ?? 40;
  for (let round = 0; round < maxRounds; round += 1) {
    const claimed = await claimPublishJobs(10);
    const jobs = options.buyId ? claimed.filter((job) => job.buyId === options.buyId) : claimed;
    const leftovers = options.buyId ? claimed.filter((job) => job.buyId !== options.buyId) : [];
    for (const job of leftovers) {
      await releasePublishJob(job.id);
    }
    if (!jobs.length) break;
    await runClaimedJobs(jobs);
  }
}

export async function kickPublishWorker(): Promise<void> {
  if (workerState.citadelPublishWorker) return workerState.citadelPublishWorker;
  workerState.citadelPublishWorker = (async () => {
    try {
      if (await hasQueuedPublishWork()) await drainPublishJobs();
    } finally {
      workerState.citadelPublishWorker = undefined;
    }
  })();
  return workerState.citadelPublishWorker;
}

export async function backfillUnfinishedPublishJobs(): Promise<number> {
  const buys = await listAllBuys();
  let added = 0;
  for (const buy of buys) {
    if (buy.voidedAt || buy.shopify?.status === "skipped" || buy.shopify?.status === "synced") continue;
    const before = (await listPublishJobs(buy.id)).length;
    await enqueuePublishJobsForBuy(buy);
    const jobs = await listPublishJobs(buy.id);
    added += Math.max(0, jobs.length - before);
    for (const job of jobs) {
      const product = buy.shopify?.products?.find((entry) => entry.lineId === job.lineId);
      if (product?.productId && !job.shopifyProductId) {
        await savePublishJobIds(job.id, {
          productId: product.productId,
          variantId: product.variantId,
          inventoryItemId: product.inventoryItemId,
        });
      }
      if (job.status === "done") continue;
    }
  }
  return added;
}

export async function sweepPublishJobs(): Promise<void> {
  await backfillUnfinishedPublishJobs();
  if (await hasQueuedPublishWork()) await kickPublishWorker();
}
