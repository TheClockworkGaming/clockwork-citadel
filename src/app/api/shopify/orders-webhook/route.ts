import { createHmac, timingSafeEqual } from "node:crypto";
import { syncShopifySales } from "@/lib/shopify-sales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function validHmac(raw: string, header: string | null): boolean {
  const secret = process.env.SHOPIFY_CLIENT_SECRET?.trim() ?? "";
  if (!secret || !header) return false;
  const digest = createHmac("sha256", secret).update(raw, "utf8").digest("base64");
  const left = Buffer.from(digest);
  const right = Buffer.from(header);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(request: Request) {
  const raw = await request.text();
  if (!validHmac(raw, request.headers.get("x-shopify-hmac-sha256"))) {
    return Response.json({ error: "Invalid Shopify webhook signature." }, { status: 401 });
  }
  const report = await syncShopifySales();
  return Response.json({ ok: true, lastOrderName: report.lastOrderName });
}
