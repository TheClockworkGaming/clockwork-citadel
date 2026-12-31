"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { PrintPortal } from "@/components/PrintPortal";
import { formatMoney } from "@/lib/money";
import { printIsolated } from "@/lib/print";

type Period = {
  combined: { bought: number; spent: number; revenue: number; profit: number; margin: number; sellThrough: number; sold: number; cashSpent: number; creditSpent: number };
  groups: Record<string, { bought: number; spent: number; revenue: number; profit: number }>;
};

type ChartPoint = { key: string; label: string; sales: number; profit: number; cards: number };

type Dashboard = {
  current: Period;
  previous: Period;
  allTime: { revenue: number; profit: number; inventoryValue: number; unrealized: number; unrealizedPct: number };
  aging: Record<string, number>;
  agingValue?: Record<string, number>;
  chart?: ChartPoint[];
  inStockCount?: number;
  attention?: {
    readyCount: number;
    readyValue: number;
    dueCount: number;
    dueValue: number;
    nextDueAt: string | null;
    nextDueName: string | null;
    overTwentyCount: number;
    salesSyncedAt: string | null;
    salesError: string | null;
    priceError: string | null;
  };
  games: Record<string, number>;
  tcgRows: Array<{ prefix: string; inStock: number; invValue: number; costBasis: number; revenue: number; profit: number; margin: number; roi: number; turn: number; sellThrough: number; avgDays: number }>;
  snapshotNote: string;
  needsAttention: { aging: string[]; quotes: string[] };
  quotes: { total: number; accepted: number; acceptanceRate: number };
  recent: Array<{ id: string; at: string; total: number; source: string; customerName: string; itemCount: number; payoutType: string }>;
  topSales: Array<{ stockId: string; name: string; salePrice: number; profit: number }>;
  topMovers: Array<{ id: string; name: string; delta: number; pct: number }>;
  goals: { buySpendCap: number; revenueGoal: number; profitGoal: number; sellThroughTarget: number };
};

type StaleItem = {
  id: string;
  name: string;
  setName: string;
  number: string;
  finish: string;
  condition: string;
  qty: number;
  barcode: string;
  daysListed: number;
  listPrice: number;
  costPaid: number;
};

type PullBatch = { id: string; createdAt: string; itemCount: number; totalValue: number; dryRun: boolean; items: StaleItem[] };

const RANGES = [
  ["today", "Today"],
  ["7d", "7D"],
  ["30d", "30D"],
  ["month", "Month"],
  ["last_month", "Last Mo"],
  ["year", "Year"],
  ["all", "All"],
  ["custom", "Custom"],
] as const;

function SalesChart({
  points,
  mode,
  tip,
  onTip,
}: {
  points: ChartPoint[];
  mode: "sales" | "profit";
  tip: ChartPoint | null;
  onTip: (point: ChartPoint | null) => void;
}) {
  const rawMax = Math.max(1, ...points.flatMap((point) => [Math.abs(point.sales), Math.abs(point.profit)]));
  const step = rawMax <= 100 ? 25 : rawMax <= 300 ? 50 : rawMax <= 1000 ? 250 : 500;
  const max = Math.ceil(rawMax / step) * step;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 720, phone: false });
  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const update = () => {
      setSize({
        width: Math.max(280, Math.round(node.clientWidth)),
        phone: window.innerWidth < 600,
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  const phone = size.phone;
  const width = size.width;
  const height = phone ? 260 : 280;
  const left = phone ? 48 : 58;
  const rightPad = 12;
  const top = 16;
  const plot = height - top - 36;
  const gap = 10;
  const slot = Math.max(18, (width - left - rightPad) / Math.max(1, points.length));
  const bar = Math.max(6, (slot - gap) / 2);
  const ticks = [0, step, step * 2, max].filter((value, index, all) => all.indexOf(value) === index && value <= max);
  const font = phone ? 11 : 12;
  return (
    <div className="sales-chart" ref={wrapRef}>
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="Sales and profit chart">
        {ticks.map((tick) => {
          const y = height - 36 - (tick / max) * plot;
          return (
            <g key={tick}>
              <line x1={left} x2={width - 4} y1={y} y2={y} stroke="rgba(195,154,80,0.28)" />
              <text x={2} y={y + 4} fill="#e4ddd0" fontSize={font}>${tick}</text>
            </g>
          );
        })}
        {points.map((point, index) => {
          const salesHeight = Math.max(point.sales ? 2 : 0, (Math.abs(point.sales) / max) * plot);
          const profitHeight = Math.max(point.profit ? 2 : 0, (Math.abs(point.profit) / max) * plot);
          const x = left + index * slot;
          const marked = /01-04|01-08|01-09|01-10/.test(point.key);
          return (
            <g key={point.key} onMouseEnter={() => onTip(point)} onClick={() => onTip(point)}>
              <rect x={x} y={height - 36 - salesHeight} width={bar} height={salesHeight} fill={marked ? "#e0c27a" : "#c39a50"} />
              <rect x={x + bar + 2} y={height - 36 - profitHeight} width={bar} height={profitHeight} fill="#78e4b0" />
              {point.sales ? <text x={x} y={Math.max(font + 2, height - 40 - salesHeight)} fill="#f2efe9" fontSize={font}>${point.sales.toFixed(point.sales % 1 ? 2 : 0)}</text> : null}
              <text className={point.label.endsWith(":00") && Number(point.label.split(":")[0]) % 2 === 1 ? "hour-skip" : undefined} x={x} y={height - 8} fill="#e4ddd0" fontSize={font}>{point.label}</text>
            </g>
          );
        })}
      </svg>
      <p className="chart-legend"><span><i style={{ background: "#c39a50" }} />Sales</span><span><i style={{ background: "#78e4b0" }} />Profit</span></p>
      {tip ? <p className="muted">{tip.label} · {formatMoney(mode === "sales" ? tip.sales : tip.profit)} · {tip.cards} cards</p> : <p className="muted">Tap or hover a bar for exact dollars and cards.</p>}
    </div>
  );
}

export function DashboardPanel({ onOpenSold, onOpenStock }: { onOpenSold?: () => void; onOpenStock?: () => void }) {
  const [range, setRange] = useState("today");
  const [game, setGame] = useState("ALL");
  const [source, setSource] = useState("all");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [data, setData] = useState<Dashboard | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [goals, setGoals] = useState({ buySpendCap: 0, revenueGoal: 0, profitGoal: 0, sellThroughTarget: 0 });
  const [days, setDays] = useState(21);
  const [minPrice, setMinPrice] = useState(20);
  const [stale, setStale] = useState<StaleItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [batches, setBatches] = useState<PullBatch[]>([]);
  const [pullNote, setPullNote] = useState("");
  const [printBatch, setPrintBatch] = useState<PullBatch | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [chartMode, setChartMode] = useState<"sales" | "profit">("sales");
  const [chartTip, setChartTip] = useState<ChartPoint | null>(null);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");

  async function load(next = range) {
    const params = new URLSearchParams({ range: next, game, source });
    if (next === "custom") {
      params.set("start", start);
      params.set("end", end);
    }
    const response = await fetch(`/api/dashboard?${params}`);
    const json = (await response.json()) as Dashboard & { error?: string };
    if (!response.ok) throw new Error(json.error ?? "Could not load the dashboard.");
    setData(json);
    setGoals(json.goals);
    setLoadedAt(new Date().toISOString());
    setLoadError("");
  }

  async function loadHandoff() {
    const response = await fetch(`/api/handoff?days=${days}&minPrice=${minPrice}`);
    const json = (await response.json()) as { items?: StaleItem[]; batches?: PullBatch[] };
    setStale(json.items ?? []);
    setBatches(json.batches ?? []);
  }

  useEffect(() => {
    load().catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Could not load the dashboard."));
    const timer = window.setInterval(() => {
      load().catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Could not load the dashboard."));
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, game, source]);

  useEffect(() => {
    loadHandoff().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, minPrice]);

  useEffect(() => {
    if (!goalsOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setGoalsOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goalsOpen]);

  const selectedItems = useMemo(() => stale.filter((item) => selected.includes(item.id)), [stale, selected]);
  const selectedValue = selectedItems.reduce((sum, item) => sum + item.listPrice * item.qty, 0);

  if (!data) {
    return (
      <section className="panel">
        <p className="muted">{loadError || "Loading dashboard…"}</p>
        {loadError ? <button className="btn" onClick={() => load().catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Could not load the dashboard."))}>Retry</button> : null}
      </section>
    );
  }

  const delta = data.current.combined.profit - data.previous.combined.profit;
  const unrealizedLabel = `${data.allTime.unrealized >= 0 ? "+" : ""}${formatMoney(data.allTime.unrealized)} (${data.allTime.unrealizedPct}%)`;

  async function pullSelected() {
    const response = await fetch("/api/handoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: selected }),
    });
    const json = (await response.json()) as { batch?: PullBatch; error?: string };
    if (!response.ok || !json.batch) {
      setPullNote(json.error ?? "Pull failed.");
      return;
    }
    setPrintBatch(json.batch);
    setPullNote(json.batch.dryRun ? `Dry run saved ${json.batch.id}. Shopify was not changed.` : `Pulled ${json.batch.itemCount} cards in ${json.batch.id}.`);
    setSelected([]);
    await loadHandoff();
    window.location.href = `/api/handoff?batch=${json.batch.id}&format=csv`;
  }

  return (
    <section className="panel dashboard-panel">
      <h2 style={{ marginTop: 0 }}>{range === "7d" ? "Last 7 days" : range === "30d" ? "Last 30 days" : range === "all" ? "All time" : "Today at a glance"}</h2>
      {Date.now() < Date.parse("2027-01-04T05:00:00.000Z") ? (
        <p className="muted">Soft open Jan 4 · Grand opening <span className="nowrap">Jan 8–10</span> · {Math.max(0, Math.ceil((Date.parse("2027-01-04T05:00:00.000Z") - Date.now()) / 86_400_000))} days to soft open</p>
      ) : null}
      <div className="dashboard-columns">
      <div className="dashboard-main">
      <div className="glance-tiles">
        <button type="button" className="glance-tile" onClick={() => onOpenSold?.()}>
          <span className="muted">Sales</span>
          <strong className="money">{formatMoney(data.current.combined.revenue)}</strong>
          <span className="tile-sub muted"> </span>
        </button>
        <button type="button" className="glance-tile" onClick={() => onOpenSold?.()}>
          <span className="muted">Profit</span>
          <strong className="money">{formatMoney(data.current.combined.profit)}</strong>
          <span className="tile-sub muted">{data.current.combined.margin}% margin</span>
        </button>
        <button type="button" className="glance-tile" onClick={() => onOpenSold?.()}>
          <span className="muted">Cards sold</span>
          <strong>{data.current.combined.sold}</strong>
          <span className="tile-sub muted"> </span>
        </button>
        <button type="button" className="glance-tile" onClick={() => onOpenStock?.()}>
          <span className="muted">Cards bought</span>
          <strong>{data.current.combined.bought}</strong>
          <span className="tile-sub" style={{ color: "var(--cash)" }}>Cash {formatMoney(data.current.combined.cashSpent)}</span>
          <span className="tile-sub nowrap" style={{ color: "var(--credit)" }}>Store credit {formatMoney(data.current.combined.creditSpent)}</span>
        </button>
      </div>
      <div className="chip-row glance-filters">
        {([["today", "Today", "Today"], ["7d", "7 days", "7d"], ["30d", "30 days", "30d"], ["all", "All", "All"]] as const).map(([id, label, short]) => (
          <button key={id} className={`chip ${range === id ? "active" : ""}`} onClick={() => setRange(id)}><span className="label-long">{label}</span><span className="label-short">{short}</span></button>
        ))}
        <button className="chip" onClick={() => setFiltersOpen((value) => !value)}>{filtersOpen ? "Hide" : "Filters"}</button>
      </div>
      {filtersOpen ? (
        <div className="filters-panel">
          <div className="chip-row">
            {RANGES.filter(([id]) => !["today", "7d", "30d", "all"].includes(id)).map(([id, label]) => (
              <button key={id} className={`chip ${range === id ? "active" : ""}`} onClick={() => setRange(id)}>{label}</button>
            ))}
          </div>
          <div className="chip-row" style={{ marginTop: 8 }}>
            {["ALL", "MTG", "PKMN", "RB", "LOR", "OP"].map((value) => (
              <button key={value} className={`chip ${game === value ? "active" : ""}`} onClick={() => setGame(value)}>{value === "ALL" ? "All Games" : value}</button>
            ))}
          </div>
          <div className="chip-row" style={{ marginTop: 8 }}>
            {[["all", "All Sources"], ["quick_buy", "Quick Buy"], ["quote", "Quotes"]].map(([value, label]) => (
              <button key={value} className={`chip ${source === value ? "active" : ""}`} onClick={() => setSource(value)}>{label}</button>
            ))}
          </div>
        </div>
      ) : null}
      {range === "custom" ? (
        <div className="chip-row" style={{ marginTop: 8 }}>
          <input className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          <input className="field" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          <button className="btn secondary" onClick={() => load("custom").catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Could not load the dashboard."))}>Apply</button>
        </div>
      ) : null}
      <div className="note-row">
        <p className="muted">
          <span className="badge">Singles only</span>
          {" "}Updated {(loadedAt || data.attention?.salesSyncedAt) ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(new Date(loadedAt || data.attention?.salesSyncedAt || "")).replace(" ", "\u00a0") : "not yet"}{"\u00a0"}ET
        </p>
        <button className="btn secondary refresh-btn" onClick={() => load().catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Could not load the dashboard."))}>Refresh</button>
      </div>
      {loadError ? <p className="warn-text">{loadError} <button className="btn secondary" onClick={() => load().catch(() => undefined)}>Retry</button></p> : null}
      {range !== "all" && data.previous.combined.sold > 0 ? (
        <p className="muted">Profit vs {range === "today" ? "yesterday" : "the prior period"}: {delta >= 0 ? "+" : ""}{formatMoney(delta)}</p>
      ) : null}

      <h3>Sales and profit</h3>
      <div className="chip-row">
        <button className={`chip ${chartMode === "sales" ? "active" : ""}`} onClick={() => setChartMode("sales")}>Sales</button>
        <button className={`chip ${chartMode === "profit" ? "active" : ""}`} onClick={() => setChartMode("profit")}>Profit</button>
      </div>
      {(data.chart ?? []).length === 0 ? (
        <p className="muted">
          {range === "today" ? "No sales yet today" : "No sales in this range"}
          {range === "today" ? <> <button className="btn secondary" onClick={() => setRange("7d")}>Show 7 days</button></> : null}
        </p>
      ) : (
        <SalesChart points={data.chart ?? []} mode={chartMode} tip={chartTip} onTip={setChartTip} />
      )}
      <h3>Top Sales</h3>
      {(data.topSales ?? []).length === 0 ? <p className="muted">No sales recorded yet.</p> : null}
      {(data.topSales ?? []).map((sale) => (
        <div className="card-row" key={`${sale.stockId}-${sale.salePrice}`}><span>{sale.name}</span><span className="money">{formatMoney(sale.salePrice)}</span></div>
      ))}

      </div>
      <aside className="dashboard-side">
      <p className="right-now muted">Right now · Inventory {formatMoney(data.allTime.inventoryValue)} · {data.inStockCount ?? 0} cards in stock · date filter does not change these</p>
      <h3>Needs attention</h3>
      <div className="attention-list">
        <button type="button" className="card-row" onClick={() => document.getElementById("tcg-pull-list")?.scrollIntoView({ behavior: "smooth" })}>
          <span>Ready for TCGplayer: {data.attention?.readyCount ?? 0} cards</span>
          <span className="money">{formatMoney(data.attention?.readyValue ?? 0)}</span>
        </button>
        <button type="button" className="card-row" onClick={() => document.getElementById("tcg-pull-list")?.scrollIntoView({ behavior: "smooth" })}>
          <span>Due in next 3 days: {data.attention?.dueCount ?? 0} cards</span>
          <span className="money">{formatMoney(data.attention?.dueValue ?? 0)}</span>
        </button>
        <p className="muted">
          {data.attention?.nextDueAt && data.attention.nextDueName
            ? <>Next card due {new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(new Date(data.attention.nextDueAt))} (<span className="due-name">{data.attention.nextDueName}</span>)</>
            : data.attention?.overTwentyCount
              ? "No card over $20 is waiting on the 21-day rule."
              : "Nothing over $20 in stock yet"}
        </p>
        {data.attention?.salesError ? <p className="warn-text">Sales sync: {data.attention.salesError}</p> : null}
        {data.attention?.priceError ? <p className="warn-text">{data.attention.priceError}</p> : null}
        {data.needsAttention.quotes.length ? <p className="muted">Open quotes: {data.needsAttention.quotes.join(", ")}</p> : null}
      </div>
      <h3>Aging</h3>
      <p className="muted">Age counts from the purchase date.</p>
      <div className="aging-chart">
        {Object.entries(data.aging).filter(([, value]) => value > 0).map(([key, value]) => {
          const max = Math.max(1, ...Object.values(data.aging));
          return (
            <div className="aging-row" key={key}>
              <span>{key}d</span>
              <span className="aging-fill" style={{ width: `${Math.round((value / max) * 100)}%` }} />
              <span className="money">{value} · {formatMoney(data.agingValue?.[key] ?? 0)}</span>
            </div>
          );
        })}
        {Object.values(data.aging).some((value) => value === 0) ? <p className="muted">Older buckets: none yet</p> : null}
      </div>
      <h3>Recent activity</h3>
      {data.recent.map((item) => (
        <div className="card-row" key={item.id}>
          <span>{item.source}{item.customerName && item.customerName !== "null" && item.customerName !== item.source ? ` · ${item.customerName}` : ""} · <span className="nowrap">{item.itemCount} {item.itemCount === 1 ? "item" : "items"}</span> · {item.payoutType}</span>
          <span className="money">{formatMoney(item.total)}</span>
        </div>
      ))}
      </aside>
      </div>
      {(["singles", "sealed", "accessories"] as const).map((key) => (
        <div className="card-row" key={key}>
          <strong>{key === "singles" ? "Singles" : key === "sealed" ? "Sealed" : "Accessories"}</strong>
          <span className="money">{data.current.groups[key].bought} · {formatMoney(data.current.groups[key].spent)} · profit {formatMoney(data.current.groups[key].profit)}</span>
        </div>
      ))}

      <h3>Executive KPIs</h3>
      <p className="money">Revenue {formatMoney(data.allTime.revenue)} · Profit {formatMoney(data.allTime.profit)}</p>
      <p className="muted">{data.snapshotNote} · filtered by game and source</p>
      <p className="money">Inventory {formatMoney(data.allTime.inventoryValue)} · Unrealized {unrealizedLabel}</p>

      <h3>Per-TCG breakdown</h3>
      <div className="inventory-table" style={{ display: "block" }}>
        <table>
          <thead>
            <tr>
              <th>TCG</th><th>In Stock</th><th>Inv Value</th><th>Cost Basis</th><th>ROI</th><th>Avg Days</th>
            </tr>
          </thead>
          <tbody>
            {(data.tcgRows ?? []).map((row) => (
              <tr key={row.prefix}>
                <td>{row.prefix}</td>
                <td className="money">{row.inStock}</td>
                <td className="money">{formatMoney(row.invValue)}</td>
                <td className="money">{formatMoney(row.costBasis)}</td>
                <td className="money">{row.roi}%</td>
                <td className="money">{row.avgDays < 1 ? "<1 day" : row.avgDays}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Top Movers</h3>
      {(data.topMovers ?? []).map((item) => (
        <div className="card-row" key={item.id}><span>{item.name}</span><span className="money">{item.delta >= 0 ? "+" : ""}{formatMoney(item.delta)} ({item.pct}%)</span></div>
      ))}
      <section className="panel handoff-panel" id="tcg-pull-list">
        <div className="quote-head">
          <h3 style={{ margin: 0 }}>21+ Day Stale Singles → TCGplayer Handoff</h3>
          <div className="chip-row">
            <label className="muted">Days <input className="field" type="number" value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} /></label>
            <label className="muted">Min $ <input className="field" type="number" value={minPrice} onChange={(e) => setMinPrice(Number(e.target.value) || 0)} /></label>
          </div>
        </div>
        <div className="chip-row">
          <button className="chip" onClick={() => setSelected(stale.map((item) => item.id))}>Select All</button>
          <span className="muted">{selectedItems.length} selected · {formatMoney(selectedValue)}</span>
        </div>
        {stale.map((item) => (
          <label className="card-row" key={item.id}>
            <span>
              <input type="checkbox" checked={selected.includes(item.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))} />
              {" "}{item.name} · {item.setName} #{item.number} · {item.finish} · {item.condition} · {item.daysListed}d
            </span>
            <span className="money">{formatMoney(item.listPrice)}</span>
          </label>
        ))}
        <button className="btn" disabled={!selected.length} onClick={() => pullSelected().catch(() => setPullNote("Pull failed."))}>Pull from Shopify & Create Handoff List</button>
        {pullNote ? <p className="muted">{pullNote}</p> : null}
        <details>
          <summary>Past Pull Batches</summary>
          {batches.map((batch) => (
            <div className="card-row" key={batch.id}>
              <span>{batch.id} · {batch.itemCount} · {new Date(batch.createdAt).toLocaleString()}{batch.dryRun ? " · dry run" : ""}</span>
              <div className="chip-row">
                <button className="btn secondary" onClick={() => { flushSync(() => setPrintBatch(batch)); printIsolated("pull-list"); }}>Reprint pull list</button>
                <a className="btn secondary" href={`/api/handoff?batch=${batch.id}&format=csv`}>Download CSV</a>
                <button className="btn secondary" onClick={async () => {
                  if (!window.confirm(`Delete pull batch ${batch.id}?`)) return;
                  const response = await fetch(`/api/handoff?batch=${batch.id}`, { method: "DELETE" });
                  if (response.ok) await loadHandoff();
                }}>Delete</button>
              </div>
            </div>
          ))}
        </details>
      </section>

      <PrintPortal>
        {printBatch ? (
          <section className="pull-sheet">
            <h2>Bailey pull list · {printBatch.id}</h2>
            <table className="print-table">
              <thead><tr><th></th><th>Card</th><th>Set & #</th><th>Finish</th><th>Cond</th><th className="num">Qty</th><th>Barcode</th><th className="num">Days</th><th className="num">Price</th></tr></thead>
              <tbody>
                {printBatch.items.map((item) => (
                  <tr key={item.id}>
                    <td>☐</td><td>{item.name}</td><td>{item.setName} #{item.number}</td><td>{item.finish}</td><td>{item.condition}</td><td className="num">{item.qty}</td><td>{item.barcode}</td><td className="num">{item.daysListed}</td><td className="num">{formatMoney(item.listPrice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
      </PrintPortal>

      <button className="btn" onClick={() => setGoalsOpen(true)}>Set Monthly Goals</button>
      {goalsOpen ? (
        <div className="modal-backdrop" onClick={() => setGoalsOpen(false)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h2>Monthly goals</h2>
            {([
              ["buySpendCap", "Monthly buy spend cap"],
              ["revenueGoal", "Monthly revenue goal"],
              ["profitGoal", "Monthly profit goal"],
              ["sellThroughTarget", "Sell-through target (%)"],
            ] as const).map(([key, label]) => (
              <label key={key} className="muted" style={{ display: "block", marginTop: 8 }}>
                {label}
                <input className="field" type="number" value={goals[key]} onChange={(e) => setGoals({ ...goals, [key]: Number(e.target.value) })} />
              </label>
            ))}
            <div className="chip-row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={async () => {
                await fetch("/api/dashboard", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(goals) });
                setGoalsOpen(false);
                await load();
              }}>Save goals</button>
              <button className="btn secondary" onClick={() => setGoalsOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
