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
  if (range === "today") {
    const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    start = etDayStart(ymd);
  }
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

function etParts(date: Date): { ymd: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return { ymd: `${read("year")}-${read("month")}-${read("day")}`, hour: Number(read("hour")) };
}

export function buildSalesChart(
  sales: Array<{ sale_price: string | number; profit: string | number; sold_at: string | Date }>,
  range: RangeKey,
  start: Date,
  end: Date,
): Array<{ key: string; label: string; sales: number; profit: number; cards: number }> {
  const buckets = new Map<string, { key: string; label: string; sales: number; profit: number; cards: number }>();
  const spanDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000));
  for (const sale of sales) {
    const when = new Date(sale.sold_at);
    const parts = etParts(when);
    let key = parts.ymd;
    let label = parts.ymd.slice(5);
    if (range === "today") {
      key = `${parts.ymd}T${String(parts.hour).padStart(2, "0")}`;
      label = `${parts.hour}:00`;
    } else if (range === "all" && spanDays > 45) {
      const day = new Date(`${parts.ymd}T12:00:00Z`);
      const weekStart = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86_400_000);
      key = weekStart.toISOString().slice(0, 10);
      label = key.slice(5);
    }
    const bucket = buckets.get(key) ?? { key, label, sales: 0, profit: 0, cards: 0 };
    bucket.sales = Math.round((bucket.sales + Number(sale.sale_price)) * 100) / 100;
    bucket.profit = Math.round((bucket.profit + Number(sale.profit)) * 100) / 100;
    bucket.cards += 1;
    buckets.set(key, bucket);
  }
  if (range === "today" && buckets.size > 0) {
    const nowParts = etParts(end);
    const hours = [...buckets.keys()].map((key) => Number(key.slice(-2)));
    const firstSale = hours.length ? Math.min(...hours) : nowParts.hour;
    const startHour = Math.min(10, firstSale);
    for (let hour = startHour; hour <= nowParts.hour; hour += 1) {
      const key = `${nowParts.ymd}T${String(hour).padStart(2, "0")}`;
      if (!buckets.has(key)) buckets.set(key, { key, label: `${hour}:00`, sales: 0, profit: 0, cards: 0 });
    }
  }
  return [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key));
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
        sold,
        cashSpent: sumMoneyCents(periodBuys.flatMap((buy) => buy.payoutMode === "cash" ? buy.lines.filter((line) => !game || line.prefix === game).map((line) => line.cashEach * line.qty) : [])),
        creditSpent: sumMoneyCents(periodBuys.flatMap((buy) => buy.payoutMode === "credit" ? buy.lines.filter((line) => !game || line.prefix === game).map((line) => line.creditEach * line.qty) : [])),
      },
    };
  }

  const current = period(bounds.start, bounds.end);
  const previous = period(bounds.prevStart, bounds.prevEnd);
  const openStock = stock.filter((item) => item.status === "in_stock" || item.status === "tcgplayer");
  const aging = { "0-7": 0, "8-21": 0, "22-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  const agingValue = { "0-7": 0, "8-21": 0, "22-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  for (const item of openStock) {
    const days = ageDays(item.intakeAt);
    const key = days <= 7 ? "0-7" : days <= 21 ? "8-21" : days <= 30 ? "22-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";
    aging[key] += item.qty;
    agingValue[key] += item.costPaid * item.qty;
  }
  for (const key of Object.keys(agingValue) as Array<keyof typeof agingValue>) {
    agingValue[key] = Math.round(agingValue[key] * 100) / 100;
  }
  const nowMs = Date.now();
  const ready = openStock.filter((item) => item.category === "single" && item.status === "in_stock" && (item.currentMarket || item.buyMarket) > 20 && nowMs - new Date(item.intakeAt).getTime() > 21 * 86_400_000);
  const dueSoon = openStock.filter((item) => {
    if (item.category !== "single" || item.status !== "in_stock" || (item.currentMarket || item.buyMarket) <= 20) return false;
    const age = nowMs - new Date(item.intakeAt).getTime();
    return age <= 21 * 86_400_000 && age + 3 * 86_400_000 > 21 * 86_400_000;
  });
  const upcomingItems = openStock
    .filter((item) => item.category === "single" && item.status === "in_stock" && (item.currentMarket || item.buyMarket) > 20 && nowMs - new Date(item.intakeAt).getTime() <= 21 * 86_400_000)
    .map((item) => ({ name: item.name, due: new Date(item.intakeAt).getTime() + 21 * 86_400_000 + 1 }))
    .sort((a, b) => a.due - b.due);
  const upcoming = upcomingItems[0]?.due;
  const salesState = await sql<{ last_synced_at: string | Date | null; last_error: string | null }>(
    "select last_synced_at, last_error from shopify_sales_sync where id = 'latest'",
  ).catch(() => []);
  const priceState = await sql<{ status: string; finished_at: string | Date | null; errors: Array<{ message?: string }> | string }>(
    "select status, finished_at, errors from price_sync_runs order by started_at desc limit 1",
  ).catch(() => []);
  const chartSales = filteredSales.filter((sale) => inRange(new Date(sale.sold_at).toISOString(), bounds.start, bounds.end));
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
    agingValue,
    chart: buildSalesChart(chartSales, range, bounds.start, bounds.end),
    attention: {
      readyCount: ready.reduce((sum, item) => sum + item.qty, 0),
      readyValue: sumMoneyCents(ready.map((item) => (item.currentMarket || item.buyMarket) * item.qty)),
      dueCount: dueSoon.reduce((sum, item) => sum + item.qty, 0),
      dueValue: sumMoneyCents(dueSoon.map((item) => (item.currentMarket || item.buyMarket) * item.qty)),
      nextDueAt: upcoming ? new Date(upcoming).toISOString() : null,
      nextDueName: upcomingItems[0]?.name ?? null,
      overTwentyCount: openStock.filter((item) => item.category === "single" && item.status === "in_stock" && (item.currentMarket || item.buyMarket) > 20).reduce((sum, item) => sum + item.qty, 0),
      salesSyncedAt: salesState[0]?.last_synced_at ? new Date(salesState[0].last_synced_at).toISOString() : null,
      salesError: salesState[0]?.last_error ?? null,
      priceError: priceState[0]?.status === "failed" ? "Price sync failed" : null,
    },
    inStockCount: openStock.reduce((sum, item) => sum + item.qty, 0),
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
