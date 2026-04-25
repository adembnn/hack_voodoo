import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

export class PortalTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  pairId?: string;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_portal");
    this.obj.position.copy(pos);
    parent.add(this.obj);
    this.pairId = def.pairId;
  }

  update(dt: number) {
    this.obj.rotation.y += dt * 1.6;
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
