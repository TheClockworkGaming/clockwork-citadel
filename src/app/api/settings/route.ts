import { getDryRun, setDryRun } from "@/lib/app-settings";
import { requireStaff } from "@/lib/staff-auth";
import { getNewSetPause, setNewSetPause } from "@/lib/store";
import { shopifyMode } from "@/lib/shopify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  return Response.json({ newSetPause: await getNewSetPause(), dryRun: await getDryRun(), shopifyMode: shopifyMode() });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot change settings." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { newSetPause?: unknown; dryRun?: unknown } | null;
  if (typeof body?.dryRun === "boolean") {
    return Response.json({ dryRun: await setDryRun(body.dryRun), newSetPause: await getNewSetPause(), shopifyMode: shopifyMode() });
  }
  if (typeof body?.newSetPause !== "boolean") {
    return Response.json({ error: "newSetPause must be a boolean" }, { status: 400 });
  }
  await setNewSetPause(body.newSetPause);
  return Response.json({ newSetPause: body.newSetPause, dryRun: await getDryRun(), shopifyMode: shopifyMode() });
}
