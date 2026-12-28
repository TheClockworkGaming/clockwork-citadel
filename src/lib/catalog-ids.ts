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
