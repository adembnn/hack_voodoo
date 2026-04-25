import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";
import { attachHitbox } from "./Hitbox";

export class SwitchTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;
  options: string[];
  index = 0;
  private visual: THREE.Object3D;
  private indicator: THREE.Mesh;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    this.visual = assets.get("tool_switch");
    this.visual.position.y = 0.1;
    this.obj.add(this.visual);

    const ringGeo = new THREE.RingGeometry(0.55, 0.78, 28);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
    this.indicator = new THREE.Mesh(ringGeo, ringMat);
    this.indicator.rotation.x = -Math.PI / 2;
    this.indicator.position.y = 0.05;
    this.obj.add(this.indicator);

    attachHitbox(this.obj, def.id);

    const cfg = (def.config ?? {}) as { options?: string[] };
    this.options = cfg.options ?? [];
  }

  toggle() {
    if (this.options.length > 0) this.index = (this.index + 1) % this.options.length;
    this.visual.rotation.y += Math.PI / 2;
    const mat = this.indicator.material as THREE.MeshBasicMaterial;
    mat.opacity = 0.95;
    setTimeout(() => { mat.opacity = 0.55; }, 200);
  }

  preferredEdge(): string | undefined {
    return this.options[this.index];
  }

  destroy() {
    this.obj.parent?.remove(this.obj);
  }
}
