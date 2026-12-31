"use client";

import { useEffect, useMemo, useState } from "react";
import { CitadelEmblem } from "@/components/CitadelEmblem";
import { formatMoney } from "@/lib/money";
import { GAME_PREFIXES, GAMES, type GamePrefix } from "@/lib/types";

type PublicItem = {
  id: string;
  prefix: GamePrefix;
  name: string;
  setName: string;
  number: string;
  finish: string;
  cashOffer: number;
  creditOffer: number;
};

export default function PublicBuylistPage() {
  const [items, setItems] = useState<PublicItem[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [game, setGame] = useState<GamePrefix | "ALL">("ALL");
  const [query, setQuery] = useState("");

  useEffect(() => {
    fetch("/api/buylist?view=public")
      .then((response) => response.json())
      .then((json: { items?: PublicItem[]; publicEnabled?: boolean }) => {
        setItems(json.items ?? []);
        setEnabled(Boolean(json.publicEnabled));
      })
      .catch(() => setEnabled(false));
  }, []);

  const visible = useMemo(() => {
    return items.filter((item) => {
      if (game !== "ALL" && item.prefix !== game) return false;
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return `${item.name} ${item.setName} ${item.number}`.toLowerCase().includes(q);
    });
  }, [items, game, query]);

  return (
    <div className="citadel-shell">
      <header className="citadel-top">
        <div className="brand-lockup">
          <CitadelEmblem />
          <div className="brand-mark">
            <strong>THE CLOCKWORK</strong>
            <span>CITADEL</span>
          </div>
        </div>
      </header>
      <main className="secondary-screen">
        <section className="panel">
          <h1 style={{ marginTop: 0 }}>Clockwork Gaming buylist</h1>
          <p className="muted">Estimates only — final offer subject to in-person condition verification and store copy caps.</p>
          {!enabled ? <p className="warn-text">The public buylist is not enabled.</p> : null}
          <input className="field" placeholder="Search cards" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="chip-row" style={{ margin: "12px 0" }}>
            <button className={`chip ${game === "ALL" ? "active" : ""}`} onClick={() => setGame("ALL")}>All</button>
            {GAME_PREFIXES.map((prefix) => (
              <button key={prefix} className={`chip ${game === prefix ? "active" : ""}`} onClick={() => setGame(prefix)}>
                {GAMES[prefix].name}
              </button>
            ))}
          </div>
          {visible.map((item) => (
            <div className="card-row" key={item.id}>
              <div>
                <strong>{item.name}</strong>
                <div className="muted">{GAMES[item.prefix].name} · {item.setName} #{item.number || "—"} · {item.finish}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="money" style={{ color: "var(--cash-ink)" }}>Cash {formatMoney(item.cashOffer)}</div>
                <div className="money" style={{ color: "var(--credit-ink)" }}>Credit {formatMoney(item.creditOffer)}</div>
              </div>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
