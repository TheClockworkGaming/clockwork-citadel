"use client";

import { useEffect, useState } from "react";
import { BUILD_TITLE, BUILD_VERSION } from "@/lib/build";
import { SINGLES_SCALE } from "@/lib/buy-scale";

type Section = "general" | "pricing" | "shopify" | "budget" | "team" | "backups" | "audit";

export function SettingsPanel({
  dryRun = false,
  onDryRun,
  shopifyConnected = false,
  shopifyPanel,
}: {
  dryRun?: boolean;
  onDryRun?: (value: boolean) => void;
  shopifyConnected?: boolean;
  shopifyPanel?: import("react").ReactNode;
}) {
  const [section, setSection] = useState<Section>("general");
  const [budget, setBudget] = useState({ enabled: false, period: "week" as "week" | "month", amount: 500, pinSet: false });
  const [owner, setOwner] = useState(true);
  const [pin, setPin] = useState("");
  const [currentPin, setCurrentPin] = useState("");
  const [audit, setAudit] = useState<Array<{ id: string; createdAt: string; action: string; detail: string }>>([]);
  const [query, setQuery] = useState("");
  const [backups, setBackups] = useState<Array<{ id: string; created_at: string }>>([]);
  const [note, setNote] = useState("");

  async function load() {
    const response = await fetch("/api/owner");
    const json = (await response.json()) as { budget?: typeof budget; backups?: typeof backups; owner?: boolean };
    if (json.budget) setBudget(json.budget);
    setBackups(json.backups ?? []);
    setOwner(json.owner !== false);
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  async function loadAudit() {
    const response = await fetch(`/api/owner?audit=1&q=${encodeURIComponent(query)}`);
    const json = (await response.json()) as { entries?: typeof audit };
    setAudit(json.entries ?? []);
  }

  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>Settings</h2>
      <div className="chip-row">
        {([
          ["general", "General"],
          ["pricing", "Pricing Rules"],
          ["shopify", "Shopify & Sync"],
          ["budget", "Budget & PIN"],
          ["team", "Team"],
          ["backups", "Backups"],
          ["audit", "Audit Log"],
        ] as Array<[Section, string]>).map(([id, label]) => (
          <button key={id} className={`chip ${section === id ? "active" : ""}`} onClick={() => { setSection(id); if (id === "audit") loadAudit(); }}>{label}</button>
        ))}
      </div>
      {section === "general" ? <p className="muted">Clockwork Gaming · 357 Canton Road, Cumming, GA 30040. English-only catalog across all 5 games. Build {BUILD_VERSION} · {BUILD_TITLE}.</p> : null}
      {section === "pricing" ? (
        <div>
          {SINGLES_SCALE.map((band) => (
            <div className="card-row" key={band.label}><span>{band.label}</span><span className="money">{band.cash === 0 ? "Bulk" : `${Math.round(band.cash * 100)}% / ${Math.round(band.credit * 100)}%`}</span></div>
          ))}
          <p className="muted">Copy caps: 4x under $20 market, 2x at $20 and up.</p>
        </div>
      ) : null}
      {section === "shopify" ? (
        <div>
          <p className="muted">{shopifyConnected ? "Shopify is connected." : "Shopify credentials are not configured on this server."} POS only. Online Store and Shop stay off.</p>
          <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 44 }}>
            <input
              type="checkbox"
              checked={dryRun}
              onChange={async (e) => {
                const next = e.target.checked;
                const response = await fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dryRun: next }) });
                if (response.ok) onDryRun?.(next);
              }}
            />
            Dry Run Mode (Skip Shopify Push)
          </label>
          {shopifyPanel}
        </div>
      ) : null}
      {section === "budget" ? (
        <div style={{ marginTop: 12 }}>
          <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 44 }}>
            <input type="checkbox" checked={budget.enabled} onChange={(e) => setBudget({ ...budget, enabled: e.target.checked })} />
            Enable staff buy budget
          </label>
          <select className="field" value={budget.period} onChange={(e) => setBudget({ ...budget, period: e.target.value as "week" | "month" })}>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
          <input className="field" style={{ marginTop: 8 }} type="number" value={budget.amount} onChange={(e) => setBudget({ ...budget, amount: Number(e.target.value) })} />
          {owner ? <button className="btn" style={{ marginTop: 8 }} onClick={async () => {
            await fetch("/api/owner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "budget", ...budget }) });
            setNote("Budget saved.");
          }}>Save budget</button> : <p className="muted">Only the owner can change the staff budget.</p>}
          {owner ? (
            <>
              {budget.pinSet ? (
                <input className="field" style={{ marginTop: 12 }} inputMode="numeric" maxLength={4} placeholder="Current owner PIN" value={currentPin} onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, "").slice(0, 4))} />
              ) : null}
              <input className="field" style={{ marginTop: 12 }} inputMode="numeric" maxLength={4} placeholder="New 4-digit owner PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} />
              <button className="btn secondary" style={{ marginTop: 8 }} onClick={async () => {
                const response = await fetch("/api/owner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "pin", pin, currentPin }) });
                const json = (await response.json()) as { error?: string };
                setPin("");
                setCurrentPin("");
                setNote(response.ok ? "Owner PIN saved." : json.error ?? "Could not save the owner PIN.");
                await load();
              }}>Save PIN</button>
            </>
          ) : (
            <p className="muted">Only the owner can set the owner PIN.</p>
          )}
          {budget.pinSet ? (
            <p className="muted">An owner PIN is set. Buys of $250 or more ask for it.</p>
          ) : (
            <p className="warn-text">No owner PIN is set. Buys of $250 or more are not PIN-gated until the owner saves a 4-digit PIN here.</p>
          )}
        </div>
      ) : null}
      {section === "team" ? (
        <div>
          <div className="card-row"><strong>Owner</strong><span className="muted">Budget, PIN, backups, restore, and all counter actions.</span></div>
          <div className="card-row"><strong>Admin</strong><span className="muted">Inventory, receiving, quotes, and sync. No backup restore.</span></div>
          <div className="card-row"><strong>Staff</strong><span className="muted">Counter buys within budget. Owner PIN required to override.</span></div>
        </div>
      ) : null}
      {section === "backups" ? (
        <div style={{ marginTop: 12 }}>
          {owner ? (
            <button className="btn" onClick={async () => {
              const response = await fetch("/api/owner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "backup" }) });
              const json = (await response.json()) as { id?: string };
              setNote(json.id ? `Backup ${json.id} saved.` : "Backup failed.");
              await load();
            }}>Save Backup Now</button>
          ) : (
            <p className="muted">Only the owner can save, download, or restore backups.</p>
          )}
          {backups.map((backup) => (
            <div className="card-row" key={backup.id}>
              <span>{backup.id}</span>
              {owner ? (
                <div className="chip-row">
                  <a className="btn secondary" href={`/api/owner?backup=${backup.id}`}>Download JSON</a>
                  <button className="btn secondary" onClick={async () => {
                    if (!window.confirm("Restore this backup? This replaces the current review set.")) return;
                    await fetch("/api/owner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "restore", backupId: backup.id, confirm: "RESTORE" }) });
                    setNote(`Restore confirmed for ${backup.id}.`);
                  }}>Restore from Backup</button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {section === "audit" ? (
        <div style={{ marginTop: 12 }}>
          <input className="field" placeholder="Search audit log" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn secondary" style={{ marginTop: 8 }} onClick={loadAudit}>Search</button>
          {audit.map((entry) => (
            <div className="card-row" key={entry.id}>
              <span>{entry.action}</span>
              <span className="muted">{entry.detail}</span>
            </div>
          ))}
        </div>
      ) : null}
      {note ? <p className="muted">{note}</p> : null}
    </section>
  );
}
