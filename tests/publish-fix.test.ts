import { beforeEach, describe, expect, it, vi } from "vitest";
import { commitBuy } from "../src/lib/buy-commit";
import { sql } from "../src/lib/db";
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

function line(id: string, name: string): QuoteLine {
  return {
    id,
    kind: "single",
    variantId: `MTG-${id}-NORMAL`,
    title: name,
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
    name,
    setName: "Test",
    number: "1",
  };
}

async function buyOne(tag: string) {
  return commitBuy({
    id: `CWBUY-${tag}-${Date.now().toString(36).toUpperCase()}`,
    payoutMode: "cash",
    payoutTotal: 4,
    cashTotal: 4,
    creditTotal: 5,
    customer: { name: "Quick Buy", phone: "", email: "", under18: false },
    ownerApproval: false,
    agreementRequired: false,
    lines: [line(`${tag}-1`, `${tag} Card`)],
    sourceType: "quick_buy",
    enqueueShopify: true,
  });
}

describe("publish fix", () => {
  beforeEach(async () => {
    shopify.publishLineToShopify.mockClear();
    shopify.lookupShopifySkus.mockClear();
    shopify.draftShopifyProduct.mockClear();
    const { setDryRun } = await import("../src/lib/app-settings");
    await setDryRun(false);
  });

  it("lets a slow Shopify response finish when it returns before the longer timeout", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { listPublishJobs } = await import("../src/lib/shopify-publish-queue");
    shopify.publishLineToShopify.mockImplementationOnce(async (input: { variant: { name: string } }) => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return {
        mode: "live" as const,
        preview: {},
        result: {
          productId: `gid://shopify/Product/${input.variant.name}`,
          variantId: "gid://shopify/ProductVariant/slow",
          inventoryItemId: "gid://shopify/InventoryItem/slow",
          sku: "SKU",
          barcode: "CW",
        },
      };
    });
    const committed = await buyOne("SLOW");
    await drainPublishJobs({ buyId: committed.buy.id });
    expect((await listPublishJobs(committed.buy.id))[0]?.status).toBe("done");
  });

  it("retries a timeout after looking the product up by SKU and does not create a duplicate", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { listPublishJobs } = await import("../src/lib/shopify-publish-queue");
    const committed = await buyOne("RETRY");
    const skuJobs = await listPublishJobs(committed.buy.id);
    shopify.publishLineToShopify
      .mockRejectedValueOnce(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))
      .mockImplementationOnce(async (input: { existing?: { productId?: string } }) => ({
        mode: "live" as const,
        preview: {},
        result: {
          productId: input.existing?.productId ?? "gid://shopify/Product/retry",
          variantId: "gid://shopify/ProductVariant/retry",
          inventoryItemId: "gid://shopify/InventoryItem/retry",
          sku: "SKU",
          barcode: "CW",
        },
      }));
    shopify.lookupShopifySkus.mockImplementation(async () => new Map([[skuJobs[0]!.sku, {
      productId: "gid://shopify/Product/retry",
      variantId: "gid://shopify/ProductVariant/retry",
      inventoryItemId: "gid://shopify/InventoryItem/retry",
    }]]));
    await drainPublishJobs({ buyId: committed.buy.id });
    const failed = (await listPublishJobs(committed.buy.id))[0]!;
    expect(failed.status).toBe("failed");
    expect(failed.shopifyProductId).toBe("gid://shopify/Product/retry");
    await sql("update shopify_publish_jobs set next_retry_at = now() - interval '1 second' where id = $1", [failed.id]);
    await drainPublishJobs({ buyId: committed.buy.id });
    expect((await listPublishJobs(committed.buy.id))[0]?.status).toBe("done");
    expect(shopify.publishLineToShopify.mock.calls[1]?.[0]).toEqual(expect.objectContaining({
      existing: expect.objectContaining({ productId: "gid://shopify/Product/retry" }),
    }));
  });

  it("finishes a partial DRAFT product instead of skipping its saved id", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { listPublishJobs, savePublishJobIds } = await import("../src/lib/shopify-publish-queue");
    const committed = await buyOne("DRAFT");
    const job = (await listPublishJobs(committed.buy.id))[0]!;
    await savePublishJobIds(job.id, {
      productId: "gid://shopify/Product/mew-draft",
      variantId: "gid://shopify/ProductVariant/mew-draft",
      inventoryItemId: "gid://shopify/InventoryItem/mew-draft",
      stage: "partial",
    });
    await drainPublishJobs({ buyId: committed.buy.id });
    expect(shopify.publishLineToShopify).toHaveBeenCalledWith(expect.objectContaining({
      existing: expect.objectContaining({ productId: "gid://shopify/Product/mew-draft" }),
    }));
    expect((await listPublishJobs(committed.buy.id))[0]?.status).toBe("done");
  });

  it("does not post after a void while publishing is in flight", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { listPublishJobs } = await import("../src/lib/shopify-publish-queue");
    const { voidBuyAndCleanupShopify } = await import("../src/lib/void-buy");
    const committed = await buyOne("VOIDFIX");
    let release: (() => void) | undefined;
    shopify.publishLineToShopify.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return {
        mode: "live" as const,
        preview: {},
        result: {
          productId: "gid://shopify/Product/void-fix",
          variantId: "gid://shopify/ProductVariant/void-fix",
          inventoryItemId: "gid://shopify/InventoryItem/void-fix",
          sku: "SKU",
          barcode: "CW",
        },
      };
    });
    const drain = drainPublishJobs({ buyId: committed.buy.id });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await voidBuyAndCleanupShopify(committed.buy.id);
    release?.();
    await drain;
    const job = (await listPublishJobs(committed.buy.id))[0]!;
    expect(job.status).not.toBe("done");
    expect((await getBuy(committed.buy.id))?.voidedAt).toBeTruthy();
  });

  it("reclaims an expired lease after a crash and finishes the job", async () => {
    const { drainPublishJobs } = await import("../src/lib/shopify-publish-worker");
    const { listPublishJobs } = await import("../src/lib/shopify-publish-queue");
    const committed = await buyOne("LEASE");
    const job = (await listPublishJobs(committed.buy.id))[0]!;
    await sql(
      `update shopify_publish_jobs
       set status = 'processing', lease_expires_at = now() - interval '5 seconds'
       where id = $1`,
      [job.id],
    );
    await drainPublishJobs({ buyId: committed.buy.id });
    expect((await listPublishJobs(committed.buy.id))[0]?.status).toBe("done");
  });
});
