import { customerQuoteView, deleteQuote, getQuote, saveQuote } from "@/lib/quotes-store";
import { QUOTE_STATUSES, type QuoteStatus } from "@/lib/quote-lifecycle";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const { id } = await context.params;
  if (!/^Q-\d{4}-\d{4}$/.test(id)) return Response.json({ error: "Unknown quote" }, { status: 400 });
  const quote = await getQuote(id);
  if (!quote) return Response.json({ error: "Quote not found" }, { status: 404 });
  const url = new URL(request.url);
  if (url.searchParams.get("view") === "customer") {
    return Response.json({ quote: customerQuoteView(quote) }, { headers: { "cache-control": "private, no-store" } });
  }
  return Response.json({ quote }, { headers: { "cache-control": "private, no-store" } });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot update quotes." }, { status: 403 });
  }
  const { id } = await context.params;
  const quote = await getQuote(id);
  if (!quote) return Response.json({ error: "Quote not found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { status?: QuoteStatus } | null;
  const status = body?.status;
  if (!status || !QUOTE_STATUSES.includes(status)) {
    return Response.json({ error: "Unknown quote status." }, { status: 400 });
  }
  const saved = await saveQuote({
    id: quote.id,
    status,
    customerName: quote.customerName,
    customerEmail: quote.customerEmail,
    customerPhone: quote.customerPhone,
    staffNotes: quote.staffNotes,
    payoutMode: quote.payoutMode,
    lines: quote.lines,
    rounding: quote.rounding ?? null,
  });
  return Response.json({ quote: saved }, { headers: { "cache-control": "private, no-store" } });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot delete quotes." }, { status: 403 });
  }
  const { id } = await context.params;
  try {
    const removed = await deleteQuote(id);
    if (!removed) return Response.json({ error: "Quote not found" }, { status: 404 });
    return Response.json({ ok: true }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not delete quote." }, { status: 400 });
  }
}
