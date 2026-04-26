import type {
  LevelDef,
  NodeDef,
  EdgeDef,
  SpawnDef,
  StationDef,
  ToolDef,
  ColorKey,
} from "./types";

export type GenDifficulty = "easy" | "medium" | "difficult" | "impossible";

interface DifficultyKnobs {
  /** Display difficulty (1-5) used by LevelDef.difficulty + UI badges. */
  rank: 1 | 2 | 3 | 4 | 5;
  /** How many distinct stations / colors to fan in the middle column. */
  stations: number;
  /** Number of spawn points on the left column. */
  spawns: number;
  /** Spawn interval (seconds between buses from the same spawn). */
  spawnInterval: number;
  /** Per-bus speed (matches the existing levels' speed field). */
  busSpeed: number;
  /** Bus capacity override (3 default). */
  busCapacity: number;
  /** How many barrier tools to drop on station-feed edges. */
  barriers: number;
  /** How many U-turn tools to drop on outbound edges. */
  uturns: number;
  /** Seconds the player has to clear the delivery objective. */
  timeLimit: number;
  /** Delivery target (count of stickmen the player must drop off). */
  deliveryTarget: number;
  /** Extra back-loop wiring (right-junction → bottom-loop → left-junction). */
  loop: boolean;
  /** Add a magnet tool on the spawn-feed edge. */
  magnet: boolean;
  /** Add a portal pair (one inside the loop, one near exit) — needs loop = true. */
  portal: boolean;
  /** Score par. */
  par: number;
  /** Display name. */
  label: string;
}

const KNOBS: Record<GenDifficulty, DifficultyKnobs> = {
  easy: {
    rank: 1,
    stations: 2,
    spawns: 1,
    spawnInterval: 8,
    busSpeed: 2.4,
    busCapacity: 3,
    barriers: 1,
    uturns: 0,
    timeLimit: 32,
    deliveryTarget: 6,
    loop: false,
    magnet: false,
    portal: false,
    par: 1500,
    label: "Easy",
  },
  medium: {
    rank: 2,
    stations: 3,
    spawns: 1,
    spawnInterval: 7,
    busSpeed: 2.6,
    busCapacity: 4,
    barriers: 2,
    uturns: 0,
    timeLimit: 48,
    deliveryTarget: 14,
    loop: false,
    magnet: false,
    portal: false,
    par: 3200,
    label: "Medium",
  },
  difficult: {
    rank: 4,
    stations: 4,
    spawns: 2,
    spawnInterval: 5.5,
    busSpeed: 2.8,
    busCapacity: 4,
    barriers: 3,
    uturns: 1,
    timeLimit: 65,
    deliveryTarget: 26,
    loop: true,
    magnet: false,
    portal: false,
    par: 5200,
    label: "Difficult",
  },
  impossible: {
    rank: 5,
    stations: 5,
    spawns: 2,
    spawnInterval: 4,
    busSpeed: 3.2,
    busCapacity: 5,
    barriers: 4,
    uturns: 2,
    timeLimit: 75,
    deliveryTarget: 42,
    loop: true,
    magnet: true,
    portal: true,
    par: 8500,
    label: "Impossible",
  },
};

// Color palette — first N colors are used for stations/buses for a given
// difficulty. Order is chosen for visual contrast on adjacent rows.
const COLOR_PALETTE: ColorKey[] = ["red", "blue", "yellow", "green", "purple", "orange"];

const HINTS: Record<GenDifficulty, string[]> = {
  easy: [
    "Two stations — open road defaults to one, close the barrier to divert.",
    "Watch the bus color, plan one barrier flip per arrival.",
  ],
  medium: [
    "Cumulative routing: open = top, close one = mid, close both = bottom.",
    "Barriers send the bus to the next available shortest path.",
  ],
  difficult: [
    "Two spawns now — buses arrive in parallel, juggle barriers fast.",
    "Use the U-turn pad to recycle a bus through a station for a 2nd pickup.",
    "Lock the EXIT barrier to keep buses looping until they're full.",
  ],
  impossible: [
    "Five colors, two spawns, very tight clock — leave no station idle.",
    "Magnet pulls every nearby pickup onto a passing bus — keep it open.",
    "Portals teleport a bus across the map; pair them with a U-turn for combos.",
    "Lock barriers + EXIT to chain loop pickups; unlock at the last second.",
  ],
};

/**
 * Generate a fresh, playable LevelDef tuned for the requested difficulty.
 * The layout is the canonical "spawn(s) → left junction → stations fan →
 * right junction → exit" pattern that all hand-built levels use, with
 * an optional loop-back lane for higher difficulties.
 */
export function generateLevel(difficulty: GenDifficulty): LevelDef {
  const k = KNOBS[difficulty];
  const seed = Date.now() & 0xffff;
  const colors = COLOR_PALETTE.slice(0, k.stations);

  const nodes: NodeDef[] = [];
  const edges: EdgeDef[] = [];
  const spawns: SpawnDef[] = [];
  const stations: StationDef[] = [];
  const tools: ToolDef[] = [];

  // ---- Layout coordinates -------------------------------------------------
  // Use the same units the editor uses (integer-ish grid, +/-10 visible).
  const spawnX = -8;
  const exitX = 8;
  const jLx = -3;
  const jRx = 3;

  // ---- Spawn nodes --------------------------------------------------------
  // 1 spawn → centered. 2 spawns → split top/bottom.
  const spawnNodes: string[] = [];
  if (k.spawns === 1) {
    nodes.push({ id: "spawn", pos: { x: spawnX, y: 0 }, kind: "spawn" });
    spawnNodes.push("spawn");
  } else {
    nodes.push({ id: "spawnA", pos: { x: spawnX, y: -1.8 }, kind: "spawn" });
    nodes.push({ id: "spawnB", pos: { x: spawnX, y: 1.8 }, kind: "spawn" });
    spawnNodes.push("spawnA", "spawnB");
  }

  // ---- Junctions + Exit ---------------------------------------------------
  nodes.push({ id: "jL", pos: { x: jLx, y: 0 }, kind: "junction" });
  nodes.push({ id: "jR", pos: { x: jRx, y: 0 }, kind: "junction" });
  nodes.push({ id: "exit", pos: { x: exitX, y: 0 }, kind: "exit" });

  // Spawn → jL edges
  for (let i = 0; i < spawnNodes.length; i++) {
    const sId = spawnNodes[i];
    edges.push({ id: `e_in_${i + 1}`, a: sId, b: "jL" });
  }

  // jR → exit
  edges.push({ id: "e_out", a: "jR", b: "exit" });

  // ---- Stations (vertical fan between jL and jR) --------------------------
  // Distribute on Y so they're evenly spaced and labelled clearly.
  const stCount = k.stations;
  // Compute Y row positions, e.g. [-2.4, 0, 2.4] for 3 stations.
  const span = 2.6;
  const startY = -((stCount - 1) * span) / 2;
  const stationIds: string[] = [];
  const inEdgeIds: string[] = [];
  const outEdgeIds: string[] = [];
  for (let i = 0; i < stCount; i++) {
    const y = +(startY + i * span).toFixed(2);
    const id = `st_${colors[i]}`;
    stationIds.push(id);
    nodes.push({ id, pos: { x: 0, y }, kind: "station" });
    const eIn = `e_in_st${i + 1}`;
    const eOut = `e_out_st${i + 1}`;
    inEdgeIds.push(eIn);
    outEdgeIds.push(eOut);
    edges.push({ id: eIn, a: "jL", b: id });
    edges.push({ id: eOut, a: id, b: "jR" });
    stations.push({
      nodeId: id,
      emitEdge: eIn,
      color: colors[i],
      emitInterval: difficulty === "impossible" ? 3 : 4,
      maxPickups: difficulty === "easy" ? 3 : 4,
    });
  }

  // ---- Optional back-loop -------------------------------------------------
  // Adds a recyclable lane jR → jBackR → jBackL → jL so buses can re-enter
  // the station fan from the left after exiting the right junction.
  if (k.loop) {
    nodes.push({ id: "jBackL", pos: { x: jLx, y: -5 }, kind: "junction" });
    nodes.push({ id: "jBackR", pos: { x: jRx, y: -5 }, kind: "junction" });
    edges.push({ id: "e_loopA", a: "jL", b: "jBackL" });
    edges.push({ id: "e_loopB", a: "jBackL", b: "jBackR" });
    edges.push({ id: "e_loopC", a: "jBackR", b: "jR" });
  }

  // ---- Spawns config ------------------------------------------------------
  // Distribute colors round-robin across spawn points so every color gets
  // covered, and stagger 'at' so buses don't all arrive on top of each other.
  for (let i = 0; i < colors.length; i++) {
    const sIdx = i % spawnNodes.length;
    const spawnId = spawnNodes[sIdx];
    const startEdge = `e_in_${sIdx + 1}`;
    spawns.push({
      nodeId: spawnId,
      startEdge,
      busColor: colors[i],
      at: 2 + i * 2,
      interval: k.spawnInterval,
      speed: k.busSpeed,
      capacity: k.busCapacity,
    });
  }

  // ---- Barriers -----------------------------------------------------------
  // Drop barriers on the first N station-feed edges (top → bottom). This
  // gives the player cumulative routing à la level_002/003.
  const barrierCount = Math.min(k.barriers, inEdgeIds.length);
  for (let i = 0; i < barrierCount; i++) {
    tools.push({
      id: `br_${i + 1}`,
      type: "barrier",
      edgeId: inEdgeIds[i],
      config: { t: 0.5 },
    });
  }
  // For very hard tiers also place a barrier on the exit so the player
  // can hold buses inside the loop until they're full.
  if (k.barriers >= 4 && k.loop) {
    tools.push({
      id: "br_exit",
      type: "barrier",
      edgeId: "e_out",
      config: { t: 0.5 },
    });
  }

  // ---- U-turn pads --------------------------------------------------------
  // Drop on the last N outbound station edges (so they don't overlap barriers
  // visually). On Difficult+ this lets the player double-pick a station.
  const uturnCount = Math.min(k.uturns, outEdgeIds.length);
  for (let i = 0; i < uturnCount; i++) {
    const edgeId = outEdgeIds[outEdgeIds.length - 1 - i];
    tools.push({
      id: `ut_${i + 1}`,
      type: "uturn",
      edgeId,
      config: { t: 0.5 },
    });
  }
  // If looping and we have at least one uturn budget, also pad the loop's
  // bottom edge so the player can shorten a stuck loop.
  if (k.loop && k.uturns >= 2) {
    tools.push({
      id: "ut_loop",
      type: "uturn",
      edgeId: "e_loopB",
      config: { t: 0.5 },
    });
  }

  // ---- Magnet -------------------------------------------------------------
  // Pulls nearby pickups onto a passing bus — placed mid-station for impact.
  if (k.magnet) {
    const midEdge = inEdgeIds[Math.floor(inEdgeIds.length / 2)];
    tools.push({
      id: "magnet_1",
      type: "magnet",
      edgeId: midEdge,
      config: { t: 0.5 },
    });
  }

  // ---- Portal pair --------------------------------------------------------
  // Two endpoints on free space — entering one teleports the bus to the
  // partner. We mark them with a shared pairId so the runtime links them.
  if (k.portal && k.loop) {
    tools.push({
      id: "portal_a",
      type: "portal",
      pos: { x: -1.5, y: -5 },
      pairId: "p_pair",
    });
    tools.push({
      id: "portal_b",
      type: "portal",
      pos: { x: 1.5, y: -5 },
      pairId: "p_pair",
    });
  }

  // ---- Decorations --------------------------------------------------------
  // A handful of trees so the generated map doesn't feel empty. We avoid
  // placing them on top of nodes/stations.
  const decorations = makeDecorations(k.loop);

  return {
    id: `gen_${seed.toString(16)}`,
    name: `Generated · ${k.label}`,
    difficulty: k.rank,
    par: k.par,
    timeLimit: k.timeLimit,
    nodes,
    edges,
    spawns,
    stations,
    exits: [{ nodeId: "exit" }],
    tools,
    objectives: [{ type: "delivery", target: k.deliveryTarget }],
    hints: HINTS[difficulty],
    decorations,
  };
}

function makeDecorations(loop: boolean): LevelDef["decorations"] {
  const trees: NonNullable<LevelDef["decorations"]> = [
    { id: "tree_1", type: "tree", x: -7, z: -3.6 },
    { id: "tree_2", type: "tree", x: -7, z: 3.6 },
    { id: "tree_3", type: "tree", x: 7, z: -3.6 },
    { id: "tree_4", type: "tree", x: 7, z: 3.6 },
    { id: "tree_5", type: "tree", x: -1.6, z: 4.2 },
    { id: "tree_6", type: "tree", x: 1.6, z: -4.2 },
  ];
  if (loop) {
    trees.push(
      { id: "tree_7", type: "tree", x: -5.2, z: -6 },
      { id: "tree_8", type: "tree", x: 5.2, z: -6 },
    );
  }
  return trees;
}
