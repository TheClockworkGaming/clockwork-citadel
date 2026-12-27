import { rateLimit, requireStaff } from "@/lib/staff-auth";
import { syncBuyToShopify } from "@/lib/shopify-sync";
import { getBuy } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot publish to Shopify." }, { status: 403 });
  }
  if (!rateLimit(`shopify:${identity.sub}`, 8, 60_000)) {
    return Response.json({ error: "Shopify sync is rate limited." }, { status: 429 });
  }
  const { id } = await context.params;
  if (!/^CWBUY-[A-Z0-9-]{6,40}$/.test(id)) {
    return Response.json({ error: "Unknown buy id" }, { status: 400 });
  }
  const buy = await getBuy(id);
  if (!buy) return Response.json({ error: "Buy not found" }, { status: 404 });
  const synced = await syncBuyToShopify(buy);
  return Response.json({ buy: synced }, { headers: { "cache-control": "private, no-store" } });
}
