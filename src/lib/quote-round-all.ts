import { conditionMultiplier, OWNER_APPROVAL_THRESHOLD } from "./buy-scale";
import type { PayoutMode, QuoteLine } from "./types";

export type RoundSnapshot = Record<string, { cashEach: number; creditEach: number; priceEdited: boolean }>;

export type RoundAllResult = {
  lines: QuoteLine[];
  beforeCash: number;
  beforeCredit: number;
  afterCash: number;
  afterCredit: number;
  cashRounded: boolean;
  creditRounded: boolean;
  note: string;
};

function cents(value: number): number {
  return Math.round((Number(value) || 0) * 100);
}

function dollars(value: number): number {
  return value / 100;
}

function payoutOf(line: QuoteLine): PayoutMode {
  return line.linePayout === "credit" ? "credit" : "cash";
}

function unitCents(line: QuoteLine, payout: PayoutMode): number {
  return cents(payout === "cash" ? line.cashEach : line.creditEach);
}

function setUnitCents(line: QuoteLine, payout: PayoutMode, unit: number): QuoteLine {
  const next = { ...line };
  if (payout === "cash") next.cashEach = dollars(unit);
  else next.creditEach = dollars(unit);
  next.priceEdited = next.cashEach !== (next.scaleCashEach ?? next.cashEach) || next.creditEach !== (next.scaleCreditEach ?? next.creditEach);
  return next;
}

export function resaleValue(line: QuoteLine): number | null {
  if (line.kind !== "single" || line.custom || !line.prefix || !line.condition) return null;
  if (!Number.isFinite(line.market) || line.market <= 0) return null;
  return line.market * conditionMultiplier(line.prefix, line.condition);
}

export function tcgplayerNet(resale: number): number {
  const ship = resale < 5 ? 1.49 : resale < 15 ? 1 : 0;
  const fees =
    Math.min(0.0925 * resale, 75) +
    0.0925 * ship +
    0.025 * (resale + ship) +
    0.025 * (resale + ship) * 1.07 +
    0.3;
  const fulfillment = resale > 49.99 ? 6.38 : 0.99;
  return resale + ship - fees - fulfillment - 0.215;
}

function lineCost(offer: number, payout: PayoutMode): number {
  return payout === "cash" ? offer : 0.67 * offer;
}

function roundUnit(line: QuoteLine): QuoteLine {
  const payout = payoutOf(line);
  const current = unitCents(line, payout);
  if (current < 1000) return line;
  const nearest = Math.round(current / 100) * 100;
  const floor = Math.floor(current / 100) * 100;
  let next = nearest;
  const resale = resaleValue(line);
  const roundedUp = next > current;
  if (roundedUp) {
    const crossesApproval = current <= OWNER_APPROVAL_THRESHOLD * 100 && next > OWNER_APPROVAL_THRESHOLD * 100;
    const unreliable = resale == null;
    const losesMoney = resale != null && lineCost(dollars(next), payout) > tcgplayerNet(resale) + 1e-9;
    if (crossesApproval || unreliable || losesMoney) next = floor;
  }
  if (next === current) return line;
  return setUnitCents(line, payout, next);
}

function groupTotal(lines: QuoteLine[], payout: PayoutMode): number {
  return lines
    .filter((line) => line.accepted !== false && payoutOf(line) === payout)
    .reduce((sum, line) => sum + unitCents(line, payout) * Math.max(0, line.qty), 0);
}

function absorbLeftover(lines: QuoteLine[], payout: PayoutMode, leftover: number): QuoteLine[] | null {
  if (leftover <= 0) return lines;
  const indexes = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.accepted !== false && payoutOf(line) === payout && line.qty > 0)
    .sort((a, b) => {
      const aQty = a.line.qty === 1 ? 0 : 1;
      const bQty = b.line.qty === 1 ? 0 : 1;
      if (aQty !== bQty) return aQty - bQty;
      return unitCents(b.line, payout) * b.line.qty - unitCents(a.line, payout) * a.line.qty;
    });

  for (const candidate of indexes) {
    if (leftover % candidate.line.qty !== 0) continue;
    const drop = leftover / candidate.line.qty;
    const unit = unitCents(candidate.line, payout);
    if (unit - drop < 0) continue;
    const next = [...lines];
    next[candidate.index] = setUnitCents(candidate.line, payout, unit - drop);
    return next;
  }

  const chosen: Array<{ index: number; drop: number }> = [];
  function search(start: number, remaining: number): boolean {
    if (remaining === 0) return true;
    for (let i = start; i < indexes.length; i += 1) {
      const candidate = indexes[i]!;
      const unit = unitCents(candidate.line, payout);
      const maxDrop = Math.min(unit, Math.floor(remaining / candidate.line.qty));
      for (let drop = maxDrop; drop >= 1; drop -= 1) {
        chosen.push({ index: candidate.index, drop });
        if (search(i + 1, remaining - drop * candidate.line.qty)) return true;
        chosen.pop();
      }
    }
    return false;
  }
  if (!search(0, leftover)) return null;
  const next = [...lines];
  for (const pick of chosen) {
    const line = next[pick.index]!;
    next[pick.index] = setUnitCents(line, payout, unitCents(line, payout) - pick.drop);
  }
  return next;
}

function roundGroup(lines: QuoteLine[], payout: PayoutMode): { lines: QuoteLine[]; rounded: boolean; note: string } {
  const total = groupTotal(lines, payout);
  if (total < 100) return { lines, rounded: true, note: "" };
  const target = Math.floor(total / 100) * 100;
  const leftover = total - target;
  if (!leftover) return { lines, rounded: true, note: "" };
  const next = absorbLeftover(lines, payout, leftover);
  if (!next) {
    return {
      lines,
      rounded: false,
      note: `${payout === "cash" ? "Cash" : "Store credit"} total could not be rounded to a whole dollar exactly, so it was left unrounded.`,
    };
  }
  return { lines: next, rounded: true, note: "" };
}

export function snapshotPrices(lines: QuoteLine[]): RoundSnapshot {
  return Object.fromEntries(lines.map((line) => [line.id, { cashEach: line.cashEach, creditEach: line.creditEach, priceEdited: Boolean(line.priceEdited) }]));
}

export function restoreSnapshot(lines: QuoteLine[], snapshot: RoundSnapshot): QuoteLine[] {
  return lines.map((line) => {
    const prior = snapshot[line.id];
    if (!prior) return line;
    return { ...line, cashEach: prior.cashEach, creditEach: prior.creditEach, priceEdited: prior.priceEdited };
  });
}

export function roundAllSelected(lines: QuoteLine[]): RoundAllResult {
  const beforeCash = dollars(groupTotal(lines, "cash"));
  const beforeCredit = dollars(groupTotal(lines, "credit"));
  const stepped = lines.map((line) => (line.accepted === false ? line : roundUnit(line)));
  const cash = roundGroup(stepped, "cash");
  const credit = roundGroup(cash.lines, "credit");
  const notes = [cash.note, credit.note].filter(Boolean);
  return {
    lines: credit.lines,
    beforeCash,
    beforeCredit,
    afterCash: dollars(groupTotal(credit.lines, "cash")),
    afterCredit: dollars(groupTotal(credit.lines, "credit")),
    cashRounded: cash.rounded,
    creditRounded: credit.rounded,
    note: notes.join(" "),
  };
}

export function sameRoundedPrices(lines: QuoteLine[], rounded: QuoteLine[]): boolean {
  if (lines.length !== rounded.length) return false;
  return lines.every((line, index) => {
    const other = rounded[index];
    return other && line.id === other.id && line.cashEach === other.cashEach && line.creditEach === other.creditEach && line.qty === other.qty;
  });
}
