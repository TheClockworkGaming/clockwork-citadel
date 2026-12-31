export type SyncBadgeRun = {
  status?: string | null;
  finishedAt?: string | null;
  startedAt?: string | null;
} | null;

export function formatSyncBadge(
  latest: SyncBadgeRun,
  now = new Date(),
  publish?: {
    pending?: number;
    failed?: number;
    posted?: number;
    updatedAt?: string | null;
    failures?: Array<{ title?: string; error?: string; buyId?: string }>;
  } | null,
  salesSyncedAt?: string | null,
): { label: string; live: boolean; detail: string } {
  if (publish && ((publish.pending ?? 0) > 0 || (publish.failed ?? 0) > 0)) {
    const stamp = publish.updatedAt || latest?.finishedAt || latest?.startedAt;
    const when = stamp
      ? new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(stamp))
      : "";
    const status = (publish.failed ?? 0) > 0 ? "Publish failed" : "Publishing";
    const detail = (publish.failures ?? [])
      .map((failure) => `${failure.title || failure.buyId || "Card"}: ${failure.error || "Shopify publish failed"}`)
      .join(" · ");
    return {
      label: when ? `Sync: ${status} · ${when} ET` : `Sync: ${status}`,
      live: false,
      detail,
    };
  }
  const priceStamp = latest?.finishedAt || latest?.startedAt || "";
  const publishStamp = publish?.updatedAt || "";
  const salesStamp = salesSyncedAt || "";
  const stamp = [priceStamp, publishStamp, salesStamp].filter(Boolean).sort().at(-1) || "";
  if (!latest && !publishStamp) return { label: "Sync: Not run", live: false, detail: "" };
  if (!stamp) return { label: "Sync: Not run", live: false, detail: "" };
  const when = stamp
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(stamp))
    : "";
  const otherStamp = [publishStamp, salesStamp].filter(Boolean).sort().at(-1) || "";
  const otherIsNewer = Boolean(otherStamp && (!priceStamp || otherStamp > priceStamp));
  const status = otherIsNewer
    ? "Live"
    : latest?.status === "ok"
      ? "Live"
      : latest?.status === "partial"
        ? "Partial"
        : latest?.status === "failed"
          ? "Failed"
          : "Not run";
  void now;
  return {
    label: when ? `Sync: ${status} · ${when} ET` : `Sync: ${status}`,
    live: status === "Live",
    detail: "",
  };
}
