import type { Condition, Finish, GamePrefix } from "./types";

export function finishCode(finish: Finish): string {
  return finish
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 12);
}

export function variantId(prefix: GamePrefix, tcgId: string, finish: Finish): string {
  return `${prefix}-${tcgId}-${finishCode(finish)}`;
}

export function skuFor(prefix: GamePrefix, tcgId: string, finish: Finish, condition: Condition): string {
  return `${prefix}-${tcgId}-${finishCode(finish)}-${condition}`;
}

export function skuForStockItem(item: {
  prefix?: string | null;
  variantId?: string | null;
  barcode?: string | null;
  finish?: string | null;
  condition?: string | null;
}): string {
  const prefix = (item.prefix || "MTG") as GamePrefix;
  const fromVariant = tcgIdFromVariantId(item.variantId ?? "", item.prefix ?? undefined);
  const fromBarcode = tcgIdFromVariantId(variantIdFromBarcode(item.barcode ?? ""), item.prefix ?? undefined);
  const tcgId = fromVariant || fromBarcode;
  if (!tcgId) return "";
  return skuFor(prefix, tcgId, item.finish || "Normal", (item.condition || "NM") as Condition);
}

export function tcgIdFromVariantId(id: string | undefined, prefix?: string): string {
  const value = String(id ?? "").trim();
  if (!value) return "";
  const parts = value.split("-");
  if (parts.length < 2) return value;
  const start = prefix && parts[0] === prefix ? 1 : parts.length >= 3 ? 1 : 0;
  const end = parts.length >= 3 ? parts.length - 1 : parts.length;
  return parts.slice(start, end).join("-");
}

export function variantIdFromBarcode(barcode: string): string {
  const value = barcode.trim();
  return value.startsWith("CW-") ? value.slice(3) : "";
}

function numericTcgplayerId(value: string, prefix?: string | null): string {
  const cleaned = value.trim().replace(/^CW-/, "");
  if (!cleaned) return "";
  const parts = cleaned.split("-");
  const start = prefix && parts[0] === prefix ? 1 : 0;
  const id = parts[start] ?? "";
  return /^\d{1,10}$/.test(id) ? id : "";
}

/** Numeric TCGplayer product id from a Citadel variant id, barcode, SKU, or source line key. */
export function tcgplayerIdFromStock(item: {
  prefix?: string | null;
  variantId?: string | null;
  barcode?: string | null;
  sourceLineKey?: string | null;
}): string {
  return (
    numericTcgplayerId(item.variantId ?? "", item.prefix) ||
    numericTcgplayerId(item.barcode ?? "", item.prefix) ||
    numericTcgplayerId(item.sourceLineKey ?? "", item.prefix)
  );
}

export function tcgplayerImageUrl(tcgplayerId: string): string {
  return /^\d{1,10}$/.test(tcgplayerId) ? `https://tcgplayer-cdn.tcgplayer.com/product/${tcgplayerId}_200w.jpg` : "";
}

export function barcodeFor(prefix: GamePrefix | string, tcgId: string, finish: Finish, fallbackSku = ""): string {
  const cleanPrefix = String(prefix ?? "").trim().toUpperCase();
  const cleanId = String(tcgId ?? "").trim();
  const code = finishCode(finish || "Normal");
  if (cleanPrefix && cleanId && code) return `CW-${cleanPrefix}-${cleanId}-${code}`;
  const fallback = String(fallbackSku ?? "").trim();
  if (fallback) return fallback.startsWith("CW-") ? fallback : `CW-${fallback}`;
  if (cleanPrefix && code) return `CW-${cleanPrefix}-SKU-${code}`;
  return "CW-UNK-SKU-NA";
}

export function shopifyTitle(
  prefix: GamePrefix,
  name: string,
  setName: string,
  number: string,
  finish: Finish,
  condition: Condition,
): string {
  return `${prefix} - ${name} [${setName} #${number}] (${finish}, ${condition})`;
}

export function shopifyTags(prefix: GamePrefix, finish: Finish, condition: Condition): string[] {
  return ["Single", prefix, finish, condition];
}
