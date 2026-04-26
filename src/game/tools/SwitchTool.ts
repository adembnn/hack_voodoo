import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";
import type { PathGraph } from "../PathGraph";
import { attachHitbox } from "./Hitbox";

export class SwitchTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;
  options: string[];
  index = 0;
  private visual: THREE.Object3D;
  private arrow: THREE.Mesh;
  private graph: PathGraph;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3, graph: PathGraph) {
    this.def = def;
    this.graph = graph;
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    this.visual = assets.get("direction_sign");
    this.visual.position.y = 0.1;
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

    const geo = new THREE.ConeGeometry(0.28, 0.85, 4);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.95 });
    this.arrow = new THREE.Mesh(geo, mat);
    this.arrow.rotation.x = -Math.PI / 2;
    this.arrow.position.y = 0.55;
    parent.add(this.arrow);

    attachHitbox(this.obj, def.id);

    // Build the option list dynamically from the current graph rather than
    // from `cfg.options` — that authored list can go stale when the user
    // adds/removes edges around the junction after creating the switch.
    // We always pull every edge currently incident on this junction, then
    // exclude any whose other end is a `spawn` (the bus arrives from there
    // so pointing back would be a no-op).
    const node = this.graph.node(this.def.nodeId ?? "");
    const incidentIds = node?.edges ?? [];
    this.options = incidentIds.filter((edgeId) => {
      const e = this.graph.edge(edgeId);
      if (!e) return false;
      const otherEnd = e.a.def.id === this.def.nodeId ? e.b : e.a;
      return otherEnd.def.kind !== "spawn";
    });
    // Last-resort fallback to authored options if graph lookup gave us
    // nothing (e.g. the node was renamed). Better to render *something*
    // than to leave the switch silently disabled.
    if (this.options.length === 0) {
      const cfg = (def.config ?? {}) as { options?: string[] };
      this.options = (cfg.options ?? []).filter((edgeId) => !!this.graph.edge(edgeId));
    }
    this.updateArrow();
  }

  toggle() {
    if (this.options.length > 0) this.index = (this.index + 1) % this.options.length;
    this.updateArrow();
  }

  preferredEdge(): string | undefined {
    return this.options[this.index];
  }

  private updateArrow() {
    const edgeId = this.options[this.index];
    if (!edgeId) return;
    const e = this.graph.edge(edgeId);
    if (!e) return;
    const fromA = e.a.def.id === this.def.nodeId;
    const tip = fromA ? e.b.pos3 : e.a.pos3;
    const offset = new THREE.Vector3().subVectors(tip, this.obj.position).setY(0).normalize();
    const yaw = Math.atan2(offset.x, offset.z);
    this.visual.rotation.y = yaw - Math.PI / 2;
    offset.multiplyScalar(0.7);
    this.arrow.position.set(this.obj.position.x + offset.x, 0.55, this.obj.position.z + offset.z);
    const target = new THREE.Vector3(tip.x, 0.55, tip.z);
    this.arrow.lookAt(target);
  }

  destroy() {
    this.obj.parent?.remove(this.obj);
    this.arrow.parent?.remove(this.arrow);
  }
}
