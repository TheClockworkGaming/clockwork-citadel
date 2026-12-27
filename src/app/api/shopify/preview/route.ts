import { resolveVariant } from "@/lib/justtcg";
import { requireStaff } from "@/lib/staff-auth";
import { buildShopifyPreview } from "@/lib/shopify";
import type { Condition } from "@/lib/types";
import { CONDITIONS } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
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
  const preview = buildShopifyPreview({
    variant,
    condition: body.condition,
    retailPrice: Number(body.retailPrice ?? variant.market),
    cost: Number(body.cost ?? 0),
    quantity: Math.max(1, Math.min(8, Math.floor(Number(body.quantity ?? 1)))),
    distributor: body.distributor === "Trade-In" ? "Trade-In" : "Buylist",
  });
  return Response.json({ preview }, { headers: { "cache-control": "no-store" } });
}
