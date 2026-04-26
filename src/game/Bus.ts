import * as THREE from "three";
import { Tween, Easing } from "@tweenjs/tween.js";
import type { AssetLoader, ModelKey } from "../assets/AssetLoader";
import type { ColorKey } from "./types";
import { COLOR_HEX } from "./types";
import type { PathGraph } from "./PathGraph";

export type BusState = "running" | "delivered" | "crashed" | "entering" | "exiting";

export interface BusOptions {
  id: string;
  color: ColorKey;
  edgeId: string;
  fromA: boolean;
  speed: number;
  capacity: number;
  /** AssetLoader model key. Defaults to "bus_basic". */
  model?: ModelKey;
}

export class Bus {
  readonly id: string;
  color: ColorKey;
  edgeId: string;
  fromA: boolean;
  t = 0;
  speed: number;
  baseSpeed: number;
  capacity: number;
  passengers: ColorKey[] = [];
  state: BusState = "running";
  obj: THREE.Object3D;
  preferredEdge?: string;
  /**
   * Set of U-turn tool ids that have already flipped this bus on its current
   * edge. Cleared on every `enterEdge()` call so a U-turn pad re-triggers
   * the next time the bus enters the same edge — but never re-triggers
   * mid-traversal (which would lock the bus into an infinite oscillation).
   */
  uturnTriggered: Set<string> = new Set();
  // Entrance animation (state === "entering"): slides obj from off-screen origin to spawn point.
  private enterFrom?: THREE.Vector3;
  private enterTo?: THREE.Vector3;
  private enterTime = 0;
  private enterDuration = 0;
  // Exit animation (state === "exiting"): slides obj forward off-map after reaching an exit node.
  private exitOrigin?: THREE.Vector3;
  private exitDir?: THREE.Vector3;
  private exitDistance = 0;
  private exitTime = 0;
  private exitDuration = 0;

  constructor(opts: BusOptions, assets: AssetLoader, parent: THREE.Object3D) {
    this.id = opts.id;
    this.color = opts.color;
    this.edgeId = opts.edgeId;
    this.fromA = opts.fromA;
    this.speed = opts.speed;
    this.baseSpeed = opts.speed;
    this.capacity = opts.capacity;
    this.obj = assets.get(opts.model ?? "bus_basic");
    this.obj.scale.setScalar(0.1);
    this.obj.userData.restScale = new THREE.Vector3(0.1, 0.1, 0.1);
    // Replace "Body" material with a fresh toon instance to avoid sharing between buses
    const freshMat = new THREE.MeshToonMaterial({ color: COLOR_HEX[this.color] });
    freshMat.name = "Body";
    this.obj.traverse((child) => {
      if (child instanceof THREE.Mesh && (child.material as THREE.Material).name === "Body") {
        child.material = freshMat;
      }
    });
    parent.add(this.obj);
  }

  setSpeed(mult: number) { this.speed = this.baseSpeed * mult; }

  isFull(): boolean { return this.passengers.length >= this.capacity; }

  canPickup(c: ColorKey): boolean {
    return c === this.color && !this.isFull();
  }

  pickup(c: ColorKey) {
    this.passengers.push(c);
  }

  update(dt: number, graph: PathGraph): { reachedNode?: string; exitDone?: boolean } {
    if (this.state === "entering") {
      this.enterTime += dt;
      const u = Math.min(1, this.enterTime / Math.max(0.001, this.enterDuration));
      // Quadratic ease-out: bus decelerates as it arrives at the spawn point
      const k = 1 - (1 - u) * (1 - u);
      if (this.enterFrom && this.enterTo) {
        this.obj.position.lerpVectors(this.enterFrom, this.enterTo, k);
        this.obj.position.y = 0.45;
      }
      if (u >= 1) {
        this.state = "running";
        this.t = 0;
        this.enterFrom = undefined;
        this.enterTo = undefined;
      }
      return {};
    }
    if (this.state === "exiting") {
      this.exitTime += dt;
      const u = Math.min(1, this.exitTime / Math.max(0.001, this.exitDuration));
      // Quadratic ease-in: bus accelerates as it leaves
      const k = u * u;
      if (this.exitOrigin && this.exitDir) {
        this.obj.position.copy(this.exitOrigin).addScaledVector(this.exitDir, this.exitDistance * k);
        this.obj.position.y = 0.45;
      }
      return { exitDone: u >= 1 };
    }
    if (this.state !== "running") return {};
    const edge = graph.edge(this.edgeId);
    if (!edge) return {};
    const dist = this.speed * dt;
    this.t += dist / Math.max(0.001, edge.length);
    let reachedNode: string | undefined;
    if (this.t >= 1) {
      this.t = 1;
      reachedNode = this.fromA ? edge.b.def.id : edge.a.def.id;
    }
    this.setPositionOnEdge(graph);
    const dir = graph.edgeDirection(this.edgeId, this.fromA);
    if (dir.lengthSq() > 0) {
      const yaw = Math.atan2(dir.x, dir.z);
      this.obj.rotation.y = yaw + Math.PI;
    }
    return { reachedNode };
  }

  /**
   * Compute the bus world position from `(edgeId, t, fromA)` and apply it.
   * If the edge is flagged `bidirectional`, the position is also pushed
   * sideways onto the right-hand lane (relative to travel direction) so
   * buses going opposite ways pass each other instead of colliding.
   *
   * Centralised here so every call-site (Bus.update, applyBarrierStop,
   * applyBusTailgating, separateCrossingBuses…) gets the same offset.
   */
  setPositionOnEdge(graph: PathGraph) {
    const edge = graph.edge(this.edgeId);
    if (!edge) return;
    const pos = graph.pointOnEdge(this.edgeId, this.t, this.fromA);
    if (edge.bidirectional) {
      const dir = graph.edgeDirection(this.edgeId, this.fromA);
      // Right-hand normal of the travel direction in the XZ plane.
      // dir = (dx, 0, dz)  →  right = (dz, 0, -dx).
      const rx = dir.z;
      const rz = -dir.x;
      const inv = 1 / Math.max(1e-4, Math.hypot(rx, rz));
      pos.x += rx * inv * Bus.LANE_OFFSET;
      pos.z += rz * inv * Bus.LANE_OFFSET;
    }
    this.obj.position.copy(pos);
    this.obj.position.y = 0.45;
  }

  /** Half-distance between the two parallel lanes of a bidirectional road. */
  static LANE_OFFSET = 0.25;

  // Off-screen → spawn slide-in. Caller provides world-space `from` (off-camera)
  // and `to` (spawn node centre). Yaw aligns the bus with the travel direction.
  beginEntrance(from: THREE.Vector3, to: THREE.Vector3, yaw: number, durationMs = 700) {
    this.state = "entering";
    this.enterFrom = from.clone();
    this.enterTo = to.clone();
    this.enterTime = 0;
    this.enterDuration = durationMs / 1000;
    this.obj.position.copy(from);
    this.obj.position.y = 0.45;
    this.obj.rotation.y = yaw + Math.PI;
  }

  // Exit-node → off-screen slide-out. The bus continues straight along
  // `direction` for `distance` world units before destroy().
  beginExit(direction: THREE.Vector3, distance: number, durationMs = 900) {
    this.state = "exiting";
    this.exitDir = direction.clone().normalize();
    this.exitDistance = distance;
    this.exitTime = 0;
    this.exitDuration = durationMs / 1000;
    this.exitOrigin = this.obj.position.clone();
    if (this.exitDir.lengthSq() > 0) {
      const yaw = Math.atan2(this.exitDir.x, this.exitDir.z);
      this.obj.rotation.y = yaw + Math.PI;
    }
  }

  shake(duration = 300) {
    const obj = this.obj;
    const proxy = { v: 0 };
    new Tween(proxy)
      .to({ v: 1 }, duration)
      .easing(Easing.Quadratic.Out)
      .onUpdate(({ v }) => {
        obj.rotation.x = Math.sin(v * Math.PI * 6) * 0.22 * (1 - v);
      })
      .onComplete(() => { obj.rotation.x = 0; })
      .start();
  }

  roofPosition(seatIdx: number): THREE.Vector3 {
    const offsets = [
      new THREE.Vector3(0.06, 0, 0),
      new THREE.Vector3(-0.06, 0, 0),
      new THREE.Vector3(0, 0, 0.06),
      new THREE.Vector3(0, 0, -0.06),
    ];
    const pos = this.obj.position.clone();
    pos.y = 0.90;
    pos.add(offsets[seatIdx % 4] ?? new THREE.Vector3());
    return pos;
  }

  enterEdge(edgeId: string, fromA: boolean) {
    this.edgeId = edgeId;
    this.fromA = fromA;
    this.t = 0;
    // A new edge means any previously-fired U-turn pad on the previous edge
    // is irrelevant here — clear the flag so the next encounter re-arms.
    this.uturnTriggered.clear();
  }

  destroy() {
    this.obj.parent?.remove(this.obj);
  }
}
