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

    this.visual = assets.get("tool_switch");
    this.visual.position.y = 0.1;
    this.obj.add(this.visual);

    const geo = new THREE.ConeGeometry(0.28, 0.85, 4);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.95 });
    this.arrow = new THREE.Mesh(geo, mat);
    this.arrow.rotation.x = -Math.PI / 2;
    this.arrow.position.y = 0.55;
    parent.add(this.arrow);

    attachHitbox(this.obj, def.id);

    const cfg = (def.config ?? {}) as { options?: string[] };
    this.options = cfg.options ?? [];
    this.updateArrow();
  }

  toggle() {
    if (this.options.length > 0) this.index = (this.index + 1) % this.options.length;
    this.visual.rotation.y += Math.PI / 2;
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
    const offset = new THREE.Vector3().subVectors(tip, this.obj.position).setY(0).normalize().multiplyScalar(0.7);
    this.arrow.position.set(this.obj.position.x + offset.x, 0.55, this.obj.position.z + offset.z);
    const target = new THREE.Vector3(tip.x, 0.55, tip.z);
    this.arrow.lookAt(target);
  }

  destroy() {
    this.obj.parent?.remove(this.obj);
    this.arrow.parent?.remove(this.arrow);
  }
}
