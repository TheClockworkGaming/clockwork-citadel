"use client";

import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/money";
import type { CardVariant } from "@/lib/types";

type Line = {
  name: string;
  prefix: string;
  category: string;
  qty: number;
  condition: string;
  finish: string;
  setName: string;
  number: string;
  barcode: string;
  cost: number;
  market: number;
};

type Order = { id: string; supplier: string; status: string; lines: Array<{ id: string; name: string; expected: number; received: number; cost: number }> };
type Session = { id: string; createdAt: string; supplier: string; poId: string; itemCount: number; totalCost: number; lines: Array<{ name: string; qty: number; cost: number }> };

export function ReceivingPanel() {
  const [view, setView] = useState<"receive" | "orders" | "history">("receive");
  const [game, setGame] = useState("MTG");
  const [category, setCategory] = useState("single");
  const [scan, setScan] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [supplier, setSupplier] = useState("");
  const [poId, setPoId] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [openSession, setOpenSession] = useState("");
  const [poName, setPoName] = useState("");
  const [poQty, setPoQty] = useState(1);
  const [poCost, setPoCost] = useState(0);
  const [note, setNote] = useState("");
  const [hits, setHits] = useState<CardVariant[]>([]);
  const [searching, setSearching] = useState(false);

  async function load() {
    const response = await fetch("/api/receiving");
    const json = (await response.json()) as { orders?: Order[]; sessions?: Session[] };
    setOrders(json.orders ?? []);
    setSessions(json.sessions ?? []);
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  useEffect(() => {
    const query = scan.trim();
    if (view !== "receive" || query.length < 2 || query.startsWith("CW-")) {
      setHits([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      fetch(`/api/search?q=${encodeURIComponent(query)}&game=${encodeURIComponent(game)}`, { signal: controller.signal })
        .then((response) => response.json())
        .then((json: { variants?: CardVariant[] }) => setHits(json.variants ?? []))
        .catch(() => {
          if (!controller.signal.aborted) setHits([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [scan, game, view]);

  function addLine(name: string, barcode = "", variant?: CardVariant) {
    setLines((current) => {
      const existing = current.find((line) => line.name === name && line.barcode === barcode && line.finish === (variant?.finish ?? "Normal"));
      if (existing) return current.map((line) => (line === existing ? { ...line, qty: line.qty + 1 } : line));
      return [...current, {
        name,
        prefix: variant?.prefix ?? game,
        category,
        qty: 1,
        condition: "NM",
        finish: variant?.finish ?? "Normal",
        setName: variant?.setName ?? "",
        number: variant?.number ?? "",
        barcode,
        cost: 0,
        market: variant?.market ?? 0,
      }];
    });
  }

  async function complete() {
    const response = await fetch("/api/receiving", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "receive", supplier, poId, receiveLines: lines }),
    });
    const json = (await response.json()) as { error?: string };
    if (!response.ok) {
      setNote(json.error ?? "Receive failed");
      return;
    }
    setLines([]);
    setNote("Receiving committed to inventory. Print DYMO labels from the Labels screen.");
    await load();
  }

  async function savePo(status: Order["status"], order?: Order) {
    await fetch("/api/receiving", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "po",
        id: order?.id,
        supplier: order?.supplier ?? supplier,
        status,
        lines: order?.lines ?? [{ id: "1", name: poName, expected: poQty, received: 0, cost: poCost }],
      }),
    });
    await load();
  }

  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>Receiving</h2>
      <div className="chip-row">
        <button className={`chip ${view === "receive" ? "active" : ""}`} onClick={() => setView("receive")}>Receive</button>
        <button className={`chip ${view === "orders" ? "active" : ""}`} onClick={() => setView("orders")}>Purchase Orders</button>
        <button className={`chip ${view === "history" ? "active" : ""}`} onClick={() => setView("history")}>History</button>
      </div>
      {view === "receive" ? (
        <div style={{ marginTop: 12 }}>
          <div className="chip-row">
            {["MTG", "PKMN", "OP", "RB", "LOR"].map((value) => (
              <button key={value} className={`chip ${game === value ? "active" : ""}`} onClick={() => setGame(value)}>{value}</button>
            ))}
          </div>
          <select className="field" style={{ marginTop: 8 }} value={category} onChange={(e) => setCategory(e.target.value)}>
            {["single", "sealed_box", "sealed_etb", "sealed_pack", "sealed_deck", "sealed_collection", "accessory", "supply", "game"].map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
          <input
            className="field"
            style={{ marginTop: 8 }}
            placeholder="Scan barcode or search card / sealed"
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && scan.trim()) {
                addLine(scan.trim(), scan.trim().startsWith("CW-") ? scan.trim() : "");
                setScan("");
                setHits([]);
              }
            }}
          />
          {searching ? <p className="muted">Searching…</p> : null}
          {!searching && scan.trim().length >= 2 && !scan.trim().startsWith("CW-") && hits.length === 0 ? (
            <p className="muted">No matching cards yet.</p>
          ) : null}
          {hits.slice(0, 8).map((variant) => (
            <button
              key={variant.id}
              className="card-row"
              style={{ width: "100%", textAlign: "left" }}
              onClick={() => {
                addLine(variant.name, "", variant);
                setScan("");
                setHits([]);
              }}
            >
              <span>{variant.name} · {variant.setName} #{variant.number} · {variant.finish}</span>
              <span className="money">{formatMoney(variant.market)}</span>
            </button>
          ))}
          <input className="field" style={{ marginTop: 8 }} placeholder="Supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
          <select className="field" style={{ marginTop: 8 }} value={poId} onChange={(e) => setPoId(e.target.value)}>
            <option value="">No purchase order</option>
            {orders.filter((order) => order.status === "Open" || order.status === "Receiving").map((order) => (
              <option key={order.id} value={order.id}>{order.id} · {order.supplier}</option>
            ))}
          </select>
          {lines.map((line) => (
            <div className="card-row" key={`${line.name}-${line.barcode}`}>
              <span>{line.name}</span>
              <span className="money">qty {line.qty}</span>
            </div>
          ))}
          <button className="btn" style={{ marginTop: 12 }} disabled={!lines.length} onClick={complete}>Complete receiving</button>
          {note ? <p className="muted">{note}</p> : null}
        </div>
      ) : null}
      {view === "orders" ? (
        <div style={{ marginTop: 12 }}>
          <input className="field" placeholder="Supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
          <input className="field" style={{ marginTop: 8 }} placeholder="Line item" value={poName} onChange={(e) => setPoName(e.target.value)} />
          <input className="field" style={{ marginTop: 8 }} type="number" value={poQty} onChange={(e) => setPoQty(Number(e.target.value) || 1)} />
          <input className="field" style={{ marginTop: 8 }} type="number" value={poCost} onChange={(e) => setPoCost(Number(e.target.value) || 0)} />
          <button className="btn" style={{ marginTop: 8 }} onClick={() => savePo("Draft")}>Create draft PO</button>
          {orders.map((order) => (
            <div className="card-row" key={order.id}>
              <div>
                <strong>{order.id}</strong>
                <div className="muted">{order.supplier} · {order.status}</div>
                {order.lines.map((line) => (
                  <div key={line.id} className="muted">{line.name}: {line.received}/{line.expected}</div>
                ))}
              </div>
              <div className="chip-row">
                {order.status === "Draft" ? <button className="btn secondary" onClick={() => savePo("Open", order)}>Open</button> : null}
                {order.status === "Open" ? <button className="btn secondary" onClick={() => { setPoId(order.id); setView("receive"); savePo("Receiving", order); }}>Receive</button> : null}
                {order.status !== "Cancelled" && order.status !== "Closed" ? <button className="btn secondary" onClick={() => savePo("Cancelled", order)}>Cancel</button> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {view === "history" ? (
        <div style={{ marginTop: 12 }}>
          {sessions.map((session) => (
            <div key={session.id}>
              <button className="card-row" style={{ width: "100%", background: "transparent", borderLeft: 0, borderRight: 0, borderTop: 0 }} onClick={() => setOpenSession(openSession === session.id ? "" : session.id)}>
                <span>{session.id} · {new Date(session.createdAt).toLocaleString()} · {session.supplier || session.poId || "No supplier"}</span>
                <span className="money">{session.itemCount} · {formatMoney(session.totalCost)}</span>
              </button>
              {openSession === session.id ? session.lines.map((line) => (
                <div className="muted" key={line.name}>{line.name} · qty {line.qty} · {formatMoney(line.cost)}</div>
              )) : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
