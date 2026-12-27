import { getNewSetPause, setNewSetPause } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ newSetPause: await getNewSetPause() });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { newSetPause?: unknown } | null;
  if (typeof body?.newSetPause !== "boolean") {
    return Response.json({ error: "newSetPause must be a boolean" }, { status: 400 });
  }
  await setNewSetPause(body.newSetPause);
  return Response.json({ newSetPause: body.newSetPause });
}
