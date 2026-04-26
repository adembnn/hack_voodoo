import type {
  LevelDef,
  NodeDef,
  EdgeDef,
  SpawnDef,
  StationDef,
  ToolDef,
  ColorKey,
} from "./types";

/**
 * Difficulty tiers exposed by the editor's "✨ Generate" modal.
 * "impossible" was removed in favor of a richer randomization story across
 * the three remaining tiers (a generated Difficult board can already be
 * very tight thanks to the archetype + tool budget combinatorics).
 */
export type GenDifficulty = "easy" | "medium" | "difficult";

/**
 * Topology archetypes the generator chooses from. Each archetype has its
 * own builder function that lays out nodes, edges, switches and tools in a
 * structurally distinct way — so two consecutive Generate clicks produce
 * boards that actually feel different (and not just colour-shuffled
 * versions of the canonical "spawn → fan → exit" topology).
 *
 *  - fan:      classic vertical station fan between jL and jR
 *  - radial:   stations scattered around a polar arc (visually different
 *              from fan but mechanically familiar)
 *  - loopRing: closed ring of stations with two switches (entry direction
 *              + exit-vs-another-lap)
 *  - yFork:    two spawns merge into a shared spine, then split via a
 *              switch into two distinct exits
 *  - snake:    two parallel rows of stations connected via U-turn pads,
 *              creating a switch-back layout
 *  - hubSpoke: central hub with radial station spokes + a back-loop and
 *              an optional portal pair
 */
type Archetype = "fan" | "radial" | "loopRing" | "yFork" | "snake" | "hubSpoke";

interface TierKnobs {
  /** Display difficulty (1-5) used by LevelDef.difficulty + UI badges. */
  rank: 1 | 2 | 3 | 4 | 5;
  label: string;
  /** Inclusive range for how many distinct stations/colors the level has. */
  stationsRange: [number, number];
  /** Inclusive range for how many spawn points exist. */
  spawnsRange: [number, number];
  /** Seconds between buses from the same spawn (random in this range). */
  spawnIntervalRange: [number, number];
  /** Bus speed (random in range). */
  busSpeedRange: [number, number];
  /** Bus capacity (integer, random in range). */
  busCapacityRange: [number, number];
  /** Station emit interval (seconds). */
  emitIntervalRange: [number, number];
  /** Station saturation hard-cap (integer). */
  stationCapacityRange: [number, number];
  /** How many "extra" tools (uturn, magnet, portal) the builder may place. */
  toolBudget: number;
  /** Pool of archetypes eligible at this tier. */
  archetypes: Archetype[];
  /** Score contribution per delivery (rough par estimate). */
  parPerDelivery: number;
  /** Inclusive delivery target range. */
  deliveryRange: [number, number];
}

const TIERS: Record<GenDifficulty, TierKnobs> = {
  easy: {
    rank: 1,
    label: "Easy",
    stationsRange: [2, 3],
    spawnsRange: [1, 1],
    spawnIntervalRange: [7, 9],
    busSpeedRange: [2.2, 2.6],
    busCapacityRange: [3, 4],
    emitIntervalRange: [5, 7],
    stationCapacityRange: [4, 5],
    toolBudget: 0,
    archetypes: ["fan", "radial"],
    parPerDelivery: 220,
    deliveryRange: [6, 9],
  },
  medium: {
    rank: 2,
    label: "Medium",
    stationsRange: [3, 4],
    spawnsRange: [1, 2],
    spawnIntervalRange: [6, 8],
    busSpeedRange: [2.4, 2.8],
    busCapacityRange: [3, 5],
    emitIntervalRange: [5, 7],
    stationCapacityRange: [5, 6],
    toolBudget: 1,
    archetypes: ["fan", "radial", "loopRing", "yFork"],
    parPerDelivery: 230,
    deliveryRange: [12, 18],
  },
  difficult: {
    rank: 4,
    label: "Difficult",
    stationsRange: [4, 5],
    spawnsRange: [1, 2],
    spawnIntervalRange: [5, 7],
    busSpeedRange: [2.6, 3.0],
    busCapacityRange: [4, 5],
    emitIntervalRange: [5, 7],
    stationCapacityRange: [5, 7],
    toolBudget: 2,
    archetypes: ["radial", "loopRing", "yFork", "snake", "hubSpoke"],
    parPerDelivery: 240,
    deliveryRange: [22, 30],
  },
};

const COLOR_PALETTE: ColorKey[] = ["red", "blue", "yellow", "green", "purple", "orange"];

// ----- Seeded RNG ----------------------------------------------------------

interface Rng {
  next(): number;
  range(min: number, max: number): number;
  /** inclusive integer range [min, max] */
  intRange(min: number, max: number): number;
  pick<T>(arr: readonly T[]): T;
  shuffle<T>(arr: readonly T[]): T[];
  chance(p: number): boolean;
  /** symmetric jitter in [-amount, +amount] */
  jitter(amount: number): number;
}

/**
 * Mulberry32 — small, fast, well-distributed 32-bit PRNG. Plenty for
 * generating a level's worth of jittered positions and shuffled colors.
 */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed: number): Rng {
  const r = mulberry32(seed);
  return {
    next: r,
    range: (a, b) => a + (b - a) * r(),
    intRange: (a, b) => a + Math.floor(r() * (b - a + 1)),
    pick: (arr) => arr[Math.floor(r() * arr.length)],
    shuffle: (arr) => {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    chance: (p) => r() < p,
    jitter: (amount) => (r() * 2 - 1) * amount,
  };
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

// ----- Level builder helper -----------------------------------------------

/**
 * Tiny mutable scaffold that keeps node/edge/spawn/station/tool arrays in
 * one place so archetype builders can compose a level imperatively without
 * juggling five separate arrays.
 */
class LevelBuilder {
  nodes: NodeDef[] = [];
  edges: EdgeDef[] = [];
  spawns: SpawnDef[] = [];
  stations: StationDef[] = [];
  exits: { nodeId: string }[] = [];
  tools: ToolDef[] = [];

  junction(id: string, x: number, y: number): string {
    this.nodes.push({ id, pos: { x: round1(x), y: round1(y) }, kind: "junction" });
    return id;
  }
  spawnNode(id: string, x: number, y: number): string {
    this.nodes.push({ id, pos: { x: round1(x), y: round1(y) }, kind: "spawn" });
    return id;
  }
  stationNode(id: string, x: number, y: number): string {
    this.nodes.push({ id, pos: { x: round1(x), y: round1(y) }, kind: "station" });
    return id;
  }
  exitNode(id: string, x: number, y: number): string {
    this.nodes.push({ id, pos: { x: round1(x), y: round1(y) }, kind: "exit" });
    this.exits.push({ nodeId: id });
    return id;
  }
  edge(id: string, a: string, b: string): string {
    this.edges.push({ id, a, b });
    return id;
  }
  station(nodeId: string, color: ColorKey, emitEdge: string, emitInterval: number, capacity: number) {
    this.stations.push({ nodeId, color, emitEdge, emitInterval, capacity });
  }
  spawnDef(def: SpawnDef) {
    this.spawns.push(def);
  }
  switchTool(id: string, nodeId: string, options: string[], initial = 0) {
    this.tools.push({ id, type: "switch", nodeId, config: { options, initial } });
  }
  uturn(id: string, edgeId: string, t = 0.5) {
    this.tools.push({ id, type: "uturn", edgeId, config: { t } });
  }
  magnet(id: string, edgeId: string, t = 0.5) {
    this.tools.push({ id, type: "magnet", edgeId, config: { t } });
  }
  portalPair(
    idA: string,
    idB: string,
    posA: { x: number; y: number },
    posB: { x: number; y: number },
    pairId: string,
  ) {
    this.tools.push({ id: idA, type: "portal", pos: posA, pairId });
    this.tools.push({ id: idB, type: "portal", pos: posB, pairId });
  }
  nodeAt(id: string): NodeDef | undefined {
    return this.nodes.find((n) => n.id === id);
  }
}

interface SpawnAnchor {
  nodeId: string;
  startEdge: string;
}

interface BuildContext {
  rng: Rng;
  knobs: TierKnobs;
  stationCount: number;
  spawnCount: number;
  /** Final color list (length === stationCount), already shuffled. */
  colors: ColorKey[];
  archetype: Archetype;
}

// ===========================================================================
// Archetype builders
// ===========================================================================

/**
 * Classic fan: spawn(s) → jL → vertical column of stations → jR → exit.
 * Randomizes station Y/X jitter, station count within tier range, color
 * order, optional U-turn / magnet, and (on Difficult) an optional back-loop.
 */
function buildFan(ctx: BuildContext): LevelDef {
  const { rng, knobs, stationCount, spawnCount, colors } = ctx;
  const b = new LevelBuilder();

  const spawnX = -8;
  const exitX = 8;
  const jLx = round1(-3 + rng.jitter(0.4));
  const jRx = round1(3 + rng.jitter(0.4));

  b.junction("jL", jLx, 0);
  b.junction("jR", jRx, 0);

  // Spawns
  const anchors: SpawnAnchor[] = [];
  if (spawnCount === 1) {
    const id = b.spawnNode("spawn", spawnX, rng.jitter(0.4));
    anchors.push({ nodeId: id, startEdge: b.edge("e_in_1", id, "jL") });
  } else {
    const spread = rng.range(1.4, 2.4);
    const a = b.spawnNode("spawnA", spawnX, -spread);
    const c = b.spawnNode("spawnB", spawnX, spread);
    anchors.push({ nodeId: a, startEdge: b.edge("e_inA", a, "jL") });
    anchors.push({ nodeId: c, startEdge: b.edge("e_inB", c, "jL") });
  }

  // Stations (vertical fan)
  const span = rng.range(2.0, 2.8);
  const baseY = -((stationCount - 1) * span) / 2;
  const inEdgeIds: string[] = [];
  const outEdgeIds: string[] = [];
  for (let i = 0; i < stationCount; i++) {
    const y = baseY + i * span + rng.jitter(0.3);
    const x = rng.jitter(0.6);
    const sid = b.stationNode(`st_${colors[i]}`, x, y);
    const eIn = b.edge(`e_in_st${i + 1}`, "jL", sid);
    const eOut = b.edge(`e_out_st${i + 1}`, sid, "jR");
    inEdgeIds.push(eIn);
    outEdgeIds.push(eOut);
    b.station(sid, colors[i], eIn, randEmit(rng, knobs), randStCap(rng, knobs));
  }

  b.exitNode("exit", exitX, 0);
  b.edge("e_out", "jR", "exit");

  // Switch on jL chooses which station-feed to use
  if (inEdgeIds.length >= 2) {
    b.switchTool("sw_jL", "jL", rng.shuffle(inEdgeIds), 0);
  }

  // Optional back-loop on Difficult
  if (knobs.toolBudget >= 2 && rng.chance(0.55)) {
    b.junction("jBackL", jLx, -5);
    b.junction("jBackR", jRx, -5);
    b.edge("e_loopA", "jL", "jBackL");
    const eLoopB = b.edge("e_loopB", "jBackL", "jBackR");
    b.edge("e_loopC", "jBackR", "jR");
    if (rng.chance(0.6)) b.uturn("ut_loop", eLoopB);
  }

  spendToolBudget(b, ctx, { inEdges: inEdgeIds, outEdges: outEdgeIds });
  configureSpawns(b, ctx, anchors);
  return finalize(b, ctx, "fan");
}

/**
 * Radial: same spawn → jL → stations → jR → exit skeleton, but the stations
 * are scattered along a partial arc around the centre instead of a vertical
 * column. Mechanically familiar, visually distinct.
 */
function buildRadial(ctx: BuildContext): LevelDef {
  const { rng, knobs, stationCount, spawnCount, colors } = ctx;
  const b = new LevelBuilder();

  const spawnX = -8;
  const exitX = 8;

  b.junction("jL", -4.5, rng.jitter(0.3));
  b.junction("jR", 4.5, rng.jitter(0.3));

  const anchors: SpawnAnchor[] = [];
  if (spawnCount === 1) {
    const id = b.spawnNode("spawn", spawnX, rng.jitter(0.4));
    anchors.push({ nodeId: id, startEdge: b.edge("e_in_1", id, "jL") });
  } else {
    const spread = rng.range(1.6, 2.4);
    const a = b.spawnNode("spawnA", spawnX, -spread);
    const c = b.spawnNode("spawnB", spawnX, spread);
    anchors.push({ nodeId: a, startEdge: b.edge("e_inA", a, "jL") });
    anchors.push({ nodeId: c, startEdge: b.edge("e_inB", c, "jL") });
  }

  // Stations on a polar arc spanning roughly 110° centred on the vertical
  // axis (so they wrap around the centre instead of stacking).
  const radius = rng.range(2.4, 3.2);
  const arcSpan = Math.PI * 1.1;
  const angleOffset = rng.jitter(0.2);
  const inEdgeIds: string[] = [];
  const outEdgeIds: string[] = [];
  const stationOrder = rng.shuffle(colors);
  for (let i = 0; i < stationCount; i++) {
    const t = stationCount === 1 ? 0.5 : i / (stationCount - 1);
    const ang = -arcSpan / 2 + t * arcSpan + angleOffset + rng.jitter(arcSpan / (stationCount * 5));
    const x = Math.sin(ang) * radius * 0.65;
    const y = -Math.cos(ang) * radius;
    const color = stationOrder[i];
    const sid = b.stationNode(`st_${color}`, x, y);
    const eIn = b.edge(`e_in_st${i + 1}`, "jL", sid);
    const eOut = b.edge(`e_out_st${i + 1}`, sid, "jR");
    inEdgeIds.push(eIn);
    outEdgeIds.push(eOut);
    b.station(sid, color, eIn, randEmit(rng, knobs), randStCap(rng, knobs));
  }

  b.exitNode("exit", exitX, 0);
  b.edge("e_out", "jR", "exit");

  if (inEdgeIds.length >= 2) {
    b.switchTool("sw_jL", "jL", rng.shuffle(inEdgeIds), 0);
  }

  spendToolBudget(b, ctx, { inEdges: inEdgeIds, outEdges: outEdgeIds });
  configureSpawns(b, ctx, anchors);
  return finalize(b, ctx, "radial");
}

/**
 * LoopRing: a closed ring containing 2 junctions (jEntry on the left,
 * jExit on the right) and the stations distributed across the top and
 * bottom arcs. Two switches: jEntry picks ring direction, jExit decides
 * "leave now" or "another lap".
 */
function buildLoopRing(ctx: BuildContext): LevelDef {
  const { rng, knobs, stationCount, spawnCount, colors } = ctx;
  const b = new LevelBuilder();

  const R = rng.range(3.2, 4.0);
  const pointAtAngle = (theta: number, r = R) => ({
    x: Math.cos(theta) * r,
    y: -Math.sin(theta) * r,
  });
  const jEntryPos = pointAtAngle(Math.PI);
  const jExitPos = pointAtAngle(0);
  b.junction("jEntry", jEntryPos.x, jEntryPos.y);
  b.junction("jExit", jExitPos.x, jExitPos.y);

  // Split stations between top arc (between jEntry and jExit going through
  // the top of the circle) and bottom arc (going through the bottom).
  const topCount = Math.ceil(stationCount / 2);
  const bottomCount = stationCount - topCount;
  const stationOrder = rng.shuffle(colors);
  let colorIdx = 0;

  // Ring node order, clockwise starting from jEntry:
  //   jEntry → [top stations: angles π → 0] → jExit → [bottom stations: angles 0 → -π wrap to -π] → jEntry
  const ringNodeIds: string[] = ["jEntry"];

  for (let i = 0; i < topCount; i++) {
    const t = (i + 1) / (topCount + 1);
    const ang = Math.PI * (1 - t) + rng.jitter(0.1);
    const pos = pointAtAngle(ang);
    const color = stationOrder[colorIdx++];
    const sid = b.stationNode(`st_${color}`, pos.x, pos.y);
    ringNodeIds.push(sid);
  }
  ringNodeIds.push("jExit");
  for (let i = 0; i < bottomCount; i++) {
    const t = (i + 1) / (bottomCount + 1);
    const ang = -Math.PI * t + rng.jitter(0.1);
    const pos = pointAtAngle(ang);
    const color = stationOrder[colorIdx++];
    const sid = b.stationNode(`st_${color}`, pos.x, pos.y);
    ringNodeIds.push(sid);
  }

  // Build ring edges (cycle)
  const ringEdgeIds: string[] = [];
  for (let i = 0; i < ringNodeIds.length; i++) {
    const a = ringNodeIds[i];
    const c = ringNodeIds[(i + 1) % ringNodeIds.length];
    ringEdgeIds.push(b.edge(`e_ring_${i + 1}`, a, c));
  }

  // External edges: spawn(s) → jEntry, jExit → exit
  const anchors: SpawnAnchor[] = [];
  if (spawnCount === 1) {
    const sId = b.spawnNode("spawn", -8, jEntryPos.y);
    anchors.push({ nodeId: sId, startEdge: b.edge("e_spawn_in", sId, "jEntry") });
  } else {
    const a = b.spawnNode("spawnA", -8, jEntryPos.y - 1.6);
    const c = b.spawnNode("spawnB", -8, jEntryPos.y + 1.6);
    anchors.push({ nodeId: a, startEdge: b.edge("e_inA", a, "jEntry") });
    anchors.push({ nodeId: c, startEdge: b.edge("e_inB", c, "jEntry") });
  }
  b.exitNode("exit", 8, jExitPos.y);
  const eExit = b.edge("e_exit", "jExit", "exit");

  // Station defs (use whichever ring edge first connects to each station)
  for (let i = 1; i < ringNodeIds.length; i++) {
    const id = ringNodeIds[i];
    if (id === "jExit") continue;
    const incident = b.edges.find((e) => e.a === id || e.b === id);
    if (!incident) continue;
    const color = id.replace("st_", "") as ColorKey;
    b.station(id, color, incident.id, randEmit(rng, knobs), randStCap(rng, knobs));
  }

  // Switches
  const jEntryRingEdges = b.edges
    .filter((e) => (e.a === "jEntry" || e.b === "jEntry") && e.id.startsWith("e_ring_"))
    .map((e) => e.id);
  if (jEntryRingEdges.length >= 2) {
    b.switchTool("sw_jEntry", "jEntry", rng.shuffle(jEntryRingEdges), 0);
  }
  const jExitOptions = b.edges
    .filter((e) => e.a === "jExit" || e.b === "jExit")
    .map((e) => e.id);
  if (jExitOptions.length >= 2) {
    // Default to "leave now"
    const idx = jExitOptions.indexOf(eExit);
    if (idx > 0) [jExitOptions[0], jExitOptions[idx]] = [jExitOptions[idx], jExitOptions[0]];
    b.switchTool("sw_jExit", "jExit", jExitOptions, 0);
  }

  // Tools
  if (knobs.toolBudget >= 1 && rng.chance(0.6)) {
    b.uturn("ut_1", rng.pick(ringEdgeIds));
  }
  if (knobs.toolBudget >= 2 && rng.chance(0.5)) {
    b.magnet("mg_1", rng.pick(ringEdgeIds));
  }

  configureSpawns(b, ctx, anchors);
  return finalize(b, ctx, "loopRing");
}

/**
 * Y-Fork: two spawns merge at jMerge, share a station spine, then split
 * via jSplit into either one or two exits. If we pick 2 exits the split
 * junction gets its own switch — a satisfying double-routing puzzle.
 */
function buildYFork(ctx: BuildContext): LevelDef {
  const { rng, knobs, stationCount, colors } = ctx;
  const b = new LevelBuilder();

  // YFork is built around the merge concept — always use 2 spawns
  b.junction("jMerge", -3, 0);
  b.junction("jSplit", 3, 0);

  const anchors: SpawnAnchor[] = [];
  const a = b.spawnNode("spawnA", -8, -2.5);
  const c = b.spawnNode("spawnB", -8, 2.5);
  anchors.push({ nodeId: a, startEdge: b.edge("e_inA", a, "jMerge") });
  anchors.push({ nodeId: c, startEdge: b.edge("e_inB", c, "jMerge") });

  // Stations on the shared spine
  const span = rng.range(2.0, 2.6);
  const baseY = -((stationCount - 1) * span) / 2;
  const inEdgeIds: string[] = [];
  const outEdgeIds: string[] = [];
  for (let i = 0; i < stationCount; i++) {
    const y = baseY + i * span + rng.jitter(0.3);
    const x = rng.jitter(0.5);
    const color = colors[i];
    const sid = b.stationNode(`st_${color}`, x, y);
    const eIn = b.edge(`e_in_st${i + 1}`, "jMerge", sid);
    const eOut = b.edge(`e_out_st${i + 1}`, sid, "jSplit");
    inEdgeIds.push(eIn);
    outEdgeIds.push(eOut);
    b.station(sid, color, eIn, randEmit(rng, knobs), randStCap(rng, knobs));
  }

  // Exit topology
  const useTwoExits = rng.chance(0.7);
  if (useTwoExits) {
    b.exitNode("exitA", 8, -2.5);
    b.exitNode("exitB", 8, 2.5);
    const eA = b.edge("e_outA", "jSplit", "exitA");
    const eB = b.edge("e_outB", "jSplit", "exitB");
    b.switchTool("sw_jSplit", "jSplit", [eA, eB], 0);
  } else {
    b.exitNode("exit", 8, 0);
    b.edge("e_out", "jSplit", "exit");
  }

  if (inEdgeIds.length >= 2) {
    b.switchTool("sw_jMerge", "jMerge", rng.shuffle(inEdgeIds), 0);
  }

  spendToolBudget(b, ctx, { inEdges: inEdgeIds, outEdges: outEdgeIds });
  configureSpawns(b, ctx, anchors);
  return finalize(b, ctx, "yFork");
}

/**
 * Snake / Switchback: stations arranged in two parallel rows, the bus
 * traverses the top row left-to-right, transfers down via jRight, then
 * traverses the bottom row right-to-left back to jLeft, where a switch
 * decides whether to exit or do another pass.
 */
function buildSnake(ctx: BuildContext): LevelDef {
  const { rng, knobs, stationCount, colors } = ctx;
  const b = new LevelBuilder();

  const topCount = Math.max(1, Math.ceil(stationCount / 2));
  const bottomCount = Math.max(1, stationCount - topCount);

  const topY = round1(-2.6 + rng.jitter(0.3));
  const botY = round1(2.6 + rng.jitter(0.3));

  b.junction("jLeft", -5, 0);
  b.junction("jRight", 5, 0);

  const sId = b.spawnNode("spawn", -8, topY);
  const startEdge = b.edge("e_spawn", sId, "jLeft");

  // Top row, left → right
  let prev = "jLeft";
  const stationInEdge: Record<string, string> = {};
  for (let i = 0; i < topCount; i++) {
    const denom = Math.max(1, topCount - 1);
    const x = -3 + (i * 6) / denom;
    const color = colors[i];
    const sid = b.stationNode(`st_${color}`, x, topY);
    const eIn = b.edge(`e_top_${i + 1}`, prev, sid);
    stationInEdge[sid] = eIn;
    prev = sid;
  }
  const eTopRight = b.edge("e_top_right", prev, "jRight");

  // Bottom row, right → left
  prev = "jRight";
  for (let i = 0; i < bottomCount; i++) {
    const denom = Math.max(1, bottomCount - 1);
    const x = 3 - (i * 6) / denom;
    const color = colors[topCount + i];
    if (!color) break;
    const sid = b.stationNode(`st_${color}`, x, botY);
    const eIn = b.edge(`e_bot_${i + 1}`, prev, sid);
    stationInEdge[sid] = eIn;
    prev = sid;
  }
  const eBotLeft = b.edge("e_bot_left", prev, "jLeft");

  // Exit
  b.exitNode("exit", -8, botY);
  const eExit = b.edge("e_exit", "jLeft", "exit");

  // Station defs
  for (let i = 0; i < stationCount; i++) {
    const color = colors[i];
    const sid = `st_${color}`;
    const eIn = stationInEdge[sid];
    if (!eIn) continue;
    b.station(sid, color, eIn, randEmit(rng, knobs), randStCap(rng, knobs));
  }

  // Switch on jLeft: decide between [continue snake, exit].
  // Outgoing options from jLeft, excluding the back-edge from the spawn.
  const jLeftOutgoing = b.edges
    .filter((e) => (e.a === "jLeft" || e.b === "jLeft") && e.id !== startEdge)
    .map((e) => e.id);
  // Default to "continue snake" so the bus enters the top row first.
  const continueIdx = jLeftOutgoing.findIndex((id) => id.startsWith("e_top_"));
  if (continueIdx > 0) {
    [jLeftOutgoing[0], jLeftOutgoing[continueIdx]] = [jLeftOutgoing[continueIdx], jLeftOutgoing[0]];
  }
  if (jLeftOutgoing.length >= 2) {
    b.switchTool("sw_jLeft", "jLeft", jLeftOutgoing, 0);
  }

  // Tools: U-turn pads at the row-transition edges add character
  if (knobs.toolBudget >= 1) b.uturn("ut_top_right", eTopRight);
  if (knobs.toolBudget >= 2) b.uturn("ut_bot_left", eBotLeft);

  void eExit;
  configureSpawns(b, ctx, [{ nodeId: sId, startEdge }]);
  return finalize(b, ctx, "snake");
}

/**
 * Hub-and-Spoke: a central hub junction with stations on radial spokes,
 * funnelling into an outer ring junction (jRing) that routes to the exit
 * — with an optional back-loop and an optional portal pair across the hub.
 */
function buildHubSpoke(ctx: BuildContext): LevelDef {
  const { rng, knobs, stationCount, colors } = ctx;
  const b = new LevelBuilder();

  const r = rng.range(2.6, 3.2);

  b.junction("jHub", 0, 0);
  b.junction("jRing", 5, 0);

  const sId = b.spawnNode("spawn", -8, 0);
  const startEdge = b.edge("e_spawn", sId, "jHub");

  // Stations on the right hemisphere of the hub
  const inEdgeIds: string[] = [];
  const outEdgeIds: string[] = [];
  for (let i = 0; i < stationCount; i++) {
    const t = stationCount === 1 ? 0.5 : i / (stationCount - 1);
    const ang = -Math.PI / 2 + Math.PI * t + rng.jitter(0.1);
    const x = Math.cos(ang) * r;
    const y = -Math.sin(ang) * r;
    const color = colors[i];
    const sid = b.stationNode(`st_${color}`, x, y);
    const eIn = b.edge(`e_hub_in_${i + 1}`, "jHub", sid);
    const eOut = b.edge(`e_hub_out_${i + 1}`, sid, "jRing");
    inEdgeIds.push(eIn);
    outEdgeIds.push(eOut);
    b.station(sid, color, eIn, randEmit(rng, knobs), randStCap(rng, knobs));
  }

  b.exitNode("exit", 8, 0);
  const eExit = b.edge("e_exit", "jRing", "exit");

  const useBackLoop = knobs.toolBudget >= 2 && rng.chance(0.7);
  if (useBackLoop) {
    b.junction("jBackR", 4, 5);
    b.junction("jBackL", -4, 5);
    const eBack1 = b.edge("e_back1", "jRing", "jBackR");
    const eBack2 = b.edge("e_back2", "jBackR", "jBackL");
    b.edge("e_back3", "jBackL", "jHub");
    b.switchTool("sw_jRing", "jRing", [eExit, eBack1], 0);
    if (rng.chance(0.5)) b.uturn("ut_back", eBack2);
  }

  if (inEdgeIds.length >= 2) {
    b.switchTool("sw_jHub", "jHub", rng.shuffle(inEdgeIds), 0);
  }

  // Optional portal pair across the hub for visual flair
  if (knobs.toolBudget >= 2 && rng.chance(0.4)) {
    const py = useBackLoop ? -3 : 3;
    b.portalPair(
      "portal_a",
      "portal_b",
      { x: -2.5, y: py },
      { x: 2.5, y: py },
      "p_pair_hub",
    );
  }

  spendToolBudget(b, ctx, { inEdges: inEdgeIds, outEdges: outEdgeIds });
  configureSpawns(b, ctx, [{ nodeId: sId, startEdge }]);
  return finalize(b, ctx, "hubSpoke");
}

// ===========================================================================
// Shared helpers
// ===========================================================================

function randEmit(rng: Rng, knobs: TierKnobs): number {
  const [a, b] = knobs.emitIntervalRange;
  return Number(rng.range(a, b).toFixed(1));
}
function randStCap(rng: Rng, knobs: TierKnobs): number {
  const [a, b] = knobs.stationCapacityRange;
  return rng.intRange(a, b);
}

function configureSpawns(builder: LevelBuilder, ctx: BuildContext, anchors: SpawnAnchor[]) {
  const { rng, knobs, colors } = ctx;
  if (anchors.length === 0) return;
  const [iMin, iMax] = knobs.spawnIntervalRange;
  const interval = Number(rng.range(iMin, iMax).toFixed(1));
  const [vMin, vMax] = knobs.busSpeedRange;
  const speed = Number(rng.range(vMin, vMax).toFixed(2));
  const [cMin, cMax] = knobs.busCapacityRange;
  const capacity = rng.intRange(cMin, cMax);
  const stagger = Math.max(2, interval / Math.max(1, colors.length));
  for (let i = 0; i < colors.length; i++) {
    const anchor = anchors[i % anchors.length];
    builder.spawnDef({
      nodeId: anchor.nodeId,
      startEdge: anchor.startEdge,
      busColor: colors[i],
      at: Number((2 + i * stagger).toFixed(1)),
      interval,
      speed,
      capacity,
    });
  }
}

function spendToolBudget(
  builder: LevelBuilder,
  ctx: BuildContext,
  buckets: { inEdges: string[]; outEdges: string[] },
) {
  const { rng, knobs } = ctx;
  if (knobs.toolBudget <= 0) return;
  let id = 1;
  if (knobs.toolBudget >= 1 && buckets.outEdges.length > 0 && rng.chance(0.7)) {
    builder.uturn(`ut_extra_${id++}`, rng.pick(buckets.outEdges));
  }
  if (knobs.toolBudget >= 2 && buckets.inEdges.length > 0 && rng.chance(0.5)) {
    builder.magnet(`mg_extra_${id++}`, rng.pick(buckets.inEdges));
  }
}

function finalize(builder: LevelBuilder, ctx: BuildContext, archetype: Archetype): LevelDef {
  const { rng, knobs } = ctx;
  const target = rng.intRange(knobs.deliveryRange[0], knobs.deliveryRange[1]);
  const par = Math.round(target * knobs.parPerDelivery);
  const timeLimit = computeTimeLimit(ctx, target);
  const decorations = scatterTrees(builder, rng);
  const hints = pickHints(rng, archetype);
  const id = genId(archetype);
  return {
    id,
    name: `${ARCHETYPE_LABEL[archetype]} · ${knobs.label}`,
    difficulty: knobs.rank,
    par,
    timeLimit,
    nodes: builder.nodes,
    edges: builder.edges,
    spawns: builder.spawns,
    stations: builder.stations,
    exits: builder.exits,
    tools: builder.tools,
    objectives: [{ type: "delivery", target }],
    hints,
    decorations,
  };
}

function computeTimeLimit(ctx: BuildContext, target: number): number {
  const [cMin, cMax] = ctx.knobs.busCapacityRange;
  const cap = (cMin + cMax) / 2;
  const batches = Math.ceil(target / cap);
  const [iMin, iMax] = ctx.knobs.spawnIntervalRange;
  const interval = (iMin + iMax) / 2;
  return Math.max(25, Math.round(batches * interval * 0.85));
}

/**
 * Procedurally scatter trees on free space — avoids overlapping with any
 * node or edge midpoint. Replaces the old hand-coded decoration list.
 */
function scatterTrees(builder: LevelBuilder, rng: Rng): LevelDef["decorations"] {
  const trees: NonNullable<LevelDef["decorations"]> = [];
  const targetCount = rng.intRange(7, 11);
  const minDist = 1.5;
  const maxX = 9;
  const maxY = 6;
  let attempts = 0;
  let id = 1;
  while (trees.length < targetCount && attempts < 250) {
    attempts++;
    const x = rng.range(-maxX, maxX);
    const y = rng.range(-maxY, maxY);
    let ok = true;
    for (const node of builder.nodes) {
      const dx = node.pos.x - x;
      const dy = node.pos.y - y;
      if (dx * dx + dy * dy < minDist * minDist) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (const e of builder.edges) {
      const a = builder.nodeAt(e.a);
      const c = builder.nodeAt(e.b);
      if (!a || !c) continue;
      const mx = (a.pos.x + c.pos.x) / 2;
      const my = (a.pos.y + c.pos.y) / 2;
      const dx = mx - x;
      const dy = my - y;
      const t = minDist * 0.7;
      if (dx * dx + dy * dy < t * t) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (const t of trees) {
      const dx = t.x - x;
      const dy = t.z - y;
      if (dx * dx + dy * dy < minDist * minDist) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    trees.push({ id: `tree_${id++}`, type: "tree", x: round1(x), z: round1(y) });
  }
  return trees;
}

const ARCHETYPE_LABEL: Record<Archetype, string> = {
  fan: "Fan",
  radial: "Radial",
  loopRing: "Loop",
  yFork: "Y-Fork",
  snake: "Snake",
  hubSpoke: "Hub",
};

const HINT_POOLS: Record<Archetype, string[]> = {
  fan: [
    "Tap the rail switch to send the bus to a different stop.",
    "Watch the next bus's color — pre-flip the switch before it arrives.",
    "Stations that fill up too long lose the level. Keep them flowing.",
    "Plan two buses ahead; pre-stage the switch on the next color.",
  ],
  radial: [
    "Stations are scattered around the centre — same rules, fresh look.",
    "The switch cycles all incoming station lanes — read the active arrow.",
    "Some stations are further away than others. Pace your taps.",
  ],
  loopRing: [
    "The ring lets buses keep going — flip the exit switch to escape.",
    "Half-empty bus? Send it for another lap to top up its capacity.",
    "Both junctions have switches: entry decides direction, exit decides escape.",
    "Direction matters — clockwise and counter-clockwise visit different stations first.",
  ],
  yFork: [
    "Two spawns merge into one spine — colors mix at the junction.",
    "The split routes buses to different exits. Pick wisely.",
    "Stagger your switch flips: one at the merge, one at the split.",
  ],
  snake: [
    "Buses snake through both rows — patience pays off.",
    "U-turn pads at the corners can double-pickup a station.",
    "The exit switch decides when the bus is full enough to leave.",
    "Top row first, then bottom. Time the exit on the way back.",
  ],
  hubSpoke: [
    "All roads pass through the central hub — one switch rules them all.",
    "Recycle half-empty buses through the back-loop for a second pass.",
    "Portals (when present) teleport buses across the map — combo with the hub.",
    "Spokes are short — buses arrive fast. Keep flipping.",
  ],
};

function pickHints(rng: Rng, archetype: Archetype): string[] {
  const pool = HINT_POOLS[archetype];
  const shuffled = rng.shuffle(pool);
  return shuffled.slice(0, Math.min(3, shuffled.length));
}

let genCounter = 0;
function genId(prefix: string): string {
  genCounter = (genCounter + 1) & 0xffff;
  const seed = ((Date.now() & 0xffffff) ^ (genCounter * 0x9e37)).toString(36);
  return `gen_${prefix}_${seed}`;
}

// ===========================================================================
// Top-level dispatcher
// ===========================================================================

const BUILDERS: Record<Archetype, (ctx: BuildContext) => LevelDef> = {
  fan: buildFan,
  radial: buildRadial,
  loopRing: buildLoopRing,
  yFork: buildYFork,
  snake: buildSnake,
  hubSpoke: buildHubSpoke,
};

/**
 * Generate a fresh, playable LevelDef tuned for the requested difficulty.
 * Each call seeds a fresh RNG and picks a random archetype eligible for the
 * tier, then randomizes positions, color order, tool placements and
 * decorations within the archetype — so successive presses never produce
 * identical boards.
 */
export function generateLevel(difficulty: GenDifficulty): LevelDef {
  const knobs = TIERS[difficulty];
  // Mix Date.now() with Math.random() so back-to-back calls within the same
  // millisecond still get different seeds.
  const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
  const rng = makeRng(seed);
  const archetype = rng.pick(knobs.archetypes);

  const stationCount = rng.intRange(knobs.stationsRange[0], knobs.stationsRange[1]);
  let spawnCount = rng.intRange(knobs.spawnsRange[0], knobs.spawnsRange[1]);
  // YFork is built around the merge concept — force at least 2 spawns
  if (archetype === "yFork") spawnCount = Math.max(2, spawnCount);

  // Pick a fresh, shuffled colour subset large enough to give every station
  // a unique colour. We never need more than the palette size; if a tier
  // ever requested more we'd just cap to what's available.
  const colors = rng
    .shuffle(COLOR_PALETTE)
    .slice(0, Math.min(stationCount, COLOR_PALETTE.length));

  const ctx: BuildContext = {
    rng,
    knobs,
    stationCount: colors.length,
    spawnCount,
    colors,
    archetype,
  };

  return BUILDERS[archetype](ctx);
}
