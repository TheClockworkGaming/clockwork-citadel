import { isUniqueViolation, withTransaction } from "./db";
import { recordBuyIntoStock, listStockByBuy, type StockItem } from "./stock-store";
import type { StockSourceType } from "./stock-intake";
import { enqueuePublishJobsForBuy } from "./shopify-publish-queue";
import { addInventory, addSealedInventory, getBuyByIdempotencyKey, saveBuy } from "./store";
import type { BuyRecord, CustomerInfo, PayoutMode, QuoteLine } from "./types";

export async function commitBuy(input: {
  id: string;
  payoutMode: PayoutMode;
  payoutTotal: number;
  cashTotal: number;
  creditTotal: number;
  customer: CustomerInfo;
  ownerApproval: boolean;
  agreementRequired: boolean;
  lines: QuoteLine[];
  idempotencyKey?: string | null;
  quoteNumber?: string | null;
  loggedBy?: string;
  sourceType?: StockSourceType;
  enqueueShopify?: boolean;
}): Promise<{ buy: BuyRecord; stock: StockItem[]; replay: boolean }> {
  const key = input.idempotencyKey?.trim() || null;
  if (key) {
    const existing = await getBuyByIdempotencyKey(key);
    if (existing) return { buy: existing, stock: await listStockByBuy(existing.id), replay: true };
  }

  try {
    return await withTransaction(async () => {
      const buy = await saveBuy({
        id: input.id,
        payoutMode: input.payoutMode,
        payoutTotal: input.payoutTotal,
        cashTotal: input.cashTotal,
        creditTotal: input.creditTotal,
        customer: input.customer,
        ownerApproval: input.ownerApproval,
        agreementRequired: input.agreementRequired,
        lines: input.lines,
        idempotencyKey: key,
      });
      for (const line of input.lines) {
        if (line.kind === "single" && line.variantId) await addInventory(line.variantId, line.qty);
        if (line.kind === "sealed" && line.sku) await addSealedInventory(line.sku, line.qty);
      }
      const stock = await recordBuyIntoStock(buy, {
        quoteNumber: input.quoteNumber,
        loggedBy: input.loggedBy,
        sourceType: input.sourceType,
      });
      if (input.enqueueShopify) await enqueuePublishJobsForBuy(buy);
      return { buy, stock, replay: false };
    });
  } catch (error) {
    if (key && isUniqueViolation(error)) {
      const existing = await getBuyByIdempotencyKey(key);
      if (existing) return { buy: existing, stock: await listStockByBuy(existing.id), replay: true };
    }
    throw error;
  }
}
