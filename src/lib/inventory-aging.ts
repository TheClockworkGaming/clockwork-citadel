export const AGING_FILTERS = ["all", "30", "60", "90", "180", "365"] as const;
export type AgingFilter = (typeof AGING_FILTERS)[number];

export function ageDays(intakeAt: string, now = new Date()): number {
  return Math.floor((now.getTime() - new Date(intakeAt).getTime()) / 86_400_000);
}

export function agingLabel(days: number): string {
  if (days >= 365) return "1+ year";
  if (days >= 180) return "6+ months";
  if (days >= 90) return "90+ days";
  if (days >= 60) return "60+ days";
  if (days >= 30) return "30+ days";
  return "Under 30 days";
}

export function matchesAging(intakeAt: string, filter: AgingFilter, now = new Date()): boolean {
  if (filter === "all") return true;
  return ageDays(intakeAt, now) >= Number(filter);
}

export function unrealizedGain(currentMarket: number, costPaid: number, qty: number): number {
  return Math.round((currentMarket - costPaid) * qty * 100) / 100;
}

export function realizedProfit(salePrice: number, cost: number): number {
  return Math.round((salePrice - cost) * 100) / 100;
}
