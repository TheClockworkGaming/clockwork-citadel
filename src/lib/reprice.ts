import { roundMoney } from "./money";
import { sql } from "./db";
import { fetchFreshMarketPrices, type FreshPriceRequest } from "./justtcg";
import { isShopifyTimeout, shopifyGraphql, shopifyMode, SHOPIFY_API_VERSION } from "./shopify";
import { tcgplayerIdFromStock } from "./catalog-ids";
import { listStock, refreshStockMarket, type StockItem } from "./stock-store";
import type { BuyRecord, Condition, GamePrefix } from "./types";

export const REPRICE_SCHEDULE_NOTE = "Daily at 8:00 AM ET";
export const REPRICE_TIME_ZONE = "America/New_York";

export type PriceSyncTrigger = "manual" | "auto" | "scheduled";
export type PriceSyncStatus = "ok" | "partial" | "failed";

export type PriceChange = {
  title: string;
  productId: string;
  variantId: string;
  oldPrice: number;
  newPrice: number;
};

export type PriceSyncError = {
  title: string;
  message: string;
};

export type PriceSyncRun = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  trigger: PriceSyncTrigger;
  status: PriceSyncStatus;
  checkedCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedOutOfStockCount: number;
  errorCount: number;
  changes: PriceChange[];
  errors: PriceSyncError[];
};

export type TrackedSingle = {
  title: string;
  productId: string;
  variantId: string;
  variantKey?: string;
  prefix?: GamePrefix;
  name?: string;
  setName?: string;
  number?: string;
  finish?: string;
  condition?: Condition;
  tcgplayerId?: string;
};

export type LiveVariantState = {
  variantId: string;
  productId: string;
  title: string;
  status: string;
  price: number;
  inventoryQuantity: number | null;
};

export type RepriceDeps = {
  listTracked: () => Promise<TrackedSingle[]>;
  readVariants: (tracked: TrackedSingle[]) => Promise<Array<LiveVariantState | null>>;
  fetchPrices: (requests: FreshPriceRequest[]) => Promise<Map<string, number | null>>;
  updatePrice: (productId: string, variantId: string, price: number) => Promise<void>;
  saveRun: (run: PriceSyncRun) => Promise<void>;
  refreshStock?: (input: { name: string; setName?: string; number?: string; finish?: string; condition?: string; market: number }) => Promise<number>;
  now?: () => Date;
};

type RunRow = {
  id: string;
  started_at: string | Date;
  finished_at: string | Date | null;
  trigger: PriceSyncTrigger;
  status: PriceSyncStatus;
  checked_count: number;
  updated_count: number;
  unchanged_count: number;
  skipped_out_of_stock_count: number;
  error_count: number;
  changes: PriceChange[] | string;
  errors: PriceSyncError[] | string;
};

const runLock = globalThis as unknown as { citadelRepriceRunning?: boolean };

export class PriceSyncBusyError extends Error {
  constructor() {
    super("A price sync is already running.");
    this.name = "PriceSyncBusyError";
  }
}

function parseJson<T>(value: T | string): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : value;
}

function toRun(row: RunRow): PriceSyncRun {
  return normalizeRunCounts({
    id: row.id,
    startedAt: new Date(row.started_at).toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    trigger: row.trigger,
    status: row.status,
    checkedCount: Number(row.checked_count),
    updatedCount: Number(row.updated_count),
    unchangedCount: Number(row.unchanged_count),
    skippedOutOfStockCount: Number(row.skipped_out_of_stock_count),
    errorCount: Number(row.error_count),
    changes: parseJson(row.changes) ?? [],
    errors: parseJson(row.errors) ?? [],
  });
}

export function normalizeRunCounts(run: PriceSyncRun): PriceSyncRun {
  const changes = Array.isArray(run.changes) ? run.changes : [];
  const errors = Array.isArray(run.errors) ? run.errors : [];
  const updatedCount = Math.max(run.updatedCount, changes.length);
  let unchangedCount = run.unchangedCount;
  if (updatedCount > run.updatedCount) {
    unchangedCount = Math.max(0, run.unchangedCount - (updatedCount - run.updatedCount));
  }
  const namedErrors = errors.filter((error) => !error.message.startsWith("Skipped:"));
  const skipNotes = errors.filter((error) => error.message.startsWith("Skipped:"));
  const errorCount = Math.max(run.errorCount, namedErrors.length);
  const accounted = updatedCount + unchangedCount + run.skippedOutOfStockCount + errorCount;
  const missing = Math.max(0, run.checkedCount - accounted);
  const missingTitle = namedErrors.find((error) => error.title && error.title !== "Price sync")?.title;
  return {
    ...run,
    changes,
    errors: [
      ...(missing
        ? [...namedErrors, {
            title: "Price sync",
            message: missingTitle
              ? `${missingTitle} had no Shopify variant to reprice.`
              : `${missing} checked item${missing === 1 ? "" : "s"} had no Shopify variant to reprice. The card name was not stored on that run.`,
          }]
        : namedErrors),
      ...skipNotes,
    ],
    updatedCount,
    unchangedCount,
    errorCount: errorCount + missing,
    checkedCount: updatedCount + unchangedCount + run.skippedOutOfStockCount + errorCount + missing,
  };
}

export function usableMarketPrice(value: unknown): number | null {
  const price = Number(value);
  if (!Number.isFinite(price) || price <= 0) return null;
  return roundMoney(price);
}

export function pricesDiffer(current: number, next: number): boolean {
  return roundMoney(current).toFixed(2) !== roundMoney(next).toFixed(2);
}

export function etDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: REPRICE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function etHour(date: Date): number {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: REPRICE_TIME_ZONE,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return Number(hour);
}

export function scheduledRepriceDue(now: Date, runs: PriceSyncRun[]): boolean {
  if (etHour(now) < 8) return false;
  const today = etDateKey(now);
  return !runs.some(
    (run) =>
      (run.trigger === "scheduled" || run.trigger === "auto") &&
      run.finishedAt &&
      run.status !== "failed" &&
      etDateKey(new Date(run.finishedAt)) === today,
  );
}

export function trackedSinglesFromBuys(buys: BuyRecord[]): TrackedSingle[] {
  const byVariant = new Map<string, TrackedSingle>();
  for (const buy of buys) {
    for (const product of buy.shopify?.products ?? []) {
      if (!product.productId || product.error) continue;
      const line = buy.lines.find((entry) => entry.id === product.lineId);
      if (line && line.kind !== "single") continue;
      const variantId = product.variantId || product.productId;
      if (byVariant.has(variantId)) continue;
      const tcgplayerId = line?.variantId ? line.variantId.split("-").slice(1, -1).join("-") : undefined;
      byVariant.set(variantId, {
        title: product.title || line?.title || variantId,
        productId: product.productId,
        variantId: product.variantId ?? "",
        variantKey: line?.variantId,
        prefix: line?.prefix,
        name: line?.name,
        setName: line?.setName,
        number: line?.number,
        finish: line?.finish,
        condition: line?.condition as Condition | undefined,
        tcgplayerId: tcgplayerId && /^\d+$/.test(tcgplayerId) ? tcgplayerId : undefined,
      });
    }
  }
  return [...byVariant.values()];
}

export function trackedSinglesFromStock(items: StockItem[]): TrackedSingle[] {
  const byVariant = new Map<string, TrackedSingle>();
  for (const item of items) {
    if (item.status !== "in_stock" || item.category !== "single") continue;
    if (!item.shopifyProductId) continue;
    const variantId = item.shopifyVariantId || item.shopifyProductId;
    if (byVariant.has(variantId)) continue;
    const tcgplayerId = tcgplayerIdFromStock(item);
    byVariant.set(variantId, {
      title: item.name,
      productId: item.shopifyProductId,
      variantId: item.shopifyVariantId ?? "",
      variantKey: item.variantId ?? undefined,
      prefix: item.prefix as GamePrefix,
      name: item.name,
      setName: item.setName,
      number: item.number,
      finish: item.finish,
      condition: item.condition as Condition,
      tcgplayerId: tcgplayerId || undefined,
    });
  }
  return [...byVariant.values()];
}

export async function savePriceSyncRun(run: PriceSyncRun): Promise<void> {
  await sql(
    `insert into price_sync_runs (
      id, started_at, finished_at, trigger, status,
      checked_count, updated_count, unchanged_count, skipped_out_of_stock_count, error_count,
      changes, errors
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb)
    on conflict (id) do update set
      finished_at = excluded.finished_at,
      status = excluded.status,
      checked_count = excluded.checked_count,
      updated_count = excluded.updated_count,
      unchanged_count = excluded.unchanged_count,
      skipped_out_of_stock_count = excluded.skipped_out_of_stock_count,
      error_count = excluded.error_count,
      changes = excluded.changes,
      errors = excluded.errors
    where price_sync_runs.checked_count <= excluded.checked_count`,
    [
      run.id,
      run.startedAt,
      run.finishedAt,
      run.trigger,
      run.status,
      run.checkedCount,
      run.updatedCount,
      run.unchangedCount,
      run.skippedOutOfStockCount,
      run.errorCount,
      JSON.stringify(run.changes),
      JSON.stringify(run.errors),
    ],
  );
}

export async function listPriceSyncRuns(limit = 10): Promise<PriceSyncRun[]> {
  const rows = await sql<RunRow>(
    `select id, started_at, finished_at, trigger, status,
            checked_count, updated_count, unchanged_count, skipped_out_of_stock_count, error_count,
            changes, errors
     from price_sync_runs
     order by started_at desc
     limit $1`,
    [Math.max(limit * 4, 40)],
  );
  return dedupePriceSyncRuns(rows.map(toRun)).slice(0, limit);
}

export function dedupePriceSyncRuns(runs: PriceSyncRun[]): PriceSyncRun[] {
  const byId = new Map<string, PriceSyncRun>();
  for (const run of runs) {
    const current = byId.get(run.id);
    if (!current || runScore(run) > runScore(current)) byId.set(run.id, run);
  }
  const byKey = new Map<string, PriceSyncRun>();
  for (const run of byId.values()) {
    const minute = run.startedAt.slice(0, 16);
    const key = `${run.trigger}|${minute}`;
    const current = byKey.get(key);
    if (!current || runScore(run) > runScore(current)) byKey.set(key, run);
  }
  return [...byKey.values()].sort((a, b) => (b.finishedAt ?? b.startedAt).localeCompare(a.finishedAt ?? a.startedAt));
}

function runScore(run: PriceSyncRun): number {
  return run.checkedCount * 100 + run.updatedCount + run.changes.length;
}

const VARIANT_NODES_QUERY = `query CitadelRepriceVariants($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on ProductVariant {
      id
      price
      inventoryQuantity
      product { id status title }
    }
  }
}`;

const PRODUCT_VARIANT_QUERY = `query CitadelRepriceProduct($id: ID!) {
  product(id: $id) {
    id
    status
    title
    variants(first: 1) { nodes { id price inventoryQuantity } }
  }
}`;

const PRICE_UPDATE_MUTATION = `mutation CitadelRepriceVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id price }
    userErrors { field message }
  }
}`;

async function readLiveVariants(tracked: TrackedSingle[]): Promise<Map<string, LiveVariantState | null>> {
  const found = new Map<string, LiveVariantState | null>();
  const withVariant = tracked.filter((item) => item.variantId.startsWith("gid://shopify/ProductVariant/"));
  for (let index = 0; index < withVariant.length; index += 50) {
    const batch = withVariant.slice(index, index + 50);
    const json = (await shopifyGraphql(VARIANT_NODES_QUERY, { ids: batch.map((item) => item.variantId) })) as {
      data?: {
        nodes?: Array<{
          id?: string;
          price?: string;
          inventoryQuantity?: number | null;
          product?: { id?: string; status?: string; title?: string };
        } | null>;
      };
    };
    for (const node of json.data?.nodes ?? []) {
      if (!node?.id || !node.product?.id) continue;
      found.set(node.id, {
        variantId: node.id,
        productId: node.product.id,
        title: node.product.title ?? node.id,
        status: node.product.status ?? "",
        price: Number(node.price),
        inventoryQuantity: node.inventoryQuantity ?? null,
      });
    }
    for (const item of batch) {
      if (!found.has(item.variantId)) found.set(item.variantId, null);
    }
  }

  for (const item of tracked.filter((entry) => !entry.variantId.startsWith("gid://shopify/ProductVariant/"))) {
    const json = (await shopifyGraphql(PRODUCT_VARIANT_QUERY, { id: item.productId })) as {
      data?: {
        product?: {
          id?: string;
          status?: string;
          title?: string;
          variants?: { nodes?: Array<{ id?: string; price?: string; inventoryQuantity?: number | null }> };
        } | null;
      };
    };
    const product = json.data?.product;
    const variant = product?.variants?.nodes?.[0];
    if (!product?.id || !variant?.id) {
      found.set(item.productId, null);
      continue;
    }
    item.variantId = variant.id;
    found.set(item.productId, {
      variantId: variant.id,
      productId: product.id,
      title: product.title ?? item.title,
      status: product.status ?? "",
      price: Number(variant.price),
      inventoryQuantity: variant.inventoryQuantity ?? null,
    });
  }
  return found;
}

export async function withTimeoutRetry<T>(work: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      lastError = error;
      if (!isShopifyTimeout(error) || attempt === attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Shopify price update failed");
}

async function updateShopifyPrice(productId: string, variantId: string, price: number): Promise<void> {
  const json = (await withTimeoutRetry(() =>
    shopifyGraphql(PRICE_UPDATE_MUTATION, {
      productId,
      variants: [{ id: variantId, price: price.toFixed(2) }],
    }),
  )) as {
    data?: { productVariantsBulkUpdate?: { userErrors?: Array<{ message?: string }> } };
  };
  const errors = json.data?.productVariantsBulkUpdate?.userErrors ?? [];
  if (errors.length) {
    throw new Error(errors.map((error) => error.message).filter(Boolean).join("; ") || "Shopify price update failed");
  }
}

export function liveRepriceDeps(): RepriceDeps {
  return {
    listTracked: async () => trackedSinglesFromStock(await listStock()),
    readVariants: async (tracked) => {
      const found = await withTimeoutRetry(() => readLiveVariants(tracked));
      return tracked.map((item) => found.get(item.variantId || item.productId) ?? null);
    },
    fetchPrices: (requests) => withTimeoutRetry(() => fetchFreshMarketPrices(requests)),
    updatePrice: updateShopifyPrice,
    saveRun: savePriceSyncRun,
    refreshStock: refreshStockMarket,
  };
}

const liveDeps = liveRepriceDeps();

export async function runPriceSync(trigger: PriceSyncTrigger, deps: RepriceDeps = liveDeps): Promise<PriceSyncRun> {
  return runPriceSyncInternal(trigger, deps, null);
}

export async function runPriceSyncChunk(
  trigger: PriceSyncTrigger,
  cursor: number,
  limit: number,
  existing: PriceSyncRun | null,
  tracked: TrackedSingle[],
  deps: RepriceDeps = liveDeps,
): Promise<{ run: PriceSyncRun; cursor: number; done: boolean }> {
  const slice = tracked.slice(cursor, cursor + limit);
  const run = await runPriceSyncInternal(trigger, {
    ...deps,
    listTracked: async () => slice,
  }, existing);
  const next = cursor + slice.length;
  return { run, cursor: next, done: next >= tracked.length };
}

async function runPriceSyncInternal(trigger: PriceSyncTrigger, deps: RepriceDeps, existing: PriceSyncRun | null): Promise<PriceSyncRun> {
  if (runLock.citadelRepriceRunning) {
    throw new PriceSyncBusyError();
  }
  runLock.citadelRepriceRunning = true;
  const started = deps.now?.() ?? new Date();
  const run: PriceSyncRun = existing
    ? { ...existing, finishedAt: null, status: "failed" }
    : {
        id: `reprice-${started.getTime().toString(36)}`,
        startedAt: started.toISOString(),
        finishedAt: null,
        trigger,
        status: "failed",
        checkedCount: 0,
        updatedCount: 0,
        unchangedCount: 0,
        skippedOutOfStockCount: 0,
        errorCount: 0,
        changes: [],
        errors: [],
      };

  try {
    if (deps === liveDeps && shopifyMode() === "demo") {
      throw new Error("Shopify credentials are not configured on this server.");
    }
    const tracked = await deps.listTracked();
    const live = await deps.readVariants(tracked);
    const priceRequests: FreshPriceRequest[] = [];
    const pending: Array<{ item: TrackedSingle; state: LiveVariantState }> = [];

    tracked.forEach((item, index) => {
      try {
      const state = live[index];
      run.checkedCount += 1;
      if (!state || state.status === "ARCHIVED") {
        run.errorCount += 1;
        run.errors.push({ title: item.title, message: "Shopify variant was missing or archived. Price was left unchanged." });
        return;
      }
      if (state.inventoryQuantity === null || state.inventoryQuantity <= 0) {
        run.skippedOutOfStockCount += 1;
        run.errors.push({
          title: item.title || item.name || "Price sync",
          message: "Skipped: Shopify quantity is 0. Price was left unchanged.",
        });
        return;
      }
      if (!item.finish || !item.condition) {
        run.errorCount += 1;
        run.errors.push({ title: item.title, message: "Missing finish or condition for JustTCG lookup." });
        return;
      }
      pending.push({ item, state });
      priceRequests.push({
        key: state.variantId,
        tcgplayerId: item.tcgplayerId,
        name: item.name,
        setName: item.setName,
        number: item.number,
        finish: item.finish,
        condition: item.condition,
        prefix: item.prefix,
      });
      } catch (error) {
        run.errorCount += 1;
        run.errors.push({
          title: item.title || item.name || "Price sync",
          message: error instanceof Error ? error.message : "Price sync failed for this card",
        });
      }
    });

    const prices = priceRequests.length ? await deps.fetchPrices(priceRequests) : new Map<string, number | null>();
    for (const entry of pending) {
      try {
      const next = usableMarketPrice(prices.get(entry.state.variantId));
      if (next === null) {
        run.errorCount += 1;
        run.errors.push({
          title: entry.item.title,
          message: "JustTCG price was missing, zero, or failed. Shopify price was left unchanged.",
        });
        continue;
      }
      if (deps.refreshStock && entry.item.name) {
        await deps.refreshStock({
          name: entry.item.name,
          setName: entry.item.setName,
          number: entry.item.number,
          finish: entry.item.finish,
          condition: entry.item.condition,
          market: next,
        }).catch(() => 0);
      }
      if (!pricesDiffer(entry.state.price, next)) {
        run.unchangedCount += 1;
        continue;
      }
      try {
        await deps.updatePrice(entry.state.productId, entry.state.variantId, next);
        run.updatedCount += 1;
        run.changes.push({
          title: entry.state.title || entry.item.title,
          productId: entry.state.productId,
          variantId: entry.state.variantId,
          oldPrice: roundMoney(entry.state.price),
          newPrice: next,
        });
      } catch (error) {
        run.errorCount += 1;
        run.errors.push({
          title: entry.item.title,
          message: error instanceof Error ? error.message : "Shopify price update failed",
        });
      }
      } catch (error) {
        run.errorCount += 1;
        run.errors.push({
          title: entry.item.title || entry.item.name || "Price sync",
          message: error instanceof Error ? error.message : "Price sync failed for this card",
        });
      }
    }

    run.status = run.errorCount === 0 ? "ok" : run.updatedCount + run.unchangedCount + run.skippedOutOfStockCount > 0 ? "partial" : "failed";
  } catch (error) {
    run.status = "failed";
    run.errorCount += 1;
    run.errors.push({
      title: "Price sync",
      message: error instanceof Error ? error.message : "Price sync failed",
    });
  } finally {
    run.finishedAt = (deps.now?.() ?? new Date()).toISOString();
    await deps.saveRun(run);
    runLock.citadelRepriceRunning = false;
  }

  return run;
}

export async function refreshOpenStockMarkets(): Promise<number> {
  const items = (await listStock()).filter((item) => item.status !== "sold" && item.category === "single");
  if (!items.length) return 0;
  const requests: FreshPriceRequest[] = items.map((item) => ({
    key: item.id,
    tcgplayerId: item.barcode.split("-")[2],
    name: item.name,
    setName: item.setName,
    number: item.number,
    finish: item.finish,
    condition: item.condition,
    prefix: item.prefix as FreshPriceRequest["prefix"],
  }));
  const prices = await fetchFreshMarketPrices(requests);
  let updated = 0;
  for (const item of items) {
    const next = usableMarketPrice(prices.get(item.id));
    if (next === null) continue;
    updated += await refreshStockMarket({
      name: item.name,
      setName: item.setName,
      number: item.number,
      finish: item.finish,
      condition: item.condition,
      market: next,
    });
  }
  return updated;
}

export async function priceSyncStatus(): Promise<{
  latest: PriceSyncRun | null;
  publish: { pending: number; failed: number; posted: number; updatedAt: string | null };
  history: PriceSyncRun[];
  trackedCount: number;
  scheduleNote: string;
  scheduleDue: boolean;
  apiVersion: string;
  autoSync: {
    label: string;
    todayEt: string;
    ranToday: boolean;
    running: boolean;
    skipReason: string | null;
  };
}> {
  const { dailyAutoSyncStatus, AUTO_SYNC_LABEL } = await import("./price-sync-scheduler");
  const [history, tracked, autoSync] = await Promise.all([
    listPriceSyncRuns(10),
    listStock().then(trackedSinglesFromStock),
    dailyAutoSyncStatus().catch(() => ({
      label: AUTO_SYNC_LABEL,
      todayEt: etDateKey(new Date()),
      ranToday: false,
      running: false,
      skipReason: null,
    })),
  ]);
  const { latestPublishSummary } = await import("./shopify-publish-queue");
  const publish = await latestPublishSummary().catch(() => ({ pending: 0, failed: 0, posted: 0, updatedAt: null, failures: [] }));
  return {
    latest: history[0] ?? null,
    publish,
    history,
    trackedCount: tracked.length,
    scheduleNote: AUTO_SYNC_LABEL,
    scheduleDue: scheduledRepriceDue(new Date(), history),
    apiVersion: SHOPIFY_API_VERSION,
    autoSync,
  };
}
