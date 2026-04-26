import * as THREE from "three";
import type { AssetLoader } from "../assets/AssetLoader";
import { tintBodyColor } from "../assets/AssetLoader";
import { COLOR_HEX } from "./types";
import type { ColorKey, StationDef } from "./types";
import type { PathGraph } from "./PathGraph";
import { Pickup } from "./Pickup";

/** Default queue capacity when a level doesn't specify one. */
const DEFAULT_STATION_CAPACITY = 5;

/** Saturation thresholds for the visual fill ring. */
const WARN_RATIO = 0.5;
const ALERT_RATIO = 0.8;

export class Station {
  def: StationDef;
  color: ColorKey;
  obj: THREE.Object3D;
  pickups: Pickup[] = [];
  private timer: number;
  selected = false;
  private highlight: THREE.Mesh;
  /** Ground-ring around the station that shifts color with the queue load. */
  private fillRing: THREE.Mesh;
  /** Quick lookup of the fill-ring material so update() doesn't cast each frame. */
  private fillRingMat: THREE.MeshBasicMaterial;

  /**
   * Hard-cap on the active pickup queue. Once `activePickups().length >= capacity`,
   * the station is saturated; `overflowTimer` starts ticking and GameScene
   * fails the run if it hasn't been relieved within the grace window.
   * Resolved at construction-time from `def.capacity ?? def.maxPickups ?? DEFAULT`.
   */
  readonly capacity: number;

  /**
   * Seconds the station has been continuously at-or-above capacity. Reset to 0
   * whenever a pickup is taken (queue length drops below capacity). GameScene
   * reads this each frame to trigger the saturation game-over.
   */
  overflowTimer = 0;

  /**
   * One-shot latch for the "ALERT" SFX so we ping the player once per
   * crossing of the 80% threshold rather than every frame they're above it.
   */
  private alertLatched = false;

  private assets: AssetLoader;
  /** Optional hook fired every time a new pickup is spawned by this station. */
  onSpawn?: () => void;
  /** Optional hook fired the first time the queue crosses the alert threshold. */
  onAlert?: () => void;
  /**
   * When true the station stops emitting new pickups. Existing queued pickups
   * remain available. Used by GameScene to cap total emissions to the level's
   * delivery target — that way a perfect run can reach 100% recovery (3★).
   */
  paused = false;

  constructor(
    def: StationDef,
    pos: THREE.Vector3,
    parent: THREE.Object3D,
    assets: AssetLoader,
    onSpawn?: () => void,
  ) {
    this.def = def;
    this.color = def.color;
    this.assets = assets;
    this.onSpawn = onSpawn;
    this.timer = -(def.emitOffset ?? 0);
    this.capacity = Math.max(1, def.capacity ?? def.maxPickups ?? DEFAULT_STATION_CAPACITY);

    this.obj = assets.get("stop_basic");
    this.obj.position.copy(pos);
    tintBodyColor(this.obj, COLOR_HEX[this.color]);
    parent.add(this.obj);
    this.obj.userData.stationNodeId = def.nodeId;

    // Selection ring (existing) — only visible when the station is selected
    // in the editor. Inner radius kept tight so it doesn't overlap the new
    // load-ring drawn outside it.
    const ringGeo = new THREE.RingGeometry(0.55, 0.7, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: COLOR_HEX[this.color], transparent: true, opacity: 0 });
    this.highlight = new THREE.Mesh(ringGeo, ringMat);
    this.highlight.rotation.x = -Math.PI / 2;
    this.highlight.position.copy(pos);
    this.highlight.position.y = 0.02;
    parent.add(this.highlight);

    // Load-ring — always visible, color shifts with `fillRatio()`. Sits just
    // outside the selection ring so the two don't fight for attention. The
    // material is alpha-blended and depth-test-disabled so the road never
    // pokes through it (otherwise tight-grid layouts can clip the colour).
    const fillGeo = new THREE.RingGeometry(0.78, 0.96, 40);
    this.fillRingMat = new THREE.MeshBasicMaterial({
      color: 0x74e07c,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.fillRing = new THREE.Mesh(fillGeo, this.fillRingMat);
    this.fillRing.rotation.x = -Math.PI / 2;
    this.fillRing.position.copy(pos);
    this.fillRing.position.y = 0.025;
    // Render after the road so the colour stays vivid.
    this.fillRing.renderOrder = 2;
    parent.add(this.fillRing);
  }

  setColor(color: ColorKey) {
    this.color = color;
    tintBodyColor(this.obj, COLOR_HEX[color]);
    (this.highlight.material as THREE.MeshBasicMaterial).color.setHex(COLOR_HEX[color]);
  }

  setSelected(on: boolean) {
    this.selected = on;
    (this.highlight.material as THREE.MeshBasicMaterial).opacity = on ? 0.9 : 0;
  }

  /** Number of stickmen currently waiting at the station (untaken pickups). */
  activeCount(): number {
    return this.activePickups().length;
  }

  /** [0..1] queue load ratio. Drives the fill-ring colour & overflow logic. */
  fillRatio(): number {
    return Math.min(1, this.activeCount() / this.capacity);
  }

  /** True when the queue is at-or-above the hard cap. */
  isSaturated(): boolean {
    return this.activeCount() >= this.capacity;
  }

  update(dt: number, graph: PathGraph, parent: THREE.Object3D) {
    this.timer += dt;

    // ---- Emission --------------------------------------------------------
    // Try to emit a new pickup at every interval. The hard-cap is enforced
    // by `isSaturated()` instead of stopping the timer — that way the
    // saturation overflow countdown owned by `overflowTimer` remains the
    // single source of truth for game-over.
    if (
      !this.paused &&
      this.timer >= this.def.emitInterval &&
      !this.isSaturated()
    ) {
      this.timer = 0;
      this.spawnPickup(graph, parent);
    }
    for (const p of this.pickups) p.update(dt);

    // ---- Saturation timer -----------------------------------------------
    if (this.isSaturated()) {
      this.overflowTimer += dt;
    } else {
      this.overflowTimer = 0;
    }

    // ---- Visual fill-ring ------------------------------------------------
    this.refreshFillRing();

    // ---- Selection pulse (kept) ------------------------------------------
    if (this.selected) {
      const pulse = 0.7 + 0.3 * Math.sin(performance.now() * 0.008);
      (this.highlight.material as THREE.MeshBasicMaterial).opacity = pulse;
    }
  }

  /**
   * Cycle the load-ring colour based on `fillRatio()`. We do this every
   * frame in `update()` so the visual reads as a continuous gauge instead
   * of stepping in chunks. The pulse animation is driven by performance.now()
   * to keep all stations breathing in sync (a small but pleasing detail).
   */
  private refreshFillRing() {
    const ratio = this.fillRatio();
    const t = performance.now();
    const mat = this.fillRingMat;

    if (ratio >= 1) {
      // Saturated — fast urgent red flash. Opacity oscillates broad+bright
      // so the eye is drawn here even from across the screen.
      mat.color.setHex(0xff3c47);
      mat.opacity = 0.55 + 0.45 * Math.abs(Math.sin(t * 0.018));
    } else if (ratio >= ALERT_RATIO) {
      // Alert — orange medium pulse. Fires the one-shot `onAlert()` hook
      // the first time we cross the threshold so GameScene can play a sound.
      mat.color.setHex(0xffa14a);
      mat.opacity = 0.55 + 0.30 * Math.abs(Math.sin(t * 0.012));
      if (!this.alertLatched) {
        this.alertLatched = true;
        this.onAlert?.();
      }
    } else if (ratio >= WARN_RATIO) {
      // Warn — yellow steady, no pulse.
      mat.color.setHex(0xffcc00);
      mat.opacity = 0.65;
      this.alertLatched = false;
    } else {
      // Calm — green steady, slightly dimmer so it doesn't compete with the
      // bus models for attention when the player is on top of things.
      mat.color.setHex(0x74e07c);
      mat.opacity = 0.50;
      this.alertLatched = false;
    }
  }

  private activePickups(): Pickup[] {
    return this.pickups.filter((p) => !p.taken);
  }

  /**
   * Place a fresh pickup along the emit edge. With higher capacities the
   * queue can stretch deep into the lane; we tighten the slot spacing so
   * every stickman remains on the lane (and thus collectible by a passing
   * bus) without overlapping into the next intersection.
   */
  private spawnPickup(graph: PathGraph, parent: THREE.Object3D) {
    const edge = graph.edge(this.def.emitEdge);
    if (!edge) return;
    const fromA = edge.a.def.id === this.def.nodeId;
    const slotIdx = this.activePickups().length;
    // Spacing: 0.18 for small queues, narrower past 3 slots so a 5-slot
    // queue still ends well before the far node (t ≤ 0.78).
    const slotSpacing = this.capacity <= 3 ? 0.18 : 0.15;
    const t = 0.18 + slotIdx * slotSpacing;
    const pos = graph.pointOnEdge(this.def.emitEdge, t, fromA);
    const p = new Pickup(this.color, this.def.emitEdge, t, fromA, pos, parent, this.assets);
    this.pickups.push(p);
    this.onSpawn?.();
  }

  collect(pickup: Pickup) {
    pickup.taken = true;
    pickup.destroy();
    this.pickups = this.pickups.filter((p) => p !== pickup);
  }

  takePickup(pickup: Pickup) {
    pickup.taken = true;
    this.pickups = this.pickups.filter((p) => p !== pickup);
    this.timer = 0; // restart spawn timer so next pickup waits a full interval
  }

  destroy() {
    for (const p of this.pickups) p.destroy();
    this.pickups = [];
    this.obj.parent?.remove(this.obj);
    this.highlight.parent?.remove(this.highlight);
    this.fillRing.parent?.remove(this.fillRing);
    this.fillRing.geometry.dispose();
    this.fillRingMat.dispose();
  }
}
