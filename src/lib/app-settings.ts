import { sql } from "./db";

async function readFlag(key: string, fallback: boolean): Promise<boolean> {
  const rows = await sql<{ value: unknown }>("select value from settings where key = $1", [key]);
  if (!rows[0]) return fallback;
  const value = typeof rows[0].value === "string" ? JSON.parse(rows[0].value) : rows[0].value;
  return Boolean(value);
}

async function writeFlag(key: string, value: boolean): Promise<void> {
  await sql(
    `insert into settings (key, value) values ($1, $2::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [key, JSON.stringify(value)],
  );
}

export async function getDryRun(): Promise<boolean> {
  return readFlag("dry_run_shopify", false);
}

export async function setDryRun(value: boolean): Promise<boolean> {
  await writeFlag("dry_run_shopify", value);
  return value;
}
