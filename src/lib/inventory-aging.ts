export const AGING_FILTERS = ["all", "0-7", "7-30", "30-60", "60-90", "90"] as const;
export type AgingFilter = (typeof AGING_FILTERS)[number];

export function ageDays(intakeAt: string, now = new Date()): number {
  return Math.floor((now.getTime() - new Date(intakeAt).getTime()) / 86_400_000);
}

export function agingLabel(days: number): string {
  if (days >= 90) return "90+ days";
  if (days >= 60) return "60–90 days";
  if (days >= 30) return "30–60 days";
  if (days >= 7) return "7–30 days";
  if (days < 1) return "<1 day";
  return "0–7 days";
}

export function formatAgeDays(days: number): string {
  if (days < 1) return "<1 day";
  return `${days} day${days === 1 ? "" : "s"}`;
}

export function matchesAging(intakeAt: string, filter: AgingFilter, now = new Date()): boolean {
  if (filter === "all") return true;
  const days = ageDays(intakeAt, now);
  if (filter === "0-7") return days < 7;
  if (filter === "7-30") return days >= 7 && days < 30;
  if (filter === "30-60") return days >= 30 && days < 60;
  if (filter === "60-90") return days >= 60 && days < 90;
  return days >= 90;
}

export function marketDelta(currentMarket: number, buyMarket: number): { amount: number; pct: number } {
  const amount = Math.round((currentMarket - buyMarket) * 100) / 100;
  const pct = buyMarket ? Math.round((amount / buyMarket) * 1000) / 10 : 0;
  return { amount, pct };
}

export function unrealizedGain(currentMarket: number, costPaid: number, qty: number): number {
  return Math.round((currentMarket - costPaid) * qty * 100) / 100;
}

export function realizedProfit(salePrice: number, cost: number): number {
  return Math.round((salePrice - cost) * 100) / 100;
}
