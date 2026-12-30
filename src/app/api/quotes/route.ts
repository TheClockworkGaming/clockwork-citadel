import { listQuotes, saveQuote } from "@/lib/quotes-store";
import { QUOTE_STATUSES, type QuoteStatus } from "@/lib/quote-lifecycle";
import { requireStaff } from "@/lib/staff-auth";
import type { PayoutMode, QuoteLine } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const quotes = await listQuotes();
  return Response.json({ quotes }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot save quotes." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as {
    id?: string;
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    staffNotes?: string;
    payoutMode?: PayoutMode;
    status?: QuoteStatus;
    lines?: QuoteLine[];
    rounding?: { snapshot: Record<string, { cashEach: number; creditEach: number; priceEdited: boolean }>; lines: QuoteLine[] } | null;
  } | null;
  if (!body || !Array.isArray(body.lines)) {
    return Response.json({ error: "Quote is incomplete." }, { status: 400 });
  }
  const quote = await saveQuote({
    id: body.id,
    status: body.status && QUOTE_STATUSES.includes(body.status) ? body.status : undefined,
    customerName: String(body.customerName ?? ""),
    customerEmail: String(body.customerEmail ?? ""),
    customerPhone: String(body.customerPhone ?? ""),
    staffNotes: String(body.staffNotes ?? ""),
    payoutMode: body.payoutMode === "credit" ? "credit" : "cash",
    lines: body.lines.slice(0, 80),
    rounding: body.rounding ?? null,
  });
  return Response.json({ quote }, { headers: { "cache-control": "private, no-store" } });
}
