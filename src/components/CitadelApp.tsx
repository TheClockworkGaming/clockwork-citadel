"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { PrintingList } from "@/components/PrintingList";
import { PrintingModal, type LogPurchaseInput } from "@/components/PrintingModal";
import {
  BUY_SCALE_LOCKED_ON,
  copyCapForMarket,
  priceSealed,
  priceSingle,
  priceSlab,
  quoteNeedsOwnerApproval,
  SEALED_MAX_UNITS,
  SINGLES_SCALE,
  TAMPER_CHECKLIST,
} from "@/lib/buy-scale";
import { shopifyTitle, skuFor, tcgplayerIdFromStock } from "@/lib/catalog-ids";
import { cardImageSrc, finishLabel, groupPrintings, type PrintingGroup } from "@/lib/printings";
import { CardImage } from "@/components/CardImage";
import { CitadelEmblem } from "@/components/CitadelEmblem";
import { PriceSyncPanel } from "@/components/PriceSyncPanel";
import { QuotesPanel } from "@/components/QuotesPanel";
import { InventoryPanel } from "@/components/InventoryPanel";
import { ReceivingPanel } from "@/components/ReceivingPanel";
import { DashboardPanel } from "@/components/DashboardPanel";
import { SettingsPanel } from "@/components/SettingsPanel";
import { BUILD_VERSION } from "@/lib/build";
import { openDymoPdf } from "@/lib/print";
import { formatSyncBadge } from "@/lib/sync-badge";
import { remainingQuoteLines, selectedQuoteLines } from "@/lib/quote-lifecycle";
import { quoteLineFromVariant } from "@/lib/quote-line";
import { defaultFinish } from "@/lib/printings";
import { formatMoney, roundMoney } from "@/lib/money";
import {
  resetLinePrice,
  resetQuotePrices,
  roundLineTotal,
  roundQuoteTotal,
  setLineUnit,
} from "@/lib/quote-pricing";
import type {
  BuyRecord,
  CardVariant,
  Condition,
  CustomerInfo,
  GamePrefix,
  PayoutMode,
  QuoteLine,
  SealedSku,
  SlabRecord,
} from "@/lib/types";
import { CONDITIONS, GAMES } from "@/lib/types";

type Tab = "counter" | "sealed" | "slabs" | "labels" | "quotes" | "inventory" | "dashboard";
type InventoryView = "stock" | "history" | "receiving" | "prices";

type CatalogResponse = {
  catalog: {
    mode: "sample" | "justtcg";
    note: string;
    variants: CardVariant[];
    refreshedAt: string | null;
  };
  inventory: Record<string, number>;
  sealedInventory: Record<string, number>;
  sealed: SealedSku[];
  slabs: SlabRecord[];
  newSetPause: boolean;
  shopifyMode: "demo" | "live";
  justtcgConfigured: boolean;
};

const emptyCustomer: CustomerInfo = { name: "", phone: "", email: "", under18: false };

const GAME_FILTERS: Array<[GamePrefix | "ALL", string]> = [
  ["ALL", "All"],
  ["MTG", "Magic: The Gathering"],
  ["PKMN", "Pokémon"],
  ["RB", "Riftbound"],
  ["LOR", "Disney Lorcana"],
  ["OP", "One Piece"],
];

export function CitadelApp() {
  const [tab, setTab] = useState<Tab>("counter");
  const [data, setData] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [game, setGame] = useState<GamePrefix | "ALL">("ALL");
  const [payout, setPayout] = useState<PayoutMode>("cash");
  const [lines, setLines] = useState<QuoteLine[]>([]);
  const [customer, setCustomer] = useState<CustomerInfo>(emptyCustomer);
  const [hotlistDefault, setHotlistDefault] = useState(false);
  const [newSetPause, setNewSetPause] = useState(false);
  const [ledger, setLedger] = useState<BuyRecord[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [tamper, setTamper] = useState<boolean[]>(TAMPER_CHECKLIST.map(() => false));
  const [labelCondition, setLabelCondition] = useState<Condition>("NM");
  const [shopifyPreview, setShopifyPreview] = useState<string>("");
  const [distributor, setDistributor] = useState<"Buylist" | "Trade-In">("Buylist");
  const [searchHits, setSearchHits] = useState<CardVariant[] | null>(null);
  const [searchNote, setSearchNote] = useState("");
  const [searching, setSearching] = useState(false);
  const [openPrinting, setOpenPrinting] = useState<PrintingGroup | null>(null);
  const [syncLabel, setSyncLabel] = useState("Sync: Checking");
  const [syncDetail, setSyncDetail] = useState("");
  const [syncLive, setSyncLive] = useState(false);
  const [inventoryView, setInventoryView] = useState<InventoryView>("stock");
  const [inventoryStatus, setInventoryStatus] = useState("in_stock");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const [quickLog, setQuickLog] = useState(false);
  const [quoteSeed, setQuoteSeed] = useState<QuoteLine | null>(null);
  const [quickPayout, setQuickPayout] = useState<PayoutMode>("cash");
  const [toast, setToast] = useState<{ buyId: string; printLabel: boolean; shopify: string; stockIds: string[] } | null>(null);
  const [completion, setCompletion] = useState<BuyRecord | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [news, setNews] = useState<Array<{ title: string; url: string }>>([]);
  const [searchFallback, setSearchFallback] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [customOpen, setCustomOpen] = useState(false);
  const [staffNotes, setStaffNotes] = useState("");
  const [savedQuoteId, setSavedQuoteId] = useState("");
  const [customerView, setCustomerView] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const purchaseLock = useRef(false);

  async function load() {
    const response = await fetch("/api/catalog");
    if (!response.ok) throw new Error("Could not load the catalog.");
    const json = (await response.json()) as CatalogResponse;
    setData(json);
    setNewSetPause(json.newSetPause);
  }

  useEffect(() => {
    load().catch((err: unknown) => setError(err instanceof Error ? err.message : "Load failed"));
    const stored = window.localStorage.getItem("citadel-recent-searches");
    if (stored) setRecent(JSON.parse(stored) as string[]);
    fetch("/api/market-news")
      .then((response) => response.json())
      .then((json: { items?: Array<{ title: string; url: string }>; available?: boolean }) => {
        setNews(json.items ?? []);
      })
      .catch(() => setNews([]));
    const refreshSync = () => {
      fetch("/api/shopify/reprice")
        .then(async (response) => {
          const json = (await response.json()) as {
            latest?: { status?: string; finishedAt?: string | null; startedAt?: string | null } | null;
            publish?: {
              pending?: number;
              failed?: number;
              posted?: number;
              updatedAt?: string | null;
              failures?: Array<{ title?: string; error?: string; buyId?: string }>;
            } | null;
            salesSync?: { lastSyncedAt?: string | null } | null;
          };
          if (!response.ok) throw new Error("sync");
          const badge = formatSyncBadge(json.latest ?? null, new Date(), json.publish ?? null, json.salesSync?.lastSyncedAt ?? null);
          setSyncLabel(badge.label);
          setSyncDetail(badge.detail);
          setSyncLive(badge.live);
        })
        .catch(() => setSyncLabel("Sync: Unavailable"));
    };
    refreshSync();
    const timer = window.setInterval(refreshSync, 30_000);
    fetch("/api/settings")
      .then((response) => response.json())
      .then((json: { dryRun?: boolean }) => setDryRun(Boolean(json.dryRun)))
      .catch(() => undefined);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (tab !== "inventory" || inventoryView !== "history") return;
    setLedgerLoading(true);
    fetch("/api/ledger")
      .then((r) => r.json())
      .then((json: { buys: BuyRecord[] }) => setLedger(json.buys ?? []))
      .catch(() => setLedger([]))
      .finally(() => setLedgerLoading(false));
  }, [tab, inventoryView]);

  useEffect(() => {
    const pending = ledger.some((buy) => buy.shopify?.status === "pending" || (buy.shopify?.progress?.pending ?? 0) > 0);
    if (!pending) return;
    const timer = window.setInterval(() => {
      fetch("/api/ledger")
        .then((r) => r.json())
        .then((json: { buys: BuyRecord[] }) => setLedger(json.buys ?? []))
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [ledger]);

  const variants = useMemo(() => searchHits ?? [], [searchHits]);
  const filtered = variants;

  useEffect(() => {
    const q = query.trim();
    setSearchHits([]);
    setSearchNote("");
    if (q.length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const controller = new AbortController();
    const handle = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}&game=${encodeURIComponent(game)}`, { signal: controller.signal })
        .then(async (response) => {
          const json = (await response.json()) as { variants?: CardVariant[]; note?: string; error?: string; fallback?: boolean };
          if (!response.ok) throw new Error(json.error ?? "Search failed");
          setSearchHits(json.variants ?? []);
          setSearchNote(json.note ?? "");
          setSearchFallback(Boolean(json.fallback));
          setHighlight(0);
          if (q.length >= 2) {
            setRecent((current) => {
              const next = [q, ...current.filter((item) => item !== q)].slice(0, 8);
              window.localStorage.setItem("citadel-recent-searches", JSON.stringify(next));
              return next;
            });
          }
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          setSearchHits([]);
          setSearchNote(err instanceof Error ? err.message : "Search failed");
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [query, game]);

  const mixedPayout = lines.some((line) => line.linePayout === "cash" || line.linePayout === "credit");
  const cashTotal = roundMoney(lines.reduce((sum, line) => {
    const mode = mixedPayout ? (line.linePayout ?? payout) : "cash";
    return mode === "cash" || !mixedPayout ? sum + line.cashEach * line.qty : sum;
  }, 0));
  const creditTotal = roundMoney(lines.reduce((sum, line) => {
    const mode = mixedPayout ? (line.linePayout ?? payout) : "credit";
    return mode === "credit" || !mixedPayout ? sum + line.creditEach * line.qty : sum;
  }, 0));
  const cashPaid = mixedPayout
    ? roundMoney(lines.filter((line) => (line.linePayout ?? payout) === "cash").reduce((sum, line) => sum + line.cashEach * line.qty, 0))
    : payout === "cash" ? cashTotal : 0;
  const payoutTotal = mixedPayout ? roundMoney(cashPaid + lines.filter((line) => (line.linePayout ?? payout) === "credit").reduce((sum, line) => sum + line.creditEach * line.qty, 0)) : payout === "cash" ? cashTotal : creditTotal;
  const ownerApproval = quoteNeedsOwnerApproval(
    lines.map((line) => line.market),
    payoutTotal,
  );
  const agreementRequired = cashPaid > 200;

  function quoteQty(variantId: string): number {
    return lines.filter((l) => l.variantId === variantId).reduce((sum, l) => sum + l.qty, 0);
  }

  function changeLineQty(lineId: string, nextQty: number) {
    const line = lines.find((item) => item.id === lineId);
    if (!line) return;
    const qty = Math.max(1, Math.floor(nextQty));
    if (line.kind === "single" && line.variantId) {
      const others = lines
        .filter((item) => item.id !== lineId && item.variantId === line.variantId)
        .reduce((sum, item) => sum + item.qty, 0);
      const used = (data?.inventory[line.variantId] ?? 0) + others;
      if (used + qty > line.cap) {
        setNotice(`Copy cap: ${line.name ?? line.title} is already at ${line.cap}x.`);
        return;
      }
      setLines(lines.map((item) => (item.id === lineId ? { ...item, qty, capUsed: used + qty } : item)));
      setNotice("");
      return;
    }
    setLines(lines.map((item) => (item.id === lineId ? { ...item, qty } : item)));
  }

  function addSingle(
    variant: CardVariant,
    nextCondition: Condition = "NM",
    qty = 1,
    hotlist = Boolean(variant.hotlist) || hotlistDefault,
    paidEach?: number,
    linePayout?: PayoutMode,
  ) {
    const inventory = data?.inventory[variant.id] ?? 0;
    const cap = copyCapForMarket(variant.market);
    const used = inventory + quoteQty(variant.id);
    if (used + qty > cap) {
      setNotice(`Copy cap: ${variant.name} ${variant.finish} is already at ${cap}x.`);
      return;
    }
    const cash = priceSingle({
      prefix: variant.prefix,
      market: variant.market,
      condition: nextCondition,
      payout: "cash",
      hotlist,
      newSet: Boolean(variant.newSet),
      newSetPause,
    });
    const credit = priceSingle({
      prefix: variant.prefix,
      market: variant.market,
      condition: nextCondition,
      payout: "credit",
      hotlist,
      newSet: Boolean(variant.newSet),
      newSetPause,
    });
    const existing = lines.find(
      (l) => l.kind === "single" && l.variantId === variant.id && l.condition === nextCondition,
    );
    if (existing) {
      setLines(lines.map((l) => (l.id === existing.id ? { ...l, qty: l.qty + qty, capUsed: used + qty } : l)));
    } else {
      setLines([
        ...lines,
        {
          id: `${variant.id}-${nextCondition}-${Date.now()}`,
          kind: "single",
          variantId: variant.id,
          title: `${variant.name} · ${variant.setName} #${variant.number}`,
          prefix: variant.prefix,
          finish: variant.finish,
          condition: nextCondition,
          qty,
          market: variant.market,
          hotlist,
          newSet: Boolean(variant.newSet),
          cashEach: linePayout === "cash" && paidEach != null ? paidEach : cash.offer,
          creditEach: linePayout === "credit" && paidEach != null ? paidEach : credit.offer,
          scaleCashEach: cash.offer,
          scaleCreditEach: credit.offer,
          priceEdited: paidEach != null && roundMoney(paidEach) !== roundMoney(linePayout === "credit" ? credit.offer : cash.offer),
          linePayout: linePayout ?? payout,
          bulk: cash.bulk,
          paused: cash.paused,
          ownerApproval: variant.market > 250,
          cap,
          capUsed: used + qty,
          name: variant.name,
          setName: variant.setName,
          setCode: variant.setCode,
          number: variant.number,
          imageUrl: variant.imageUrl,
          imageTcgId: variant.imageTcgId,
          scryfallId: variant.scryfallId,
        },
      ]);
    }
    setNotice("");
    setOpenPrinting(null);
  }

  function addSealed(sku: SealedSku) {
    if (tamper.some((ok) => !ok)) {
      setNotice("Complete the 5-point tamper checklist before adding sealed product.");
      return;
    }
    const used = (data?.sealedInventory[sku.sku] ?? 0) + lines.filter((l) => l.sku === sku.sku).reduce((s, l) => s + l.qty, 0);
    if (used >= SEALED_MAX_UNITS) {
      setNotice(`Sealed cap: max ${SEALED_MAX_UNITS} units of ${sku.name}.`);
      return;
    }
    const cash = priceSealed({ ...sku, payout: "cash" });
    const credit = priceSealed({ ...sku, payout: "credit" });
    setLines([
      ...lines,
      {
        id: `${sku.sku}-${Date.now()}`,
        kind: "sealed",
        sku: sku.sku,
        title: sku.name,
        prefix: sku.prefix,
        qty: 1,
        market: sku.market,
        hotlist: false,
        newSet: false,
        cashEach: cash.offer,
        creditEach: credit.offer,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        priceEdited: false,
        bulk: false,
        paused: false,
        ownerApproval: cash.ownerApproval,
        cap: SEALED_MAX_UNITS,
        capUsed: used + 1,
        notes: cash.ceilingApplied ? "Cash offer capped at distributor cost." : sku.status,
      },
    ]);
    setNotice("");
  }

  function addSlab(slab: SlabRecord) {
    const cash = priceSlab({ ...slab, payout: "cash" });
    const credit = priceSlab({ ...slab, payout: "credit" });
    if (!cash.accepted) {
      setNotice(cash.reason);
      return;
    }
    setLines([
      ...lines,
      {
        id: `${slab.id}-${Date.now()}`,
        kind: "slab",
        slabId: slab.id,
        title: `${slab.company} ${slab.grade}${slab.pristine ? " Pristine" : ""} ${slab.name}`,
        prefix: "PKMN",
        qty: 1,
        market: slab.comp,
        hotlist: false,
        newSet: false,
        cashEach: cash.offer,
        creditEach: credit.offer,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        priceEdited: false,
        bulk: false,
        paused: false,
        ownerApproval: cash.ownerApproval,
        cap: 1,
        capUsed: 1,
        notes: cash.reason,
      },
    ]);
    setNotice("");
  }

  async function retryShopify(id: string) {
    setBusy(true);
    try {
      const response = await fetch(`/api/buys/${id}/shopify`, { method: "POST" });
      const json = (await response.json()) as { buy?: BuyRecord; error?: string };
      if (!response.ok || !json.buy) throw new Error(json.error ?? "Shopify retry failed");
      setLedger((current) => current.map((buy) => (buy.id === id ? json.buy! : buy)));
      setNotice(
        json.buy.shopify?.status === "synced"
          ? `Shopify sync succeeded for ${id}.`
          : `Shopify sync failed for ${id}: ${json.buy.shopify?.error ?? "unknown error"}`,
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Shopify retry failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrentQuote(status: "Draft" | "Sent" = "Draft") {
    const response = await fetch("/api/quotes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: savedQuoteId || undefined,
        customerName: customer.name,
        customerEmail: customer.email,
        customerPhone: customer.phone,
        staffNotes,
        payoutMode: payout,
        lines,
      }),
    });
    const json = (await response.json()) as { quote?: { id: string }; error?: string };
    if (!response.ok || !json.quote) throw new Error(json.error ?? "Could not save quote");
    setSavedQuoteId(json.quote.id);
    if (status === "Sent") {
      await fetch(`/api/quotes/${json.quote.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "Sent" }),
      });
    }
    setNotice(`Saved ${json.quote.id}`);
    return json.quote.id;
  }

  async function refreshQuotePrices() {
    const next = [...lines];
    for (let index = 0; index < next.length; index += 1) {
      const line = next[index];
      if (line.kind !== "single" || !line.name) continue;
      const response = await fetch(`/api/search?q=${encodeURIComponent(line.name)}&game=${encodeURIComponent(line.prefix ?? "ALL")}`);
      const json = (await response.json()) as { variants?: CardVariant[] };
      const match = json.variants?.find((variant) => variant.id === line.variantId);
      if (!match || !line.condition || !line.prefix) continue;
      const cash = priceSingle({ prefix: line.prefix, market: match.market, condition: line.condition, payout: "cash", hotlist: line.hotlist, newSet: line.newSet, newSetPause });
      const credit = priceSingle({ prefix: line.prefix, market: match.market, condition: line.condition, payout: "credit", hotlist: line.hotlist, newSet: line.newSet, newSetPause });
      next[index] = {
        ...line,
        market: match.market,
        scaleCashEach: cash.offer,
        scaleCreditEach: credit.offer,
        cashEach: line.priceEdited ? line.cashEach : cash.offer,
        creditEach: line.priceEdited ? line.creditEach : credit.offer,
      };
    }
    setLines(next);
    setNotice("Quote prices refreshed from JustTCG.");
  }

  function setAllConditions(nextCondition: Condition) {
    setLines(
      lines.map((line) => {
        if (line.kind !== "single" || !line.prefix) return line;
        const cash = priceSingle({ prefix: line.prefix, market: line.market, condition: nextCondition, payout: "cash", hotlist: line.hotlist, newSet: line.newSet, newSetPause });
        const credit = priceSingle({ prefix: line.prefix, market: line.market, condition: nextCondition, payout: "credit", hotlist: line.hotlist, newSet: line.newSet, newSetPause });
        return { ...line, condition: nextCondition, cashEach: cash.offer, creditEach: credit.offer, scaleCashEach: cash.offer, scaleCreditEach: credit.offer, priceEdited: false };
      }),
    );
  }

  async function postBuy(payload: Record<string, unknown>) {
    const idempotencyKey = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey : crypto.randomUUID();
    const body = { ...payload, idempotencyKey };
    const response = await fetch("/api/buys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
      const json = (await response.json()) as { buy?: BuyRecord; stock?: Array<{ id: string }>; error?: string; pinRequired?: boolean; dryRun?: boolean; shopifyStatus?: string };
    if (json.pinRequired) {
      const pin = window.prompt("Owner override PIN");
      if (!pin) throw new Error(json.error ?? "Owner PIN required");
      const retry = await fetch("/api/buys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, overridePin: pin }),
      });
      const retryJson = (await retry.json()) as { buy?: BuyRecord; stock?: Array<{ id: string }>; error?: string; shopifyStatus?: string };
      if (!retry.ok || !retryJson.buy) throw new Error(retryJson.error ?? "Could not complete the buy.");
      return { buy: retryJson.buy, stock: retryJson.stock ?? [], shopifyStatus: retryJson.shopifyStatus };
    }
    if (!response.ok || !json.buy) throw new Error(json.error ?? "Could not complete the buy.");
    return { buy: json.buy, stock: json.stock ?? [], shopifyStatus: json.shopifyStatus };
  }

  async function completeBuy() {
    const chosen = selectedQuoteLines(lines);
    if (!chosen.length) return;
    setBusy(true);
    setNotice("");
    try {
      const posted = await postBuy({
        payoutMode: payout,
        customer,
        lines: chosen,
        sourceType: savedQuoteId ? "quote" : "quick_buy",
        sourceQuoteNumber: savedQuoteId || null,
      });
      const buy = posted.buy;
      const remaining = remainingQuoteLines(lines);
      setLines(remaining);
      if (!remaining.length) setCustomer(emptyCustomer);
      if (savedQuoteId) {
        await fetch("/api/quotes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: savedQuoteId,
            customerName: customer.name,
            customerEmail: customer.email,
            customerPhone: customer.phone,
            staffNotes,
            payoutMode: payout,
            lines: remaining,
          }),
        });
        await fetch(`/api/quotes/${savedQuoteId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: remaining.length ? "Draft" : "Accepted" }),
        });
        if (!remaining.length) setSavedQuoteId("");
      }
      setData((current) => {
        if (!current) return current;
        const inventory = { ...current.inventory };
        for (const line of chosen) {
          if (line.kind === "single" && line.variantId) inventory[line.variantId] = (inventory[line.variantId] ?? 0) + line.qty;
        }
        return { ...current, inventory };
      });
      setCompletion(buy);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Buy failed");
    } finally {
      setBusy(false);
    }
  }

  async function logPurchase(input: {
    variant: CardVariant;
    condition?: Condition;
    qty?: number;
    hotlist?: boolean;
    payout?: PayoutMode;
    paidEach?: number;
    printLabel?: boolean;
    syncShopify?: boolean;
  }) {
    if (purchaseLock.current) return;
    purchaseLock.current = true;
    const variant = input.variant;
    const nextCondition = input.condition ?? "NM";
    const qty = input.qty ?? 1;
    const payoutMode = input.payout ?? quickPayout;
    const inventory = data?.inventory[variant.id] ?? 0;
    const cap = copyCapForMarket(variant.market);
    if (inventory + qty > cap) {
      setNotice(`Copy cap: ${variant.name} ${variant.finish} is already at ${cap}x.`);
      purchaseLock.current = false;
      return;
    }
    const cash = priceSingle({ prefix: variant.prefix, market: variant.market, condition: nextCondition, payout: "cash", hotlist: input.hotlist, newSet: Boolean(variant.newSet), newSetPause });
    const credit = priceSingle({ prefix: variant.prefix, market: variant.market, condition: nextCondition, payout: "credit", hotlist: input.hotlist, newSet: Boolean(variant.newSet), newSetPause });
    const cashEach = input.paidEach != null && payoutMode === "cash" ? input.paidEach : cash.offer;
    const creditEach = input.paidEach != null && payoutMode === "credit" ? input.paidEach : credit.offer;
    if (cashEach - variant.market > 0.001 || creditEach - variant.market > 0.001) {
      setNotice("Offer cannot exceed market price.");
      purchaseLock.current = false;
      return;
    }
    const offer = payoutMode === "cash" ? cashEach : creditEach;
    if (variant.market > 250 || offer > 250) {
      const proceed = window.confirm("This buy needs owner approval because a card or payout is over $250.");
      if (!proceed) {
        purchaseLock.current = false;
        return;
      }
    }
    if (payoutMode === "cash" && cashEach * qty > 200) {
      const proceed = window.confirm("Cash payout is over $200. A purchase agreement will open after intake.");
      if (!proceed) {
        purchaseLock.current = false;
        return;
      }
    }
    setBusy(true);
    try {
      const posted = await postBuy({
        payoutMode,
        customer: { name: "Quick Buy", phone: "", email: "", under18: false },
        sourceType: "quick_buy",
        skipShopify: input.syncShopify === false,
        lines: [{
          id: `${variant.id}-${nextCondition}-${Date.now()}`,
          kind: "single",
          variantId: variant.id,
          title: `${variant.name} · ${variant.setName} #${variant.number}`,
          prefix: variant.prefix,
          finish: variant.finish,
          condition: nextCondition,
          qty,
          market: variant.market,
          hotlist: Boolean(input.hotlist),
          newSet: Boolean(variant.newSet),
          cashEach,
          creditEach,
          scaleCashEach: cash.offer,
          scaleCreditEach: credit.offer,
          priceEdited: input.paidEach != null,
          bulk: cash.bulk,
          paused: cash.paused,
          ownerApproval: variant.market > 250,
          cap,
          capUsed: inventory + qty,
          name: variant.name,
          setName: variant.setName,
          setCode: variant.setCode,
          number: variant.number,
          imageUrl: variant.imageUrl,
          imageTcgId: variant.imageTcgId,
          scryfallId: variant.scryfallId,
          linePayout: payoutMode,
        }],
      });
      const buy = posted.buy;
      const stockIds = posted.stock.map((item) => item.id);
      setQuery("");
      searchRef.current?.focus();
      setOpenPrinting(null);
      setData((current) => {
        if (!current) return current;
        return {
          ...current,
          inventory: { ...current.inventory, [variant.id]: (current.inventory[variant.id] ?? 0) + qty },
        };
      });
      const shopify = posted.shopifyStatus === "queued"
        ? "Shopify sync queued"
        : posted.shopifyStatus === "dry_run" || buy.shopify?.status === "skipped"
          ? (buy.shopify?.error?.includes("Dry Run") || posted.shopifyStatus === "dry_run" ? "Dry Run ON — Shopify push skipped" : "Shopify push skipped")
          : buy.shopify?.status === "synced"
            ? "Synced to Shopify POS"
            : `Shopify sync failed: ${buy.shopify?.error ?? "retry from Buy History"}`;
      setToast({ buyId: buy.id, printLabel: input.printLabel !== false, shopify, stockIds });
      if (input.printLabel !== false && stockIds.length) openDymoPdf({ ids: stockIds });
      if (buy.agreementRequired || buy.ownerApproval) setCompletion(buy);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Quick Buy failed");
    } finally {
      purchaseLock.current = false;
      setBusy(false);
    }
  }

  async function togglePause() {
    const next = !newSetPause;
    const response = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ newSetPause: next }),
    });
    if (response.ok) setNewSetPause(next);
  }

  async function previewShopify(variant: CardVariant) {
    const cash = priceSingle({
      prefix: variant.prefix,
      market: variant.market,
      condition: labelCondition,
      payout: "cash",
    });
    const response = await fetch("/api/shopify/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        variantId: variant.id,
        condition: labelCondition,
        retailPrice: variant.market,
        cost: cash.offer,
        quantity: 1,
        distributor,
      }),
    });
    const json = await response.json();
    setShopifyPreview(JSON.stringify(json.preview ?? json, null, 2));
  }

  if (error) {
    return (
      <main className="citadel-main">
        <p className="bad-text">{error}</p>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="citadel-main">
        <p className="muted">Opening the Citadel…</p>
      </main>
    );
  }

  const shopifyConnected = data.shopifyMode === "live";
  const quotePanel = (
    <QuotePanel
      payout={payout}
      setPayout={setPayout}
      lines={lines}
      setLines={setLines}
      cashTotal={cashTotal}
      creditTotal={creditTotal}
      payoutTotal={payoutTotal}
      ownerApproval={ownerApproval}
      agreementRequired={agreementRequired}
      customer={customer}
      setCustomer={setCustomer}
      busy={busy}
      shopifyConnected={shopifyConnected}
      onQty={changeLineQty}
      onComplete={completeBuy}
      staffNotes={staffNotes}
      setStaffNotes={setStaffNotes}
      savedQuoteId={savedQuoteId}
      customerView={customerView}
      setCustomerView={setCustomerView}
      onSave={() => saveCurrentQuote("Draft").catch((err: unknown) => setNotice(err instanceof Error ? err.message : "Save failed"))}
      onRefresh={() => refreshQuotePrices().catch((err: unknown) => setNotice(err instanceof Error ? err.message : "Refresh failed"))}
      onSetCondition={setAllConditions}
    />
  );

  return (
    <div className="citadel-shell">
      <header className="citadel-top no-print">
        <div className="brand-lockup">
          <CitadelEmblem />
          <div className="brand-mark">
            <strong>THE CLOCKWORK</strong>
            <span>CITADEL</span>
            <em className="build-badge">{BUILD_VERSION}</em>
          </div>
        </div>
        <nav className="top-nav" aria-label="Citadel sections">
          {(
            [
              ["counter", "Counter"],
              ["quotes", "Quotes"],
              ["inventory", "Inventory"],
              ["dashboard", "Dashboard"],
            ] as Array<[Tab, string]>
          ).map(([id, label]) => (
            <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="top-status">
          <span title={syncDetail || syncLabel}>
            <i className={`status-dot ${syncLive ? "" : "off"}`} />
            <span className="sync-label">{syncLabel}</span>
          </span>
          <span>
            <i className={`status-dot ${shopifyConnected ? "" : "off"}`} />
            {shopifyConnected ? "Shopify: Connected" : "Shopify: Not connected"}
          </span>
          {dryRun ? <span className="badge warn">Dry Run</span> : null}
          <button className="gear-btn" aria-label="Settings" onClick={() => setSettingsOpen(true)}>⚙</button>
        </div>
      </header>

      <main className="citadel-main">
        {notice ? <p className="warn-text" style={{ padding: "10px 16px 0" }}>{notice}</p> : null}

        {tab === "counter" ? (
          <div className="counter-workspace">
            <section className="gallery-pane counter-lane">
              <div className="game-pills">
                {GAME_FILTERS.map(([id, label]) => (
                  <button key={id} className={game === id ? "active" : ""} onClick={() => setGame(id)}>
                    {label}
                  </button>
                ))}
              </div>
              <input
                ref={searchRef}
                className="search-field counter-search"
                placeholder="Search cards, sets, or numbers"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(event) => {
                  const groups = groupPrintings(filtered);
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setHighlight((value) => Math.min(groups.length - 1, value + 1));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setHighlight((value) => Math.max(0, value - 1));
                  } else if (event.key === "Enter" && groups[highlight]) {
                    event.preventDefault();
                    if (quickLog) logPurchase({ variant: defaultFinish(groups[highlight]), payout: quickPayout });
                    else setOpenPrinting(groups[highlight]);
                    if (quickLog) {
                      setQuery("");
                      searchRef.current?.focus();
                    }
                  }
                }}
              />
              <div className="quick-buy-row">
                <button className={`chip ${quickLog ? "active" : ""}`} onClick={() => setQuickLog((value) => !value)}>
                  Quick Buy — one-click NM buy at Scale DA, auto-clear search
                </button>
                <button className={`chip ${quickPayout === "cash" ? "active" : ""}`} onClick={() => setQuickPayout("cash")}>Cash</button>
                <button className={`chip ${quickPayout === "credit" ? "active" : ""}`} onClick={() => setQuickPayout("credit")}>Store Credit</button>
                <button className="chip" onClick={() => setCustomOpen(true)}>+ Custom Card</button>
              </div>
              {query.trim().length < 2 ? (
                <div style={{ marginTop: 12 }}>
                  <div className="chip-row">
                    <strong>Recent Searches</strong>
                    {recent.length ? (
                      <button className="chip" onClick={() => { setRecent([]); window.localStorage.removeItem("citadel-recent-searches"); }}>
                        Clear
                      </button>
                    ) : null}
                  </div>
                  <div className="chip-row" style={{ marginTop: 8 }}>
                    {recent.map((item) => (
                      <button key={item} className="chip" onClick={() => setQuery(item)}>{item}</button>
                    ))}
                  </div>
                  {news.length ? (
                    <div style={{ marginTop: 12 }}>
                      <strong>TCG Market News</strong>
                      {news.map((item) => (
                        <p key={item.url} style={{ margin: "6px 0" }}>
                          <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {searchFallback ? <p className="warn-text">Showing matches from other games. Each card keeps its game badge.</p> : null}
              {query.trim().length < 2 ? (
                <p className="muted">Search JustTCG by card name, set, or collector number.</p>
              ) : null}
              {searching ? <p className="muted">Searching JustTCG…</p> : null}
              {searchNote && query.trim().length >= 2 ? <p className="muted">{searchNote}</p> : null}
              {query.trim().length >= 2 && !searching && filtered.length === 0 ? (
                <p className="warn-text">No cards matched “{query.trim()}”.</p>
              ) : null}
              <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
                <input type="checkbox" checked={hotlistDefault} onChange={(e) => setHotlistDefault(e.target.checked)} />
                Hotlist +5 pts (never raises copy cap)
              </label>
              <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
                <input type="checkbox" checked={newSetPause} onChange={togglePause} />
                New Set Days 1–14: Pause instead of −10 pts
              </label>
              {searching ? null : (
                <PrintingList
                  groups={groupPrintings(filtered)}
                  highlight={highlight}
                  onOpen={(group) => {
                    if (quickLog) {
                      logPurchase({ variant: defaultFinish(group), payout: quickPayout });
                    } else {
                      setOpenPrinting(group);
                    }
                  }}
                />
              )}
              <div className="secondary-links">
                <button type="button" onClick={() => setTab("sealed")}>Sealed intake</button>
                <button type="button" onClick={() => setTab("slabs")}>Pokémon slabs</button>
                <button type="button" onClick={() => setTab("labels")}>DYMO labels</button>
              </div>
            </section>
          </div>
        ) : null}

        {tab === "sealed" ? (
          <div className="grid-2">
            <section className="panel">
              <h2 style={{ marginTop: 0 }}>Sealed intake</h2>
              <p className="muted">In-print 50/60 · Out-of-print 60/70 · max 2 units per SKU · cash ceiling at distributor cost.</p>
              <div className="panel" style={{ marginBottom: 12 }}>
                <strong>5-point tamper checklist</strong>
                {TAMPER_CHECKLIST.map((item, i) => (
                  <label key={item} style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <input
                      type="checkbox"
                      checked={tamper[i]}
                      onChange={(e) => setTamper(tamper.map((v, idx) => (idx === i ? e.target.checked : v)))}
                    />
                    {item}
                  </label>
                ))}
              </div>
              {data.sealed.map((sku) => {
                const cash = priceSealed({ ...sku, payout: "cash" });
                const credit = priceSealed({ ...sku, payout: "credit" });
                const used = data.sealedInventory[sku.sku] ?? 0;
                return (
                  <div className="card-row" key={sku.sku}>
                    <div>
                      <strong>{sku.name}</strong>
                      <div className="muted">
                        {sku.status} · market {formatMoney(sku.market)}
                        {sku.distributorCost ? ` · distro ${formatMoney(sku.distributorCost)}` : ""}
                      </div>
                      <div className="chip-row" style={{ marginTop: 6 }}>
                        <span className={`badge ${used >= 2 ? "bad" : ""}`}>{used}/2 units</span>
                        {cash.ceilingApplied ? <span className="badge warn">Cash ceiling</span> : null}
                        {sku.market > 250 ? <span className="badge bad">Owner approval</span> : null}
                      </div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div className="money">{formatMoney(payout === "cash" ? cash.offer : credit.offer)}</div>
                      <button className="btn" style={{ marginTop: 8 }} onClick={() => addSealed(sku)}>
                        Add
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
            <div className="quote-pane">{quotePanel}</div>
          </div>
        ) : null}

        {tab === "slabs" ? (
          <div className="grid-2">
            <section className="panel">
              <h2 style={{ marginTop: 0 }}>Pokémon slabs</h2>
              <p className="muted">Buys start at $50 comps. Modern ≤8 and any slab under $50 auto-pass.</p>
              {data.slabs.map((slab) => {
                const cash = priceSlab({ ...slab, payout: "cash" });
                const credit = priceSlab({ ...slab, payout: "credit" });
                return (
                  <div className="card-row" key={slab.id}>
                    <div>
                      <strong>
                        {slab.company} {slab.grade}
                        {slab.pristine ? " Pristine" : ""} · {slab.name}
                      </strong>
                      <div className="muted">
                        {slab.setName} #{slab.number} · comp {formatMoney(slab.comp)}
                        {slab.vintageWotc ? " · Vintage WotC" : " · Modern"}
                      </div>
                      <div className="muted">{cash.reason}</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div className="money">{cash.accepted ? formatMoney(payout === "cash" ? cash.offer : credit.offer) : "Pass"}</div>
                      <button className="btn" style={{ marginTop: 8, opacity: cash.accepted ? 1 : 0.45 }} disabled={!cash.accepted} onClick={() => addSlab(slab)}>
                        {cash.accepted ? "Add" : "Auto-Pass"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
            <div className="quote-pane">{quotePanel}</div>
          </div>
        ) : null}

        {tab === "labels" ? (
          <section className="panel">
            <h2 style={{ marginTop: 0 }}>DYMO LabelWriter 550 · 2″ × 1″</h2>
            <p className="muted">Print labels from Quick Buy, Inventory, or an accepted quote. Citadel opens a true-size 2″ × 1″ PDF for the LabelWriter 550.</p>
            <button className="btn" onClick={() => { setTab("inventory"); setInventoryView("stock"); }}>Open Inventory</button>
          </section>
        ) : null}

        {tab === "quotes" ? (
          <QuotesPanel
            seedLine={quoteSeed}
            onSeedConsumed={() => setQuoteSeed(null)}
            onViewInventory={() => { setTab("inventory"); setInventoryView("stock"); }}
          />
        ) : null}

        {tab === "inventory" ? (
          <>
            <div className="chip-row" style={{ padding: "12px 16px 0" }}>
              {([["stock", "Stock"], ["history", "Buy History"], ["receiving", "Receiving"], ["prices", "Price Sync"]] as Array<[InventoryView, string]>).map(([id, label]) => (
                <button key={id} className={`chip ${inventoryView === id ? "active" : ""}`} onClick={() => setInventoryView(id)}>{label}</button>
              ))}
            </div>
            {inventoryView === "stock" ? <InventoryPanel initialStatus={inventoryStatus} /> : null}
            {inventoryView === "receiving" ? <ReceivingPanel /> : null}
            {inventoryView === "prices" ? <PriceSyncPanel /> : null}
            {inventoryView === "history" ? (
          <section className="panel" style={{ marginTop: 14 }}>
            <h2 style={{ marginTop: 0 }}>Cash ledger</h2>
            {ledgerLoading ? <p className="muted">Loading buy history…</p> : null}
            {!ledgerLoading && ledger.length === 0 ? <p className="muted">No completed buys yet. Finish a quote on the Counter tab.</p> : null}
            {ledger.map((buy) => (
              <div className="card-row" key={buy.id}>
                <div>
                  <strong>{buy.id}</strong>
                  {buy.voidedAt ? <span className="badge bad" style={{ marginLeft: 8 }}>Voided</span> : null}
                  <div className="muted">
                    {new Date(buy.createdAt).toLocaleString()} · {buy.payoutMode} · {buy.customer.name || "Walk-in"}
                    {buy.voidedAt ? ` · voided ${new Date(buy.voidedAt).toLocaleString()}` : ""}
                  </div>
                  <div className="quote-thumb-row">
                    {buy.lines.filter((line) => line.kind === "single" && (line.name || line.title)).map((line) => (
                      <CardImage
                        key={`${buy.id}-${line.id}`}
                        src={cardImageSrc({
                          prefix: line.prefix ?? "MTG",
                          name: line.name ?? line.title,
                          setName: line.setName ?? "",
                          setCode: line.setCode ?? "",
                          number: line.number ?? "",
                          imageUrl: line.imageUrl,
                          imageTcgId: line.imageTcgId || tcgplayerIdFromStock({ prefix: line.prefix, variantId: line.variantId }),
                          scryfallId: line.scryfallId,
                        })}
                        alt={line.name ?? line.title}
                      />
                    ))}
                  </div>
                  {buy.agreementRequired ? (
                    <Link href={`/agreement/${buy.id}`} className="warn-text">
                      Print purchase agreement
                    </Link>
                  ) : null}
                  <div className={buy.shopify?.status === "synced" ? "good-text" : "warn-text"}>
                    {buy.shopify?.progress?.total
                      ? `${buy.shopify.progress.posted} of ${buy.shopify.progress.total} posted to Shopify`
                      : `Shopify: ${buy.shopify?.status ?? "not synced"}`}
                    {buy.shopify?.error ? ` · ${buy.shopify.error}` : ""}
                  </div>
                  {buy.shopify?.products?.filter((product) => product.error).map((product) => (
                    <div className="muted" key={`${buy.id}-${product.lineId}`}>{product.title}: {product.error}</div>
                  ))}
                  {!buy.voidedAt && buy.shopify?.status !== "synced" ? (
                    <button className="btn secondary" style={{ marginTop: 8 }} onClick={() => retryShopify(buy.id)}>
                      Retry Shopify Sync
                    </button>
                  ) : null}
                </div>
                <div>
                  <div className="money">{formatMoney(buy.payoutTotal)}</div>
                  {!buy.voidedAt ? (
                  <button className="btn secondary" style={{ marginTop: 8 }} onClick={async () => {
                    if (!window.confirm(`Void buy ${buy.id}? It stays in Buy History as Voided.`)) return;
                    const response = await fetch(`/api/ledger/${buy.id}`, { method: "DELETE" });
                    const json = (await response.json().catch(() => null)) as { warning?: string } | null;
                    if (!response.ok) return;
                    if (json?.warning) window.alert(json.warning);
                    setLedger((current) => current.map((item) => item.id === buy.id ? { ...item, voidedAt: new Date().toISOString() } : item));
                  }}>Void / Delete</button>
                  ) : null}
                </div>
              </div>
            ))}
          </section>
            ) : null}
          </>
        ) : null}
        {tab === "dashboard" ? (
          <DashboardPanel
            onOpenSold={() => { setInventoryStatus("sold"); setInventoryView("stock"); setTab("inventory"); }}
            onOpenStock={() => { setInventoryStatus("in_stock"); setInventoryView("stock"); setTab("inventory"); }}
          />
        ) : null}

        {settingsOpen ? (
          <div className="modal-backdrop no-print" onClick={() => setSettingsOpen(false)}>
            <div className="modal-card settings-drawer" onClick={(event) => event.stopPropagation()}>
              <button className="modal-close" onClick={() => setSettingsOpen(false)} aria-label="Close settings">×</button>
              <SettingsPanel
                dryRun={dryRun}
                onDryRun={setDryRun}
                shopifyConnected={shopifyConnected}
                shopifyPanel={(
              <section className="panel" style={{ marginTop: 14 }}>
            <h2 style={{ marginTop: 0 }}>Shopify POS intake</h2>
            <p className="muted">
              Store 31ihab-hr.myshopify.com · Location Clockwork Gaming · publish only to Point of Sale. Online Store and Shop stay off.
            </p>
            <div className="chip-row" style={{ marginBottom: 12 }}>
              <button className={`chip ${distributor === "Buylist" ? "active" : ""}`} onClick={() => setDistributor("Buylist")}>
                Buylist
              </button>
              <button className={`chip ${distributor === "Trade-In" ? "active" : ""}`} onClick={() => setDistributor("Trade-In")}>
                Trade-In
              </button>
              {CONDITIONS.map((c) => (
                <button key={c} className={`chip ${labelCondition === c ? "active" : ""}`} onClick={() => setLabelCondition(c)}>
                  {c}
                </button>
              ))}
            </div>
            {filtered.slice(0, 12).map((variant) => (
              <div className="card-row" key={variant.id}>
                <div>
                  <strong>
                    {shopifyTitle(variant.prefix, variant.name, variant.setName, variant.number, variant.finish, labelCondition)}
                  </strong>
                  <div className="muted">
                    SKU {skuFor(variant.prefix, variant.tcgId, variant.finish, labelCondition)} · {GAMES[variant.prefix].vendor}
                  </div>
                </div>
                <button className="btn secondary" onClick={() => previewShopify(variant)}>
                  Preview payload
                </button>
              </div>
            ))}
            {ledger.length === 0 ? null : (
              <div style={{ marginBottom: 12 }}>
                <strong>Recent buys</strong>
                {ledger.slice(0, 8).map((buy) => (
                  <div className="card-row" key={buy.id}>
                    <div>
                      <div>{buy.id}</div>
                      <div className={buy.shopify?.status === "synced" ? "good-text" : "warn-text"}>
                        {buy.shopify?.progress?.total
                          ? `${buy.shopify.progress.posted} of ${buy.shopify.progress.total} posted to Shopify`
                          : `Shopify: ${buy.shopify?.status ?? "not synced"}`}
                        {buy.shopify?.error ? ` · ${buy.shopify.error}` : ""}
                      </div>
                    </div>
                    {buy.shopify?.status !== "synced" ? (
                      <button className="btn secondary" onClick={() => retryShopify(buy.id)}>
                        Retry Shopify Sync
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            {shopifyPreview ? (
              <pre
                style={{
                  whiteSpace: "pre-wrap",
                  background: "#0b0907",
                  padding: 12,
                  borderRadius: 12,
                  overflow: "auto",
                  fontSize: 12,
                }}
              >
                {shopifyPreview}
              </pre>
            ) : null}
              </section>
                )}
              />
            </div>
          </div>
        ) : null}

        {tab === "counter" ? (
          <section className="panel" style={{ marginTop: 14 }}>
            <h3 style={{ marginTop: 0 }}>Locked buy scale DA · {BUY_SCALE_LOCKED_ON}</h3>
            <div className="muted">Singles as % of TCGplayer Market, cash / store credit. Under $1.00 goes to the bulk bin.</div>
            {SINGLES_SCALE.map((band) => (
              <div key={band.label} className="card-row">
                <span>{band.label}</span>
                <span className="money">
                  {band.cash === 0 ? "Bulk" : `${Math.round(band.cash * 100)}% / ${Math.round(band.credit * 100)}%`}
                </span>
              </div>
            ))}
          </section>
        ) : null}

        <p className="muted no-print" style={{ marginTop: 18 }}>
          Customer estimates: <Link href="/estimate">/estimate</Link>
        </p>
      </main>

      {customOpen ? (
        <CustomCardModal
          onClose={() => setCustomOpen(false)}
          onAdd={(line) => {
            setQuoteSeed(line);
            setCustomOpen(false);
            setTab("quotes");
          }}
        />
      ) : null}

      {openPrinting ? (
        <PrintingModal
          group={openPrinting}
          payout={quickPayout}
          hotlistDefault={hotlistDefault}
          inventory={data.inventory}
          quoteQty={quoteQty}
          newSetPause={newSetPause}
          mode="counter"
          onClose={() => setOpenPrinting(null)}
          onAdd={(variant, nextCondition, qty, hotlist, paidEach, linePayout) => addSingle(variant, nextCondition, qty, hotlist, paidEach, linePayout)}
          busy={busy}
          onLogPurchase={(input: LogPurchaseInput) => logPurchase(input)}
          onStartQuote={(input: LogPurchaseInput) => {
            setQuoteSeed(quoteLineFromVariant(input.variant, input.condition, input.qty, input.hotlist, input.paidEach, input.payout));
            setOpenPrinting(null);
            setTab("quotes");
          }}
          onStep={(direction) => {
            const groups = groupPrintings(filtered);
            const index = groups.findIndex((group) => group.key === openPrinting.key);
            const next = groups[index + direction];
            if (next) setOpenPrinting(next);
          }}
        />
      ) : null}

      {toast ? (
        <div className="quick-toast no-print" role="status">
          <span>Quick Buy {toast.buyId} logged. {toast.shopify}</span>
          {toast.shopify.startsWith("Shopify sync failed") ? (
            <button className="btn secondary" onClick={() => { setTab("inventory"); setInventoryView("history"); setToast(null); }}>Retry Shopify Sync</button>
          ) : null}
          {toast.printLabel ? <button className="btn secondary" onClick={() => { openDymoPdf({ ids: toast.stockIds, buyId: toast.buyId }); setToast(null); }}>Print DYMO Label</button> : null}
          <button className="btn secondary" onClick={() => { setTab("inventory"); setToast(null); }}>View in Inventory</button>
          <button className="icon-btn" onClick={() => setToast(null)}>✕</button>
        </div>
      ) : null}

      {completion ? (
        <div className="modal-backdrop no-print" onClick={() => setCompletion(null)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h2>Intake complete</h2>
            <p>{completion.id} · {formatMoney(completion.payoutTotal)}</p>
            <div className="chip-row">
              <button className="btn" onClick={() => { openDymoPdf({ buyId: completion.id }); setCompletion(null); }}>Print DYMO Labels</button>
              <button className="btn secondary" onClick={() => { setTab("inventory"); setCompletion(null); }}>View in Inventory</button>
              {completion.agreementRequired ? <a className="btn secondary" href={`/agreement/${completion.id}`}>Open Agreement</a> : null}
              <button className="btn secondary" onClick={() => { setCompletion(null); setTab("counter"); setQuery(""); }}>Start Next Buy</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function QuotePanel(props: {
  payout: PayoutMode;
  setPayout: (mode: PayoutMode) => void;
  lines: QuoteLine[];
  setLines: (lines: QuoteLine[]) => void;
  cashTotal: number;
  creditTotal: number;
  payoutTotal: number;
  ownerApproval: boolean;
  agreementRequired: boolean;
  customer: CustomerInfo;
  setCustomer: (c: CustomerInfo) => void;
  busy: boolean;
  shopifyConnected: boolean;
  onQty: (lineId: string, qty: number) => void;
  onComplete: () => void;
  staffNotes: string;
  setStaffNotes: (value: string) => void;
  savedQuoteId: string;
  customerView: boolean;
  setCustomerView: (value: boolean) => void;
  onSave: () => void;
  onRefresh: () => void;
  onSetCondition: (condition: Condition) => void;
}) {
  const copies = props.lines.reduce((sum, line) => sum + line.qty, 0);
  const capped = props.lines.filter((line) => line.capUsed >= line.cap);

  function nearestDollar() {
    props.setLines(
      props.lines.map((line) => {
        const total = (props.payout === "cash" ? line.cashEach : line.creditEach) * line.qty;
        const nearest = Math.round(total);
        if (nearest === Math.floor(total)) return roundLineTotal(line, props.payout, "down");
        if (nearest === Math.ceil(total) && total !== Math.floor(total)) {
          return total - Math.floor(total) >= 0.5
            ? roundLineTotal(line, props.payout, "up")
            : roundLineTotal(line, props.payout, "down");
        }
        return line;
      }),
    );
  }

  return (
    <section id="quote-panel">
      <div className="quote-head">
        <h2>{props.customerView ? "Customer view" : "Live quote"}</h2>
        <span className="muted">
          {props.savedQuoteId ? `${props.savedQuoteId} · ` : ""}
          {props.lines.length} card{props.lines.length === 1 ? "" : "s"} · {copies} {copies === 1 ? "copy" : "copies"}
        </span>
      </div>
      {props.customerView ? null : (
        <div className="chip-row" style={{ marginBottom: 10 }}>
          {CONDITIONS.map((condition) => (
            <button key={condition} className="chip" onClick={() => props.onSetCondition(condition)}>{condition}</button>
          ))}
          <button className="chip" onClick={() => props.setPayout("cash")}>All Cash</button>
          <button className="chip" onClick={() => props.setPayout("credit")}>All Credit</button>
          <button className="chip" onClick={props.onRefresh}>Refresh Prices</button>
          <button className="chip" onClick={props.onSave}>Save quote</button>
          <button className="chip" onClick={() => props.setCustomerView(true)}>Customer View</button>
        </div>
      )}
      {props.customerView ? (
        <button className="chip" onClick={() => props.setCustomerView(false)}>Back to staff quote</button>
      ) : null}
      {props.lines.length === 0 ? <p className="muted">Search a card and add it to start a quote.</p> : null}
      {props.lines.map((line) => (
        <div className="quote-line" key={line.id}>
          {line.kind === "single" && line.name ? (
            <CardImage
              src={cardImageSrc({
                prefix: line.prefix ?? "MTG",
                name: line.name,
                setName: line.setName ?? "",
                setCode: line.setCode ?? "",
                number: line.number ?? "",
                imageUrl: line.imageUrl,
                imageTcgId: line.imageTcgId,
                scryfallId: line.scryfallId,
              })}
              alt={`${line.name} thumbnail`}
            />
          ) : (
            <span />
          )}
          <div>
            <strong>{line.name ?? line.title}</strong>
            <div className="muted">
              {line.prefix ? GAMES[line.prefix].name : line.kind}
              {line.setCode || line.number ? ` · ${line.setCode ?? ""} #${line.number ?? ""}` : ""}
            </div>
            <div className="chip-row" style={{ marginTop: 6 }}>
              {line.condition ? <span className="pill">{line.condition}</span> : null}
              {line.finish && line.prefix ? <span className="pill">{finishLabel(line.prefix, line.finish)}</span> : null}
              {line.bulk ? <span className="pill">Bulk bin</span> : null}
              {line.paused ? <span className="pill">Paused</span> : null}
            </div>
            {line.ownerApproval ? <div className="bad-text">Owner approval required</div> : null}
            {props.customerView ? (
              <div className="muted">qty {line.qty}</div>
            ) : (
            <div className="quote-line-controls">
              <label className="quote-check">
                <input
                  type="checkbox"
                  checked={line.accepted !== false}
                  onChange={(event) =>
                    props.setLines(props.lines.map((item) => (item.id === line.id ? { ...item, accepted: event.target.checked } : item)))
                  }
                />
                Accept
              </label>
              <input
                className="price-input"
                type="number"
                step="0.01"
                min="0"
                aria-label={`Offer for ${line.title}`}
                value={props.payout === "cash" ? line.cashEach : line.creditEach}
                onChange={(e) =>
                  props.setLines(
                    props.lines.map((item) =>
                      item.id === line.id ? setLineUnit(item, props.payout, Number(e.target.value)) : item,
                    ),
                  )
                }
              />
              {line.priceEdited ? (
                <span className="was-now">
                  <s>{formatMoney(props.payout === "cash" ? (line.scaleCashEach ?? line.cashEach) : (line.scaleCreditEach ?? line.creditEach))}</s>
                  <strong>{formatMoney(props.payout === "cash" ? line.cashEach : line.creditEach)}</strong>
                </span>
              ) : null}
              <div className="stepper">
                <button type="button" aria-label={`Decrease quantity for ${line.title}`} onClick={() => props.onQty(line.id, line.qty - 1)}>
                  −
                </button>
                <span>{line.qty}</span>
                <button type="button" aria-label={`Increase quantity for ${line.title}`} onClick={() => props.onQty(line.id, line.qty + 1)}>
                  +
                </button>
              </div>
              <button className="icon-btn" aria-label={`Remove ${line.title}`} onClick={() => props.setLines(props.lines.filter((item) => item.id !== line.id))}>
                ×
              </button>
            </div>
            )}
            {line.priceEdited ? (
              <div className="muted" style={{ marginTop: 4 }}>
                Edited · scale {formatMoney(props.payout === "cash" ? (line.scaleCashEach ?? line.cashEach) : (line.scaleCreditEach ?? line.creditEach))}
                <button className="btn secondary" style={{ marginLeft: 6 }} onClick={() => props.setLines(props.lines.map((item) => (item.id === line.id ? resetLinePrice(item) : item)))}>
                  Reset
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ))}
      {!props.customerView && capped.length ? (
        <div className="cap-banner" role="status">
          <span aria-hidden="true">⚠</span>
          <span>
            Copy cap reached · {capped.map((line) => `${line.name ?? line.title} (max ${line.cap})`).join(", ")}. Review before completing.
          </span>
        </div>
      ) : null}
      <div className="offer-cards">
        <button className={`offer-card cash ${props.payout === "cash" ? "selected" : ""}`} onClick={() => props.setPayout("cash")}>
          <span>Cash {props.payout === "cash" ? "●" : "○"}</span>
          <span className="money">{formatMoney(props.cashTotal)}</span>
        </button>
        <button className={`offer-card credit ${props.payout === "credit" ? "selected" : ""}`} onClick={() => props.setPayout("credit")}>
          <span>Store credit {props.payout === "credit" ? "●" : "○"}</span>
          <span className="money">{formatMoney(props.creditTotal)}</span>
        </button>
      </div>
      {props.customerView ? null : (
      <div className="round-row">
        <span>Rounding</span>
        <div className="chip-row">
          <button className="chip" onClick={() => props.setLines(resetQuotePrices(props.lines))}>Exact</button>
          <button className="chip" onClick={() => props.setLines(roundQuoteTotal(props.lines, props.payout, "down"))}>Round down</button>
          <button className="chip" onClick={nearestDollar}>Nearest $1</button>
          <button className="chip" onClick={() => props.setLines(roundQuoteTotal(props.lines, props.payout, "up"))}>Round up</button>
        </div>
      </div>
      )}
      {props.ownerApproval && !props.customerView ? <p className="bad-text">Owner Approval Required — a card or this quote is over $250.</p> : null}
      {props.payout === "credit" ? <p className="muted">Store credit does not require a cash receipt or parent signature.</p> : null}
      {props.agreementRequired ? (
        <p className="warn-text">Cash payout over $200: a printable Purchase Agreement will generate after intake.</p>
      ) : null}
      {props.customerView ? (
        <p className="muted">Clockwork Gaming · {props.customer.name || "Customer"} · estimates only.</p>
      ) : (
      <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
        <input className="field" placeholder="Customer name" value={props.customer.name} onChange={(e) => props.setCustomer({ ...props.customer, name: e.target.value })} />
        <input className="field" placeholder="Phone" value={props.customer.phone} onChange={(e) => props.setCustomer({ ...props.customer, phone: e.target.value })} />
        <input className="field" placeholder="Email" value={props.customer.email} onChange={(e) => props.setCustomer({ ...props.customer, email: e.target.value })} />
        <input className="field" placeholder="Internal staff notes" value={props.staffNotes} onChange={(e) => props.setStaffNotes(e.target.value)} />
        <label className="muted" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={props.customer.under18} onChange={(e) => props.setCustomer({ ...props.customer, under18: e.target.checked })} />
          Customer is under 18
        </label>
      </div>
      )}
      {props.customerView ? null : (
      <button className="btn complete-btn" disabled={!props.lines.some((line) => line.accepted !== false) || props.busy} onClick={props.onComplete}>
        {props.busy ? "Completing intake…" : props.lines.some((line) => line.accepted === false) ? "Accept Selected →" : "Complete intake →"}
      </button>
      )}
      {props.customerView ? null : (
        <button
          className="btn secondary"
          style={{ width: "100%", marginTop: 8 }}
          onClick={() => {
            const summary = props.lines
              .map((line) => `${line.name ?? line.title} ${line.condition ?? ""} x${line.qty}`)
              .join("%0D%0A");
            window.location.href = `mailto:${props.customer.email}?subject=${encodeURIComponent(`Clockwork quote ${props.savedQuoteId || ""}`)}&body=${summary}%0D%0ACash ${props.cashTotal}%0D%0AStore credit ${props.creditTotal}`;
          }}
        >
          Email Quote
        </button>
      )}
      {props.customerView ? null : (
      <div className="quote-footer">
        <span>Barcode labels available</span>
        <span>{props.shopifyConnected ? "Shopify: Connected" : "Shopify: Not connected"}</span>
      </div>
      )}
    </section>
  );
}

function CustomCardModal({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (line: QuoteLine) => void;
}) {
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState<GamePrefix>("MTG");
  const [setLabel, setSetLabel] = useState("");
  const [finish, setFinish] = useState("Normal");
  const [condition, setCondition] = useState<Condition>("NM");
  const [qty, setQty] = useState(1);
  const [market, setMarket] = useState(0);
  const [cashEach, setCashEach] = useState(0);
  const [creditEach, setCreditEach] = useState(0);
  const [error, setError] = useState("");

  async function submit() {
    setError("");
    const response = await fetch("/api/custom-card", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, prefix, setName: setLabel, finish, condition, qty, market, cashEach, creditEach }),
    });
    const json = (await response.json()) as {
      variant?: CardVariant;
      cashEach?: number;
      creditEach?: number;
      cap?: number;
      error?: string;
    };
    if (!response.ok || !json.variant) {
      setError(json.error ?? "Could not add custom card");
      return;
    }
    onAdd({
      id: `${json.variant.id}-${condition}`,
      kind: "single",
      variantId: json.variant.id,
      title: `${json.variant.name} · ${json.variant.setName}`,
      prefix,
      finish,
      condition,
      qty,
      market,
      hotlist: false,
      newSet: false,
      cashEach: json.cashEach ?? cashEach,
      creditEach: json.creditEach ?? creditEach,
      scaleCashEach: json.cashEach ?? cashEach,
      scaleCreditEach: json.creditEach ?? creditEach,
      priceEdited: true,
      bulk: false,
      paused: false,
      ownerApproval: market > 250,
      cap: json.cap ?? 4,
      capUsed: qty,
      name,
      setName: json.variant.setName,
      setCode: "CUSTOM",
      number: "",
      custom: true,
      accepted: true,
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close custom card">×</button>
        <h2>Custom card</h2>
        <div style={{ display: "grid", gap: 8 }}>
          <input className="field" placeholder="Card name" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="field" value={prefix} onChange={(e) => setPrefix(e.target.value as GamePrefix)}>
            {GAME_FILTERS.filter(([id]) => id !== "ALL").map(([id, label]) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
          <input className="field" placeholder="Set / notes" value={setLabel} onChange={(e) => setSetLabel(e.target.value)} />
          <input className="field" placeholder="Variant / finish" value={finish} onChange={(e) => setFinish(e.target.value)} />
          <div className="chip-row">
            {CONDITIONS.map((value) => (
              <button key={value} className={`chip ${condition === value ? "active" : ""}`} onClick={() => setCondition(value)}>{value}</button>
            ))}
          </div>
          <input className="field" type="number" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} />
          <input className="field" type="number" min={0} step="0.01" placeholder="Market price" value={market} onChange={(e) => setMarket(Number(e.target.value))} />
          <input className="field" type="number" min={0} step="0.01" placeholder="Cash offer" value={cashEach} onChange={(e) => setCashEach(Number(e.target.value))} />
          <input className="field" type="number" min={0} step="0.01" placeholder="Credit offer" value={creditEach} onChange={(e) => setCreditEach(Number(e.target.value))} />
          {error ? <p className="bad-text">{error}</p> : null}
          <button className="btn" onClick={submit}>Add to quote</button>
        </div>
      </div>
    </div>
  );
}
