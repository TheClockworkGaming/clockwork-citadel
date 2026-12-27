import { ageDays } from "./inventory-aging";
import { listQuotes } from "./quotes-store";
import { sourceBadge } from "./stock-intake";
import { listStock } from "./stock-store";
import { listAllBuys } from "./store";
import { sql } from "./db";

export type RangeKey = "today" | "7d" | "30d" | "month" | "last_month" | "year" | "all" | "custom";

function startOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

export function rangeBounds(range: RangeKey, customStart?: string, customEnd?: string, now = new Date()): { start: Date; end: Date; prevStart: Date; prevEnd: Date } {
  const end = customEnd ? new Date(customEnd) : now;
  let start = startOfDay(now);
  if (range === "7d") start = new Date(start.getTime() - 6 * 86400000);
  if (range === "30d") start = new Date(start.getTime() - 29 * 86400000);
  if (range === "month") start = new Date(now.getFullYear(), now.getMonth(), 1);
  if (range === "last_month") {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);
    const span = lastEnd.getTime() - start.getTime();
    return { start, end: lastEnd, prevStart: new Date(start.getTime() - span), prevEnd: start };
  }
  if (range === "year") start = new Date(now.getFullYear(), 0, 1);
  if (range === "all") start = new Date(0);
  if (range === "custom" && customStart) start = new Date(customStart);
  const span = Math.max(86400000, end.getTime() - start.getTime());
  return { start, end, prevStart: new Date(start.getTime() - span), prevEnd: start };
}

function inRange(iso: string, start: Date, end: Date): boolean {
  const time = new Date(iso).getTime();
  return time >= start.getTime() && time <= end.getTime();
}

function categoryOf(kind: string): "singles" | "sealed" | "accessories" {
  if (kind === "sealed") return "sealed";
  if (kind === "single" || kind === "slab") return "singles";
  return "accessories";
}

export function unrealizedPercent(unrealized: number, cost: number): number {
  if (!cost) return 0;
  return Math.round((unrealized / cost) * 1000) / 10;
}

export async function buildDashboard(range: RangeKey, customStart?: string, customEnd?: string) {
  const bounds = rangeBounds(range, customStart, customEnd);
  const [buys, stock, quotes, sales] = await Promise.all([
    listAllBuys(),
    listStock(),
    listQuotes(),
    sql<{ sale_price: string | number; profit: string | number; sold_at: string | Date; stock_id: string }>(
      "select sale_price, profit, sold_at, stock_id from tcg_sales",
    ),
  ]);

  function period(start: Date, end: Date) {
    const periodBuys = buys.filter((buy) => inRange(buy.createdAt, start, end));
    const periodSales = sales.filter((sale) => inRange(new Date(sale.sold_at).toISOString(), start, end));
    const groups = {
      singles: { bought: 0, spent: 0, revenue: 0, profit: 0 },
      sealed: { bought: 0, spent: 0, revenue: 0, profit: 0 },
      accessories: { bought: 0, spent: 0, revenue: 0, profit: 0 },
    };
    for (const buy of periodBuys) {
      for (const line of buy.lines) {
        const key = categoryOf(line.kind);
        groups[key].bought += line.qty;
        groups[key].spent += (buy.payoutMode === "cash" ? line.cashEach : line.creditEach) * line.qty;
      }
    }
    const revenue = periodSales.reduce((sum, sale) => sum + Number(sale.sale_price), 0);
    const profit = periodSales.reduce((sum, sale) => sum + Number(sale.profit), 0);
    groups.singles.revenue = revenue;
    groups.singles.profit = profit;
    const bought = groups.singles.bought + groups.sealed.bought + groups.accessories.bought;
    const sold = periodSales.length;
    return {
      groups,
      combined: {
        bought,
        spent: groups.singles.spent + groups.sealed.spent + groups.accessories.spent,
        revenue,
        profit,
        margin: revenue ? Math.round((profit / revenue) * 1000) / 10 : 0,
        sellThrough: bought ? Math.round((sold / bought) * 1000) / 10 : 0,
      },
    };
  }

  const current = period(bounds.start, bounds.end);
  const previous = period(bounds.prevStart, bounds.prevEnd);
  const openStock = stock.filter((item) => item.status !== "sold");
  const aging = { "0-7": 0, "8-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  for (const item of openStock) {
    const days = ageDays(item.intakeAt);
    if (days <= 7) aging["0-7"] += item.qty;
    else if (days <= 30) aging["8-30"] += item.qty;
    else if (days <= 60) aging["31-60"] += item.qty;
    else if (days <= 90) aging["61-90"] += item.qty;
    else aging["90+"] += item.qty;
  }
  const games: Record<string, number> = {};
  for (const item of openStock) games[item.prefix || "Other"] = (games[item.prefix || "Other"] ?? 0) + item.qty;
  const accepted = quotes.filter((quote) => quote.status === "Accepted").length;
  const goals = await sql<{ value: unknown }>("select value from settings where key = 'monthly_goals'");
  const inventoryCost = openStock.reduce((sum, item) => sum + item.costPaid * item.qty, 0);
  const unrealized = openStock.reduce((sum, item) => sum + (item.currentMarket - item.costPaid) * item.qty, 0);
  const stockById = new Map(stock.map((item) => [item.id, item]));
  const topMovers = [...openStock]
    .map((item) => {
      const delta = Math.round((item.currentMarket - item.buyMarket) * 100) / 100;
      const pct = item.buyMarket ? Math.round((delta / item.buyMarket) * 1000) / 10 : 0;
      return { id: item.id, name: item.name, delta, pct, currentMarket: item.currentMarket, buyMarket: item.buyMarket };
    })
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 6);

  return {
    range,
    current,
    previous,
    allTime: {
      revenue: sales.reduce((sum, sale) => sum + Number(sale.sale_price), 0),
      profit: sales.reduce((sum, sale) => sum + Number(sale.profit), 0),
      inventoryValue: openStock.reduce((sum, item) => sum + item.currentMarket * item.qty, 0),
      unrealized,
      unrealizedPct: unrealizedPercent(unrealized, inventoryCost),
    },
    aging,
    games,
    topSales: sales.slice(0, 5).map((sale) => ({
      stockId: sale.stock_id,
      name: stockById.get(sale.stock_id)?.name ?? sale.stock_id,
      salePrice: Number(sale.sale_price),
      profit: Number(sale.profit),
    })),
    topMovers,
    needsAttention: {
      aging: openStock.filter((item) => ageDays(item.intakeAt) >= 90).slice(0, 8).map((item) => item.name),
      quotes: quotes.filter((quote) => quote.status === "Draft" || quote.status === "Sent").slice(0, 8).map((quote) => quote.id),
    },
    quotes: {
      total: quotes.length,
      accepted,
      acceptanceRate: quotes.length ? Math.round((accepted / quotes.length) * 1000) / 10 : 0,
    },
    recent: buys.slice(0, 8).map((buy) => {
      const match = stock.find((item) => item.sourceBuyId === buy.id);
      return {
        id: buy.id,
        at: buy.createdAt,
        total: buy.payoutTotal,
        source: sourceBadge(match?.sourceType, match?.sourceQuoteNumber),
        customerName: buy.customer.name,
        itemCount: buy.lines.reduce((sum, line) => sum + line.qty, 0),
        payoutType: buy.payoutMode,
      };
    }),
    goals: goals[0]?.value ?? { buySpendCap: 0, revenueGoal: 0, profitGoal: 0, sellThroughTarget: 0 },
  };
}
