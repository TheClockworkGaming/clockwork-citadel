import { searchCatalog } from "@/lib/justtcg";
import {
  clearBuylist,
  getPublicBuylistEnabled,
  listBuylist,
  setPublicBuylistEnabled,
  upsertBuylistVariant,
} from "@/lib/buylist-store";
import { requireStaff } from "@/lib/staff-auth";
import { listAllBuys } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const [items, publicEnabled] = await Promise.all([listBuylist(), getPublicBuylistEnabled()]);
  const url = new URL(request.url);
  if (url.searchParams.get("view") === "public") {
    return Response.json(
      {
        publicEnabled,
        items: publicEnabled
          ? items.map((item) => ({
              id: item.id,
              prefix: item.prefix,
              name: item.name,
              setName: item.setName,
              number: item.number,
              finish: item.finish,
              cashOffer: item.cashOffer,
              creditOffer: item.creditOffer,
            }))
          : [],
      },
      { headers: { "cache-control": "private, no-store" } },
    );
  }
  return Response.json({ items, publicEnabled }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot change the buylist." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { action?: string; enabled?: boolean; query?: string } | null;
  if (body?.action === "clear") {
    await clearBuylist();
  } else if (body?.action === "public") {
    await setPublicBuylistEnabled(Boolean(body.enabled));
  } else if (body?.action === "recalculate") {
    const items = await listBuylist();
    for (const item of items) {
      const found = await searchCatalog(item.name, item.prefix);
      const match = found.variants.find((variant) => variant.id === item.id) ?? found.variants.find((variant) => variant.name === item.name && variant.finish === item.finish);
      await upsertBuylistVariant(match ? { ...item.variant, market: match.market } : item.variant);
    }
  } else if (body?.action === "auto" || body?.action === "suggest") {
    const buys = await listAllBuys();
    const names = new Set<string>();
    for (const buy of buys.slice(0, 30)) {
      for (const line of buy.lines) {
        if (line.kind === "single" && line.name) names.add(line.name);
      }
    }
    const seeds = [...names].slice(0, body.action === "suggest" ? 4 : 8);
    if (seeds.length === 0) seeds.push("Sheoldred", "Charizard", "Luffy");
    for (const name of seeds) {
      const found = await searchCatalog(name, "ALL");
      for (const variant of found.variants.slice(0, 2)) {
        await upsertBuylistVariant({ ...variant, hotlist: body.action === "suggest" ? true : variant.hotlist });
      }
    }
  } else {
    return Response.json({ error: "Unknown buylist action." }, { status: 400 });
  }
  const [items, publicEnabled] = await Promise.all([listBuylist(), getPublicBuylistEnabled()]);
  return Response.json({ items, publicEnabled }, { headers: { "cache-control": "private, no-store" } });
}
