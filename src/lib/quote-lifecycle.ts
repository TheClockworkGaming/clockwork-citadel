export const QUOTE_STATUSES = ["Draft", "Sent", "Accepted", "Declined", "Expired"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_AGING_DAYS = 7;
export const QUOTE_EXPIRE_DAYS = 30;

export function quoteAgeDays(createdAt: string, now = new Date()): number {
  return Math.floor((now.getTime() - new Date(createdAt).getTime()) / 86_400_000);
}

export function quoteIsAging(createdAt: string, status: QuoteStatus, now = new Date()): boolean {
  if (status === "Accepted" || status === "Declined" || status === "Expired") return false;
  return quoteAgeDays(createdAt, now) >= QUOTE_AGING_DAYS;
}

export function quoteShouldExpire(createdAt: string, status: QuoteStatus, now = new Date()): boolean {
  if (status === "Accepted" || status === "Declined" || status === "Expired") return false;
  return quoteAgeDays(createdAt, now) >= QUOTE_EXPIRE_DAYS;
}

export function formatQuoteId(year: number, seq: number): string {
  return `Q-${year}-${String(seq).padStart(4, "0")}`;
}

export function selectedQuoteLines<T extends { accepted?: boolean }>(lines: T[]): T[] {
  return lines.filter((line) => line.accepted !== false);
}

export function remainingQuoteLines<T extends { accepted?: boolean }>(lines: T[]): T[] {
  return lines.filter((line) => line.accepted === false).map((line) => ({ ...line, accepted: false }));
}
