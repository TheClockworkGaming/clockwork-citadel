"use client";

import { useEffect, useMemo, useState } from "react";
import { formatMoney } from "@/lib/money";
import { ageDays, matchesAging, type AgingFilter } from "@/lib/inventory-aging";

type Item = { id: string; name: string; status: string; qty: number; currentMarket: number; costPaid: number; intakeAt: string; category: string };
type Sale = { id: string; stock_id: string; sale_price: number; profit: number; sold_at: string };

export function TcgplayerPanel() {
  const [view, setView] = useState<"listed" | "recommendations" | "sales">("listed");
  const [items, setItems] = useState<Item[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [kpis, setKpis] = useState({ listedCount: 0, listedValue: 0, soldTotal: 0, realizedProfit: 0 });
  const [query, setQuery] = useState("");
  const [aging, setAging] = useState<AgingFilter>("30-60");
  const [minValue, setMinValue] = useState(5);
  const [csv, setCsv] = useState("");

  async function load() {
    const response = await fetch("/api/tcgplayer");
    const json = (await response.json()) as { items?: Item[]; sales?: Sale[]; kpis?: typeof kpis };
    setItems(json.items ?? []);
    setSales(json.sales ?? []);
    if (json.kpis) setKpis(json.kpis);
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  async function act(action: string, extra?: Record<string, unknown>) {
    await fetch("/api/tcgplayer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    });
    await load();
  }

  const listed = items.filter((item) => item.status === "tcgplayer" && item.name.toLowerCase().includes(query.toLowerCase()));
  const recommendations = useMemo(() => {
    return items.filter((item) => item.status === "in_stock" && item.category === "single" && matchesAging(item.intakeAt, aging) && item.currentMarket >= minValue);
  }, [items, aging, minValue]);

  function exportCsv() {
    const body = ["name,market,qty", ...recommendations.map((item) => `${item.name},${item.currentMarket},${item.qty}`)].join("\n");
    const blob = new Blob([body], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "tcgplayer-recommendations.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>TCGplayer</h2>
      <div className="price-sync-counts">
        <span>Listed Count {kpis.listedCount}</span>
        <span>Listed Value {formatMoney(kpis.listedValue)}</span>
        <span>Sold Total {formatMoney(kpis.soldTotal)}</span>
        <span>Realized Profit {formatMoney(kpis.realizedProfit)}</span>
      </div>
      <div className="chip-row">
        <button className={`chip ${view === "listed" ? "active" : ""}`} onClick={() => setView("listed")}>Listed</button>
        <button className={`chip ${view === "recommendations" ? "active" : ""}`} onClick={() => setView("recommendations")}>Recommendations</button>
        <button className={`chip ${view === "sales" ? "active" : ""}`} onClick={() => setView("sales")}>Sales</button>
      </div>
      {view === "listed" ? (
        <div style={{ marginTop: 12 }}>
          <input className="field" placeholder="Search listed items" value={query} onChange={(e) => setQuery(e.target.value)} />
          {listed.map((item) => (
            <div className="card-row" key={item.id}>
              <span>{item.name} · {formatMoney(item.currentMarket)}</span>
              <div className="chip-row">
                <button className="btn secondary" onClick={() => act("sold", { id: item.id, salePrice: item.currentMarket })}>Mark Sold</button>
                <button className="btn secondary" onClick={() => act("return", { id: item.id })}>Return to In Stock</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {view === "recommendations" ? (
        <div style={{ marginTop: 12 }}>
          <div className="chip-row">
            {(["30-60", "60-90", "90"] as AgingFilter[]).map((value) => (
              <button key={value} className={`chip ${aging === value ? "active" : ""}`} onClick={() => setAging(value)}>{value === "90" ? "90+ days" : `${value} days`}</button>
            ))}
          </div>
          <input className="field" style={{ marginTop: 8 }} type="number" value={minValue} onChange={(e) => setMinValue(Number(e.target.value) || 0)} />
          <button className="btn" style={{ marginTop: 8 }} onClick={exportCsv}>Export to TCGplayer CSV</button>
          {recommendations.map((item) => (
            <div className="card-row" key={item.id}>
              <span>{item.name}</span>
              <span className="money">{formatMoney(item.currentMarket)} · {ageDays(item.intakeAt)} days</span>
            </div>
          ))}
        </div>
      ) : null}
      {view === "sales" ? (
        <div style={{ marginTop: 12 }}>
          <textarea className="field" style={{ minHeight: 88 }} placeholder="Sold orders CSV: name,price" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <button className="btn" style={{ marginTop: 8 }} onClick={() => act("import", { csv })}>Import sold orders</button>
          {sales.map((sale) => (
            <div className="card-row" key={sale.id}>
              <span>{sale.stock_id}</span>
              <span className="money">{formatMoney(Number(sale.sale_price))} · profit {formatMoney(Number(sale.profit))}</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
