const SEALED_TITLE =
  /\b(box|booster|tin|elite trainer box|etb|starter deck|bundle|case|pack|blister|display)\b/i;
const JUMBO_TITLE = /\b(jumbo|oversized|oversize|over-sized)\b/i;

export function isSealedOrJumboSingle(input: {
  name?: string | null;
  setName?: string | null;
  number?: string | null;
  rarity?: string | null;
}): boolean {
  const number = (input.number ?? "").replace(/^#/, "").trim().toLowerCase();
  if (!number || number === "n/a" || number === "na" || number === "none") return true;
  // Set names and rarities such as "Classic Collection" are card groups, not sealed product.
  const text = `${input.name ?? ""}`;
  return SEALED_TITLE.test(text) || JUMBO_TITLE.test(text);
}

export function looksLikeCollectorNumber(query: string): boolean {
  return /^\d{1,4}[a-z]?\/\d{1,4}$/i.test(query.trim());
}
