import { barcodeFor, variantId } from "./catalog-ids";
import type { CardRecord, CardVariant, Finish, GamePrefix, SealedSku, SlabRecord } from "./types";

type VariantSeed = { finish: Finish; market: number; hotlist?: boolean; newSet?: boolean };
type CardSeed = {
  prefix: GamePrefix;
  name: string;
  setName: string;
  setCode: string;
  number: string;
  tcgId: string;
  rarity: string;
  variants: VariantSeed[];
};

function card(seed: CardSeed): CardRecord {
  const id = `${seed.prefix}-${seed.tcgId}`;
  const variants: CardVariant[] = seed.variants.map((v) => ({
    id: variantId(seed.prefix, seed.tcgId, v.finish),
    cardId: id,
    prefix: seed.prefix,
    name: seed.name,
    setName: seed.setName,
    setCode: seed.setCode,
    number: seed.number,
    tcgId: seed.tcgId,
    finish: v.finish,
    market: v.market,
    rarity: seed.rarity,
    hotlist: v.hotlist,
    newSet: v.newSet,
    imageTcgId: /^\d{1,10}$/.test(seed.tcgId) && seed.name === "Old Gnawbone" ? seed.tcgId : undefined,
  }));
  return { ...seed, id, variants };
}

const SEEDS: CardSeed[] = [
  // Magic: The Gathering
  { prefix: "MTG", name: "Old Gnawbone", setName: "Adventures in the Forgotten Realms", setCode: "AFR", number: "197", tcgId: "243293", rarity: "Mythic", variants: [{ finish: "Normal", market: 49.12 }, { finish: "Foil", market: 57.91 }] },
  { prefix: "MTG", name: "Plains", setName: "Foundations", setCode: "FDN", number: "278", tcgId: "580001", rarity: "Basic Land", variants: [{ finish: "Normal", market: 0.15 }] },
  { prefix: "MTG", name: "Lightning Bolt", setName: "Foundations", setCode: "FDN", number: "212", tcgId: "580212", rarity: "Uncommon", variants: [{ finish: "Normal", market: 1.45, hotlist: true }, { finish: "Foil", market: 4.2 }] },
  { prefix: "MTG", name: "Counterspell", setName: "Dominaria Remastered", setCode: "DMR", number: "45", tcgId: "489045", rarity: "Uncommon", variants: [{ finish: "Normal", market: 2.75 }, { finish: "Foil", market: 8.4 }] },
  { prefix: "MTG", name: "Swords to Plowshares", setName: "Commander Masters", setCode: "CMM", number: "72", tcgId: "512072", rarity: "Uncommon", variants: [{ finish: "Normal", market: 3.1 }, { finish: "Etched", market: 6.8 }] },
  { prefix: "MTG", name: "Ragavan, Nimble Pilferer", setName: "Modern Horizons 2", setCode: "MH2", number: "138", tcgId: "239138", rarity: "Mythic", variants: [{ finish: "Normal", market: 48.5, hotlist: true }, { finish: "Foil", market: 92 }] },
  { prefix: "MTG", name: "The One Ring", setName: "The Lord of the Rings", setCode: "LTR", number: "246", tcgId: "501246", rarity: "Mythic", variants: [{ finish: "Normal", market: 62 }, { finish: "Foil", market: 145 }] },
  { prefix: "MTG", name: "Sheoldred, the Apocalypse", setName: "Dominaria United", setCode: "DMU", number: "107", tcgId: "472107", rarity: "Mythic", variants: [{ finish: "Normal", market: 78 }, { finish: "Foil", market: 168 }] },
  { prefix: "MTG", name: "Force of Will", setName: "Alliances", setCode: "ALL", number: "28", tcgId: "2108", rarity: "Uncommon", variants: [{ finish: "Normal", market: 112 }] },
  { prefix: "MTG", name: "Underground Sea", setName: "Revised Edition", setCode: "3ED", number: "286", tcgId: "286", rarity: "Rare", variants: [{ finish: "Normal", market: 385, hotlist: true }] },
  { prefix: "MTG", name: "Ocelot Pride", setName: "Modern Horizons 3", setCode: "MH3", number: "38", tcgId: "555038", rarity: "Mythic", variants: [{ finish: "Normal", market: 28, newSet: true }, { finish: "Foil", market: 54, newSet: true }] },

  // Pokemon
  { prefix: "PKMN", name: "Pikachu", setName: "Surging Sparks", setCode: "SSP", number: "057", tcgId: "610057", rarity: "Common", variants: [{ finish: "Normal", market: 0.35 }, { finish: "Reverse Holo", market: 0.85 }] },
  { prefix: "PKMN", name: "Iono", setName: "Paldea Evolved", setCode: "PAL", number: "185", tcgId: "540185", rarity: "Uncommon", variants: [{ finish: "Normal", market: 1.2 }, { finish: "Reverse Holo", market: 2.4 }] },
  { prefix: "PKMN", name: "Gardevoir ex", setName: "Scarlet & Violet", setCode: "SVI", number: "086", tcgId: "530086", rarity: "Double Rare", variants: [{ finish: "Holo", market: 3.8 }, { finish: "Reverse Holo", market: 1.6 }] },
  { prefix: "PKMN", name: "Mew ex", setName: "151", setCode: "MEW", number: "151", tcgId: "520151", rarity: "Double Rare", variants: [{ finish: "Holo", market: 8.9, hotlist: true }] },
  { prefix: "PKMN", name: "Umbreon VMAX", setName: "Evolving Skies", setCode: "EVS", number: "215", tcgId: "250215", rarity: "Secret Rare", variants: [{ finish: "Alt Art", market: 185, hotlist: true }] },
  { prefix: "PKMN", name: "Charizard ex", setName: "151", setCode: "MEW", number: "199", tcgId: "520199", rarity: "Special Illustration Rare", variants: [{ finish: "Alt Art", market: 92 }, { finish: "Holo", market: 18.5 }] },
  { prefix: "PKMN", name: "Lugia V", setName: "Silver Tempest", setCode: "SIT", number: "186", tcgId: "310186", rarity: "Alternate Art", variants: [{ finish: "Alt Art", market: 124 }] },
  { prefix: "PKMN", name: "Giratina V", setName: "Lost Origin", setCode: "LOR", number: "186", tcgId: "300186", rarity: "Alternate Art", variants: [{ finish: "Alt Art", market: 210 }] },
  { prefix: "PKMN", name: "Pikachu ex", setName: "Surging Sparks", setCode: "SSP", number: "238", tcgId: "610238", rarity: "Special Illustration Rare", variants: [{ finish: "Alt Art", market: 365, hotlist: true }] },
  { prefix: "PKMN", name: "Mega Lucario ex", setName: "Mega Evolution", setCode: "MEG", number: "160", tcgId: "700160", rarity: "Special Illustration Rare", variants: [{ finish: "Alt Art", market: 44, newSet: true }] },

  // One Piece
  { prefix: "OP", name: "Nami", setName: "Romance Dawn", setCode: "OP01", number: "016", tcgId: "801016", rarity: "Common", variants: [{ finish: "Normal", market: 0.4 }] },
  { prefix: "OP", name: "Roronoa Zoro", setName: "Romance Dawn", setCode: "OP01", number: "025", tcgId: "801025", rarity: "Rare", variants: [{ finish: "Normal", market: 1.8 }, { finish: "Foil", market: 6.5 }] },
  { prefix: "OP", name: "Monkey D. Luffy", setName: "Romance Dawn", setCode: "OP01", number: "003", tcgId: "801003", rarity: "Leader", variants: [{ finish: "Normal", market: 4.4 }, { finish: "Alt Art", market: 38 }] },
  { prefix: "OP", name: "Trafalgar Law", setName: "Paramount War", setCode: "OP02", number: "069", tcgId: "802069", rarity: "Super Rare", variants: [{ finish: "Foil", market: 12.5 }, { finish: "Alt Art", market: 55 }] },
  { prefix: "OP", name: "Shanks", setName: "Romance Dawn", setCode: "OP01", number: "120", tcgId: "801120", rarity: "Secret Rare", variants: [{ finish: "Alt Art", market: 88, hotlist: true }] },
  { prefix: "OP", name: "Portgas D. Ace", setName: "Paramount War", setCode: "OP02", number: "013", tcgId: "802013", rarity: "Leader", variants: [{ finish: "Alt Art", market: 142 }] },
  { prefix: "OP", name: "Monkey D. Luffy Manga", setName: "Romance Dawn", setCode: "OP01", number: "120", tcgId: "801121", rarity: "Manga Rare", variants: [{ finish: "Manga Rare", market: 275 }] },
  { prefix: "OP", name: "Gol D. Roger", setName: "Emperors in the New World", setCode: "OP09", number: "118", tcgId: "809118", rarity: "Secret Rare", variants: [{ finish: "Alt Art", market: 340 }] },
  { prefix: "OP", name: "Jewelry Bonney", setName: "500 Years in the Future", setCode: "OP07", number: "051", tcgId: "807051", rarity: "Super Rare", variants: [{ finish: "Foil", market: 7.2, newSet: true }] },

  // Riftbound
  { prefix: "RB", name: "Recruit", setName: "Origins", setCode: "OGN", number: "012", tcgId: "901012", rarity: "Common", variants: [{ finish: "Normal", market: 0.55 }] },
  { prefix: "RB", name: "Ahri, Alluring", setName: "Origins", setCode: "OGN", number: "044", tcgId: "901044", rarity: "Rare", variants: [{ finish: "Normal", market: 1.65 }, { finish: "Foil", market: 5.1 }] },
  { prefix: "RB", name: "Yasuo, Unforgiven", setName: "Origins", setCode: "OGN", number: "078", tcgId: "901078", rarity: "Rare", variants: [{ finish: "Normal", market: 3.4 }, { finish: "Foil", market: 9.8 }] },
  { prefix: "RB", name: "Jinx, Loose Cannon", setName: "Origins", setCode: "OGN", number: "102", tcgId: "901102", rarity: "Epic", variants: [{ finish: "Foil", market: 16.5, hotlist: true }, { finish: "Alt Art", market: 48 }] },
  { prefix: "RB", name: "Lee Sin, Blind Monk", setName: "Origins", setCode: "OGN", number: "121", tcgId: "901121", rarity: "Epic", variants: [{ finish: "Alt Art", market: 72 }] },
  { prefix: "RB", name: "Jinx Overnumbered", setName: "Origins", setCode: "OGN", number: "301", tcgId: "901301", rarity: "Overnumbered", variants: [{ finish: "Alt Art", market: 155 }] },
  { prefix: "RB", name: "Ahri Signature", setName: "Origins", setCode: "OGN", number: "310", tcgId: "901310", rarity: "Signature", variants: [{ finish: "Alt Art", market: 228 }] },
  { prefix: "RB", name: "Teemo, Swift Scout", setName: "Origins", setCode: "OGN", number: "066", tcgId: "901066", rarity: "Rare", variants: [{ finish: "Foil", market: 6.4, newSet: true }] },
  { prefix: "RB", name: "Darius, Hand of Noxus", setName: "Origins", setCode: "OGN", number: "088", tcgId: "901088", rarity: "Epic", variants: [{ finish: "Normal", market: 11.2 }, { finish: "Foil", market: 24.5 }] },

  // Lorcana
  { prefix: "LOR", name: "Mickey Mouse, Brave Little Tailor", setName: "The First Chapter", setCode: "TFC", number: "115", tcgId: "701115", rarity: "Common", variants: [{ finish: "Normal", market: 0.45 }, { finish: "Foil", market: 1.9 }] },
  { prefix: "LOR", name: "Elsa, Snow Queen", setName: "The First Chapter", setCode: "TFC", number: "041", tcgId: "701041", rarity: "Rare", variants: [{ finish: "Normal", market: 2.2 }, { finish: "Foil", market: 7.6 }] },
  { prefix: "LOR", name: "Maleficent, Monstrous Dragon", setName: "The First Chapter", setCode: "TFC", number: "113", tcgId: "701113", rarity: "Legendary", variants: [{ finish: "Foil", market: 14.8 }] },
  { prefix: "LOR", name: "Stitch, Carefree Surfer", setName: "The First Chapter", setCode: "TFC", number: "023", tcgId: "701023", rarity: "Legendary", variants: [{ finish: "Foil", market: 22, hotlist: true }] },
  { prefix: "LOR", name: "Elsa, Spirit of Winter", setName: "The First Chapter", setCode: "TFC", number: "042", tcgId: "701042", rarity: "Enchanted", variants: [{ finish: "Enchanted", market: 86 }] },
  { prefix: "LOR", name: "Mickey Mouse, Wayward Sorcerer", setName: "The First Chapter", setCode: "TFC", number: "208", tcgId: "701208", rarity: "Enchanted", variants: [{ finish: "Enchanted", market: 132 }] },
  { prefix: "LOR", name: "Maleficent, Binding", setName: "The First Chapter", setCode: "TFC", number: "209", tcgId: "701209", rarity: "Enchanted", variants: [{ finish: "Enchanted", market: 248 }] },
  { prefix: "LOR", name: "Elsa Enchanted Promo", setName: "D23 Collection", setCode: "D23", number: "001", tcgId: "709001", rarity: "Promo", variants: [{ finish: "Enchanted", market: 355, hotlist: true }] },
  { prefix: "LOR", name: "Hades, Lord of the Underworld", setName: "Reign of Jafar", setCode: "ROJ", number: "176", tcgId: "711176", rarity: "Legendary", variants: [{ finish: "Foil", market: 18.4, newSet: true }] },
];

export const SAMPLE_CARDS: CardRecord[] = SEEDS.map(card);

export const SAMPLE_VARIANTS: CardVariant[] = SAMPLE_CARDS.flatMap((c) => c.variants);

export const SAMPLE_INVENTORY: Record<string, number> = {
  [variantId("MTG", "580212", "Normal")]: 3,
  [variantId("MTG", "580212", "Foil")]: 1,
  [variantId("PKMN", "520199", "Holo")]: 2,
  [variantId("PKMN", "610238", "Alt Art")]: 1,
  [variantId("OP", "801003", "Alt Art")]: 2,
  [variantId("RB", "901102", "Foil")]: 3,
  [variantId("LOR", "701023", "Foil")]: 2,
  [variantId("MTG", "286", "Normal")]: 1,
};

export const SAMPLE_SEALED: SealedSku[] = [
  { sku: "MTG-FDN-PLAY", prefix: "MTG", name: "Foundations Play Booster Box", status: "in-print", market: 119.99, distributorCost: 86.4 },
  { sku: "MTG-MH3-COL", prefix: "MTG", name: "Modern Horizons 3 Collector Booster Box", status: "in-print", market: 289.0, distributorCost: 198.0 },
  { sku: "MTG-LTR-SET", prefix: "MTG", name: "Lord of the Rings Set Booster Box", status: "out-of-print", market: 214.0, distributorCost: 0 },
  { sku: "PKMN-SSP-ETB", prefix: "PKMN", name: "Surging Sparks Elite Trainer Box", status: "in-print", market: 54.99, distributorCost: 39.5 },
  { sku: "PKMN-EVS-BB", prefix: "PKMN", name: "Evolving Skies Booster Box", status: "out-of-print", market: 780.0, distributorCost: 0 },
  { sku: "PKMN-MEW-PC", prefix: "PKMN", name: "151 Pokemon Center Elite Trainer Box", status: "out-of-print", market: 165.0, distributorCost: 0 },
  { sku: "OP-OP01-BB", prefix: "OP", name: "Romance Dawn Booster Box", status: "out-of-print", market: 245.0, distributorCost: 0 },
  { sku: "OP-OP09-BB", prefix: "OP", name: "Emperors in the New World Booster Box", status: "in-print", market: 108.0, distributorCost: 74.0 },
  { sku: "RB-OGN-BB", prefix: "RB", name: "Riftbound Origins Booster Box", status: "in-print", market: 96.0, distributorCost: 68.0 },
  { sku: "LOR-TFC-TROVE", prefix: "LOR", name: "The First Chapter Illumineer's Trove", status: "out-of-print", market: 72.0, distributorCost: 0 },
  { sku: "LOR-ROJ-BB", prefix: "LOR", name: "Reign of Jafar Booster Box", status: "in-print", market: 124.0, distributorCost: 89.0 },
];

export const SAMPLE_SEALED_INVENTORY: Record<string, number> = {
  "PKMN-SSP-ETB": 1,
  "MTG-FDN-PLAY": 2,
  "RB-OGN-BB": 1,
};

export const SAMPLE_SLABS: SlabRecord[] = [
  { id: "slab-charizard-psa10", name: "Charizard", setName: "Base Set", number: "4", company: "PSA", grade: 10, vintageWotc: true, comp: 12500 },
  { id: "slab-blastoise-psa9", name: "Blastoise", setName: "Base Set", number: "2", company: "PSA", grade: 9, vintageWotc: true, comp: 980 },
  { id: "slab-pikachu-cgc-pristine", name: "Pikachu ex", setName: "Surging Sparks", number: "238", company: "CGC", grade: 10, pristine: true, vintageWotc: false, comp: 420 },
  { id: "slab-umbreon-bgs95", name: "Umbreon VMAX", setName: "Evolving Skies", number: "215", company: "BGS", grade: 9.5, vintageWotc: false, comp: 310 },
  { id: "slab-lugia-cgc10", name: "Lugia V", setName: "Silver Tempest", number: "186", company: "CGC", grade: 10, vintageWotc: false, comp: 165 },
  { id: "slab-mewtwo-psa8", name: "Mewtwo", setName: "Base Set", number: "10", company: "PSA", grade: 8, vintageWotc: true, comp: 240 },
  { id: "slab-modern-psa8", name: "Charizard ex", setName: "151", number: "199", company: "PSA", grade: 8, vintageWotc: false, comp: 88 },
  { id: "slab-cheap-psa9", name: "Iono", setName: "Paldea Evolved", number: "185", company: "PSA", grade: 9, vintageWotc: false, comp: 32 },
];

export function variantBarcode(variant: CardVariant): string {
  return barcodeFor(variant.prefix, variant.tcgId, variant.finish);
}

export function findVariant(id: string): CardVariant | undefined {
  return SAMPLE_VARIANTS.find((v) => v.id === id);
}
