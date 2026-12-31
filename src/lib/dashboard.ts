import { ageDays } from "./inventory-aging";
import { etDayEnd, etDayStart, isDateOnly } from "./et-range";
import { sumMoneyCents } from "./money-cents";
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
  const end = range === "custom" && isDateOnly(customEnd) ? etDayEnd(customEnd) : customEnd ? new Date(customEnd) : now;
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
  if (range === "custom" && isDateOnly(customStart)) start = etDayStart(customStart);
  else if (range === "custom" && customStart) start = new Date(customStart);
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

export function sellThroughPercent(sold: number, bought: number): number {
  if (!bought || bought < 0) return 0;
  return Math.min(100, Math.round((Math.max(0, sold) / bought) * 1000) / 10);
}

export function unrealizedPercent(unrealized: number, cost: number): number {
  if (!cost) return 0;
  return Math.round((unrealized / cost) * 1000) / 10;
}

export async function buildDashboard(
  range: RangeKey,
  customStart?: string,
  customEnd?: string,
  filters: { game?: string; source?: string } = {},
) {
  const bounds = rangeBounds(range, customStart, customEnd);
  const [allBuys, allStock, quotes, sales] = await Promise.all([
    listAllBuys(),
    listStock(),
    listQuotes(),
    sql<{ sale_price: string | number; profit: string | number; sold_at: string | Date; stock_id: string }>(
      "select sale_price, profit, sold_at, stock_id from tcg_sales",
    ),
  ]);

  const game = filters.game && filters.game !== "ALL" ? filters.game : "";
  const source = filters.source === "quick_buy" || filters.source === "quote" ? filters.source : "";
  const buys = allBuys.filter((buy) => {
    if (game && !buy.lines.some((line) => line.prefix === game)) return false;
    if (!source) return true;
    const match = allStock.find((item) => item.sourceBuyId === buy.id);
    if (source === "quick_buy") return !match || match.sourceType === "quick_buy";
    return match?.sourceType === "quote" || Boolean(match?.sourceQuoteNumber);
  });
  const stock = allStock.filter((item) => {
    if (game && item.prefix !== game) return false;
    if (source && item.sourceType !== source) return false;
    return true;
  });
  const stockByIdAll = new Map(allStock.map((item) => [item.id, item]));
  const filteredSales = sales.filter((sale) => {
    const item = stockByIdAll.get(sale.stock_id);
    if (game && item?.prefix !== game) return false;
    if (source && item?.sourceType !== source) return false;
    return true;
  });

  function period(start: Date, end: Date) {
    const periodBuys = buys.filter((buy) => inRange(buy.createdAt, start, end));
    const periodSales = filteredSales.filter((sale) => inRange(new Date(sale.sold_at).toISOString(), start, end));
    const groups = {
      singles: { bought: 0, spent: 0, revenue: 0, profit: 0 },
      sealed: { bought: 0, spent: 0, revenue: 0, profit: 0 },
      accessories: { bought: 0, spent: 0, revenue: 0, profit: 0 },
    };
    const spentCents = { singles: 0, sealed: 0, accessories: 0 };
    for (const buy of periodBuys) {
      for (const line of buy.lines) {
        if (game && line.prefix !== game) continue;
        const key = categoryOf(line.kind);
        groups[key].bought += line.qty;
        spentCents[key] += Math.round((buy.payoutMode === "cash" ? line.cashEach : line.creditEach) * line.qty * 100);
      }
    }
    groups.singles.spent = spentCents.singles / 100;
    groups.sealed.spent = spentCents.sealed / 100;
    groups.accessories.spent = spentCents.accessories / 100;
    const revenue = sumMoneyCents(periodSales.map((sale) => Number(sale.sale_price)));
    const profit = sumMoneyCents(periodSales.map((sale) => Number(sale.profit)));
    groups.singles.revenue = revenue;
    groups.singles.profit = profit;
    const bought = groups.singles.bought + groups.sealed.bought + groups.accessories.bought;
    const sold = periodSales.length;
    return {
      groups,
      combined: {
        bought,
        spent: (spentCents.singles + spentCents.sealed + spentCents.accessories) / 100,
        revenue,
        profit,
        margin: revenue ? Math.round((profit / revenue) * 1000) / 10 : 0,
        sellThrough: sellThroughPercent(sold, bought),
      },
    };
  }

  const current = period(bounds.start, bounds.end);
  const previous = period(bounds.prevStart, bounds.prevEnd);
  const openStock = stock.filter((item) => item.status === "in_stock" || item.status === "tcgplayer");
  const aging = { "0-7": 0, "7-30": 0, "30-60": 0, "60-90": 0, "90+": 0 };
  for (const item of openStock) {
    const days = ageDays(item.intakeAt);
    if (days < 7) aging["0-7"] += item.qty;
    else if (days < 30) aging["7-30"] += item.qty;
    else if (days < 60) aging["30-60"] += item.qty;
    else if (days < 90) aging["60-90"] += item.qty;
    else aging["90+"] += item.qty;
  }
  const tcgRows = ["MTG", "PKMN", "RB", "LOR", "OP"].map((prefix) => {
    const rows = openStock.filter((item) => item.prefix === prefix);
    const invValue = sumMoneyCents(rows.map((item) => item.currentMarket * item.qty));
    const costBasis = sumMoneyCents(rows.map((item) => item.costPaid * item.qty));
    const inStock = rows.reduce((sum, item) => sum + item.qty, 0);
    const avgDays = inStock ? Math.round(rows.reduce((sum, item) => sum + ageDays(item.intakeAt) * item.qty, 0) / inStock) : 0;
    const gameSales = filteredSales.filter((sale) => stockByIdAll.get(sale.stock_id)?.prefix === prefix && inRange(new Date(sale.sold_at).toISOString(), bounds.start, bounds.end));
    const gameBought = buys
      .filter((buy) => inRange(buy.createdAt, bounds.start, bounds.end))
      .reduce((sum, buy) => sum + buy.lines.filter((line) => line.prefix === prefix).reduce((qty, line) => qty + line.qty, 0), 0);
    const gameRevenue = sumMoneyCents(gameSales.map((sale) => Number(sale.sale_price)));
    const gameProfit = sumMoneyCents(gameSales.map((sale) => Number(sale.profit)));
    return {
      prefix,
      inStock,
      invValue,
      costBasis,
      revenue: gameRevenue,
      profit: gameProfit,
      margin: gameRevenue ? Math.round((gameProfit / gameRevenue) * 1000) / 10 : 0,
      roi: costBasis ? Math.round(((invValue - costBasis) / costBasis) * 1000) / 10 : 0,
      turn: 0,
      sellThrough: sellThroughPercent(gameSales.length, gameBought),
      avgDays,
    };
  });
  const games: Record<string, number> = {};
  for (const item of openStock) games[item.prefix || "Other"] = (games[item.prefix || "Other"] ?? 0) + item.qty;
  const accepted = quotes.filter((quote) => quote.status === "Accepted").length;
  const goals = await sql<{ value: unknown }>("select value from settings where key = 'monthly_goals'");
  const inventoryCost = sumMoneyCents(openStock.map((item) => item.costPaid * item.qty));
  const unrealized = sumMoneyCents(openStock.map((item) => (item.currentMarket - item.costPaid) * item.qty));
  const stockById = stockByIdAll;
  const periodSales = filteredSales.filter((sale) => inRange(new Date(sale.sold_at).toISOString(), bounds.start, bounds.end));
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
      revenue: filteredSales.reduce((sum, sale) => sum + Number(sale.sale_price), 0),
      profit: filteredSales.reduce((sum, sale) => sum + Number(sale.profit), 0),
      inventoryValue: sumMoneyCents(openStock.map((item) => item.currentMarket * item.qty)),
      unrealized,
      unrealizedPct: unrealizedPercent(unrealized, inventoryCost),
    },
    aging,
    games,
    tcgRows,
    snapshotNote: "Current Stock Snapshot",
    topSales: [...periodSales].sort((a, b) => Number(b.sale_price) - Number(a.sale_price)).slice(0, 5).map((sale) => ({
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
        customerName: buy.customer.name.trim().toLowerCase() === "quick buy" ? "" : buy.customer.name,
        itemCount: buy.lines.reduce((sum, line) => sum + line.qty, 0),
        payoutType: buy.payoutMode,
      };
    }),
    goals: goals[0]?.value ?? { buySpendCap: 0, revenueGoal: 0, profitGoal: 0, sellThroughTarget: 0 },
  };
}
