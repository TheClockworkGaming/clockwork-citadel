import { sql } from "./db";
import {
  formatQuoteId,
  quoteShouldExpire,
  QUOTE_STATUSES,
  type QuoteStatus,
} from "./quote-lifecycle";
import { getBuy } from "./store";
import type { RoundSnapshot } from "./quote-round-all";
import type { PayoutMode, QuoteLine } from "./types";

export type SavedQuote = {
  id: string;
  seq: number;
  status: QuoteStatus;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  staffNotes: string;
  payoutMode: PayoutMode;
  lines: QuoteLine[];
  rounding?: { snapshot: RoundSnapshot; lines: QuoteLine[] } | null;
};

type QuoteRow = {
  id: string;
  seq: number;
  status: QuoteStatus;
  created_at: string | Date;
  updated_at: string | Date;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  staff_notes: string;
  payout_mode: PayoutMode;
  payload: { lines: QuoteLine[]; rounding?: { snapshot: RoundSnapshot; lines: QuoteLine[] } | null } | string;
};

function parsePayload(payload: QuoteRow["payload"]): { lines: QuoteLine[]; rounding?: SavedQuote["rounding"] } {
  const parsed = typeof payload === "string" ? (JSON.parse(payload) as { lines: QuoteLine[]; rounding?: SavedQuote["rounding"] }) : payload;
  return { lines: parsed.lines ?? [], rounding: parsed.rounding ?? null };
}

function parseLines(payload: QuoteRow["payload"]): QuoteLine[] {
  return parsePayload(payload).lines;
}

function toQuote(row: QuoteRow): SavedQuote {
  return {
    id: row.id,
    seq: Number(row.seq),
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone,
    staffNotes: row.staff_notes,
    payoutMode: row.payout_mode,
    lines: parseLines(row.payload),
    rounding: parsePayload(row.payload).rounding ?? null,
  };
}

async function expireOldQuotes(): Promise<void> {
  const rows = await sql<QuoteRow>("select * from quotes where status in ('Draft', 'Sent')");
  for (const row of rows) {
    if (quoteShouldExpire(new Date(row.created_at).toISOString(), row.status)) {
      await sql("update quotes set status = 'Expired', updated_at = now() where id = $1", [row.id]);
    }
  }
}

const GERY_QUOTE_ID = "Q-2026-0003";
const GERY_BUY_ID = "CWBUY-MY7UT0IB-PHVQ";
const quoteBackfillState = globalThis as unknown as { citadelQuoteBackfill?: Promise<number> };

async function buyLinesForQuote(quoteId: string): Promise<QuoteLine[]> {
  const preferredBuyId = quoteId === GERY_QUOTE_ID ? GERY_BUY_ID : "";
  const stock = await sql<{ source_buy_id: string | null }>(
    `select source_buy_id from stock_items
     where source_quote_number = $1 and source_buy_id is not null
     order by intake_at desc
     limit 1`,
    [quoteId],
  );
  const buyId = preferredBuyId || stock[0]?.source_buy_id || "";
  if (!buyId) return [];
  const buy = await getBuy(buyId);
  if (!buy?.lines.length) return [];
  return buy.lines.map((line) => ({ ...line, accepted: true }));
}

/** Restore accepted/declined quotes whose lines were wiped, without touching the buy or stock. */
export async function backfillEmptyTerminalQuotes(): Promise<number> {
  quoteBackfillState.citadelQuoteBackfill ??= runQuoteBackfill().finally(() => {
    quoteBackfillState.citadelQuoteBackfill = undefined;
  });
  return quoteBackfillState.citadelQuoteBackfill;
}

async function runQuoteBackfill(): Promise<number> {
  const rows = await sql<QuoteRow>("select * from quotes where status in ('Accepted', 'Declined')");
  let restored = 0;
  for (const row of rows) {
    if (parseLines(row.payload).length > 0) continue;
    const lines = await buyLinesForQuote(row.id);
    if (!lines.length) continue;
    await sql("update quotes set payload = $2::jsonb, updated_at = updated_at where id = $1", [
      row.id,
      JSON.stringify({ lines }),
    ]);
    restored += 1;
  }
  return restored;
}

export async function listQuotes(): Promise<SavedQuote[]> {
  await expireOldQuotes();
  await backfillEmptyTerminalQuotes();
  const rows = await sql<QuoteRow>("select * from quotes order by updated_at desc limit 200");
  return rows.map(toQuote);
}

export async function getQuote(id: string): Promise<SavedQuote | null> {
  await expireOldQuotes();
  await backfillEmptyTerminalQuotes();
  const rows = await sql<QuoteRow>("select * from quotes where id = $1", [id]);
  return rows[0] ? toQuote(rows[0]) : null;
}

export async function saveQuote(input: {
  id?: string;
  status?: QuoteStatus;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  staffNotes: string;
  payoutMode: PayoutMode;
  lines: QuoteLine[];
  rounding?: SavedQuote["rounding"];
}): Promise<SavedQuote> {
  if (input.id) {
    const existing = await getQuote(input.id);
    if (!existing) throw new Error("Quote not found");
    const status = input.status && QUOTE_STATUSES.includes(input.status) ? input.status : existing.status;
    const lines =
      input.lines.length === 0 && existing.lines.length > 0 && (status === "Accepted" || status === "Declined")
        ? existing.lines
        : input.lines;
    await sql(
      `update quotes set status = $2, updated_at = now(), customer_name = $3, customer_email = $4,
        customer_phone = $5, staff_notes = $6, payout_mode = $7, payload = $8::jsonb where id = $1`,
      [
        input.id,
        status,
        input.customerName.slice(0, 120),
        input.customerEmail.slice(0, 120),
        input.customerPhone.slice(0, 40),
        input.staffNotes.slice(0, 500),
        input.payoutMode,
        JSON.stringify({ lines, rounding: input.rounding ?? null }),
      ],
    );
    const saved = await getQuote(input.id);
    if (!saved) throw new Error("Quote was not saved");
    return saved;
  }

  const status = input.status && QUOTE_STATUSES.includes(input.status) ? input.status : "Draft";
  const year = new Date().getUTCFullYear();
  const seqRows = await sql<{ n: string }>("select coalesce(max(seq), 0)::text as n from quotes where id like $1", [
    `Q-${year}-%`,
  ]);
  const seq = Number(seqRows[0]?.n ?? 0) + 1;
  const id = formatQuoteId(year, seq);
  await sql(
    `insert into quotes (
      id, seq, status, customer_name, customer_email, customer_phone, staff_notes, payout_mode, payload
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [
      id,
      seq,
      status,
      input.customerName.slice(0, 120),
      input.customerEmail.slice(0, 120),
      input.customerPhone.slice(0, 40),
      input.staffNotes.slice(0, 500),
      input.payoutMode,
      JSON.stringify({ lines: input.lines, rounding: input.rounding ?? null }),
    ],
  );
  const saved = await getQuote(id);
  if (!saved) throw new Error("Quote was not saved");
  return saved;
}

export async function deleteQuote(id: string): Promise<boolean> {
  const quote = await getQuote(id);
  if (!quote) return false;
  if (quote.status !== "Draft" && quote.status !== "Declined") {
    throw new Error("Only draft or declined quotes can be deleted.");
  }
  await sql("delete from quotes where id = $1", [id]);
  return true;
}

export function customerQuoteView(quote: SavedQuote) {
  return {
    id: quote.id,
    status: quote.status,
    customerName: quote.customerName,
    lines: quote.lines.map((line) => ({
      title: line.name ?? line.title,
      setName: line.setName ?? "",
      number: line.number ?? "",
      condition: line.condition ?? "",
      finish: line.finish ?? "",
      qty: line.qty,
      cashEach: line.cashEach,
      creditEach: line.creditEach,
      imageUrl: line.imageUrl,
      imageTcgId: line.imageTcgId,
      scryfallId: line.scryfallId,
      prefix: line.prefix,
      name: line.name,
      setCode: line.setCode,
    })),
    cashTotal: quote.lines.reduce((sum, line) => sum + line.cashEach * line.qty, 0),
    creditTotal: quote.lines.reduce((sum, line) => sum + line.creditEach * line.qty, 0),
  };
}
