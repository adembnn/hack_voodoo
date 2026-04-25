import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { PathGraph } from "../PathGraph";
import type { ToolDef } from "../types";

export interface ToolContext {
  graph: PathGraph;
  assets: AssetLoader;
  parent: THREE.Object3D;
  onCrash: (bus: Bus) => void;
}

export interface Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  toggle?(): void;
  update?(dt: number, ctx: ToolContext): void;
  onBusEnterEdge?(bus: Bus, ctx: ToolContext): void;
  onBusReachNode?(bus: Bus, nodeId: string, ctx: ToolContext): void;
  destroy(): void;
}
