import { sql } from "./db";
import { insertStock } from "./stock-store";

export type PoLine = { id: string; name: string; expected: number; received: number; cost: number };
export type PurchaseOrder = {
  id: string;
  supplier: string;
  status: "Draft" | "Open" | "Receiving" | "Closed" | "Cancelled";
  createdAt: string;
  lines: PoLine[];
};

export type ReceivingSession = {
  id: string;
  createdAt: string;
  supplier: string;
  poId: string;
  itemCount: number;
  totalCost: number;
  lines: Array<{ name: string; qty: number; cost: number; barcode: string }>;
};

function parsePayload<T>(payload: T | string): T {
  return typeof payload === "string" ? (JSON.parse(payload) as T) : payload;
}

export async function listPurchaseOrders(): Promise<PurchaseOrder[]> {
  const rows = await sql<{ id: string; supplier: string; status: PurchaseOrder["status"]; created_at: string | Date; payload: { lines: PoLine[] } | string }>(
    "select * from purchase_orders order by created_at desc",
  );
  return rows.map((row) => ({
    id: row.id,
    supplier: row.supplier,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    lines: parsePayload(row.payload).lines ?? [],
  }));
}

export async function savePurchaseOrder(input: { id?: string; supplier: string; status: PurchaseOrder["status"]; lines: PoLine[] }): Promise<PurchaseOrder> {
  const id = input.id ?? `PO-${String((await listPurchaseOrders()).length + 1).padStart(5, "0")}`;
  await sql(
    `insert into purchase_orders (id, supplier, status, payload) values ($1,$2,$3,$4::jsonb)
     on conflict (id) do update set supplier = excluded.supplier, status = excluded.status, updated_at = now(), payload = excluded.payload`,
    [id, input.supplier.slice(0, 120), input.status, JSON.stringify({ lines: input.lines })],
  );
  const saved = (await listPurchaseOrders()).find((order) => order.id === id);
  if (!saved) throw new Error("Purchase order was not saved");
  return saved;
}

export async function listReceivingSessions(): Promise<ReceivingSession[]> {
  const rows = await sql<{
    id: string;
    created_at: string | Date;
    supplier: string;
    po_id: string;
    item_count: number;
    total_cost: string | number;
    payload: { lines: ReceivingSession["lines"] } | string;
  }>("select * from receiving_sessions order by created_at desc");
  return rows.map((row) => ({
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    supplier: row.supplier,
    poId: row.po_id,
    itemCount: Number(row.item_count),
    totalCost: Number(row.total_cost),
    lines: parsePayload(row.payload).lines ?? [],
  }));
}

export async function completeReceiving(input: {
  supplier: string;
  poId: string;
  lines: Array<{
    name: string;
    prefix: string;
    category: string;
    qty: number;
    condition: string;
    finish: string;
    setName: string;
    number: string;
    barcode: string;
    cost: number;
    market: number;
  }>;
}): Promise<ReceivingSession> {
  const count = (await listReceivingSessions()).length + 1;
  const id = `RCV-${String(count).padStart(5, "0")}`;
  for (const line of input.lines) {
    await insertStock({
      name: line.name,
      prefix: line.prefix,
      category: line.category,
      qty: line.qty,
      condition: line.condition,
      finish: line.finish,
      setName: line.setName,
      number: line.number,
      barcode: line.barcode,
      buyMarket: line.market,
      costPaid: line.cost,
      currentMarket: line.market,
      sourceType: "receiving",
    });
  }
  if (input.poId) {
    const order = (await listPurchaseOrders()).find((item) => item.id === input.poId);
    if (order) {
      const lines = order.lines.map((line) => {
        const received = input.lines.filter((item) => item.name === line.name).reduce((sum, item) => sum + item.qty, 0);
        return { ...line, received: line.received + received };
      });
      const closed = lines.every((line) => line.received >= line.expected);
      await savePurchaseOrder({ id: order.id, supplier: order.supplier, status: closed ? "Closed" : "Receiving", lines });
    }
  }
  const itemCount = input.lines.reduce((sum, line) => sum + line.qty, 0);
  const totalCost = input.lines.reduce((sum, line) => sum + line.cost * line.qty, 0);
  await sql(
    `insert into receiving_sessions (id, supplier, po_id, item_count, total_cost, payload) values ($1,$2,$3,$4,$5,$6::jsonb)`,
    [id, input.supplier, input.poId, itemCount, totalCost, JSON.stringify({ lines: input.lines })],
  );
  const saved = (await listReceivingSessions()).find((session) => session.id === id);
  if (!saved) throw new Error("Receiving session was not saved");
  return saved;
}
