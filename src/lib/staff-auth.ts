import { requireIdentity } from "../../cursor/identity";

export async function requireStaff(request: Request) {
  return requireIdentity(request);
}

const buckets = globalThis as unknown as { citadelRate?: Map<string, number[]> };

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  buckets.citadelRate ??= new Map();
  const now = Date.now();
  const recent = (buckets.citadelRate.get(key) ?? []).filter((stamp) => now - stamp < windowMs);
  if (recent.length >= limit) {
    buckets.citadelRate.set(key, recent);
    return false;
  }
  recent.push(now);
  buckets.citadelRate.set(key, recent);
  return true;
}
