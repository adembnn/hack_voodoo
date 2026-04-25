import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

export class HoleTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_hole");
    this.obj.position.copy(pos);
    parent.add(this.obj);
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
