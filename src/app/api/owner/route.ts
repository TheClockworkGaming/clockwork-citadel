import { writeAudit, listAudit } from "@/lib/audit";
import { redactBackupPayload, staffBudgetSecrets } from "@/lib/backup-redact";
import { claimOwnerIfUnset, getBudgetSettings, ownerAccess, saveBudgetSettings, setOwnerPin } from "@/lib/owner-guard";
import { sql } from "@/lib/db";
import { rateLimit, requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function snapshot() {
  const tables = ["buys", "quotes", "stock_items", "purchase_orders", "receiving_sessions", "tcg_sales", "settings", "buylist_items"];
  const payload: Record<string, unknown> = {};
  for (const table of tables) {
    payload[table] = await sql(`select * from ${table}`);
  }
  return redactBackupPayload(payload);
}

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const url = new URL(request.url);
  if (url.searchParams.get("audit") === "1") {
    return Response.json({ entries: await listAudit(url.searchParams.get("q") ?? "") });
  }
  if (url.searchParams.get("backup")) {
    const denied = await denyUnlessOwner(identity.sub);
    if (denied) return denied;
    const rows = await sql<{ payload: unknown }>("select payload from backups where id = $1", [url.searchParams.get("backup")]);
    const payload = typeof rows[0]?.payload === "string" ? JSON.parse(rows[0].payload) : rows[0]?.payload;
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(redactBackupPayload(payload ?? {})), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="citadel-backup-${stamp}.json"`,
        "cache-control": "private, no-store",
      },
    });
  }
  const today = new Date().toISOString().slice(0, 10);
  const existingDaily = await sql<{ id: string }>("select id from backups where kind = 'daily' and created_at::date = $1::date limit 1", [today]);
  if (!existingDaily[0]) {
    await sql("insert into backups (id, kind, payload) values ($1,'daily',$2::jsonb)", [`BAK-D-${today}`, JSON.stringify(await snapshot())]);
  }
  const backups = await sql<{ id: string; created_at: string; kind: string }>("select id, created_at, kind from backups order by created_at desc limit 20");
  const access = await ownerAccess(identity.sub);
  return Response.json({
    budget: await getBudgetSettings(),
    backups,
    owner: access !== "denied",
    team: { role: access === "denied" ? "Staff" : "Owner", email: identity.email },
  });
}

async function denyUnlessOwner(sub: string): Promise<Response | null> {
  const access = await ownerAccess(sub);
  if (access === "denied") {
    return Response.json({ error: "Only the owner can change this." }, { status: 403 });
  }
  if (access === "bootstrap") await claimOwnerIfUnset(sub);
  return null;
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot change owner settings." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as {
    action?: string;
    enabled?: boolean;
    period?: "week" | "month";
    amount?: number;
    pin?: string;
    currentPin?: string;
    backupId?: string;
    confirm?: string;
  } | null;
  if (body?.action === "budget" || body?.action === "pin" || body?.action === "backup" || body?.action === "restore") {
    const denied = await denyUnlessOwner(identity.sub);
    if (denied) return denied;
  }
  if (body?.action === "budget") {
    const budget = await saveBudgetSettings({
      enabled: Boolean(body.enabled),
      period: body.period === "month" ? "month" : "week",
      amount: Number(body.amount ?? 500),
    });
    await writeAudit(identity.email, "budget_updated", `${budget.period} ${budget.amount}`);
    return Response.json({ budget });
  }
  if (body?.action === "pin" && body.pin) {
    if (!rateLimit(`pin:${identity.sub}`, 8, 60_000)) {
      return Response.json({ error: "Too many PIN changes. Wait a minute and try again." }, { status: 429 });
    }
    try {
      await setOwnerPin(body.pin, body.currentPin, identity.sub);
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Could not save the owner PIN." }, { status: 403 });
    }
    await writeAudit(identity.email, "pin_updated", "Owner PIN changed");
    return Response.json({ budget: await getBudgetSettings() });
  }
  if (body?.action === "backup") {
    const id = `BAK-${Date.now().toString(36)}`;
    await sql("insert into backups (id, kind, payload) values ($1,$2,$3::jsonb)", [id, "manual", JSON.stringify(await snapshot())]);
    await writeAudit(identity.email, "backup_created", id);
    return Response.json({ id });
  }
  if (body?.action === "restore" && body.backupId && body.confirm === "RESTORE") {
    const rows = await sql<{ payload: Record<string, Array<Record<string, unknown>>> | string }>("select payload from backups where id = $1", [body.backupId]);
    const payload = typeof rows[0]?.payload === "string" ? JSON.parse(rows[0].payload) : rows[0]?.payload;
    if (!payload) return Response.json({ error: "Backup not found" }, { status: 404 });
    const currentBudget = await sql<{ value: unknown }>("select value from settings where key = $1", ["staff_budget"]);
    const keptSecrets = staffBudgetSecrets(currentBudget[0]?.value);
    const safePayload = redactBackupPayload(payload) as Record<string, Array<Record<string, unknown>>>;
    for (const [table, records] of Object.entries(safePayload)) {
      if (!/^[a-z_]+$/.test(table) || !Array.isArray(records)) continue;
      await sql(`delete from ${table}`);
      for (const record of records) {
        const keys = Object.keys(record);
        if (!keys.length) continue;
        const columns = keys.map((key) => `"${key.replace(/"/g, "")}"`).join(", ");
        const placeholders = keys.map((_, index) => `$${index + 1}`).join(", ");
        const values = keys.map((key) => {
          const value = record[key];
          return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
        });
        await sql(`insert into ${table} (${columns}) values (${placeholders})`, values);
      }
    }
    if (keptSecrets.pinHash || keptSecrets.ownerSub) {
      const restored = await sql<{ value: unknown }>("select value from settings where key = $1", ["staff_budget"]);
      const current = restored[0]?.value;
      const parsed = typeof current === "string" ? JSON.parse(current) as Record<string, unknown> : (current && typeof current === "object" ? current as Record<string, unknown> : {});
      await sql(
        `insert into settings (key, value) values ($1, $2::jsonb)
         on conflict (key) do update set value = excluded.value`,
        ["staff_budget", JSON.stringify({ ...parsed, pinHash: keptSecrets.pinHash, ownerSub: keptSecrets.ownerSub })],
      );
    }
    await writeAudit(identity.email, "backup_restored", body.backupId);
    return Response.json({ ok: true, restored: body.backupId });
  }
  return Response.json({ error: "Unknown owner action." }, { status: 400 });
}
