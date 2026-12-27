import { barcodeFor, shopifyTags, shopifyTitle, skuFor } from "./catalog-ids";
import { GAMES, type CardVariant, type Condition } from "./types";

export const SHOPIFY_STORE = "31ihab-hr.myshopify.com";
export const SHOPIFY_LOCATION_ID = "gid://shopify/Location/88410489030";
export const SHOPIFY_LOCATION_NAME = "Clockwork Gaming";
export const SHOPIFY_POS_PUBLICATION = "gid://shopify/Publication/215364403398";
export const SHOPIFY_ONLINE_STORE_PUBLICATION = "gid://shopify/Publication/215364370630";
export const SHOPIFY_SHOP_PUBLICATION = "gid://shopify/Publication/215364501702";

export const PRODUCT_SET_MUTATION = `mutation CitadelProductSet($input: ProductSetInput!, $synchronous: Boolean!) {
  productSet(synchronous: $synchronous, input: $input) {
    product {
      id
      title
      status
      variants(first: 1) {
        nodes {
          id
          sku
          barcodes(first: 5) { nodes { value type } }
          inventoryItem {
            id
            tracked
            unitCost { amount }
          }
        }
      }
    }
    userErrors { field message }
  }
}`;

export const PRODUCT_ACTIVATE_MUTATION = `mutation CitadelActivate($input: ProductSetInput!, $synchronous: Boolean!) {
  productSet(synchronous: $synchronous, input: $input) {
    product { id status }
    userErrors { field message }
  }
}`;

export const PUBLISH_POS_MUTATION = `mutation CitadelPublishPos($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) {
    publishable { availablePublicationsCount { count } }
    userErrors { field message }
  }
}`;

export type ShopifyLineInput = {
  variant: CardVariant;
  condition: Condition;
  retailPrice: number;
  cost: number;
  quantity: number;
  distributor: "Buylist" | "Trade-In";
};

export type ShopifyPayloadPreview = {
  mode: "demo" | "live";
  store: string;
  locationId: string;
  locationName: string;
  publications: {
    pos: string;
    onlineStore: "off";
    shop: "off";
  };
  steps: Array<{ name: string; query: string; variables: Record<string, unknown> }>;
};

function credentialsPresent(): boolean {
  return Boolean(process.env.SHOPIFY_CLIENT_ID?.trim() && process.env.SHOPIFY_CLIENT_SECRET?.trim());
}

export function shopifyMode(): "demo" | "live" {
  return credentialsPresent() ? "live" : "demo";
}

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

  const draftInput = {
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
    productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
    variants: [
      {
        optionValues: [{ optionName: "Title", name: "Default Title" }],
        sku,
        barcodes: [{ value: barcode }],
        price: line.retailPrice.toFixed(2),
        inventoryItem: {
          cost: Number(line.cost.toFixed(2)),
          tracked: true,
          sku,
        },
        inventoryQuantities: [
          {
            locationId: SHOPIFY_LOCATION_ID,
            name: "available",
            quantity: line.quantity,
          },
        ],
      },
    ],
  };

  return {
    mode: shopifyMode(),
    store: SHOPIFY_STORE,
    locationId: SHOPIFY_LOCATION_ID,
    locationName: SHOPIFY_LOCATION_NAME,
    publications: {
      pos: SHOPIFY_POS_PUBLICATION,
      onlineStore: "off",
      shop: "off",
    },
    steps: [
      {
        name: "1. Create draft with inventoryItem.cost and tracked: true",
        query: PRODUCT_SET_MUTATION,
        variables: { synchronous: true, input: draftInput },
      },
      {
        name: "2. Set status ACTIVE after cost is stored",
        query: PRODUCT_ACTIVATE_MUTATION,
        variables: {
          synchronous: true,
          input: { id: "gid://shopify/Product/PENDING", status: "ACTIVE" },
        },
      },
      {
        name: "3. Publish only to Point of Sale",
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
  if (!response.ok) {
    throw new Error(`Shopify token request failed (${response.status})`);
  }
  const json = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error("Shopify token response was missing an access token");
  const expiresIn = Number(json.expires_in ?? 86399);
  tokenMemory.citadelShopifyToken = {
    token: json.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
  return json.access_token;
}

async function shopifyGraphql(query: string, variables: Record<string, unknown>): Promise<unknown> {
  const token = await getAccessToken();
  const response = await fetch(`https://${SHOPIFY_STORE}/admin/api/2025-10/graphql.json`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Shopify-Access-Token": token,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw new Error(`Shopify GraphQL failed (${response.status})`);
  }
  return response.json();
}

export async function publishLineToShopify(line: ShopifyLineInput): Promise<{
  mode: "demo" | "live";
  preview: ShopifyPayloadPreview;
  result?: unknown;
}> {
  const preview = buildShopifyPreview(line);
  if (shopifyMode() === "demo") {
    return { mode: "demo", preview };
  }

  const created = (await shopifyGraphql(preview.steps[0].query, preview.steps[0].variables)) as {
    data?: { productSet?: { product?: { id?: string }; userErrors?: Array<{ message: string }> } };
  };
  const productId = created.data?.productSet?.product?.id;
  const createErrors = created.data?.productSet?.userErrors ?? [];
  if (!productId || createErrors.length) {
    throw new Error(createErrors[0]?.message ?? "Shopify product create failed");
  }

  await shopifyGraphql(PRODUCT_ACTIVATE_MUTATION, {
    synchronous: true,
    input: { id: productId, status: "ACTIVE" },
  });
  await shopifyGraphql(PUBLISH_POS_MUTATION, {
    id: productId,
    input: [{ publicationId: SHOPIFY_POS_PUBLICATION }],
  });

  return { mode: "live", preview, result: { productId } };
}
