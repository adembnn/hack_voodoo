import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import type { LevelDef, SpawnDef, ColorKey, ToolDef } from "../game/types";
import { COLOR_HEX, COLOR_HEX_CSS, ALL_COLORS } from "../game/types";
import { LevelLoader } from "../game/LevelLoader";
import { PathGraph } from "../game/PathGraph";
import { Bus } from "../game/Bus";
import { Station } from "../game/Station";
import { Pickup } from "../game/Pickup";
import { makeTool, type Tool } from "../game/tools";
import { BarrierTool } from "../game/tools/BarrierTool";
import { SpeedZoneTool } from "../game/tools/SpeedZoneTool";
import { PortalTool } from "../game/tools/PortalTool";
import { UturnTool } from "../game/tools/UturnTool";
import { SwitchTool } from "../game/tools/SwitchTool";
import { Pathfinder, type PathContext } from "../game/Pathfinder";
import { FlowField } from "../game/FlowField";
import { setupToonLighting } from "../game/fx/ToonLights";
import { ParticleBurst } from "../game/fx/ParticleBurst";
import { squash, popIn } from "../game/fx/Squash";
import {
  playCollision,
  playPickupBop,
  playDeliverDing,
  playUturnSwoosh,
  playToolPlace,
  playStationAlert,
  playStationOverflow,
} from "../game/fx/SoundFx";
import { ScoreTracker } from "../game/Score";
import { busTypeOf } from "../game/BusTypes";
import { GameState } from "../game/GameState";
import { DailyChallenge } from "../game/DailyChallenge";
import { EndOfLevelModal } from "../ui/EndOfLevelModal";
import { TutorialHand } from "../game/fx/TutorialHand";
import { clickSound } from "../ui/microPress";

interface PendingSpawn extends SpawnDef { nextAt: number; blockedFor: number; }

interface BoardingAnim {
  obj: THREE.Object3D;
  bus: Bus;
  seatIdx: number;
  startPos: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface SeatedPassenger {
  obj: THREE.Object3D;
  bus: Bus;
  seatIdx: number;
}

// Pickup proximity radius (world units). Kept tight enough that a bus on a
// neighbouring lane near an intersection cannot grab a stickman queued on the
// other lane — only the bus actually driving past the station collects it.
const PICKUP_DIST = 0.45;
// Fallback capacity used only if a level somehow ships without a bus type or
// explicit `capacity` override. The "basic" bus type is the source of truth.
const BUS_CAPACITY_DEFAULT = busTypeOf("basic").capacity;
const SEAT_BOOST_COST = 10_000;
/**
 * Per-station saturation grace window (seconds). Once a station's queue is at
 * or above its `capacity`, the player has this many seconds to clear at least
 * one stickman (typically by routing a matching-colour bus through it). If the
 * window expires the run fails with "Station saturée !".
 *
 * 1.5 s is a deliberate compromise: tense enough that letting a colour go
 * un-picked-up is a real cost, generous enough that a bus already on the way
 * can usually save the day.
 */
const STATION_OVERFLOW_GRACE = 1.5;

/**
 * Compact serialisation of the in-progress run, captured the moment a fail
 * fires (`endLevel(false)`). Used by the Last-Chance flow so the player can
 * spend a heart to resume the same level with a bonus bus and the score /
 * seat-boost they had earned. Lives in memory only — survives the GameScene
 * → MainMenu round-trip but is wiped on win, quit, or page reload.
 *
 * Note: `timeLeft` is no longer captured because the session timer was
 * retired in favour of station-saturation game-over.
 */
export interface RunSnapshot {
  levelId: string;
  sessionLevel: boolean;
  scoreState: {
    score: number;
    combo: number;
    comboTimer: number;
    delivered: number;
    crashed: number;
    totalSpawned: number;
  };
  bonusCoins: number;
  busesSpawnedCount: number;
  busQuota: number;
  seatBoost: number;
  /** Per-spawn `nextAt` snapshot so re-entry doesn't replay early bus waves. */
  spawnsNextAt: number[];
  /** Mark whether stations had already started emitting (firstPickupSpawned). */
  firstPickupSpawned: boolean;
  /** Coloured demand at moment-of-fail — used to pick the bonus bus colour. */
  pendingByColor: Record<string, number>;
}

export class GameScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;

  private level?: LevelDef;
  private graph?: PathGraph;
  private buses: Bus[] = [];
  // Buses that have reached an exit node and are sliding off-screen.
  // Kept separate so they no longer affect collisions / pathing / flow.
  private exitingBuses: Bus[] = [];
  private stations = new Map<string, Station>();
  private exits = new Set<string>();
  private exitMarkers: THREE.Object3D[] = [];
  private tools = new Map<string, Tool>();
  /**
   * First-run pointer hint shown above the switch on level_001 only. Created
   * after `spawnTools()` once we know the switch's world position; dismissed
   * the first time the player taps any tool, and torn down on scene exit.
   */
  private tutorialHand: TutorialHand | null = null;
  private spawns: PendingSpawn[] = [];
  private elapsed = 0;
  private firstPickupSpawned = false;
  /** True once the SATURATION fail banner is on screen, so we don't double-fire. */
  private overflowBannerShown = false;
  private score = new ScoreTracker();
  private burst!: ParticleBurst;
  private flow = new FlowField();
  private hud!: HTMLElement;
  private uiRoot!: HTMLElement;
  private ctxRef!: SceneContext;
  private over = false;
  private boardingAnims: BoardingAnim[] = [];
  private seatedPassengers: SeatedPassenger[] = [];
  private collisionCooldowns = new Map<string, number>();
  private tailgatingPairs = new Set<string>();
  /**
   * Per-bus cooldown (seconds) for the manual nudge feature. Decremented in
   * `update()` each frame; while > 0 the bus ignores further click-nudges
   * so the user can't spam the bus through obstacles.
   */
  private busNudgeCooldowns = new Map<string, number>();
  private lastSpawnAt = -Infinity;
  // ---- bus quota -------------------------------------------------
  // Levels ship a finite supply of buses, computed at enter() from the
  // delivery objective and the smallest bus capacity in the spawn list.
  // Once `busesSpawnedCount` reaches `busQuota`, every spawn point retires
  // (nextAt = Infinity) — the player has to make do with the buses provided.
  private busesSpawnedCount = 0;
  private busQuota = Infinity;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private mode: "play" | "barrier-place" = "play";
  private banner: HTMLDivElement | null = null;
  // ----- in-run economy / actions -----
  private spawnBusCost = 700;
  private barrierCost = 500;
  private seatBoostCost = SEAT_BOOST_COST;
  /**
   * Each successful "+1 SEAT" purchase increments this. We add it to every
   * future bus capacity at spawn time (`fireSpawn` / `purchaseSpawnBus`) and
   * also bump every currently-active bus when bought (see `purchaseSeatBoost`).
   * The bus quota is recomputed because each bus now carries more passengers
   * — a couple of seat upgrades can let the player finish with fewer buses.
   */
  private seatBoost = 0;
  private barrierPaidCount = 0;
  private colorPickerOverlay: HTMLDivElement | null = null;
  private pauseOverlay: HTMLDivElement | null = null;
  /** True while the pause modal is open. The simulation `update()` early-
   *  returns so the timer freezes and buses stop moving until the player
   *  hits Resume. */
  private paused = false;
  private restartCost = 5000;
  private lastDisplayedCurrency = 0;
  private sessionLevel = false;
  private levelId = "level_001";
  // ----- juice / addiction state -----
  private bonusCoins = 0;          // accumulated combo + clutch bonuses paid out at EOL
  private lastDisplayedCombo = 0;  // detect step-up to fire banner + sound
  private comboBannerTimer = 0;    // countdown; >0 = banner currently shown
  private fastForward = 1;         // long-press multiplies dt
  private ffPointers = new Set<number>();
  private ffIndicator: HTMLDivElement | null = null;
  private holdTimer = 0;           // ms held since pointerdown
  /** Set when this scene was entered with `params.resumeSnapshot`. */
  private isResuming = false;
  /** True once the player completes the run (win or fail) — exit() uses this
   *  to decide whether to clear `lastFailedSnapshot`. */
  private snapshotCommitted = false;

  /**
   * In-memory snapshot of the most recent failed run. Captured at the moment
   * `endLevel(false)` fires; consumed when the player clicks "Last Chance"
   * in the fail modal. Cleared on win, on voluntary quit, and on next page
   * load. (We deliberately don't persist this to localStorage — the player
   * is meant to act on it within the same session.)
   */
  static lastFailedSnapshot: RunSnapshot | null = null;

  constructor() {
    this.scene.background = new THREE.Color(0x87ceeb);
    this.camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100);
    this.camera.position.set(0, 12, 9);
    this.camera.lookAt(0, 0, 0);
  }

  async enter(ctx: SceneContext, params?: Record<string, unknown>) {
    this.ctxRef = ctx;
    this.uiRoot = ctx.uiRoot;
    setupToonLighting(this.scene);
    this.burst = new ParticleBurst(this.scene);

    this.scene.background = new THREE.Color(0x87ceeb);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshToonMaterial({ color: 0x6bbf5e }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.sessionLevel = (params?.sessionLevel as boolean) ?? false;
    const resumeSnapshot = (params?.resumeSnapshot as RunSnapshot | undefined) ?? undefined;
    this.isResuming = !!resumeSnapshot;
    // If resuming, the snapshot's levelId wins so the player gets the same
    // level back even if the caller forgot to pass it.
    const levelId = resumeSnapshot?.levelId ?? (params?.levelId as string) ?? "level_001";
    this.levelId = levelId;
    if (resumeSnapshot) this.sessionLevel = resumeSnapshot.sessionLevel;

    const loader = new LevelLoader();
    let level;
    try {
      level = await loader.load(levelId);
    } catch (err) {
      this.showLoadError(String(err));
      return;
    }
    this.level = level;

    const graph = PathGraph.fromLevel(level);
    this.graph = graph;
    this.computeBidirectionalEdges();
    this.drawTrack();
    // Flow chevrons on the ground used to hint direction, but the switch tools
    // now show direction explicitly via their on-disc chevron, so the moving
    // arrows just clutter the playfield. We keep the FlowField object alive
    // (its setActive/resetActive/update calls are no-ops on an empty edge map)
    // so the rest of the routing code doesn't need to branch — we just don't
    // build any visuals here. Editor preview still calls build() to help
    // designers debug routing.
    // this.flow.build(graph, this.scene);
    this.spawnExits();
    this.spawnStations();
    this.spawnTools();
    this.spawnDecorations(level);
    this.maybeSpawnTutorialHand();
    if (level.stations.length === 0) this.firstPickupSpawned = true;
    this.spawns = level.spawns.map((s) => ({ ...s, nextAt: s.at, blockedFor: 0 }));
    this.busesSpawnedCount = 0;
    this.busQuota = this.computeBusQuota();
    this.buildHUD();
    this.recomputeFlow();

    document.addEventListener("pointerdown", this.handlePointer);
    window.addEventListener("keydown", this.onKeyDown);
    this.installFastForwardListeners();

    // ---- Resume state from a previous failed run ------------------
    // When the player burns a heart on the fail modal we re-enter the
    // GameScene with a snapshot of the lost run. We restore the timer,
    // score progress, seat-boost and bus-quota counters, then drop a free
    // bonus bus on the first available spawn. The level/world is rebuilt
    // from scratch (regular `spawnStations`/`spawnTools`) so the player
    // gets a clean board with their progress preserved.
    if (resumeSnapshot) {
      this.applyResumeSnapshot(resumeSnapshot);
    }
  }

  /**
   * Long-press anywhere on the canvas (≥ 220 ms hold) toggles a 2× time
   * multiplier until release. Lets confident players burn through easy
   * stretches without sacrificing precision on tight moments.
   */
  private installFastForwardListeners() {
    const canvas = this.ctxRef.renderer.domElement;
    canvas.addEventListener("pointerdown", this.onCanvasPointerDown);
    window.addEventListener("pointerup", this.onCanvasPointerUp);
    window.addEventListener("pointercancel", this.onCanvasPointerUp);
  }

  private onCanvasPointerDown = (e: PointerEvent) => {
    if (this.over) return;
    this.ffPointers.add(e.pointerId);
    this.holdTimer = 0; // begin counting in update()
  };

  private onCanvasPointerUp = (e: PointerEvent) => {
    this.ffPointers.delete(e.pointerId);
    if (this.ffPointers.size === 0) {
      this.fastForward = 1;
      this.holdTimer = 0;
      this.ffIndicator?.classList.remove("is-active");
    }
  };

  /**
   * Static reachability pass: from every spawn, walk every legal traversal
   * (any non-back-tracking edge at every junction) until exits, recording
   * each `(edgeId, fromA)` we use. Edges seen in BOTH directions are flagged
   * `bidirectional` on the runtime graph — `drawTrack` then renders them as
   * two parallel lanes and `Bus.setPositionOnEdge` offsets the bus onto its
   * right-hand lane so opposite-direction buses pass without colliding.
   *
   * Cosmetic-only: pathfinding logic is unchanged. We just add a visual lane
   * separation (and skip head-on BOOMs on these edges) for clarity.
   */
  private computeBidirectionalEdges() {
    if (!this.graph || !this.level) return;
    const exits = new Set(this.level.exits.map((e) => e.nodeId));
    const usedDirA = new Set<string>(); // edges traversed with fromA = true
    const usedDirB = new Set<string>(); // edges traversed with fromA = false

    for (const spawn of this.level.spawns) {
      const startEdge = this.graph.edge(spawn.startEdge);
      if (!startEdge) continue;
      const startFromA = startEdge.a.def.id === spawn.nodeId;
      if (startFromA) usedDirA.add(spawn.startEdge);
      else usedDirB.add(spawn.startEdge);

      const startNode = startFromA ? startEdge.b.def.id : startEdge.a.def.id;
      // BFS state = (currentNode, edgeWeJustCameFrom). We never traverse
      // back along that edge (mirrors the pathfinder/road rules).
      const queue: Array<{ node: string; cameFromEdge: string }> = [
        { node: startNode, cameFromEdge: spawn.startEdge },
      ];
      const visited = new Set<string>();
      while (queue.length) {
        const cur = queue.shift()!;
        const key = `${cur.node}|${cur.cameFromEdge}`;
        if (visited.has(key)) continue;
        visited.add(key);
        if (exits.has(cur.node)) continue;
        const node = this.graph.node(cur.node);
        if (!node) continue;
        for (const eid of node.edges) {
          if (eid === cur.cameFromEdge) continue;
          const e = this.graph.edge(eid);
          if (!e) continue;
          const fromA = e.a.def.id === cur.node;
          if (fromA) usedDirA.add(eid);
          else usedDirB.add(eid);
          const next = fromA ? e.b.def.id : e.a.def.id;
          queue.push({ node: next, cameFromEdge: eid });
        }
      }
    }

    for (const [id, e] of this.graph.edges) {
      e.bidirectional = usedDirA.has(id) && usedDirB.has(id);
    }
  }

  private drawTrack() {
    if (!this.graph) return;
    const ROAD_WIDTH = 0.9;
    const roadMat = new THREE.MeshToonMaterial({ color: 0xb89968 });
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.24, depthWrite: false });

    for (const e of this.graph.edges.values()) {
      const dir = new THREE.Vector3().subVectors(e.b.pos3, e.a.pos3);
      const len = dir.length();
      const rot = Math.atan2(dir.x, dir.z) - Math.PI / 2;

      // Shadow strip underneath (slightly wider, slightly lower) — gives the path a "worn / grounded" feel
      const shadow = new THREE.Mesh(new THREE.BoxGeometry(len + 0.12, 0.04, ROAD_WIDTH + 0.26), shadowMat);
      shadow.position.copy(e.a.pos3).addScaledVector(dir, 0.5);
      shadow.position.y = 0.01;
      shadow.rotation.y = rot;
      this.scene.add(shadow);

      if (e.bidirectional) {
        // Two parallel lanes, one per direction. Total width is preserved
        // (≈ ROAD_WIDTH) so the road still fits between buildings/trees, but
        // a thin gap + a yellow divider makes the dual-carriageway readable.
        const LANE_GAP = 0.1;
        const LANE_WIDTH = (ROAD_WIDTH - LANE_GAP) / 2;
        const LANE_HALF_OFFSET = LANE_WIDTH / 2 + LANE_GAP / 2;
        // Right-hand normal of the a→b travel direction (XZ plane).
        const perp = new THREE.Vector3(dir.z, 0, -dir.x).normalize();
        const center = new THREE.Vector3().copy(e.a.pos3).addScaledVector(dir, 0.5);
        for (const side of [-1, 1]) {
          const lane = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, LANE_WIDTH), roadMat);
          lane.position.copy(center).addScaledVector(perp, side * LANE_HALF_OFFSET);
          lane.position.y = 0.04;
          lane.rotation.y = rot;
          lane.receiveShadow = true;
          this.scene.add(lane);
        }
      } else {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, ROAD_WIDTH), roadMat);
        mesh.position.copy(e.a.pos3).addScaledVector(dir, 0.5);
        mesh.position.y = 0.04;
        mesh.rotation.y = rot;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
      }
    }

    for (const n of this.graph.nodes.values()) {
      const shadow = new THREE.Mesh(new THREE.CylinderGeometry(ROAD_WIDTH / 2 + 0.16, ROAD_WIDTH / 2 + 0.16, 0.04, 20), shadowMat);
      shadow.position.copy(n.pos3);
      shadow.position.y = 0.011;
      this.scene.add(shadow);

      const m = new THREE.Mesh(new THREE.CylinderGeometry(ROAD_WIDTH / 2, ROAD_WIDTH / 2, 0.08, 20), roadMat);
      m.position.copy(n.pos3);
      m.position.y = 0.041;
      m.receiveShadow = true;
      this.scene.add(m);
    }
  }

  private spawnStations() {
    if (!this.graph || !this.level) return;
    for (const def of this.level.stations) {
      const node = this.graph.node(def.nodeId);
      if (!node) continue;
      const s = new Station(def, node.pos3, this.scene, this.ctxRef.assets, () =>
        this.score.pickupSpawned(),
      );
      // Latched alert hook — fired once the queue first crosses 80% of
      // capacity. We chain in a small audio cue so the player can react
      // before the saturation grace window starts.
      s.onAlert = () => {
        if (this.over) return;
        playStationAlert();
      };
      popIn(s.obj);
      this.stations.set(def.nodeId, s);
    }
  }

  private spawnExits() {
    if (!this.graph || !this.level) return;
    const woodMat = new THREE.MeshToonMaterial({ color: 0x8a5a3b });
    const signMat = new THREE.MeshToonMaterial({ color: 0x74e07c });
    for (const def of this.level.exits) {
      this.exits.add(def.nodeId);
      const node = this.graph.node(def.nodeId);
      if (!node) continue;

      // Determine the road's local orientation from the first edge connected
      // to this exit node. The arch posts are placed perpendicular to that
      // direction so the bus literally drives between the two posts.
      const firstEdgeId = node.edges[0];
      const firstEdge = firstEdgeId ? this.graph.edge(firstEdgeId) : undefined;
      const fromA = firstEdge ? firstEdge.a.def.id === def.nodeId : true;
      const dir = firstEdge
        ? this.graph.edgeDirection(firstEdgeId!, fromA)
        : new THREE.Vector3(1, 0, 0);
      const yaw = Math.atan2(dir.x, dir.z);
      // Perpendicular vector in the XZ plane (where the posts will sit)
      const perp = new THREE.Vector3(-dir.z, 0, dir.x).normalize();

      const archGroup = new THREE.Group();
      archGroup.position.copy(node.pos3);

      const ROAD_WIDTH = 0.9;
      const POST_HEIGHT = 1.4;
      const POST_RADIUS = 0.08;
      const POST_OFFSET = ROAD_WIDTH / 2 + 0.18;
      const BEAM_HEIGHT = POST_HEIGHT - POST_RADIUS;
      const BEAM_LENGTH = POST_OFFSET * 2 + POST_RADIUS * 2;

      // Two posts on either side of the road
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(
          new THREE.CylinderGeometry(POST_RADIUS, POST_RADIUS * 1.15, POST_HEIGHT, 10),
          woodMat,
        );
        post.position.set(perp.x * side * POST_OFFSET, POST_HEIGHT / 2, perp.z * side * POST_OFFSET);
        post.castShadow = true;
        archGroup.add(post);
        // Small base block at the foot of each post for a sturdier look
        const base = new THREE.Mesh(
          new THREE.BoxGeometry(POST_RADIUS * 3, POST_RADIUS * 1.2, POST_RADIUS * 3),
          woodMat,
        );
        base.position.set(perp.x * side * POST_OFFSET, POST_RADIUS * 0.6, perp.z * side * POST_OFFSET);
        base.receiveShadow = true;
        archGroup.add(base);
      }

      // Top beam connecting both posts. Box's local X axis aligned with `perp`.
      const beam = new THREE.Mesh(
        new THREE.BoxGeometry(BEAM_LENGTH, POST_RADIUS * 1.6, POST_RADIUS * 1.6),
        woodMat,
      );
      beam.position.y = BEAM_HEIGHT;
      beam.rotation.y = Math.atan2(perp.x, perp.z) - Math.PI / 2;
      beam.castShadow = true;
      archGroup.add(beam);

      // Centre sign — toon green plate hanging under the beam. Broad face is the
      // XY plane (normal = ±Z by default), so rotation.y = yaw makes that normal
      // align with the road direction → buses see the plate head-on as they pass.
      const signPlate = new THREE.Mesh(
        new THREE.BoxGeometry(0.7, 0.3, 0.06),
        signMat,
      );
      signPlate.position.y = BEAM_HEIGHT - 0.22;
      signPlate.rotation.y = yaw;
      signPlate.castShadow = true;
      archGroup.add(signPlate);

      this.scene.add(archGroup);
      this.exitMarkers.push(archGroup);
    }
  }

  private spawnTools() {
    if (!this.graph || !this.level) return;
    for (const def of this.level.tools) {
      const tool = makeTool(def, this.ctxRef.assets, this.scene, this.graph);
      if (tool) {
        this.tools.set(def.id, tool);
        popIn(tool.obj);
      }
    }
  }

  /**
   * Show a "tap here" pointing-finger cue above the first switch tool of
   * level_001 only — acts as the very-first-time tutorial. The hand is
   * dismissed the first time the player taps any tool (see `handlePointer`)
   * and never reappears on subsequent runs of the same level. We
   * deliberately scope it to level 1 so later levels stay clean.
   */
  private maybeSpawnTutorialHand() {
    if (this.tutorialHand) return; // already created (e.g. mid-resume)
    if (this.levelId !== "level_001") return;
    if (!this.level) return;
    // Find the first switch tool — there's exactly one on level_001 but
    // we keep the lookup generic so we can reuse the cue on other tutorial
    // levels later if needed.
    const switchDef = this.level.tools.find((t) => t.type === "switch");
    if (!switchDef) return;
    // Resolve a world-space anchor: prefer the live tool object's position
    // (already accounts for any per-tool offset), else fall back to the
    // bound junction node, else the explicit pos in the tool def.
    const tool = this.tools.get(switchDef.id);
    let anchor: THREE.Vector3 | null = null;
    if (tool) {
      anchor = tool.obj.position.clone();
    } else if (switchDef.nodeId && this.level) {
      const node = this.level.nodes.find((n) => n.id === switchDef.nodeId);
      if (node) anchor = new THREE.Vector3(node.pos.x, 0, node.pos.y);
    } else if (switchDef.pos) {
      anchor = new THREE.Vector3(switchDef.pos.x, 0, switchDef.pos.y);
    }
    if (!anchor) return;
    this.tutorialHand = new TutorialHand(this.scene, anchor, this.camera);
  }

  /**
   * Decorations are world-space props (currently only trees) authored in the
   * level JSON. They have zero gameplay impact — purely there to enrich the
   * 3D scene. Each decoration is cloned from the shared `env_tree` asset and
   * given a tiny random rotation/scale jitter so a row of trees doesn't look
   * like obvious copies.
   */
  private spawnDecorations(level: LevelDef) {
    const decos = level.decorations;
    if (!decos || decos.length === 0) return;
    for (const d of decos) {
      if (d.type !== "tree") continue;
      let tree: THREE.Object3D;
      try {
        tree = this.ctxRef.assets.get("env_tree");
      } catch {
        // Fallback if the env_tree asset failed to load — render a quick
        // toon-shaded stand-in so the level still has its silhouettes.
        const g = new THREE.Group();
        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.09, 0.5, 6),
          new THREE.MeshToonMaterial({ color: 0x6b4023 }),
        );
        trunk.position.y = 0.25; g.add(trunk);
        const leaves = new THREE.Mesh(
          new THREE.SphereGeometry(0.4, 8, 6),
          new THREE.MeshToonMaterial({ color: 0x55b069 }),
        );
        leaves.position.y = 0.7; g.add(leaves);
        tree = g;
      }
      const scale = 0.85 + Math.random() * 0.35;
      tree.position.set(d.x, scale * 0.8, d.z);
      tree.scale.setScalar(scale);
      tree.rotation.y = Math.random() * Math.PI * 2;
      tree.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = false;
        }
      });
      this.scene.add(tree);
      popIn(tree);
    }
  }

  private pathContext(): PathContext {
    const overrides = new Map<string, string>();
    const blocked = new Set<string>();
    for (const t of this.tools.values()) {
      if (t instanceof BarrierTool && t.isBlocked() && t.def.edgeId) blocked.add(t.def.edgeId);
      // Switch tools: declare the active outgoing edge for their junction
      // node. Pathfinder.nextEdge consults `switchOverrides[nodeId]` BEFORE
      // running its shortest-path heuristic, so this directly steers buses.
      if (t instanceof SwitchTool && t.def.nodeId) {
        const active = t.activeEdgeId();
        if (active) overrides.set(t.def.nodeId, active);
      }
    }
    return { switchOverrides: overrides, blocked, exits: this.exits };
  }

  private recomputeFlow() {
    if (!this.graph || !this.level) return;
    this.flow.resetActive();
    const ctx = this.pathContext();
    for (const s of this.level.spawns) {
      const path = Pathfinder.simulateFlow(this.graph, s.nodeId, s.startEdge, ctx);
      for (const step of path) this.flow.setActive(step.edge, step.fromA);
    }
    for (const bus of this.buses) {
      const e = this.graph.edge(bus.edgeId);
      if (e) this.flow.setActive(bus.edgeId, bus.fromA);
      const startNode = e ? (bus.fromA ? e.b.def.id : e.a.def.id) : undefined;
      if (!startNode) continue;
      let curEdge = bus.edgeId;
      let curNode = startNode;
      const seen = new Set<string>();
      for (let i = 0; i < 32; i++) {
        if (this.exits.has(curNode)) break;
        const next = Pathfinder.nextEdge(this.graph, curNode, curEdge, ctx);
        if (!next) break;
        const ne = this.graph.edge(next);
        if (!ne) break;
        const fromA = ne.a.def.id === curNode;
        this.flow.setActive(next, fromA);
        const tip = fromA ? ne.b.def.id : ne.a.def.id;
        const key = `${next}:${tip}`;
        if (seen.has(key)) break;
        seen.add(key);
        curEdge = next;
        curNode = tip;
      }
    }
  }

  private buildHUD() {
    const root = document.createElement("div");
    root.className = "hud hud-poster";
    root.innerHTML = `
      <div class="hud-topbar">
        <div class="hud-coin-block" data-coin-pill>
          <span class="hud-coin-glyph">🚌</span>
          <span class="hud-coin-value" data-coin>${GameState.currency}</span>
        </div>

        <div class="hud-queue-wrap">
          <span class="hud-queue-label">UP NEXT</span>
          <div class="hud-queue" data-queue></div>
        </div>

        <div class="hud-controls-wrap">
          <button class="icon-btn is-sm is-ghost hud-quit hud-pause" data-pause-open title="Pause">⏸</button>
          <button class="icon-btn is-sm is-ghost hud-quit" data-go="${this.sessionLevel ? "editor" : "menu"}" title="Quit">×</button>
        </div>
      </div>

      <div class="combo" data-combo>
        <span class="combo-x">×</span><span data-combo-mult>1</span>
      </div>

      <div class="hud-actions" data-actions>
        <button class="hud-action" data-action="spawn-bus">
          <span class="hud-action-glyph">🚌</span>
          <span class="hud-action-label">SPAWN</span>
          <span class="hud-action-cost">−${this.spawnBusCost}🚌</span>
        </button>
        <button class="hud-action" data-action="seat-boost">
          <span class="hud-action-glyph">💺</span>
          <span class="hud-action-label">+1 SEAT</span>
          <span class="hud-action-cost">−${this.seatBoostCost}🚌</span>
        </button>
      </div>

      <div class="banner" data-banner></div>
      <div class="hud-ff-hint" data-ff-hint>HOLD TO FAST-FORWARD</div>
      <div class="hud-debug" data-debug></div>
    `;
    this.uiRoot.appendChild(root);
    this.hud = root;
    this.banner = root.querySelector<HTMLDivElement>("[data-banner]")!;
    this.ffIndicator = root.querySelector<HTMLDivElement>("[data-ff-hint]");
    this.lastDisplayedCurrency = GameState.currency;

    root.querySelector<HTMLButtonElement>("[data-go]")?.addEventListener("click", (e) => {
      const target = (e.currentTarget as HTMLButtonElement).dataset.go;
      if (target === "editor") void this.ctxRef.go("editor", { restoreDraft: true });
      else void this.ctxRef.go("menu");
    });
    root.querySelector<HTMLButtonElement>("[data-pause-open]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openPauseMenu();
    });

    // In-run economy actions (spawn bus / place barrier / seat boost).
    root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.over) return;
        const action = btn.dataset.action;
        if (action === "spawn-bus") this.openColorPicker();
        else if (action === "barrier") this.toggleBarrierPlaceMode();
        else if (action === "seat-boost") this.purchaseSeatBoost();
      });
    });

    // Hide the FF hint after the first 4 seconds, just to teach.
    setTimeout(() => this.ffIndicator?.classList.add("is-faded"), 4000);
  }

  private refreshHUD() {
    const coinEl = this.hud.querySelector<HTMLSpanElement>("[data-coin]");
    const queueEl = this.hud.querySelector<HTMLDivElement>("[data-queue]");
    const comboEl = this.hud.querySelector<HTMLDivElement>("[data-combo]");

    if (coinEl) {
      const cur = GameState.currency;
      coinEl.textContent = String(cur);
      if (cur > this.lastDisplayedCurrency) {
        const pill = this.hud.querySelector<HTMLDivElement>("[data-coin-pill]");
        if (pill) {
          pill.classList.remove("is-flash");
          // Force reflow so the animation re-triggers reliably
          void pill.offsetWidth;
          pill.classList.add("is-flash");
        }
      }
      this.lastDisplayedCurrency = cur;
    }

    // Live-disable action buttons based on funds + mode
    const cur = GameState.currency;
    this.hud.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
      const action = btn.dataset.action;
      const cost = action === "spawn-bus" ? this.spawnBusCost : this.barrierCost;
      btn.classList.toggle("is-disabled", cur < cost);
      btn.classList.toggle("is-armed", action === "barrier" && this.mode === "barrier-place");
    });

    if (queueEl) {
      const upcoming = this.spawns.filter((s) => this.elapsed < s.nextAt).slice(0, 8);
      queueEl.innerHTML = upcoming
        .map((s, i) => `<div class="q-bus ${i === 0 ? "next" : ""}" style="background:${COLOR_HEX_CSS[s.busColor]}"></div>`)
        .join("");
    }

    if (comboEl) {
      const combo = this.score.state.combo;
      const multEl = comboEl.querySelector<HTMLSpanElement>("[data-combo-mult]");
      if (multEl) multEl.textContent = String(Math.max(1, combo));
      comboEl.classList.toggle("is-active", combo >= 2);
      // Tier classes drive color/animation escalation
      comboEl.classList.toggle("is-tier-2", combo === 2);
      comboEl.classList.toggle("is-tier-3", combo === 3);
      comboEl.classList.toggle("is-tier-4", combo === 4);
      comboEl.classList.toggle("is-tier-5", combo >= 5);

      // Step-up: combo just incremented since last frame → fire banner + bonus
      if (combo > this.lastDisplayedCombo && combo >= 2) {
        this.onComboStepUp(combo);
      }
      this.lastDisplayedCombo = combo;
    }

    // (Powerup buttons removed — SLOW/FAST/SWAP no longer exist.)
  }

  /**
   * Combo escalation feedback. Bigger banner + higher pitch as the chain grows;
   * also pays out a small flat bonus per step that's added to end-of-level coins.
   */
  private onComboStepUp(combo: number) {
    const labels: Record<number, string> = {
      2: "DOUBLE!",
      3: "TRIPLE!",
      4: "ON FIRE 🔥",
      5: "UNREAL!",
    };
    const text = combo >= 5 ? `MEGA × ${combo}` : (labels[combo] ?? `× ${combo}`);
    const tier =
      combo >= 5 ? "is-gold" :
      combo === 4 ? "is-red" :
      combo === 3 ? "is-blue" : "is-ink";
    this.showBanner(text, tier, 900);
    clickSound(Math.min(1, 0.3 + combo * 0.15), 0.55);
    this.ctxRef.shake.add(0.05 + combo * 0.02);
    const bonus = 5 * combo;
    this.bonusCoins += bonus;
  }

  /** Generic banner helper. */
  private showBanner(text: string, variant: string, holdMs: number) {
    if (!this.banner) return;
    this.banner.textContent = text;
    this.banner.className = `banner is-pop ${variant}`;
    // Force reflow to retrigger animation
    void this.banner.offsetWidth;
    this.banner.classList.add("is-pop");
    this.comboBannerTimer = holdMs / 1000;
  }

  private handlePointer = (e: PointerEvent) => {
    if (this.over) return;
    // Ignore clicks that originated on HUD/UI elements (action buttons, popup, etc.)
    const target = e.target as HTMLElement | null;
    if (target && target.closest("button, .color-picker, .hud-action, [data-popup]")) return;
    const rect = this.ctxRef.renderer.domElement.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(groundPlane, hitPoint)) return;
    this.spawnClickRippleAt(hitPoint);

    if (this.mode === "barrier-place") {
      this.purchaseBarrierAt(hitPoint);
      return;
    }

    const tool = this.pickToolByRaycast();
    if (tool && tool.toggle) {
      tool.toggle();
      tool.obj.scale.set(1, 1, 1);
      squash(tool.obj, 0.4, 320);
      this.flashTool(tool.obj);
      this.ctxRef.shake.add(0.06);
      this.recomputeFlow();
      // First successful tool tap clears the level_001 tutorial hint.
      this.tutorialHand?.dismiss();
      return;
    }
    // No tool was clicked — fall through to a bus-nudge: tapping a bus
    // bumps it forward a tiny bit so the player can manually unstick a
    // jam (typically two buses converging at an intersection).
    const bus = this.pickBusByRaycast();
    if (bus) this.nudgeBus(bus);
  };

  /**
   * Raycast against every running bus model and return the closest one
   * actually hit by the click ray. Falls back to a 2D ground-plane proximity
   * check (max ~0.7u from click point) when the ray hits nothing — bus
   * meshes are short, so a tap that lands "next to" the bus on the ground
   * still counts.
   */
  private pickBusByRaycast(): Bus | undefined {
    const meshes: THREE.Mesh[] = [];
    const meshToBus = new Map<THREE.Mesh, Bus>();
    for (const b of this.buses) {
      if (b.state !== "running") continue;
      b.obj.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          meshes.push(child);
          meshToBus.set(child, b);
        }
      });
    }
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length) {
      const bus = meshToBus.get(hits[0].object as THREE.Mesh);
      if (bus) return bus;
    }
    // Ground-plane fallback for tiny mobile taps that just miss the model.
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const groundPt = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(groundPlane, groundPt)) return undefined;
    const TAP_RADIUS = 0.7;
    let best: Bus | undefined;
    let bestD = Infinity;
    for (const b of this.buses) {
      if (b.state !== "running") continue;
      const dx = b.obj.position.x - groundPt.x;
      const dz = b.obj.position.z - groundPt.z;
      const d = Math.hypot(dx, dz);
      if (d < TAP_RADIUS && d < bestD) { best = b; bestD = d; }
    }
    return best;
  }

  /**
   * Bump a clicked bus forward along its current edge by ~`NUDGE_DIST`
   * world units. Plays a squash + small particle puff so the player gets
   * tactile feedback. Per-bus cooldown prevents spam (decremented in
   * `update()`).
   */
  private nudgeBus(bus: Bus) {
    if (!this.graph) return;
    if (bus.state !== "running") return;
    const cd = this.busNudgeCooldowns.get(bus.id) ?? 0;
    if (cd > 0) return;
    const edge = this.graph.edge(bus.edgeId);
    if (!edge) return;
    const NUDGE_DIST = 0.45; // world units
    const dt = NUDGE_DIST / Math.max(0.1, edge.length);
    bus.t = Math.min(1, bus.t + dt);
    bus.setPositionOnEdge(this.graph);
    squash(bus.obj, 0.45, 220);
    this.burst.emit(
      new THREE.Vector3(bus.obj.position.x, 0.55, bus.obj.position.z),
      0xffe066,
      8,
    );
    this.popText(bus.obj.position, "GO!", "#ffe066");
    this.ctxRef.shake.add(0.05);
    clickSound();
    // Short cooldown so each tap is a discrete "nudge" instead of a slide.
    this.busNudgeCooldowns.set(bus.id, 0.18);
  }

  private pickToolByRaycast(): Tool | undefined {
    const hitboxes: THREE.Mesh[] = [];
    for (const t of this.tools.values()) {
      t.obj.traverse((child) => {
        if (child instanceof THREE.Mesh && child.userData.toolId) hitboxes.push(child);
      });
    }
    const hits = this.raycaster.intersectObjects(hitboxes, false);
    if (!hits.length) return undefined;

    // Collect unique tools that were hit
    const hitToolIds = new Set<string>();
    for (const h of hits) hitToolIds.add(h.object.userData.toolId as string);
    if (hitToolIds.size === 1) return this.tools.get([...hitToolIds][0]);

    // Multiple tools overlap: prefer the one whose center is closest to the click on the ground plane
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const groundPt = new THREE.Vector3();
    this.raycaster.ray.intersectPlane(groundPlane, groundPt);
    let best: Tool | undefined;
    let bestDist = Infinity;
    for (const toolId of hitToolIds) {
      const tool = this.tools.get(toolId);
      if (!tool) continue;
      const d = Math.hypot(tool.obj.position.x - groundPt.x, tool.obj.position.z - groundPt.z);
      if (d < bestDist) { best = tool; bestDist = d; }
    }
    return best;
  }

  private findClosestTool(point: THREE.Vector3, maxDist: number): Tool | undefined {
    let best: Tool | undefined;
    let bestD = Infinity;
    for (const t of this.tools.values()) {
      const dx = t.obj.position.x - point.x;
      const dz = t.obj.position.z - point.z;
      const d = Math.hypot(dx, dz);
      if (d < maxDist && d < bestD) { best = t; bestD = d; }
    }
    return best;
  }

  private findClosestStation(point: THREE.Vector3, maxDist: number): Station | undefined {
    let best: Station | undefined;
    let bestD = Infinity;
    for (const s of this.stations.values()) {
      const dx = s.obj.position.x - point.x;
      const dz = s.obj.position.z - point.z;
      const d = Math.hypot(dx, dz);
      if (d < maxDist && d < bestD) { best = s; bestD = d; }
    }
    return best;
  }

  private setDebug(text: string) {
    const el = this.hud?.querySelector<HTMLDivElement>("[data-debug]");
    if (el) el.textContent = text;
  }

  private spawnClickRippleAt(point: THREE.Vector3) {
    const geo = new THREE.RingGeometry(0.1, 0.3, 24);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(point);
    ring.position.y = 0.09;
    this.scene.add(ring);
    let t = 0;
    const tick = () => {
      t += 0.06;
      const s = 1 + t * 4;
      ring.scale.set(s, s, s);
      mat.opacity = Math.max(0, 0.95 - t);
      if (t < 1) requestAnimationFrame(tick);
      else { this.scene.remove(ring); geo.dispose(); mat.dispose(); }
    };
    tick();
  }

  private flashTool(obj: THREE.Object3D) {
    const colors: Array<{ mat: THREE.MeshStandardMaterial; orig: number }> = [];
    obj.traverse((c) => {
      if (c instanceof THREE.Mesh && !c.userData.isHitbox && !c.userData.isClickPad) {
        const m = c.material as THREE.MeshStandardMaterial;
        if (m && "color" in m) {
          colors.push({ mat: m, orig: m.color.getHex() });
          m.color.setHex(0xffffff);
        }
      }
    });
    setTimeout(() => {
      for (const { mat, orig } of colors) mat.color.setHex(orig);
    }, 110);
  }

  private isSpawnBlocked(s: PendingSpawn): boolean {
    return this.buses.some(
      (b) => b.state === "running" && b.edgeId === s.startEdge && b.t < 0.15,
    );
  }

  update(dt: number) {
    if (this.over || this.paused || !this.graph || !this.level) return;

    // ---- Long-press fast-forward ---------------------------------
    // After ~220 ms of continuous press, dt is multiplied by 2. The
    // multiplier eases up over 200 ms so the world doesn't snap.
    if (this.ffPointers.size > 0) {
      this.holdTimer += dt;
      const armed = this.holdTimer > 0.22;
      const target = armed ? 2 : 1;
      this.fastForward += (target - this.fastForward) * Math.min(1, dt * 12);
      if (armed) this.ffIndicator?.classList.add("is-active");
    }
    const dtScaled = dt * this.fastForward;

    this.elapsed += dtScaled;
    if (this.comboBannerTimer > 0) this.comboBannerTimer = Math.max(0, this.comboBannerTimer - dt);
    // Decay per-bus nudge cooldowns (set in `nudgeBus`).
    for (const [busId, t] of this.busNudgeCooldowns) {
      const next = t - dt;
      if (next <= 0) this.busNudgeCooldowns.delete(busId);
      else this.busNudgeCooldowns.set(busId, next);
    }

    // Total-emissions cap (delivery target). Hoisted above the spawn loop
    // because the per-color spawn-hold check below needs to know whether
    // stations have stopped emitting (no future pickups will appear).
    const deliveryTarget = this.level?.objectives.find((o) => o.type === "delivery")?.target;
    const cap = deliveryTarget != null ? deliveryTarget : Infinity;
    const stationsPaused = this.score.state.totalSpawned >= cap;

    // True when at least one *untaken* stickman of `color` is currently
    // standing on a station. We only consider the active pickups list
    // (Station.takePickup / collect remove taken pickups), so length > 0
    // is sufficient.
    const hasPickupsOfColor = (color: ColorKey): boolean => {
      for (const st of this.stations.values()) {
        if (st.color === color && st.pickups.length > 0) return true;
      }
      return false;
    };

    let pathDirty = false;
    for (const s of this.spawns) {
      while (this.firstPickupSpawned && this.elapsed >= s.nextAt && s.nextAt < Infinity) {
        // Bus quota reached → this spawn retires for the rest of the level.
        if (this.busesSpawnedCount >= this.busQuota) {
          s.nextAt = Infinity;
          break;
        }
        // Hold the spawn until at least one stickman of this bus's color is
        // visible on the map — otherwise the bus would arrive on an empty
        // station and waste a precious slot of the finite fleet.
        // If stations have permanently stopped emitting (delivery target
        // reached) AND no pickups of this color remain anywhere, retire the
        // spawn for good so the "Plus de bus !" fail-safe can decide the run.
        if (!hasPickupsOfColor(s.busColor)) {
          if (stationsPaused) s.nextAt = Infinity;
          break;
        }
        const spawned = this.fireSpawn(s);
        if (!spawned) {
          if (this.isSpawnBlocked(s)) {
            s.blockedFor += 0.5;
            if (s.blockedFor >= 4.0) { this.endLevel(false, "Embouteillage !"); return; }
          }
          s.nextAt += 0.5;
          break;
        }
        s.blockedFor = 0;
        this.busesSpawnedCount++;
        if (this.busesSpawnedCount >= this.busQuota) {
          s.nextAt = Infinity;
        } else if (s.interval && s.interval > 0) {
          s.nextAt += s.interval;
        } else {
          s.nextAt = Infinity;
        }
        pathDirty = true;
      }
    }

    this.score.update(dtScaled);

    for (const tool of this.tools.values()) tool.update?.(dtScaled);

    // Tutorial pointer hand (level_001 only). Uses unscaled `dt` so the
    // animation reads the same regardless of fast-forward.
    if (this.tutorialHand) {
      this.tutorialHand.update(dt);
      if (this.tutorialHand.done) this.tutorialHand = null;
    }

    // Apply the (already-computed) emission cap to every station.
    for (const station of this.stations.values()) {
      station.paused = stationsPaused;
      station.update(dtScaled, this.graph, this.scene);
    }
    if (!this.firstPickupSpawned) {
      this.firstPickupSpawned = [...this.stations.values()].some((s) => s.pickups.length > 0);
    }

    const ctx = this.pathContext();
    for (const bus of [...this.buses]) {
      // Buses in their entrance slide-in are still ticked so the position lerp
      // advances, but they don't yet participate in pickups / barriers / tailgating.
      if (bus.state === "entering") {
        bus.update(dtScaled, this.graph);
        continue;
      }
      this.applySpeedModifiers(bus);
      const r = bus.update(dtScaled, this.graph);
      const barrierBlocked = this.applyBarrierStop(bus);
      const flipped = this.applyUturnFlip(bus);
      if (flipped) pathDirty = true;
      this.applyBusTailgating(bus);
      this.collectPickupsAlong(bus);
      // A U-turn that fired exactly on the same frame the bus reached a node
      // sets bus.t back to a fresh fraction of the same edge — the node arrival
      // is no longer relevant and would push the bus onto the wrong outgoing
      // edge. Skipping the arrival lets the next frame re-evaluate cleanly.
      if (r.reachedNode && !barrierBlocked && !flipped) {
        this.handleNodeArrival(bus, r.reachedNode, ctx);
        pathDirty = true;
      }
    }

    // Tick exiting buses on their fly-off-screen animation, then drop them when done.
    for (let i = this.exitingBuses.length - 1; i >= 0; i--) {
      const bus = this.exitingBuses[i];
      const r = bus.update(dtScaled, this.graph);
      if (r.exitDone) {
        bus.destroy();
        this.exitingBuses.splice(i, 1);
      }
    }

    this.checkBusCollisions(dtScaled);
    if (pathDirty) this.recomputeFlow();

    this.updateBoardingAnims(dtScaled);
    this.updateSeatedPassengers();

    this.flow.update(dtScaled);
    this.burst.update(dtScaled);
    this.refreshHUD();

    // ---- exhausted-fleet game-over ---------------------------------
    // The bus quota is finite (see computeBusQuota). If every spawn point has
    // retired AND there are no buses still running on the map (running OR
    // playing their exit slide-off) AND we haven't hit the delivery target,
    // the run is mathematically lost — fail it now so the player isn't stuck
    // waiting for the timer. Important: include `exitingBuses` here, otherwise
    // the very last bus would trigger the fail during its exit animation —
    // even if its passengers were already counted toward `delivered`.
    if (
      this.busQuota !== Infinity &&
      this.busesSpawnedCount >= this.busQuota &&
      this.buses.length === 0 &&
      this.exitingBuses.length === 0
    ) {
      const target = this.level?.objectives.find((o) => o.type === "delivery")?.target ?? Infinity;
      if (this.score.state.delivered < target) {
        // The fleet is exhausted but the player may still have earned 1★ or
        // 2★ via the recovery ratio (delivered / spawned). We hand off to the
        // star evaluation: a positive star count → CLEARED modal; zero → fail.
        const stars = this.score.computeStars();
        this.endLevel(stars >= 1, stars >= 1 ? undefined : "Plus de bus !");
        return;
      }
    }

    // ---- station-saturation game-over -----------------------------
    // Each station tracks its own `overflowTimer` (incremented in Station.update()
    // every frame the queue is at-or-above capacity, reset to 0 when a pickup is
    // taken). When ANY station's timer crosses STATION_OVERFLOW_GRACE we trigger
    // the canonical fail flow. The grace window gives a passing bus a final
    // chance to relieve the queue, which keeps the mechanic tense without being
    // a one-frame death sentence.
    for (const st of this.stations.values()) {
      if (st.overflowTimer >= STATION_OVERFLOW_GRACE) {
        this.triggerStationOverflowFail(st);
        return;
      }
    }
  }

  private applyBarrierStop(bus: Bus): boolean {
    if (!this.graph || bus.state !== "running") return false;
    for (const tool of this.tools.values()) {
      if (!(tool instanceof BarrierTool)) continue;
      if (!tool.isBlocked()) continue;
      if (tool.def.edgeId !== bus.edgeId) continue;
      const barrierT = (tool.def.config?.t as number | undefined) ?? 0.5;
      const stopT = Math.max(0.05, barrierT - 0.08);
      if (bus.t > barrierT + 0.05) continue; // already past the barrier arm, let through
      bus.t = Math.min(bus.t, stopT);
      bus.setPositionOnEdge(this.graph);
      return true;
    }
    return false;
  }

  /**
   * Look for an armed `UturnTool` on the bus's current edge. If the bus has
   * crossed the pad's parametric `t` (in its own traversal frame) AND the pad
   * hasn't already fired on this bus during this edge traversal, flip the bus:
   *
   *   bus.t      ← 1 - bus.t        // mirrored along the edge
   *   bus.fromA  ← !bus.fromA       // travel direction reverses
   *   bus.uturnTriggered.add(id)    // lockout until enterEdge() clears it
   *
   * The pad stays armed (the tool is a player toggle, not a one-shot trap),
   * but the per-bus lockout prevents the bus from re-flipping while still
   * crossing back over the pad in the opposite direction.
   *
   * Returns true when a flip just happened — caller marks pathDirty and
   * skips that frame's `handleNodeArrival` call (the bus is no longer at a
   * node end after the flip).
   */
  private applyUturnFlip(bus: Bus): boolean {
    if (!this.graph || bus.state !== "running") return false;
    for (const tool of this.tools.values()) {
      if (!(tool instanceof UturnTool)) continue;
      if (!tool.armed) continue;
      if (tool.def.edgeId !== bus.edgeId) continue;
      if (bus.uturnTriggered.has(tool.def.id)) continue;
      // The pad's `t` is stored in the canonical (from-A) edge frame. The
      // bus's `t` is in its own traversal frame. Convert one to the other.
      const padT = (tool.def.config?.t as number | undefined) ?? 0.5;
      const padBusT = bus.fromA ? padT : 1 - padT;
      // Trigger when the bus has just reached or crossed the pad in its
      // own frame. Small ε keeps the trigger from firing prematurely while
      // the bus is still upstream.
      if (bus.t < padBusT - 0.02) continue;
      bus.t = 1 - bus.t;
      bus.fromA = !bus.fromA;
      bus.uturnTriggered.add(tool.def.id);
      bus.setPositionOnEdge(this.graph);
      const dir = this.graph.edgeDirection(bus.edgeId, bus.fromA);
      if (dir.lengthSq() > 0) {
        const yaw = Math.atan2(dir.x, dir.z);
        bus.obj.rotation.y = yaw + Math.PI;
      }
      // Visual feedback so the flip reads instantly.
      squash(bus.obj, 0.32, 260);
      this.ctxRef.shake.add(0.18);
      playUturnSwoosh();
      this.burst.emit(bus.obj.position.clone().add(new THREE.Vector3(0, 0.4, 0)), 0xb586ff, 8);
      return true;
    }
    return false;
  }

  private applyBusTailgating(bus: Bus) {
    if (!this.graph || bus.state !== "running") return;
    const edge = this.graph.edge(bus.edgeId);
    if (!edge) return;
    const PHYSICAL_GAP = 0.9; // world units between buses
    const minGapT = PHYSICAL_GAP / Math.max(0.1, edge.length);
    for (const other of this.buses) {
      if (other === bus || other.state !== "running") continue;
      if (other.edgeId !== bus.edgeId || other.fromA !== bus.fromA) continue;
      if (other.t <= bus.t) continue;
      const gap = other.t - bus.t;
      const key = [bus.id, other.id].sort().join(":");
      if (gap < minGapT) {
        // First contact (was separated before): fire collision effect
        if (!this.tailgatingPairs.has(key)) {
          this.tailgatingPairs.add(key);
          playCollision();
          bus.shake(); other.shake();
          squash(bus.obj, 0.35, 300); squash(other.obj, 0.35, 300);
          this.ctxRef.shake.add(0.28);
          const mid = new THREE.Vector3(
            (bus.obj.position.x + other.obj.position.x) / 2, 0.5,
            (bus.obj.position.z + other.obj.position.z) / 2,
          );
          this.burst.emit(mid, 0xff3c47, 14);
          this.popText(mid, "BOOM!", "#ff3c47");
        }
        bus.t = Math.max(0, other.t - minGapT);
        bus.setPositionOnEdge(this.graph);
      } else {
        // Buses separated — allow future collision if they meet again
        this.tailgatingPairs.delete(key);
      }
    }
  }

  private applySpeedModifiers(bus: Bus) {
    let mult = 1;
    for (const t of this.tools.values()) {
      if (t instanceof SpeedZoneTool && t.def.edgeId === bus.edgeId) mult = t.multiplier;
    }
    bus.setSpeed(mult);
  }

  private collectPickupsAlong(bus: Bus) {
    if (bus.isFull()) return;
    // Proximity-based pickup: any pickup within PICKUP_DIST of the bus is
    // collected (provided color/capacity match). This is robust to which
    // specific incident edge a station's `emitEdge` was authored on, and
    // matches player intuition ("drive close to the stop"). Crucially this
    // makes user-created levels work even when the editor picked an
    // incident edge that isn't on the bus's actual traversal path.
    const r2 = PICKUP_DIST * PICKUP_DIST;
    for (const station of this.stations.values()) {
      for (const p of [...station.pickups]) {
        if (p.taken) continue;
        if (!bus.canPickup(p.color)) continue;
        const dx = bus.obj.position.x - p.obj.position.x;
        const dz = bus.obj.position.z - p.obj.position.z;
        if (dx * dx + dz * dz > r2) continue;
        bus.pickup(p.color);
        const seatIdx = bus.passengers.length - 1;
        station.takePickup(p);
        p.obj.scale.setScalar(0.35);
        this.boardingAnims.push({ obj: p.obj, bus, seatIdx, startPos: p.obj.position.clone(), elapsed: 0, duration: 0.55 });
        this.burst.emit(p.obj.position, COLOR_HEX[p.color], 6);
        this.ctxRef.shake.add(0.08);
        squash(bus.obj, 0.15, 180);
        this.popText(bus.obj.position, "+1", "#ffe066");
        // Crescendo "bop, Bop, BOP": pitch + volume climb with the seat index.
        // The last seat triggers a fuller two-voice "BOP" (see SoundFx).
        playPickupBop(seatIdx, bus.capacity);
      }
    }
  }

  private updateBoardingAnims(dt: number) {
    for (let i = this.boardingAnims.length - 1; i >= 0; i--) {
      const anim = this.boardingAnims[i];
      anim.elapsed += dt;
      const t = Math.min(anim.elapsed / anim.duration, 1);
      // roofPosition still works after bus.destroy() — obj retains its last position
      const target = anim.bus.roofPosition(anim.seatIdx);
      anim.obj.position.set(
        anim.startPos.x + (target.x - anim.startPos.x) * t,
        anim.startPos.y * (1 - t) + target.y * t + 1.4 * Math.sin(t * Math.PI),
        anim.startPos.z + (target.z - anim.startPos.z) * t,
      );
      const s = 0.35 + 0.15 * Math.sin(t * Math.PI);
      anim.obj.scale.setScalar(s);
      anim.obj.rotation.y += dt * 8;
      if (t >= 1) {
        this.boardingAnims.splice(i, 1);
        if (anim.bus.state === "running") {
          anim.obj.scale.setScalar(0.22);
          squash(anim.obj, 0.4, 220);
          this.seatedPassengers.push({ obj: anim.obj, bus: anim.bus, seatIdx: anim.seatIdx });
        } else {
          // bus already delivered before arc finished — just pop the stickman
          anim.obj.parent?.remove(anim.obj);
        }
      }
    }
  }

  private updateSeatedPassengers() {
    for (let i = this.seatedPassengers.length - 1; i >= 0; i--) {
      const sp = this.seatedPassengers[i];
      // Keep passengers seated through the exit slide-out so they ride off-screen
      // with the bus rather than popping at the arch.
      if (sp.bus.state !== "running" && sp.bus.state !== "exiting") {
        sp.obj.parent?.remove(sp.obj);
        this.seatedPassengers.splice(i, 1);
        continue;
      }
      sp.obj.position.copy(sp.bus.roofPosition(sp.seatIdx));
    }
  }

  private checkBusCollisions(dt: number) {
    // Decay cooldowns
    for (const [key, t] of this.collisionCooldowns) {
      const next = t - dt;
      if (next <= 0) this.collisionCooldowns.delete(key);
      else this.collisionCooldowns.set(key, next);
    }

    const TRIGGER_DIST = 0.75; // distance under which a BOOM fires (first contact)
    const SEPARATION_DIST = 0.95; // target gap after separation, > TRIGGER_DIST to avoid jitter
    const running = this.buses.filter((b) => b.state === "running");
    for (let i = 0; i < running.length; i++) {
      for (let j = i + 1; j < running.length; j++) {
        const a = running[i];
        const b = running[j];
        // Same edge + same direction: handled by applyBusTailgating.
        if (a.edgeId === b.edgeId && a.fromA === b.fromA) continue;
        // Both buses on bidirectional roads (whether the same edge or two
        // bidirectional edges meeting at a corner): the lane offset already
        // separates them visually, so we skip the proximity BOOM/separation
        // entirely. Without this, two buses turning into the same corner
        // would push each other backward every frame and end up jammed at
        // t≈0 of their new edge.
        const aBidi = this.graph?.edge(a.edgeId)?.bidirectional;
        const bBidi = this.graph?.edge(b.edgeId)?.bidirectional;
        if (aBidi && bBidi) continue;
        const dx = a.obj.position.x - b.obj.position.x;
        const dz = a.obj.position.z - b.obj.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > SEPARATION_DIST) continue;

        const key = [a.id, b.id].sort().join(":");
        const inCooldown = this.collisionCooldowns.has(key);

        // First contact (not in cooldown and within trigger distance) → BOOM fx
        if (!inCooldown && dist <= TRIGGER_DIST) {
          this.collisionCooldowns.set(key, 1.5);
          playCollision();
          a.shake(); b.shake();
          squash(a.obj, 0.35, 300); squash(b.obj, 0.35, 300);
          this.ctxRef.shake.add(0.28);
          const mid = new THREE.Vector3(
            (a.obj.position.x + b.obj.position.x) / 2,
            0.5,
            (a.obj.position.z + b.obj.position.z) / 2,
          );
          this.burst.emit(mid, 0xff3c47, 14);
          this.popText(mid, "BOOM!", "#ff3c47");
        }

        // Separation: every frame the buses are too close, push each one
        // backward along its own edge so they don't visually stack inside an
        // intersection. We split the deficit ~half/half between the two
        // buses (slightly biased toward the more advanced one) so they end
        // up cleanly on either side of the intersection node.
        if (dist < SEPARATION_DIST) {
          this.separateCrossingBuses(a, b, SEPARATION_DIST, dist);
        }
      }
    }
  }

  private separateCrossingBuses(a: Bus, b: Bus, target: number, dist: number) {
    if (!this.graph) return;
    const edgeA = this.graph.edge(a.edgeId);
    const edgeB = this.graph.edge(b.edgeId);
    if (!edgeA || !edgeB) return;
    // Total backwards push (in world units), shared between the two buses.
    // A small extra margin avoids re-triggering the separation next frame.
    const overlap = Math.max(0, target - dist) + 0.02;
    // The bus that has progressed further on its edge yields a bit more,
    // letting the other one keep priority through the intersection.
    const shareA = a.t >= b.t ? 0.6 : 0.4;
    const shareB = 1 - shareA;
    a.t = Math.max(0, a.t - (overlap * shareA) / Math.max(0.1, edgeA.length));
    b.t = Math.max(0, b.t - (overlap * shareB) / Math.max(0.1, edgeB.length));
    a.setPositionOnEdge(this.graph);
    b.setPositionOnEdge(this.graph);
  }

  /**
   * Total buses the level is allowed to ship out.
   *
   * Buses are color-locked (a red bus only carries red stickmen, etc.), so a
   * naive `ceil(target / minCapacity)` quota silently traps the player on
   * any level where the schedule's color mix doesn't match the stations'
   * color mix. Example: level 1 has 8 stickmen split ~4/4 red/blue, but the
   * first 3 scheduled buses are 2 red + 1 blue → only 3 blue seats for 4
   * blue stickmen (impossible).
   *
   * The quota is now derived from the actual spawn schedule:
   *   1. Estimate per-color demand by spreading the delivery target across
   *      stations proportionally to how many stations carry that color.
   *   2. Walk the spawn schedule chronologically, accumulating seats per
   *      color, until every color's demand is covered.
   *   3. The number of buses simulated is the quota.
   *
   * Returns Infinity when the level has no delivery objective (survive /
   * score modes) — those keep behaving as endless bus generators.
   */
  private computeBusQuota(): number {
    if (!this.level) return Infinity;
    const target = this.level.objectives.find((o) => o.type === "delivery")?.target;
    if (target == null || target <= 0) return Infinity;

    // Legacy lower bound used as a safety floor and as a fallback when the
    // level ships no stations (the demand simulation would have nothing to
    // satisfy in that case).
    let minCap = Infinity;
    for (const s of this.level.spawns) {
      const c = (s.capacity ?? busTypeOf(s.busType).capacity) + this.seatBoost;
      if (c < minCap) minCap = c;
    }
    if (!Number.isFinite(minCap) || minCap <= 0) minCap = busTypeOf("basic").capacity + this.seatBoost;
    const legacyMinimum = Math.ceil(target / minCap);

    const stations = this.level.stations;
    if (stations.length === 0 || this.level.spawns.length === 0) {
      return legacyMinimum;
    }

    // ----- 1. Per-color demand --------------------------------------
    // Stations of the same color share the load; total demand sums to
    // ≥ target (due to ceil) which gives a small natural margin.
    const stationsByColor = new Map<ColorKey, number>();
    for (const st of stations) {
      stationsByColor.set(st.color, (stationsByColor.get(st.color) ?? 0) + 1);
    }
    const demand = new Map<ColorKey, number>();
    for (const [color, n] of stationsByColor) {
      demand.set(color, Math.ceil((target * n) / stations.length));
    }
    // Drop demand for colors no spawn can produce — otherwise the loop
    // below would burn through HARD_CAP iterations satisfying nothing.
    const spawnableColors = new Set<ColorKey>(this.level.spawns.map((s) => s.busColor));
    for (const c of [...demand.keys()]) {
      if (!spawnableColors.has(c)) demand.delete(c);
    }
    if (demand.size === 0) return legacyMinimum;

    // ----- 2. Simulate the spawn schedule ---------------------------
    const sched = this.level.spawns.map((s) => ({ spawn: s, nextAt: s.at }));
    const seats = new Map<ColorKey, number>();
    let count = 0;
    const HARD_CAP = Math.max(50, this.level.spawns.length * 50);

    const allMet = () => {
      for (const [c, d] of demand) {
        if ((seats.get(c) ?? 0) < d) return false;
      }
      return true;
    };

    while (!allMet() && count < HARD_CAP) {
      // Pick the earliest pending spawn; stable on declaration order on ties.
      let best = -1;
      for (let i = 0; i < sched.length; i++) {
        if (!Number.isFinite(sched[i].nextAt)) continue;
        if (best === -1 || sched[i].nextAt < sched[best].nextAt) best = i;
      }
      if (best === -1) break; // no more scheduled spawns — give up
      const cur = sched[best];
      const cap = (cur.spawn.capacity ?? busTypeOf(cur.spawn.busType).capacity) + this.seatBoost;
      seats.set(cur.spawn.busColor, (seats.get(cur.spawn.busColor) ?? 0) + cap);
      count++;
      if (cur.spawn.interval && cur.spawn.interval > 0) {
        cur.nextAt += cur.spawn.interval;
      } else {
        cur.nextAt = Infinity;
      }
    }

    // ----- 3. Quota = simulated bus count, floored at the legacy bound,
    //         then padded with a +20% comfort margin so a player who lets
    //         a bus or two crash isn't punished with an instant fail. The
    //         star system (Score.computeStars) handles partial-recovery
    //         outcomes — the quota just needs to be generous enough that
    //         the player has buses for graceful failure cases.
    const minimum = Math.max(count, legacyMinimum);
    return Math.ceil(minimum * 1.2);
  }

  private fireSpawn(s: PendingSpawn): boolean {
    if (!this.graph) return false;
    const startEdge = this.graph.edge(s.startEdge);
    if (!startEdge) return false;
    const fromA = startEdge.a.def.id === s.nodeId;
    if (this.elapsed - this.lastSpawnAt < 0.3) return false;
    const blocked = this.buses.some(
      (b) => b.state === "running" && b.edgeId === s.startEdge && b.t < 0.15,
    );
    if (blocked) return false;
    const spawnNode = this.graph.node(s.nodeId);
    if (!spawnNode) return false;
    const dir = this.graph.edgeDirection(s.startEdge, fromA);
    const OFFSCREEN_DIST = 4; // world units behind the spawn node
    const origin = spawnNode.pos3.clone().addScaledVector(dir, -OFFSCREEN_DIST);
    origin.y = 0.45;
    const target = spawnNode.pos3.clone();
    target.y = 0.45;
    const yaw = Math.atan2(dir.x, dir.z);

    const type = busTypeOf(s.busType);
    const bus = new Bus(
      {
        id: `bus_${this.buses.length}_${Math.random().toString(36).slice(2, 6)}`,
        color: s.busColor,
        edgeId: s.startEdge,
        fromA,
        speed: s.speed ?? 2.4,
        // Legacy levels may carry an explicit `capacity` — honour it; otherwise
        // pull capacity from the bus type registry. The in-run `seatBoost`
        // (purchased via the +1 SEAT HUD action) stacks on top.
        capacity: (s.capacity ?? type.capacity) + this.seatBoost,
        model: type.model,
      },
      this.ctxRef.assets,
      this.scene,
    );
    bus.beginEntrance(origin, target, yaw, 700);
    this.buses.push(bus);
    this.lastSpawnAt = this.elapsed;
    return true;
  }

  // ============================================================
  //              In-run economy actions (Features #3, #4)
  // ============================================================

  /**
   * Spawn a player-purchased bus of the chosen color from the first available
   * level spawn. Purchased buses are NOT counted toward `busesSpawnedCount`
   * (so they don't push the run past `busQuota` and trigger fleet-exhausted),
   * but they DO add to `this.buses` so the map stays alive while they're rolling.
   */
  private purchaseSpawnBus(color: ColorKey) {
    if (this.over || !this.graph || !this.level) return;
    if (GameState.currency < this.spawnBusCost) return;

    // Try each level spawn in author order, pick the first that's not blocked
    // by a fresh bus sitting on its start edge.
    let chosen: SpawnDef | undefined;
    for (const s of this.level.spawns) {
      const startEdge = this.graph.edge(s.startEdge);
      if (!startEdge) continue;
      const blocked = this.buses.some(
        (b) => b.state === "running" && b.edgeId === s.startEdge && b.t < 0.15,
      );
      if (!blocked) { chosen = s; break; }
    }
    if (!chosen) {
      this.showBanner("NO SPAWN AVAILABLE", "is-red", 1200);
      return;
    }
    if (!GameState.spend(this.spawnBusCost)) return;

    const startEdge = this.graph.edge(chosen.startEdge)!;
    const fromA = startEdge.a.def.id === chosen.nodeId;
    const spawnNode = this.graph.node(chosen.nodeId)!;
    const dir = this.graph.edgeDirection(chosen.startEdge, fromA);
    const OFFSCREEN_DIST = 4;
    const origin = spawnNode.pos3.clone().addScaledVector(dir, -OFFSCREEN_DIST);
    origin.y = 0.45;
    const target = spawnNode.pos3.clone();
    target.y = 0.45;
    const yaw = Math.atan2(dir.x, dir.z);

    const type = busTypeOf(chosen.busType);
    const bus = new Bus(
      {
        id: `busp_${this.buses.length}_${Math.random().toString(36).slice(2, 6)}`,
        color,
        edgeId: chosen.startEdge,
        fromA,
        speed: chosen.speed ?? 2.4,
        capacity: (chosen.capacity ?? type.capacity) + this.seatBoost,
        model: type.model,
      },
      this.ctxRef.assets,
      this.scene,
    );
    bus.beginEntrance(origin, target, yaw, 700);
    this.buses.push(bus);
    this.lastSpawnAt = this.elapsed;
    this.recomputeFlow();
    this.refreshHUD();
    clickSound(0.95, 0.4);
    this.ctxRef.shake.add(0.12);
  }

  /** Open the floating color picker so the player can choose a bus color. */
  private openColorPicker() {
    if (this.over) return;
    if (this.colorPickerOverlay) return;
    if (GameState.currency < this.spawnBusCost) {
      this.showBanner("NEED 700 COINS", "is-red", 900);
      return;
    }
    if (this.mode === "barrier-place") this.exitBarrierPlace();

    const overlay = document.createElement("div");
    overlay.className = "color-picker-backdrop";
    overlay.dataset.popup = "color-picker";
    overlay.innerHTML = `
      <div class="color-picker" data-popup="color-picker">
        <button class="color-picker-close" data-cp-close title="Close">×</button>
        <div class="color-picker-title">Choose a color</div>
        <div class="color-picker-sub">Spawn a new bus — −${this.spawnBusCost}🚌</div>
        <div class="color-picker-grid">
          ${ALL_COLORS.map((c) => `
            <button class="color-swatch" data-cp-color="${c}" style="--swatch:${COLOR_HEX_CSS[c]}">
              <span class="color-swatch-dot"></span>
              <span class="color-swatch-label">${c}</span>
            </button>
          `).join("")}
        </div>
      </div>
    `;
    overlay.addEventListener("pointerdown", (e) => e.stopPropagation());
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this.closeColorPicker();
    });
    overlay.querySelector<HTMLButtonElement>("[data-cp-close]")?.addEventListener("click", () => this.closeColorPicker());
    overlay.querySelectorAll<HTMLButtonElement>("[data-cp-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const color = btn.dataset.cpColor as ColorKey | undefined;
        if (!color) return;
        this.closeColorPicker();
        this.purchaseSpawnBus(color);
      });
    });
    this.uiRoot.appendChild(overlay);
    this.colorPickerOverlay = overlay;
  }

  private closeColorPicker() {
    if (!this.colorPickerOverlay) return;
    this.colorPickerOverlay.parentNode?.removeChild(this.colorPickerOverlay);
    this.colorPickerOverlay = null;
  }

  /**
   * Opens the in-game pause modal: freezes the simulation and presents
   * Resume / Restart (paid) / Settings. Called from the HUD pause button
   * and from the ESC keyboard shortcut. Idempotent.
   */
  private openPauseMenu() {
    if (this.over || this.paused) return;
    // Make sure no other in-game overlay is competing for clicks/state.
    this.closeColorPicker();
    if (this.mode === "barrier-place") this.exitBarrierPlace();
    // Release any held fast-forward — otherwise it'd resume on its own.
    this.holdTimer = 0;
    this.fastForward = 1;

    this.paused = true;

    const canAfford = GameState.currency >= this.restartCost;
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.dataset.popup = "pause";
    overlay.innerHTML = `
      <div class="modal pause-modal">
        <h2>PAUSE</h2>
        <div class="actions" style="width: 100%;">
          <button class="btn-3d is-green is-block" data-pause-act="resume">▶ Resume</button>
          <button class="btn-3d is-blue is-block ${canAfford ? "" : "is-disabled"}" data-pause-act="restart" ${canAfford ? "" : "disabled"}>
            ↻ Restart <span style="opacity:0.85; margin-left:6px;">−${this.restartCost}🚌</span>
          </button>
          <button class="btn-3d is-orange is-block" data-pause-act="settings">⚙️ Settings</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(overlay);
    this.pauseOverlay = overlay;

    // Swallow stray clicks on the dim backdrop — the player must pick an
    // action explicitly. (Tap-outside-to-close on a pause menu is too easy
    // to misfire on touch devices.)
    overlay.addEventListener("pointerdown", (e) => e.stopPropagation());
    overlay.addEventListener("click", (e) => e.stopPropagation());

    overlay.querySelector<HTMLButtonElement>("[data-pause-act='resume']")?.addEventListener("click", () => {
      this.closePauseMenu();
    });
    overlay.querySelector<HTMLButtonElement>("[data-pause-act='restart']")?.addEventListener("click", () => {
      if (!GameState.spend(this.restartCost)) {
        this.showBanner(`NEED ${this.restartCost} COINS`, "is-red", 900);
        return;
      }
      this.closePauseMenu();
      void this.ctxRef.go("game", { levelId: this.levelId, sessionLevel: this.sessionLevel });
    });
    overlay.querySelector<HTMLButtonElement>("[data-pause-act='settings']")?.addEventListener("click", () => {
      // Settings is a full-screen scene of its own. Going there leaves the
      // run behind — same as Quit — but the navigation pill at the bottom
      // of Settings lets the player return to the menu / shop afterwards.
      this.closePauseMenu();
      void this.ctxRef.go("settings");
    });
  }

  private closePauseMenu() {
    if (!this.pauseOverlay) return;
    this.pauseOverlay.parentNode?.removeChild(this.pauseOverlay);
    this.pauseOverlay = null;
    this.paused = false;
  }

  /** Toggle the "tap an edge to place a barrier" mode. */
  private toggleBarrierPlaceMode() {
    if (this.over) return;
    if (this.mode === "barrier-place") {
      this.exitBarrierPlace();
      return;
    }
    if (this.mode !== "play") return;
    if (GameState.currency < this.barrierCost) {
      this.showBanner("NEED 500 COINS", "is-red", 900);
      return;
    }
    this.closeColorPicker();
    this.mode = "barrier-place";
    if (this.banner) {
      this.banner.textContent = `TAP A ROAD — −${this.barrierCost}🚌`;
      this.banner.className = "banner active is-blue";
    }
    this.refreshHUD();
  }

  private exitBarrierPlace() {
    if (this.mode !== "barrier-place") return;
    this.mode = "play";
    if (this.banner) {
      this.banner.textContent = "";
      this.banner.className = "banner";
    }
    this.refreshHUD();
  }

  /**
   * Project a ground-plane point onto each edge segment in the path graph and
   * return the closest one within `maxDist`, plus the parametric `t` (clamped
   * away from extremities so barriers don't stick onto a node).
   */
  private pickEdgeByPoint(point: THREE.Vector3, maxDist: number): { edgeId: string; t: number } | undefined {
    if (!this.graph) return undefined;
    let best: { edgeId: string; t: number } | undefined;
    let bestD = Infinity;
    for (const e of this.graph.edges.values()) {
      const ax = e.a.pos3.x, az = e.a.pos3.z;
      const bx = e.b.pos3.x, bz = e.b.pos3.z;
      const dx = bx - ax, dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      if (lenSq <= 1e-6) continue;
      let t = ((point.x - ax) * dx + (point.z - az) * dz) / lenSq;
      t = Math.max(0.15, Math.min(0.85, t));
      const px = ax + dx * t, pz = az + dz * t;
      const d = Math.hypot(point.x - px, point.z - pz);
      if (d < bestD && d < maxDist) {
        best = { edgeId: e.def.id, t };
        bestD = d;
      }
    }
    return best;
  }

  /**
   * Pay 500c and instantiate a new BarrierTool at the picked edge location.
   * Refunds and shows a banner if anything goes wrong (no edge near click,
   * already a barrier on this edge, makeTool returned undefined).
   */
  private purchaseBarrierAt(point: THREE.Vector3) {
    if (this.over || !this.graph) return;
    const pick = this.pickEdgeByPoint(point, 0.9);
    if (!pick) {
      this.showBanner("CLICK ON A ROAD", "is-red", 900);
      return;
    }
    // Don't allow stacking multiple barriers on the same edge — keeps the
    // pathing/flow predictable.
    for (const t of this.tools.values()) {
      if (t instanceof BarrierTool && t.def.edgeId === pick.edgeId) {
        this.showBanner("ALREADY A BARRIER", "is-red", 900);
        return;
      }
    }
    if (GameState.currency < this.barrierCost) {
      this.exitBarrierPlace();
      return;
    }
    if (!GameState.spend(this.barrierCost)) return;

    this.barrierPaidCount += 1;
    const def: ToolDef = {
      id: `barrier_paid_${this.barrierPaidCount}_${Math.random().toString(36).slice(2, 5)}`,
      type: "barrier",
      edgeId: pick.edgeId,
      config: { t: pick.t },
    };
    const tool = makeTool(def, this.ctxRef.assets, this.scene, this.graph);
    if (!tool) {
      // Should never happen, but be safe and refund.
      GameState.addCurrency(this.barrierCost);
      this.exitBarrierPlace();
      return;
    }
    this.tools.set(def.id, tool);
    popIn(tool.obj);
    this.recomputeFlow();
    this.exitBarrierPlace();
    clickSound(0.95, 0.4);
    playToolPlace();
    this.ctxRef.shake.add(0.1);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      if (this.pauseOverlay) { this.closePauseMenu(); return; }
      if (this.colorPickerOverlay) { this.closeColorPicker(); return; }
      if (this.mode === "barrier-place") { this.exitBarrierPlace(); return; }
      this.openPauseMenu();
    }
  };

  private handleNodeArrival(bus: Bus, nodeId: string, ctx: PathContext) {
    if (bus.state !== "running" || !this.graph) return;
    if (this.exits.has(nodeId)) {
      const delivered = bus.passengers.length;
      let totalGain = 0;
      for (let i = 0; i < delivered; i++) {
        totalGain += this.score.delivery();
      }

      // ---- Live coin reward: +100 per delivered stickman (Feature #2) ----
      if (delivered > 0) {
        GameState.addCurrency(100 * delivered);
        this.popText(bus.obj.position.clone().add(new THREE.Vector3(0, 0.6, 0)), `+${100 * delivered}🚌`, "#ffe066");
      }

      // ---- Clutch save detection ---------------------------------
      // A delivery counts as "clutch" when the bus relieves a station that
      // had already crossed the saturation alert threshold (≥ 80% capacity).
      // Doubles the gold popup and fires a celebratory banner — preserves
      // the dramatic rescue moment now that the timer fail-mode is gone.
      const stationsHot = [...this.stations.values()].some((s) => s.fillRatio() >= 0.8);
      const isClutch = delivered > 0 && stationsHot;
      const goldenColor = isClutch ? 0xffd54f : COLOR_HEX[bus.color];
      this.burst.emit(bus.obj.position, goldenColor, 14 + delivered * 4 + (isClutch ? 18 : 0));
      this.ctxRef.shake.add(0.18 + delivered * 0.04 + (isClutch ? 0.2 : 0));
      squash(bus.obj, 0.3, 260);
      if (totalGain > 0) this.popText(bus.obj.position, `+${totalGain}`, "#ffcc00");
      else this.popText(bus.obj.position, "EMPTY", "#9aa0c0");

      if (isClutch) {
        this.bonusCoins += 25 * delivered; // +25 per delivered passenger
        this.showBanner(`CLUTCH × ${delivered}`, "is-gold", 1200);
        clickSound(0.95, 0.6);
      }

      // Combo-aware delivery chime — bigger combos sound brighter & higher.
      if (delivered > 0) {
        playDeliverDing(this.score.state.combo);
      }

      // Bus continues straight past the arch before despawning. We compute the
      // outward direction from the edge it arrived on (still its current edge)
      // and hand it off to a separate exitingBuses list so it no longer affects
      // pathing, collisions or pickups.
      const dir = this.graph.edgeDirection(bus.edgeId, bus.fromA);
      bus.beginExit(dir, 4, 900);
      this.buses = this.buses.filter((b) => b !== bus);
      this.exitingBuses.push(bus);
      const target = this.level?.objectives.find((o) => o.type === "delivery")?.target ?? Infinity;
      if (this.score.state.delivered >= target) this.endLevel(true);
      return;
    }
    const next = Pathfinder.nextEdge(this.graph, nodeId, bus.edgeId, ctx);
    if (!next) {
      // If the only outgoing options are temporarily blocked (e.g., a red stoplight
      // or a closed barrier), hold the bus at the node and retry next frame.
      // Otherwise it's a genuine topological dead-end → destroy.
      const node = this.graph.node(nodeId);
      const hasBlockedOption = node?.edges.some(
        (eid) => eid !== bus.edgeId && ctx.blocked.has(eid),
      ) ?? false;
      if (hasBlockedOption) {
        bus.t = 1;
        return;
      }
      bus.state = "delivered";
      bus.destroy();
      this.buses = this.buses.filter((b) => b !== bus);
      return;
    }
    const e = this.graph.edge(next);
    if (!e) return;
    bus.enterEdge(next, e.a.def.id === nodeId);
  }

  private popText(pos: THREE.Vector3, text: string, color: string) {
    const screen = pos.clone().project(this.camera);
    const x = (screen.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-screen.y * 0.5 + 0.5) * window.innerHeight;
    const el = document.createElement("div");
    el.className = "score-pop";
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.color = color;
    this.uiRoot.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  // ============================================================
  //                     +1 SEAT — capacity boost
  // ============================================================

  /**
   * Pay `seatBoostCost` once to grow every bus on the map by one seat AND
   * pre-load a +1 onto every future spawned bus this run. Recomputes the
   * bus quota — players who leverage seat boosts can finish the level with
   * a smaller fleet, so the fail-safe shouldn't punish them.
   */
  private purchaseSeatBoost() {
    if (this.over) return;
    if (GameState.currency < this.seatBoostCost) {
      this.showBanner(`NEED ${this.seatBoostCost} COINS`, "is-red", 900);
      this.flashLowFunds();
      return;
    }
    if (!GameState.spend(this.seatBoostCost)) return;

    this.seatBoost += 1;
    // Apply the seat to every active running bus immediately. Buses already
    // exiting the map skip the upgrade — they wouldn't get a chance to use
    // the extra seat anyway.
    for (const bus of this.buses) {
      bus.capacity += 1;
      this.popText(bus.obj.position.clone().add(new THREE.Vector3(0, 0.7, 0)), "+1 SEAT", "#ffd23f");
      squash(bus.obj, 0.25, 220);
    }
    // Recompute the quota — the simulation in `computeBusQuota` will now
    // satisfy demand with fewer buses thanks to the larger capacity.
    this.busQuota = this.computeBusQuota();
    this.showBanner(`+1 SEAT × ${this.seatBoost}`, "is-gold", 1100);
    clickSound(0.85, 0.5);
    this.ctxRef.shake.add(0.14);
    this.refreshHUD();
  }

  /** Tiny visual nudge when the player tried to spend coins they don't have. */
  private flashLowFunds() {
    const pill = this.hud?.querySelector<HTMLElement>("[data-coin-pill]");
    if (!pill) return;
    pill.classList.remove("pf-shake");
    void pill.offsetWidth;
    pill.classList.add("pf-shake");
    setTimeout(() => pill.classList.remove("pf-shake"), 400);
  }

  // ============================================================
  //          Snapshot / Resume — Last-Chance flow
  // ============================================================

  /**
   * Compact serialise enough state for `applyResumeSnapshot()` to put the
   * player back on the same level with their score progress, seat boost
   * and timer intact. The world geometry / stations / buses are NOT
   * captured — they'll be rebuilt fresh by the standard enter() path. The
   * design choice keeps the snapshot tiny and avoids the brittleness of
   * trying to restore live three.js object graphs.
   */
  private snapshotRunState(): RunSnapshot {
    // Aggregate "still pending" demand by colour so the bonus bus picks the
    // right colour. We add 1 per pickup currently visible (approximation —
    // the level may still emit more, but those will be recovered by the
    // regenerated stations after resume).
    const pendingByColor: Record<string, number> = {};
    for (const st of this.stations.values()) {
      const visible = st.pickups.filter((p) => !p.taken).length;
      if (visible > 0) {
        pendingByColor[st.color] = (pendingByColor[st.color] ?? 0) + visible;
      }
    }

    return {
      levelId: this.levelId,
      sessionLevel: this.sessionLevel,
      scoreState: { ...this.score.state },
      bonusCoins: this.bonusCoins,
      busesSpawnedCount: this.busesSpawnedCount,
      busQuota: this.busQuota,
      seatBoost: this.seatBoost,
      spawnsNextAt: this.spawns.map((s) => s.nextAt),
      firstPickupSpawned: this.firstPickupSpawned,
      pendingByColor,
    };
  }

  /**
   * Re-applied after the level loads on Last-Chance reentry. Restores the
   * score progress, seat boost, and quota counters. Then drops a free
   * **bonus bus** (capacity ×2) onto the first available spawn. Stations
   * are rebuilt from scratch with empty queues by the standard enter()
   * path, so the player starts the rescue with no saturation pressure —
   * which is the whole point of Last Chance.
   */
  private applyResumeSnapshot(snap: RunSnapshot) {
    if (!this.level) return;
    // Score progress
    this.score.state = { ...snap.scoreState };
    // In-run economy
    this.bonusCoins = snap.bonusCoins;
    this.seatBoost = snap.seatBoost;
    // Bus quota / counters — keep as-was; quota recomputed with the boost.
    this.busesSpawnedCount = snap.busesSpawnedCount;
    this.busQuota = this.computeBusQuota();
    if (this.busQuota < snap.busQuota) this.busQuota = snap.busQuota;
    // Forward each spawn schedule clock to where it was at fail-time, so
    // the player isn't deluged with the early-game bus wave a second time.
    for (let i = 0; i < this.spawns.length && i < snap.spawnsNextAt.length; i++) {
      this.spawns[i].nextAt = snap.spawnsNextAt[i];
    }
    this.firstPickupSpawned = snap.firstPickupSpawned;

    // Drop the bonus bus on the first viable spawn. Pick a colour: prefer
    // the one with the most pending demand at fail-time, falling back to
    // the first spawnable colour in the level definition.
    this.spawnBonusBus(snap.pendingByColor);
    this.showBanner("LAST CHANCE — GO!", "is-gold", 1500);
    clickSound(0.95, 0.55);
    this.ctxRef.shake.add(0.25);
  }

  /**
   * Insert one extra bus owed to the player as the Last-Chance reward.
   * Capacity doubles the level's stock seat count (+ any seat boost the
   * player already had). The bus is FREE — no coin cost — and does NOT
   * count against `busQuota`.
   */
  private spawnBonusBus(pendingByColor: Record<string, number>) {
    if (!this.level || !this.graph) return;
    // Pick the most-needed colour. Ties go to whichever spawnable colour
    // appeared first in the level definition (deterministic).
    const spawnableColors = this.level.spawns.map((s) => s.busColor);
    let bestColor: ColorKey | undefined;
    let bestScore = -1;
    for (const c of spawnableColors) {
      const score = pendingByColor[c] ?? 0;
      if (score > bestScore) { bestScore = score; bestColor = c; }
    }
    if (!bestColor) bestColor = spawnableColors[0];
    if (!bestColor) return;

    // Find a free spawn point.
    let chosen: SpawnDef | undefined;
    for (const s of this.level.spawns) {
      const startEdge = this.graph.edge(s.startEdge);
      if (!startEdge) continue;
      const blocked = this.buses.some(
        (b) => b.state === "running" && b.edgeId === s.startEdge && b.t < 0.15,
      );
      if (!blocked) { chosen = s; break; }
    }
    if (!chosen) chosen = this.level.spawns[0];
    if (!chosen) return;

    const startEdge = this.graph.edge(chosen.startEdge);
    if (!startEdge) return;
    const fromA = startEdge.a.def.id === chosen.nodeId;
    const spawnNode = this.graph.node(chosen.nodeId);
    if (!spawnNode) return;
    const dir = this.graph.edgeDirection(chosen.startEdge, fromA);
    const OFFSCREEN_DIST = 4;
    const origin = spawnNode.pos3.clone().addScaledVector(dir, -OFFSCREEN_DIST);
    origin.y = 0.45;
    const target = spawnNode.pos3.clone();
    target.y = 0.45;
    const yaw = Math.atan2(dir.x, dir.z);

    const type = busTypeOf(chosen.busType);
    const baseCap = (chosen.capacity ?? type.capacity) + this.seatBoost;
    const bus = new Bus(
      {
        id: `busbonus_${Math.random().toString(36).slice(2, 8)}`,
        color: bestColor,
        edgeId: chosen.startEdge,
        fromA,
        speed: chosen.speed ?? 2.4,
        capacity: baseCap * 2,
        model: type.model,
      },
      this.ctxRef.assets,
      this.scene,
    );
    bus.beginEntrance(origin, target, yaw, 700);
    this.buses.push(bus);
    this.lastSpawnAt = this.elapsed;
    this.recomputeFlow();
  }

  // ============================================================
  //                          End of level
  // ============================================================

  /**
   * Two-step station-saturation fail flow:
   *   1. Drop a full-screen "STATION SATURÉE !" banner with a hard shake +
   *      audio stinger so the player feels the moment.
   *   2. After 700 ms, call `endLevel(false, "Station saturée !")` which
   *      mounts the standard fail modal (Last Chance / Retry / Menu).
   *
   * Idempotent: subsequent calls bail via `overflowBannerShown`, so a
   * second station that overflows in the same frame can't double-trigger.
   */
  private triggerStationOverflowFail(station: Station) {
    if (this.overflowBannerShown || this.over) {
      if (!this.over) this.endLevel(false, "Station saturée\u00A0!");
      return;
    }
    this.overflowBannerShown = true;

    // Audio + camera kick first — feels more like a real "klaxon" event.
    playStationOverflow();
    this.ctxRef.shake.add(0.5);

    // A bright burst of the station's colour at the offending stop so the
    // player's eye is drawn to which queue overflowed (helpful in busy
    // multi-station levels).
    this.burst.emit(
      station.obj.position.clone().add(new THREE.Vector3(0, 0.6, 0)),
      COLOR_HEX[station.color],
      24,
    );
    // Re-use the "popText" channel for an in-world cue too.
    this.popText(
      station.obj.position.clone().add(new THREE.Vector3(0, 0.9, 0)),
      "OVERLOAD",
      "#ff3c47",
    );

    // Mount the overlay. Pure DOM (no React/Three) so it survives even if
    // the canvas is lagging. CSS handles the pulse animation.
    const overlay = document.createElement("div");
    overlay.className = "saturation-overlay";
    overlay.innerHTML = `<span class="saturation-overlay-text">STATION SATURÉE !</span>`;
    this.uiRoot.appendChild(overlay);

    // After the banner peaks, hand off to the standard fail modal.
    window.setTimeout(() => {
      overlay.remove();
      if (!this.over) this.endLevel(false, "Station saturée\u00A0!");
    }, 700);
  }

  private endLevel(won: boolean, reason?: string) {
    if (this.over || !this.level) return;
    this.over = true;
    // Make sure fast-forward releases (the canvas pointer-up may not fire when
    // a modal pops in the same frame).
    this.ffPointers.clear();
    this.fastForward = 1;

    const level = this.level;
    const stars = won ? this.score.computeStars() : 0;
    // Per-delivery coins are already credited live to GameState.currency during play
    // (see handleNodeArrival). The EOL bonus is now only the star reward + combo/clutch.
    const baseCoins = won ? stars * 25 : 0;
    const totalCoins = baseCoins + this.bonusCoins;

    // Detect new-best BEFORE we record.
    const prev = GameState.getLevel(level.id);
    const newBest = won && this.score.state.score > prev.bestScore;

    if (won) {
      GameState.recordLevel(level.id, this.score.state.score, stars);
      // Successful clear → wipe any stale resume snapshot so the menu
      // doesn't keep dangling state for an already-finished run.
      GameScene.lastFailedSnapshot = null;
      this.snapshotCommitted = true;
    } else {
      // We do NOT auto-consume a heart anymore. The player only spends one
      // when they explicitly click "Last Chance" — see the modal hook below.
      // Capture a snapshot of the run so Last-Chance has something to load.
      GameScene.lastFailedSnapshot = this.snapshotRunState();
      this.snapshotCommitted = true;
    }

    // Daily challenge: if the cleared level matches today's pick, mark it.
    let dailyStreak: number | undefined;
    if (won && DailyChallenge.isTodayLevel(level.id)) {
      const today = DailyChallenge.markCompleted();
      dailyStreak = today.streak;
    }

    // Fish for the wallet pill (currently none on the HUD); EndOfLevelModal
    // gracefully degrades to a local coin burst when no wallet is present.
    const wallet = this.uiRoot.querySelector<HTMLElement>("#currency-pill") ?? null;

    const modal = new EndOfLevelModal({
      uiRoot: this.uiRoot,
      walletPill: wallet,
      onCoinLanded: (amount) => GameState.addCurrency(amount),
    });

    if (won) {
      // Add baseline coins immediately so the player owns them even if they
      // skip the celebration. The bonus tranche is what flies into the wallet.
      if (baseCoins > 0) GameState.addCurrency(baseCoins);
      void modal.show({
        kind: "win",
        score: this.score.state.score,
        delivered: this.score.state.delivered,
        stars,
        coinsEarned: totalCoins,
        newBest,
        dailyStreak,
        onNext: () => void this.ctxRef.go("levelmap"),
        onRetry: () => void this.ctxRef.go("game", { levelId: this.levelId, sessionLevel: this.sessionLevel }),
        onMenu: () => void this.ctxRef.go("menu"),
      });
    } else {
      const lives = GameState.getLives();
      const lastChanceAvailable = lives.count >= 1 && GameScene.lastFailedSnapshot !== null;
      void modal.show({
        kind: "fail",
        reason,
        delivered: this.score.state.delivered,
        onRetry: () => {
          // Player chose to retry from scratch — clear the snapshot so the
          // menu doesn't keep offering Last-Chance after the next attempt.
          GameScene.lastFailedSnapshot = null;
          void this.ctxRef.go("game", { levelId: this.levelId, sessionLevel: this.sessionLevel });
        },
        onMenu: () => {
          // Voluntary quit — same cleanup.
          GameScene.lastFailedSnapshot = null;
          void this.ctxRef.go("menu");
        },
        lastChanceAvailable,
        onLastChance: lastChanceAvailable
          ? () => {
              if (!GameState.consumeLife()) return;
              const snap = GameScene.lastFailedSnapshot;
              GameScene.lastFailedSnapshot = null;
              void this.ctxRef.go("game", {
                levelId: this.levelId,
                sessionLevel: this.sessionLevel,
                resumeSnapshot: snap,
              });
            }
          : undefined,
      });
    }
  }

  private showLoadError(msg: string) {
    const back = document.createElement("div");
    back.className = "modal-backdrop";
    back.innerHTML = `
      <div class="modal">
        <span class="eyebrow">Loader</span>
        <h2 class="is-fail">Level Error</h2>
        <p>${escapeHtml(msg)}</p>
        <div class="actions">
          <button class="btn-poster is-secondary is-block" data-go="levelmap">← Back to levels</button>
          <button class="btn-poster is-ghost is-block" data-go="editor">Open editor</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(back);
    back.querySelectorAll<HTMLButtonElement>("button[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => void this.ctxRef.go(btn.dataset.go!));
    });
  }

  exit() {
    document.removeEventListener("pointerdown", this.handlePointer);
    const canvas = this.ctxRef?.renderer?.domElement;
    if (canvas) canvas.removeEventListener("pointerdown", this.onCanvasPointerDown);
    window.removeEventListener("pointerup", this.onCanvasPointerUp);
    window.removeEventListener("pointercancel", this.onCanvasPointerUp);
    window.removeEventListener("keydown", this.onKeyDown);
    this.ffPointers.clear();
    this.fastForward = 1;
    this.closeColorPicker();

    for (const bus of this.buses) bus.destroy();
    for (const bus of this.exitingBuses) bus.destroy();
    this.exitingBuses.length = 0;
    for (const s of this.stations.values()) s.destroy();
    for (const tool of this.tools.values()) tool.destroy();
    this.tutorialHand?.destroy();
    this.tutorialHand = null;
    for (const m of this.exitMarkers) m.parent?.remove(m);
    for (const a of this.boardingAnims) a.obj.parent?.remove(a.obj);
    for (const sp of this.seatedPassengers) sp.obj.parent?.remove(sp.obj);
    this.flow.dispose(this.scene);
    this.burst?.dispose();
  }

  resize(w: number, h: number) {
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Portrait phones (aspect < 1) crop the road network on the sides if we
    // keep the desktop fov / position. Widen the field of view and pull the
    // camera back proportionally so the entire level remains visible without
    // distorting the desktop look. Lerp factor: 0 at aspect ≥ 1, 1 at aspect
    // = 0.45 (very tall phone).
    const t = Math.max(0, Math.min(1, (1 - aspect) / 0.55));
    this.camera.fov = 46 + t * 20;          // 46° → 66°
    const camY = 12 + t * 3.5;              // 12 → 15.5
    const camZ = 9 + t * 4;                 // 9  → 13
    this.camera.position.set(0, camY, camZ);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }
}

void PortalTool;
void Pickup;
void (null as unknown as ColorKey);

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
