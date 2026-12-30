import { roundMoney } from "./money";
import type { PayoutMode, QuoteLine } from "./types";

export function lineUnit(line: QuoteLine, payout: PayoutMode): number {
  return payout === "cash" ? line.cashEach : line.creditEach;
}

export function lineTotal(line: QuoteLine, payout: PayoutMode): number {
  return roundMoney(lineUnit(line, payout) * line.qty);
}

export function withScalePrices(line: QuoteLine): QuoteLine {
  return {
    ...line,
    scaleCashEach: line.scaleCashEach ?? line.cashEach,
    scaleCreditEach: line.scaleCreditEach ?? line.creditEach,
  };
}

export function setLineUnit(line: QuoteLine, payout: PayoutMode, unit: number): QuoteLine {
  const next = withScalePrices(line);
  const value = Math.max(0, roundMoney(unit));
  if (payout === "cash") next.cashEach = value;
  else next.creditEach = value;
  next.priceEdited =
    next.cashEach !== next.scaleCashEach || next.creditEach !== next.scaleCreditEach;
  return next;
}

export function roundLineTotal(line: QuoteLine, payout: PayoutMode, direction: "down" | "up"): QuoteLine {
  const unitOffer = lineUnit(line, payout);
  if (unitOffer < 1) return line;
  const total = lineTotal(line, payout);
  const rounded = direction === "down" ? Math.floor(total) : Math.ceil(total);
  if (rounded <= 0) return line;
  const unit = line.qty > 0 ? rounded / line.qty : rounded;
  if (unit <= 0) return line;
  return setLineUnit(line, payout, unit);
}

export function resetLinePrice(line: QuoteLine): QuoteLine {
  const next = withScalePrices(line);
  return {
    ...next,
    cashEach: next.scaleCashEach ?? next.cashEach,
    creditEach: next.scaleCreditEach ?? next.creditEach,
    priceEdited: false,
  };
}

export function roundQuoteTotal(lines: QuoteLine[], payout: PayoutMode, direction: "down" | "up"): QuoteLine[] {
  const current = roundMoney(lines.reduce((sum, line) => sum + lineTotal(line, payout), 0));
  const target = direction === "down" ? Math.floor(current) : Math.ceil(current);
  if (current === 0 || current === target) return lines.map(withScalePrices);
  const factor = target / current;
  const next = lines.map((line) => setLineUnit(line, payout, lineUnit(line, payout) * factor));
  const adjusted = roundMoney(next.reduce((sum, line) => sum + lineTotal(line, payout), 0));
  const drift = roundMoney(target - adjusted);
  if (drift !== 0 && next.length) {
    const last = next[next.length - 1]!;
    next[next.length - 1] = setLineUnit(last, payout, lineUnit(last, payout) + drift / last.qty);
  }
  return next;
}

export function resetQuotePrices(lines: QuoteLine[]): QuoteLine[] {
  return lines.map(resetLinePrice);
}
