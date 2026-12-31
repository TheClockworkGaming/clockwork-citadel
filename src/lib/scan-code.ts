import { sql } from "./db";

export async function allocateScanCode(): Promise<string> {
  const rows = await sql<{ code: string }>("select lpad(nextval('stock_scan_code_seq')::text, 8, '0') as code");
  const code = rows[0]?.code ?? "";
  if (!/^\d{8}$/.test(code)) throw new Error("Could not allocate a scan barcode.");
  return code;
}

export async function backfillScanCodes(): Promise<number> {
  const missing = await sql<{ id: string }>(
    "select id from stock_items where scan_code is null or scan_code = '' order by intake_at, id",
  );
  for (const row of missing) {
    const code = await allocateScanCode();
    await sql("update stock_items set scan_code = $2 where id = $1 and (scan_code is null or scan_code = '')", [row.id, code]);
  }
  return missing.length;
}
