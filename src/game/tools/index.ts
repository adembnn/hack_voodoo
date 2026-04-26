import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { ToolDef } from "../types";
import type { PathGraph } from "../PathGraph";
import { PortalTool } from "./PortalTool";
import { BarrierTool } from "./BarrierTool";
import { SpeedZoneTool } from "./SpeedZoneTool";
import { MagnetTool } from "./MagnetTool";
import { HoleTool } from "./HoleTool";
import { UturnTool } from "./UturnTool";
import { SwitchTool } from "./SwitchTool";
import type { Tool } from "./Tool";

export type { Tool } from "./Tool";

export function makeTool(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, graph: PathGraph): Tool | undefined {
  const pos = resolvePosition(def, graph);
  const yaw = resolveEdgeYaw(def, graph);
  switch (def.type) {
    case "portal": return new PortalTool(def, assets, parent, pos);
    case "barrier": return new BarrierTool(def, assets, parent, pos, yaw);
    case "speedZone": return new SpeedZoneTool(def, assets, parent, pos, yaw);
    case "magnet": return new MagnetTool(def, assets, parent, pos);
    case "hole": return new HoleTool(def, assets, parent, pos);
    case "uturn": return new UturnTool(def, assets, parent, edgeAnchor(def, graph) ?? pos);
    // Switch is anchored on its junction `nodeId`. resolvePosition() already
    // handles that fallback. The graph is needed to compute per-option yaws.
    case "switch": return new SwitchTool(def, parent, pos, graph);
    default: return undefined;
  }
}

/**
 * If the U-turn def references an edge with a `config.t`, place the pad at
 * that fractional point along the edge. Otherwise fall back to the default
 * edge midpoint resolved by `resolvePosition`.
 */
function edgeAnchor(def: ToolDef, graph: PathGraph): THREE.Vector3 | undefined {
  if (!def.edgeId) return undefined;
  const e = graph.edge(def.edgeId);
  if (!e) return undefined;
  const t = typeof def.config?.t === "number" ? (def.config.t as number) : 0.5;
  const u = Math.max(0, Math.min(1, t));
  const out = new THREE.Vector3().lerpVectors(e.a.pos3, e.b.pos3, u);
  return out;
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
