import type { LevelDef } from "./types";

const MANIFEST = ["level_001", "level_002", "level_003"];
const MY_LEVELS_KEY = "pathflow.mylevels";

export interface MyLevelMeta {
  id: string;
  name: string;
  savedAt: number;
}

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
    const local = LevelLoader.loadMyLevel(id);
    if (local) {
      validate(local);
      this.cache.set(id, local);
      return local;
    }
    const res = await fetch(`./levels/${id}.json`);
    if (!res.ok) throw new Error(`Level not found: ${id}`);
    const data = (await res.json()) as LevelDef;
    validate(data);
    this.cache.set(id, data);
    return data;
  }

  static listMyLevels(): MyLevelMeta[] {
    try {
      const raw = localStorage.getItem(MY_LEVELS_KEY);
      return raw ? (JSON.parse(raw) as MyLevelMeta[]) : [];
    } catch { return []; }
  }

  static saveMyLevel(def: LevelDef, name: string) {
    const entries = LevelLoader.listMyLevels();
    const idx = entries.findIndex((e) => e.id === def.id);
    const meta: MyLevelMeta = { id: def.id, name, savedAt: Date.now() };
    if (idx >= 0) entries[idx] = meta; else entries.push(meta);
    localStorage.setItem(MY_LEVELS_KEY, JSON.stringify(entries));
    localStorage.setItem(`pathflow.mylevel.${def.id}`, JSON.stringify(def));
  }

  static loadMyLevel(id: string): LevelDef | null {
    try {
      const raw = localStorage.getItem(`pathflow.mylevel.${id}`);
      return raw ? (JSON.parse(raw) as LevelDef) : null;
    } catch { return null; }
  }

  static deleteMyLevel(id: string) {
    const entries = LevelLoader.listMyLevels().filter((e) => e.id !== id);
    localStorage.setItem(MY_LEVELS_KEY, JSON.stringify(entries));
    localStorage.removeItem(`pathflow.mylevel.${id}`);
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
