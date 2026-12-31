import { batchCsv, createPullBatch, deletePullBatch, listPullBatches, listStaleSingles } from "@/lib/handoff-store";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const url = new URL(request.url);
  const days = Number(url.searchParams.get("days") ?? 21);
  const minPrice = Number(url.searchParams.get("minPrice") ?? 20);
  const batchId = url.searchParams.get("batch");
  const batches = await listPullBatches();
  if (batchId && url.searchParams.get("format") === "csv") {
    const batch = batches.find((item) => item.id === batchId);
    if (!batch) return Response.json({ error: "Pull batch not found." }, { status: 404 });
    return new Response(batchCsv(batch), { headers: { "content-type": "text/csv", "cache-control": "private, no-store" } });
  }
  return Response.json(
    { items: await listStaleSingles(Number.isFinite(days) ? days : 21, Number.isFinite(minPrice) ? minPrice : 20), batches },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot pull inventory." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { ids?: string[] } | null;
  try {
    const batch = await createPullBatch(body?.ids ?? []);
    return Response.json({ batch, batches: await listPullBatches() }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Pull failed." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot delete pull batches." }, { status: 403 });
  const id = new URL(request.url).searchParams.get("batch") ?? "";
  if (!/^PULL-[A-Z0-9]+$/.test(id)) return Response.json({ error: "Unknown pull batch." }, { status: 400 });
  const removed = await deletePullBatch(id);
  if (!removed) return Response.json({ error: "Pull batch not found." }, { status: 404 });
  return Response.json({ ok: true, batches: await listPullBatches() }, { headers: { "cache-control": "private, no-store" } });
}
