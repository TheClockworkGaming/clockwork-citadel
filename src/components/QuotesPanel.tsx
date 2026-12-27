"use client";

import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/money";
import { quoteIsAging, QUOTE_STATUSES, type QuoteStatus } from "@/lib/quote-lifecycle";
type SavedQuote = {
  id: string;
  status: QuoteStatus;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  staffNotes: string;
  payoutMode: "cash" | "credit";
  lines: import("@/lib/types").QuoteLine[];
};

export function QuotesPanel({ onOpen }: { onOpen: (quote: SavedQuote) => void }) {
  const [quotes, setQuotes] = useState<SavedQuote[]>([]);
  const [filter, setFilter] = useState<QuoteStatus | "All">("All");
  const [error, setError] = useState("");

  async function load() {
    const response = await fetch("/api/quotes");
    const json = (await response.json()) as { quotes?: SavedQuote[]; error?: string };
    if (!response.ok) throw new Error(json.error ?? "Could not load quotes");
    setQuotes(json.quotes ?? []);
  }

  useEffect(() => {
    load().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load quotes"));
  }, []);

  async function setStatus(id: string, status: QuoteStatus) {
    const response = await fetch(`/api/quotes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (response.ok) await load();
  }

  const visible = quotes.filter((quote) => filter === "All" || quote.status === filter);

  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>Quotes</h2>
      <div className="chip-row" style={{ marginBottom: 12 }}>
        {(["All", ...QUOTE_STATUSES] as Array<QuoteStatus | "All">).map((status) => (
          <button key={status} className={`chip ${filter === status ? "active" : ""}`} onClick={() => setFilter(status)}>
            {status}
          </button>
        ))}
      </div>
      {error ? <p className="bad-text">{error}</p> : null}
      {visible.length === 0 ? <p className="muted">No quotes in this view.</p> : null}
      {visible.map((quote) => (
        <div className="card-row" key={quote.id}>
          <div>
            <strong>{quote.id}</strong>
            <div className="muted">
              {quote.status} · {quote.customerName || "Walk-in"} · {new Date(quote.updatedAt).toLocaleString()}
            </div>
            {quoteIsAging(quote.createdAt, quote.status) ? <span className="badge warn">Aging · older than 7 days</span> : null}
          </div>
          <div className="chip-row">
            <button className="btn secondary" onClick={() => onOpen(quote)}>Open</button>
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
