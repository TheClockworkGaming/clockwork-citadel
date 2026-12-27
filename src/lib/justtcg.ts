import { SAMPLE_VARIANTS } from "./sample-catalog";
import type { CardVariant } from "./types";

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

type CacheState = {
  fetchedAt: number;
  variants: CardVariant[];
  mode: CatalogMode;
  note: string;
};

const memory = globalThis as unknown as { citadelCatalog?: CacheState };

function sampleSnapshot(note: string): CatalogSnapshot {
  return {
    mode: "sample",
    refreshedAt: null,
    nextRefreshAt: null,
    variants: SAMPLE_VARIANTS,
    note,
  };
}

function apiKey(): string {
  return process.env.JUSTTCG_API_KEY?.trim() ?? "";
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
    const json = (await response.json()) as {
      data?: Array<{
        tcgplayerId?: string;
        variants?: Array<{ printing?: string; condition?: string; price?: number }>;
      }>;
    };
    for (const card of json.data ?? []) {
      const tcgId = String(card.tcgplayerId ?? "");
      for (const variant of card.variants ?? []) {
        if ((variant.condition ?? "").toLowerCase().includes("near") || variant.condition === "NM") {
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
      prices.get(`${variant.tcgId}::holofoil`);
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
    const variants = await fetchJustTcgPrices(SAMPLE_VARIANTS);
    const fetchedAt = Date.now();
    memory.citadelCatalog = {
      fetchedAt,
      variants,
      mode: "justtcg",
      note: "Live JustTCG prices · 6-hour refresh window.",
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

export function catalogRefreshWindowMs(): number {
  return REFRESH_MS;
}
