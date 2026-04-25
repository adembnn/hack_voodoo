import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

export class SpeedZoneTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  multiplier: number;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_speedzone");
    this.obj.position.copy(pos);
    parent.add(this.obj);
    this.multiplier = ((def.config ?? {}) as { multiplier?: number }).multiplier ?? 1.6;
  }

  onBusEnterEdge(bus: Bus) {
    if (bus.edgeId === this.def.edgeId) bus.setSpeed(this.multiplier);
  }

  onBusReachNode(bus: Bus) {
    bus.setSpeed(1);
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
