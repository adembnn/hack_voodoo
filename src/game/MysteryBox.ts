/**
 * MysteryBox — gacha-style loot roll for cosmetic bus skins.
 *
 * - Pure cosmetic, no pay-to-win.
 * - Weighted by rarity (common/rare/legendary).
 * - If the player already owns the rolled skin, the box gives a coin
 *   "duplicate" payout proportional to its rarity. That guarantees every
 *   roll feels like a reward — never a dud — while still pushing toward
 *   completion.
 */

import { GameState } from "./GameState";

export type Rarity = "common" | "rare" | "legendary";

export interface SkinDef {
  key: string;
  name: string;
  /** Hex color used to tint the bus body material. */
  color: number;
  rarity: Rarity;
}

export interface RollResult {
  skin: SkinDef;
  duplicate: boolean;
  coinsAwarded: number; // > 0 when duplicate; 0 when fresh unlock
}

export const MYSTERY_BOX_COST = 100;

/** Master skin catalog. Every key not present in `GameState.unlocks` is rollable. */
export const SKINS: SkinDef[] = [
  // Commons (60% combined)
  { key: "skin_red",     name: "Cherry Red",   color: 0xe94d3f, rarity: "common" },
  { key: "skin_blue",    name: "Indigo",       color: 0x2c5fb8, rarity: "common" },
  { key: "skin_yellow",  name: "Mustard",      color: 0xf4c542, rarity: "common" },
  { key: "skin_green",   name: "Sage",         color: 0x4f9d57, rarity: "common" },
  { key: "skin_pink",    name: "Bubblegum",    color: 0xff8aa3, rarity: "common" },
  { key: "skin_white",   name: "Off-White",    color: 0xf4efe6, rarity: "common" },

  // Rares (30%)
  { key: "skin_gold",    name: "Gilded",       color: 0xd4af37, rarity: "rare" },
  { key: "skin_chrome",  name: "Chrome",       color: 0xb0b0b0, rarity: "rare" },
  { key: "skin_neon",    name: "Neon Lime",    color: 0xc0fa3a, rarity: "rare" },

  // Legendaries (10%)
  { key: "skin_disco",   name: "Disco",        color: 0xff37c7, rarity: "legendary" },
  { key: "skin_paris",   name: "Paris Métro",  color: 0x163359, rarity: "legendary" },
];

const RARITY_WEIGHT: Record<Rarity, number> = {
  common: 60,
  rare: 30,
  legendary: 10,
};

const DUPLICATE_REWARD: Record<Rarity, number> = {
  common: 15,
  rare: 40,
  legendary: 100,
};

export const MysteryBox = {
  catalog(): SkinDef[] { return SKINS.slice(); },

  /** Returns true if the player can afford a single roll. */
  canAfford(): boolean { return GameState.currency >= MYSTERY_BOX_COST; },

  /** Returns # of distinct skins owned vs total — useful for the shop progress chip. */
  ownership(): { owned: number; total: number } {
    let owned = 0;
    for (const s of SKINS) if (GameState.isUnlocked(s.key)) owned++;
    return { owned, total: SKINS.length };
  },

  /**
   * Spends MYSTERY_BOX_COST, picks one skin, applies the unlock or coin
   * payout, and returns the result for the UI to animate.
   * Throws if the player can't afford.
   */
  roll(): RollResult {
    if (!GameState.spend(MYSTERY_BOX_COST)) {
      throw new Error("Not enough coins for a mystery box.");
    }
    const skin = pickSkin();
    const alreadyOwned = GameState.isUnlocked(skin.key);
    if (!alreadyOwned) {
      GameState.unlock(skin.key);
      return { skin, duplicate: false, coinsAwarded: 0 };
    }
    const refund = DUPLICATE_REWARD[skin.rarity];
    GameState.addCurrency(refund);
    return { skin, duplicate: true, coinsAwarded: refund };
  },

  /**
   * Peek-only — picks a skin without spending or unlocking. Useful for
   * preview animations / dev tools.
   */
  peek(): SkinDef {
    return pickSkin();
  },
};

function pickSkin(): SkinDef {
  // Two-stage roll: rarity tier first, then uniform within the tier.
  const totalWeight = Object.values(RARITY_WEIGHT).reduce((a, b) => a + b, 0);
  let r = Math.random() * totalWeight;
  let chosenRarity: Rarity = "common";
  for (const [rarity, w] of Object.entries(RARITY_WEIGHT) as [Rarity, number][]) {
    if (r < w) { chosenRarity = rarity; break; }
    r -= w;
  }
  const pool = SKINS.filter((s) => s.rarity === chosenRarity);
  return pool[Math.floor(Math.random() * pool.length)] ?? SKINS[0];
}

/** CSS class name to attach to UI elements depending on rarity. */
export function rarityClass(r: Rarity): string {
  return `is-rarity-${r}`;
}

/** Human-readable label. */
export function rarityLabel(r: Rarity): string {
  return r.toUpperCase();
}
