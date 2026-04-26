import type { PathGraph } from "./PathGraph";

export interface PathContext {
  switchOverrides: Map<string, string>;
  blocked: Set<string>;
  exits: Set<string>;
}

export class Pathfinder {
  static nextEdge(graph: PathGraph, atNodeId: string, comingFromEdge: string | undefined, ctx: PathContext): string | undefined {
    const node = graph.node(atNodeId);
    if (!node) return undefined;

    // Sign/switch overrides are independent of barriers: apply before the blocked filter.
    // The bus will enter the edge and applyBarrierStop will handle stopping it if needed.
    const override = ctx.switchOverrides.get(atNodeId);
    if (override && override !== comingFromEdge && node.edges.includes(override)) return override;

    const candidates = node.edges.filter((e) => e !== comingFromEdge && !ctx.blocked.has(e));
    if (candidates.length === 0) return undefined;

    if (ctx.exits.has(atNodeId)) return undefined;

    let best: string | undefined;
    let bestLen = Infinity;
    for (const eid of candidates) {
      const len = Pathfinder.distanceToExit(graph, eid, atNodeId, ctx);
      if (len < bestLen) {
        bestLen = len;
        best = eid;
      }
    }
    return best ?? candidates[0];
  }

  static distanceToExit(graph: PathGraph, viaEdge: string, fromNodeId: string, ctx: PathContext): number {
    const e = graph.edge(viaEdge);
    if (!e) return Infinity;
    const start = e.a.def.id === fromNodeId ? e.b.def.id : e.a.def.id;

    const dist = new Map<string, number>();
    dist.set(start, e.length);
    const queue: string[] = [start];
    while (queue.length > 0) {
      queue.sort((a, b) => (dist.get(a) ?? Infinity) - (dist.get(b) ?? Infinity));
      const u = queue.shift()!;
      if (ctx.exits.has(u)) return dist.get(u) ?? Infinity;
      const node = graph.node(u);
      if (!node) continue;
      const du = dist.get(u) ?? Infinity;
      for (const eid of node.edges) {
        if (ctx.blocked.has(eid)) continue;
        const edge = graph.edge(eid);
        if (!edge) continue;
        const v = edge.a.def.id === u ? edge.b.def.id : edge.a.def.id;
        const ndu = du + edge.length;
        if (ndu < (dist.get(v) ?? Infinity)) {
          dist.set(v, ndu);
          if (!queue.includes(v)) queue.push(v);
        }
      }
    }
    return Infinity;
  }

  static simulateFlow(graph: PathGraph, spawnNodeId: string, startEdge: string, ctx: PathContext, maxHops = 64): { edge: string; fromA: boolean }[] {
    const out: { edge: string; fromA: boolean }[] = [];
    const seen = new Set<string>();
    let curEdge = startEdge;
    let curNode = spawnNodeId;
    for (let i = 0; i < maxHops; i++) {
      const e = graph.edge(curEdge);
      if (!e) break;
      const fromA = e.a.def.id === curNode;
      out.push({ edge: curEdge, fromA });
      const next = fromA ? e.b.def.id : e.a.def.id;
      if (ctx.exits.has(next)) break;
      const key = `${curEdge}:${next}`;
      if (seen.has(key)) break;
      seen.add(key);
      const nextEdge = Pathfinder.nextEdge(graph, next, curEdge, ctx);
      if (!nextEdge) break;
      curEdge = nextEdge;
      curNode = next;
    }
    return out;
  }
}
