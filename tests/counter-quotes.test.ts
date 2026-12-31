import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { commitBuy } from "../src/lib/buy-commit";
import { quoteLineFromVariant, repriceQuoteLine } from "../src/lib/quote-line";
import { listPublishJobs } from "../src/lib/shopify-publish-queue";
import { getQuote, saveQuote } from "../src/lib/quotes-store";
import type { CardVariant } from "../src/lib/types";

const variant: CardVariant = {
  id: "MTG-QUOTE1-NORMAL",
  cardId: "QUOTE1",
  prefix: "MTG",
  name: "Quote Builder Card",
  setName: "Test",
  setCode: "TST",
  number: "12",
  tcgId: "QUOTE1",
  finish: "Normal",
  market: 10,
  rarity: "",
};

describe("counter and quotes rework", () => {
  it("builds, edits, and removes manual quote lines", async () => {
    const first = quoteLineFromVariant(variant, "NM", 1, false, undefined, "cash");
    const second = quoteLineFromVariant({ ...variant, id: "MTG-QUOTE2-NORMAL", name: "Second Card" }, "LP", 2);
    const saved = await saveQuote({
      customerName: "Noah",
      customerEmail: "",
      customerPhone: "",
      staffNotes: "",
      payoutMode: "cash",
      lines: [first, second],
    });
    expect(saved.lines).toHaveLength(2);
    const edited = saved.lines.map((line) => (line.id === first.id ? repriceQuoteLine(line, "HP") : line)).filter((line) => line.id !== second.id);
    const updated = await saveQuote({
      id: saved.id,
      customerName: "Noah",
      customerEmail: "",
      customerPhone: "",
      staffNotes: "counter rework",
      payoutMode: "cash",
      lines: edited,
    });
    expect(updated.lines).toHaveLength(1);
    expect(updated.lines[0]?.condition).toBe("HP");
    expect((await getQuote(saved.id))?.lines[0]?.cashEach).toBe(updated.lines[0]?.cashEach);
  });

  it("accepts a quote into shopify_publish_jobs", async () => {
    const line = quoteLineFromVariant(variant, "NM", 1);
    const committed = await commitBuy({
      id: `CWBUY-QUOTEACC-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: line.cashEach,
      cashTotal: line.cashEach,
      creditTotal: line.creditEach,
      customer: { name: "Quote", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line],
      sourceType: "quote",
      quoteNumber: "Q-2026-0001",
      enqueueShopify: true,
    });
    const jobs = await listPublishJobs(committed.buy.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.status).toBe("queued");
    expect(jobs[0]?.lineId).toBe(line.id);
  });

  it("keeps Counter as a single-card lane and Quotes as the multi-card builder", () => {
    const counter = readFileSync("src/components/CitadelApp.tsx", "utf8");
    const quotes = readFileSync("src/components/QuotesPanel.tsx", "utf8");
    const modal = readFileSync("src/components/PrintingModal.tsx", "utf8");
    expect(counter).toContain("Quick Buy — one-click NM buy at Scale DA, auto-clear search");
    expect(counter).toContain("counter-lane");
    expect(counter).not.toContain("Live quote ·");
    expect(modal).toContain("Buy & Push to Shopify");
    expect(modal).toContain("Start Quote with this Card");
    expect(quotes).toContain("+ New Quote");
    expect(quotes).toContain("Search and add cards to this quote");
    expect(quotes).toContain("Accept & Push All to Shopify");
    expect(quotes).toContain("Save Draft");
    expect(quotes).toContain("Mark Sent");
  });
});
