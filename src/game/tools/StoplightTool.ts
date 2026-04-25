import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";
import { attachHitbox } from "./Hitbox";

export class StoplightTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;
  isRed = true;
  private visual: THREE.Object3D;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3, yaw: number) {
    this.def = def;
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.rotation.y = yaw;
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    this.visual = assets.get("tool_stoplight");
    this.obj.add(this.visual);
    attachHitbox(this.obj, def.id);
    this.applyVisual();
  }

  toggle() {
    this.isRed = !this.isRed;
    this.applyVisual();
  }

  isBlocked(): boolean { return this.isRed; }

  private applyVisual() {
    this.visual.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        const m = c.material as THREE.Material;
        if (m && m.name === "BodyColor" && "color" in m) {
          (m as THREE.MeshStandardMaterial).color.setHex(this.isRed ? 0xff3c47 : 0x74e07c);
        }
      }
    });
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
