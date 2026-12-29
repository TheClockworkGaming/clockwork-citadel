import type { CardVariant, GamePrefix } from "./types";

export type PrintingGroup = {
  key: string;
  cardId: string;
  prefix: GamePrefix;
  name: string;
  setName: string;
  setCode: string;
  number: string;
  rarity: string;
  imageUrl?: string;
  imageTcgId?: string;
  scryfallId?: string;
  variantId?: string;
  barcode?: string;
  finishes: CardVariant[];
};

export function printingKey(variant: CardVariant): string {
  return `${variant.prefix}|${variant.name}|${variant.setName}|${variant.number || variant.cardId}`;
}

export function groupPrintings(variants: CardVariant[]): PrintingGroup[] {
  const groups = new Map<string, PrintingGroup>();
  for (const variant of variants) {
    const key = printingKey(variant);
    const existing = groups.get(key);
    if (existing) {
      if (!existing.finishes.some((finish) => finish.id === variant.id)) {
        existing.finishes.push(variant);
      }
      existing.imageUrl ??= variant.imageUrl;
      existing.imageTcgId ??= variant.imageTcgId;
      existing.scryfallId ??= variant.scryfallId;
      continue;
    }
    groups.set(key, {
      key,
      cardId: variant.cardId,
      prefix: variant.prefix,
      name: variant.name,
      setName: variant.setName,
      setCode: variant.setCode,
      number: variant.number,
      rarity: variant.rarity,
      imageUrl: variant.imageUrl,
      imageTcgId: variant.imageTcgId,
      scryfallId: variant.scryfallId,
      finishes: [variant],
    });
  }
  return [...groups.values()];
}

export function finishLabel(prefix: GamePrefix, finish: string): string {
  if (prefix === "MTG" && /^normal$/i.test(finish)) return "Non-Foil";
  return finish;
}

export function defaultFinish(group: PrintingGroup): CardVariant {
  const preferred = group.finishes.find((finish) => /^(normal|non-foil|nonfoil)$/i.test(finish.finish));
  return preferred ?? group.finishes[0]!;
}

export function cardImageSrc(
  group: Pick<PrintingGroup, "prefix" | "name" | "setName" | "setCode" | "number" | "imageUrl" | "imageTcgId" | "scryfallId" | "variantId" | "barcode">,
  large = false,
): string {
  const params = new URLSearchParams({
    prefix: group.prefix,
    name: group.name,
    setName: group.setName,
    setCode: group.setCode,
    number: group.number,
  });
  if (group.imageTcgId) params.set("tcgplayerId", group.imageTcgId);
  else if (group.imageUrl) {
    const fromUrl = group.imageUrl.match(/\/product\/(\d{1,10})_/);
    if (fromUrl?.[1]) params.set("tcgplayerId", fromUrl[1]);
  }
  if (group.scryfallId) params.set("scryfallId", group.scryfallId);
  if (group.imageUrl) params.set("imageUrl", group.imageUrl);
  if (group.variantId) params.set("variantId", group.variantId);
  if (group.barcode) params.set("barcode", group.barcode);
  if (large) params.set("size", "large");
  return `/api/card-image?${params.toString()}`;
}
