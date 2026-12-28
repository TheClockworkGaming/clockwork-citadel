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
    barcodes: [{ value: input.barcode }],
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
    nodes { id sku product { id status } inventoryItem { id } }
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
  const barcode = barcodeFor(line.variant.prefix, line.variant.tcgId, line.variant.finish);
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

type TokenCache = { token: string; expiresAt: number };
const tokenMemory = globalThis as unknown as { citadelShopifyToken?: TokenCache };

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
  });
  const raw = await response.text();
  let json: { access_token?: string; expires_in?: number; error?: string; error_description?: string } = {};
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
  };
  return json.access_token;
}

export async function shopifyGraphql(query: string, variables: Record<string, unknown>, attempt = 0): Promise<unknown> {
  const token = await getAccessToken();
  const response = await fetch(`https://${SHOPIFY_STORE}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Shopify-Access-Token": token,
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await response.json().catch(() => null)) as {
    errors?: Array<{ message?: string }>;
    data?: unknown;
  } | null;
  if (response.status === 429 && attempt < 3) {
    const retryAfter = Number(response.headers.get("retry-after") ?? "1");
    await new Promise((resolve) => setTimeout(resolve, Math.min(8, Math.max(1, retryAfter)) * 1000));
    return shopifyGraphql(query, variables, attempt + 1);
  }
  if (!response.ok) {
    throw new Error(`Shopify GraphQL failed (${response.status})`);
  }
  if (json?.errors?.length) {
    throw new Error(json.errors.map((error) => error.message ?? "GraphQL error").join("; "));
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

export async function setShopifyAvailable(inventoryItemId: string, quantity: number, locationId = SHOPIFY_LOCATION_ID): Promise<void> {
  const activated = (await shopifyGraphql(INVENTORY_ACTIVATE_MUTATION, {
    inventoryItemId,
    locationId,
    available: quantity,
    idempotencyKey: `citadel-activate-${inventoryItemId}-${locationId}-${quantity}`,
  })) as { data?: { inventoryActivate?: { userErrors?: Array<{ message?: string }> } } };
  const activateErrors = activated.data?.inventoryActivate?.userErrors ?? [];
  if (activateErrors.length && !activateErrors.some((error) => /already|stocked/i.test(error.message ?? ""))) {
    throw new Error(activateErrors.map((error) => error.message).filter(Boolean).join("; ") || "Shopify inventory activate failed");
  }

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

export async function draftShopifyProduct(productId: string, inventoryItemId?: string): Promise<void> {
  if (inventoryItemId) await setShopifyAvailable(inventoryItemId, 0);
  const status = (await shopifyGraphql(PRODUCT_STATUS_MUTATION, {
    product: { id: productId, status: "DRAFT" },
  })) as { data?: { productUpdate?: { userErrors?: Array<{ message?: string }> } } };
  if (status.data?.productUpdate?.userErrors?.length) {
    throw new Error(status.data.productUpdate.userErrors.map((error) => error.message).filter(Boolean).join("; ") || "Shopify draft failed");
  }
}

async function findDraftProduct(title: string, sku: string): Promise<ShopifyIds | null> {
  const bySku = (await shopifyGraphql(FIND_VARIANT_QUERY, { query: `sku:${sku}` })) as {
    data?: { productVariants?: { nodes?: VariantNode[] } };
  };
  const skuMatch = bySku.data?.productVariants?.nodes?.find(
    (node) => node.sku === sku && node.product?.id && node.id && node.product.status !== "ARCHIVED",
  );
  if (skuMatch?.product?.id && skuMatch.id) {
    return {
      productId: skuMatch.product.id,
      variantId: skuMatch.id,
      inventoryItemId: skuMatch.inventoryItem?.id,
    };
  }

  const drafts = (await shopifyGraphql(FIND_DRAFT_QUERY, { query: "status:draft" })) as {
    data?: {
      products?: {
        nodes?: Array<{
          id?: string;
          title?: string;
          status?: string;
          variants?: { nodes?: VariantNode[] };
        }>;
      };
    };
  };
  const draft = drafts.data?.products?.nodes?.find((node) => node.status === "DRAFT" && node.title === title);
  const variant = draft?.variants?.nodes?.[0];
  if (!draft?.id || !variant?.id) return null;
  if (variant.sku && variant.sku !== sku) return null;
  return {
    productId: draft.id,
    variantId: variant.id,
    inventoryItemId: variant.inventoryItem?.id,
  };
}

async function attachImage(productId: string, variant: CardVariant, mediaCount: number): Promise<void> {
  if (mediaCount > 0) return;
  const imageUrl = publicImageUrl(variant);
  if (!imageUrl) return;
  try {
    await shopifyGraphql(PRODUCT_MEDIA_MUTATION, {
      product: { id: productId },
      media: [{ originalSource: imageUrl, mediaContentType: "IMAGE", alt: variant.name }],
    });
  } catch {
    // Image attach is optional and must not block the POS push.
  }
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
  const barcode = barcodeFor(line.variant.prefix, line.variant.tcgId, line.variant.finish);
  const title = shopifyTitle(
    line.variant.prefix,
    line.variant.name,
    line.variant.setName,
    line.variant.number,
    line.variant.finish,
    line.condition,
  );

  let productId = line.existing?.productId;
  let variantId = line.existing?.variantId;
  let inventoryItemId = line.existing?.inventoryItemId;
  let mediaCount = 0;

  if (productId) {
    const loaded = await loadProduct(productId);
    variantId = variantId ?? loaded.variantId;
    inventoryItemId = inventoryItemId ?? loaded.inventoryItemId;
    mediaCount = loaded.mediaCount;
  } else {
    const draft = await findDraftProduct(title, sku);
    if (draft?.productId && draft.variantId) {
      productId = draft.productId;
      variantId = draft.variantId;
      inventoryItemId = draft.inventoryItemId;
    }
  }

  if (!productId || !variantId) {
    const created = (await shopifyGraphql(PRODUCT_CREATE_MUTATION, {
      product: {
        title,
        productType: game.productType,
        vendor: game.vendor,
        tags: shopifyTags(line.variant.prefix, line.variant.finish, line.condition),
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
    })) as {
      data?: {
        productCreate?: {
          product?: { id?: string; variants?: { nodes?: Array<{ id?: string; inventoryItem?: { id?: string } }> } };
          userErrors?: Array<{ message?: string }>;
        };
      };
    };
    const product = created.data?.productCreate?.product;
    productId = product?.id;
    variantId = product?.variants?.nodes?.[0]?.id;
    inventoryItemId = product?.variants?.nodes?.[0]?.inventoryItem?.id;
    if (!productId || !variantId || created.data?.productCreate?.userErrors?.length) {
      throw new ShopifyPublishError(
        userErrorMessage(created.data?.productCreate?.userErrors, "Shopify productCreate failed"),
        { productId, variantId, inventoryItemId },
      );
    }
  }

  await line.onProgress?.({ productId, variantId, inventoryItemId });

  try {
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
  } catch (error) {
    throw new ShopifyPublishError(error instanceof Error ? error.message : "Shopify variant update failed", {
      productId,
      variantId,
      inventoryItemId,
    });
  }
  if (!inventoryItemId) {
    throw new ShopifyPublishError("Shopify variant update did not return an inventory item.", {
      productId,
      variantId,
    });
  }

  await line.onProgress?.({ productId, variantId, inventoryItemId });
  await attachImage(productId, line.variant, mediaCount);

  try {
    await setShopifyAvailable(inventoryItemId, line.quantity);

    const status = (await shopifyGraphql(PRODUCT_STATUS_MUTATION, {
      product: { id: productId, status: "ACTIVE" },
    })) as { data?: { productUpdate?: { userErrors?: Array<{ message?: string }> } } };
    if (status.data?.productUpdate?.userErrors?.length) {
      throw new Error(userErrorMessage(status.data.productUpdate.userErrors, "Shopify product activate failed"));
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
