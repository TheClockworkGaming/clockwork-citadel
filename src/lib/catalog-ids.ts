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

export function barcodeFor(prefix: GamePrefix, tcgId: string, finish: Finish): string {
  return `CW-${prefix}-${tcgId}-${finishCode(finish)}`;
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
