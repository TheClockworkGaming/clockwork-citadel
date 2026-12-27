import { roundMoney } from "./money";
import type { Condition, GamePrefix, PayoutMode } from "./types";

export const BUY_SCALE_LOCKED_ON = "Dec 26, 2026";
export const OWNER_APPROVAL_THRESHOLD = 250;
export const CASH_AGREEMENT_THRESHOLD = 200;
export const COPY_CAP_BREAK = 20;
export const COPY_CAP_UNDER = 4;
export const COPY_CAP_OVER = 2;
export const SEALED_MAX_UNITS = 2;
export const SLAB_MIN_COMP = 50;

export type ScaleBand = {
  min: number;
  max: number | null;
  cash: number;
  credit: number;
  label: string;
};

export const SINGLES_SCALE: ScaleBand[] = [
  { min: 0, max: 1, cash: 0, credit: 0, label: "Under $1.00 · Bulk bin" },
  { min: 1, max: 2, cash: 0.35, credit: 0.4, label: "$1.00–$1.99" },
  { min: 2, max: 5, cash: 0.4, credit: 0.45, label: "$2.00–$4.99" },
  { min: 5, max: 10, cash: 0.45, credit: 0.5, label: "$5.00–$9.99" },
  { min: 10, max: 25, cash: 0.5, credit: 0.55, label: "$10.00–$24.99" },
  { min: 25, max: 100, cash: 0.55, credit: 0.65, label: "$25.00–$99.99" },
  { min: 100, max: 200, cash: 0.6, credit: 0.7, label: "$100.00–$199.99" },
  { min: 200, max: 300, cash: 0.65, credit: 0.75, label: "$200.00–$299.99" },
  { min: 300, max: null, cash: 0.7, credit: 0.8, label: "$300.00+" },
];

const DEFAULT_CONDITION: Record<Condition, number> = {
  NM: 1,
  LP: 0.8,
  MP: 0.65,
  HP: 0.45,
  DMG: 0.25,
};

const POKEMON_CONDITION: Record<Condition, number> = {
  NM: 1,
  LP: 0.65,
  MP: 0.45,
  HP: 0.3,
  DMG: 0.2,
};

export function conditionMultiplier(prefix: GamePrefix, condition: Condition): number {
  return prefix === "PKMN" ? POKEMON_CONDITION[condition] : DEFAULT_CONDITION[condition];
}

export function singlesBand(market: number): ScaleBand {
  if (market < 1) return SINGLES_SCALE[0];
  for (const band of SINGLES_SCALE.slice(1)) {
    if (band.max === null || market < band.max) return band;
  }
  return SINGLES_SCALE[SINGLES_SCALE.length - 1];
}

export function copyCapForMarket(market: number): number {
  return market >= COPY_CAP_BREAK ? COPY_CAP_OVER : COPY_CAP_UNDER;
}

export type SingleOfferInput = {
  prefix: GamePrefix;
  market: number;
  condition: Condition;
  payout: PayoutMode;
  hotlist?: boolean;
  newSet?: boolean;
  newSetPause?: boolean;
};

export type SingleOffer = {
  bulk: boolean;
  paused: boolean;
  percent: number;
  conditionMult: number;
  offer: number;
  ownerApproval: boolean;
  cap: number;
};

export function priceSingle(input: SingleOfferInput): SingleOffer {
  const cap = copyCapForMarket(input.market);
  const ownerApproval = input.market > OWNER_APPROVAL_THRESHOLD;
  const conditionMult = conditionMultiplier(input.prefix, input.condition);

  if (input.market < 1) {
    return {
      bulk: true,
      paused: false,
      percent: 0,
      conditionMult,
      offer: 0,
      ownerApproval,
      cap,
    };
  }

  if (input.newSet && input.newSetPause) {
    return {
      bulk: false,
      paused: true,
      percent: 0,
      conditionMult,
      offer: 0,
      ownerApproval,
      cap,
    };
  }

  const band = singlesBand(input.market);
  let percent = input.payout === "cash" ? band.cash : band.credit;
  if (input.hotlist) percent += 0.05;
  if (input.newSet) percent = Math.max(0, percent - 0.1);

  const offer = roundMoney(input.market * conditionMult * percent);
  return {
    bulk: false,
    paused: false,
    percent,
    conditionMult,
    offer,
    ownerApproval,
    cap,
  };
}

export type SealedOfferInput = {
  market: number;
  distributorCost: number;
  status: "in-print" | "out-of-print";
  payout: PayoutMode;
};

export type SealedOffer = {
  percent: number;
  rawOffer: number;
  offer: number;
  ceilingApplied: boolean;
  ownerApproval: boolean;
};

export function priceSealed(input: SealedOfferInput): SealedOffer {
  const cashPct = input.status === "in-print" ? 0.5 : 0.6;
  const creditPct = input.status === "in-print" ? 0.6 : 0.7;
  const percent = input.payout === "cash" ? cashPct : creditPct;
  const rawOffer = roundMoney(input.market * percent);
  let offer = rawOffer;
  let ceilingApplied = false;
  if (input.status === "in-print" && input.payout === "cash" && input.distributorCost > 0) {
    if (offer > input.distributorCost) {
      offer = roundMoney(input.distributorCost);
      ceilingApplied = true;
    }
  }
  return {
    percent,
    rawOffer,
    offer,
    ceilingApplied,
    ownerApproval: input.market > OWNER_APPROVAL_THRESHOLD || offer > OWNER_APPROVAL_THRESHOLD,
  };
}

export type SlabOfferInput = {
  company: "PSA" | "BGS" | "CGC";
  grade: number;
  pristine?: boolean;
  vintageWotc: boolean;
  comp: number;
  payout: PayoutMode;
};

export type SlabOffer = {
  accepted: boolean;
  reason: string;
  percent: number;
  offer: number;
  ownerApproval: boolean;
};

export function priceSlab(input: SlabOfferInput): SlabOffer {
  if (input.comp < SLAB_MIN_COMP) {
    return {
      accepted: false,
      reason: "Auto-pass: slab comps under $50 are not purchased.",
      percent: 0,
      offer: 0,
      ownerApproval: false,
    };
  }

  const top =
    (input.company === "PSA" && input.grade === 10) ||
    (input.company === "BGS" && input.grade >= 9.5) ||
    (input.company === "CGC" && input.grade === 10 && Boolean(input.pristine));
  const mid =
    (input.company === "PSA" && input.grade === 9) ||
    (input.company === "CGC" && input.grade === 10 && !input.pristine) ||
    (input.company === "BGS" && input.grade === 9);

  if (top) {
    const percent = input.payout === "cash" ? 0.65 : 0.75;
    const offer = roundMoney(input.comp * percent);
    return {
      accepted: true,
      reason: "Top grade: PSA 10 / BGS 9.5+ / CGC Pristine 10",
      percent,
      offer,
      ownerApproval: input.comp > OWNER_APPROVAL_THRESHOLD || offer > OWNER_APPROVAL_THRESHOLD,
    };
  }

  if (mid) {
    const percent = input.payout === "cash" ? 0.55 : 0.65;
    const offer = roundMoney(input.comp * percent);
    return {
      accepted: true,
      reason: "Mid grade: PSA 9 / CGC 10 / BGS 9",
      percent,
      offer,
      ownerApproval: input.comp > OWNER_APPROVAL_THRESHOLD || offer > OWNER_APPROVAL_THRESHOLD,
    };
  }

  if (input.vintageWotc && input.company === "PSA" && input.grade <= 8) {
    const percent = input.payout === "cash" ? 0.5 : 0.6;
    const offer = roundMoney(input.comp * percent);
    return {
      accepted: true,
      reason: "Vintage WotC PSA 8 or lower",
      percent,
      offer,
      ownerApproval: input.comp > OWNER_APPROVAL_THRESHOLD || offer > OWNER_APPROVAL_THRESHOLD,
    };
  }

  if (!input.vintageWotc && input.grade <= 8) {
    return {
      accepted: false,
      reason: "Auto-pass: modern slabs graded 8 or lower are not purchased.",
      percent: 0,
      offer: 0,
      ownerApproval: false,
    };
  }

  return {
    accepted: false,
    reason: "Auto-pass: this slab grade is outside the buy matrix.",
    percent: 0,
    offer: 0,
    ownerApproval: false,
  };
}

export function quoteNeedsOwnerApproval(lineMarkets: number[], payoutTotal: number): boolean {
  return payoutTotal > OWNER_APPROVAL_THRESHOLD || lineMarkets.some((m) => m > OWNER_APPROVAL_THRESHOLD);
}

export function cashAgreementRequired(payoutMode: PayoutMode, cashTotal: number): boolean {
  return payoutMode === "cash" && cashTotal > CASH_AGREEMENT_THRESHOLD;
}

export const TAMPER_CHECKLIST = [
  "Factory seal is intact with no lifted flaps",
  "No tears, punctures, or reseal marks",
  "Corners and edges are undamaged",
  "Weight and feel match a factory-sealed unit",
  "Original shrink or cellophane only — no extra tape",
] as const;
