export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

export function clampQty(qty: number, max: number): number {
  if (!Number.isFinite(qty)) return 0;
  return Math.max(0, Math.min(max, Math.floor(qty)));
}
