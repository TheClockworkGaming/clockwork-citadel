import { searchCatalog } from "@/lib/justtcg";
import { GAME_PREFIXES, type GamePrefix } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const last = globalThis as unknown as { citadelSearchAt?: number };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  const gameParam = url.searchParams.get("game") ?? "ALL";
  const game = gameParam === "ALL" || GAME_PREFIXES.includes(gameParam as GamePrefix) ? (gameParam as GamePrefix | "ALL") : "ALL";

  if (query.length > 80) {
    return Response.json({ error: "Search query is too long." }, { status: 400 });
  }

  const now = Date.now();
  if (last.citadelSearchAt && now - last.citadelSearchAt < 250) {
    return Response.json({ error: "Search is limited to a few requests per second." }, { status: 429 });
  }
  last.citadelSearchAt = now;

  const result = await searchCatalog(query, game);
  return Response.json(result, { headers: { "cache-control": "no-store" } });
}
