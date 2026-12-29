import { describe, expect, it } from "vitest";
import { isCitadelDraftCandidate, isProtectedDec26Product } from "../src/lib/shopify-draft-sweep";
import { tcgplayerIdFromStock, tcgplayerImageUrl } from "../src/lib/catalog-ids";
import { commitBuy } from "../src/lib/buy-commit";
import { sql } from "../src/lib/db";
import { cardImageSrc } from "../src/lib/printings";
import { backfillMissingStockImages, insertStock, listStock, remainingAvailableQty } from "../src/lib/stock-store";
import { stockFromBuyLine } from "../src/lib/stock-intake";
import type { BuyRecord, QuoteLine } from "../src/lib/types";

const line: QuoteLine = {
  id: "gengar-line",
  kind: "single",
  variantId: "PKMN-717610-HOLOFOIL",
  title: "Gengar ex",
  prefix: "PKMN",
  finish: "Holofoil",
  condition: "NM",
  qty: 1,
  market: 40,
  hotlist: false,
  newSet: false,
  cashEach: 20,
  creditEach: 24,
  bulk: false,
  paused: false,
  ownerApproval: false,
  cap: 4,
  capUsed: 1,
  name: "Gengar ex",
  setName: "ME: 30th Celebration",
  number: "154/128",
};

describe("delete means delete", () => {
  it("selects only zero-stock Citadel draft singles and protects Dec 26 products", () => {
    const ahri = {
      id: "gid://shopify/Product/9330681381062",
      title: "RB - Ahri, Confident (K/DA Special Art Card) [Radiance #SP1/005] (Foil, NM)",
      status: "DRAFT",
      createdAt: "2026-12-29T17:58:16Z",
      totalInventory: 0,
      handle: "citadel-rb-722845-foil-nm",
      sku: "RB-722845-FOIL-NM",
    };
    expect(isCitadelDraftCandidate(ahri)).toBe(true);
    expect(isCitadelDraftCandidate({ ...ahri, status: "ACTIVE", totalInventory: 2 })).toBe(false);
    expect(isProtectedDec26Product({
      createdAt: "2026-12-26T15:00:00Z",
      sku: "MTG-FRA-PBP",
      title: "MTG - Reality Fracture Play Booster Pack",
    })).toBe(true);
    expect(isCitadelDraftCandidate({
      ...ahri,
      createdAt: "2026-12-26T15:00:00Z",
      sku: "MTG-SLD-ATLA-LTL-RF",
      title: "MTG - Secret Lair x Avatar: The Last Airbender: A Lot to Learn (Rainbow Foil)",
      handle: "secret-lair",
    })).toBe(false);
  });
});

describe("inventory images", () => {
  it("reads the TCGplayer id from a stock variant and builds a CDN image URL", () => {
    expect(tcgplayerIdFromStock({ prefix: "PKMN", variantId: "PKMN-717610-HOLOFOIL", barcode: "CW-PKMN-717610-HOLOFOIL" })).toBe("717610");
    expect(tcgplayerIdFromStock({ prefix: "MTG", sourceLineKey: "MTG-243293-NORMAL-NM-1798334218910" })).toBe("243293");
    expect(tcgplayerImageUrl("717610")).toBe("https://tcgplayer-cdn.tcgplayer.com/product/717610_200w.jpg");
    const src = cardImageSrc({
      prefix: "PKMN",
      name: "Gengar ex",
      setName: "ME: 30th Celebration",
      setCode: "",
      number: "154/128",
      barcode: "CW-PKMN-717610-HOLOFOIL",
      imageTcgId: "717610",
    });
    expect(src).toContain("tcgplayerId=717610");
    expect(src).toContain("barcode=CW-PKMN-717610-HOLOFOIL");
  });

  it("does not count a different Sol Ring printing as remaining stock", async () => {
    await insertStock({
      name: "Sol Ring",
      prefix: "MTG",
      category: "single",
      qty: 2,
      condition: "NM",
      finish: "Normal",
      setName: "Commander 2017",
      number: "223",
      barcode: "CW-MTG-166001-NORMAL",
      buyMarket: 2,
      costPaid: 1,
      currentMarket: 2,
      variantId: "MTG-166001-NORMAL",
      sourceType: "quote",
    });
    const remaining = await remainingAvailableQty({
      barcode: "CW-MTG-171158-NORMAL",
      name: "Sol Ring",
      finish: "Normal",
      condition: "NM",
      shopifyProductId: "gid://shopify/Product/9330012389574",
      variantId: "MTG-171158-NORMAL",
      setName: "Commander 2018",
      number: "222",
    });
    expect(remaining).toBe(0);
  });

  it("stores a TCGplayer image URL when the buy line has no image URL", () => {
    const buy = {
      id: "CWBUY-IMAGE",
      createdAt: "2026-12-28T22:33:35.000Z",
      payoutMode: "credit",
      customer: { name: "Gery D", phone: "", email: "", under18: false },
      lines: [line],
    } as BuyRecord;
    const intake = stockFromBuyLine(buy, line, 0);
    expect(intake.imageUrl).toBe("https://tcgplayer-cdn.tcgplayer.com/product/717610_200w.jpg");
  });

  it("backfills a missing stock image and leaves TAXXIS TEST buys untouched", async () => {
    const kept = await commitBuy({
      id: `CWBUY-IMG-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 20,
      cashTotal: 20,
      creditTotal: 24,
      customer: { name: "Gery D", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [line],
      enqueueShopify: false,
    });
    const skipped = await commitBuy({
      id: `CWBUY-TAXXIS-${Date.now().toString(36).toUpperCase()}`,
      payoutMode: "cash",
      payoutTotal: 20,
      cashTotal: 20,
      creditTotal: 24,
      customer: { name: "TAXXIS TEST", phone: "", email: "", under18: false },
      ownerApproval: false,
      agreementRequired: false,
      lines: [{ ...line, id: "taxxis-line", variantId: "PKMN-642558-HOLOFOIL", name: "Seismitoad", title: "Seismitoad" }],
      enqueueShopify: false,
    });
    await sql("update stock_items set image_url = '' where source_buy_id in ($1, $2)", [kept.buy.id, skipped.buy.id]);
    expect(await backfillMissingStockImages()).toBeGreaterThan(0);
    const stock = await listStock();
    expect(stock.find((item) => item.sourceBuyId === kept.buy.id)?.imageUrl).toContain("717610");
    expect(stock.find((item) => item.sourceBuyId === skipped.buy.id)?.imageUrl).toBe("");
  });
});
