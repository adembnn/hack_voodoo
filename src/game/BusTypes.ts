import type { ModelKey } from "../assets/AssetLoader";

/**
 * Bus type registry. Each bus type maps to:
 *  - a model key (resolved by AssetLoader)
 *  - a passenger capacity
 *  - a player-facing label
 *
 * Add new entries here as we ship more bus models. The editor's Spawn
 * inspector reads this map to populate its dropdown, and GameScene reads
 * it at spawn-time to resolve capacity + model.
 */
export type BusTypeKey = "basic";

export interface BusTypeDef {
  label: string;
  /** AssetLoader model key (must exist in MODEL_KEYS). */
  model: ModelKey;
  /** How many stickmen the bus can carry. */
  capacity: number;
}

export const BUS_TYPES: Record<BusTypeKey, BusTypeDef> = {
  basic: { label: "Basic", model: "bus_basic", capacity: 3 },
};

export const DEFAULT_BUS_TYPE: BusTypeKey = "basic";

export const ALL_BUS_TYPES: BusTypeKey[] = Object.keys(BUS_TYPES) as BusTypeKey[];

export function busTypeOf(key: BusTypeKey | undefined): BusTypeDef {
  return BUS_TYPES[key ?? DEFAULT_BUS_TYPE] ?? BUS_TYPES[DEFAULT_BUS_TYPE];
}
