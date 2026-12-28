import { getCatalog } from "@/lib/justtcg";
import { getCopyCounts } from "@/lib/stock-store";
import { getNewSetPause, getSealedInventory } from "@/lib/store";
import { SAMPLE_SEALED, SAMPLE_SLABS } from "@/lib/sample-catalog";
import { shopifyMode } from "@/lib/shopify";
import { catchUpDailyPriceSync } from "@/lib/price-sync-scheduler";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  catchUpDailyPriceSync();
  const [catalog, inventory, sealedInventory, newSetPause] = await Promise.all([
    getCatalog(),
    getCopyCounts(),
    getSealedInventory(),
    getNewSetPause(),
  ]);
  return Response.json(
    {
      catalog,
      inventory,
      sealedInventory,
      sealed: SAMPLE_SEALED,
      slabs: SAMPLE_SLABS,
      newSetPause,
      shopifyMode: shopifyMode(),
      justtcgConfigured: Boolean(process.env.JUSTTCG_API_KEY?.trim()),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
