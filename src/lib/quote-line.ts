import { copyCapForMarket, priceSingle } from "./buy-scale";
import { roundMoney } from "./money";
import type { CardVariant, Condition, PayoutMode, QuoteLine } from "./types";

export function quoteLineFromVariant(
  variant: CardVariant,
  condition: Condition = "NM",
  qty = 1,
  hotlist = false,
  paidEach?: number,
  linePayout: PayoutMode = "cash",
): QuoteLine {
  const cash = priceSingle({ prefix: variant.prefix, market: variant.market, condition, payout: "cash", hotlist, newSet: Boolean(variant.newSet) });
  const credit = priceSingle({ prefix: variant.prefix, market: variant.market, condition, payout: "credit", hotlist, newSet: Boolean(variant.newSet) });
  const cap = copyCapForMarket(variant.market);
  return {
    id: `${variant.id}-${condition}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: "single",
    variantId: variant.id,
    title: `${variant.name} · ${variant.setName} #${variant.number}`,
    prefix: variant.prefix,
    finish: variant.finish,
    condition,
    qty,
    market: variant.market,
    hotlist,
    newSet: Boolean(variant.newSet),
    cashEach: linePayout === "cash" && paidEach != null ? paidEach : cash.offer,
    creditEach: linePayout === "credit" && paidEach != null ? paidEach : credit.offer,
    scaleCashEach: cash.offer,
    scaleCreditEach: credit.offer,
    priceEdited: paidEach != null && roundMoney(paidEach) !== roundMoney(linePayout === "credit" ? credit.offer : cash.offer),
    bulk: cash.bulk,
    paused: cash.paused,
    ownerApproval: variant.market > 250,
    cap,
    capUsed: qty,
    name: variant.name,
    setName: variant.setName,
    setCode: variant.setCode,
    number: variant.number,
    imageUrl: variant.imageUrl,
    imageTcgId: variant.imageTcgId,
    scryfallId: variant.scryfallId,
    accepted: true,
    linePayout,
  };
}

export function repriceQuoteLine(line: QuoteLine, condition: Condition): QuoteLine {
  if (line.kind !== "single" || !line.prefix) return { ...line, condition };
  const cash = priceSingle({ prefix: line.prefix, market: line.market, condition, payout: "cash", hotlist: line.hotlist, newSet: line.newSet });
  const credit = priceSingle({ prefix: line.prefix, market: line.market, condition, payout: "credit", hotlist: line.hotlist, newSet: line.newSet });
  return {
    ...line,
    condition,
    cashEach: cash.offer,
    creditEach: credit.offer,
    scaleCashEach: cash.offer,
    scaleCreditEach: credit.offer,
    priceEdited: false,
  };
}

export function cleanQuoteField(value: string | null | undefined): string {
  if (value == null || value === "null") return "";
  return value;
}
