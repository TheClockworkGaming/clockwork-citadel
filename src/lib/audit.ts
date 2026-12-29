import { sql } from "./db";
import { listQuotes } from "./quotes-store";
import { listAllBuys } from "./store";

export type AuditEntry = {
  id: string;
  createdAt: string;
  actor: string;
  action: string;
  detail: string;
};

export async function writeAudit(actor: string, action: string, detail: string): Promise<void> {
  await sql("insert into audit_log (id, actor, action, detail) values ($1,$2,$3,$4)", [
    `AUD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    actor.slice(0, 120),
    action.slice(0, 80),
    detail.slice(0, 400),
  ]);
}

async function searchIndex(): Promise<Map<string, string>> {
  const index = new Map<string, string>();
  const [buys, quotes] = await Promise.all([listAllBuys().catch(() => []), listQuotes().catch(() => [])]);
  for (const buy of buys) {
    const text = [
      buy.id,
      buy.customer.name,
      buy.customer.email,
      buy.customer.phone,
      ...buy.lines.flatMap((line) => [line.title, line.name, line.sku, line.setName, line.number, line.variantId]),
    ]
      .filter(Boolean)
      .join(" ");
    index.set(buy.id, text);
  }
  for (const quote of quotes) {
    const text = [
      quote.id,
      quote.customerName,
      quote.customerEmail,
      quote.customerPhone,
      ...quote.lines.flatMap((line) => [line.title, line.name, line.sku, line.setName, line.number, line.variantId]),
    ]
      .filter(Boolean)
      .join(" ");
    index.set(quote.id, text);
  }
  return index;
}

export async function listAudit(query = ""): Promise<AuditEntry[]> {
  const rows = await sql<{ id: string; created_at: string | Date; actor: string; action: string; detail: string }>(
    "select id, created_at, actor, action, detail from audit_log order by created_at desc limit 200",
  );
  const needle = query.trim().toLowerCase();
  const mapped = rows.map((row) => ({
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    actor: row.actor,
    action: row.action,
    detail: row.detail,
  }));
  if (!needle) return mapped;
  const index = await searchIndex();
  return mapped.filter((row) => {
    const linked = [...index.entries()]
      .filter(([id]) => row.detail.includes(id) || row.action.includes(id))
      .map(([, text]) => text)
      .join(" ");
    return `${row.action} ${row.detail} ${row.actor} ${linked}`.toLowerCase().includes(needle);
  });
}
