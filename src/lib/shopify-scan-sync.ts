import { getDryRun } from "./app-settings";
import { skuForStockItem } from "./catalog-ids";
import { sql } from "./db";
import { aliasesForScanCode, backfillScanCodes } from "./scan-code";
import { FIND_VARIANT_QUERY, shopifyGraphql, shopifyMode } from "./shopify";

export type ScanSyncItem = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  scanCode: string;
  shopifyUpdated: boolean;
  shopifyBarcodes: string[];
  error?: string;
};

export type ScanSyncReport = {
  ranAt: string;
  items: ScanSyncItem[];
};

const VARIANT_BARCODES_QUERY = `query CitadelVariantBarcodes($id: ID!) {
  productVariant(id: $id) {
    id
    sku
    product { id }
    barcodes(first: 20) { nodes { value } }
  }
}`;

const VARIANT_BARCODE_UPDATE = `mutation CitadelVariantBarcodeUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id sku barcodes(first: 20) { nodes { value } } }
    userErrors { field message }
  }
}`;

type StockScanRow = {
  id: string;
  name: string;
  prefix: string;
  variant_id: string | null;
  barcode: string;
  finish: string;
  condition: string;
  scan_code: string;
  shopify_product_id: string | null;
  shopify_variant_id: string | null;
};

function barcodeValues(nodes: Array<{ value?: string | null }> | undefined): string[] {
  return (nodes ?? []).map((node) => String(node.value ?? "").trim()).filter(Boolean);
}

async function readVariant(variantId: string): Promise<{ id: string; sku: string; productId: string; barcodes: string[] } | null> {
  const json = (await shopifyGraphql(VARIANT_BARCODES_QUERY, { id: variantId })) as {
    data?: { productVariant?: { id?: string; sku?: string | null; product?: { id?: string }; barcodes?: { nodes?: Array<{ value?: string | null }> } } | null };
  };
  const variant = json.data?.productVariant;
  if (!variant?.id || !variant.product?.id) return null;
  return { id: variant.id, sku: variant.sku ?? "", productId: variant.product.id, barcodes: barcodeValues(variant.barcodes?.nodes) };
}

async function findVariantBySku(sku: string): Promise<{ id: string; productId: string } | null> {
  if (!sku) return null;
  const json = (await shopifyGraphql(FIND_VARIANT_QUERY, { query: `sku:${sku}` })) as {
    data?: { productVariants?: { nodes?: Array<{ id?: string; sku?: string | null; product?: { id?: string } }> } };
  };
  const match = json.data?.productVariants?.nodes?.find((node) => node.id && node.product?.id && node.sku === sku);
  if (!match?.id || !match.product?.id) return null;
  return { id: match.id, productId: match.product.id };
}

async function saveReport(report: ScanSyncReport): Promise<void> {
  await sql(
    `insert into settings (key, value) values ('scan_barcode_sync', $1::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [JSON.stringify(report)],
  );
}

export async function readScanSyncReport(): Promise<ScanSyncReport | null> {
  const rows = await sql<{ value: ScanSyncReport | string }>("select value from settings where key = 'scan_barcode_sync'");
  if (!rows[0]) return null;
  return typeof rows[0].value === "string" ? (JSON.parse(rows[0].value) as ScanSyncReport) : rows[0].value;
}

export async function syncScanBarcodesToShopify(): Promise<ScanSyncReport> {
  await backfillScanCodes();
  const rows = await sql<StockScanRow>(
    `select id, name, prefix, variant_id, barcode, finish, condition, scan_code, shopify_product_id, shopify_variant_id
     from stock_items
     where scan_code is not null and scan_code <> ''
     order by intake_at, id`,
  );
  const report: ScanSyncReport = {
    ranAt: new Date().toISOString(),
    items: rows.map((row) => ({
      id: row.id,
      name: row.name,
      sku: skuForStockItem({ prefix: row.prefix, variantId: row.variant_id, barcode: row.barcode, finish: row.finish, condition: row.condition }),
      barcode: row.barcode,
      scanCode: row.scan_code,
      shopifyUpdated: false,
      shopifyBarcodes: [],
    })),
  };

  if (shopifyMode() !== "live") {
    for (const item of report.items) item.error = "Shopify credentials are not configured on this server.";
    await saveReport(report);
    return report;
  }
  if (await getDryRun()) {
    for (const item of report.items) item.error = "Dry Run is on, so Shopify barcodes were not changed.";
    await saveReport(report);
    return report;
  }

  const groups = new Map<string, { productId: string; variantId: string; sku: string; rows: StockScanRow[] }>();
  for (const row of rows) {
    const item = report.items.find((entry) => entry.id === row.id)!;
    try {
      let variantId = row.shopify_variant_id ?? "";
      let productId = row.shopify_product_id ?? "";
      if (!variantId || !productId) {
        const found = await findVariantBySku(item.sku);
        if (!found) throw new Error(`No Shopify variant matched SKU ${item.sku || "(missing)"}.`);
        variantId = found.id;
        productId = found.productId;
        await sql(
          `update stock_items set shopify_product_id = $2, shopify_variant_id = $3 where id = $1`,
          [row.id, productId, variantId],
        );
      }
      const current = await readVariant(variantId);
      if (!current) throw new Error("Shopify did not return that variant.");
      if (!item.sku || current.sku !== item.sku) {
        throw new Error(`Shopify SKU ${current.sku || "(blank)"} does not match Citadel SKU ${item.sku || "(missing)"}. Left unchanged.`);
      }
      const key = `${current.productId}|${current.id}`;
      const group = groups.get(key) ?? { productId: current.productId, variantId: current.id, sku: item.sku, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
      item.shopifyBarcodes = current.barcodes;
    } catch (error) {
      item.error = error instanceof Error ? error.message : "Shopify barcode lookup failed";
    }
  }

  for (const group of groups.values()) {
    const canonical = [...new Set(group.rows.map((row) => row.scan_code))];
    const aliases = (await Promise.all(canonical.map((code) => aliasesForScanCode(code)))).flat();
    const wanted = [...new Set([...canonical, ...aliases])];
    try {
      const before = await readVariant(group.variantId);
      const already = Boolean(before && wanted.every((code) => before.barcodes.includes(code)) && before.barcodes.every((value) => wanted.includes(value)));
      let barcodes = before?.barcodes ?? [];
      if (!already) {
        const updated = (await shopifyGraphql(VARIANT_BARCODE_UPDATE, {
          productId: group.productId,
          variants: [{ id: group.variantId, barcodes: wanted.map((value) => ({ value })) }],
        })) as {
          data?: { productVariantsBulkUpdate?: { productVariants?: Array<{ barcodes?: { nodes?: Array<{ value?: string | null }> } }>; userErrors?: Array<{ message?: string }> } };
        };
        const error = updated.data?.productVariantsBulkUpdate?.userErrors?.[0]?.message;
        if (error) throw new Error(error);
        let after = await readVariant(group.variantId);
        for (let attempt = 0; attempt < 3 && !(after && wanted.every((code) => after!.barcodes.includes(code))); attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
          after = await readVariant(group.variantId);
        }
        barcodes = after?.barcodes ?? barcodeValues(updated.data?.productVariantsBulkUpdate?.productVariants?.[0]?.barcodes?.nodes);
      }
      const ok = wanted.every((code) => barcodes.includes(code)) && barcodes.every((value) => wanted.includes(value));
      if (!ok) throw new Error(`Shopify still shows ${barcodes.join(", ") || "no barcode"} after the update.`);
      for (const row of group.rows) {
        await sql("update stock_items set scan_code_synced_at = now() where id = $1", [row.id]);
        const item = report.items.find((entry) => entry.id === row.id);
        if (item) {
          item.shopifyUpdated = true;
          item.shopifyBarcodes = barcodes;
          item.error = undefined;
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Shopify barcode update failed";
      for (const row of group.rows) {
        const item = report.items.find((entry) => entry.id === row.id);
        if (item) item.error = message;
      }
    }
  }

  await saveReport(report);
  return report;
}
