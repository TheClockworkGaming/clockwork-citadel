import { requireStaff } from "@/lib/staff-auth";
import { listBuys } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const buys = await listBuys();
  return Response.json({ buys }, { headers: { "cache-control": "private, no-store" } });
}
