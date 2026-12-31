import { inflateSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { code128CValues } from "../src/lib/code128";
import { buildDymoPdf, DYMO_BAR_HEIGHT, DYMO_MODULE_PT, DYMO_QUIET_MODULES, dymoBarcodeLayout } from "../src/lib/dymo-pdf";
import { readFileSync } from "node:fs";
import { variantUpdateInput } from "../src/lib/shopify";
import { insertStock, listStock } from "../src/lib/stock-store";
import { citadelAvailableQty } from "../src/lib/stock-store";

beforeAll(() => {
  process.env.CITADEL_TEST_MEMORY = "1";
});

describe("scannable labels", () => {
  it("encodes Code 128C and the check digit for a known value", () => {
    expect(code128CValues("12345678")).toEqual([105, 12, 34, 56, 78, 47, 106]);
  });

  it("draws bars on whole 0.72pt modules with quiet zones and clear edges", () => {
    const layout = dymoBarcodeLayout("10000001");
    expect(layout.quietLeft).toBeGreaterThanOrEqual(DYMO_QUIET_MODULES * DYMO_MODULE_PT);
    expect(layout.quietRight).toBeGreaterThanOrEqual(DYMO_QUIET_MODULES * DYMO_MODULE_PT);
    expect(layout.quietLeft).toBeGreaterThanOrEqual(4);
    expect(DYMO_BAR_HEIGHT).toBeGreaterThanOrEqual(28.8);
    for (const bar of layout.bars) {
      expect(bar.x / DYMO_MODULE_PT).toBeCloseTo(Math.round(bar.x / DYMO_MODULE_PT), 6);
      expect(bar.width / DYMO_MODULE_PT).toBeCloseTo(Math.round(bar.width / DYMO_MODULE_PT), 6);
    }
  });

  it("prints the numeric code and keeps actual-size print scaling", async () => {
    const bytes = await buildDymoPdf([{
      name: "Sol Ring",
      setName: "Commander",
      number: "1",
      finish: "Normal",
      condition: "NM",
      barcode: "CW-MTG-1-NORMAL",
      scanCode: "10000001",
      price: 2,
    }]);
    const raw = Buffer.from(bytes);
    const inflated = [...raw.toString("latin1").matchAll(/stream\n([\s\S]*?)\nendstream/g)]
      .map((match) => {
        try {
          return inflateSync(Buffer.from(match[1] ?? "", "latin1")).toString("latin1");
        } catch {
          return "";
        }
      })
      .join("\n");
    expect(inflated).toContain("/PrintScaling /None");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPage(0).getWidth()).toBe(144);
    expect(doc.getPage(0).getHeight()).toBe(72);
  });

  it("gives each stock item a unique scan code and finds it by code, CW value, or availability lookup", async () => {
    const first = await insertStock({
      name: "Scan One",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "1",
      barcode: "CW-MTG-SCAN1-NORMAL",
      buyMarket: 4,
      costPaid: 1,
      currentMarket: 4,
    });
    const second = await insertStock({
      name: "Scan Two",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "2",
      barcode: "CW-MTG-SCAN2-NORMAL",
      buyMarket: 4,
      costPaid: 1,
      currentMarket: 4,
    });
    expect(first.scanCode).toMatch(/^\d{8}$/);
    expect(second.scanCode).toMatch(/^\d{8}$/);
    expect(first.scanCode).not.toBe(second.scanCode);
    const listed = await listStock();
    expect(listed.some((item) => item.scanCode === first.scanCode)).toBe(true);
    expect(await citadelAvailableQty({ barcode: first.scanCode, name: first.name, finish: first.finish, condition: first.condition })).toBe(1);
    expect(await citadelAvailableQty({ barcode: first.barcode, name: first.name, finish: first.finish, condition: first.condition })).toBe(1);
    const restock = await insertStock({
      name: "Scan One",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "NM",
      finish: "Normal",
      setName: "Test",
      number: "1",
      barcode: "CW-MTG-SCAN1-NORMAL",
      buyMarket: 4,
      costPaid: 1,
      currentMarket: 4,
    });
    expect(restock.scanCode).toBe(first.scanCode);
    const otherCondition = await insertStock({
      name: "Scan One",
      prefix: "MTG",
      category: "single",
      qty: 1,
      condition: "LP",
      finish: "Normal",
      setName: "Test",
      number: "1",
      barcode: "CW-MTG-SCAN1-NORMAL",
      buyMarket: 4,
      costPaid: 1,
      currentMarket: 4,
    });
    expect(otherCondition.scanCode).not.toBe(first.scanCode);
  });

  it("writes the numeric scan code into the Shopify variant barcode field", () => {
    expect(variantUpdateInput({
      variantId: "gid://shopify/ProductVariant/1",
      price: 3,
      barcode: "10000001",
      sku: "MTG-1-NORMAL-NM",
      cost: 1,
    }).barcodes).toEqual([{ value: "10000001" }]);
  });

  it("reads and writes Shopify barcodes with the 2026-10 barcodes field", () => {
    const sync = readFileSync("src/lib/shopify-scan-sync.ts", "utf8");
    expect(sync).toContain("barcodes(first: 20)");
    expect(sync).toContain("barcodes: wanted.map((value) => ({ value }))");
    expect(sync).not.toContain("productVariant { barcode");
    expect(sync).toContain("does not match Citadel SKU");
    expect(sync).toContain("attempt < 3");
  });
});
