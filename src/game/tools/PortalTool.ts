import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool, ToolContext } from "./Tool";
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

  onBusReachNode(bus: Bus, nodeId: string, ctx: ToolContext) {
    if (nodeId !== this.def.nodeId || !this.pairId) return;
    const partner = ctx.parent.userData.tools?.get(this.pairId) as PortalTool | undefined;
    if (!partner || !partner.def.nodeId) return;
    const target = ctx.graph.node(partner.def.nodeId);
    if (!target) return;
    const out = target.edges.find((e) => e !== bus.edgeId) ?? target.edges[0];
    if (!out) return;
    const e = ctx.graph.edge(out);
    if (!e) return;
    bus.enterEdge(out, e.a.def.id === target.def.id);
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
