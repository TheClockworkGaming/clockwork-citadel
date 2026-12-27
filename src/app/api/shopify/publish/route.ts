import { resolveVariant } from "@/lib/justtcg";
import { rateLimit, requireStaff } from "@/lib/staff-auth";
import { publishLineToShopify } from "@/lib/shopify";
import { CONDITIONS, type Condition } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot publish to Shopify." }, { status: 403 });
  }
  if (!rateLimit(`shopify:${identity.sub}`, 8, 60_000)) {
    return Response.json({ error: "Shopify publish is rate limited." }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as {
    variantId?: string;
    condition?: Condition;
    retailPrice?: number;
    cost?: number;
    quantity?: number;
    distributor?: "Buylist" | "Trade-In";
  } | null;
  const variant = body?.variantId ? await resolveVariant(body.variantId) : undefined;
  if (!variant || !body?.condition || !CONDITIONS.includes(body.condition)) {
    return Response.json({ error: "Pick a catalog variant and condition." }, { status: 400 });
  }
  try {
    const result = await publishLineToShopify({
      variant,
      condition: body.condition,
      retailPrice: Number(body.retailPrice ?? variant.market),
      cost: Number(body.cost ?? 0),
      quantity: Math.max(1, Math.min(8, Math.floor(Number(body.quantity ?? 1)))),
      distributor: body.distributor === "Trade-In" ? "Trade-In" : "Buylist",
    });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shopify publish failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
