import type { LevelDef } from "./types";

const MANIFEST = ["level_001", "level_002", "level_003"];

export class LevelLoader {
  private cache = new Map<string, LevelDef>();

  list(): string[] { return [...MANIFEST]; }

  async load(id: string): Promise<LevelDef> {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const session = sessionStorage.getItem(`pathflow.editor.${id}`);
    if (session) {
      const data = JSON.parse(session) as LevelDef;
      validate(data);
      this.cache.set(id, data);
      return data;
    }
    const res = await fetch(`./levels/${id}.json`);
    if (!res.ok) throw new Error(`Level not found: ${id}`);
    const data = (await res.json()) as LevelDef;
    validate(data);
    this.cache.set(id, data);
    return data;
  }
}

function validate(level: LevelDef) {
  if (!level.id || !level.nodes?.length || !level.edges?.length) {
    throw new Error(`Invalid level: ${level.id ?? "unknown"}`);
  }
  const ids = new Set(level.nodes.map((n) => n.id));
  for (const e of level.edges) {
    if (!ids.has(e.a) || !ids.has(e.b)) {
      throw new Error(`Edge ${e.id} references unknown node`);
    }
  }
}
