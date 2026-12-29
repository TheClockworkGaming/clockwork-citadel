import { tcgplayerIdFromStock } from "@/lib/catalog-ids";
import { placeholderSvg, resolveCardImage } from "@/lib/card-image";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const url = new URL(request.url);
  const name = (url.searchParams.get("name") ?? "").slice(0, 120);
  const setName = (url.searchParams.get("setName") ?? "").slice(0, 120);
  const setCode = (url.searchParams.get("setCode") ?? "").slice(0, 24);
  const number = (url.searchParams.get("number") ?? "").slice(0, 24);
  const prefix = (url.searchParams.get("prefix") ?? "").slice(0, 8);
  const variantId = (url.searchParams.get("variantId") ?? "").slice(0, 80);
  const barcode = (url.searchParams.get("barcode") ?? "").slice(0, 80);
  const tcgplayerId = (url.searchParams.get("tcgplayerId") ?? "").slice(0, 12) || tcgplayerIdFromStock({ prefix, variantId, barcode });
  const scryfallId = (url.searchParams.get("scryfallId") ?? "").slice(0, 40);
  const imageUrl = (url.searchParams.get("imageUrl") ?? "").slice(0, 400);
  const large = url.searchParams.get("size") === "large";

  if (!name) {
    return new Response("Missing card name", { status: 400 });
  }

  const resolved = await resolveCardImage({
    prefix,
    name,
    setName,
    setCode,
    number,
    tcgplayerId,
    scryfallId,
    imageUrl,
    large,
  }).catch(() => ({ svg: "" }));
  if ("svg" in resolved && !resolved.svg) {
    return new Response(placeholderSvg(name || "Card", setName || "", prefix || "TCG"), {
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "private, max-age=60",
      },
    });
  }

  if ("svg" in resolved) {
    return new Response(resolved.svg, {
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "public, max-age=3600",
      },
    });
  }

  return new Response(new Uint8Array(resolved.bytes), {
    headers: {
      "content-type": resolved.type,
      "cache-control": "public, max-age=86400",
    },
  });
}
