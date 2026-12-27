"use client";

import { useMemo, useState } from "react";
import { CardImage } from "@/components/CardImage";
import { copyCapForMarket, priceSingle } from "@/lib/buy-scale";
import { formatMoney } from "@/lib/money";
import { cardImageSrc, defaultFinish, finishLabel, type PrintingGroup } from "@/lib/printings";
import { CONDITIONS, type CardVariant, type Condition, type PayoutMode } from "@/lib/types";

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
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`${group.name} printing details`}>
      <div className="modal-card">
        <button className="btn secondary modal-close" onClick={onClose}>
          Close
        </button>
        <div className="modal-grid">
          <CardImage src={cardImageSrc(group, true)} alt={`${group.name} card image`} large />
          <div>
            <div className="badge">{group.prefix}</div>
            <h2 style={{ margin: "8px 0" }}>{group.name}</h2>
            <p className="muted">
              {group.setName} #{group.number || "—"}
            </p>
            <p className="muted">Market {formatMoney(variant.market)}</p>

            <div className="chip-row" style={{ marginTop: 12 }}>
              {[...group.finishes].sort((a, b) => Number(b.id === defaultFinish(group).id) - Number(a.id === defaultFinish(group).id)).map((finish) => (
                <button
                  key={finish.id}
                  className={`chip ${finish.id === variant.id ? "active" : ""}`}
                  onClick={() => setFinishId(finish.id)}
                >
                  {finishLabel(group.prefix, finish.finish)}
                </button>
              ))}
            </div>

            <div className="chip-row" style={{ marginTop: 10 }}>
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

            <div className="quote-total">
              <div>
                <div>Cash {cash.bulk ? "Bulk" : formatMoney(cash.offer)}</div>
                <div>Credit {credit.bulk ? "Bulk" : formatMoney(credit.offer)}</div>
              </div>
              <div className="money">{formatMoney((payout === "cash" ? cash.offer : credit.offer) * qty)}</div>
            </div>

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
                <label className="muted" style={{ display: "block", marginTop: 10 }}>
                  Quantity
                  <input
                    className="field"
                    type="number"
                    min={1}
                    max={Math.max(1, remaining)}
                    value={qty}
                    onChange={(e) => setQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                  />
                </label>
                <button
                  className="btn"
                  style={{ width: "100%", marginTop: 12 }}
                  disabled={remaining < 1}
                  onClick={() => onAdd(variant, condition, Math.min(qty, remaining), hotlist)}
                >
                  Add to Quote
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
