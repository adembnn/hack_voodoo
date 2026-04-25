import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool, ToolContext } from "./Tool";
import type { ToolDef } from "../types";

export class BarrierTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  raised = false;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_barrier");
    this.obj.position.copy(pos);
    parent.add(this.obj);
  }

  toggle() {
    this.raised = !this.raised;
    this.obj.rotation.z = this.raised ? -Math.PI / 2.2 : 0;
  }

  onBusEnterEdge(bus: Bus, ctx: ToolContext) {
    if (this.raised) return;
    if (this.def.edgeId !== bus.edgeId) return;
    bus.state = "crashed";
    ctx.onCrash(bus);
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
