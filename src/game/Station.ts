import * as THREE from "three";
import type { AssetLoader } from "../assets/AssetLoader";
import { tintBodyColor } from "../assets/AssetLoader";
import { COLOR_HEX } from "./types";
import type { ColorKey, StationDef } from "./types";
import type { PathGraph } from "./PathGraph";
import { Pickup } from "./Pickup";

export class Station {
  def: StationDef;
  color: ColorKey;
  obj: THREE.Object3D;
  pickups: Pickup[] = [];
  private timer: number;
  selected = false;
  private highlight: THREE.Mesh;

  private assets: AssetLoader;
  /** Optional hook fired every time a new pickup is spawned by this station. */
  onSpawn?: () => void;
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
    this.obj = assets.get("stop_basic");
    this.obj.position.copy(pos);
    tintBodyColor(this.obj, COLOR_HEX[this.color]);
    parent.add(this.obj);
    this.obj.userData.stationNodeId = def.nodeId;

    const ringGeo = new THREE.RingGeometry(0.55, 0.7, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: COLOR_HEX[this.color], transparent: true, opacity: 0 });
    this.highlight = new THREE.Mesh(ringGeo, ringMat);
    this.highlight.rotation.x = -Math.PI / 2;
    this.highlight.position.copy(pos);
    this.highlight.position.y = 0.02;
    parent.add(this.highlight);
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

  update(dt: number, graph: PathGraph, parent: THREE.Object3D) {
    this.timer += dt;
    const max = this.def.maxPickups ?? 3;
    if (
      !this.paused &&
      this.timer >= this.def.emitInterval &&
      this.activePickups().length < max
    ) {
      this.timer = 0;
      this.spawnPickup(graph, parent);
    }
    for (const p of this.pickups) p.update(dt);
    if (this.selected) {
      const pulse = 0.7 + 0.3 * Math.sin(performance.now() * 0.008);
      (this.highlight.material as THREE.MeshBasicMaterial).opacity = pulse;
    }
  }

  private activePickups(): Pickup[] {
    return this.pickups.filter((p) => !p.taken);
  }

  private spawnPickup(graph: PathGraph, parent: THREE.Object3D) {
    const edge = graph.edge(this.def.emitEdge);
    if (!edge) return;
    const fromA = edge.a.def.id === this.def.nodeId;
    const slotIdx = this.activePickups().length;
    const t = 0.18 + slotIdx * 0.18;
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
  }
}
