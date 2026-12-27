import { finishCode, variantId } from "./catalog-ids";
import {
  ENGLISH_ONLY,
  englishGameId,
  filterEnglishVariants,
  isEnglishCard,
  isEnglishGameId,
  isEnglishLanguage,
} from "./english-only";
import { SAMPLE_VARIANTS, findVariant } from "./sample-catalog";
import { getLiveVariant, saveLiveVariants } from "./store";
import type { CardVariant, GamePrefix } from "./types";

const JUSTTCG_BASE = "https://api.justtcg.com/v1";
const REFRESH_MS = 6 * 60 * 60 * 1000;

export type CatalogMode = "sample" | "justtcg";

export type CatalogSnapshot = {
  mode: CatalogMode;
  refreshedAt: string | null;
  nextRefreshAt: string | null;
  variants: CardVariant[];
  note: string;
};

export type SearchSnapshot = {
  mode: CatalogMode;
  query: string;
  variants: CardVariant[];
  note: string;
};

type CacheState = {
  fetchedAt: number;
  variants: CardVariant[];
  mode: CatalogMode;
  note: string;
};

type JustTcgCard = {
  id?: string;
  name?: string;
  game?: string;
  set?: string;
  set_name?: string;
  number?: string;
  rarity?: string;
  tcgplayerId?: string | number | null;
  tcgplayer_id?: string | number | null;
  scryfallId?: string | null;
  scryfall_id?: string | null;
  imageUrl?: string | null;
  image_url?: string | null;
  image?: string | null;
  language?: string | null;
  variants?: Array<{
    condition?: string;
    printing?: string;
    price?: number | null;
    language?: string | null;
  }>;
};

const memory = globalThis as unknown as {
  citadelCatalog?: CacheState;
  citadelLiveVariants?: Map<string, CardVariant>;
  citadelGameIds?: Record<string, string>;
};

const GAME_FALLBACKS: Record<GamePrefix, string[]> = {
  MTG: ["magic-the-gathering", "mtg"],
  PKMN: ["pokemon"],
  OP: ["one-piece-card-game"],
  RB: ["riftbound", "riftbound-league-of-legends-trading-card-game"],
  LOR: ["disney-lorcana"],
};

const GAME_NAME_HINTS: Record<GamePrefix, string[]> = {
  MTG: ["magic"],
  PKMN: ["pokemon"],
  OP: ["one piece"],
  RB: ["riftbound"],
  LOR: ["lorcana"],
};

function liveCache(): Map<string, CardVariant> {
  memory.citadelLiveVariants ??= new Map();
  return memory.citadelLiveVariants;
}

function sampleSnapshot(note: string): CatalogSnapshot {
  return {
    mode: "sample",
    refreshedAt: null,
    nextRefreshAt: null,
    variants: filterEnglishVariants(SAMPLE_VARIANTS),
    note,
  };
}

export function justTcgConfigured(): boolean {
  return apiKey() !== "";
}

function apiKey(): string {
  return process.env.JUSTTCG_API_KEY?.trim() ?? "";
}

async function justTcgGet(path: string): Promise<unknown> {
  const response = await fetch(`${JUSTTCG_BASE}${path}`, {
    headers: { "x-api-key": apiKey() },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`JustTCG request failed (${response.status})`);
  }
  return response.json();
}

async function resolveGameId(prefix: GamePrefix): Promise<string> {
  if (memory.citadelGameIds?.[prefix]) return memory.citadelGameIds[prefix];
  try {
    const json = (await justTcgGet("/games")) as { data?: Array<{ id?: string; name?: string }> };
    const games = json.data ?? [];
    const hints = GAME_NAME_HINTS[prefix];
    const match = games.find((game) => {
      const name = (game.name ?? "").toLowerCase();
      if (ENGLISH_ONLY && (name.includes("japan") || !isEnglishGameId(game.id ?? ""))) return false;
      return hints.some((hint) => name.includes(hint));
    });
    if (match?.id && (!ENGLISH_ONLY || isEnglishGameId(match.id))) {
      memory.citadelGameIds = { ...(memory.citadelGameIds ?? {}), [prefix]: match.id };
      return match.id;
    }
  } catch {
    // Fall through to the known slug list.
  }
  return ENGLISH_ONLY ? englishGameId(prefix) : GAME_FALLBACKS[prefix][0];
}

function prefixFromGame(game: string | undefined): GamePrefix | null {
  const value = (game ?? "").toLowerCase();
  if (value.includes("magic")) return "MTG";
  if (value.includes("pokemon") && !value.includes("japan")) return "PKMN";
  if (value.includes("one piece")) return "OP";
  if (value.includes("riftbound")) return "RB";
  if (value.includes("lorcana")) return "LOR";
  return null;
}

function isNearMint(condition: string | undefined): boolean {
  const value = (condition ?? "").toLowerCase();
  return value === "nm" || value.includes("near mint") || value === "";
}

export function mapJustTcgCards(cards: JustTcgCard[], fallbackPrefix?: GamePrefix): CardVariant[] {
  const mapped: CardVariant[] = [];
  for (const card of cards) {
    if (
      !isEnglishCard({
        game: card.game,
        name: card.name,
        setName: card.set_name,
        set: card.set,
        language: card.language,
      })
    ) {
      continue;
    }
    const prefix = prefixFromGame(card.game) ?? fallbackPrefix;
    if (!prefix) continue;
    const tcgplayerId = String(card.tcgplayerId ?? card.tcgplayer_id ?? "").trim();
    const tcgId = tcgplayerId || String(card.id ?? "").trim();
    if (!tcgId) continue;
    const imageTcgId = /^\d{1,10}$/.test(tcgplayerId) ? tcgplayerId : undefined;
    const imageUrl = [card.imageUrl, card.image_url, card.image].find((value) => typeof value === "string" && value.startsWith("https://")) ?? undefined;
    const scryfallId = String(card.scryfallId ?? card.scryfall_id ?? "").trim() || undefined;
    const byPrinting = new Map<string, { printing: string; price: number }>();
    for (const variant of card.variants ?? []) {
      if (!isEnglishLanguage(variant.language)) continue;
      const printing = (variant.printing ?? "Normal").trim() || "Normal";
      const price = Number(variant.price ?? 0);
      if (!Number.isFinite(price) || price < 0) continue;
      const current = byPrinting.get(printing);
      if (!current || isNearMint(variant.condition)) {
        byPrinting.set(printing, { printing, price });
      }
    }
    if (byPrinting.size === 0) {
      byPrinting.set("Normal", { printing: "Normal", price: 0 });
    }
    for (const entry of byPrinting.values()) {
      mapped.push({
        id: variantId(prefix, tcgId, entry.printing),
        cardId: `${prefix}-${tcgId}`,
        prefix,
        name: card.name ?? "Unknown card",
        setName: card.set_name ?? card.set ?? "Unknown set",
        setCode: (card.set ?? "").slice(0, 24) || "SET",
        number: card.number ?? "",
        tcgId,
        finish: entry.printing,
        market: entry.price,
        rarity: card.rarity ?? "",
        imageUrl,
        imageTcgId,
        scryfallId,
      });
    }
  }
  return mapped;
}

async function remember(variants: CardVariant[]): Promise<void> {
  const cache = liveCache();
  for (const variant of variants) cache.set(variant.id, variant);
  await saveLiveVariants(variants);
}

export async function resolveVariant(id: string): Promise<CardVariant | undefined> {
  const sample = findVariant(id);
  if (sample) {
    const live = liveCache().get(id);
    return live ?? sample;
  }
  const cached = liveCache().get(id);
  if (cached) return cached;
  const stored = await getLiveVariant(id);
  if (stored) {
    liveCache().set(id, stored);
    return stored;
  }
  return undefined;
}

async function fetchJustTcgPrices(variants: CardVariant[]): Promise<CardVariant[]> {
  const key = apiKey();
  const ids = [...new Set(variants.map((v) => v.tcgId))];
  const prices = new Map<string, number>();

  for (let i = 0; i < ids.length; i += 20) {
    const batch = ids.slice(i, i + 20).map((tcgplayerId) => ({ tcgplayerId, condition: "NM" }));
    const response = await fetch(`${JUSTTCG_BASE}/cards`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
      },
      body: JSON.stringify(batch),
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`JustTCG request failed (${response.status})`);
    }
    const json = (await response.json()) as { data?: JustTcgCard[] };
    for (const card of json.data ?? []) {
      const tcgId = String(card.tcgplayerId ?? "");
      for (const variant of card.variants ?? []) {
        if (isNearMint(variant.condition)) {
          const printing = (variant.printing ?? "Normal").toLowerCase();
          prices.set(`${tcgId}::${printing}`, Number(variant.price ?? 0));
        }
      }
    }
  }

  return variants.map((variant) => {
    const finishKey = variant.finish.toLowerCase();
    const live =
      prices.get(`${variant.tcgId}::${finishKey}`) ??
      prices.get(`${variant.tcgId}::normal`) ??
      prices.get(`${variant.tcgId}::holofoil`) ??
      prices.get(`${variant.tcgId}::foil`);
    if (!live || live <= 0) return variant;
    return { ...variant, market: live };
  });
}

export async function getCatalog(force = false): Promise<CatalogSnapshot> {
  const key = apiKey();
  if (!key) {
    return sampleSnapshot("Sample catalog · JustTCG key not configured. Demo mode is active.");
  }

  const cached = memory.citadelCatalog;
  const fresh = cached && Date.now() - cached.fetchedAt < REFRESH_MS;
  if (cached && fresh && !force) {
    return {
      mode: cached.mode,
      refreshedAt: new Date(cached.fetchedAt).toISOString(),
      nextRefreshAt: new Date(cached.fetchedAt + REFRESH_MS).toISOString(),
      variants: cached.variants,
      note: cached.note,
    };
  }

  try {
    const variants = filterEnglishVariants(await fetchJustTcgPrices(SAMPLE_VARIANTS));
    const fetchedAt = Date.now();
    memory.citadelCatalog = {
      fetchedAt,
      variants,
      mode: "justtcg",
      note: "JustTCG live search is on. Type a card name such as Old Gnawbone.",
    };
    return {
      mode: "justtcg",
      refreshedAt: new Date(fetchedAt).toISOString(),
      nextRefreshAt: new Date(fetchedAt + REFRESH_MS).toISOString(),
      variants,
      note: memory.citadelCatalog.note,
    };
  } catch {
    return sampleSnapshot("JustTCG was unreachable. Showing the sample catalog until the next refresh.");
  }
}

function sampleSearch(query: string, game: GamePrefix | "ALL"): CardVariant[] {
  const q = query.trim().toLowerCase();
  return filterEnglishVariants(SAMPLE_VARIANTS).filter((variant) => {
    if (game !== "ALL" && variant.prefix !== game) return false;
    return `${variant.name} ${variant.setName} ${variant.number} ${variant.finish}`.toLowerCase().includes(q);
  });
}

export async function searchCatalog(query: string, game: GamePrefix | "ALL" = "ALL"): Promise<SearchSnapshot> {
  const q = query.trim().slice(0, 80);
  if (q.length < 2) {
    const catalog = await getCatalog();
    return {
      mode: catalog.mode,
      query: q,
      variants: filterEnglishVariants(catalog.variants).filter((variant) => game === "ALL" || variant.prefix === game),
      note: catalog.note,
    };
  }

  if (!justTcgConfigured()) {
    return {
      mode: "sample",
      query: q,
      variants: sampleSearch(q, game),
      note: "Sample catalog · JustTCG key not configured. Demo mode is active.",
    };
  }

  try {
    const params = new URLSearchParams({
      q,
      limit: "20",
    });
    if (game !== "ALL") {
      const gameId = await resolveGameId(game);
      if (ENGLISH_ONLY && !isEnglishGameId(gameId)) {
        throw new Error("Non-English game IDs are disabled");
      }
      params.set("game", gameId);
    }
    if (ENGLISH_ONLY) params.set("language", "English");
    let json: { data?: JustTcgCard[] };
    try {
      json = (await justTcgGet(`/cards?${params.toString()}`)) as { data?: JustTcgCard[] };
    } catch (error) {
      if (!ENGLISH_ONLY) throw error;
      params.delete("language");
      json = (await justTcgGet(`/cards?${params.toString()}`)) as { data?: JustTcgCard[] };
    }
    let variants = filterEnglishVariants(mapJustTcgCards(json.data ?? [], game === "ALL" ? undefined : game));
    if (game !== "ALL") variants = variants.filter((variant) => variant.prefix === game);
    await remember(variants);
    return {
      mode: "justtcg",
      query: q,
      variants,
      note: variants.length
        ? `JustTCG results for “${q}”.`
        : `JustTCG returned no cards for “${q}”.`,
    };
  } catch {
    return {
      mode: "sample",
      query: q,
      variants: sampleSearch(q, game),
      note: "JustTCG search failed. Showing sample matches only.",
    };
  }
}

export function catalogRefreshWindowMs(): number {
  return REFRESH_MS;
}

export function finishKey(finish: string): string {
  return finishCode(finish);
}
