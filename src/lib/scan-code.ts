import { skuForStockItem } from "./catalog-ids";
import { sql } from "./db";

export function printingKey(item: {
  prefix?: string | null;
  variantId?: string | null;
  barcode?: string | null;
  finish?: string | null;
  condition?: string | null;
}): string {
  const sku = skuForStockItem(item);
  if (sku) return sku;
  return [item.barcode ?? "", item.finish ?? "", item.condition ?? ""].join("|");
}

export async function allocateScanCode(): Promise<string> {
  const rows = await sql<{ code: string }>("select lpad(nextval('stock_scan_code_seq')::text, 8, '0') as code");
  const code = rows[0]?.code ?? "";
  if (!/^\d{8}$/.test(code)) throw new Error("Could not allocate a scan barcode.");
  return code;
}

export async function scanCodeForPrinting(item: {
  prefix?: string | null;
  variantId?: string | null;
  barcode?: string | null;
  finish?: string | null;
  condition?: string | null;
}): Promise<string> {
  const key = printingKey(item);
  const existing = await sql<{ scan_code: string }>("select scan_code from printing_scan_codes where printing_key = $1", [key]);
  if (existing[0]?.scan_code) return existing[0].scan_code;
  const fromStock = await sql<{ scan_code: string }>(
    `select scan_code from stock_items
     where scan_code is not null and scan_code <> ''
       and (
         ($1 <> '' and barcode = $1 and finish = $2 and condition = $3)
       )
     order by intake_at, id
     limit 1`,
    [item.barcode ?? "", item.finish ?? "", item.condition ?? ""],
  );
  const code = fromStock[0]?.scan_code || (await allocateScanCode());
  await sql(
    `insert into printing_scan_codes (printing_key, scan_code) values ($1, $2)
     on conflict (printing_key) do nothing`,
    [key, code],
  );
  const saved = await sql<{ scan_code: string }>("select scan_code from printing_scan_codes where printing_key = $1", [key]);
  return saved[0]?.scan_code || code;
}

export async function aliasesForScanCode(scanCode: string): Promise<string[]> {
  const rows = await sql<{ alias: string }>("select alias from scan_code_aliases where scan_code = $1 order by alias", [scanCode]);
  return rows.map((row) => row.alias);
}

export async function resolveScanCode(code: string): Promise<string> {
  const alias = await sql<{ scan_code: string }>("select scan_code from scan_code_aliases where alias = $1", [code]);
  return alias[0]?.scan_code || code;
}

export async function reconcilePrintingScanCodes(): Promise<number> {
  const rows = await sql<{
    id: string;
    prefix: string;
    variant_id: string | null;
    barcode: string;
    finish: string;
    condition: string;
    scan_code: string | null;
    intake_at: string;
  }>(
    `select id, prefix, variant_id, barcode, finish, condition, scan_code, intake_at
     from stock_items
     order by intake_at, id`,
  );
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = printingKey({
      prefix: row.prefix,
      variantId: row.variant_id,
      barcode: row.barcode,
      finish: row.finish,
      condition: row.condition,
    });
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  let changed = 0;
  for (const [key, group] of groups) {
    const codes = [...new Set(group.map((row) => row.scan_code).filter((code): code is string => Boolean(code)))];
    const canonical = codes[0] || (await allocateScanCode());
    await sql(
      `insert into printing_scan_codes (printing_key, scan_code) values ($1, $2)
       on conflict (printing_key) do update set scan_code = excluded.scan_code`,
      [key, canonical],
    );
    for (const code of codes) {
      if (code === canonical) continue;
      await sql(
        `insert into scan_code_aliases (alias, printing_key, scan_code) values ($1, $2, $3)
         on conflict (alias) do nothing`,
        [code, key, canonical],
      );
    }
    for (const row of group) {
      if (row.scan_code === canonical) continue;
      await sql("update stock_items set scan_code = $2, scan_code_synced_at = null where id = $1", [row.id, canonical]);
      changed += 1;
    }
  }
  return changed;
}

export async function backfillScanCodes(): Promise<number> {
  const missing = await sql<{ id: string }>(
    "select id from stock_items where scan_code is null or scan_code = '' order by intake_at, id",
  );
  for (const row of missing) {
    const code = await allocateScanCode();
    await sql("update stock_items set scan_code = $2 where id = $1 and (scan_code is null or scan_code = '')", [row.id, code]);
  }
  return missing.length + (await reconcilePrintingScanCodes());
}
