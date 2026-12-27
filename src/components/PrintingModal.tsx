"use client";

import { useEffect, useMemo, useState } from "react";
import { CardImage } from "@/components/CardImage";
import { copyCapForMarket, priceSingle } from "@/lib/buy-scale";
import { formatMoney } from "@/lib/money";
import { cardImageSrc, defaultFinish, finishLabel, type PrintingGroup } from "@/lib/printings";
import { CONDITIONS, GAMES, type CardVariant, type Condition, type PayoutMode } from "@/lib/types";

export function PrintingModal({
  group,
  payout,
  inventory,
  quoteQty,
  newSetPause,
  mode,
  onClose,
  onAdd,
}: {
  group: PrintingGroup;
  payout: PayoutMode;
  inventory: Record<string, number>;
  quoteQty: (variantId: string) => number;
  newSetPause: boolean;
  mode: "counter" | "estimate";
  onClose: () => void;
  onAdd: (variant: CardVariant, condition: Condition, qty: number, hotlist: boolean) => void;
}) {
  const initialFinish = defaultFinish(group);
  const [finishId, setFinishId] = useState(initialFinish.id);
  const [condition, setCondition] = useState<Condition>("NM");
  const [qty, setQty] = useState(1);
  const [hotlist, setHotlist] = useState(Boolean(initialFinish.hotlist));
  const variant = group.finishes.find((item) => item.id === finishId) ?? group.finishes[0];

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const cash = useMemo(() => {
    if (!variant) return null;
    return priceSingle({
      prefix: variant.prefix,
      market: variant.market,
      condition,
      payout: "cash",
      hotlist,
      newSet: Boolean(variant.newSet),
      newSetPause,
    });
  }, [variant, condition, hotlist, newSetPause]);

  const credit = useMemo(() => {
    if (!variant) return null;
    return priceSingle({
      prefix: variant.prefix,
      market: variant.market,
      condition,
      payout: "credit",
      hotlist,
      newSet: Boolean(variant.newSet),
      newSetPause,
    });
  }, [variant, condition, hotlist, newSetPause]);

  if (!variant || !cash || !credit) return null;

  const cap = copyCapForMarket(variant.market);
  const used = (inventory[variant.id] ?? 0) + quoteQty(variant.id);
  const remaining = Math.max(0, cap - used);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${group.name} printing details`}
      onClick={onClose}
    >
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close card details">
          ×
        </button>
        <div className="modal-grid">
          <CardImage src={cardImageSrc(group, true)} alt={`${group.name} card image`} large />
          <div>
            <h2>{group.name}</h2>
            <p className="muted">
              {group.setName} · #{group.number || "—"}
            </p>
            <span className="badge">{GAMES[group.prefix].name}</span>
            <p className="market-label">Market reference</p>
            <p className="money market-price">{formatMoney(variant.market)}</p>

            <p className="market-label">Finish</p>
            <div className="chip-row">
              {group.finishes.map((finish) => (
                <button
                  key={finish.id}
                  className={`chip ${finish.id === variant.id ? "active" : ""}`}
                  onClick={() => setFinishId(finish.id)}
                >
                  {finishLabel(group.prefix, finish.finish)}
                </button>
              ))}
            </div>

            <p className="market-label">Condition</p>
            <div className="chip-row">
              {CONDITIONS.map((value) => (
                <button
                  key={value}
                  className={`chip ${condition === value ? "active" : ""}`}
                  onClick={() => setCondition(value)}
                >
                  {value}
                </button>
              ))}
            </div>

            <p className="muted" style={{ marginTop: 12 }}>
              Cash {cash.bulk ? "Bulk" : formatMoney(cash.offer)} · Credit {credit.bulk ? "Bulk" : formatMoney(credit.offer)}
              {" · "}
              {payout === "cash" ? "Cash" : "Store credit"} line {formatMoney((payout === "cash" ? cash.offer : credit.offer) * qty)}
            </p>

            {mode === "counter" ? (
              <>
                <p className={`badge ${used >= cap ? "bad" : ""}`} style={{ marginTop: 10 }}>
                  {used}/{cap} copies · max {cap}x {variant.market >= 20 ? "at $20+" : "under $20"}
                </p>
                <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10 }}>
                  <input type="checkbox" checked={hotlist} onChange={(e) => setHotlist(e.target.checked)} />
                  Hotlist +5 pts
                </label>
                {variant.newSet ? <p className="muted">New set printing: −10 pts or pause from counter settings.</p> : null}
                <p className="market-label">Quantity</p>
                <div className="stepper">
                  <button type="button" aria-label="Decrease quantity" onClick={() => setQty((value) => Math.max(1, value - 1))}>
                    −
                  </button>
                  <span>{qty}</span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    onClick={() => setQty((value) => Math.min(Math.max(1, remaining), value + 1))}
                  >
                    +
                  </button>
                </div>
                <button
                  className="btn"
                  style={{ width: "100%", marginTop: 14 }}
                  disabled={remaining < 1}
                  onClick={() => onAdd(variant, condition, Math.min(qty, remaining), hotlist)}
                >
                  Add to quote
                </button>
              </>
            ) : (
              <button className="btn" style={{ width: "100%", marginTop: 12 }} onClick={() => onAdd(variant, condition, 1, false)}>
                Add to estimate
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
