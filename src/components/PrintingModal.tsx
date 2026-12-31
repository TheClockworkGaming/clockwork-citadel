"use client";

import { useEffect, useMemo, useState } from "react";
import { CardImage } from "@/components/CardImage";
import { copyCapForMarket, priceSingle } from "@/lib/buy-scale";
import { formatMoney, roundMoney } from "@/lib/money";
import { cardImageSrc, defaultFinish, finishLabel, type PrintingGroup } from "@/lib/printings";
import { CONDITIONS, GAMES, type CardVariant, type Condition, type PayoutMode } from "@/lib/types";

export type LogPurchaseInput = {
  variant: CardVariant;
  condition: Condition;
  qty: number;
  hotlist: boolean;
  payout: PayoutMode;
  paidEach: number;
  printLabel: boolean;
  syncShopify: boolean;
};

export function PrintingModal({
  group,
  payout,
  hotlistDefault = false,
  inventory,
  quoteQty,
  newSetPause,
  mode,
  onClose,
  onAdd,
  onLogPurchase,
  onStartQuote,
  onStep,
  busy = false,
}: {
  group: PrintingGroup;
  payout: PayoutMode;
  hotlistDefault?: boolean;
  inventory: Record<string, number>;
  quoteQty: (variantId: string) => number;
  newSetPause: boolean;
  mode: "counter" | "estimate";
  onClose: () => void;
  onAdd: (variant: CardVariant, condition: Condition, qty: number, hotlist: boolean, paidEach?: number, linePayout?: PayoutMode) => void;
  onLogPurchase?: (input: LogPurchaseInput) => void;
  onStartQuote?: (input: LogPurchaseInput) => void;
  onStep?: (direction: -1 | 1) => void;
  busy?: boolean;
}) {
  const initialFinish = defaultFinish(group);
  const [finishId, setFinishId] = useState(initialFinish.id);
  const [condition, setCondition] = useState<Condition>("NM");
  const [qty, setQty] = useState(1);
  const [hotlist, setHotlist] = useState(Boolean(initialFinish.hotlist) || hotlistDefault);
  const [linePayout, setLinePayout] = useState<PayoutMode>(payout);
  const [paidEach, setPaidEach] = useState<number | null>(null);
  const [printLabel, setPrintLabel] = useState(true);
  const [syncShopify, setSyncShopify] = useState(true);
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

  useEffect(() => {
    setPaidEach(null);
  }, [finishId, condition, linePayout, hotlist]);

  if (!variant || !cash || !credit) return null;

  const cap = copyCapForMarket(variant.market);
  const used = (inventory[variant.id] ?? 0) + quoteQty(variant.id);
  const remaining = Math.max(0, cap - used);
  const scaleOffer = linePayout === "cash" ? cash.offer : credit.offer;
  const scalePercent = linePayout === "cash" ? cash.percent : credit.percent;
  const currentPaid = paidEach ?? scaleOffer;
  const edited = paidEach != null && roundMoney(paidEach) !== roundMoney(scaleOffer);
  const margin = variant.market > 0 ? Math.round(((variant.market - currentPaid) / variant.market) * 1000) / 10 : 0;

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
        {onStep ? (
          <div className="chip-row">
            <button className="btn secondary" type="button" onClick={() => onStep(-1)} aria-label="Previous printing">&lt;</button>
            <button className="btn secondary" type="button" onClick={() => onStep(1)} aria-label="Next printing">&gt;</button>
          </div>
        ) : null}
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
            <div className="buy-offer-panel">
              <p className="market-label">Citadel Buy Offer</p>
              <p className="money cash-text">Cash {cash.bulk ? "Bulk" : `${formatMoney(cash.offer)} · ${Math.round(cash.percent * 100)}%`}</p>
              <p className="money credit-text">Store Credit {credit.bulk ? "Bulk" : `${formatMoney(credit.offer)} · ${Math.round(credit.percent * 100)}%`}</p>
              <p className="muted">Potential margin {margin}%</p>
            </div>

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
              {group.finishes.length === 1 ? <span className="badge">{finishLabel(group.prefix, variant.finish)} only</span> : null}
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
                <p className="market-label">Payout</p>
                <div className="chip-row">
                  <button className={`chip ${linePayout === "cash" ? "active" : ""}`} onClick={() => setLinePayout("cash")}>Cash</button>
                  <button className={`chip ${linePayout === "credit" ? "active" : ""}`} onClick={() => setLinePayout("credit")}>Store Credit</button>
                </div>
                <p className="market-label">Price paid</p>
                <div className="chip-row">
                  <input
                    className="price-input"
                    type="number"
                    min="0"
                    step="0.01"
                    value={currentPaid}
                    onChange={(event) => setPaidEach(Number(event.target.value))}
                  />
                  {edited ? (
                    <span className="was-now">
                      <s>{formatMoney(scaleOffer)}</s>
                      <strong>{formatMoney(currentPaid)}</strong>
                    </span>
                  ) : (
                    <span className="muted">{Math.round(scalePercent * 100)}% Scale DA</span>
                  )}
                  {edited ? (
                    <button className="btn secondary" type="button" onClick={() => setPaidEach(null)}>Reset</button>
                  ) : null}
                </div>
                <p className="market-label">Quantity</p>
                <div className="stepper">
                  <button type="button" aria-label="Decrease quantity" onClick={() => setQty((value) => Math.max(1, value - 1))}>
                    −
                  </button>
                  <span>{qty}</span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={qty >= remaining}
                    onClick={() => setQty((value) => Math.min(Math.max(1, remaining), value + 1))}
                  >
                    +
                  </button>
                </div>
                {used >= cap || remaining <= 1 ? <p className="warn-text">Copy cap {used}/{cap}: max {cap}x {variant.market >= 20 ? "at $20+" : "under $20"}.</p> : null}
                {variant.market > 250 || currentPaid > 250 ? <p className="warn-text">Owner approval PIN is required for a card over $250.</p> : null}
                <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10 }}>
                  <input type="checkbox" checked={printLabel} onChange={(e) => setPrintLabel(e.target.checked)} />
                  Print DYMO Label after buy
                </label>
                <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                  <input type="checkbox" checked={syncShopify} onChange={(e) => setSyncShopify(e.target.checked)} />
                  Sync to Shopify POS
                </label>
                <button
                  className="btn"
                  style={{ width: "100%", marginTop: 14 }}
                  disabled={busy || remaining < 1 || currentPaid - variant.market > 0.001}
                  onClick={() =>
                    onLogPurchase?.({
                      variant,
                      condition,
                      qty: Math.min(qty, remaining),
                      hotlist,
                      payout: linePayout,
                      paidEach: currentPaid,
                      printLabel,
                      syncShopify,
                    })
                  }
                >
                  {busy ? "Buying…" : "Buy & Push to Shopify"}
                </button>
                <button
                  className="btn secondary"
                  style={{ width: "100%", marginTop: 8 }}
                  disabled={remaining < 1}
                  onClick={() => {
                    const input = {
                      variant,
                      condition,
                      qty: Math.min(qty, remaining),
                      hotlist,
                      payout: linePayout,
                      paidEach: currentPaid,
                      printLabel,
                      syncShopify,
                    };
                    if (onStartQuote) onStartQuote(input);
                    else onAdd(variant, condition, Math.min(qty, remaining), hotlist, currentPaid, linePayout);
                  }}
                >
                  Start Quote with this Card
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
