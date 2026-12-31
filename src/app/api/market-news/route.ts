import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEEDS = [
  "https://www.tcgplayer.com/content/feed/",
  "https://www.tcgplayer.com/content/magic-the-gathering/articles/rss",
];

function parseFeed(xml: string): Array<{ title: string; url: string }> {
  if (!/<item[\s>]/i.test(xml) && !/<entry[\s>]/i.test(xml)) return [];
  return [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>/g)]
    .slice(0, 5)
    .map((match) => ({
      title: match[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
      url: match[2].replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
    }))
    .filter((item) => item.title && item.url.startsWith("http"));
}

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  for (const feed of FEEDS) {
    try {
      const response = await fetch(feed, {
        headers: { accept: "application/rss+xml, application/xml, text/xml" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) continue;
      const items = parseFeed(await response.text());
      if (items.length) return Response.json({ items, note: "", available: true });
    } catch {
      // Try the next feed, then hide the section.
    }
  }
  return Response.json({ items: [], note: "", available: false });
}
