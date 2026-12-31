const ALLOWED_IMAGE_HOSTS = new Set([
  "tcgplayer-cdn.tcgplayer.com",
  "cards.scryfall.io",
  "c1.scryfall.com",
  "api.scryfall.com",
]);

const memory = globalThis as unknown as { citadelImages?: Map<string, { bytes: Buffer; type: string }> };

function cache(): Map<string, { bytes: Buffer; type: string }> {
  memory.citadelImages ??= new Map();
  return memory.citadelImages;
}

export function isAllowedImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ALLOWED_IMAGE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

async function fetchImage(url: string): Promise<{ bytes: Buffer; type: string } | null> {
  const hit = cache().get(url);
  if (hit) return hit;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "ClockworkCitadel/1.0", accept: "image/*" },
        cache: "no-store",
      });
      if (!response.ok) return null;
      const type = response.headers.get("content-type") ?? "";
      if (!type.startsWith("image/")) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 32) return null;
      const stored = { bytes, type };
      cache().set(url, stored);
      return stored;
    } catch {
      if (attempt === 2) return null;
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }
  return null;
}

async function scryfallJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": "ClockworkCitadel/1.0", accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return null;
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function scryfallImage(card: Record<string, unknown> | null): string | null {
  if (!card) return null;
  const uris = (card.image_uris ?? (Array.isArray(card.card_faces) ? (card.card_faces[0] as { image_uris?: { normal?: string } })?.image_uris : null)) as
    | { normal?: string; large?: string }
    | null;
  return uris?.normal ?? uris?.large ?? null;
}

export function placeholderSvg(name: string, setName: string, prefix: string): string {
  const safe = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").slice(0, 42);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="560" viewBox="0 0 400 560">
  <rect width="400" height="560" rx="24" fill="#1b1712"/>
  <rect x="18" y="18" width="364" height="524" rx="18" fill="#2a2116" stroke="#e0b15a" stroke-width="4"/>
  <text x="200" y="80" text-anchor="middle" fill="#e0b15a" font-size="22" font-family="Georgia, serif">${safe(prefix)}</text>
  <text x="200" y="280" text-anchor="middle" fill="#f6efe3" font-size="28" font-family="Georgia, serif">${safe(name)}</text>
  <text x="200" y="330" text-anchor="middle" fill="#cbbba3" font-size="18" font-family="Georgia, serif">${safe(setName)}</text>
</svg>`;
}

export async function resolveCardImage(input: {
  prefix: string;
  name: string;
  setName: string;
  setCode: string;
  number: string;
  tcgplayerId?: string;
  scryfallId?: string;
  imageUrl?: string;
  large?: boolean;
}): Promise<{ bytes: Buffer; type: string } | { svg: string }> {
  if (input.imageUrl && isAllowedImageUrl(input.imageUrl)) {
    const image = await fetchImage(input.imageUrl);
    if (image) return image;
  }

  const tcgplayerId = input.tcgplayerId?.trim() ?? "";
  if (/^\d{1,10}$/.test(tcgplayerId)) {
    for (const size of input.large ? ["in_400x400", "200w"] : ["200w", "in_400x400"]) {
      const image = await fetchImage(`https://tcgplayer-cdn.tcgplayer.com/product/${tcgplayerId}_${size}.jpg`);
      if (image) return image;
    }
  }

  if (input.prefix === "MTG") {
    if (input.scryfallId && /^[0-9a-f-]{36}$/i.test(input.scryfallId)) {
      const card = await scryfallJson(`https://api.scryfall.com/cards/${input.scryfallId}`);
      const url = scryfallImage(card);
      if (url) {
        const image = await fetchImage(url);
        if (image) return image;
      }
    }
    const named = new URL("https://api.scryfall.com/cards/named");
    named.searchParams.set("exact", input.name);
    if (input.setCode) named.searchParams.set("set", input.setCode);
    let card = await scryfallJson(named.toString());
    if (!card) {
      const fallback = new URL("https://api.scryfall.com/cards/named");
      fallback.searchParams.set("exact", input.name);
      card = await scryfallJson(fallback.toString());
    }
    const url = scryfallImage(card);
    if (url) {
      const image = await fetchImage(url);
      if (image) return image;
    }
  }

  return { svg: placeholderSvg(input.name || "Card", input.setName || "", input.prefix || "TCG") };
}
