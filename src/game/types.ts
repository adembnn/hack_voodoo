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

export interface SpawnDef {
  nodeId: string;
  startEdge: string;
  busColor: ColorKey;
  at: number;
  interval?: number;
  capacity?: number;
  speed?: number;
}

export interface StationDef {
  nodeId: string;
  emitEdge: string;
  color: ColorKey;
  emitInterval: number;
  emitOffset?: number;
  maxPickups?: number;
}

export interface ExitDef {
  nodeId: string;
}

export interface ToolDef {
  id: string;
  type: "switch" | "stoplight" | "directionSign" | "portal" | "barrier" | "speedZone" | "magnet" | "hole";
  pos?: Vec2;
  edgeId?: string;
  nodeId?: string;
  state?: Record<string, unknown>;
  pairId?: string;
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
  timeLimit: number;
  nodes: NodeDef[];
  edges: EdgeDef[];
  spawns: SpawnDef[];
  stations: StationDef[];
  exits: ExitDef[];
  tools: ToolDef[];
  objectives: ObjectiveDef[];
  hints?: string[];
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
