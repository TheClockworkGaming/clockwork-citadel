import { barcodeFor, shopifyTags, shopifyTitle, skuFor } from "./catalog-ids";
import { INVENTORY_LEVEL_QUERY, INVENTORY_SET_MUTATION, inventorySetInput } from "./shopify-inventory";
import { GAMES, type CardVariant, type Condition } from "./types";

export const SHOPIFY_STORE = "31ihab-hr.myshopify.com";
export const SHOPIFY_API_VERSION = "2026-10";
export const SHOPIFY_LOCATION_ID = "gid://shopify/Location/88410489030";
export const SHOPIFY_LOCATION_NAME = "Clockwork Gaming";
export const SHOPIFY_POS_PUBLICATION = "gid://shopify/Publication/215364403398";
export const SHOPIFY_ONLINE_STORE_PUBLICATION = "gid://shopify/Publication/215364370630";
export const SHOPIFY_SHOP_PUBLICATION = "gid://shopify/Publication/215364501702";

export type ShopifyIds = {
  productId?: string;
  variantId?: string;
  inventoryItemId?: string;
};

export type ShopifyLineInput = {
  variant: CardVariant;
  condition: Condition;
  retailPrice: number;
  cost: number;
  quantity: number;
  distributor: "Buylist" | "Trade-In";
  existing?: ShopifyIds;
  lookup?: ShopifyIds;
  scanBarcodes?: string[];
  addedQuantity?: number;
  onProgress?: (ids: ShopifyIds) => Promise<void> | void;
};

export type ShopifyPublishResult = {
  productId: string;
  variantId: string;
  inventoryItemId?: string;
  sku: string;
  barcode: string;
};

export type ShopifyPayloadPreview = {
  mode: "demo" | "live";
  store: string;
  apiVersion: string;
  locationId: string;
  locationName: string;
  publications: {
    pos: string;
    onlineStore: "off";
    shop: "off";
  };
  steps: Array<{ name: string; query: string; variables: Record<string, unknown> }>;
};

export class ShopifyPublishError extends Error {
  productId?: string;
  variantId?: string;
  inventoryItemId?: string;
  constructor(message: string, ids?: ShopifyIds) {
    super(message);
    this.productId = ids?.productId;
    this.variantId = ids?.variantId;
    this.inventoryItemId = ids?.inventoryItemId;
  }
}

function credentialsPresent(): boolean {
  return Boolean(process.env.SHOPIFY_CLIENT_ID?.trim() && process.env.SHOPIFY_CLIENT_SECRET?.trim());
}

export function shopifyMode(): "demo" | "live" {
  return credentialsPresent() ? "live" : "demo";
}

export function variantUpdateInput(input: {
  variantId: string;
  price: number;
  barcode: string;
  sku: string;
  cost: number;
}): Record<string, unknown> {
  return {
    id: input.variantId,
    price: input.price.toFixed(2),
    barcodes: input.barcode.split(",").map((value) => value.trim()).filter(Boolean).map((value) => ({ value })),
    inventoryItem: {
      sku: input.sku,
      cost: input.cost.toFixed(2),
      tracked: true,
    },
  };
}

export const PRODUCT_CREATE_MUTATION = `mutation CitadelProductCreate($product: ProductCreateInput!) {
  productCreate(product: $product) {
    product {
      id
      status
      variants(first: 1) { nodes { id inventoryItem { id } } }
    }
    userErrors { field message }
  }
}`;

export const VARIANT_UPDATE_MUTATION = `mutation CitadelVariantUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id sku inventoryItem { id tracked unitCost { amount } } }
    userErrors { field message }
  }
}`;

export const INVENTORY_ACTIVATE_MUTATION = `mutation CitadelInventoryActivate($inventoryItemId: ID!, $locationId: ID!, $available: Int, $idempotencyKey: String!) {
  inventoryActivate(inventoryItemId: $inventoryItemId, locationId: $locationId, available: $available) @idempotent(key: $idempotencyKey) {
    inventoryLevel { id }
    userErrors { field message }
  }
}`;

export const PRODUCT_STATUS_MUTATION = `mutation CitadelProductStatus($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id status }
    userErrors { field message }
  }
}`;

export const PRODUCT_MEDIA_MUTATION = `mutation CitadelProductMedia($product: ProductUpdateInput!, $media: [CreateMediaInput!]) {
  productUpdate(product: $product, media: $media) {
    product { id }
    userErrors { field message }
  }
}`;

export const PUBLISH_POS_MUTATION = `mutation CitadelPublishPos($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) {
    publishable { availablePublicationsCount { count } }
    userErrors { field message }
  }
}`;

export const FIND_VARIANT_QUERY = `query CitadelFindVariant($query: String!) {
  productVariants(first: 5, query: $query) {
    nodes { id sku product { id status } inventoryItem { id } barcodes(first: 5) { nodes { value } } }
  }
}`;

export const FIND_VARIANTS_BATCH_QUERY = `query CitadelFindVariantsBatch($query: String!) {
  productVariants(first: 100, query: $query) {
    nodes { id sku product { id status } inventoryItem { id } }
  }
}`;

export const PRODUCT_SET_MUTATION = `mutation CitadelProductSet($input: ProductSetInput!, $synchronous: Boolean!) {
  productSet(synchronous: $synchronous, input: $input) {
    product {
      id
      status
      variants(first: 1) { nodes { id sku inventoryItem { id } } }
    }
    userErrors { field message }
  }
}`;

export const PRODUCT_BY_HANDLE_QUERY = `query CitadelProductByHandle($query: String!) {
  products(first: 1, query: $query) {
    nodes { id status variants(first: 1) { nodes { id sku inventoryItem { id } } } }
  }
}`;

export const FIND_DRAFT_QUERY = `query CitadelFindDraft($query: String!) {
  products(first: 50, query: $query) {
    nodes {
      id
      title
      status
      variants(first: 1) { nodes { id sku inventoryItem { id } } }
    }
  }
}`;

export const PRODUCT_LOOKUP_QUERY = `query CitadelProductLookup($id: ID!) {
  product(id: $id) {
    id
    status
    mediaCount { count }
    variants(first: 1) { nodes { id inventoryItem { id } } }
  }
}`;

export function buildShopifyPreview(line: ShopifyLineInput): ShopifyPayloadPreview {
  const game = GAMES[line.variant.prefix];
  const sku = skuFor(line.variant.prefix, line.variant.tcgId, line.variant.finish, line.condition);
  const barcode = (line.scanBarcodes ?? []).filter(Boolean).join(",") || barcodeFor(line.variant.prefix, line.variant.tcgId, line.variant.finish);
  const title = shopifyTitle(
    line.variant.prefix,
    line.variant.name,
    line.variant.setName,
    line.variant.number,
    line.variant.finish,
    line.condition,
  );
  const tags = shopifyTags(line.variant.prefix, line.variant.finish, line.condition);

  return {
    mode: shopifyMode(),
    store: SHOPIFY_STORE,
    apiVersion: SHOPIFY_API_VERSION,
    locationId: SHOPIFY_LOCATION_ID,
    locationName: SHOPIFY_LOCATION_NAME,
    publications: {
      pos: SHOPIFY_POS_PUBLICATION,
      onlineStore: "off",
      shop: "off",
    },
    steps: [
      {
        name: "1. Create draft product",
        query: PRODUCT_CREATE_MUTATION,
        variables: {
          product: {
            title,
            productType: game.productType,
            vendor: game.vendor,
            tags,
            status: "DRAFT",
            metafields: [
              {
                namespace: "custom",
                key: "distributor",
                type: "single_line_text_field",
                value: line.distributor,
              },
            ],
          },
        },
      },
      {
        name: "2. Set price, barcode, SKU, cost, and tracked inventory",
        query: VARIANT_UPDATE_MUTATION,
        variables: {
          productId: "gid://shopify/Product/PENDING",
          variants: [
            variantUpdateInput({
              variantId: "gid://shopify/ProductVariant/PENDING",
              price: line.retailPrice,
              barcode,
              sku,
              cost: line.cost,
            }),
          ],
        },
      },
      {
        name: "3. Activate inventory at Clockwork Gaming",
        query: INVENTORY_ACTIVATE_MUTATION,
        variables: {
          inventoryItemId: "gid://shopify/InventoryItem/PENDING",
          locationId: SHOPIFY_LOCATION_ID,
          available: line.quantity,
          idempotencyKey: "citadel-preview",
        },
      },
      {
        name: "4. Set status ACTIVE",
        query: PRODUCT_STATUS_MUTATION,
        variables: { product: { id: "gid://shopify/Product/PENDING", status: "ACTIVE" } },
      },
      {
        name: "5. Publish only to Point of Sale",
        query: PUBLISH_POS_MUTATION,
        variables: {
          id: "gid://shopify/Product/PENDING",
          input: [{ publicationId: SHOPIFY_POS_PUBLICATION }],
        },
      },
    ],
  };
}

type TokenCache = { token: string; expiresAt: number; scopes: string[] };
const tokenMemory = globalThis as unknown as { citadelShopifyToken?: TokenCache };

export function invalidateShopifyToken(): void {
  tokenMemory.citadelShopifyToken = undefined;
}

export function shopifyGrantedScopes(): string[] {
  return tokenMemory.citadelShopifyToken?.scopes ?? [];
}

function parseScopes(scope: string | undefined): string[] {
  return (scope ?? "")
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

async function getAccessToken(): Promise<string> {
  const cached = tokenMemory.citadelShopifyToken;
  if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token;

  const clientId = process.env.SHOPIFY_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim() ?? "";
  if (!clientId || !clientSecret) {
    throw new Error("Shopify credentials are not configured");
  }

  const response = await fetch(`https://${SHOPIFY_STORE}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await response.text();
  let json: { access_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string } = {};
  try {
    json = JSON.parse(raw) as typeof json;
  } catch {
    json = {};
  }
  if (!response.ok) {
    const detail = json.error_description || json.error || raw.slice(0, 180);
    throw new Error(`Shopify token request failed (${response.status}): ${detail}`);
  }
  if (!json.access_token) throw new Error("Shopify token response was missing an access token");
  const expiresIn = Number(json.expires_in ?? 86399);
  tokenMemory.citadelShopifyToken = {
    token: json.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
    scopes: parseScopes(json.scope),
  };
  return json.access_token;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function throttleWaitMs(json: {
  extensions?: { cost?: { throttleStatus?: { currentlyAvailable?: number; restoreRate?: number; maximumAvailable?: number } } };
} | null, attempt: number): number {
  const status = json?.extensions?.cost?.throttleStatus;
  const restoreRate = Number(status?.restoreRate ?? 50);
  const needed = Math.max(50, Number(status?.maximumAvailable ?? 100) - Number(status?.currentlyAvailable ?? 0));
  const fromCost = restoreRate > 0 ? Math.ceil((needed / restoreRate) * 1000) : 1000;
  return Math.min(8000, Math.max(500, fromCost, 400 * 2 ** attempt));
}

function isThrottled(json: { errors?: Array<{ message?: string; extensions?: { code?: string } }> } | null): boolean {
  return Boolean(json?.errors?.some((error) => /throttl/i.test(error.message ?? "") || error.extensions?.code === "THROTTLED"));
}

export const SHOPIFY_GRAPHQL_TIMEOUT_MS = 25000;

export function isShopifyTimeout(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const name = error instanceof Error ? error.name : "";
  return name === "TimeoutError" || name === "AbortError" || /aborted due to timeout|timed out|timeout/i.test(message);
}

function isAccessDenied(json: { errors?: Array<{ message?: string; extensions?: { code?: string } }> } | null, status: number): boolean {
  if (status === 401 || status === 403) return true;
  return Boolean(json?.errors?.some((error) => error.extensions?.code === "ACCESS_DENIED" || /access denied/i.test(error.message ?? "")));
}

export async function shopifyGraphql(query: string, variables: Record<string, unknown>, attempt = 0, authRetried = false): Promise<unknown> {
  const token = await getAccessToken();
  const response = await fetch(`https://${SHOPIFY_STORE}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Shopify-Access-Token": token,
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(SHOPIFY_GRAPHQL_TIMEOUT_MS),
  });
  const json = (await response.json().catch(() => null)) as {
    errors?: Array<{ message?: string; path?: Array<string | number>; extensions?: { code?: string } }>;
    data?: unknown;
    extensions?: { cost?: { throttleStatus?: { currentlyAvailable?: number; restoreRate?: number; maximumAvailable?: number } } };
  } | null;
  if ((response.status === 429 || isThrottled(json)) && attempt < 5) {
    const retryAfter = Number(response.headers.get("retry-after") ?? "0");
    await sleep(retryAfter > 0 ? Math.min(8, retryAfter) * 1000 : throttleWaitMs(json, attempt));
    return shopifyGraphql(query, variables, attempt + 1, authRetried);
  }
  if (response.status >= 500 && attempt < 4) {
    await sleep(Math.min(8000, 400 * 2 ** attempt));
    return shopifyGraphql(query, variables, attempt + 1, authRetried);
  }
  if (!authRetried && isAccessDenied(json, response.status)) {
    invalidateShopifyToken();
    return shopifyGraphql(query, variables, attempt, true);
  }
  if (!response.ok) {
    throw new Error(`Shopify GraphQL failed (${response.status})`);
  }
  if (json?.errors?.length) {
    throw new Error(json.errors.map((error) => {
      const path = error.path?.length ? ` (${error.path.join(".")})` : "";
      return `${error.message ?? "GraphQL error"}${path}`;
    }).join("; "));
  }
  return json;
}

function userErrorMessage(errors: Array<{ message?: string }> | undefined, fallback: string): string {
  const message = errors?.map((error) => error.message).filter(Boolean).join("; ");
  return message || fallback;
}

function publicImageUrl(variant: CardVariant): string | undefined {
  if (variant.imageUrl?.startsWith("https://")) return variant.imageUrl;
  if (variant.imageTcgId && /^\d{1,10}$/.test(variant.imageTcgId)) {
    return `https://tcgplayer-cdn.tcgplayer.com/product/${variant.imageTcgId}_in_400x400.jpg`;
  }
  return undefined;
}

type VariantNode = {
  id?: string;
  sku?: string | null;
  inventoryItem?: { id?: string };
  product?: { id?: string; status?: string };
};

async function loadProduct(productId: string): Promise<ShopifyIds & { mediaCount: number; status?: string }> {
  const found = (await shopifyGraphql(PRODUCT_LOOKUP_QUERY, { id: productId })) as {
    data?: {
      product?: {
        id?: string;
        status?: string;
        mediaCount?: { count?: number };
        variants?: { nodes?: VariantNode[] };
      } | null;
    };
  };
  const product = found.data?.product;
  const variant = product?.variants?.nodes?.[0];
  return {
    productId: product?.id,
    variantId: variant?.id,
    inventoryItemId: variant?.inventoryItem?.id,
    mediaCount: product?.mediaCount?.count ?? 0,
    status: product?.status,
  };
}

export async function setShopifyAvailable(
  inventoryItemId: string,
  quantity: number,
  locationId = SHOPIFY_LOCATION_ID,
  options?: { allowIncrease?: boolean },
): Promise<void> {
  const current = await readShopifyAvailable(inventoryItemId, locationId).catch(() => null);
  if (!options?.allowIncrease && current != null && quantity > current) {
    console.error(`shopify: refused to raise ${inventoryItemId} from ${current} to ${quantity}`);
    return;
  }
  const activated = (await shopifyGraphql(INVENTORY_ACTIVATE_MUTATION, {
    inventoryItemId,
    locationId,
    available: quantity,
    idempotencyKey: `citadel-activate-${inventoryItemId}-${locationId}-${quantity}`,
  })) as { data?: { inventoryActivate?: { userErrors?: Array<{ message?: string }> } } };
  const activateErrors = activated.data?.inventoryActivate?.userErrors ?? [];
  const alreadyStocked = activateErrors.some((error) => /already|stocked/i.test(error.message ?? ""));
  if (activateErrors.length && !alreadyStocked) {
    throw new Error(activateErrors.map((error) => error.message).filter(Boolean).join("; ") || "Shopify inventory activate failed");
  }
  if (!alreadyStocked) return;

  const set = (await shopifyGraphql(INVENTORY_SET_MUTATION, {
    input: inventorySetInput({ inventoryItemId, locationId, quantity }),
    idempotencyKey: `citadel-set-${inventoryItemId}-${locationId}-${quantity}-${Date.now()}`,
  })) as { data?: { inventorySetQuantities?: { userErrors?: Array<{ message?: string }> } } };
  const setErrors = set.data?.inventorySetQuantities?.userErrors ?? [];
  if (setErrors.length) {
    throw new Error(setErrors.map((error) => error.message).filter(Boolean).join("; ") || "Shopify inventory quantity was not updated");
  }
}

export async function readShopifyAvailable(inventoryItemId: string, locationId = SHOPIFY_LOCATION_ID): Promise<number | null> {
  const json = (await shopifyGraphql(INVENTORY_LEVEL_QUERY, { id: inventoryItemId, locationId })) as {
    data?: { inventoryItem?: { inventoryLevel?: { quantities?: Array<{ name?: string; quantity?: number }> } | null } };
  };
  const qty = json.data?.inventoryItem?.inventoryLevel?.quantities?.find((entry) => entry.name === "available")?.quantity;
  return qty == null ? null : Number(qty);
}

const PRODUCT_DELETE_MUTATION = `mutation productDelete($input: ProductDeleteInput!) {
  productDelete(input: $input, synchronous: true) {
    deletedProductId
    userErrors { field message }
  }
}`;

export async function deleteShopifyProduct(productId: string): Promise<void> {
  const result = (await shopifyGraphql(PRODUCT_DELETE_MUTATION, {
    input: { id: productId },
  })) as { data?: { productDelete?: { deletedProductId?: string | null; userErrors?: Array<{ message?: string }> } } };
  const errors = result.data?.productDelete?.userErrors ?? [];
  const message = errors.map((error) => error.message).filter(Boolean).join("; ");
  if (errors.length && !/not found|does not exist|already deleted/i.test(message)) {
    throw new Error(message || "Shopify product delete failed");
  }
}

export async function draftShopifyProduct(productId: string, inventoryItemId?: string): Promise<void> {
  if (inventoryItemId) await setShopifyAvailable(inventoryItemId, 0);
  const status = (await shopifyGraphql(PRODUCT_STATUS_MUTATION, {
    product: { id: productId, status: "DRAFT" },
  })) as { data?: { productUpdate?: { userErrors?: Array<{ message?: string }> } } };
  if (status.data?.productUpdate?.userErrors?.length) {
    throw new Error(status.data.productUpdate.userErrors.map((error) => error.message).filter(Boolean).join("; ") || "Shopify draft failed");
  }
}

const DRAFT_PRODUCTS_QUERY = `query draftProducts($cursor: String) {
  products(first: 50, after: $cursor, query: "status:draft") {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      title
      status
      createdAt
      totalInventory
      handle
      variants(first: 1) { nodes { sku } }
    }
  }
}`;

export type DraftShopifyProduct = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  totalInventory: number;
  handle: string;
  sku: string;
};

export async function listDraftShopifyProducts(): Promise<DraftShopifyProduct[]> {
  const found: DraftShopifyProduct[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page += 1) {
    const result = (await shopifyGraphql(DRAFT_PRODUCTS_QUERY, { cursor })) as {
      data?: {
        products?: {
          pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
          nodes?: Array<{
            id?: string;
            title?: string;
            status?: string;
            createdAt?: string;
            totalInventory?: number;
            handle?: string;
            variants?: { nodes?: Array<{ sku?: string | null }> };
          }>;
        };
      };
    };
    for (const node of result.data?.products?.nodes ?? []) {
      if (!node.id) continue;
      found.push({
        id: node.id,
        title: node.title ?? "",
        status: node.status ?? "",
        createdAt: node.createdAt ?? "",
        totalInventory: Number(node.totalInventory ?? 0),
        handle: node.handle ?? "",
        sku: node.variants?.nodes?.[0]?.sku ?? "",
      });
    }
    if (!result.data?.products?.pageInfo?.hasNextPage) break;
    cursor = result.data.products.pageInfo.endCursor ?? null;
    if (!cursor) break;
  }
  return found;
}

export function citadelHandle(sku: string): string {
  return `citadel-${sku.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 100);
}

export async function lookupShopifySkus(skus: string[]): Promise<Map<string, ShopifyIds & { status?: string }>> {
  const found = new Map<string, ShopifyIds & { status?: string }>();
  const unique = [...new Set(skus.filter(Boolean))];
  for (let index = 0; index < unique.length; index += 20) {
    const chunk = unique.slice(index, index + 20);
    const query = chunk.map((sku) => `sku:${sku}`).join(" OR ");
    const result = (await shopifyGraphql(FIND_VARIANTS_BATCH_QUERY, { query })) as {
      data?: { productVariants?: { nodes?: VariantNode[] } };
    };
    for (const node of result.data?.productVariants?.nodes ?? []) {
      if (!node.sku || !node.product?.id || !node.id || node.product.status === "ARCHIVED") continue;
      found.set(node.sku, {
        productId: node.product.id,
        variantId: node.id,
        inventoryItemId: node.inventoryItem?.id,
        status: node.product.status,
      });
    }
  }
  return found;
}

async function findExistingProduct(sku: string): Promise<ShopifyIds | null> {
  const bySku = await lookupShopifySkus([sku]);
  const match = bySku.get(sku);
  if (match?.productId && match.variantId) return match;

  const handle = citadelHandle(sku);
  const byHandle = (await shopifyGraphql(PRODUCT_BY_HANDLE_QUERY, { query: `handle:${handle}` })) as {
    data?: { products?: { nodes?: Array<{ id?: string; variants?: { nodes?: VariantNode[] } }> } };
  };
  const product = byHandle.data?.products?.nodes?.[0];
  const variant = product?.variants?.nodes?.[0];
  if (!product?.id || !variant?.id) return null;
  if (variant.sku && variant.sku !== sku) return null;
  return {
    productId: product.id,
    variantId: variant.id,
    inventoryItemId: variant.inventoryItem?.id,
  };
}

export async function publishLineToShopify(line: ShopifyLineInput): Promise<{
  mode: "demo" | "live";
  preview: ShopifyPayloadPreview;
  result?: ShopifyPublishResult;
}> {
  const preview = buildShopifyPreview(line);
  if (shopifyMode() === "demo") {
    throw new Error("Shopify credentials are not configured on this server.");
  }

  const game = GAMES[line.variant.prefix];
  const sku = skuFor(line.variant.prefix, line.variant.tcgId, line.variant.finish, line.condition);
  const barcode = (line.scanBarcodes ?? []).filter(Boolean).join(",") || barcodeFor(line.variant.prefix, line.variant.tcgId, line.variant.finish);
  const title = shopifyTitle(
    line.variant.prefix,
    line.variant.name,
    line.variant.setName,
    line.variant.number,
    line.variant.finish,
    line.condition,
  );

  let productId = line.existing?.productId ?? line.lookup?.productId;
  let variantId = line.existing?.variantId ?? line.lookup?.variantId;
  let inventoryItemId = line.existing?.inventoryItemId ?? line.lookup?.inventoryItemId;
  let createdFresh = false;

  if (productId && (!variantId || !inventoryItemId)) {
    const loaded = await loadProduct(productId);
    variantId = variantId ?? loaded.variantId;
    inventoryItemId = inventoryItemId ?? loaded.inventoryItemId;
  } else if (!productId) {
    const existing = await findExistingProduct(sku);
    if (existing?.productId && existing.variantId) {
      productId = existing.productId;
      variantId = existing.variantId;
      inventoryItemId = existing.inventoryItemId;
    }
  }

  if (!productId || !variantId) {
    const imageUrl = publicImageUrl(line.variant);
    try {
      const created = (await shopifyGraphql(PRODUCT_SET_MUTATION, {
        synchronous: true,
        input: {
          title,
          handle: citadelHandle(sku),
          productType: game.productType,
          vendor: game.vendor,
          tags: shopifyTags(line.variant.prefix, line.variant.finish, line.condition),
          status: "ACTIVE",
          metafields: [
            {
              namespace: "custom",
              key: "distributor",
              type: "single_line_text_field",
              value: line.distributor,
            },
          ],
          productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
          variants: [
            {
              optionValues: [{ optionName: "Title", name: "Default Title" }],
              price: line.retailPrice.toFixed(2),
              barcodes: barcode.split(",").map((value) => value.trim()).filter(Boolean).map((value) => ({ value })),
              sku,
              inventoryItem: { sku, cost: line.cost.toFixed(2), tracked: true },
              inventoryQuantities: [{ locationId: SHOPIFY_LOCATION_ID, name: "available", quantity: line.quantity }],
            },
          ],
        },
      })) as {
        data?: {
          productSet?: {
            product?: { id?: string; variants?: { nodes?: Array<{ id?: string; inventoryItem?: { id?: string } }> } };
            userErrors?: Array<{ message?: string }>;
          };
        };
      };
      const product = created.data?.productSet?.product;
      productId = product?.id;
      variantId = product?.variants?.nodes?.[0]?.id;
      inventoryItemId = product?.variants?.nodes?.[0]?.inventoryItem?.id;
      createdFresh = true;
      if (!productId || !variantId || created.data?.productSet?.userErrors?.length) {
        throw new ShopifyPublishError(
          userErrorMessage(created.data?.productSet?.userErrors, "Shopify productSet failed"),
          { productId, variantId, inventoryItemId },
        );
      }
    } catch (error) {
      const recovered = await findExistingProduct(sku);
      if (!recovered?.productId || !recovered.variantId) throw error;
      productId = recovered.productId;
      variantId = recovered.variantId;
      inventoryItemId = recovered.inventoryItemId;
      createdFresh = false;
    }
    if (imageUrl && productId) {
      void shopifyGraphql(PRODUCT_MEDIA_MUTATION, {
        product: { id: productId },
        media: [{ originalSource: imageUrl, mediaContentType: "IMAGE", alt: line.variant.name }],
      }).catch(() => undefined);
    }
  }

  await line.onProgress?.({ productId, variantId, inventoryItemId });

  try {
    if (!createdFresh) {
      const updated = (await shopifyGraphql(VARIANT_UPDATE_MUTATION, {
        productId,
        variants: [
          variantUpdateInput({
            variantId,
            price: line.retailPrice,
            barcode,
            sku,
            cost: line.cost,
          }),
        ],
      })) as {
        data?: {
          productVariantsBulkUpdate?: {
            productVariants?: Array<{ inventoryItem?: { id?: string } }>;
            userErrors?: Array<{ message?: string }>;
          };
        };
      };
      if (updated.data?.productVariantsBulkUpdate?.userErrors?.length) {
        throw new Error(userErrorMessage(updated.data.productVariantsBulkUpdate.userErrors, "Shopify variant update failed"));
      }
      inventoryItemId = updated.data?.productVariantsBulkUpdate?.productVariants?.[0]?.inventoryItem?.id ?? inventoryItemId;
      if (!inventoryItemId) {
        throw new Error("Shopify variant update did not return an inventory item.");
      }
      const current = await readShopifyAvailable(inventoryItemId);
      const added = Math.max(0, line.addedQuantity ?? 0);
      const target = current == null ? line.quantity : Math.min(line.quantity, current + added);
      if (current == null || target !== current) {
        await setShopifyAvailable(inventoryItemId, target, SHOPIFY_LOCATION_ID, { allowIncrease: target > (current ?? 0) });
      }
      const status = (await shopifyGraphql(PRODUCT_STATUS_MUTATION, {
        product: { id: productId, status: "ACTIVE" },
      })) as { data?: { productUpdate?: { userErrors?: Array<{ message?: string }> } } };
      if (status.data?.productUpdate?.userErrors?.length) {
        throw new Error(userErrorMessage(status.data.productUpdate.userErrors, "Shopify product activate failed"));
      }
    } else if (inventoryItemId) {
      const available = await readShopifyAvailable(inventoryItemId);
      if (available == null || available < line.quantity) {
        await setShopifyAvailable(inventoryItemId, line.quantity, SHOPIFY_LOCATION_ID, { allowIncrease: true });
      }
    }

    const published = (await shopifyGraphql(PUBLISH_POS_MUTATION, {
      id: productId,
      input: [{ publicationId: SHOPIFY_POS_PUBLICATION }],
    })) as { data?: { publishablePublish?: { userErrors?: Array<{ message?: string }> } } };
    if (published.data?.publishablePublish?.userErrors?.length) {
      throw new Error(userErrorMessage(published.data.publishablePublish.userErrors, "Shopify POS publish failed"));
    }
  } catch (error) {
    throw new ShopifyPublishError(error instanceof Error ? error.message : "Shopify publish failed", {
      productId,
      variantId,
      inventoryItemId,
    });
  }

  return { mode: "live", preview, result: { productId, variantId, inventoryItemId, sku, barcode } };
}
