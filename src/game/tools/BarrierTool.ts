import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";
import { attachHitbox } from "./Hitbox";

export class BarrierTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;
  raised = false;
  private visual: THREE.Object3D;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3, yaw: number) {
    this.def = def;
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.rotation.y = yaw + Math.PI / 2;
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    this.visual = assets.get("tool_barrier");
    this.visual.scale.setScalar(1.4);
    this.obj.add(this.visual);
    attachHitbox(this.obj, def.id);
  }

  toggle() {
    this.raised = !this.raised;
    this.visual.rotation.x = this.raised ? -Math.PI / 2.2 : 0;
  }

  isBlocked(): boolean { return !this.raised; }

  destroy() { this.obj.parent?.remove(this.obj); }
}
