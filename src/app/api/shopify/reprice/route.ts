import { priceSyncStatus, refreshOpenStockMarkets, runPriceSync, scheduledRepriceDue, listPriceSyncRuns } from "@/lib/reprice";
import { rateLimit, requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const status = await priceSyncStatus();
  return Response.json(status, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot reprice Shopify products." }, { status: 403 });
  }
  if (!rateLimit(`reprice:${identity.sub}`, 4, 60_000)) {
    return Response.json({ error: "Price sync is rate limited." }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as { trigger?: string } | null;
  const history = await listPriceSyncRuns(10);
  const trigger = body?.trigger === "scheduled" && scheduledRepriceDue(new Date(), history) ? "scheduled" : "manual";
  try {
    const run = await runPriceSync(trigger);
    await refreshOpenStockMarkets().catch(() => 0);
    const status = await priceSyncStatus();
    return Response.json({ run, ...status }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    await refreshOpenStockMarkets().catch(() => 0);
    const message = error instanceof Error ? error.message : "Price sync failed";
    return Response.json({ error: message }, { status: 409 });
  }
}
