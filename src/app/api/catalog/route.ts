import { getCatalog } from "@/lib/justtcg";
import { getInventory, getNewSetPause, getSealedInventory } from "@/lib/store";
import { SAMPLE_SEALED, SAMPLE_SLABS } from "@/lib/sample-catalog";
import { shopifyMode } from "@/lib/shopify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const [catalog, inventory, sealedInventory, newSetPause] = await Promise.all([
    getCatalog(),
    getInventory(),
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
