import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { ToolDef } from "../types";
import type { PathGraph } from "../PathGraph";
import { SwitchTool } from "./SwitchTool";
import { StoplightTool } from "./StoplightTool";
import { DirectionSignTool } from "./DirectionSignTool";
import { PortalTool } from "./PortalTool";
import { BarrierTool } from "./BarrierTool";
import { SpeedZoneTool } from "./SpeedZoneTool";
import { MagnetTool } from "./MagnetTool";
import { HoleTool } from "./HoleTool";
import type { Tool } from "./Tool";

export type { Tool } from "./Tool";

export function makeTool(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, graph: PathGraph): Tool | undefined {
  const pos = resolvePosition(def, graph);
  const yaw = resolveEdgeYaw(def, graph);
  switch (def.type) {
    case "switch": return new SwitchTool(def, assets, parent, pos, graph);
    case "stoplight": return new StoplightTool(def, assets, parent, pos, yaw);
    case "directionSign": return new DirectionSignTool(def, assets, parent, pos);
    case "portal": return new PortalTool(def, assets, parent, pos);
    case "barrier": return new BarrierTool(def, assets, parent, pos, yaw);
    case "speedZone": return new SpeedZoneTool(def, assets, parent, pos, yaw);
    case "magnet": return new MagnetTool(def, assets, parent, pos);
    case "hole": return new HoleTool(def, assets, parent, pos);
    default: return undefined;
  }
}

function resolveEdgeYaw(def: ToolDef, graph: PathGraph): number {
  if (!def.edgeId) return 0;
  const e = graph.edge(def.edgeId);
  if (!e) return 0;
  const dx = e.b.pos3.x - e.a.pos3.x;
  const dz = e.b.pos3.z - e.a.pos3.z;
  return Math.atan2(dx, dz);
}

function resolvePosition(def: ToolDef, graph: PathGraph): THREE.Vector3 {
  if (def.pos) return new THREE.Vector3(def.pos.x, 0, def.pos.y);
  if (def.nodeId) {
    const n = graph.node(def.nodeId);
    if (n) return n.pos3.clone();
  }
  if (def.edgeId) {
    const e = graph.edge(def.edgeId);
    if (e) return new THREE.Vector3().addVectors(e.a.pos3, e.b.pos3).multiplyScalar(0.5);
  }
  return new THREE.Vector3();
}
