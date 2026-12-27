import { requireStaff } from "@/lib/staff-auth";
import { getBuy } from "@/lib/store";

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
