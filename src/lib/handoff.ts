import { ageDays } from "./inventory-aging";
import type { StockItem } from "./stock-store";

export const DEFAULT_STALE_DAYS = 21;
export const DEFAULT_STALE_PRICE = 20;

export type HandoffItem = {
  id: string;
  name: string;
  setName: string;
  number: string;
  finish: string;
  condition: string;
  qty: number;
  barcode: string;
  daysListed: number;
  listPrice: number;
  costPaid: number;
  shopifyProductId: string | null;
  shopifyInventoryItemId: string | null;
};

export function isStaleSingle(
  item: Pick<StockItem, "status" | "category" | "intakeAt" | "listedAt" | "currentMarket" | "buyMarket">,
  days = DEFAULT_STALE_DAYS,
  minPrice = DEFAULT_STALE_PRICE,
  now = new Date(),
): boolean {
  if (item.status !== "in_stock") return false;
  if (item.category !== "single") return false;
  const listed = item.listedAt || item.intakeAt;
  const price = item.currentMarket || item.buyMarket;
  return ageDays(listed, now) >= days && price >= minPrice;
}

export function handoffCsv(items: HandoffItem[], pulledAt: string): string {
  const headers = ["Card Name", "Set", "Collector #", "Finish", "Condition", "Qty", "Market Price", "Citadel Cost Basis", "CW SKU", "Pulled Date"];
  const rows = items.map((item) =>
    [item.name, item.setName, item.number, item.finish, item.condition, item.qty, item.listPrice, item.costPaid, item.barcode, pulledAt]
      .map((value) => {
        const text = String(value ?? "");
        return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      })
      .join(","),
  );
  return [headers.join(","), ...rows].join("\n");
}
