import { skuFor, tcgIdFromVariantId } from "./catalog-ids";
import { sql, withTransaction } from "./db";
import type { BuyRecord, Condition, QuoteLine } from "./types";

export type PublishJobStatus = "queued" | "processing" | "done" | "failed" | "canceled";

export type PublishJob = {
  id: string;
  buyId: string;
  lineId: string;
  sku: string;
  shopifyProductId: string | null;
  shopifyVariantId: string | null;
  shopifyInventoryItemId: string | null;
  stage: string;
  status: PublishJobStatus;
  attempts: number;
  nextRetryAt: string | null;
  leaseExpiresAt: string | null;
  lastError: string | null;
};

type JobRow = {
  id: string;
  buy_id: string;
  line_id: string;
  sku: string | null;
  shopify_product_id: string | null;
  shopify_variant_id: string | null;
  shopify_inventory_item_id: string | null;
  stage: string;
  status: PublishJobStatus;
  attempts: number | string;
  next_retry_at: string | Date | null;
  lease_expires_at: string | Date | null;
  last_error: string | null;
};

const LEASE_MS = 180_000;
const MAX_ATTEMPTS = 8;

function toJob(row: JobRow): PublishJob {
  return {
    id: row.id,
    buyId: row.buy_id,
    lineId: row.line_id,
    sku: row.sku ?? "",
    shopifyProductId: row.shopify_product_id,
    shopifyVariantId: row.shopify_variant_id,
    shopifyInventoryItemId: row.shopify_inventory_item_id,
    stage: row.stage,
    status: row.status,
    attempts: Number(row.attempts ?? 0),
    nextRetryAt: row.next_retry_at ? new Date(row.next_retry_at).toISOString() : null,
    leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at).toISOString() : null,
    lastError: row.last_error,
  };
}

export function skuForBuyLine(line: QuoteLine): string {
  if (line.sku) return line.sku;
  if (!line.prefix || !line.finish || !line.condition) return "";
  const tcgId = tcgIdFromVariantId(line.variantId, line.prefix) || line.id;
  return skuFor(line.prefix, tcgId, line.finish, line.condition as Condition);
}

export function publishJobId(buyId: string, lineId: string): string {
  return `PUB-${buyId}-${lineId}`.slice(0, 180);
}

export async function enqueuePublishJobsForBuy(buy: BuyRecord): Promise<number> {
  let inserted = 0;
  for (const line of buy.lines) {
    if (line.kind !== "single" || !line.condition) continue;
    const sku = skuForBuyLine(line);
    const prior = buy.shopify?.products?.find((product) => product.lineId === line.id);
    await sql(
      `insert into shopify_publish_jobs (
         id, buy_id, line_id, sku, shopify_product_id, shopify_variant_id, shopify_inventory_item_id, stage, status
       ) values ($1, $2, $3, $4, $5, $6, $7, 'queued', 'queued')
       on conflict (buy_id, line_id) do nothing`,
      [
        publishJobId(buy.id, line.id),
        buy.id,
        line.id,
        sku || null,
        prior?.productId ?? null,
        prior?.variantId ?? null,
        prior?.inventoryItemId ?? null,
      ],
    );
    inserted += 1;
  }
  return inserted;
}

export async function listPublishJobs(buyId?: string): Promise<PublishJob[]> {
  const rows = buyId
    ? await sql<JobRow>("select * from shopify_publish_jobs where buy_id = $1 order by created_at asc", [buyId])
    : await sql<JobRow>("select * from shopify_publish_jobs order by created_at asc");
  return rows.map(toJob);
}

export async function publishProgressForBuy(buyId: string): Promise<{ posted: number; total: number; pending: number; failed: number }> {
  const rows = await sql<{ status: string; n: string }>(
    `select status, count(*)::text as n from shopify_publish_jobs where buy_id = $1 group by status`,
    [buyId],
  );
  const counts = Object.fromEntries(rows.map((row) => [row.status, Number(row.n)]));
  const total = rows.reduce((sum, row) => sum + Number(row.n), 0);
  return {
    posted: counts.done ?? 0,
    total,
    pending: (counts.queued ?? 0) + (counts.processing ?? 0),
    failed: counts.failed ?? 0,
  };
}

export type PublishFailure = {
  buyId: string;
  sku: string;
  title: string;
  error: string;
};

export type PublishSummary = {
  pending: number;
  failed: number;
  posted: number;
  updatedAt: string | null;
  failures: PublishFailure[];
};

const VOID_PUBLISH_ERRORS = [
  "Buy was voided before Shopify publish finished.",
  "Buy or stock was removed while Shopify publish was in flight.",
  "Skipped Shopify push because this card is no longer in stock.",
];

/** Drop failed jobs that belong to voided or missing buys so the header is not stuck on Publish failed. */
export async function settleStalePublishJobs(): Promise<void> {
  await sql(
    `update shopify_publish_jobs as jobs
     set status = 'canceled', stage = 'canceled', lease_expires_at = null, updated_at = now()
     where jobs.status in ('queued', 'processing', 'failed')
       and (
         not exists (select 1 from buys where buys.id = jobs.buy_id)
         or exists (select 1 from buys where buys.id = jobs.buy_id and buys.voided_at is not null)
         or jobs.last_error in ($1, $2, $3)
       )`,
    VOID_PUBLISH_ERRORS,
  );
  await sql(
    `update shopify_publish_jobs as jobs
     set status = 'done', stage = 'done', last_error = null, lease_expires_at = null, next_retry_at = null, updated_at = now()
     from buys
     where jobs.buy_id = buys.id
       and buys.voided_at is null
       and jobs.status = 'failed'
       and jobs.shopify_product_id is not null
       and coalesce(buys.payload->'shopify'->>'status', '') = 'synced'`,
  );
}

export async function latestPublishSummary(): Promise<PublishSummary> {
  await settleStalePublishJobs().catch(() => undefined);
  const rows = await sql<{
    buy_id: string;
    sku: string | null;
    line_id: string;
    status: string;
    last_error: string | null;
    next_retry_at: string | Date | null;
    attempts: number | string;
    updated_at: string | Date | null;
    payload: { lines?: Array<{ id?: string; title?: string; name?: string }> } | string | null;
  }>(
    `select jobs.buy_id, jobs.sku, jobs.line_id, jobs.status, jobs.last_error, jobs.next_retry_at, jobs.attempts, jobs.updated_at, buys.payload
     from shopify_publish_jobs jobs
     join buys on buys.id = jobs.buy_id
     where jobs.status <> 'canceled'
       and buys.voided_at is null`,
  );
  let pending = 0;
  let failed = 0;
  let posted = 0;
  let updatedAt: string | null = null;
  const failures: PublishFailure[] = [];
  for (const row of rows) {
    const stamp = row.updated_at ? new Date(row.updated_at).toISOString() : null;
    if (stamp && (!updatedAt || stamp > updatedAt)) updatedAt = stamp;
    const retrying = row.status === "failed" && Boolean(row.next_retry_at) && Number(row.attempts) < MAX_ATTEMPTS;
    if (row.status === "queued" || row.status === "processing" || retrying) {
      pending += 1;
      continue;
    }
    if (row.status === "done") {
      posted += 1;
      continue;
    }
    if (row.status === "failed") {
      failed += 1;
      const payload = typeof row.payload === "string" ? (JSON.parse(row.payload) as { lines?: Array<{ id?: string; title?: string; name?: string }> }) : row.payload;
      const line = payload?.lines?.find((entry) => entry.id === row.line_id);
      const failure = {
        buyId: row.buy_id,
        sku: row.sku ?? "",
        title: line?.name || line?.title || row.sku || row.line_id,
        error: row.last_error || "Shopify publish failed",
      };
      if (!failures.some((entry) => entry.buyId === failure.buyId && entry.title === failure.title && entry.error === failure.error)) {
        failures.push(failure);
      }
    }
  }
  return { pending, failed, posted, updatedAt, failures };
}

export async function hasQueuedPublishWork(): Promise<boolean> {
  const rows = await sql<{ n: string }>(
    `select count(*)::text as n from shopify_publish_jobs
     where status in ('queued', 'processing')
        or (status = 'failed' and attempts < $1 and (next_retry_at is null or next_retry_at <= now()))`,
    [MAX_ATTEMPTS],
  );
  return Number(rows[0]?.n ?? 0) > 0;
}

export async function claimPublishJobs(limit = 8): Promise<PublishJob[]> {
  return withTransaction(async () => {
    const candidates = await sql<JobRow>(
      `select * from shopify_publish_jobs
       where (
         status = 'queued'
         or (status = 'processing' and lease_expires_at is not null and lease_expires_at < now())
         or (status = 'failed' and attempts < $1 and next_retry_at is not null and next_retry_at <= now())
       )
       order by created_at asc
       for update skip locked
       limit $2`,
      [MAX_ATTEMPTS, limit],
    );
    const claimed: PublishJob[] = [];
    const busySkus = new Set(
      (
        await sql<{ sku: string }>(
          `select distinct sku from shopify_publish_jobs
           where status = 'processing' and lease_expires_at is not null and lease_expires_at >= now() and sku is not null`,
        )
      ).map((row) => row.sku),
    );
    for (const row of candidates) {
      const sku = row.sku ?? "";
      if (sku && busySkus.has(sku)) continue;
      const lease = new Date(Date.now() + LEASE_MS).toISOString();
      await sql(
        `update shopify_publish_jobs
         set status = 'processing',
             stage = 'processing',
             attempts = attempts + 1,
             lease_expires_at = $2,
             updated_at = now()
         where id = $1`,
        [row.id, lease],
      );
      if (sku) busySkus.add(sku);
      claimed.push(toJob({ ...row, status: "processing", attempts: Number(row.attempts) + 1, lease_expires_at: lease }));
    }
    return claimed;
  });
}

export async function savePublishJobIds(
  id: string,
  ids: { productId?: string; variantId?: string; inventoryItemId?: string; stage?: string },
): Promise<void> {
  await sql(
    `update shopify_publish_jobs
     set shopify_product_id = coalesce($2, shopify_product_id),
         shopify_variant_id = coalesce($3, shopify_variant_id),
         shopify_inventory_item_id = coalesce($4, shopify_inventory_item_id),
         stage = coalesce($5, stage),
         updated_at = now()
     where id = $1`,
    [id, ids.productId ?? null, ids.variantId ?? null, ids.inventoryItemId ?? null, ids.stage ?? null],
  );
}

export async function extendPublishJobLease(id: string): Promise<void> {
  await sql(
    `update shopify_publish_jobs
     set lease_expires_at = $2, updated_at = now()
     where id = $1 and status = 'processing'`,
    [id, new Date(Date.now() + LEASE_MS).toISOString()],
  );
}

export async function publishJobStillClaimed(id: string): Promise<boolean> {
  const rows = await sql<{ status: string }>("select status from shopify_publish_jobs where id = $1", [id]);
  return rows[0]?.status === "processing";
}

export async function markPublishJobDone(id: string): Promise<void> {
  await sql(
    `update shopify_publish_jobs
     set status = 'done', stage = 'done', last_error = null, lease_expires_at = null, next_retry_at = null, updated_at = now()
     where id = $1 and status = 'processing'`,
    [id],
  );
}

export async function markPublishJobFailed(id: string, error: string, retry: boolean, attempts: number): Promise<void> {
  const delayMs = Math.min(60_000, 500 * 2 ** Math.max(0, attempts - 1));
  await sql(
    `update shopify_publish_jobs
     set status = $2,
         stage = 'failed',
         last_error = $3,
         lease_expires_at = null,
         next_retry_at = $4,
         updated_at = now()
     where id = $1`,
    [id, "failed", error, retry ? new Date(Date.now() + delayMs).toISOString() : null],
  );
}

export async function markPublishJobFailedIfClaimed(id: string, error: string, retry: boolean, attempts: number): Promise<void> {
  const delayMs = Math.min(60_000, 500 * 2 ** Math.max(0, attempts - 1));
  await sql(
    `update shopify_publish_jobs
     set status = 'failed',
         stage = 'failed',
         last_error = $2,
         lease_expires_at = null,
         next_retry_at = $3,
         updated_at = now()
     where id = $1 and status = 'processing'`,
    [id, error, retry ? new Date(Date.now() + delayMs).toISOString() : null],
  );
}

export async function cancelPublishJobsForBuy(buyId: string): Promise<void> {
  await sql(
    `update shopify_publish_jobs
     set status = 'canceled', stage = 'canceled', lease_expires_at = null, updated_at = now()
     where buy_id = $1 and status in ('queued', 'processing', 'failed')`,
    [buyId],
  );
}

export async function cancelPublishJobsForLine(buyId: string | null, lineId: string | null, sku?: string): Promise<void> {
  if (buyId && lineId) {
    await sql(
      `update shopify_publish_jobs
       set status = 'canceled', stage = 'canceled', lease_expires_at = null, updated_at = now()
       where buy_id = $1 and line_id = $2 and status in ('queued', 'processing', 'failed')`,
      [buyId, lineId],
    );
  }
  if (sku) {
    await sql(
      `update shopify_publish_jobs
       set status = 'canceled', stage = 'canceled', lease_expires_at = null, updated_at = now()
       where sku = $1 and status in ('queued', 'processing', 'failed')`,
      [sku],
    );
  }
}

export async function releasePublishJob(id: string): Promise<void> {
  await sql(
    `update shopify_publish_jobs
     set status = 'queued', stage = 'queued', lease_expires_at = null, updated_at = now()
     where id = $1 and status = 'processing'`,
    [id],
  );
}

export async function requeueIncompletePublishJobs(buyId: string): Promise<void> {
  await sql(
    `update shopify_publish_jobs
     set status = 'queued',
         stage = 'queued',
         next_retry_at = null,
         lease_expires_at = null,
         updated_at = now()
     where buy_id = $1 and status in ('failed', 'processing', 'queued')`,
    [buyId],
  );
}

export function isTransientPublishError(message: string): boolean {
  return /throttl|timeout|network|fetch|429|5\d\d|temporar|econn|aborted|unavailable/i.test(message);
}

export function canRetryJob(job: PublishJob): boolean {
  return job.attempts < MAX_ATTEMPTS;
}
