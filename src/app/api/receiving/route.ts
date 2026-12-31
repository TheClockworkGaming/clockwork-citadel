import { completeReceiving, listPurchaseOrders, listReceivingSessions, savePurchaseOrder, type PoLine, type PurchaseOrder } from "@/lib/receiving-store";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const [orders, sessions] = await Promise.all([listPurchaseOrders(), listReceivingSessions()]);
  return Response.json({ orders, sessions }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot receive inventory." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as {
    action?: string;
    id?: string;
    supplier?: string;
    status?: PurchaseOrder["status"];
    lines?: PoLine[];
    poId?: string;
    receiveLines?: Parameters<typeof completeReceiving>[0]["lines"];
  } | null;
  if (body?.action === "po") {
    const order = await savePurchaseOrder({
      id: body.id,
      supplier: String(body.supplier ?? ""),
      status: body.status ?? "Draft",
      lines: body.lines ?? [],
    });
    return Response.json({ order, orders: await listPurchaseOrders() });
  }
  if (body?.action === "receive" && body.receiveLines?.length) {
    const session = await completeReceiving({
      supplier: String(body.supplier ?? ""),
      poId: String(body.poId ?? ""),
      lines: body.receiveLines,
    });
    return Response.json({ session, sessions: await listReceivingSessions(), orders: await listPurchaseOrders() });
  }
  return Response.json({ error: "Unknown receiving action." }, { status: 400 });
}
