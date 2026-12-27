import { resolveVariant } from "@/lib/justtcg";
import { publishLineToShopify } from "@/lib/shopify";
import { CONDITIONS, type Condition } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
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
