"use client";

import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { formatMoney } from "@/lib/money";
type BuylistItem = {
  id: string;
  prefix: GamePrefix;
  name: string;
  setName: string;
  number: string;
  finish: string;
  market: number;
  cashOffer: number;
  creditOffer: number;
  addedAt: string;
};
import { GAME_PREFIXES, GAMES, type GamePrefix } from "@/lib/types";

export function BuylistPanel() {
  const [items, setItems] = useState<BuylistItem[]>([]);
  const [publicEnabled, setPublicEnabled] = useState(false);
  const [game, setGame] = useState<GamePrefix | "ALL">("ALL");
  const [sort, setSort] = useState<"name" | "price" | "recent">("recent");
  const [qr, setQr] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [note, setNote] = useState("");

  async function load() {
    const response = await fetch("/api/buylist");
    const json = (await response.json()) as { items?: BuylistItem[]; publicEnabled?: boolean };
    setItems(json.items ?? []);
    setPublicEnabled(Boolean(json.publicEnabled));
  }

  useEffect(() => {
    load().catch(() => setNote("Could not load the buylist."));
  }, []);

  async function act(action: string, extra?: Record<string, unknown>) {
    setNote("");
    const response = await fetch("/api/buylist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    });
    const json = (await response.json()) as { items?: BuylistItem[]; publicEnabled?: boolean; error?: string };
    if (!response.ok) {
      setNote(json.error ?? "Buylist update failed");
      return;
    }
    setItems(json.items ?? []);
    setPublicEnabled(Boolean(json.publicEnabled));
  }

  async function printQr() {
    const url = `${window.location.origin}/buylist`;
    setQr(await QRCode.toDataURL(url, { margin: 1, width: 280 }));
    setShowQr(true);
  }

  const visible = useMemo(() => {
    const filtered = items.filter((item) => game === "ALL" || item.prefix === game);
    return [...filtered].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "price") return b.market - a.market;
      return b.addedAt.localeCompare(a.addedAt);
    });
  }, [items, game, sort]);

  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>Buylist</h2>
      <div className="chip-row" style={{ marginBottom: 12 }}>
        <button className={`chip ${game === "ALL" ? "active" : ""}`} onClick={() => setGame("ALL")}>All</button>
        {GAME_PREFIXES.map((prefix) => (
          <button key={prefix} className={`chip ${game === prefix ? "active" : ""}`} onClick={() => setGame(prefix)}>
            {GAMES[prefix].name}
          </button>
        ))}
      </div>
      <div className="chip-row" style={{ marginBottom: 12 }}>
        <button className={`chip ${sort === "name" ? "active" : ""}`} onClick={() => setSort("name")}>Name</button>
        <button className={`chip ${sort === "price" ? "active" : ""}`} onClick={() => setSort("price")}>Price</button>
        <button className={`chip ${sort === "recent" ? "active" : ""}`} onClick={() => setSort("recent")}>Recently Added</button>
      </div>
      <div className="chip-row" style={{ marginBottom: 12 }}>
        <button className="btn" onClick={() => act("auto")}>Auto-Populate</button>
        <button className="btn secondary" onClick={() => act("suggest")}>Suggest</button>
        <button className="btn secondary" onClick={() => act("recalculate")}>Recalculate</button>
        <button className="btn secondary" onClick={() => act("clear")}>Clear</button>
        <button className="btn secondary" onClick={printQr}>Print Counter QR Code</button>
      </div>
      <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 44 }}>
        <input
          type="checkbox"
          checked={publicEnabled}
          onChange={(event) => act("public", { enabled: event.target.checked })}
        />
        Enable Public Buylist Page
      </label>
      {note ? <p className="warn-text">{note}</p> : null}
      {visible.map((item) => (
        <div className="card-row" key={item.id}>
          <div>
            <strong>{item.name}</strong>
            <div className="muted">{GAMES[item.prefix].name} · {item.setName} #{item.number || "—"} · {item.finish}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="money">Cash {formatMoney(item.cashOffer)}</div>
            <div className="money">Credit {formatMoney(item.creditOffer)}</div>
          </div>
        </div>
      ))}
      {showQr ? (
        <div className="panel" style={{ marginTop: 12 }}>
          <strong>Counter QR code</strong>
          <p className="muted">{typeof window !== "undefined" ? `${window.location.origin}/buylist` : "/buylist"}</p>
          {qr ? <img src={qr} alt="Buylist QR code" width={280} height={280} /> : null}
          <button className="btn" onClick={() => window.print()}>Print</button>
        </div>
      ) : null}
    </section>
  );
}
