import { cashAgreementRequired, copyCapForMarket, quoteNeedsOwnerApproval, SEALED_MAX_UNITS } from "@/lib/buy-scale";
import { resolveVariant } from "@/lib/justtcg";
import { syncBuyToShopify } from "@/lib/shopify-sync";
import { addInventory, addSealedInventory, getInventory, getSealedInventory, saveBuy } from "@/lib/store";
import type { CustomerInfo, PayoutMode, QuoteLine } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asLines(value: unknown): QuoteLine[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 80) return null;
  return value as QuoteLine[];
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    payoutMode?: PayoutMode;
    customer?: CustomerInfo;
    lines?: unknown;
  } | null;

  const payoutMode = body?.payoutMode;
  const lines = asLines(body?.lines);
  const customer = body?.customer;
  if ((payoutMode !== "cash" && payoutMode !== "credit") || !lines || !customer) {
    return Response.json({ error: "Quote is incomplete." }, { status: 400 });
  }

  const inventory = await getInventory();
  const sealedInventory = await getSealedInventory();
  const quoteCounts: Record<string, number> = {};

  for (const line of lines) {
    const qty = Math.floor(Number(line.qty));
    if (!Number.isFinite(qty) || qty < 1 || qty > 8) {
      return Response.json({ error: "Each line needs a valid quantity." }, { status: 400 });
    }
    if (line.kind === "single" && line.variantId) {
      const variant = await resolveVariant(line.variantId);
      if (!variant) return Response.json({ error: "Unknown card variant." }, { status: 400 });
      const cap = copyCapForMarket(variant.market);
      const used = (inventory[variant.id] ?? 0) + (quoteCounts[variant.id] ?? 0);
      if (used + qty > cap) {
        return Response.json(
          { error: `Copy cap reached for ${variant.name} (${variant.finish}). Max ${cap}x.` },
          { status: 409 },
        );
      }
      quoteCounts[variant.id] = (quoteCounts[variant.id] ?? 0) + qty;
    }
    if (line.kind === "sealed" && line.sku) {
      const used = (sealedInventory[line.sku] ?? 0) + (quoteCounts[line.sku] ?? 0);
      if (used + qty > SEALED_MAX_UNITS) {
        return Response.json({ error: `Sealed cap reached for ${line.sku}. Max ${SEALED_MAX_UNITS} units.` }, { status: 409 });
      }
      quoteCounts[line.sku] = (quoteCounts[line.sku] ?? 0) + qty;
    }
  }

  const cashTotal = lines.reduce((sum, line) => sum + Number(line.cashEach) * Number(line.qty), 0);
  const creditTotal = lines.reduce((sum, line) => sum + Number(line.creditEach) * Number(line.qty), 0);
  const payoutTotal = payoutMode === "cash" ? cashTotal : creditTotal;
  const ownerApproval = quoteNeedsOwnerApproval(
    lines.map((line) => Number(line.market)),
    payoutTotal,
  );
  const agreementRequired = cashAgreementRequired(payoutMode, cashTotal);
  const id = `CWBUY-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  const saved = await saveBuy({
    id,
    payoutMode,
    payoutTotal: Math.round(payoutTotal * 100) / 100,
    cashTotal: Math.round(cashTotal * 100) / 100,
    creditTotal: Math.round(creditTotal * 100) / 100,
    customer: {
      name: String(customer.name ?? "").slice(0, 120),
      phone: String(customer.phone ?? "").slice(0, 40),
      email: String(customer.email ?? "").slice(0, 120),
      under18: Boolean(customer.under18),
    },
    ownerApproval,
    agreementRequired,
    lines,
  });

  for (const line of lines) {
    if (line.kind === "single" && line.variantId) await addInventory(line.variantId, Number(line.qty));
    if (line.kind === "sealed" && line.sku) await addSealedInventory(line.sku, Number(line.qty));
  }

  const synced = await syncBuyToShopify(saved);
  return Response.json({ buy: synced }, { headers: { "cache-control": "private, no-store" } });
}
