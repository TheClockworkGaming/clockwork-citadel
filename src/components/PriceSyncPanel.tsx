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
  trigger: "manual" | "auto" | "scheduled";
  status: "ok" | "partial" | "failed";
  checkedCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedOutOfStockCount: number;
  errorCount: number;
  changes: PriceChange[];
  errors: Array<{ title: string; message: string }>;
};

type ScanSyncItem = {
  id: string;
  name: string;
  scanCode: string;
  shopifyUpdated: boolean;
  shopifyBarcodes: string[];
  error?: string;
};

type PriceSyncStatus = {
  scanSync?: { ranAt: string; items: ScanSyncItem[] } | null;
  latest: PriceSyncRun | null;
  history: PriceSyncRun[];
  trackedCount: number;
  scheduleNote: string;
  scheduleDue: boolean;
  salesSync?: {
    lastOrderName: string | null;
    lastSyncedAt: string | null;
    unmatched: Array<{ orderName: string; title: string; note: string }>;
    lastError: string | null;
  } | null;
  autoSync?: {
    label: string;
    todayEt: string;
    ranToday: boolean;
    running: boolean;
    skipReason: string | null;
  };
};

function formatEt(value: string | null | undefined): string {
  if (!value) return "Never";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function triggerLabel(trigger: PriceSyncRun["trigger"] | undefined): string {
  return trigger === "manual" ? "Manual" : "Auto";
}

export function PriceSyncPanel() {
  const [status, setStatus] = useState<PriceSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);

  async function refresh() {
    const response = await fetch("/api/shopify/reprice", { signal: AbortSignal.timeout(20000) });
    const json = (await response.json()) as PriceSyncStatus & { error?: string };
    if (!response.ok) throw new Error(json.error ?? "Could not load price sync status.");
    setStatus(json);
    return json;
  }

  async function syncNow() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/shopify/reprice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trigger: "manual" }),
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
    refresh().catch((err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : "Could not load price sync status.");
    });
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const latest = status?.latest;
  const badge = latest?.status === "ok" ? "live" : latest?.status === "partial" ? "warn" : latest ? "bad" : "warn";
  const auto = status?.autoSync;

  if (!status) {
    return (
      <section className="panel price-sync-panel">
        <p className="muted">{error || "Loading price sync…"}</p>
      </section>
    );
  }

  return (
    <section className="panel price-sync-panel">
      <div className="price-sync-head">
        <div>
          <h2 style={{ margin: 0 }}>Price Sync</h2>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            {auto?.label ?? "Auto-Sync: Daily 8:00 AM ET (Built-in)"} · {status.trackedCount} Shopify printings
          </p>
        </div>
        <span className={`badge ${badge}`}>{latest ? latest.status : "not run"}</span>
      </div>
      <p className="muted">
        Today {auto?.todayEt ?? ""} · {auto?.running ? "Auto-sync running" : auto?.ranToday ? "Today's auto-sync has run" : "Today's auto-sync has not run yet"}
        {auto?.skipReason && latest?.status !== "ok" ? ` · ${auto.skipReason}` : ""}
      </p>
      <p className="muted">
        Sales sync · last order {status.salesSync?.lastOrderName ?? "none"}
        {status.salesSync?.lastSyncedAt ? ` · ${formatEt(status.salesSync.lastSyncedAt)} ET` : ""}
        {(status.salesSync?.unmatched ?? []).length
          ? ` · unmatched: ${(status.salesSync?.unmatched ?? []).map((line) => `${line.orderName} ${line.title} (${line.note})`).join("; ")}`
          : " · no unmatched lines"}
        {status.salesSync?.lastError ? ` · ${status.salesSync.lastError}` : ""}
      </p>
      <p className="muted">
        Last sync {latest ? `${formatEt(latest.finishedAt ?? latest.startedAt)} ET` : "Never"}
        {latest ? ` · ${triggerLabel(latest.trigger)} · ${latest.status}` : ""}
      </p>
      <div className="price-sync-counts">
        <span>Checked {latest?.checkedCount ?? 0}</span>
        <span>Updated {latest?.updatedCount ?? 0}</span>
        <span>Unchanged {latest?.unchangedCount ?? 0}</span>
        <span>Skipped {latest?.skippedOutOfStockCount ?? 0}</span>
        {(latest?.errors ?? []).filter((entry) => entry.message.startsWith("Skipped:")).map((entry) => (
          <span key={`${entry.title}-${entry.message}`}>{entry.title} skipped</span>
        ))}
        <span>Errors {latest?.errorCount ?? 0}</span>
      </div>
      <button className="btn" disabled={busy} onClick={() => syncNow()}>
        {busy ? "Syncing prices…" : "Sync Prices Now"}
      </button>
      {error ? <p className="warn-text">{error}</p> : null}
      <div className="price-sync-log" style={{ marginTop: 12 }}>
        <strong>Scan barcodes</strong>
        <p className="muted">
          {status.scanSync
            ? `${status.scanSync.items.filter((item) => item.shopifyUpdated).length} of ${status.scanSync.items.length} stock rows have a matching Shopify barcode.`
            : "Scan barcode migration has not run yet."}
        </p>
        {(status.scanSync?.items ?? []).map((item) => (
          <p className={item.error ? "warn-text" : "muted"} key={item.id}>
            {item.name} · {item.scanCode} · {item.shopifyUpdated ? `Shopify ${item.shopifyBarcodes.join(", ")}` : item.error || "Not updated"}
          </p>
        ))}
      </div>
      {!error && latest && latest.status !== "ok" && latest.errors[0] ? (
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
          {(status.history ?? []).map((run) => (
            <p className="muted" key={run.id}>
              {formatEt(run.finishedAt ?? run.startedAt)} ET · {triggerLabel(run.trigger)} · {run.status} · checked {run.checkedCount} · updated {run.updatedCount} · unchanged {run.unchangedCount} · skipped {run.skippedOutOfStockCount} · errors {run.errorCount}{run.errors[0] ? ` · ${run.errors[0].title}: ${run.errors[0].message}` : ""}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
