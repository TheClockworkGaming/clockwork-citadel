export type SyncBadgeRun = {
  status?: string | null;
  finishedAt?: string | null;
  startedAt?: string | null;
} | null;

export function formatSyncBadge(latest: SyncBadgeRun, now = new Date()): { label: string; live: boolean } {
  if (!latest) return { label: "Sync: Not run", live: false };
  const stamp = latest.finishedAt || latest.startedAt;
  const when = stamp
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(stamp))
    : "";
  const status = latest.status === "ok" ? "Live" : latest.status === "partial" ? "Partial" : latest.status === "failed" ? "Failed" : "Not run";
  void now;
  return {
    label: when ? `Sync: ${status} · ${when} ET` : `Sync: ${status}`,
    live: latest.status === "ok",
  };
}
