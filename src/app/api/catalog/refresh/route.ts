import { getCatalog } from "@/lib/justtcg";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const last = globalThis as unknown as { citadelRefreshAt?: number };

export async function POST() {
  const now = Date.now();
  if (last.citadelRefreshAt && now - last.citadelRefreshAt < 15_000) {
    return Response.json({ error: "Refresh is limited to once every 15 seconds." }, { status: 429 });
  }
  last.citadelRefreshAt = now;
  const catalog = await getCatalog(true);
  return Response.json({ catalog }, { headers: { "cache-control": "no-store" } });
}
