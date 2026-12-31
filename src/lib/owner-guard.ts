import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { sql } from "./db";
import { sumBuyPayoutsSince } from "./store";

export type BudgetSettings = {
  enabled: boolean;
  period: "week" | "month";
  amount: number;
  pinSet: boolean;
};

type SettingRow = { key: string; value: unknown };

async function readSetting<T>(key: string, fallback: T): Promise<T> {
  const rows = await sql<SettingRow>("select value from settings where key = $1", [key]);
  if (!rows[0]) return fallback;
  const value = rows[0].value;
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  await sql(
    `insert into settings (key, value) values ($1, $2::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [key, JSON.stringify(value)],
  );
}

export async function getBudgetSettings(): Promise<BudgetSettings> {
  const stored = await readSetting<Partial<BudgetSettings> & { pinHash?: string }>("staff_budget", {});
  return {
    enabled: Boolean(stored.enabled),
    period: stored.period === "month" ? "month" : "week",
    amount: Number(stored.amount ?? 500),
    pinSet: Boolean(stored.pinHash),
  };
}

export async function saveBudgetSettings(input: { enabled: boolean; period: "week" | "month"; amount: number }): Promise<BudgetSettings> {
  const stored = await readSetting<{ pinHash?: string; ownerSub?: string }>("staff_budget", {});
  await writeSetting("staff_budget", {
    enabled: input.enabled,
    period: input.period,
    amount: input.amount,
    pinHash: stored.pinHash,
    ownerSub: stored.ownerSub,
  });
  return getBudgetSettings();
}

export async function getOwnerSub(): Promise<string> {
  const stored = await readSetting<{ ownerSub?: string }>("staff_budget", {});
  return typeof stored.ownerSub === "string" ? stored.ownerSub : "";
}

export async function ownerAccess(sub: string): Promise<"owner" | "bootstrap" | "denied"> {
  const ownerSub = await getOwnerSub();
  if (!ownerSub) return "bootstrap";
  return ownerSub === sub ? "owner" : "denied";
}

export async function claimOwnerIfUnset(sub: string): Promise<void> {
  if (!sub) return;
  const stored = await readSetting<Record<string, unknown>>("staff_budget", {});
  if (typeof stored.ownerSub === "string" && stored.ownerSub) return;
  await writeSetting("staff_budget", { ...stored, ownerSub: sub });
}

export function hashPin(pin: string, salt = randomBytes(16).toString("hex")): string {
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

export function pinMatches(pin: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash || !/^\d{4}$/.test(pin)) return false;
  const next = scryptSync(pin, salt, 32);
  const prev = Buffer.from(hash, "hex");
  return prev.length === next.length && timingSafeEqual(prev, next);
}

export async function setOwnerPin(pin: string, currentPin?: string, ownerSub?: string): Promise<void> {
  if (!/^\d{4}$/.test(pin)) throw new Error("PIN must be 4 digits");
  const stored = await readSetting<{ pinHash?: string; ownerSub?: string } & Record<string, unknown>>("staff_budget", {});
  if (stored.pinHash) {
    if (!currentPin || !pinMatches(currentPin, stored.pinHash)) {
      throw new Error("Current owner PIN is required to change the PIN.");
    }
    if (stored.ownerSub && ownerSub && stored.ownerSub !== ownerSub) {
      throw new Error("Only the owner who set the PIN can change it.");
    }
  }
  await writeSetting("staff_budget", {
    ...stored,
    pinHash: hashPin(pin),
    ownerSub: stored.ownerSub || ownerSub || "",
  });
}

export async function verifyOwnerPin(pin: string): Promise<boolean> {
  const stored = await readSetting<{ pinHash?: string }>("staff_budget", {});
  if (!stored.pinHash) return false;
  return pinMatches(pin, stored.pinHash);
}

function periodStart(period: "week" | "month", now = new Date()): Date {
  const start = new Date(now);
  if (period === "month") {
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
    return start;
  }
  const day = start.getUTCDay();
  start.setUTCDate(start.getUTCDate() - day);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

export async function budgetCheck(spend: number, needsOwner: boolean): Promise<{ ok: boolean; reason?: string; remaining: number }> {
  const settings = await getBudgetSettings();
  const used = await sumBuyPayoutsSince(periodStart(settings.period).toISOString());
  const remaining = Math.round((settings.amount - used) * 100) / 100;
  if (needsOwner) return { ok: false, reason: "Owner approval is required for a card over $250.", remaining };
  if (settings.enabled && spend > remaining) {
    return { ok: false, reason: "This buy exceeds the remaining staff budget.", remaining };
  }
  return { ok: true, remaining };
}

export function shaPreview(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 8);
}
