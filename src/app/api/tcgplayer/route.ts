import { realizedProfit } from "@/lib/inventory-aging";
import { listStock, updateStockStatus } from "@/lib/stock-store";
import { sql } from "@/lib/db";
import { requireStaff } from "@/lib/staff-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function listSales() {
  return sql<{ id: string; stock_id: string; sold_at: string; sale_price: string | number; cost: string | number; profit: string | number }>(
    "select id, stock_id, sold_at, sale_price, cost, profit from tcg_sales order by sold_at desc",
  );
}

export async function GET(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  const [items, sales] = await Promise.all([listStock(), listSales()]);
  const listed = items.filter((item) => item.status === "tcgplayer");
  return Response.json({
    items,
    sales,
    kpis: {
      listedCount: listed.reduce((sum, item) => sum + item.qty, 0),
      listedValue: listed.reduce((sum, item) => sum + item.currentMarket * item.qty, 0),
      soldTotal: sales.reduce((sum, sale) => sum + Number(sale.sale_price), 0),
      realizedProfit: sales.reduce((sum, sale) => sum + Number(sale.profit), 0),
    },
  });
}

export async function POST(request: Request) {
  const identity = await requireStaff(request);
  if (identity instanceof Response) return identity;
  if (identity.stage === "preview") return Response.json({ error: "Preview sessions cannot update TCGplayer stock." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as {
    action?: string;
    id?: string;
    salePrice?: number;
    csv?: string;
  } | null;
  const items = await listStock();
  if (body?.action === "sold" && body.id) {
    const item = items.find((entry) => entry.id === body.id);
    if (!item) return Response.json({ error: "Item not found" }, { status: 404 });
    const salePrice = Number(body.salePrice ?? item.currentMarket);
    await updateStockStatus(item.id, "sold", salePrice);
    await sql(
      "insert into tcg_sales (id, stock_id, sale_price, cost, profit, payload) values ($1,$2,$3,$4,$5,$6::jsonb)",
      [`SALE-${Date.now().toString(36)}`, item.id, salePrice, item.costPaid, realizedProfit(salePrice, item.costPaid), JSON.stringify({ name: item.name })],
    );
  } else if (body?.action === "return" && body.id) {
    await updateStockStatus(body.id, "in_stock");
  } else if (body?.action === "import" && body.csv) {
    const lines = body.csv.split(/\r?\n/).slice(1).filter(Boolean);
    for (const line of lines) {
      const [name, price] = line.split(",").map((cell) => cell.replace(/"/g, "").trim());
      const item = items.find((entry) => entry.name.toLowerCase() === name?.toLowerCase() && entry.status !== "sold");
      if (!item) continue;
      const salePrice = Number(price) || item.currentMarket;
      await updateStockStatus(item.id, "sold", salePrice);
      await sql(
        "insert into tcg_sales (id, stock_id, sale_price, cost, profit, payload) values ($1,$2,$3,$4,$5,$6::jsonb)",
        [`SALE-${Date.now().toString(36)}-${item.id}`, item.id, salePrice, item.costPaid, realizedProfit(salePrice, item.costPaid), JSON.stringify({ name: item.name })],
      );
    }
  } else {
    return Response.json({ error: "Unknown TCGplayer action." }, { status: 400 });
  }
  return GET(request);
}
