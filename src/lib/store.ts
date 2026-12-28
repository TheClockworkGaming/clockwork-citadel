import { sql } from "./db";
import { SAMPLE_INVENTORY, SAMPLE_SEALED_INVENTORY } from "./sample-catalog";
import type { BuyRecord, CardVariant, CustomerInfo, PayoutMode, QuoteLine } from "./types";

type InventoryRow = { variant_id: string; qty: number };
type SealedRow = { sku: string; qty: number };
type BuyRow = {
  id: string;
  created_at: string | Date;
  payout_mode: PayoutMode;
  payout_total: string | number;
  cash_total: string | number;
  credit_total: string | number;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  under_18: boolean;
  owner_approval: boolean;
  agreement_required: boolean;
  payload: { lines: QuoteLine[] } | string;
  idempotency_key?: string | null;
};
type SettingRow = { key: string; value: unknown };

async function ensureSeeded(): Promise<void> {
  const rows = await sql<{ n: string }>("select count(*)::text as n from inventory");
  if (Number(rows[0]?.n ?? 0) > 0) return;
  for (const [variantId, qty] of Object.entries(SAMPLE_INVENTORY)) {
    await sql("insert into inventory (variant_id, qty) values ($1, $2) on conflict (variant_id) do nothing", [
      variantId,
      qty,
    ]);
  }
  for (const [sku, qty] of Object.entries(SAMPLE_SEALED_INVENTORY)) {
    await sql("insert into sealed_inventory (sku, qty) values ($1, $2) on conflict (sku) do nothing", [sku, qty]);
  }
}

export async function saveLiveVariants(variants: CardVariant[]): Promise<void> {
  if (!variants.length) return;
  const ids = variants.map((variant) => variant.id);
  const payloads = variants.map((variant) => JSON.stringify(variant));
  await sql(
    `insert into live_variants (id, payload, updated_at)
     select id, payload::jsonb, now()
     from unnest($1::text[], $2::text[]) as rows(id, payload)
     on conflict (id) do update set payload = excluded.payload, updated_at = now()`,
    [ids, payloads],
  );
}

export async function getLiveVariant(id: string): Promise<CardVariant | null> {
  const rows = await sql<{ payload: CardVariant | string }>("select payload from live_variants where id = $1", [id]);
  const payload = rows[0]?.payload;
  if (!payload) return null;
  return typeof payload === "string" ? (JSON.parse(payload) as CardVariant) : payload;
}

export async function getInventory(): Promise<Record<string, number>> {
  await ensureSeeded();
  const rows = await sql<InventoryRow>("select variant_id, qty from inventory");
  return Object.fromEntries(rows.map((r) => [r.variant_id, Number(r.qty)]));
}

export async function getSealedInventory(): Promise<Record<string, number>> {
  await ensureSeeded();
  const rows = await sql<SealedRow>("select sku, qty from sealed_inventory");
  return Object.fromEntries(rows.map((r) => [r.sku, Number(r.qty)]));
}

export async function addInventory(variantId: string, qty: number): Promise<void> {
  await sql(
    `insert into inventory (variant_id, qty) values ($1, $2)
     on conflict (variant_id) do update set qty = inventory.qty + excluded.qty`,
    [variantId, qty],
  );
}

export async function addSealedInventory(sku: string, qty: number): Promise<void> {
  await sql(
    `insert into sealed_inventory (sku, qty) values ($1, $2)
     on conflict (sku) do update set qty = sealed_inventory.qty + excluded.qty`,
    [sku, qty],
  );
}

export async function getNewSetPause(): Promise<boolean> {
  const rows = await sql<SettingRow>("select key, value from settings where key = $1", ["new_set_pause"]);
  const value = rows[0]?.value;
  return value === true || value === "true";
}

export async function setNewSetPause(pause: boolean): Promise<void> {
  await sql(
    `insert into settings (key, value) values ($1, $2::jsonb)
     on conflict (key) do update set value = excluded.value`,
    ["new_set_pause", JSON.stringify(pause)],
  );
}

function parsePayload(payload: BuyRow["payload"]): { lines: QuoteLine[]; shopify?: BuyRecord["shopify"] } {
  if (typeof payload === "string") return JSON.parse(payload) as { lines: QuoteLine[]; shopify?: BuyRecord["shopify"] };
  return payload;
}

function toBuy(row: BuyRow): BuyRecord {
  return {
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    payoutMode: row.payout_mode,
    payoutTotal: Number(row.payout_total),
    cashTotal: Number(row.cash_total),
    creditTotal: Number(row.credit_total),
    customer: {
      name: row.customer_name,
      phone: row.customer_phone,
      email: row.customer_email,
      under18: Boolean(row.under_18),
    },
    ownerApproval: Boolean(row.owner_approval),
    agreementRequired: Boolean(row.agreement_required),
    lines: parsePayload(row.payload).lines ?? [],
    shopify: parsePayload(row.payload).shopify,
  };
}

export async function listAllBuys(): Promise<BuyRecord[]> {
  const rows = await sql<BuyRow>(
    `select id, created_at, payout_mode, payout_total, cash_total, credit_total,
            customer_name, customer_phone, customer_email, under_18, owner_approval,
            agreement_required, payload
     from buys order by created_at desc`,
  );
  return rows.map(toBuy);
}

export async function listBuys(): Promise<BuyRecord[]> {
  const rows = await sql<BuyRow>(
    `select id, created_at, payout_mode, payout_total, cash_total, credit_total,
            customer_name, customer_phone, customer_email, under_18, owner_approval,
            agreement_required, payload
     from buys order by created_at desc limit 200`,
  );
  return rows.map(toBuy);
}

export async function getBuy(id: string): Promise<BuyRecord | null> {
  const rows = await sql<BuyRow>(
    `select id, created_at, payout_mode, payout_total, cash_total, credit_total,
            customer_name, customer_phone, customer_email, under_18, owner_approval,
            agreement_required, payload
     from buys where id = $1`,
    [id],
  );
  return rows[0] ? toBuy(rows[0]) : null;
}

export async function getBuyByIdempotencyKey(key: string): Promise<BuyRecord | null> {
  const rows = await sql<BuyRow>(
    `select id, created_at, payout_mode, payout_total, cash_total, credit_total,
            customer_name, customer_phone, customer_email, under_18, owner_approval,
            agreement_required, payload
     from buys where idempotency_key = $1`,
    [key],
  );
  return rows[0] ? toBuy(rows[0]) : null;
}

export async function saveBuy(input: {
  id: string;
  payoutMode: PayoutMode;
  payoutTotal: number;
  cashTotal: number;
  creditTotal: number;
  customer: CustomerInfo;
  ownerApproval: boolean;
  agreementRequired: boolean;
  lines: QuoteLine[];
  idempotencyKey?: string | null;
}): Promise<BuyRecord> {
  await sql(
    `insert into buys (
      id, payout_mode, payout_total, cash_total, credit_total,
      customer_name, customer_phone, customer_email, under_18,
      owner_approval, agreement_required, payload, idempotency_key
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)`,
    [
      input.id,
      input.payoutMode,
      input.payoutTotal,
      input.cashTotal,
      input.creditTotal,
      input.customer.name.slice(0, 120),
      input.customer.phone.slice(0, 40),
      input.customer.email.slice(0, 120),
      input.customer.under18,
      input.ownerApproval,
      input.agreementRequired,
      JSON.stringify({ lines: input.lines, shopify: { status: "pending" } }),
      input.idempotencyKey ?? null,
    ],
  );
  const saved = await getBuy(input.id);
  if (!saved) throw new Error("Buy was not saved");
  return saved;
}

export async function sumBuyPayoutsSince(startIso: string): Promise<number> {
  const rows = await sql<{ total: string | number }>(
    "select coalesce(sum(payout_total), 0) as total from buys where created_at >= $1",
    [startIso],
  );
  return Number(rows[0]?.total ?? 0);
}

export async function deleteBuy(id: string): Promise<boolean> {
  const buy = await getBuy(id);
  if (!buy) return false;
  await sql("delete from buys where id = $1", [id]);
  return !(await getBuy(id));
}

export async function updateBuyShopify(id: string, shopify: NonNullable<BuyRecord["shopify"]>): Promise<BuyRecord> {
  const buy = await getBuy(id);
  if (!buy) throw new Error("Buy not found");
  await sql("update buys set payload = $2::jsonb where id = $1", [
    id,
    JSON.stringify({ lines: buy.lines, shopify }),
  ]);
  const saved = await getBuy(id);
  if (!saved) throw new Error("Buy was not saved");
  return saved;
}
