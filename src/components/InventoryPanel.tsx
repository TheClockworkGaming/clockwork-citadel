"use client";

import { useEffect, useMemo, useState } from "react";
import { formatMoney } from "@/lib/money";
import { ageDays, agingLabel, matchesAging, unrealizedGain, type AgingFilter } from "@/lib/inventory-aging";

type StockItem = {
  id: string;
  name: string;
  prefix: string;
  category: string;
  status: "in_stock" | "tcgplayer" | "sold";
  qty: number;
  condition: string;
  finish: string;
  setName: string;
  buyMarket: number;
  costPaid: number;
  currentMarket: number;
  intakeAt: string;
};

const CATEGORIES = ["single", "sealed_box", "sealed_etb", "sealed_pack", "sealed_deck", "sealed_collection", "accessory", "supply", "game"];

export function InventoryPanel() {
  const [items, setItems] = useState<StockItem[]>([]);
  const [game, setGame] = useState("ALL");
  const [category, setCategory] = useState("ALL");
  const [status, setStatus] = useState("in_stock");
  const [aging, setAging] = useState<AgingFilter>("all");
  const [month, setMonth] = useState("");
  const [sort, setSort] = useState<keyof StockItem>("intakeAt");
  const [csv, setCsv] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [preview, setPreview] = useState("");

  async function load() {
    const response = await fetch("/api/inventory");
    const json = (await response.json()) as { items?: StockItem[] };
    setItems(json.items ?? []);
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  const visible = useMemo(() => {
    return items
      .filter((item) => (game === "ALL" || item.prefix === game) && (category === "ALL" || item.category === category) && item.status === status)
      .filter((item) => matchesAging(item.intakeAt, aging))
      .filter((item) => !month || item.intakeAt.startsWith(month))
      .sort((a, b) => String(a[sort]).localeCompare(String(b[sort]), undefined, { numeric: true }));
  }, [items, game, category, status, aging, month, sort]);

  async function move(id: string, next: StockItem["status"]) {
    await fetch("/api/inventory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "status", id, status: next }),
    });
    await load();
  }

  async function previewImport(apply: boolean) {
    const response = await fetch("/api/inventory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "import", csv, mode, apply }),
    });
    const json = (await response.json()) as { preview?: unknown[]; errors?: string[]; items?: StockItem[] };
    setPreview(json.errors?.length ? json.errors.join(" ") : `${json.preview?.length ?? 0} rows ready`);
    if (apply && json.items) setItems(json.items);
  }

  return (
    <section className="panel inventory-panel">
      <h2 style={{ marginTop: 0 }}>Inventory</h2>
      <div className="chip-row">
        {["ALL", "MTG", "PKMN", "OP", "RB", "LOR"].map((value) => (
          <button key={value} className={`chip ${game === value ? "active" : ""}`} onClick={() => setGame(value)}>{value}</button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        <button className={`chip ${category === "ALL" ? "active" : ""}`} onClick={() => setCategory("ALL")}>All categories</button>
        {CATEGORIES.map((value) => (
          <button key={value} className={`chip ${category === value ? "active" : ""}`} onClick={() => setCategory(value)}>{value.replace(/_/g, " ")}</button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        {[["in_stock", "In Stock"], ["tcgplayer", "TCGplayer"], ["sold", "Sold"]].map(([value, label]) => (
          <button key={value} className={`chip ${status === value ? "active" : ""}`} onClick={() => setStatus(value)}>{label}</button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        {(["all", "30", "60", "90", "180", "365"] as AgingFilter[]).map((value) => (
          <button key={value} className={`chip ${aging === value ? "active" : ""}`} onClick={() => setAging(value)}>
            {value === "all" ? "All" : value === "180" ? "6+ months" : value === "365" ? "1+ year" : `${value}+ days`}
          </button>
        ))}
      </div>
      <label className="muted" style={{ display: "block", marginTop: 8 }}>
        Month
        <input className="field" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      </label>
      <div className="chip-row" style={{ marginTop: 8 }}>
        <button className="btn secondary" onClick={() => { window.location.href = `/api/inventory?format=csv&ids=${visible.map((item) => item.id).join(",")}`; }}>Export CSV</button>
        <button className={`chip ${mode === "merge" ? "active" : ""}`} onClick={() => setMode("merge")}>Merge</button>
        <button className={`chip ${mode === "replace" ? "active" : ""}`} onClick={() => setMode("replace")}>Replace</button>
      </div>
      <textarea className="field" style={{ marginTop: 8, minHeight: 88 }} placeholder="Paste inventory CSV" value={csv} onChange={(e) => setCsv(e.target.value)} />
      <div className="chip-row" style={{ marginTop: 8 }}>
        <button className="btn secondary" onClick={() => previewImport(false)}>Preview import</button>
        <button className="btn" onClick={() => previewImport(true)}>Apply import</button>
      </div>
      {preview ? <p className="muted">{preview}</p> : null}
      <div className="inventory-table">
        <table>
          <thead>
            <tr>
              {([["name", "Name"], ["qty", "Qty"], ["buyMarket", "Buy Market"], ["costPaid", "Cost Paid"], ["currentMarket", "Current Market"]] as Array<[keyof StockItem, string]>).map(([key, label]) => (
                <th key={key}><button className="chip" onClick={() => setSort(key)}>{label}</button></th>
              ))}
              <th>Gain/Loss</th>
              <th>Age</th>
              <th>Move</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => (
              <tr key={item.id}>
                <td>{item.name}<div className="muted">{item.setName} {item.condition} {item.finish}</div></td>
                <td className="money">{item.qty}</td>
                <td className="money">{formatMoney(item.buyMarket)}</td>
                <td className="money">{formatMoney(item.costPaid)}</td>
                <td className="money">{formatMoney(item.currentMarket)}</td>
                <td className="money">{formatMoney(unrealizedGain(item.currentMarket, item.costPaid, item.qty))}</td>
                <td>{agingLabel(ageDays(item.intakeAt))}</td>
                <td>
                  {item.status !== "tcgplayer" ? <button className="btn secondary" onClick={() => move(item.id, "tcgplayer")}>Move to TCGplayer</button> : null}
                  {item.status !== "sold" ? <button className="btn secondary" onClick={() => move(item.id, "sold")}>Mark Sold</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="inventory-cards">
        {visible.map((item) => (
          <article className="panel" key={item.id}>
            <strong>{item.name}</strong>
            <div className="muted">{agingLabel(ageDays(item.intakeAt))} · qty {item.qty}</div>
            <div className="money">Cost {formatMoney(item.costPaid)} · Market {formatMoney(item.currentMarket)}</div>
            <div className="money">Gain/Loss {formatMoney(unrealizedGain(item.currentMarket, item.costPaid, item.qty))}</div>
            <button className="btn secondary" onClick={() => move(item.id, "tcgplayer")}>Move to TCGplayer</button>
          </article>
        ))}
      </div>
    </section>
  );
}
