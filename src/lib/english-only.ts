import type { CardVariant, GamePrefix } from "./types";

/** Flip to false later when Noah is ready to buy Japanese and other non-English cards. */
export const ENGLISH_ONLY = true;

export const ENGLISH_GAME_IDS: Record<GamePrefix, string> = {
  MTG: "magic-the-gathering",
  PKMN: "pokemon",
  OP: "one-piece-card-game",
  RB: "riftbound",
  LOR: "disney-lorcana",
};

const NON_ENGLISH_GAME_IDS = [
  "pokemon-japan",
  "pokemon-japanese",
  "pokemon-jp",
];

const NON_ENGLISH_LANGUAGE = /\b(japanese|japan|chinese|korean|french|german|spanish|italian|portuguese|russian|jp|kr|zh)\b/i;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const NON_ENGLISH_SET = /\b(jp|japan|japanese|chinese|korean|s-chinese|t-chinese)\b/i;

export function isEnglishGameId(gameId: string): boolean {
  if (!ENGLISH_ONLY) return true;
  const id = gameId.trim().toLowerCase();
  if (!id) return false;
  if (NON_ENGLISH_GAME_IDS.includes(id) || id.includes("japan")) return false;
  return true;
}

export function englishGameId(prefix: GamePrefix): string {
  return ENGLISH_GAME_IDS[prefix];
}

export function isEnglishLanguage(language: string | null | undefined): boolean {
  if (!ENGLISH_ONLY) return true;
  if (language == null || language.trim() === "") return true;
  return language.trim().toLowerCase() === "english";
}

export function looksNonEnglishText(...parts: Array<string | null | undefined>): boolean {
  if (!ENGLISH_ONLY) return false;
  const text = parts.filter(Boolean).join(" ");
  return CJK.test(text) || NON_ENGLISH_LANGUAGE.test(text) || NON_ENGLISH_SET.test(text);
}

export function isEnglishCard(input: {
  game?: string | null;
  gameId?: string | null;
  name?: string | null;
  setName?: string | null;
  set?: string | null;
  language?: string | null;
}): boolean {
  if (!ENGLISH_ONLY) return true;
  if (input.gameId && !isEnglishGameId(input.gameId)) return false;
  if ((input.game ?? "").toLowerCase().includes("japan")) return false;
  if (!isEnglishLanguage(input.language)) return false;
  if (looksNonEnglishText(input.name, input.setName, input.set, input.game)) return false;
  return true;
}

export function filterEnglishVariants(variants: CardVariant[]): CardVariant[] {
  if (!ENGLISH_ONLY) return variants;
  return variants.filter((variant) =>
    isEnglishCard({
      name: variant.name,
      setName: variant.setName,
      set: variant.setCode,
    }),
  );
}
