"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { priceSingle } from "@/lib/buy-scale";
import { formatMoney, roundMoney } from "@/lib/money";
import { SAMPLE_VARIANTS } from "@/lib/sample-catalog";
import {
  CONDITIONS,
  GAME_PREFIXES,
  type CardVariant,
  type Condition,
  type GamePrefix,
  type PayoutMode,
} from "@/lib/types";

export default function EstimatePage() {
  const [game, setGame] = useState<GamePrefix | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [condition, setCondition] = useState<Condition>("NM");
  const [payout, setPayout] = useState<PayoutMode>("credit");
  const [picked, setPicked] = useState<CardVariant[]>([]);
  const [hits, setHits] = useState<CardVariant[] | null>(null);
  const [note, setNote] = useState("");

  const filtered = useMemo(() => {
    if (query.trim().length >= 2 && hits) return hits;
    const q = query.trim().toLowerCase();
    return SAMPLE_VARIANTS.filter((v) => {
      if (game !== "ALL" && v.prefix !== game) return false;
      if (!q) return true;
      return `${v.name} ${v.setName} ${v.finish}`.toLowerCase().includes(q);
    });
  }, [game, query, hits]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits(null);
      setNote("");
      return;
    }
    const handle = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}&game=${encodeURIComponent(game)}`)
        .then((response) => response.json())
        .then((json: { variants?: CardVariant[]; note?: string }) => {
          setHits(json.variants ?? []);
          setNote(json.note ?? "");
        })
        .catch(() => {
          setHits([]);
          setNote("Search failed.");
        });
    }, 300);
    return () => window.clearTimeout(handle);
  }, [query, game]);

  const total = roundMoney(
    picked.reduce((sum, variant) => {
      const offer = priceSingle({
        prefix: variant.prefix,
        market: variant.market,
        condition,
        payout,
      });
      return sum + offer.offer;
    }, 0),
  );

  return (
    <div className="citadel-shell">
      <header className="citadel-top">
        <div className="brand-mark">
          <strong>Clockwork Gaming</strong>
          <span>Trade-in estimate</span>
        </div>
        <Link className="badge" href="/">
          Staff counter
        </Link>
      </header>
      <main className="citadel-main" style={{ paddingBottom: 180 }}>
        <section className="panel">
          <h1 style={{ marginTop: 0 }}>See a sample cash or credit estimate</h1>
          <p className="muted">
            Search Magic, Pokemon, One Piece, Riftbound, and Lorcana. Real quotes are verified in-store at Clockwork
            Gaming, 357 Canton Road, Cumming, GA. Condition, authenticity, and copy caps are confirmed at the counter.
          </p>
          <div className="chip-row">
            <button className={`chip ${game === "ALL" ? "active" : ""}`} onClick={() => setGame("ALL")}>
              All games
            </button>
            {GAME_PREFIXES.map((prefix) => (
              <button key={prefix} className={`chip ${game === prefix ? "active" : ""}`} onClick={() => setGame(prefix)}>
                {prefix}
              </button>
            ))}
          </div>
          <input
            className="field"
            style={{ marginTop: 10 }}
            placeholder="Search a card name, e.g. Old Gnawbone"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {note ? <p className="muted">{note}</p> : null}
          <div className="chip-row" style={{ marginTop: 10 }}>
            {CONDITIONS.map((c) => (
              <button key={c} className={`chip ${condition === c ? "active" : ""}`} onClick={() => setCondition(c)}>
                {c}
              </button>
            ))}
            <button className={`chip ${payout === "cash" ? "active" : ""}`} onClick={() => setPayout("cash")}>
              Cash
            </button>
            <button className={`chip ${payout === "credit" ? "active" : ""}`} onClick={() => setPayout("credit")}>
              Store credit
            </button>
          </div>
        </section>

        <section className="panel estimate-dock" style={{ marginTop: 14 }}>
          <div className="quote-total">
            <span>
              Sample {payout === "cash" ? "cash" : "store credit"} estimate · {picked.length} card
              {picked.length === 1 ? "" : "s"}
            </span>
            <span className="money">{formatMoney(total)}</span>
          </div>
          {picked.length ? (
            <p className="muted">{picked.map((variant) => `${variant.name} (${variant.finish})`).join(" · ")}</p>
          ) : (
            <p className="muted">Add cards below to build a sample estimate.</p>
          )}
          <p className="muted">
            Disclaimer: this is a faux estimate only. Final offers are verified in person at Clockwork Gaming, 357 Canton
            Road, Cumming, GA 30040.
          </p>
        </section>

        <section className="panel" style={{ marginTop: 14 }}>
          {query.trim().length >= 2 && filtered.length === 0 ? (
            <p className="warn-text">No cards matched “{query.trim()}”.</p>
          ) : null}
          {filtered.map((variant) => {
            const offer = priceSingle({
              prefix: variant.prefix,
              market: variant.market,
              condition,
              payout,
            });
            const selected = picked.some((item) => item.id === variant.id);
            return (
              <div className="card-row" key={variant.id}>
                <div>
                  <strong>
                    {variant.prefix} · {variant.name}
                  </strong>
                  <div className="muted">
                    {variant.setName} #{variant.number} · {variant.finish} · market {formatMoney(variant.market)}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div className="money">{offer.bulk ? "Bulk bin" : formatMoney(offer.offer)}</div>
                  <button
                    className="btn secondary"
                    style={{ marginTop: 8 }}
                    onClick={() =>
                      setPicked(selected ? picked.filter((item) => item.id !== variant.id) : [...picked, variant])
                    }
                  >
                    {selected ? "Remove" : "Add"}
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      </main>
      {picked.length ? (
        <div className="estimate-fixed">
          <div className="chip-row">
            <button className={`chip ${payout === "cash" ? "active" : ""}`} onClick={() => setPayout("cash")}>
              Cash
            </button>
            <button className={`chip ${payout === "credit" ? "active" : ""}`} onClick={() => setPayout("credit")}>
              Store credit
            </button>
          </div>
          <div className="quote-total" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
            <span>
              {picked.length} card{picked.length === 1 ? "" : "s"} · {payout === "cash" ? "Cash" : "Credit"}
            </span>
            <span className="money">{formatMoney(total)}</span>
          </div>
          <span className="muted" style={{ fontSize: "0.85rem" }}>
            Faux estimate only. Final offers are verified in person at Clockwork Gaming, 357 Canton Road, Cumming, GA
            30040.
          </span>
        </div>
      ) : null}
    </div>
  );
}
