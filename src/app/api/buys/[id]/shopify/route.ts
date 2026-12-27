import { syncBuyToShopify } from "@/lib/shopify-sync";
import { getBuy } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^CWBUY-[A-Z0-9-]{6,40}$/.test(id)) {
    return Response.json({ error: "Unknown buy id" }, { status: 400 });
  }
  const buy = await getBuy(id);
  if (!buy) return Response.json({ error: "Buy not found" }, { status: 404 });
  const synced = await syncBuyToShopify(buy);
  return Response.json({ buy: synced }, { headers: { "cache-control": "private, no-store" } });
}
