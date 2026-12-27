import { listBuys } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const buys = await listBuys();
  return Response.json({ buys }, { headers: { "cache-control": "private, no-store" } });
}
