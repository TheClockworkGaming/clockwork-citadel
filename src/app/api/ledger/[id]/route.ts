import { requireStaff } from "@/lib/staff-auth";
import { syncShopifyAfterStockChanges } from "@/lib/shopify-unlist";
import { deleteStockItem, listStockByBuy } from "@/lib/stock-store";
import { deleteBuy, getBuy } from "@/lib/store";
import { withTransaction } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const { id } = await context.params;
  if (!/^CWBUY-[A-Z0-9-]{6,40}$/.test(id)) {
    return Response.json({ error: "Unknown buy id" }, { status: 400 });
  }
  const buy = await getBuy(id);
  if (!buy) return Response.json({ error: "Buy not found" }, { status: 404 });
  return Response.json({ buy }, { headers: { "cache-control": "private, no-store" } });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot void buys." }, { status: 403 });
  const { id } = await context.params;
  if (!/^CWBUY-[A-Z0-9-]{6,40}$/.test(id)) {
    return Response.json({ error: "Unknown buy id" }, { status: 400 });
  }
  const buy = await getBuy(id);
  if (!buy) return Response.json({ error: "Buy not found" }, { status: 404 });
  const stock = (await listStockByBuy(id)).filter((item) => item.status === "in_stock" || item.status === "pulled" || item.status === "tcgplayer");
  const removed = await withTransaction(async () => {
    for (const item of stock) await deleteStockItem(item.id);
    return deleteBuy(id);
  });
  if (!removed) return Response.json({ error: "Buy not found" }, { status: 404 });
  const shopify = await syncShopifyAfterStockChanges(stock);
  return Response.json(
    { ok: true, shopifySynced: shopify.shopifySynced, warning: shopify.warning },
    { headers: { "cache-control": "private, no-store" } },
  );
}
