import { after } from "next/server";
import { getDryRun } from "@/lib/app-settings";
import { writeAudit } from "@/lib/audit";
import { commitBuy } from "@/lib/buy-commit";
import { buyTotals, validateBuyLines } from "@/lib/buy-validate";
import { budgetCheck, verifyOwnerPin } from "@/lib/owner-guard";
import { rateLimit, requireStaff } from "@/lib/staff-auth";
import { syncBuyToShopify } from "@/lib/shopify-sync";
import { shopifyMode } from "@/lib/shopify";
import type { StockSourceType } from "@/lib/stock-intake";
import { getCopyCounts } from "@/lib/stock-store";
import { getSealedInventory, updateBuyShopify } from "@/lib/store";
import type { CustomerInfo, PayoutMode, QuoteLine } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asLines(value: unknown): QuoteLine[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 80) return null;
  return value as QuoteLine[];
}

async function runShopifySync(buyId: string, email: string, sourceType: StockSourceType) {
  try {
    const { getBuy } = await import("@/lib/store");
    const buy = await getBuy(buyId);
    if (!buy) return;
    await syncBuyToShopify(buy);
  } catch (error) {
    await updateBuyShopify(buyId, {
      status: "failed",
      error: error instanceof Error ? error.message : "Shopify sync failed",
    }).catch(() => undefined);
  }
  await writeAudit(email, sourceType === "quote" ? "quote_accepted" : "quick_buy", buyId).catch(() => undefined);
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot save buys." }, { status: 403 });
  }
  if (!rateLimit(`buys:${identity.sub}`, 20, 60_000)) {
    return Response.json({ error: "Too many buys. Wait a minute and try again." }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as {
    payoutMode?: PayoutMode;
    customer?: CustomerInfo;
    lines?: unknown;
    overridePin?: string;
    sourceType?: StockSourceType;
    sourceQuoteNumber?: string | null;
    skipShopify?: boolean;
    idempotencyKey?: string;
  } | null;

  const payoutMode = body?.payoutMode;
  const lines = asLines(body?.lines);
  const customer = body?.customer;
  if ((payoutMode !== "cash" && payoutMode !== "credit") || !lines || !customer) {
    return Response.json({ error: "Quote is incomplete." }, { status: 400 });
  }

  const inventory = await getCopyCounts();
  const sealedInventory = await getSealedInventory();
  const checked = await validateBuyLines(lines, inventory, sealedInventory);
  if (!checked.ok) return Response.json({ error: checked.error }, { status: checked.status });

  const totals = buyTotals(checked.lines, payoutMode);
  const guard = await budgetCheck(totals.payoutTotal, totals.ownerApproval);
  if (!guard.ok) {
    const pinOk = body?.overridePin ? await verifyOwnerPin(body.overridePin) : false;
    if (!pinOk) {
      return Response.json({ error: guard.reason, pinRequired: true, remaining: guard.remaining }, { status: 403 });
    }
    await writeAudit(identity.email, "pin_override", guard.reason ?? "Owner override");
  }
  const id = `CWBUY-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const quoteNumber = body?.sourceQuoteNumber && /^Q-\d{4}-\d{4}$/.test(body.sourceQuoteNumber) ? body.sourceQuoteNumber : null;
  const sourceType: StockSourceType = body?.sourceType === "quote" || quoteNumber ? "quote" : "quick_buy";
  const idempotencyKey = String(body?.idempotencyKey ?? "").trim().slice(0, 80) || null;

  const committed = await commitBuy({
    id,
    payoutMode,
    payoutTotal: totals.payoutTotal,
    cashTotal: totals.cashTotal,
    creditTotal: totals.creditTotal,
    customer: {
      name: String(customer.name ?? "").slice(0, 120),
      phone: String(customer.phone ?? "").slice(0, 40),
      email: String(customer.email ?? "").slice(0, 120),
      under18: Boolean(customer.under18),
    },
    ownerApproval: totals.ownerApproval,
    agreementRequired: totals.agreementRequired,
    lines: checked.lines,
    idempotencyKey,
    quoteNumber,
    loggedBy: identity.email,
    sourceType,
  });

  const dryRun = await getDryRun();
  const skipShopify = Boolean(body?.skipShopify || dryRun);
  if (committed.replay) {
    return Response.json(
      {
        buy: committed.buy,
        stock: committed.stock,
        dryRun,
        shopifyStatus: committed.buy.shopify?.status ?? "pending",
        replay: true,
      },
      { headers: { "cache-control": "private, no-store" } },
    );
  }

  if (skipShopify) {
    const skipped = await updateBuyShopify(committed.buy.id, {
      status: "skipped",
      error: dryRun ? "Dry Run Mode skipped the Shopify push." : "Shopify push skipped.",
    });
    await writeAudit(identity.email, sourceType === "quote" ? "quote_accepted" : "quick_buy", skipped.id);
    return Response.json(
      { buy: skipped, stock: committed.stock, dryRun, shopifyStatus: "dry_run" },
      { status: 201, headers: { "cache-control": "private, no-store" } },
    );
  }

  const queued = await updateBuyShopify(committed.buy.id, {
    status: "pending",
    error: shopifyMode() === "demo" ? "Shopify credentials are not configured on this server." : undefined,
  });
  after(() => {
    void runShopifySync(queued.id, identity.email, sourceType);
  });
  return Response.json(
    { buy: queued, stock: committed.stock, dryRun, shopifyStatus: "queued" },
    { status: 201, headers: { "cache-control": "private, no-store" } },
  );
}
