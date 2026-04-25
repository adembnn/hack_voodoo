import * as THREE from "three";
import { tintBodyColor } from "../assets/AssetLoader";
import type { AssetLoader } from "../assets/AssetLoader";
import type { ColorKey } from "./types";
import { COLOR_HEX } from "./types";
import type { PathGraph } from "./PathGraph";

export type BusState = "running" | "delivered" | "crashed";

export interface BusOptions {
  id: string;
  color: ColorKey;
  edgeId: string;
  fromA: boolean;
  speed: number;
  capacity: number;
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

  constructor(opts: BusOptions, assets: AssetLoader, parent: THREE.Object3D) {
    this.id = opts.id;
    this.color = opts.color;
    this.edgeId = opts.edgeId;
    this.fromA = opts.fromA;
    this.speed = opts.speed;
    this.baseSpeed = opts.speed;
    this.capacity = opts.capacity;
    this.obj = assets.get("bus_basic");
    this.obj.scale.setScalar(0.1);
    tintBodyColor(this.obj, COLOR_HEX[this.color]);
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

  update(dt: number, graph: PathGraph): { reachedNode?: string } {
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
    const pos = graph.pointOnEdge(this.edgeId, this.t, this.fromA);
    this.obj.position.copy(pos);
    this.obj.position.y = 0.45;
    const dir = graph.edgeDirection(this.edgeId, this.fromA);
    if (dir.lengthSq() > 0) {
      const yaw = Math.atan2(dir.x, dir.z);
      this.obj.rotation.y = yaw + Math.PI;
    }
    return { reachedNode };
  }

  enterEdge(edgeId: string, fromA: boolean) {
    this.edgeId = edgeId;
    this.fromA = fromA;
    this.t = 0;
  }

  destroy() {
    this.obj.parent?.remove(this.obj);
  }
}
