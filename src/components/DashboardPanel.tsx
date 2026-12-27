"use client";

import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/money";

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
  needsAttention: { aging: string[]; quotes: string[] };
  quotes: { total: number; accepted: number; acceptanceRate: number };
  recent: Array<{ id: string; at: string; total: number; source: string; customerName: string; itemCount: number; payoutType: string }>;
  topSales: Array<{ stockId: string; name: string; salePrice: number; profit: number }>;
  topMovers: Array<{ id: string; name: string; delta: number; pct: number; currentMarket: number; buyMarket: number }>;
  goals: { buySpendCap: number; revenueGoal: number; profitGoal: number; sellThroughTarget: number };
};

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
  const [range, setRange] = useState("30d");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [data, setData] = useState<Dashboard | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [goals, setGoals] = useState({ buySpendCap: 0, revenueGoal: 0, profitGoal: 0, sellThroughTarget: 0 });

  async function load(next = range) {
    const params = new URLSearchParams({ range: next });
    if (next === "custom") {
      params.set("start", start);
      params.set("end", end);
    }
    const response = await fetch(`/api/dashboard?${params}`);
    const json = (await response.json()) as Dashboard;
    setData(json);
    setGoals(json.goals);
  }

  useEffect(() => {
    load().catch(() => undefined);
    // Load when the selected range changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  if (!data) return <section className="panel"><p className="muted">Loading dashboard…</p></section>;

  const delta = data.current.combined.profit - data.previous.combined.profit;
  const unrealizedLabel = `${data.allTime.unrealized >= 0 ? "+" : ""}${formatMoney(data.allTime.unrealized)} (${data.allTime.unrealizedPct}%)`;

  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>Dashboard</h2>
      <div className="chip-row">
        {RANGES.map(([id, label]) => (
          <button key={id} className={`chip ${range === id ? "active" : ""}`} onClick={() => setRange(id)}>{label}</button>
        ))}
      </div>
      {range === "custom" ? (
        <div className="chip-row" style={{ marginTop: 8 }}>
          <input className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          <input className="field" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          <button className="btn secondary" onClick={() => load("custom")}>Apply</button>
        </div>
      ) : null}
      <div className="price-sync-counts" style={{ marginTop: 12 }}>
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
          <span className="money">
            {data.current.groups[key].bought} · {formatMoney(data.current.groups[key].spent)} · profit {formatMoney(data.current.groups[key].profit)}
          </span>
        </div>
      ))}
      <h3>All-time</h3>
      <p className="money">Revenue {formatMoney(data.allTime.revenue)} · Profit {formatMoney(data.allTime.profit)}</p>
      <p className="money">Inventory {formatMoney(data.allTime.inventoryValue)} · Unrealized {unrealizedLabel}</p>
      <h3>Aging</h3>
      <div className="price-sync-counts">
        {Object.entries(data.aging).map(([key, value]) => <span key={key}>{key}d · {value}</span>)}
      </div>
      <h3>Top Movers</h3>
      {data.topMovers.length === 0 ? <p className="muted">No in-stock movers yet.</p> : null}
      {data.topMovers.map((item) => (
        <div className="card-row" key={item.id}>
          <span>{item.name}</span>
          <span className={`money ${item.delta >= 0 ? "good-text" : "bad-text"}`}>
            {item.delta >= 0 ? "+" : ""}{formatMoney(item.delta)} ({item.pct}%)
          </span>
        </div>
      ))}
      <h3>Top Sales</h3>
      {data.topSales.length === 0 ? <p className="muted">No sales recorded yet.</p> : null}
      {data.topSales.map((sale) => (
        <div className="card-row" key={`${sale.stockId}-${sale.salePrice}`}>
          <span>{sale.name}</span>
          <span className="money">{formatMoney(sale.salePrice)} · profit {formatMoney(sale.profit)}</span>
        </div>
      ))}
      <h3>Games</h3>
      <div className="price-sync-counts">
        {Object.entries(data.games).map(([key, value]) => <span key={key}>{key} · {value}</span>)}
      </div>
      <h3>Needs attention</h3>
      <p className="muted">{data.needsAttention.aging.join(", ") || "No aged stock flagged."}</p>
      <p className="muted">{data.needsAttention.quotes.join(", ") || "No open quotes flagged."}</p>
      <h3>Quotes</h3>
      <p className="money">{data.quotes.accepted}/{data.quotes.total} accepted · {data.quotes.acceptanceRate}%</p>
      <h3>Recent activity</h3>
      {data.recent.map((item) => (
        <div className="card-row" key={item.id}>
          <span>
            {item.source} · {item.customerName || "Walk-in"} · {item.itemCount} {item.itemCount === 1 ? "item" : "items"} · {item.payoutType}
          </span>
          <span className="money">{formatMoney(item.total)}</span>
        </div>
      ))}
      <button className="btn" onClick={() => setGoalsOpen(true)}>Set Monthly Goals</button>
      {goals.revenueGoal ? (
        <div style={{ marginTop: 8 }}>
          <div className="muted">Revenue goal {formatMoney(goals.revenueGoal)}</div>
          <div style={{ height: 10, background: "#e7e1d4", borderRadius: 99 }}>
            <div style={{ width: `${Math.min(100, (data.current.combined.revenue / goals.revenueGoal) * 100)}%`, height: 10, background: "#c39a50", borderRadius: 99 }} />
          </div>
        </div>
      ) : null}
      {goalsOpen ? (
        <div className="modal-backdrop" onClick={() => setGoalsOpen(false)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h2>Monthly goals</h2>
            {(["buySpendCap", "revenueGoal", "profitGoal", "sellThroughTarget"] as const).map((key) => (
              <label key={key} className="muted" style={{ display: "block", marginTop: 8 }}>
                {key}
                <input className="field" type="number" value={goals[key]} onChange={(e) => setGoals({ ...goals, [key]: Number(e.target.value) })} />
              </label>
            ))}
            <button className="btn" style={{ marginTop: 12 }} onClick={async () => {
              await fetch("/api/dashboard", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(goals) });
              setGoalsOpen(false);
              await load();
            }}>Save goals</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
