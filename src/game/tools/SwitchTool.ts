import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool, ToolContext } from "./Tool";
import type { ToolDef } from "../types";

export class SwitchTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  active = false;
  options: string[];

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_switch");
    this.obj.position.copy(pos);
    parent.add(this.obj);
    const cfg = (def.config ?? {}) as { options?: string[] };
    this.options = cfg.options ?? [];
  }

  toggle() {
    this.active = !this.active;
    this.obj.rotation.y = this.active ? Math.PI / 2 : 0;
  }

  onBusReachNode(bus: Bus, nodeId: string) {
    if (nodeId !== this.def.nodeId) return;
    if (this.options.length > 0) {
      bus.preferredEdge = this.options[this.active ? 1 % this.options.length : 0];
    }
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
