import { sql } from "./db";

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

export async function listAudit(query = ""): Promise<AuditEntry[]> {
  const rows = await sql<{ id: string; created_at: string | Date; actor: string; action: string; detail: string }>(
    "select id, created_at, actor, action, detail from audit_log order by created_at desc limit 200",
  );
  const needle = query.trim().toLowerCase();
  return rows
    .map((row) => ({
      id: row.id,
      createdAt: new Date(row.created_at).toISOString(),
      actor: row.actor,
      action: row.action,
      detail: row.detail,
    }))
    .filter((row) => !needle || `${row.action} ${row.detail} ${row.actor}`.toLowerCase().includes(needle));
}
