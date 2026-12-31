import { describe, expect, it } from "vitest";
import {
  cashAgreementRequired,
  copyCapForMarket,
  priceSealed,
  priceSingle,
  priceSlab,
  quoteNeedsOwnerApproval,
} from "../src/lib/buy-scale";
import { barcodeFor, shopifyTitle, skuFor } from "../src/lib/catalog-ids";
import { SAMPLE_CARDS, SAMPLE_VARIANTS } from "../src/lib/sample-catalog";
import { mapJustTcgCards } from "../src/lib/justtcg";
import { cardImageSrc, finishLabel, groupPrintings } from "../src/lib/printings";
import { ENGLISH_ONLY, filterEnglishVariants, isEnglishCard, isEnglishGameId } from "../src/lib/english-only";
import { defaultFinish } from "../src/lib/printings";
import { isSealedOrJumboSingle, looksLikeCollectorNumber } from "../src/lib/singles-filter";
import { resetLinePrice, roundLineTotal, roundQuoteTotal, setLineUnit } from "../src/lib/quote-pricing";
import {
  INVENTORY_ACTIVATE_MUTATION,
  PRODUCT_CREATE_MUTATION,
  PUBLISH_POS_MUTATION,
  SHOPIFY_API_VERSION,
  VARIANT_UPDATE_MUTATION,
  variantUpdateInput,
} from "../src/lib/shopify";
import type { QuoteLine } from "../src/lib/types";
import { GAME_PREFIXES } from "../src/lib/types";

describe("locked buy scale DA", () => {
  it("sends under $1 to bulk", () => {
    const offer = priceSingle({ prefix: "MTG", market: 0.5, condition: "NM", payout: "cash" });
    expect(offer.bulk).toBe(true);
    expect(offer.offer).toBe(0);
  });

  it("prices each cash and credit band", () => {
    expect(priceSingle({ prefix: "MTG", market: 1.5, condition: "NM", payout: "cash" }).offer).toBe(0.53);
    expect(priceSingle({ prefix: "MTG", market: 1.5, condition: "NM", payout: "credit" }).offer).toBe(0.6);
    expect(priceSingle({ prefix: "MTG", market: 4, condition: "NM", payout: "cash" }).offer).toBe(1.6);
    expect(priceSingle({ prefix: "MTG", market: 8, condition: "NM", payout: "credit" }).offer).toBe(4);
    expect(priceSingle({ prefix: "MTG", market: 20, condition: "NM", payout: "cash" }).offer).toBe(10);
    expect(priceSingle({ prefix: "MTG", market: 50, condition: "NM", payout: "credit" }).offer).toBe(32.5);
    expect(priceSingle({ prefix: "MTG", market: 150, condition: "NM", payout: "cash" }).offer).toBe(90);
    expect(priceSingle({ prefix: "MTG", market: 250, condition: "NM", payout: "credit" }).offer).toBe(187.5);
    expect(priceSingle({ prefix: "MTG", market: 350, condition: "NM", payout: "cash" }).offer).toBe(245);
  });

  it("applies Pokemon and default condition multipliers", () => {
    expect(priceSingle({ prefix: "MTG", market: 10, condition: "LP", payout: "cash" }).offer).toBe(4);
    expect(priceSingle({ prefix: "PKMN", market: 10, condition: "LP", payout: "cash" }).offer).toBe(3.25);
    expect(priceSingle({ prefix: "OP", market: 10, condition: "HP", payout: "cash" }).offer).toBe(2.25);
  });

  it("adds hotlist points and subtracts new-set points without raising caps", () => {
    const hot = priceSingle({ prefix: "MTG", market: 20, condition: "NM", payout: "cash", hotlist: true });
    expect(hot.percent).toBe(0.55);
    expect(hot.cap).toBe(2);
    const neu = priceSingle({ prefix: "MTG", market: 20, condition: "NM", payout: "cash", newSet: true });
    expect(neu.percent).toBe(0.4);
    const paused = priceSingle({
      prefix: "MTG",
      market: 20,
      condition: "NM",
      payout: "cash",
      newSet: true,
      newSetPause: true,
    });
    expect(paused.paused).toBe(true);
    expect(paused.offer).toBe(0);
  });

  it("enforces copy caps and owner approval", () => {
    expect(copyCapForMarket(19.99)).toBe(4);
    expect(copyCapForMarket(20)).toBe(2);
    expect(quoteNeedsOwnerApproval([251], 10)).toBe(true);
    expect(quoteNeedsOwnerApproval([10], 251)).toBe(true);
    expect(quoteNeedsOwnerApproval([10], 40)).toBe(false);
  });

  it("requires a cash agreement over $200 only", () => {
    expect(cashAgreementRequired("cash", 200.01)).toBe(true);
    expect(cashAgreementRequired("cash", 200)).toBe(false);
    expect(cashAgreementRequired("credit", 500)).toBe(false);
  });
});

describe("sealed and slabs", () => {
  it("caps in-print cash at distributor cost", () => {
    const offer = priceSealed({
      market: 100,
      distributorCost: 40,
      status: "in-print",
      payout: "cash",
    });
    expect(offer.rawOffer).toBe(50);
    expect(offer.offer).toBe(40);
    expect(offer.ceilingApplied).toBe(true);
  });

  it("pays out-of-print sealed at 60/70", () => {
    expect(priceSealed({ market: 100, distributorCost: 0, status: "out-of-print", payout: "cash" }).offer).toBe(60);
    expect(priceSealed({ market: 100, distributorCost: 0, status: "out-of-print", payout: "credit" }).offer).toBe(70);
  });

  it("prices accepted slabs and auto-passes the rest", () => {
    expect(priceSlab({ company: "PSA", grade: 10, vintageWotc: false, comp: 100, payout: "cash" }).offer).toBe(65);
    expect(priceSlab({ company: "BGS", grade: 9.5, vintageWotc: false, comp: 100, payout: "credit" }).offer).toBe(75);
    expect(priceSlab({ company: "CGC", grade: 10, pristine: true, vintageWotc: false, comp: 100, payout: "cash" }).offer).toBe(65);
    expect(priceSlab({ company: "PSA", grade: 9, vintageWotc: false, comp: 100, payout: "cash" }).offer).toBe(55);
    expect(priceSlab({ company: "PSA", grade: 8, vintageWotc: true, comp: 100, payout: "cash" }).offer).toBe(50);
    expect(priceSlab({ company: "PSA", grade: 8, vintageWotc: false, comp: 100, payout: "cash" }).accepted).toBe(false);
    expect(priceSlab({ company: "PSA", grade: 10, vintageWotc: false, comp: 40, payout: "cash" }).accepted).toBe(false);
  });
});

describe("catalog and Shopify SOP", () => {
  it("covers all five games and price tiers", () => {
    for (const prefix of GAME_PREFIXES) {
      expect(SAMPLE_CARDS.some((c) => c.prefix === prefix)).toBe(true);
    }
    expect(SAMPLE_VARIANTS.some((v) => v.market < 1)).toBe(true);
    expect(SAMPLE_VARIANTS.some((v) => v.market >= 350)).toBe(true);
    expect(SAMPLE_VARIANTS.some((v) => v.finish === "Reverse Holo")).toBe(true);
    expect(SAMPLE_VARIANTS.some((v) => v.finish === "Alt Art")).toBe(true);
  });

  it("builds SKU, barcode, and Shopify titles", () => {
    expect(skuFor("PKMN", "520199", "Alt Art", "NM")).toBe("PKMN-520199-ALTART-NM");
    expect(barcodeFor("MTG", "580212", "Foil")).toBe("CW-MTG-580212-FOIL");
    expect(shopifyTitle("LOR", "Elsa, Snow Queen", "The First Chapter", "041", "Foil", "LP")).toBe(
      "LOR - Elsa, Snow Queen [The First Chapter #041] (Foil, LP)",
    );
  });

  it("maps a JustTCG Old Gnawbone payload into counter variants", () => {
    const variants = mapJustTcgCards([
      {
        id: "magic-adventures-in-the-forgotten-realms-old-gnawbone",
        name: "Old Gnawbone",
        game: "Magic: The Gathering",
        set: "adventures-in-the-forgotten-realms-magic-the-gathering",
        set_name: "Adventures in the Forgotten Realms",
        number: "197",
        rarity: "Mythic",
        tcgplayerId: "243293",
        variants: [
          { condition: "Near Mint", printing: "Normal", price: 18.4 },
          { condition: "Near Mint", printing: "Foil", price: 27.1 },
        ],
      },
    ]);
    expect(variants).toHaveLength(2);
    expect(variants[0]?.name).toBe("Old Gnawbone");
    expect(variants[0]?.prefix).toBe("MTG");
    expect(variants.some((variant) => variant.finish === "Foil" && variant.market === 27.1)).toBe(true);
    expect(variants[0]?.imageTcgId).toBe("243293");
    const groups = groupPrintings(variants);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.finishes).toHaveLength(2);
    expect(finishLabel("MTG", "Normal")).toBe("Non-Foil");
    expect(cardImageSrc(groups[0]!)).toContain("tcgplayerId=243293");
  });

  it("keeps English-only game IDs and drops Japanese or CJK printings", () => {
    expect(ENGLISH_ONLY).toBe(true);
    expect(isEnglishGameId("pokemon")).toBe(true);
    expect(isEnglishGameId("pokemon-japan")).toBe(false);
    expect(isEnglishCard({ game: "Pokemon Japan", name: "Charizard", setName: "Base Set" })).toBe(false);
    expect(isEnglishCard({ game: "Pokemon", name: "リザードン", setName: "Base Set" })).toBe(false);
    const mapped = mapJustTcgCards([
      {
        name: "Old Gnawbone",
        game: "Magic: The Gathering",
        set_name: "Adventures in the Forgotten Realms",
        number: "197",
        tcgplayerId: "243293",
        variants: [{ condition: "Near Mint", printing: "Normal", price: 49, language: "English" }],
      },
      {
        name: "Charizard",
        game: "Pokemon Japan",
        set_name: "Base Set",
        number: "4",
        tcgplayerId: "1",
        variants: [{ condition: "Near Mint", printing: "Holofoil", price: 400, language: "Japanese" }],
      },
      {
        name: "Pikachu",
        game: "Pokemon",
        set_name: "Japanese Promo",
        number: "025",
        tcgplayerId: "2",
        variants: [{ condition: "Near Mint", printing: "Normal", price: 12, language: "Japanese" }],
      },
    ]);
    expect(mapped.map((variant) => variant.name)).toEqual(["Old Gnawbone"]);
    expect(filterEnglishVariants(mapped)).toHaveLength(1);
  });

  it("drops sealed boxes and jumbo cards from singles mapping", () => {
    expect(isSealedOrJumboSingle({ name: "Charizard EX Box", number: "N/A" })).toBe(true);
    expect(isSealedOrJumboSingle({ name: "Pikachu Jumbo", number: "25" })).toBe(true);
    expect(isSealedOrJumboSingle({ name: "Old Gnawbone", number: "197" })).toBe(false);
    expect(looksLikeCollectorNumber("4/102")).toBe(true);
    expect(looksLikeCollectorNumber("Charizard")).toBe(false);
    expect(isSealedOrJumboSingle({
      name: "Charizard",
      setName: "ME: 30th Celebration Classic Collection",
      number: "4/102",
      rarity: "Classic Collection",
    })).toBe(false);
    expect(isSealedOrJumboSingle({
      name: "Lightning Bolt",
      setName: "Commander Collection: Black",
      number: "1",
    })).toBe(false);
    const classic = mapJustTcgCards([
      {
        name: "Charizard",
        game: "Pokemon",
        set_name: "ME: 30th Celebration Classic Collection",
        number: "4/102",
        rarity: "Classic Collection",
        tcgplayerId: "714372",
        variants: [{ condition: "Near Mint", printing: "Holofoil", price: 125.69 }],
      },
    ]);
    expect(classic).toHaveLength(1);
    expect(classic[0]?.number).toBe("4/102");
    expect(classic[0]?.finish).toBe("Holofoil");
    expect(classic[0]?.market).toBe(125.69);
    const mapped = mapJustTcgCards([
      {
        name: "Charizard EX Box",
        game: "Pokemon",
        set_name: "Pokemon",
        number: "N/A",
        tcgplayerId: "999",
        variants: [{ condition: "Near Mint", printing: "Normal", price: 356.9 }],
      },
      {
        name: "Old Gnawbone",
        game: "Magic: The Gathering",
        set_name: "Adventures in the Forgotten Realms",
        number: "197",
        tcgplayerId: "243293",
        variants: [
          { condition: "Near Mint", printing: "Foil", price: 57.91 },
          { condition: "Near Mint", printing: "Normal", price: 49.12 },
        ],
      },
    ]);
    expect(mapped.every((variant) => variant.name === "Old Gnawbone")).toBe(true);
    const group = groupPrintings(mapped)[0]!;
    expect(defaultFinish(group).finish).toBe("Normal");
    expect(defaultFinish(group).market).toBe(49.12);
  });

  it("rounds negotiated offers down and up to whole dollars", () => {
    const line: QuoteLine = {
      id: "1",
      kind: "single",
      title: "Test",
      qty: 1,
      market: 40,
      hotlist: false,
      newSet: false,
      cashEach: 22.7,
      creditEach: 24.7,
      scaleCashEach: 22.7,
      scaleCreditEach: 24.7,
      bulk: false,
      paused: false,
      ownerApproval: false,
      cap: 2,
      capUsed: 1,
    };
    expect(roundLineTotal(line, "cash", "down").cashEach).toBe(22);
    expect(roundLineTotal(line, "cash", "up").cashEach).toBe(23);
    expect(setLineUnit(line, "cash", 20).priceEdited).toBe(true);
    expect(resetLinePrice(setLineUnit(line, "cash", 20)).cashEach).toBe(22.7);
    const rounded = roundQuoteTotal([line, { ...line, id: "2", cashEach: 68.77, scaleCashEach: 68.77 }], "cash", "down");
    const total = rounded.reduce((sum, item) => sum + item.cashEach * item.qty, 0);
    expect(Math.round(total)).toBe(91);
  });
});

describe("Shopify Admin GraphQL payloads", () => {
  it("pins a supported API version and sends barcodes plus inventoryItem sku", () => {
    expect(SHOPIFY_API_VERSION).toBe("2026-10");
    const input = variantUpdateInput({
      variantId: "gid://shopify/ProductVariant/1",
      price: 12.5,
      barcode: "CW-MTG-1-FOIL",
      sku: "MTG-1-FOIL-NM",
      cost: 4.25,
    });
    expect(input).toEqual({
      id: "gid://shopify/ProductVariant/1",
      price: "12.50",
      barcodes: [{ value: "CW-MTG-1-FOIL" }],
      inventoryItem: { sku: "MTG-1-FOIL-NM", cost: "4.25", tracked: true },
    });
    expect(input).not.toHaveProperty("barcode");
    expect(input).not.toHaveProperty("sku");
    expect(VARIANT_UPDATE_MUTATION).toContain("productVariantsBulkUpdate");
    expect(PRODUCT_CREATE_MUTATION).toContain("productCreate(product: $product)");
    expect(INVENTORY_ACTIVATE_MUTATION).toContain("@idempotent(key: $idempotencyKey)");
    expect(PUBLISH_POS_MUTATION).toContain("publishablePublish");
  });
});
