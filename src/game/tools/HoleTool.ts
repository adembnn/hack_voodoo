import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool, ToolContext } from "./Tool";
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

  onBusReachNode(bus: Bus, nodeId: string, ctx: ToolContext) {
    if (nodeId === this.def.nodeId) {
      bus.state = "crashed";
      ctx.onCrash(bus);
    }
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
