import { priceSingle } from "./buy-scale";
import { sql } from "./db";
import type { CardVariant, GamePrefix } from "./types";

export type BuylistItem = {
  id: string;
  prefix: GamePrefix;
  name: string;
  setName: string;
  number: string;
  finish: string;
  market: number;
  cashOffer: number;
  creditOffer: number;
  hotlist: boolean;
  addedAt: string;
  variant: CardVariant;
};

type BuylistRow = {
  id: string;
  prefix: GamePrefix;
  name: string;
  set_name: string;
  collector_number: string;
  finish: string;
  market: string | number;
  cash_offer: string | number;
  credit_offer: string | number;
  hotlist: boolean;
  added_at: string | Date;
  payload: CardVariant | string;
};

function toItem(row: BuylistRow): BuylistItem {
  const variant = typeof row.payload === "string" ? (JSON.parse(row.payload) as CardVariant) : row.payload;
  return {
    id: row.id,
    prefix: row.prefix,
    name: row.name,
    setName: row.set_name,
    number: row.collector_number,
    finish: row.finish,
    market: Number(row.market),
    cashOffer: Number(row.cash_offer),
    creditOffer: Number(row.credit_offer),
    hotlist: Boolean(row.hotlist),
    addedAt: new Date(row.added_at).toISOString(),
    variant,
  };
}

export function offersForVariant(variant: CardVariant): { cashOffer: number; creditOffer: number } {
  return {
    cashOffer: priceSingle({ prefix: variant.prefix, market: variant.market, condition: "NM", payout: "cash", hotlist: variant.hotlist }).offer,
    creditOffer: priceSingle({ prefix: variant.prefix, market: variant.market, condition: "NM", payout: "credit", hotlist: variant.hotlist }).offer,
  };
}

export async function listBuylist(): Promise<BuylistItem[]> {
  const rows = await sql<BuylistRow>("select * from buylist_items order by added_at desc");
  return rows.map(toItem);
}

export async function upsertBuylistVariant(variant: CardVariant): Promise<void> {
  const offers = offersForVariant(variant);
  await sql(
    `insert into buylist_items (
      id, prefix, name, set_name, collector_number, finish, market, cash_offer, credit_offer, hotlist, payload
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
    on conflict (id) do update set
      market = excluded.market,
      cash_offer = excluded.cash_offer,
      credit_offer = excluded.credit_offer,
      hotlist = excluded.hotlist,
      payload = excluded.payload`,
    [
      variant.id,
      variant.prefix,
      variant.name,
      variant.setName,
      variant.number,
      variant.finish,
      variant.market,
      offers.cashOffer,
      offers.creditOffer,
      Boolean(variant.hotlist),
      JSON.stringify(variant),
    ],
  );
}

export async function clearBuylist(): Promise<void> {
  await sql("delete from buylist_items");
}

export async function getPublicBuylistEnabled(): Promise<boolean> {
  const rows = await sql<{ value: unknown }>("select value from settings where key = $1", ["public_buylist"]);
  return rows[0]?.value === true || rows[0]?.value === "true";
}

export async function setPublicBuylistEnabled(enabled: boolean): Promise<void> {
  await sql(
    `insert into settings (key, value) values ($1, $2::jsonb)
     on conflict (key) do update set value = excluded.value`,
    ["public_buylist", JSON.stringify(enabled)],
  );
}
