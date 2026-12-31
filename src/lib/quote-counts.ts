import type { QuoteLine } from "./types";

export function quoteCopyCount(lines: Array<Pick<QuoteLine, "qty">>): number {
  return lines.reduce((sum, line) => sum + Math.max(0, Number(line.qty) || 0), 0);
}

export function quoteCountLabel(lines: Array<Pick<QuoteLine, "qty">>): string {
  const copies = quoteCopyCount(lines);
  const lineCount = lines.length;
  const cards = `${copies} card${copies === 1 ? "" : "s"}`;
  const lineLabel = `${lineCount} line${lineCount === 1 ? "" : "s"}`;
  return `${cards} · ${lineLabel}`;
}
