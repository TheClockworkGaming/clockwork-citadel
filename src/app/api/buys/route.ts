import { getDryRun } from "@/lib/app-settings";
import { writeAudit } from "@/lib/audit";
import { buyTotals, validateBuyLines } from "@/lib/buy-validate";
import { budgetCheck, verifyOwnerPin } from "@/lib/owner-guard";
import { rateLimit, requireStaff } from "@/lib/staff-auth";
import { syncBuyToShopify } from "@/lib/shopify-sync";
import { recordBuyIntoStock } from "@/lib/stock-store";
import type { StockSourceType } from "@/lib/stock-intake";
import { addInventory, addSealedInventory, getInventory, getSealedInventory, saveBuy } from "@/lib/store";
import type { CustomerInfo, PayoutMode, QuoteLine } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asLines(value: unknown): QuoteLine[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 80) return null;
  return value as QuoteLine[];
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
  } | null;

  const payoutMode = body?.payoutMode;
  const lines = asLines(body?.lines);
  const customer = body?.customer;
  if ((payoutMode !== "cash" && payoutMode !== "credit") || !lines || !customer) {
    return Response.json({ error: "Quote is incomplete." }, { status: 400 });
  }

  const inventory = await getInventory();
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

  const saved = await saveBuy({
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
  });

  for (const line of checked.lines) {
    if (line.kind === "single" && line.variantId) await addInventory(line.variantId, line.qty);
    if (line.kind === "sealed" && line.sku) await addSealedInventory(line.sku, line.qty);
  }

  const stock = await recordBuyIntoStock(saved, {
    quoteNumber,
    loggedBy: identity.email,
    sourceType,
  });

  const dryRun = await getDryRun();
  if (body?.skipShopify || dryRun) {
    await writeAudit(identity.email, sourceType === "quote" ? "quote_accepted" : "quick_buy", saved.id);
    return Response.json(
      { buy: { ...saved, shopify: { status: "skipped", error: dryRun ? "Dry Run Mode skipped the Shopify push." : "Shopify push skipped." } }, stock, dryRun },
      { headers: { "cache-control": "private, no-store" } },
    );
  }

  if (!rateLimit(`shopify:${identity.sub}`, 8, 60_000)) {
    return Response.json(
      { buy: saved, stock, error: "Buy saved, but Shopify sync is rate limited. Use Retry Shopify Sync." },
      { status: 429, headers: { "cache-control": "private, no-store" } },
    );
  }

  const synced = await syncBuyToShopify(saved);
  await writeAudit(identity.email, sourceType === "quote" ? "quote_accepted" : "quick_buy", saved.id);
  return Response.json({ buy: synced, stock }, { headers: { "cache-control": "private, no-store" } });
}
