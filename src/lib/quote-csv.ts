export type QuoteCsvRow = {
  name: string;
  setName: string;
  condition: string;
  qty: number;
  finish: string;
};

export function parseQuoteCsv(text: string): { rows: QuoteCsvRow[]; errors: string[] } {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return { rows: [], errors: ["CSV is empty."] };
  const header = lines[0]!.toLowerCase();
  const hasHeader = header.includes("name") || header.includes("card");
  const body = hasHeader ? lines.slice(1) : lines;
  const rows: QuoteCsvRow[] = [];
  const errors: string[] = [];
  for (const [index, line] of body.entries()) {
    const cells = line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
    const name = cells[0] ?? "";
    const qty = Math.floor(Number(cells[3] ?? "1"));
    if (!name) {
      errors.push(`Row ${index + 1} is missing a card name.`);
      continue;
    }
    if (!Number.isFinite(qty) || qty < 1) {
      errors.push(`Row ${index + 1} has an invalid quantity.`);
      continue;
    }
    rows.push({
      name,
      setName: cells[1] ?? "",
      condition: (cells[2] || "NM").toUpperCase(),
      qty,
      finish: cells[4] ?? "",
    });
  }
  return { rows, errors };
}
