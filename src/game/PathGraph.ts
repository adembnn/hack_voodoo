import * as THREE from "three";
import type { LevelDef, NodeDef, EdgeDef, Vec2 } from "./types";

export interface RuntimeNode {
  def: NodeDef;
  pos3: THREE.Vector3;
  edges: string[];
}

export interface RuntimeEdge {
  def: EdgeDef;
  a: RuntimeNode;
  b: RuntimeNode;
  length: number;
  /**
   * True when the level routing can have buses traverse this edge in both
   * directions (a→b AND b→a). Set by GameScene after a static reachability
   * pass from every spawn (see `computeBidirectionalEdges`). When set, the
   * road is drawn as two parallel lanes and buses are offset onto their
   * right-hand lane so opposite-direction traffic doesn't collide head-on.
   */
  bidirectional?: boolean;
}

export class PathGraph {
  nodes = new Map<string, RuntimeNode>();
  edges = new Map<string, RuntimeEdge>();

  static fromLevel(level: LevelDef): PathGraph {
    const g = new PathGraph();
    for (const n of level.nodes) {
      g.nodes.set(n.id, { def: n, pos3: vec2to3(n.pos), edges: [] });
    }
    for (const e of level.edges) {
      const a = g.nodes.get(e.a);
      const b = g.nodes.get(e.b);
      if (!a || !b) continue;
      const length = a.pos3.distanceTo(b.pos3);
      g.edges.set(e.id, { def: e, a, b, length });
      a.edges.push(e.id);
      b.edges.push(e.id);
    }
    return g;
  }

  edge(id: string): RuntimeEdge | undefined { return this.edges.get(id); }
  node(id: string): RuntimeNode | undefined { return this.nodes.get(id); }

  pointOnEdge(edgeId: string, t: number, fromA = true): THREE.Vector3 {
    const e = this.edges.get(edgeId);
    if (!e) return new THREE.Vector3();
    const u = THREE.MathUtils.clamp(t, 0, 1);
    const out = new THREE.Vector3();
    const start = fromA ? e.a.pos3 : e.b.pos3;
    const end = fromA ? e.b.pos3 : e.a.pos3;
    out.lerpVectors(start, end, u);
    return out;
  }

  edgeDirection(edgeId: string, fromA = true): THREE.Vector3 {
    const e = this.edges.get(edgeId);
    if (!e) return new THREE.Vector3(1, 0, 0);
    const dir = new THREE.Vector3().subVectors(fromA ? e.b.pos3 : e.a.pos3, fromA ? e.a.pos3 : e.b.pos3);
    return dir.normalize();
  }

  pickNextEdge(currentEdge: string, atNode: string, preferred?: string): string | undefined {
    const node = this.nodes.get(atNode);
    if (!node) return undefined;
    const candidates = node.edges.filter((id) => id !== currentEdge);
    if (preferred && candidates.includes(preferred)) return preferred;
    return candidates[0];
  }
}

function vec2to3(v: Vec2): THREE.Vector3 {
  return new THREE.Vector3(v.x, 0, v.y);
}
