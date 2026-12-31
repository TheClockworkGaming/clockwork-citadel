"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CitadelEmblem } from "@/components/CitadelEmblem";
import { CardImage } from "@/components/CardImage";
import { formatMoney } from "@/lib/money";
import { cardImageSrc } from "@/lib/printings";
import type { GamePrefix } from "@/lib/types";

type CustomerQuote = {
  id: string;
  customerName: string;
  cashTotal: number;
  creditTotal: number;
  lines: Array<{
    title: string;
    setName: string;
    number: string;
    condition: string;
    qty: number;
    prefix?: GamePrefix;
    name?: string;
    setCode?: string;
    imageUrl?: string;
    imageTcgId?: string;
    scryfallId?: string;
  }>;
};

export default function CustomerQuotePage() {
  const params = useParams<{ id: string }>();
  const [quote, setQuote] = useState<CustomerQuote | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/quotes/${params.id}?view=customer`)
      .then(async (response) => {
        const json = (await response.json()) as { quote?: CustomerQuote; error?: string };
        if (!response.ok || !json.quote) throw new Error(json.error ?? "Quote not found");
        setQuote(json.quote);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Quote not found"));
  }, [params.id]);

  return (
    <div className="citadel-shell">
      <header className="citadel-top">
        <div className="brand-lockup">
          <CitadelEmblem />
          <div className="brand-mark">
            <strong>THE CLOCKWORK</strong>
            <span>CITADEL</span>
          </div>
        </div>
      </header>
      <main className="secondary-screen">
        <section className="panel">
          <h1 style={{ marginTop: 0 }}>Clockwork Gaming quote</h1>
          {error ? <p className="bad-text">{error}</p> : null}
          {quote ? (
            <>
              <p>
                {quote.id}
                {quote.customerName ? ` · ${quote.customerName}` : ""}
              </p>
              {quote.lines.map((line) => (
                <div className="card-row" key={`${line.title}-${line.condition}-${line.qty}`}>
                  <div className="quote-line-main">
                    {line.name && line.prefix ? (
                      <CardImage
                        src={cardImageSrc({
                          prefix: line.prefix,
                          name: line.name,
                          setName: line.setName,
                          setCode: line.setCode ?? "",
                          number: line.number,
                          imageUrl: line.imageUrl,
                          imageTcgId: line.imageTcgId,
                          scryfallId: line.scryfallId,
                        })}
                        alt={line.title}
                      />
                    ) : null}
                    <div>
                      <strong>{line.title}</strong>
                      <div className="muted">
                        {line.setName} #{line.number || "—"} · {line.condition} · qty {line.qty}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              <div className="offer-cards" style={{ marginTop: 16 }}>
                <div className="offer-card cash selected">
                  <span>Cash</span>
                  <span className="money">{formatMoney(quote.cashTotal)}</span>
                </div>
                <div className="offer-card credit selected">
                  <span>Store credit</span>
                  <span className="money">{formatMoney(quote.creditTotal)}</span>
                </div>
              </div>
              <p className="muted">Estimates only — final offer subject to in-person condition verification and store copy caps.</p>
              <button className="btn no-print" onClick={() => window.print()}>Print</button>
            </>
          ) : null}
        </section>
      </main>
    </div>
  );
}
