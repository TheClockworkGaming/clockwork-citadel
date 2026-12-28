export const GAME_PREFIXES = ["MTG", "PKMN", "OP", "RB", "LOR"] as const;
export type GamePrefix = (typeof GAME_PREFIXES)[number];

export const CONDITIONS = ["NM", "LP", "MP", "HP", "DMG"] as const;
export type Condition = (typeof CONDITIONS)[number];

export type PayoutMode = "cash" | "credit";

export type Finish = string;

export type GameMeta = {
  prefix: GamePrefix;
  name: string;
  productType: string;
  vendor: string;
};

export const GAMES: Record<GamePrefix, GameMeta> = {
  MTG: {
    prefix: "MTG",
    name: "Magic: The Gathering",
    productType: "Magic: The Gathering",
    vendor: "Wizards of the Coast",
  },
  PKMN: {
    prefix: "PKMN",
    name: "Pokemon",
    productType: "Pokemon",
    vendor: "The Pokemon Company",
  },
  OP: {
    prefix: "OP",
    name: "One Piece",
    productType: "One Piece",
    vendor: "Bandai",
  },
  RB: {
    prefix: "RB",
    name: "Riftbound",
    productType: "Riftbound",
    vendor: "UVS Games",
  },
  LOR: {
    prefix: "LOR",
    name: "Lorcana",
    productType: "Lorcana",
    vendor: "Ravensburger",
  },
};

export type CardVariant = {
  id: string;
  cardId: string;
  prefix: GamePrefix;
  name: string;
  setName: string;
  setCode: string;
  number: string;
  tcgId: string;
  finish: Finish;
  market: number;
  rarity: string;
  hotlist?: boolean;
  newSet?: boolean;
  imageUrl?: string;
  imageTcgId?: string;
  scryfallId?: string;
};

export type CardRecord = {
  id: string;
  prefix: GamePrefix;
  name: string;
  setName: string;
  setCode: string;
  number: string;
  tcgId: string;
  rarity: string;
  variants: CardVariant[];
};

export type SealedSku = {
  sku: string;
  prefix: GamePrefix;
  name: string;
  status: "in-print" | "out-of-print";
  market: number;
  distributorCost: number;
};

export type SlabGradeCompany = "PSA" | "BGS" | "CGC";

export type SlabRecord = {
  id: string;
  name: string;
  setName: string;
  number: string;
  company: SlabGradeCompany;
  grade: number;
  pristine?: boolean;
  vintageWotc: boolean;
  comp: number;
};

export type QuoteLine = {
  id: string;
  kind: "single" | "sealed" | "slab";
  variantId?: string;
  sku?: string;
  slabId?: string;
  title: string;
  prefix?: GamePrefix;
  finish?: Finish;
  condition?: Condition;
  qty: number;
  market: number;
  hotlist: boolean;
  newSet: boolean;
  cashEach: number;
  creditEach: number;
  scaleCashEach?: number;
  scaleCreditEach?: number;
  priceEdited?: boolean;
  bulk: boolean;
  paused: boolean;
  ownerApproval: boolean;
  cap: number;
  capUsed: number;
  notes?: string;
  name?: string;
  setName?: string;
  setCode?: string;
  number?: string;
  imageUrl?: string;
  imageTcgId?: string;
  scryfallId?: string;
  accepted?: boolean;
  custom?: boolean;
  linePayout?: PayoutMode;
};

export type CustomerInfo = {
  name: string;
  phone: string;
  email: string;
  under18: boolean;
};

export type BuyRecord = {
  id: string;
  createdAt: string;
  payoutMode: PayoutMode;
  payoutTotal: number;
  cashTotal: number;
  creditTotal: number;
  customer: CustomerInfo;
  ownerApproval: boolean;
  agreementRequired: boolean;
  lines: QuoteLine[];
  shopify?: ShopifySyncState;
  voidedAt?: string | null;
};

export type ShopifySyncState = {
  status: "pending" | "synced" | "failed" | "skipped";
  error?: string;
  progress?: { posted: number; total: number; pending: number; failed: number };
  products?: Array<{
    lineId: string;
    title: string;
    productId?: string;
    variantId?: string;
    inventoryItemId?: string;
    error?: string;
  }>;
};
