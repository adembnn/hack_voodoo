import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";
import { attachHitbox } from "./Hitbox";

export class DirectionSignTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;
  options: string[];
  index = 0;
  private visual: THREE.Object3D;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    this.visual = assets.get("direction_sign");
    this.visual.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          const mat = m as THREE.MeshStandardMaterial;
          mat.map = null;
          mat.color.setHex(0xff3c47);
          mat.needsUpdate = true;
        }
      }
    });
    this.obj.add(this.visual);
    attachHitbox(this.obj, def.id);

    const cfg = (def.config ?? {}) as { options?: string[] };
    this.options = cfg.options ?? [];
  }

  toggle() {
    if (this.options.length === 0) return;
    this.index = (this.index + 1) % this.options.length;
    this.visual.rotation.y += Math.PI / 2;
  }

  preferredEdge(): string | undefined {
    return this.options[this.index];
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
