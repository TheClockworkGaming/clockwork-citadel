"use client";

import { useEffect, useMemo, useState } from "react";
import { CardImage } from "@/components/CardImage";
import { priceSingle } from "@/lib/buy-scale";
import { skuForStockItem } from "@/lib/catalog-ids";
import { openDymoPdf } from "@/lib/print";
import { formatMoney } from "@/lib/money";
import { ageDays, agingLabel, marketDelta, matchesAging, type AgingFilter } from "@/lib/inventory-aging";
import { sourceBadge } from "@/lib/stock-intake";
import { tcgplayerIdFromStock } from "@/lib/catalog-ids";
import { cardImageSrc } from "@/lib/printings";
import { CONDITIONS, type Condition, type GamePrefix, type PayoutMode } from "@/lib/types";

type StockItem = {
  id: string;
  name: string;
  prefix: string;
  category: string;
  status: "in_stock" | "tcgplayer" | "sold" | "pulled";
  qty: number;
  condition: string;
  finish: string;
  setName: string;
  number: string;
  barcode: string;
  scanCode?: string;
  scanAliases?: string[];
  buyMarket: number;
  costPaid: number;
  currentMarket: number;
  intakeAt: string;
  soldPrice?: number | null;
  saleOrderName?: string | null;
  sourceQuoteNumber: string | null;
  sourceType: string;
  payoutType: PayoutMode;
  boughtAt: string;
  loggedBy: string;
  imageUrl: string;
  variantId: string | null;
  sourceLineKey: string | null;
};

function stockImageSrc(item: Pick<StockItem, "prefix" | "name" | "setName" | "number" | "imageUrl" | "variantId" | "barcode" | "sourceLineKey">, large = false): string {
  return cardImageSrc({
    prefix: (item.prefix || "MTG") as GamePrefix,
    name: item.name,
    setName: item.setName,
    setCode: "",
    number: item.number,
    imageUrl: item.imageUrl,
    imageTcgId: tcgplayerIdFromStock(item),
    variantId: item.variantId ?? "",
    barcode: item.barcode,
  }, large);
}

const CATEGORIES = [
  ["ALL", "All categories"],
  ["single", "Singles"],
  ["sealed", "Sealed"],
  ["slab", "Slabs"],
] as const;

function categoryMatch(item: StockItem, category: string): boolean {
  if (category === "ALL") return true;
  if (category === "sealed") return item.category.startsWith("sealed");
  if (category === "slab") return item.category === "slab" || /psa|bgs|cgc/i.test(item.name);
  return item.category === "single";
}

export function InventoryPanel({ quoteFilter, initialStatus = "in_stock" }: { quoteFilter?: string; initialStatus?: string }) {
  const [items, setItems] = useState<StockItem[]>([]);
  const [query, setQuery] = useState(quoteFilter ?? "");
  const [game, setGame] = useState("ALL");
  const [category, setCategory] = useState("ALL");
  const [status, setStatus] = useState(initialStatus);
  const [aging, setAging] = useState<AgingFilter>("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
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
    const q = query.trim().toLowerCase();
    return items
      .filter((item) => (game === "ALL" || item.prefix === game) && categoryMatch(item, category) && item.status === status)
      .filter((item) => matchesAging(item.intakeAt, aging))
      .filter((item) => !q || [item.name, item.setName, item.number, item.barcode, item.scanCode ?? "", (item.scanAliases ?? []).join(" "), skuForStockItem(item), item.sourceQuoteNumber ?? "", sourceBadge(item.sourceType, item.sourceQuoteNumber)].join(" ").toLowerCase().includes(q));
  }, [items, game, category, status, aging, query]);

  const openIndex = visible.findIndex((item) => item.id === openId);
  const openItem = openIndex >= 0 ? visible[openIndex] : null;

  async function remove(id: string) {
    if (!window.confirm("Remove this item from the collection?")) return;
    const response = await fetch(`/api/inventory/${id}`, { method: "DELETE" });
    const json = (await response.json().catch(() => null)) as { warning?: string } | null;
    if (!response.ok) return;
    if (json?.warning) window.alert(json.warning);
    setItems((current) => current.filter((item) => item.id !== id));
    setOpenId(null);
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
      <input className="search-field" placeholder="Search card, set, #, or quote" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="chip-row" style={{ marginTop: 8 }}>
        {["ALL", "MTG", "PKMN", "OP", "RB", "LOR"].map((value) => (
          <button key={value} className={`chip ${game === value ? "active" : ""}`} onClick={() => setGame(value)}>{value}</button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        {CATEGORIES.map(([value, label]) => (
          <button key={value} className={`chip ${category === value ? "active" : ""}`} onClick={() => setCategory(value)}>{label}</button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        <button className="btn secondary" disabled={!selected.length} onClick={() => {
          const chosen = visible.filter((item) => selected.includes(item.id));
          const count = chosen.reduce((sum, item) => sum + Math.max(1, item.qty), 0);
          if (!count) return;
          if (count > 120) {
            window.alert(`This selection needs ${count} labels. Print at most 120 labels at a time.`);
            return;
          }
          if (!window.confirm(`Print ${count} label${count === 1 ? "" : "s"} for ${chosen.length} selected row${chosen.length === 1 ? "" : "s"}?`)) return;
          openDymoPdf({ ids: chosen.map((item) => item.id) });
        }}>Print labels{selected.length ? ` (${visible.filter((item) => selected.includes(item.id)).reduce((sum, item) => sum + Math.max(1, item.qty), 0)})` : ""}</button>
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        {[["in_stock", "In Stock"], ["tcgplayer", "Listed / TCGplayer"], ["pulled", "Pulled for TCGplayer (Carson)"], ["sold", "Sold"]].map(([value, label]) => (
          <button key={value} className={`chip ${status === value ? "active" : ""}`} onClick={() => setStatus(value)}>{label}</button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        {(["all", "0-7", "7-30", "30-60", "60-90", "90"] as AgingFilter[]).map((value) => (
          <button key={value} className={`chip ${aging === value ? "active" : ""}`} onClick={() => setAging(value)}>
            {value === "all" ? "All ages" : value === "90" ? "90d+" : `${value}d`}
          </button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        <button className="btn secondary" onClick={() => { window.location.href = `/api/inventory?format=csv&ids=${(selected.length ? selected : visible.map((item) => item.id)).join(",")}`; }}>Export CSV</button>
        <button className={`chip ${mode === "merge" ? "active" : ""}`} onClick={() => setMode("merge")}>Merge</button>
        <button className={`chip ${mode === "replace" ? "active" : ""}`} onClick={() => setMode("replace")}>Replace</button>
      </div>
      <textarea className="field" style={{ marginTop: 8, minHeight: 72 }} placeholder="Paste inventory CSV" value={csv} onChange={(e) => setCsv(e.target.value)} />
      <div className="chip-row" style={{ marginTop: 8 }}>
        <button className="btn secondary" onClick={() => previewImport(false)}>Preview import</button>
        <button className="btn" onClick={() => previewImport(true)}>Apply import</button>
      </div>
      {preview ? <p className="muted">{preview}</p> : null}
      <div className="inventory-table">
        <table>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Select all visible rows"
                  checked={visible.length > 0 && visible.every((item) => selected.includes(item.id))}
                  onChange={(event) => {
                    const ids = visible.map((item) => item.id);
                    setSelected((current) => event.target.checked ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)));
                  }}
                />
              </th>
              <th></th>
              <th>Card</th>
              <th>Source</th>
              <th>TCG</th>
              <th>Set</th>
              <th>#</th>
              <th>Finish</th>
              <th>Cond</th>
              <th>Qty</th>
              <th>Buy Market</th>
              <th>Current</th>
              <th>Paid</th>
              <th>Payout</th>
              <th>Buy %</th>
              <th>Bought</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => {
              const delta = marketDelta(item.currentMarket, item.buyMarket);
              const buyPct = item.buyMarket ? Math.round((item.costPaid / item.buyMarket) * 1000) / 10 : 0;
              return (
                <tr key={item.id} onClick={() => setOpenId(item.id)}>
                  <td onClick={(event) => event.stopPropagation()}>
                    <input type="checkbox" checked={selected.includes(item.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))} />
                  </td>
                  <td>
                    {item.prefix ? (
                      <CardImage src={stockImageSrc(item)} alt={item.name} />
                    ) : null}
                  </td>
                  <td>{item.name}</td>
                  <td>
                    {item.sourceQuoteNumber ? <a href={`/quote/${item.sourceQuoteNumber}`} onClick={(event) => event.stopPropagation()}>{item.sourceQuoteNumber}</a> : sourceBadge(item.sourceType, item.sourceQuoteNumber)}
                  </td>
                  <td>{item.prefix}</td>
                  <td>{item.setName}</td>
                  <td>{item.number}</td>
                  <td>{item.finish}</td>
                  <td>{item.condition}</td>
                  <td className="money">{item.qty}</td>
                  <td className="money">{formatMoney(item.buyMarket)}</td>
                  <td className="money">
                    {formatMoney(item.currentMarket)}
                    <span className={`delta-badge ${delta.amount >= 0 ? "up" : "down"}`}>
                      {delta.amount >= 0 ? "+" : ""}{formatMoney(delta.amount)} ({delta.pct}%)
                    </span>
                  </td>
                  <td className="money">{formatMoney(item.costPaid)}</td>
                  <td>{item.payoutType === "credit" ? "Credit" : "Cash"}</td>
                  <td className="money">{buyPct}%</td>
                  <td>{new Date(item.boughtAt || item.intakeAt).toLocaleDateString()}</td>
                  <td>{item.status.replace("_", " ")}{item.status === "sold" && item.soldPrice != null ? ` · ${formatMoney(item.soldPrice)}` : ""}{item.saleOrderName ? ` · ${item.saleOrderName}` : ""}</td>
                  <td onClick={(event) => event.stopPropagation()}>
                    <button className="icon-btn" aria-label={`Remove ${item.name}`} onClick={() => remove(item.id)}>✕</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="inventory-cards">
        {visible.map((item) => (
          <article className="panel" key={item.id} onClick={() => setOpenId(item.id)}>
            <strong>{item.name}</strong>
            <div className="muted">{agingLabel(ageDays(item.intakeAt))} · qty {item.qty} · {sourceBadge(item.sourceType, item.sourceQuoteNumber)}</div>
            <div className="money">Paid {formatMoney(item.costPaid)} · Market {formatMoney(item.currentMarket)}</div>
          </article>
        ))}
      </div>
      {openItem ? (
        <InventoryDetail
          item={openItem}
          onClose={() => setOpenId(null)}
          onPrev={() => setOpenId(visible[Math.max(0, openIndex - 1)]?.id ?? openItem.id)}
          onNext={() => setOpenId(visible[Math.min(visible.length - 1, openIndex + 1)]?.id ?? openItem.id)}
          onSaved={async () => { await load(); }}
          onRemove={() => remove(openItem.id)}
        />
      ) : null}
    </section>
  );
}

function InventoryDetail({
  item,
  onClose,
  onPrev,
  onNext,
  onSaved,
  onRemove,
}: {
  item: StockItem;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSaved: () => Promise<void>;
  onRemove: () => void;
}) {
  const [condition, setCondition] = useState(item.condition || "NM");
  const [finish, setFinish] = useState(item.finish);
  const [qty, setQty] = useState(item.qty);
  const [paid, setPaid] = useState(item.costPaid);
  const [payoutType, setPayoutType] = useState<PayoutMode>(item.payoutType);
  const [printQuery, setPrintQuery] = useState("");
  const [error, setError] = useState("");
  const delta = marketDelta(item.currentMarket, item.buyMarket);
  const prefix = (item.prefix || "MTG") as GamePrefix;
  const cash = CONDITIONS.includes(condition as Condition)
    ? priceSingle({ prefix, market: item.currentMarket, condition: condition as Condition, payout: "cash" })
    : null;
  const credit = CONDITIONS.includes(condition as Condition)
    ? priceSingle({ prefix, market: item.currentMarket, condition: condition as Condition, payout: "credit" })
    : null;

  useEffect(() => {
    setCondition(item.condition || "NM");
    setFinish(item.finish);
    setQty(item.qty);
    setPaid(item.costPaid);
    setPayoutType(item.payoutType);
  }, [item]);

  async function save(extra: Record<string, unknown> = {}) {
    const response = await fetch(`/api/inventory/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ condition, finish, qty, costPaid: paid, payoutType, ...extra }),
    });
    const json = (await response.json()) as { error?: string };
    if (!response.ok) {
      setError(json.error ?? "Could not save");
      return;
    }
    await onSaved();
  }

  async function changePrinting() {
    const response = await fetch(`/api/search?q=${encodeURIComponent(printQuery)}&game=${encodeURIComponent(item.prefix || "ALL")}`);
    const json = (await response.json()) as { variants?: Array<{ name: string; setName: string; number: string; finish: string; market: number; prefix: string; imageUrl?: string }> };
    const match = json.variants?.[0];
    if (!match) {
      setError("No printing matched that search.");
      return;
    }
    await save({
      name: match.name,
      setName: match.setName,
      number: match.number,
      finish: match.finish,
      prefix: match.prefix,
      buyMarket: match.market,
      currentMarket: match.market,
      imageUrl: match.imageUrl ?? "",
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="chip-row">
          <button className="btn secondary" onClick={onPrev}>Prev</button>
          <button className="btn secondary" onClick={onNext}>Next</button>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-grid">
          {item.prefix ? <CardImage src={stockImageSrc(item, true)} alt={item.name} large /> : null}
          <div>
            <h2>{item.name}</h2>
            <p className="muted">{item.setName} #{item.number} · {sourceBadge(item.sourceType, item.sourceQuoteNumber)}</p>
            {item.scanCode ? <p className="barcode-pill">{item.scanCode}</p> : null}
            {item.barcode ? <p className="barcode-pill">{item.barcode}</p> : null}
            <p className="muted">Logged {new Date(item.boughtAt || item.intakeAt).toLocaleString()} {item.loggedBy ? `· ${item.loggedBy}` : ""}</p>
            <p className="money">Buy market {formatMoney(item.buyMarket)} · Current {formatMoney(item.currentMarket)} · {delta.amount >= 0 ? "+" : ""}{formatMoney(delta.amount)} ({delta.pct}%)</p>
            {cash && credit ? <p className="muted">Scale DA cash {formatMoney(cash.offer)} · credit {formatMoney(credit.offer)}</p> : null}
            {error ? <p className="bad-text">{error}</p> : null}
            <label className="muted">Condition
              <select className="field" value={condition} onChange={(e) => setCondition(e.target.value)}>
                {CONDITIONS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="muted">Finish
              <input className="field" value={finish} onChange={(e) => setFinish(e.target.value)} />
            </label>
            <label className="muted">Qty
              <input className="field" type="number" min="1" value={qty} onChange={(e) => setQty(Number(e.target.value))} />
            </label>
            <label className="muted">Paid
              <input className="field" type="number" min="0" step="0.01" value={paid} onChange={(e) => setPaid(Number(e.target.value))} />
            </label>
            <div className="chip-row">
              <button className={`chip ${payoutType === "cash" ? "active" : ""}`} onClick={() => setPayoutType("cash")}>Cash</button>
              <button className={`chip ${payoutType === "credit" ? "active" : ""}`} onClick={() => setPayoutType("credit")}>Credit</button>
            </div>
            <label className="muted">Change Printing
              <input className="field" value={printQuery} onChange={(e) => setPrintQuery(e.target.value)} placeholder="Search another printing" />
            </label>
            <button className="btn secondary" onClick={() => changePrinting()}>Apply printing</button>
            <div className="inventory-detail-actions">
              <button className="btn" onClick={() => save()}>Save Changes</button>
              <button className="btn secondary" onClick={() => openDymoPdf({ ids: [item.id] })}>Print DYMO Label</button>
              {item.barcode ? <span className="barcode-pill">{item.barcode}</span> : null}
              <button className="btn secondary" onClick={onRemove}>Remove from Collection</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
