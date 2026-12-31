export type CsvStockRow = {
  name: string;
  prefix: string;
  category: string;
  status: string;
  qty: number;
  condition: string;
  finish: string;
  setName: string;
  number: string;
  barcode: string;
  buyMarket: number;
  costPaid: number;
  currentMarket: number;
  intakeAt: string;
};

const HEADERS = [
  "name",
  "prefix",
  "category",
  "status",
  "qty",
  "condition",
  "finish",
  "setName",
  "number",
  "barcode",
  "buyMarket",
  "costPaid",
  "currentMarket",
  "intakeAt",
];

function csvCell(value: string | number): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function inventoryToCsv(rows: CsvStockRow[]): string {
  return [HEADERS.join(","), ...rows.map((row) => HEADERS.map((key) => csvCell(row[key as keyof CsvStockRow])).join(","))].join("\n");
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

export function parseInventoryCsv(text: string): { rows: CsvStockRow[]; errors: string[] } {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const errors: string[] = [];
  if (lines.length < 2) return { rows: [], errors: ["CSV needs a header and at least one row."] };
  const header = splitCsvLine(lines[0]).map((cell) => cell.trim());
  if (!header.includes("name") || !header.includes("qty")) {
    return { rows: [], errors: ["CSV must include name and qty columns."] };
  }
  const rows: CsvStockRow[] = [];
  lines.slice(1).forEach((line, index) => {
    const cells = splitCsvLine(line);
    const record = Object.fromEntries(header.map((key, cellIndex) => [key, cells[cellIndex] ?? ""]));
    const qty = Number(record.qty);
    if (!record.name || !Number.isFinite(qty) || qty < 1) {
      errors.push(`Row ${index + 2}: name and a quantity of at least 1 are required.`);
      return;
    }
    rows.push({
      name: record.name,
      prefix: record.prefix ?? "",
      category: record.category || "single",
      status: record.status || "in_stock",
      qty: Math.floor(qty),
      condition: record.condition ?? "",
      finish: record.finish ?? "",
      setName: record.setName ?? "",
      number: record.number ?? "",
      barcode: record.barcode ?? "",
      buyMarket: Number(record.buyMarket) || 0,
      costPaid: Number(record.costPaid) || 0,
      currentMarket: Number(record.currentMarket) || 0,
      intakeAt: record.intakeAt || new Date().toISOString(),
    });
  });
  return { rows, errors };
}
