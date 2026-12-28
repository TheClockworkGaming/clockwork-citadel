"use client";

import { useEffect, useMemo, useState } from "react";
import { CardImage } from "@/components/CardImage";
import { PrintPortal } from "@/components/PrintPortal";
import { PrintingModal } from "@/components/PrintingModal";
import { openDymoPdf, printIsolated } from "@/lib/print";
import { cashAgreementRequired, copyCapForMarket, priceSingle } from "@/lib/buy-scale";
import { formatMoney, roundMoney } from "@/lib/money";
import { cardImageSrc, defaultFinish, finishLabel, groupPrintings, type PrintingGroup } from "@/lib/printings";
import { remainingQuoteLines, selectedQuoteLines, quoteIsAging, QUOTE_STATUSES, type QuoteStatus } from "@/lib/quote-lifecycle";
import { parseQuoteCsv } from "@/lib/quote-csv";
import { resetLinePrice, roundLineTotal, setLineUnit } from "@/lib/quote-pricing";
import { CONDITIONS, GAMES, type BuyRecord, type CardVariant, type Condition, type GamePrefix, type PayoutMode, type QuoteLine } from "@/lib/types";

type SavedQuote = {
  id: string;
  status: QuoteStatus;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  staffNotes: string;
  payoutMode: PayoutMode;
  lines: QuoteLine[];
};

const GAMES_FILTER: Array<[GamePrefix | "ALL", string]> = [
  ["ALL", "All Games"],
  ["MTG", "Magic"],
  ["PKMN", "Pokémon"],
  ["RB", "Riftbound"],
  ["LOR", "Lorcana"],
  ["OP", "One Piece"],
];

function clean(value: string | null | undefined, fallback = ""): string {
  if (value == null || value === "null") return fallback;
  return value;
}

function lineOffer(line: QuoteLine): number {
  return (line.linePayout ?? "cash") === "credit" ? line.creditEach : line.cashEach;
}

export function QuotesPanel({
  onOpen,
  onViewInventory,
}: {
  onOpen?: (quote: SavedQuote) => void;
  onViewInventory?: () => void;
}) {
  const [quotes, setQuotes] = useState<SavedQuote[]>([]);
  const [filter, setFilter] = useState<QuoteStatus | "All">("All");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [workspace, setWorkspace] = useState<SavedQuote | null>(null);

  async function load() {
    const response = await fetch("/api/quotes");
    const json = (await response.json()) as { quotes?: SavedQuote[]; error?: string };
    if (!response.ok) throw new Error(json.error ?? "Could not load quotes");
    setQuotes(json.quotes ?? []);
  }

  useEffect(() => {
    load()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load quotes"))
      .finally(() => setLoading(false));
  }, []);

  async function createQuote() {
    const response = await fetch("/api/quotes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerName: "", customerEmail: "", customerPhone: "", staffNotes: "", payoutMode: "cash", lines: [] }),
    });
    const json = (await response.json()) as { quote?: SavedQuote; error?: string };
    if (!response.ok || !json.quote) throw new Error(json.error ?? "Could not create quote");
    setWorkspace(json.quote);
    await load();
  }

  async function setStatus(id: string, status: QuoteStatus) {
    const response = await fetch(`/api/quotes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (response.ok) await load();
  }

  if (workspace) {
    return (
      <QuoteWorkspace
        quote={workspace}
        onBack={() => {
          setWorkspace(null);
          load().catch(() => undefined);
        }}
        onChange={setWorkspace}
        onViewInventory={onViewInventory}
      />
    );
  }

  const visible = quotes.filter((quote) => {
    if (filter !== "All" && quote.status !== filter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${quote.id} ${quote.customerName} ${quote.customerEmail}`.toLowerCase().includes(q);
  });

  return (
    <section className="panel">
      <div className="quote-head">
        <h2>Quotes</h2>
        <button className="btn" onClick={() => createQuote().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not create quote"))}>
          + Quote
        </button>
      </div>
      <input className="search-field" style={{ marginBottom: 12 }} placeholder="Search quote ID or customer" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="chip-row" style={{ marginBottom: 12 }}>
        {(["All", ...QUOTE_STATUSES] as Array<QuoteStatus | "All">).map((status) => (
          <button key={status} className={`chip ${filter === status ? "active" : ""}`} onClick={() => setFilter(status)}>
            {status}
          </button>
        ))}
      </div>
      {error ? <p className="bad-text">{error}</p> : null}
      {loading ? <p className="muted">Loading quotes…</p> : null}
      {!loading && visible.length === 0 ? <p className="muted">No quotes in this view.</p> : null}
      {visible.map((quote) => (
        <div className="card-row" key={quote.id}>
          <div>
            <strong>{quote.id}</strong>
            <div className="muted">
              {[quote.status, clean(quote.customerName) || "Walk-in", new Date(quote.updatedAt).toLocaleDateString()].join(" · ")}
            </div>
            {quoteIsAging(quote.createdAt, quote.status) ? <span className="badge warn">Aging · older than 7 days</span> : null}
          </div>
          <div className="chip-row">
            <button className="btn secondary" onClick={() => setWorkspace(quote)}>Open</button>
            {onOpen ? <button className="btn secondary" onClick={() => onOpen(quote)}>Counter</button> : null}
            {quote.status !== "Declined" ? (
              <button className="btn secondary" onClick={() => setStatus(quote.id, "Declined")}>Decline</button>
            ) : (
              <button className="btn secondary" onClick={() => setStatus(quote.id, "Draft")}>Reopen</button>
            )}
            <a className="btn secondary" href={`/quote/${quote.id}`}>Customer view</a>
          </div>
          <div className="money">{formatMoney(quote.lines.reduce((sum, line) => sum + line.cashEach * line.qty, 0))}</div>
        </div>
      ))}
    </section>
  );
}

function QuoteWorkspace({
  quote,
  onBack,
  onChange,
  onViewInventory,
}: {
  quote: SavedQuote;
  onBack: () => void;
  onChange: (quote: SavedQuote) => void;
  onViewInventory?: () => void;
}) {
  const [customerName, setCustomerName] = useState(clean(quote.customerName));
  const [customerEmail, setCustomerEmail] = useState(clean(quote.customerEmail));
  const [customerPhone, setCustomerPhone] = useState(clean(quote.customerPhone));
  const [staffNotes, setStaffNotes] = useState(clean(quote.staffNotes));
  const [lines, setLines] = useState<QuoteLine[]>(quote.lines.map((line) => ({ ...line, accepted: line.accepted !== false, linePayout: line.linePayout ?? quote.payoutMode })));
  const [status, setStatus] = useState<QuoteStatus>(quote.status);
  const [view, setView] = useState<"list" | "grid">("list");
  const [query, setQuery] = useState("");
  const [game, setGame] = useState<GamePrefix | "ALL">("ALL");
  const [hits, setHits] = useState<CardVariant[]>([]);
  const [searchNote, setSearchNote] = useState("");
  const [openPrinting, setOpenPrinting] = useState<PrintingGroup | null>(null);
  const [csv, setCsv] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<BuyRecord | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const handle = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}&game=${encodeURIComponent(game)}`)
        .then((response) => response.json())
        .then((json: { variants?: CardVariant[]; note?: string }) => {
          setHits(json.variants ?? []);
          setSearchNote(json.note ?? "");
        })
        .catch(() => setSearchNote("Search failed"));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [query, game]);

  const selected = selectedQuoteLines(lines);
  const cashLines = selected.filter((line) => (line.linePayout ?? "cash") === "cash");
  const creditLines = selected.filter((line) => (line.linePayout ?? "cash") === "credit");
  const cashTotal = roundMoney(cashLines.reduce((sum, line) => sum + line.cashEach * line.qty, 0));
  const creditTotal = roundMoney(creditLines.reduce((sum, line) => sum + line.creditEach * line.qty, 0));
  const marketTotal = roundMoney(selected.reduce((sum, line) => sum + line.market * line.qty, 0));
  const grandTotal = roundMoney(cashTotal + creditTotal);
  const agreementRequired = cashAgreementRequired("cash", cashTotal);

  async function save(nextStatus: QuoteStatus = status, nextLines = lines) {
    const response = await fetch("/api/quotes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: quote.id,
        customerName,
        customerEmail,
        customerPhone,
        staffNotes,
        payoutMode: cashTotal >= creditTotal ? "cash" : "credit",
        lines: nextLines,
      }),
    });
    const json = (await response.json()) as { quote?: SavedQuote; error?: string };
    if (!response.ok || !json.quote) throw new Error(json.error ?? "Could not save quote");
    if (nextStatus !== json.quote.status) {
      await fetch(`/api/quotes/${quote.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
    }
    const saved = { ...json.quote, status: nextStatus, lines: nextLines };
    onChange(saved);
    setStatus(nextStatus);
    setNotice(`Saved ${quote.id}`);
    return saved;
  }

  function addVariant(variant: CardVariant, condition: Condition = "NM", qty = 1, hotlist = false, paidEach?: number, linePayout: PayoutMode = "cash") {
    const cash = priceSingle({ prefix: variant.prefix, market: variant.market, condition, payout: "cash", hotlist, newSet: Boolean(variant.newSet) });
    const credit = priceSingle({ prefix: variant.prefix, market: variant.market, condition, payout: "credit", hotlist, newSet: Boolean(variant.newSet) });
    const cap = copyCapForMarket(variant.market);
    setLines((current) => [
      ...current,
      {
        id: `${variant.id}-${condition}-${Date.now()}`,
        kind: "single",
        variantId: variant.id,
        title: `${variant.name} · ${variant.setName} #${variant.number}`,
        prefix: variant.prefix,
        finish: variant.finish,
        condition,
        qty,
        market: variant.market,
        hotlist,
        newSet: Boolean(variant.newSet),
        cashEach: linePayout === "cash" && paidEach != null ? paidEach : cash.offer,
        creditEach: linePayout === "credit" && paidEach != null ? paidEach : credit.offer,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        priceEdited: paidEach != null && roundMoney(paidEach) !== roundMoney(linePayout === "credit" ? credit.offer : cash.offer),
        bulk: cash.bulk,
        paused: cash.paused,
        ownerApproval: variant.market > 250,
        cap,
        capUsed: qty,
        name: variant.name,
        setName: variant.setName,
        setCode: variant.setCode,
        number: variant.number,
        imageUrl: variant.imageUrl,
        imageTcgId: variant.imageTcgId,
        scryfallId: variant.scryfallId,
        accepted: true,
        linePayout,
      },
    ]);
    setOpenPrinting(null);
  }

  async function refreshPrices() {
    const next = [...lines];
    for (let index = 0; index < next.length; index += 1) {
      const line = next[index]!;
      if (line.kind !== "single" || !line.name || !line.condition || !line.prefix) continue;
      const response = await fetch(`/api/search?q=${encodeURIComponent(line.name)}&game=${encodeURIComponent(line.prefix)}`);
      const json = (await response.json()) as { variants?: CardVariant[] };
      const match = json.variants?.find((variant) => variant.id === line.variantId);
      if (!match) continue;
      const cash = priceSingle({ prefix: line.prefix, market: match.market, condition: line.condition, payout: "cash", hotlist: line.hotlist, newSet: line.newSet });
      const credit = priceSingle({ prefix: line.prefix, market: match.market, condition: line.condition, payout: "credit", hotlist: line.hotlist, newSet: line.newSet });
      next[index] = {
        ...line,
        market: match.market,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        cashEach: line.priceEdited ? line.cashEach : cash.offer,
        creditEach: line.priceEdited ? line.creditEach : credit.offer,
      };
    }
    setLines(next);
    setNotice("Prices refreshed from JustTCG.");
  }

  async function importCsv() {
    const parsed = parseQuoteCsv(csv);
    if (parsed.errors.length) {
      setNotice(parsed.errors.join(" "));
      return;
    }
    for (const row of parsed.rows) {
      const response = await fetch(`/api/search?q=${encodeURIComponent(row.name)}&game=ALL`);
      const json = (await response.json()) as { variants?: CardVariant[] };
      const match = (json.variants ?? []).find((variant) => {
        const setOk = !row.setName || variant.setName.toLowerCase().includes(row.setName.toLowerCase());
        const finishOk = !row.finish || variant.finish.toLowerCase() === row.finish.toLowerCase();
        return variant.name.toLowerCase() === row.name.toLowerCase() && setOk && finishOk;
      }) ?? json.variants?.[0];
      if (!match) continue;
      const condition = CONDITIONS.includes(row.condition as Condition) ? (row.condition as Condition) : "NM";
      addVariant(match, condition, row.qty);
    }
    setNotice(`Imported ${parsed.rows.length} CSV rows.`);
  }

  async function acceptSelected() {
    const chosen = selectedQuoteLines(lines);
    if (!chosen.length) return;
    setBusy(true);
    setNotice("");
    try {
      await save("Draft");
      const payoutMode: PayoutMode = cashTotal >= creditTotal ? "cash" : "credit";
      const payload = {
        payoutMode,
        customer: { name: customerName, email: customerEmail, phone: customerPhone, under18: false },
        lines: chosen,
        sourceType: "quote" as const,
        sourceQuoteNumber: quote.id,
        idempotencyKey: crypto.randomUUID(),
      };
      let response = await fetch("/api/buys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      let json = (await response.json()) as { buy?: BuyRecord; error?: string; pinRequired?: boolean };
      if (json.pinRequired) {
        const pin = window.prompt("Owner override PIN");
        if (!pin) throw new Error(json.error ?? "Owner PIN required");
        response = await fetch("/api/buys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload, overridePin: pin }) });
        json = (await response.json()) as { buy?: BuyRecord; error?: string };
      }
      if (!response.ok || !json.buy) throw new Error(json.error ?? "Could not accept the quote.");
      const remaining = remainingQuoteLines(lines);
      await save(remaining.length ? "Draft" : "Accepted", remaining);
      setLines(remaining);
      setDone(json.buy);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Accept failed");
    } finally {
      setBusy(false);
    }
  }

  const groups = useMemo(() => groupPrintings(hits), [hits]);

  return (
    <section className="panel quote-workspace">
      <div className="quote-head">
        <button className="btn secondary" onClick={onBack}>← Back to Quotes</button>
        <div className="chip-row">
          <strong>{quote.id}</strong>
          <span className="badge">{status.toUpperCase()}</span>
        </div>
      </div>
      {notice ? <p className="muted">{notice}</p> : null}
      <div className="quote-meta-grid">
        <input className="field" placeholder="Customer name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
        <input className="field" placeholder="Email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} />
        <input className="field" placeholder="Phone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
        <input className="field" placeholder="Internal notes about this quote..." value={staffNotes} onChange={(e) => setStaffNotes(e.target.value)} />
      </div>

      <div className="chip-row" style={{ marginTop: 12 }}>
        <select className="field" value={game} onChange={(e) => setGame(e.target.value as GamePrefix | "ALL")}>
          {GAMES_FILTER.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <input className="search-field" placeholder="Search cards inside this quote" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {searchNote && query.trim().length >= 2 ? <p className="muted">{searchNote}</p> : null}
      <div className="quote-search-hits">
        {groups.slice(0, 8).map((group) => {
          const finish = defaultFinish(group);
          return (
            <div className="card-row" key={group.key}>
              <div className="quote-line-main">
                <CardImage src={cardImageSrc(group)} alt={group.name} />
                <div>
                  <strong>{group.name}</strong>
                  <div className="muted">{group.setName} #{group.number || "—"} · {formatMoney(finish.market)}</div>
                </div>
              </div>
              <div className="chip-row">
                <button className="btn" onClick={() => addVariant(finish)}>+ Add</button>
                <button className="btn secondary" onClick={() => setOpenPrinting(group)}>Finish / condition</button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="chip-row" style={{ marginTop: 12 }}>
        <button className={`chip ${view === "list" ? "active" : ""}`} onClick={() => setView("list")}>List</button>
        <button className={`chip ${view === "grid" ? "active" : ""}`} onClick={() => setView("grid")}>Grid</button>
        <select className="field" defaultValue="" onChange={(e) => {
          const condition = e.target.value as Condition;
          if (!condition) return;
          setLines(lines.map((line) => {
            if (line.kind !== "single" || !line.prefix) return line;
            const cash = priceSingle({ prefix: line.prefix, market: line.market, condition, payout: "cash", hotlist: line.hotlist, newSet: line.newSet });
            const credit = priceSingle({ prefix: line.prefix, market: line.market, condition, payout: "credit", hotlist: line.hotlist, newSet: line.newSet });
            return { ...line, condition, cashEach: cash.offer, creditEach: credit.offer, scaleCashEach: cash.offer, scaleCreditEach: credit.offer, priceEdited: false };
          }));
        }}>
          <option value="">Set all conditions</option>
          {CONDITIONS.map((condition) => <option key={condition} value={condition}>{condition}</option>)}
        </select>
        <button className="chip" onClick={() => setLines(lines.map((line) => ({ ...line, linePayout: "cash" })))}>All Cash</button>
        <button className="chip" onClick={() => setLines(lines.map((line) => ({ ...line, linePayout: "credit" })))}>All Credit</button>
        <button className="chip" onClick={() => setLines(lines.map((line) => ({ ...line, accepted: true })))}>Select All</button>
        <button className="chip" onClick={() => setLines(lines.map((line) => ({ ...line, accepted: false })))}>Select None</button>
        <button className="chip" onClick={() => refreshPrices().catch(() => setNotice("Could not refresh prices"))}>Refresh Prices</button>
      </div>

      <div className={view === "grid" ? "quote-grid" : "quote-list"}>
        {lines.map((line) => {
          const payout = line.linePayout ?? "cash";
          const scale = payout === "cash" ? (line.scaleCashEach ?? line.cashEach) : (line.scaleCreditEach ?? line.creditEach);
          return (
            <article className={view === "grid" ? "panel quote-grid-card" : "quote-list-row"} key={line.id}>
              <label className="quote-check">
                <input type="checkbox" checked={line.accepted !== false} onChange={(e) => setLines(lines.map((item) => item.id === line.id ? { ...item, accepted: e.target.checked } : item))} />
              </label>
              {line.name && line.prefix ? (
                <CardImage src={cardImageSrc({ prefix: line.prefix, name: line.name, setName: line.setName ?? "", setCode: line.setCode ?? "", number: line.number ?? "", imageUrl: line.imageUrl, imageTcgId: line.imageTcgId, scryfallId: line.scryfallId })} alt={line.name} />
              ) : <span />}
              <div>
                <strong>{line.name ?? line.title}</strong>
                <div className="muted">{line.setName} #{line.number || "—"} · {line.prefix ? GAMES[line.prefix].name : ""}</div>
                <div className="quote-line-controls">
                  <select className="field" value={line.condition ?? "NM"} onChange={(e) => {
                    const condition = e.target.value as Condition;
                    if (!line.prefix) return;
                    const cash = priceSingle({ prefix: line.prefix, market: line.market, condition, payout: "cash", hotlist: line.hotlist, newSet: line.newSet });
                    const credit = priceSingle({ prefix: line.prefix, market: line.market, condition, payout: "credit", hotlist: line.hotlist, newSet: line.newSet });
                    setLines(lines.map((item) => item.id === line.id ? { ...item, condition, cashEach: cash.offer, creditEach: credit.offer, scaleCashEach: cash.offer, scaleCreditEach: credit.offer, priceEdited: false } : item));
                  }}>
                    {CONDITIONS.map((condition) => <option key={condition} value={condition}>{condition}</option>)}
                  </select>
                  <button className="chip" title="Toggle finish and reprice" onClick={() => {
                    const nextFinish = /foil/i.test(line.finish ?? "") && !/non/i.test(line.finish ?? "") ? "Normal" : "Foil";
                    if (!line.name) return;
                    fetch(`/api/search?q=${encodeURIComponent(line.name)}&game=${encodeURIComponent(line.prefix ?? "ALL")}`)
                      .then((response) => response.json())
                      .then((json: { variants?: CardVariant[] }) => {
                        const match = (json.variants ?? []).find((variant) =>
                          variant.name === line.name &&
                          variant.setName === line.setName &&
                          variant.number === line.number &&
                          variant.finish.toLowerCase() === nextFinish.toLowerCase(),
                        );
                        if (!match || !line.condition || !line.prefix) {
                          setNotice(`No ${nextFinish} printing or price for ${line.name}.`);
                          return;
                        }
                        const cash = priceSingle({ prefix: line.prefix, market: match.market, condition: line.condition, payout: "cash", hotlist: line.hotlist, newSet: Boolean(match.newSet) });
                        const credit = priceSingle({ prefix: line.prefix, market: match.market, condition: line.condition, payout: "credit", hotlist: line.hotlist, newSet: Boolean(match.newSet) });
                        setLines((current) => current.map((item) => item.id === line.id ? {
                          ...item,
                          variantId: match.id,
                          finish: match.finish,
                          market: match.market,
                          cashEach: cash.offer,
                          creditEach: credit.offer,
                          scaleCashEach: cash.offer,
                          scaleCreditEach: credit.offer,
                          priceEdited: false,
                        } : item));
                      })
                      .catch(() => setNotice("Could not reprice that finish."));
                  }}>
                    {line.prefix && line.finish ? finishLabel(line.prefix, line.finish) : line.finish || "Finish"}
                  </button>
                  <div className="stepper">
                    <button type="button" onClick={() => setLines(lines.map((item) => item.id === line.id ? { ...item, qty: Math.max(1, item.qty - 1) } : item))}>−</button>
                    <span>{line.qty}</span>
                    <button type="button" onClick={() => setLines(lines.map((item) => item.id === line.id ? { ...item, qty: item.qty + 1 } : item))}>+</button>
                  </div>
                  <button className={`chip ${payout === "cash" ? "active" : ""}`} onClick={() => setLines(lines.map((item) => item.id === line.id ? { ...item, linePayout: "cash" } : item))}>$</button>
                  <button className={`chip ${payout === "credit" ? "active" : ""}`} onClick={() => setLines(lines.map((item) => item.id === line.id ? { ...item, linePayout: "credit" } : item))}>CR</button>
                  <input className="price-input" type="number" step="0.01" value={lineOffer(line)} onChange={(e) => setLines(lines.map((item) => item.id === line.id ? setLineUnit(item, payout, Number(e.target.value)) : item))} />
                  {line.priceEdited ? <span className="was-now"><s>{formatMoney(scale)}</s><strong>{formatMoney(lineOffer(line))}</strong></span> : null}
                  {line.priceEdited ? <button className="btn secondary" onClick={() => setLines(lines.map((item) => item.id === line.id ? resetLinePrice(item) : item))}>Reset</button> : null}
                  <button className="chip" onClick={() => setLines(lines.map((item) => item.id === line.id ? roundLineTotal(item, payout, "down") : item))}>Round $</button>
                  <button className="icon-btn" aria-label={`Remove ${line.title}`} onClick={() => setLines(lines.filter((item) => item.id !== line.id))}>✕</button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="quote-sticky-bar">
        <span>{selected.length} of {lines.length} cards selected</span>
        <span>Market {formatMoney(marketTotal)}</span>
        <span className="cash-text">Cash {formatMoney(cashTotal)} ({cashLines.length})</span>
        <span className="credit-text">Credit {formatMoney(creditTotal)} ({creditLines.length})</span>
        <span>Grand {formatMoney(grandTotal)}</span>
        <button className="btn complete-btn" disabled={!selected.length || busy} onClick={() => acceptSelected()}>
          {busy ? "Accepting…" : "Accept Selected"}
        </button>
      </div>
      {agreementRequired ? <p className="warn-text">Cash payout over $200: a Purchase Agreement will generate after intake. Store credit is exempt.</p> : null}

      <div className="chip-row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => save().catch((err: unknown) => setNotice(err instanceof Error ? err.message : "Save failed"))}>Save Quote</button>
        <button className="btn secondary" onClick={() => printIsolated("quote")}>Print</button>
        <a className="btn secondary" href={`/quote/${quote.id}`}>Customer View</a>
        <button className="btn secondary" onClick={() => {
          const summary = lines.map((line) => `${line.name ?? line.title} ${line.condition ?? ""} x${line.qty}`).join("%0D%0A");
          window.location.href = `mailto:${customerEmail}?subject=${encodeURIComponent(`Clockwork quote ${quote.id}`)}&body=${summary}`;
        }}>Email Quote</button>
        {status === "Draft" ? (
          <button className="btn secondary" onClick={async () => {
            if (!window.confirm("Delete this draft quote?")) return;
            await fetch(`/api/quotes/${quote.id}`, { method: "DELETE" });
            onBack();
          }}>Delete</button>
        ) : null}
      </div>
      <textarea className="field" style={{ marginTop: 8, minHeight: 72 }} placeholder="Import CSV: name,set,condition,qty,finish" value={csv} onChange={(e) => setCsv(e.target.value)} />
      <button className="btn secondary" style={{ marginTop: 8 }} onClick={() => importCsv().catch(() => setNotice("CSV import failed"))}>Import CSV</button>

      {status === "Accepted" ? (
        <div className="chip-row" style={{ marginTop: 12 }}>
          <button className="btn secondary" onClick={() => printIsolated("quote")}>Print Receipt / Quote</button>
          <button className="btn secondary" onClick={() => openDymoPdf({ quoteId: quote.id })}>Print DYMO Labels</button>
          <button className="btn secondary" onClick={() => onViewInventory?.()}>View Items in Inventory</button>
        </div>
      ) : null}

      {done ? (
        <div className="modal-backdrop" onClick={() => setDone(null)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h2>Intake complete</h2>
            <p>{done.id} · {formatMoney(done.payoutTotal)}</p>
            <p className={done.shopify?.status === "synced" ? "good-text" : "warn-text"}>
              {done.shopify?.status === "synced"
                ? `${done.shopify.products?.filter((product) => product.productId && !product.error).length ?? 0}/${done.lines.length} synced to Shopify POS`
                : done.shopify?.status === "skipped"
                  ? (done.shopify?.error?.includes("Dry Run") ? "Dry Run ON — Shopify push skipped" : "Shopify push skipped")
                  : `Shopify sync failed: ${done.shopify?.error ?? "retry from Buy History"}`}
            </p>
            <div className="chip-row">
              <button className="btn" onClick={() => openDymoPdf({ buyId: done.id })}>Print DYMO Labels</button>
              <button className="btn secondary" onClick={() => onViewInventory?.()}>View in Inventory</button>
              {done.agreementRequired ? <a className="btn secondary" href={`/agreement/${done.id}`}>Open Agreement</a> : null}
              <button className="btn secondary" onClick={() => { setDone(null); onBack(); }}>Back to Quotes</button>
            </div>
          </div>
        </div>
      ) : null}

      <PrintPortal>
        <section className="print-quote">
          <h1>Clockwork Gaming</h1>
          <p>{quote.id} · {customerName || "Walk-in"} · {new Date().toLocaleDateString()}</p>
          <table className="print-table">
            <thead><tr><th>Card</th><th>Finish</th><th>Cond</th><th className="num">Qty</th><th className="num">Cash</th><th className="num">Credit</th></tr></thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.name ?? line.title} · {line.setName} #{line.number}</td>
                  <td>{line.finish}</td>
                  <td>{line.condition}</td>
                  <td className="num">{line.qty}</td>
                  <td className="num">{formatMoney(line.cashEach * line.qty)}</td>
                  <td className="num">{formatMoney(line.creditEach * line.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>Cash {formatMoney(lines.reduce((sum, line) => sum + line.cashEach * line.qty, 0))} · Store credit {formatMoney(lines.reduce((sum, line) => sum + line.creditEach * line.qty, 0))}</p>
          {lines.reduce((sum, line) => sum + line.cashEach * line.qty, 0) > 200 ? <p>Cash payout over $200. Customer signature: ____________________ &nbsp; Date: __________</p> : null}
        </section>
      </PrintPortal>

      {openPrinting ? (
        <PrintingModal
          group={openPrinting}
          payout="cash"
          inventory={{}}
          quoteQty={() => 0}
          newSetPause={false}
          mode="counter"
          onClose={() => setOpenPrinting(null)}
          onAdd={(variant, condition, qty, hotlist, paidEach, linePayout) => addVariant(variant, condition, qty, hotlist, paidEach, linePayout)}
          onLogPurchase={(input) => addVariant(input.variant, input.condition, input.qty, input.hotlist, input.paidEach, input.payout)}
        />
      ) : null}
    </section>
  );
}
