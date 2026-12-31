import { getDryRun } from "./app-settings";
import { shopifyGraphql, shopifyMode, VARIANT_UPDATE_MUTATION } from "./shopify";
import { sql } from "./db";
import { backfillScanCodes } from "./scan-code";

export type ScanSyncItem = {
  id: string;
  name: string;
  barcode: string;
  scanCode: string;
  shopifyUpdated: boolean;
  error?: string;
};

export async function syncScanBarcodesToShopify(): Promise<ScanSyncItem[]> {
  await backfillScanCodes();
  const rows = await sql<{
    id: string;
    name: string;
    barcode: string;
    scan_code: string;
    shopify_product_id: string | null;
    shopify_variant_id: string | null;
    scan_code_synced_at: string | null;
  }>(
    `select id, name, barcode, scan_code, shopify_product_id, shopify_variant_id, scan_code_synced_at
     from stock_items
     where scan_code is not null and scan_code <> ''
     order by intake_at, id`,
  );
  const report: ScanSyncItem[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    barcode: row.barcode,
    scanCode: row.scan_code,
    shopifyUpdated: Boolean(row.scan_code_synced_at),
  }));
  if (shopifyMode() !== "live" || (await getDryRun())) return report;

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!row.shopify_product_id || !row.shopify_variant_id) continue;
    const key = `${row.shopify_product_id}|${row.shopify_variant_id}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  for (const group of groups.values()) {
    if (group.every((row) => row.scan_code_synced_at)) continue;
    const productId = group[0]!.shopify_product_id!;
    const variantId = group[0]!.shopify_variant_id!;
    const barcodes = [...new Set(group.map((row) => row.scan_code))];
    try {
      const updated = (await shopifyGraphql(VARIANT_UPDATE_MUTATION, {
        productId,
        variants: [{ id: variantId, barcodes: barcodes.map((value) => ({ value })) }],
      })) as { data?: { productVariantsBulkUpdate?: { userErrors?: Array<{ message?: string }> } } };
      const error = updated.data?.productVariantsBulkUpdate?.userErrors?.[0]?.message;
      if (error) throw new Error(error);
      for (const row of group) {
        await sql("update stock_items set scan_code_synced_at = now() where id = $1", [row.id]);
        const item = report.find((entry) => entry.id === row.id);
        if (item) item.shopifyUpdated = true;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Shopify barcode update failed";
      for (const row of group) {
        const item = report.find((entry) => entry.id === row.id);
        if (item) item.error = message;
      }
    }
  }
  return report;
}
