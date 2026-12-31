import { beforeEach, describe, expect, it, vi } from "vitest";
import { commitBuy } from "../src/lib/buy-commit";
import { sql } from "../src/lib/db";
import { deleteStockItem, listStockByBuy } from "../src/lib/stock-store";
import { getBuy } from "../src/lib/store";
import type { QuoteLine } from "../src/lib/types";

const shopify = vi.hoisted(() => ({
  setShopifyAvailable: vi.fn(async () => undefined),
  draftShopifyProduct: vi.fn(async () => undefined),
  shopifyGraphql: vi.fn(async () => ({ data: { productVariants: { nodes: [] } } })),
  shopifyMode: vi.fn(() => "live" as const),
  lookupShopifySkus: vi.fn(async () => new Map()),
  publishLineToShopify: vi.fn(async (line: { variant: { name: string }; existing?: { productId?: string } }) => ({
    mode: "live" as const,
    preview: {},
    result: {
      productId: line.existing?.productId ?? `gid://shopify/Product/${line.variant.name}`,
      variantId: `gid://shopify/ProductVariant/${line.variant.name}`,
      inventoryItemId: `gid://shopify/InventoryItem/${line.variant.name}`,
      sku: "SKU",
      barcode: "CW",
    },
  })),
}));

vi.mock("../src/lib/shopify", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/shopify")>("../src/lib/shopify");
  return {
    ...actual,
    shopifyMode: shopify.shopifyMode,
    setShopifyAvailable: shopify.setShopifyAvailable,
    draftShopifyProduct: shopify.draftShopifyProduct,
    shopifyGraphql: shopify.shopifyGraphql,
    lookupShopifySkus: shopify.lookupShopifySkus,
    publishLineToShopify: shopify.publishLineToShopify,
  };
});

function line(index: number, overrides: Partial<QuoteLine> = {}): QuoteLine {
  return {
    id: `line-${index}`,
    kind: "single",
    variantId: `MTG-PUB${index}-NORMAL`,
    title: `Publish Card ${index}`,
    prefix: "MTG",
    finish: "Normal",
    condition: "NM",
    qty: 1,
    market: 10,
    hotlist: false,
    newSet: false,
    cashEach: 4,
    creditEach: 5,
    bulk: false,
    paused: false,
    ownerApproval: false,
    cap: 4,
    capUsed: 1,
    name: `Publish Card ${index}`,
    setName: "Test",
    number: String(index),
    ...overrides,
  };
}

async function buyWithLines(count: number, prefix: string) {
  return commitBuy({
    id: `CWBUY-${prefix}-${Date.now().toString(36).toUpperCase()}`,
    payoutMode: "cash",
    payoutTotal: count * 4,
    cashTotal: count * 4,
    creditTotal: count * 5,
    customer: { name: "Quick Buy", phone: "", email: "", under18: false },
    ownerApproval: false,
    agreementRequired: false,
    lines: Array.from({ length: count }, (_, index) => line(index + 1, { id: `${prefix}-${index + 1}`, variantId: `MTG-${prefix}${index + 1}-NORMAL`, name: `${prefix} ${index + 1}` })),
    sourceType: "quick_buy",
    enqueueShopify: true,
  });
}

describe("fast publish queue", () => {
  beforeEach(async () => {
    shopify.publishLineToShopify.mockClear();
    shopify.draftShopifyProduct.mockClear();
    shopify.lookupShopifySkus.mockClear();
    shopify.shopifyGraphql.mockClear();
    const { setDryRun } = await import("../src/lib/app-settings");
    await setDryRun(false);
  });

  it("publishes a mocked 50-card buy with bounded concurrency", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { listPublishJobs } = await import("../src/lib/shopify-publish-queue");
    let inFlight = 0;
    let maxInFlight = 0;
    shopify.publishLineToShopify.mockImplementation(async (input: { variant: { name: string } }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return {
        mode: "live" as const,
        preview: {},
        result: {
          productId: `gid://shopify/Product/${input.variant.name}`,
          variantId: `gid://shopify/ProductVariant/${input.variant.name}`,
          inventoryItemId: `gid://shopify/InventoryItem/${input.variant.name}`,
          sku: "SKU",
          barcode: "CW",
        },
      };
    });
    const committed = await buyWithLines(50, "FIFTY");
    await drainPublishJobs({ buyId: committed.buy.id, maxRounds: 20 });
    const jobs = await listPublishJobs(committed.buy.id);
    expect(jobs).toHaveLength(50);
    expect(jobs.every((job) => job.status === "done")).toBe(true);
    expect(shopify.publishLineToShopify).toHaveBeenCalledTimes(50);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(5);
    expect((await getBuy(committed.buy.id))?.shopify?.status).toBe("synced");
  }, 30000);

  it("finishes a partial draft after a crash instead of skipping the saved product id", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { listPublishJobs, savePublishJobIds } = await import("../src/lib/shopify-publish-queue");
    const committed = await buyWithLines(1, "MEW");
    const jobs = await listPublishJobs(committed.buy.id);
    await savePublishJobIds(jobs[0]!.id, {
      productId: "gid://shopify/Product/mew-draft",
      variantId: "gid://shopify/ProductVariant/mew-draft",
      inventoryItemId: "gid://shopify/InventoryItem/mew-draft",
      stage: "partial",
    });
    await sql(
      `update shopify_publish_jobs
       set status = 'processing', lease_expires_at = now() - interval '5 seconds'
       where id = $1`,
      [jobs[0]!.id],
    );
    await drainPublishJobs({ buyId: committed.buy.id });
    expect(shopify.publishLineToShopify).toHaveBeenCalledWith(expect.objectContaining({
      existing: expect.objectContaining({ productId: "gid://shopify/Product/mew-draft" }),
    }));
    expect((await listPublishJobs(committed.buy.id))[0]?.status).toBe("done");
  });

  it("retries GraphQL THROTTLED responses with backoff", async () => {
    const actual = await vi.importActual<typeof import("../src/lib/shopify")>("../src/lib/shopify");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ access_token: "token", expires_in: 3600 }),
        text: async () => JSON.stringify({ access_token: "token", expires_in: 3600 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }], extensions: { cost: { throttleStatus: { currentlyAvailable: 0, restoreRate: 100, maximumAvailable: 100 } } } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ data: { shop: { name: "Clockwork" } } }),
      });
    vi.stubGlobal("fetch", fetchMock);
    process.env.SHOPIFY_CLIENT_ID = "id";
    process.env.SHOPIFY_CLIENT_SECRET = "secret";
    const started = Date.now();
    const result = await actual.shopifyGraphql("query { shop { name } }", {});
    expect(result).toEqual({ data: { shop: { name: "Clockwork" } } });
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
    vi.unstubAllGlobals();
  });

  it("serializes duplicate SKU jobs so they cannot publish at the same time", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    let overlapping = false;
    let active = 0;
    shopify.publishLineToShopify.mockImplementation(async (input: { variant: { name: string } }) => {
      active += 1;
      if (active > 1) overlapping = true;
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      return {
        mode: "live" as const,
        preview: {},
        result: {
          productId: `gid://shopify/Product/${input.variant.name}`,
          variantId: "gid://shopify/ProductVariant/dup",
          inventoryItemId: "gid://shopify/InventoryItem/dup",
          sku: "SKU",
          barcode: "CW",
        },
      };
    });
    const committed = await commitBuy({
      id: `CWBUY-DUP-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 8,
      cashTotal: 8,
      creditTotal: 10,
      customer: { name: "Quick Buy", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [
        line(1, { id: "dup-a", variantId: "MTG-DUPSKU-NORMAL", name: "Dup A" }),
        line(2, { id: "dup-b", variantId: "MTG-DUPSKU-NORMAL", name: "Dup B" }),
      ],
      sourceType: "quick_buy",
      enqueueShopify: true,
    });
    await drainPublishJobs({ buyId: committed.buy.id });
    expect(shopify.publishLineToShopify).toHaveBeenCalledTimes(2);
    expect(overlapping).toBe(false);
  });

  it("cancels publish jobs when stock is deleted or a buy is voided mid-publish", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { cancelPublishJobsForBuy, cancelPublishJobsForLine, listPublishJobs } = await import("../src/lib/shopify-publish-queue");
    const { voidBuyAndCleanupShopify } = await import("../src/lib/void-buy");
    const deleted = await buyWithLines(1, "DEL");
    const stock = (await listStockByBuy(deleted.buy.id))[0]!;
    await deleteStockItem(stock.id);
    await cancelPublishJobsForLine(stock.sourceBuyId, stock.sourceLineKey);
    await drainPublishJobs({ buyId: deleted.buy.id });
    expect((await listPublishJobs(deleted.buy.id))[0]?.status).toBe("canceled");
    expect(shopify.publishLineToShopify).not.toHaveBeenCalled();

    const voided = await buyWithLines(1, "VOIDQ");
    shopify.publishLineToShopify.mockImplementationOnce(async () => {
      await cancelPublishJobsForBuy(voided.buy.id);
      return {
        mode: "live" as const,
        preview: {},
        result: {
          productId: "gid://shopify/Product/void-race",
          variantId: "gid://shopify/ProductVariant/void-race",
          inventoryItemId: "gid://shopify/InventoryItem/void-race",
          sku: "SKU",
          barcode: "CW",
        },
      };
    });
    const drain = drainPublishJobs({ buyId: voided.buy.id });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await voidBuyAndCleanupShopify(voided.buy.id);
    await drain;
    expect((await getBuy(voided.buy.id))?.voidedAt).toBeTruthy();
    expect((await listPublishJobs(voided.buy.id))[0]?.status).not.toBe("done");
  });
});
