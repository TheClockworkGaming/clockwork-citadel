import { buildDashboard, type RangeKey } from "@/lib/dashboard";
import { sql } from "@/lib/db";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RANGES: RangeKey[] = ["today", "7d", "30d", "month", "last_month", "year", "all", "custom"];

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const url = new URL(request.url);
  const range = (url.searchParams.get("range") ?? "30d") as RangeKey;
  const dashboard = await buildDashboard(
    RANGES.includes(range) ? range : "month",
    url.searchParams.get("start") ?? undefined,
    url.searchParams.get("end") ?? undefined,
    { game: url.searchParams.get("game") ?? "ALL", source: url.searchParams.get("source") ?? "all" },
  );
  return Response.json(dashboard, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot change goals." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as Record<string, number> | null;
  await sql(
    `insert into settings (key, value) values ('monthly_goals', $1::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [JSON.stringify({
      buySpendCap: Number(body?.buySpendCap ?? 0),
      revenueGoal: Number(body?.revenueGoal ?? 0),
      profitGoal: Number(body?.profitGoal ?? 0),
      sellThroughTarget: Number(body?.sellThroughTarget ?? 0),
    })],
  );
  return Response.json({ ok: true });
}
