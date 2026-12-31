import { copyCapForMarket, priceSingle } from "@/lib/buy-scale";
import { saveLiveVariants } from "@/lib/store";
import { requireStaff } from "@/lib/staff-auth";
import { CONDITIONS, GAME_PREFIXES, type CardVariant, type Condition, type GamePrefix } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot add custom cards." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    prefix?: GamePrefix;
    setName?: string;
    finish?: string;
    condition?: Condition;
    qty?: number;
    market?: number;
    cashEach?: number;
    creditEach?: number;
  } | null;
  const name = String(body?.name ?? "").trim().slice(0, 120);
  const prefix = body?.prefix;
  const condition = body?.condition;
  const market = Number(body?.market);
  if (!name || !prefix || !GAME_PREFIXES.includes(prefix) || !condition || !CONDITIONS.includes(condition)) {
    return Response.json({ error: "Custom card needs a name, game, and condition." }, { status: 400 });
  }
  if (!Number.isFinite(market) || market < 0) {
    return Response.json({ error: "Market price must be zero or more." }, { status: 400 });
  }
  const finish = String(body?.finish ?? "Normal").trim().slice(0, 40) || "Normal";
  const id = `CUSTOM-${prefix}-${Date.now().toString(36)}`;
  const variant: CardVariant = {
    id,
    cardId: id,
    prefix,
    name,
    setName: String(body?.setName ?? "Custom").slice(0, 80) || "Custom",
    setCode: "CUSTOM",
    number: "",
    tcgId: id,
    finish,
    market,
    rarity: "Custom",
  };
  await saveLiveVariants([variant]);
  const cash = priceSingle({ prefix, market, condition, payout: "cash" });
  const credit = priceSingle({ prefix, market, condition, payout: "credit" });
  return Response.json({
    variant,
    condition,
    qty: Math.max(1, Math.min(8, Math.floor(Number(body?.qty ?? 1)))),
    cashEach: Math.min(market, Number.isFinite(Number(body?.cashEach)) ? Number(body?.cashEach) : cash.offer),
    creditEach: Math.min(market, Number.isFinite(Number(body?.creditEach)) ? Number(body?.creditEach) : credit.offer),
    cap: copyCapForMarket(market),
  });
}
