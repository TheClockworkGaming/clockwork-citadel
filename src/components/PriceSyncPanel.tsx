"use client";

import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/money";

type PriceChange = {
  title: string;
  oldPrice: number;
  newPrice: number;
};

type PriceSyncRun = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  trigger: "manual" | "scheduled";
  status: "ok" | "partial" | "failed";
  checkedCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedOutOfStockCount: number;
  errorCount: number;
  changes: PriceChange[];
  errors: Array<{ title: string; message: string }>;
};

type PriceSyncStatus = {
  latest: PriceSyncRun | null;
  history: PriceSyncRun[];
  trackedCount: number;
  scheduleNote: string;
  scheduleDue: boolean;
};

function formatEt(value: string | null | undefined): string {
  if (!value) return "Never";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function PriceSyncPanel() {
  const [status, setStatus] = useState<PriceSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);

  async function refresh() {
    const response = await fetch("/api/shopify/reprice");
    const json = (await response.json()) as PriceSyncStatus & { error?: string };
    if (!response.ok) throw new Error(json.error ?? "Could not load price sync status.");
    setStatus(json);
    return json;
  }

  async function syncNow(trigger: "manual" | "scheduled") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/shopify/reprice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trigger }),
      });
      const json = (await response.json()) as PriceSyncStatus & { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Price sync failed.");
      setStatus(json);
      setOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Price sync failed.");
      await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    refresh()
      .then((json) => {
        if (!cancelled && json.scheduleDue) return syncNow("scheduled");
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load price sync status.");
      });
    const timer = window.setInterval(() => {
      refresh()
        .then((json) => {
          if (json.scheduleDue) return syncNow("scheduled");
        })
        .catch(() => undefined);
    }, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // The panel loads once and then checks the daily window while Citadel stays open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const latest = status?.latest;
  const badge = latest?.status === "ok" ? "live" : latest?.status === "partial" ? "warn" : latest ? "bad" : "warn";

  if (!status) {
    return <section className="panel price-sync-panel"><p className="muted">Loading price sync…</p></section>;
  }

  return (
    <section className="panel price-sync-panel">
      <div className="price-sync-head">
        <div>
          <h2 style={{ margin: 0 }}>Price Sync</h2>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            {status?.scheduleNote ?? "Daily at 8:00 AM ET"} · {status?.trackedCount ?? 0} tracked Shopify singles
          </p>
        </div>
        <span className={`badge ${badge}`}>{latest ? latest.status : "not run"}</span>
      </div>
      <p className="muted">
        Last sync {latest ? `${formatEt(latest.finishedAt ?? latest.startedAt)} ET` : "Never"}
        {latest ? ` · ${latest.trigger}` : ""}
      </p>
      <div className="price-sync-counts">
        <span>Checked {latest?.checkedCount ?? 0}</span>
        <span>Updated {latest?.updatedCount ?? 0}</span>
        <span>Unchanged {latest?.unchangedCount ?? 0}</span>
        <span>Skipped Sold-Out {latest?.skippedOutOfStockCount ?? 0}</span>
        <span>Errors {latest?.errorCount ?? 0}</span>
      </div>
      <button className="btn" disabled={busy} onClick={() => syncNow("manual")}>
        {busy ? "Syncing prices…" : "Sync Prices Now"}
      </button>
      {error ? <p className="warn-text">{error}</p> : null}
      {!error && latest?.errors[0] ? (
        <p className="warn-text">
          {latest.errors[0].title}: {latest.errors[0].message}
        </p>
      ) : null}
      <button className="btn secondary" style={{ marginTop: 8, marginLeft: 8 }} onClick={() => setOpen((value) => !value)}>
        {open ? "Hide recent changes" : "Show recent changes"}
      </button>
      {open ? (
        <div className="price-sync-log">
          {(latest?.changes ?? []).length === 0 ? <p className="muted">No price changes in the latest run.</p> : null}
          {(latest?.changes ?? []).map((change) => (
            <div className="card-row" key={`${change.title}-${change.oldPrice}-${change.newPrice}`}>
              <span>{change.title}</span>
              <span className="money">
                {formatMoney(change.oldPrice)} → {formatMoney(change.newPrice)}
              </span>
            </div>
          ))}
          {(latest?.errors ?? []).map((entry) => (
            <p className="warn-text" key={`${entry.title}-${entry.message}`}>
              {entry.title}: {entry.message}
            </p>
          ))}
          {(status?.history ?? []).slice(1).map((run) => (
            <p className="muted" key={run.id}>
              {formatEt(run.finishedAt ?? run.startedAt)} ET · {run.trigger} · {run.status} · updated {run.updatedCount}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
