import { after } from "next/server";
import { requireStaff } from "@/lib/staff-auth";
import { publishProgressForBuy } from "@/lib/shopify-publish-queue";
import { sweepPublishJobs } from "@/lib/shopify-publish-worker";
import { listBuys } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  after(() => sweepPublishJobs().catch(() => undefined));
  const buys = await listBuys();
  const withProgress = await Promise.all(
    buys.map(async (buy) => {
      const progress = await publishProgressForBuy(buy.id);
      if (!progress.total) return buy;
      return {
        ...buy,
        shopify: {
          ...(buy.shopify ?? { status: progress.pending ? "pending" : progress.failed ? "failed" : "synced" }),
          progress,
        },
      };
    }),
  );
  return Response.json({ buys: withProgress }, { headers: { "cache-control": "private, no-store" } });
}
