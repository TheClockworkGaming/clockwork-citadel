import {
  copyCapForMarket,
  priceSealed,
  priceSingle,
  priceSlab,
  quoteNeedsOwnerApproval,
  SEALED_MAX_UNITS,
} from "./buy-scale";
import { resolveVariant } from "./justtcg";
import { roundMoney } from "./money";
import { SAMPLE_SEALED, SAMPLE_SLABS } from "./sample-catalog";
import { linePayout } from "./stock-intake";
import { getNewSetPause } from "./store";
import { CONDITIONS, type Condition, type PayoutMode, type QuoteLine } from "./types";

function money(value: unknown): number | null {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return roundMoney(amount);
}

function negotiated(client: unknown, scale: number, market: number): number | null {
  const amount = money(client);
  if (amount === null) return scale;
  if (amount - market > 0.001) return null;
  return amount;
}

export async function validateBuyLines(
  lines: QuoteLine[],
  inventory: Record<string, number>,
  sealedInventory: Record<string, number>,
): Promise<{ ok: true; lines: QuoteLine[] } | { ok: false; status: number; error: string }> {
  const newSetPause = await getNewSetPause();
  const quoteCounts: Record<string, number> = {};
  const validated: QuoteLine[] = [];

  for (const line of lines) {
    const qty = Math.floor(Number(line.qty));
    if (!Number.isFinite(qty) || qty < 1 || qty > 8) {
      return { ok: false, status: 400, error: "Each line needs a valid quantity." };
    }

    if (line.kind === "single") {
      if (!line.variantId || !line.condition || !CONDITIONS.includes(line.condition as Condition)) {
        return { ok: false, status: 400, error: "Each single needs a known card and condition." };
      }
      const variant = await resolveVariant(line.variantId);
      if (!variant) return { ok: false, status: 400, error: "Unknown card variant." };
      const cash = priceSingle({
        prefix: variant.prefix,
        market: variant.market,
        condition: line.condition,
        payout: "cash",
        hotlist: Boolean(line.hotlist),
        newSet: Boolean(variant.newSet),
        newSetPause,
      });
      const credit = priceSingle({
        prefix: variant.prefix,
        market: variant.market,
        condition: line.condition,
        payout: "credit",
        hotlist: Boolean(line.hotlist),
        newSet: Boolean(variant.newSet),
        newSetPause,
      });
      const cashEach = negotiated(line.cashEach, cash.offer, variant.market);
      const creditEach = negotiated(line.creditEach, credit.offer, variant.market);
      if (cashEach === null || creditEach === null) {
        return { ok: false, status: 400, error: `Offer for ${variant.name} cannot exceed market price.` };
      }
      const cap = copyCapForMarket(variant.market);
      const used = (inventory[variant.id] ?? 0) + (quoteCounts[variant.id] ?? 0);
      if (used + qty > cap) {
        return { ok: false, status: 409, error: `Copy cap reached for ${variant.name} (${variant.finish}). Max ${cap}x.` };
      }
      quoteCounts[variant.id] = (quoteCounts[variant.id] ?? 0) + qty;
      validated.push({
        ...line,
        qty,
        variantId: variant.id,
        title: `${variant.name} · ${variant.setName} #${variant.number}`,
        prefix: variant.prefix,
        finish: variant.finish,
        condition: line.condition,
        market: variant.market,
        cashEach,
        creditEach,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        priceEdited: cashEach !== cash.offer || creditEach !== credit.offer,
        bulk: cash.bulk,
        paused: cash.paused,
        ownerApproval: variant.market > 250,
        cap,
        capUsed: used + qty,
        name: variant.name,
        setName: variant.setName,
        setCode: variant.setCode,
        number: variant.number,
        imageUrl: variant.imageUrl,
        imageTcgId: variant.imageTcgId,
        scryfallId: variant.scryfallId,
        hotlist: Boolean(line.hotlist),
        newSet: Boolean(variant.newSet),
      });
      continue;
    }

    if (line.kind === "sealed") {
      const sku = SAMPLE_SEALED.find((item) => item.sku === line.sku);
      if (!sku) return { ok: false, status: 400, error: "Unknown sealed product." };
      const cash = priceSealed({ ...sku, payout: "cash" });
      const credit = priceSealed({ ...sku, payout: "credit" });
      const cashEach = negotiated(line.cashEach, cash.offer, sku.market);
      const creditEach = negotiated(line.creditEach, credit.offer, sku.market);
      if (cashEach === null || creditEach === null) {
        return { ok: false, status: 400, error: `Offer for ${sku.name} cannot exceed market price.` };
      }
      const used = (sealedInventory[sku.sku] ?? 0) + (quoteCounts[sku.sku] ?? 0);
      if (used + qty > SEALED_MAX_UNITS) {
        return { ok: false, status: 409, error: `Sealed cap reached for ${sku.sku}. Max ${SEALED_MAX_UNITS} units.` };
      }
      quoteCounts[sku.sku] = (quoteCounts[sku.sku] ?? 0) + qty;
      validated.push({
        ...line,
        qty,
        sku: sku.sku,
        title: sku.name,
        prefix: sku.prefix,
        market: sku.market,
        cashEach,
        creditEach,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        priceEdited: cashEach !== cash.offer || creditEach !== credit.offer,
        ownerApproval: cash.ownerApproval,
        cap: SEALED_MAX_UNITS,
        capUsed: used + qty,
      });
      continue;
    }

    if (line.kind === "slab") {
      const slab = SAMPLE_SLABS.find((item) => item.id === line.slabId);
      if (!slab) return { ok: false, status: 400, error: "Unknown slab." };
      const cash = priceSlab({ ...slab, payout: "cash" });
      const credit = priceSlab({ ...slab, payout: "credit" });
      if (!cash.accepted) return { ok: false, status: 400, error: cash.reason };
      const cashEach = negotiated(line.cashEach, cash.offer, slab.comp);
      const creditEach = negotiated(line.creditEach, credit.offer, slab.comp);
      if (cashEach === null || creditEach === null) {
        return { ok: false, status: 400, error: `Offer for ${slab.name} cannot exceed the slab comp.` };
      }
      validated.push({
        ...line,
        qty: 1,
        slabId: slab.id,
        title: `${slab.company} ${slab.grade}${slab.pristine ? " Pristine" : ""} ${slab.name}`,
        prefix: "PKMN",
        market: slab.comp,
        cashEach,
        creditEach,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        priceEdited: cashEach !== cash.offer || creditEach !== credit.offer,
        ownerApproval: cash.ownerApproval,
        cap: 1,
        capUsed: 1,
      });
      continue;
    }

    return { ok: false, status: 400, error: "Unknown quote line." };
  }

  return { ok: true, lines: validated };
}

export function buyTotals(lines: QuoteLine[], payoutMode: PayoutMode) {
  const mixed = lines.some((line) => line.linePayout === "cash" || line.linePayout === "credit");
  const cashTotal = roundMoney(
    lines.reduce((sum, line) => {
      const payout = mixed ? linePayout(line, payoutMode) : payoutMode;
      return payout === "cash" ? sum + line.cashEach * line.qty : sum;
    }, 0),
  );
  const creditTotal = roundMoney(
    lines.reduce((sum, line) => {
      const payout = mixed ? linePayout(line, payoutMode) : payoutMode;
      return payout === "credit" ? sum + line.creditEach * line.qty : sum;
    }, 0),
  );
  const payoutTotal = mixed ? roundMoney(cashTotal + creditTotal) : payoutMode === "cash" ? cashTotal : creditTotal;
  const cashPaid = mixed ? cashTotal : payoutMode === "cash" ? cashTotal : 0;
  return {
    cashTotal: mixed ? cashTotal : roundMoney(lines.reduce((sum, line) => sum + line.cashEach * line.qty, 0)),
    creditTotal: mixed ? creditTotal : roundMoney(lines.reduce((sum, line) => sum + line.creditEach * line.qty, 0)),
    payoutTotal,
    ownerApproval: quoteNeedsOwnerApproval(
      lines.map((line) => line.market),
      payoutTotal,
    ),
    agreementRequired: cashPaid > 200,
  };
}
