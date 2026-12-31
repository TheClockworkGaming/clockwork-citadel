import { finishCode, variantId } from "./catalog-ids";
import {
  ENGLISH_ONLY,
  englishGameId,
  filterEnglishVariants,
  isEnglishCard,
  isEnglishGameId,
  isEnglishLanguage,
} from "./english-only";
import { findVariant } from "./sample-catalog";
import { isSealedOrJumboSingle, looksLikeCollectorNumber } from "./singles-filter";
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
  fallback?: boolean;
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
  citadelSearchCache?: Map<string, { at: number; snapshot: SearchSnapshot }>;
};

const SEARCH_TTL_MS = 7 * 60 * 1000;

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
    variants: [],
    note: note || "Search JustTCG by card name to look up live prices and build a quote.",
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
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`JustTCG request failed (${response.status})`);
  }
  return response.json();
}

async function justTcgPost(path: string, body: unknown): Promise<unknown> {
  const response = await fetch(`${JUSTTCG_BASE}${path}`, {
    method: "POST",
    headers: { "x-api-key": apiKey(), "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`JustTCG request failed (${response.status})`);
  }
  return response.json();
}

const CONDITION_NAMES: Record<string, string[]> = {
  NM: ["nm", "near mint"],
  LP: ["lp", "lightly played"],
  MP: ["mp", "moderately played"],
  HP: ["hp", "heavily played"],
  DMG: ["dmg", "damaged"],
};

function conditionMatches(actual: string | undefined, wanted: string): boolean {
  const value = (actual ?? "").trim().toLowerCase();
  return (CONDITION_NAMES[wanted] ?? [wanted.toLowerCase()]).includes(value);
}

function printingMatches(actual: string | undefined, wanted: string): boolean {
  return (actual ?? "Normal").trim().toLowerCase() === wanted.trim().toLowerCase();
}

export type FreshPriceRequest = {
  key: string;
  tcgplayerId?: string;
  name?: string;
  setName?: string;
  number?: string;
  finish: string;
  condition: string;
  prefix?: GamePrefix;
};

export async function fetchFreshMarketPrices(requests: FreshPriceRequest[]): Promise<Map<string, number | null>> {
  const prices = new Map<string, number | null>();
  if (!justTcgConfigured() || requests.length === 0) {
    for (const request of requests) prices.set(request.key, null);
    return prices;
  }

  for (let index = 0; index < requests.length; index += 20) {
    const batch = requests.slice(index, index + 20);
    const body = batch
      .filter((request) => request.tcgplayerId && /^\d{1,12}$/.test(request.tcgplayerId))
      .map((request) => ({
        tcgplayerId: request.tcgplayerId,
        printing: request.finish,
        condition: request.condition,
      }));
    let cards: JustTcgCard[] = [];
    if (body.length) {
      try {
        const json = (await justTcgPost("/cards", body)) as { data?: JustTcgCard[] };
        cards = json.data ?? [];
      } catch {
        cards = [];
      }
    }
    for (const request of batch) {
      const card =
        cards.find((entry) => String(entry.tcgplayerId ?? entry.tcgplayer_id ?? "") === request.tcgplayerId) ??
        cards.find(
          (entry) =>
            (entry.name ?? "").toLowerCase() === (request.name ?? "").toLowerCase() &&
            (!request.number || String(entry.number ?? "") === request.number),
        );
      const variant = card?.variants?.find(
        (entry) =>
          isEnglishLanguage(entry.language) &&
          printingMatches(entry.printing, request.finish) &&
          conditionMatches(entry.condition, request.condition),
      );
      const price = Number(variant?.price);
      prices.set(request.key, Number.isFinite(price) && price > 0 ? price : null);
    }
  }
  return prices;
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
    if (
      isSealedOrJumboSingle({
        name: card.name,
        setName: card.set_name ?? card.set,
        number: card.number,
        rarity: card.rarity,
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
  void saveLiveVariants(variants).catch(() => undefined);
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

export async function getCatalog(force = false): Promise<CatalogSnapshot> {
  const key = apiKey();
  if (!key) {
    return sampleSnapshot("Search JustTCG by card name to look up live prices and build a quote.");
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
    const fetchedAt = Date.now();
    memory.citadelCatalog = {
      fetchedAt,
      variants: [],
      mode: "justtcg",
      note: "Search JustTCG by card name to look up live prices and build a quote.",
    };
    return {
      mode: "justtcg",
      refreshedAt: new Date(fetchedAt).toISOString(),
      nextRefreshAt: new Date(fetchedAt + REFRESH_MS).toISOString(),
      variants: [],
      note: memory.citadelCatalog.note,
    };
  } catch {
    return sampleSnapshot("JustTCG was unreachable. Search again in a moment.");
  }
}

export async function searchCatalog(query: string, game: GamePrefix | "ALL" = "ALL"): Promise<SearchSnapshot> {
  const q = query.trim().slice(0, 80);
  if (q.length < 2) {
    return {
      mode: justTcgConfigured() ? "justtcg" : "sample",
      query: q,
      variants: [],
      note: "Search JustTCG by card name to look up live prices and build a quote.",
    };
  }

  if (!justTcgConfigured()) {
    return {
      mode: "sample",
      query: q,
      variants: [],
      note: "JustTCG key is not configured on this machine. Live search runs on the published app.",
    };
  }

  const cacheKey = `${game}::${q.toLowerCase()}`;
  memory.citadelSearchCache ??= new Map();
  const cached = memory.citadelSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < SEARCH_TTL_MS) return cached.snapshot;

  try {
    const params = new URLSearchParams({
      q,
      limit: "100",
    });
    if (looksLikeCollectorNumber(q)) params.set("number", q);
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
      if (params.has("number")) {
        params.delete("number");
        json = (await justTcgGet(`/cards?${params.toString()}`)) as { data?: JustTcgCard[] };
      } else if (!ENGLISH_ONLY) {
        throw error;
      } else {
        params.delete("language");
        json = (await justTcgGet(`/cards?${params.toString()}`)) as { data?: JustTcgCard[] };
      }
    }
    let variants = filterEnglishVariants(mapJustTcgCards(json.data ?? [], game === "ALL" ? undefined : game));
    if (game !== "ALL") variants = variants.filter((variant) => variant.prefix === game);
    let fallback = false;
    if (game !== "ALL" && variants.length === 0) {
      const fallbackParams = new URLSearchParams({ q, limit: "100" });
      if (looksLikeCollectorNumber(q)) fallbackParams.set("number", q);
      if (ENGLISH_ONLY) fallbackParams.set("language", "English");
      let fallbackJson: { data?: JustTcgCard[] };
      try {
        fallbackJson = (await justTcgGet(`/cards?${fallbackParams.toString()}`)) as { data?: JustTcgCard[] };
      } catch {
        fallbackParams.delete("language");
        fallbackJson = (await justTcgGet(`/cards?${fallbackParams.toString()}`)) as { data?: JustTcgCard[] };
      }
      variants = filterEnglishVariants(mapJustTcgCards(fallbackJson.data ?? [])).filter((variant) => variant.prefix !== game);
      fallback = variants.length > 0;
    }
    await remember(variants);
    const snapshot: SearchSnapshot = {
      mode: "justtcg",
      query: q,
      variants,
      fallback,
      note: fallback
        ? `No matches in the selected game. Showing other supported games for “${q}”.`
        : variants.length
          ? `JustTCG results for “${q}”.`
          : `JustTCG returned no cards for “${q}”.`,
    };
    memory.citadelSearchCache.set(cacheKey, { at: Date.now(), snapshot });
    return snapshot;
  } catch {
    return {
      mode: "sample",
      query: q,
      variants: [],
      note: "JustTCG search failed. Try again in a moment.",
    };
  }
}

export function catalogRefreshWindowMs(): number {
  return REFRESH_MS;
}

export function finishKey(finish: string): string {
  return finishCode(finish);
}
