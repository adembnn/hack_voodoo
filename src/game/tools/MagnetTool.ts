import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool, ToolContext } from "./Tool";
import type { ToolDef } from "../types";

export class MagnetTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  radius: number;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_magnet");
    this.obj.position.copy(pos);
    parent.add(this.obj);
    this.radius = ((def.config ?? {}) as { radius?: number }).radius ?? 1.2;
  }

  update(dt: number, _ctx: ToolContext) {
    this.obj.rotation.y += dt * 0.8;
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
