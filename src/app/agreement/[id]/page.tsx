import Link from "next/link";
import { getBuy } from "@/lib/store";
import { formatMoney } from "@/lib/money";
import { PrintButton } from "@/components/PrintButton";

export const dynamic = "force-dynamic";

export default async function AgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const buy = await getBuy(id);

  if (!buy) {
    return (
      <main className="citadel-main">
        <p>Buy not found.</p>
        <Link href="/">Back to the Citadel</Link>
      </main>
    );
  }

  return (
    <main className="citadel-main">
      <div className="no-print" style={{ marginBottom: 12 }}>
        <Link href="/">Back to counter</Link>
        <PrintButton />
      </div>
      <article className="agreement">
        <h1>Purchase Agreement / Receipt</h1>
        <p>
          <strong>Clockwork Gaming · 357 Canton Road, Cumming, GA 30040</strong>
        </p>
        <p>Buy ID: {buy.id}</p>
        <p>Date: {new Date(buy.createdAt).toLocaleString()}</p>
        <p>Customer: {buy.customer.name || "Walk-in"}</p>
        <p>Phone: {buy.customer.phone || "—"}</p>
        <p>
          Payout: {buy.payoutMode === "cash" ? "Cash" : "Store Credit"} · {formatMoney(buy.payoutTotal)}
        </p>
        {buy.payoutMode === "credit" ? (
          <p>Store Credit quotes do not require a cash receipt or parent / guardian signature.</p>
        ) : null}
        {buy.payoutMode === "cash" && buy.cashTotal > 200 ? (
          <p>Cash payout is over $200. This agreement is required before funds are released.</p>
        ) : null}
        {buy.ownerApproval ? <p>Owner approval was required for this purchase.</p> : null}
        {buy.shopify?.status === "synced" ? (
          <p>Shopify POS sync succeeded.</p>
        ) : (
          <p>Shopify sync failed: {buy.shopify?.error ?? "not synced"}</p>
        )}
        <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 16 }}>
          <thead>
            <tr>
              <th align="left">Item</th>
              <th align="right">Qty</th>
              <th align="right">Offer</th>
            </tr>
          </thead>
          <tbody>
            {buy.lines.map((line) => (
              <tr key={line.id}>
                <td>
                  {line.title} {line.finish ?? ""} {line.condition ?? ""}
                </td>
                <td align="right">{line.qty}</td>
                <td align="right">
                  {formatMoney((buy.payoutMode === "cash" ? line.cashEach : line.creditEach) * line.qty)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p style={{ marginTop: 24 }}>Seller signature: _______________________________ Date: ______________</p>
        {buy.customer.under18 ? (
          <p>Parent / Guardian signature: _______________________________ Date: ______________</p>
        ) : null}
        <p>Clockwork Gaming buyer: _______________________________</p>
      </article>
    </main>
  );
}
