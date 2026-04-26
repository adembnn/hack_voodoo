export type ColorKey = "red" | "blue" | "yellow" | "green" | "purple" | "orange";

export type NodeKind = "junction" | "spawn" | "station" | "exit";

export interface Vec2 { x: number; y: number; }

export interface NodeDef {
  id: string;
  pos: Vec2;
  kind: NodeKind;
}

export interface EdgeDef {
  id: string;
  a: string;
  b: string;
}

import type { BusTypeKey } from "./BusTypes";

export interface SpawnDef {
  nodeId: string;
  startEdge: string;
  busColor: ColorKey;
  at: number;
  interval?: number;
  /**
   * Capacity override. If omitted the bus uses its bus-type default.
   * Kept around for legacy/auto-generated levels that hard-coded a capacity.
   */
  capacity?: number;
  speed?: number;
  /** Bus class (capacity, model). Defaults to "basic". */
  busType?: BusTypeKey;
}

export interface StationDef {
  nodeId: string;
  emitEdge: string;
  color: ColorKey;
  emitInterval: number;
  emitOffset?: number;
  /**
   * Hard-cap on the number of stickmen that can wait at this station.
   * Once the queue reaches `capacity`, the saturation timer starts ticking
   * and the run fails after the grace window unless a bus picks one up.
   * `maxPickups` is a deprecated alias kept for backwards compatibility
   * with existing level JSON files.
   */
  capacity?: number;
  /** @deprecated Use `capacity`. Kept as alias for legacy levels. */
  maxPickups?: number;
}

export interface ExitDef {
  nodeId: string;
}

export interface ToolDef {
  id: string;
  type: "portal" | "barrier" | "speedZone" | "magnet" | "hole" | "uturn" | "switch";
  pos?: Vec2;
  edgeId?: string;
  /**
   * For `switch` tools, this is the junction node the switch sits on.
   * The bus's outgoing edge at that node is dictated by the switch state.
   */
  nodeId?: string;
  state?: Record<string, unknown>;
  pairId?: string;
  /**
   * Tool-specific config blob. For `switch`:
   *   {
   *     options: string[]   // ordered outgoing edge IDs the switch cycles through
   *     initial?: number    // 0-based index of the option active on level start
   *   }
   */
  config?: Record<string, unknown>;
}

export interface ObjectiveDef {
  type: "delivery" | "survive" | "score";
  target?: number;
  duration?: number;
}

export interface LevelDef {
  id: string;
  name: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  par: number;
  /**
   * @deprecated Kept for editor compatibility only. The runtime no longer
   * uses a session timer — game-over is now driven by station saturation
   * (see `StationDef.capacity`). Existing JSON files may still ship this
   * field; new levels can omit it.
   */
  timeLimit: number;
  nodes: NodeDef[];
  edges: EdgeDef[];
  spawns: SpawnDef[];
  stations: StationDef[];
  exits: ExitDef[];
  tools: ToolDef[];
  objectives: ObjectiveDef[];
  hints?: string[];
  decorations?: Array<{ id: string; type: "tree"; x: number; z: number }>;
}

export const COLOR_HEX: Record<ColorKey, number> = {
  red: 0xff5b6e,
  blue: 0x46d2ff,
  yellow: 0xffcc00,
  green: 0x74e07c,
  purple: 0xb586ff,
  orange: 0xffa14a,
};

export const COLOR_HEX_CSS: Record<ColorKey, string> = {
  red: "#ff5b6e",
  blue: "#46d2ff",
  yellow: "#ffcc00",
  green: "#74e07c",
  purple: "#b586ff",
  orange: "#ffa14a",
};

export const ALL_COLORS: ColorKey[] = ["red", "blue", "yellow", "green", "purple", "orange"];
