import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

export class DirectionSignTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  preferredEdge?: string;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_direction");
    this.obj.position.copy(pos);
    parent.add(this.obj);
    const cfg = (def.config ?? {}) as { preferredEdge?: string };
    this.preferredEdge = cfg.preferredEdge;
  }

  toggle() {
    const cfg = (this.def.config ?? {}) as { options?: string[] };
    if (!cfg.options || cfg.options.length === 0) return;
    const idx = cfg.options.indexOf(this.preferredEdge ?? "");
    const next = (idx + 1) % cfg.options.length;
    this.preferredEdge = cfg.options[next];
    this.obj.rotation.y += Math.PI / 2;
  }

  onBusReachNode(bus: Bus, nodeId: string) {
    if (nodeId !== this.def.nodeId) return;
    if (this.preferredEdge) bus.preferredEdge = this.preferredEdge;
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
