import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  try {
    const response = await fetch("https://www.tcgplayer.com/content/feed/", {
      headers: { accept: "application/rss+xml, application/xml, text/xml" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error("news unavailable");
    const xml = await response.text();
    const items = [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>/g)]
      .slice(0, 5)
      .map((match) => ({
        title: match[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
        url: match[2].replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
      }))
      .filter((item) => item.title && item.url.startsWith("http"));
    return Response.json({ items, note: items.length ? "" : "Market news is unavailable right now." });
  } catch {
    return Response.json({ items: [], note: "Market news is unavailable right now." });
  }
}
