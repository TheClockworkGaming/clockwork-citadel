"use client";

import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { PrintPortal } from "@/components/PrintPortal";
import { formatMoney } from "@/lib/money";
import { printIsolated } from "@/lib/print";

type Period = {
  combined: { bought: number; spent: number; revenue: number; profit: number; margin: number; sellThrough: number };
  groups: Record<string, { bought: number; spent: number; revenue: number; profit: number }>;
};

type Dashboard = {
  current: Period;
  previous: Period;
  allTime: { revenue: number; profit: number; inventoryValue: number; unrealized: number; unrealizedPct: number };
  aging: Record<string, number>;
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

export function DashboardPanel() {
  const [range, setRange] = useState("month");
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

  async function load(next = range) {
    const params = new URLSearchParams({ range: next, game, source });
    if (next === "custom") {
      params.set("start", start);
      params.set("end", end);
    }
    const response = await fetch(`/api/dashboard?${params}`);
    const json = (await response.json()) as Dashboard;
    setData(json);
    setGoals(json.goals);
  }

  async function loadHandoff() {
    const response = await fetch(`/api/handoff?days=${days}&minPrice=${minPrice}`);
    const json = (await response.json()) as { items?: StaleItem[]; batches?: PullBatch[] };
    setStale(json.items ?? []);
    setBatches(json.batches ?? []);
  }

  useEffect(() => {
    load().catch(() => undefined);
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

  if (!data) return <section className="panel"><p className="muted">Loading dashboard…</p></section>;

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
      <h2 style={{ marginTop: 0 }}>Dashboard</h2>
      <div className="chip-row">
        {RANGES.map(([id, label]) => (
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
      {range === "custom" ? (
        <div className="chip-row" style={{ marginTop: 8 }}>
          <input className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          <input className="field" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          <button className="btn secondary" onClick={() => load("custom")}>Apply</button>
        </div>
      ) : null}

      <h3>Period rollup vs previous period</h3>
      <div className="price-sync-counts">
        <span>Bought {data.current.combined.bought}</span>
        <span>Spent {formatMoney(data.current.combined.spent)}</span>
        <span>Revenue {formatMoney(data.current.combined.revenue)}</span>
        <span>Profit {formatMoney(data.current.combined.profit)}</span>
        <span>Margin {data.current.combined.margin}%</span>
        <span>Sell-through {data.current.combined.sellThrough}%</span>
        <span>Vs prior {formatMoney(delta)}</span>
      </div>
      {(["singles", "sealed", "accessories"] as const).map((key) => (
        <div className="card-row" key={key}>
          <strong>{key}</strong>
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

      <h3>Aging</h3>
      <div className="aging-bar">
        {Object.entries(data.aging).map(([key, value]) => <span key={key}>{key}d · {value}</span>)}
      </div>
      <h3>Top Movers</h3>
      {(data.topMovers ?? []).map((item) => (
        <div className="card-row" key={item.id}><span>{item.name}</span><span className="money">{item.delta >= 0 ? "+" : ""}{formatMoney(item.delta)} ({item.pct}%)</span></div>
      ))}
      <h3>Top Sales</h3>
      {(data.topSales ?? []).length === 0 ? <p className="muted">No sales recorded yet.</p> : null}
      {(data.topSales ?? []).map((sale) => (
        <div className="card-row" key={`${sale.stockId}-${sale.salePrice}`}><span>{sale.name}</span><span className="money">{formatMoney(sale.salePrice)}</span></div>
      ))}
      <h3>Recent activity</h3>
      {data.recent.map((item) => (
        <div className="card-row" key={item.id}>
          <span>{item.source}{item.customerName && item.customerName !== "null" && item.customerName !== item.source ? ` · ${item.customerName}` : ""} · {item.itemCount} {item.itemCount === 1 ? "item" : "items"} · {item.payoutType}</span>
          <span className="money">{formatMoney(item.total)}</span>
        </div>
      ))}

      <section className="panel handoff-panel">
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
