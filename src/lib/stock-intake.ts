import { barcodeFor } from "./catalog-ids";
import type { BuyRecord, PayoutMode, QuoteLine } from "./types";

export type StockSourceType = "quick_buy" | "quote" | "receiving" | "import";

export type StockIntakeInput = {
  name: string;
  prefix: string;
  category: string;
  qty: number;
  condition: string;
  finish: string;
  setName: string;
  number: string;
  barcode: string;
  buyMarket: number;
  costPaid: number;
  currentMarket: number;
  intakeAt?: string;
  sourceBuyId?: string;
  sourceQuoteNumber?: string | null;
  sourceType?: StockSourceType;
  payoutType?: PayoutMode;
  boughtAt?: string;
  loggedBy?: string;
  imageUrl?: string;
  sourceLineKey?: string;
};

export function linePayout(line: QuoteLine, fallback: PayoutMode): PayoutMode {
  return line.linePayout === "credit" || line.linePayout === "cash" ? line.linePayout : fallback;
}

export function sourceBadge(sourceType: string | undefined, quoteNumber: string | null | undefined): string {
  if (quoteNumber) return quoteNumber;
  if (sourceType === "quote") return "Quote";
  if (sourceType === "receiving") return "Receiving";
  if (sourceType === "import") return "Import";
  return "Quick Buy";
}

export function inferBuySource(buy: BuyRecord, quoteNumber?: string | null): { sourceType: StockSourceType; sourceQuoteNumber: string | null } {
  if (quoteNumber) return { sourceType: "quote", sourceQuoteNumber: quoteNumber };
  const name = buy.customer.name.trim().toLowerCase();
  if (!name || name === "quick buy" || name === "walk-in") {
    return { sourceType: "quick_buy", sourceQuoteNumber: null };
  }
  return { sourceType: "quote", sourceQuoteNumber: null };
}

export function stockFromBuyLine(
  buy: BuyRecord,
  line: QuoteLine,
  index: number,
  options: { quoteNumber?: string | null; loggedBy?: string; sourceType?: StockSourceType } = {},
): StockIntakeInput {
  const payout = linePayout(line, buy.payoutMode);
  const inferred = inferBuySource(buy, options.quoteNumber);
  const sourceType = options.sourceType ?? inferred.sourceType;
  const tcgId = line.variantId?.split("-")[1] ?? "";
  const barcode =
    line.kind === "single" && line.prefix && tcgId && line.finish
      ? barcodeFor(line.prefix, tcgId, line.finish)
      : "";
  return {
    name: line.name ?? line.title,
    prefix: line.prefix ?? "",
    category: line.kind === "sealed" ? "sealed_box" : "single",
    qty: line.qty,
    condition: line.condition ?? "",
    finish: line.finish ?? "",
    setName: line.setName ?? "",
    number: line.number ?? "",
    barcode,
    buyMarket: line.market,
    costPaid: payout === "cash" ? line.cashEach : line.creditEach,
    currentMarket: line.market,
    intakeAt: buy.createdAt,
    sourceBuyId: buy.id,
    sourceQuoteNumber: options.quoteNumber ?? inferred.sourceQuoteNumber,
    sourceType,
    payoutType: payout,
    boughtAt: buy.createdAt,
    loggedBy: options.loggedBy ?? "",
    imageUrl: line.imageUrl ?? "",
    sourceLineKey: line.id || `${buy.id}-${index}`,
  };
}
