import { writeAudit } from "@/lib/audit";
import { skuForStockItem } from "@/lib/catalog-ids";
import { cancelPublishJobsForLine } from "@/lib/shopify-publish-queue";
import { syncShopifyAfterStockChange } from "@/lib/shopify-unlist";
import { deleteStockItem, getStock, updateStockItem } from "@/lib/stock-store";
import { requireStaff } from "@/lib/staff-auth";
import type { PayoutMode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const { id } = await context.params;
  const item = await getStock(id);
  if (!item) return Response.json({ error: "Inventory item not found." }, { status: 404 });
  return Response.json({ item }, { headers: { "cache-control": "private, no-store" } });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot change inventory." }, { status: 403 });
  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as {
    condition?: string;
    finish?: string;
    qty?: number;
    costPaid?: number;
    payoutType?: PayoutMode;
    name?: string;
    setName?: string;
    number?: string;
    prefix?: string;
    buyMarket?: number;
    currentMarket?: number;
    imageUrl?: string;
    barcode?: string;
  } | null;
  if (!body) return Response.json({ error: "Inventory update is incomplete." }, { status: 400 });
  if (body.qty != null && (!Number.isFinite(body.qty) || body.qty < 1 || body.qty > 99)) {
    return Response.json({ error: "Quantity must be between 1 and 99." }, { status: 400 });
  }
  if (body.costPaid != null && (!Number.isFinite(body.costPaid) || body.costPaid < 0)) {
    return Response.json({ error: "Paid price must be zero or more." }, { status: 400 });
  }
  const current = await getStock(id);
  if (!current) return Response.json({ error: "Inventory item not found." }, { status: 404 });
  const item = await updateStockItem(id, {
    condition: body.condition,
    finish: body.finish,
    qty: body.qty == null ? undefined : Math.floor(body.qty),
    costPaid: body.costPaid,
    payoutType: body.payoutType === "credit" ? "credit" : body.payoutType === "cash" ? "cash" : undefined,
    name: body.name,
    setName: body.setName,
    number: body.number,
    prefix: body.prefix,
    buyMarket: body.buyMarket,
    currentMarket: body.currentMarket,
    imageUrl: body.imageUrl,
    barcode: body.barcode,
  });
  return Response.json({ item }, { headers: { "cache-control": "private, no-store" } });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot change inventory." }, { status: 403 });
  const { id } = await context.params;
  const current = await getStock(id);
  if (!current) return Response.json({ error: "Inventory item not found." }, { status: 404 });
  const removed = await deleteStockItem(id);
  if (!removed) return Response.json({ error: "Inventory item not found." }, { status: 404 });
  await cancelPublishJobsForLine(current.sourceBuyId, current.sourceLineKey, skuForStockItem(current));
  const shopify = await syncShopifyAfterStockChange(current);
  await writeAudit(identity.email, "stock_removed", `${current.name} ${current.barcode} ${skuForStockItem(current)}`).catch(() => undefined);
  return Response.json({ ok: true, shopifySynced: shopify.shopifySynced, warning: shopify.warning }, { headers: { "cache-control": "private, no-store" } });
}
