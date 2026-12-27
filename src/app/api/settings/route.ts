import { requireStaff } from "@/lib/staff-auth";
import { getNewSetPause, setNewSetPause } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  return Response.json({ newSetPause: await getNewSetPause() });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") {
    return Response.json({ error: "Preview sessions cannot change settings." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { newSetPause?: unknown } | null;
  if (typeof body?.newSetPause !== "boolean") {
    return Response.json({ error: "newSetPause must be a boolean" }, { status: 400 });
  }
  await setNewSetPause(body.newSetPause);
  return Response.json({ newSetPause: body.newSetPause });
}
