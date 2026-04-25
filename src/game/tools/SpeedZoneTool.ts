import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

export class SpeedZoneTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  multiplier: number;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3, yaw: number) {
    this.def = def;
    this.obj = assets.get("tool_speedzone");
    this.obj.position.copy(pos);
    this.obj.rotation.y = yaw;
    parent.add(this.obj);
    this.multiplier = ((def.config ?? {}) as { multiplier?: number }).multiplier ?? 1.6;
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
