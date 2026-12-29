/** Sum money in integer cents so dashboard totals do not drift by a penny. */
export function sumMoneyCents(values: number[]): number {
  const cents = values.reduce((sum, value) => sum + Math.round((Number(value) || 0) * 100), 0);
  return cents / 100;
}

export function moneyFromCents(cents: number): number {
  return Math.round(cents) / 100;
}
