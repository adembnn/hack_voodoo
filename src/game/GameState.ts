const SAVE_KEY = "pathflow.save.v1";

export interface LevelProgress {
  cleared: boolean;
  bestScore: number;
  bestStars: number;
}

interface SaveData {
  currency: number;
  unlocks: Record<string, boolean>;
  levels: Record<string, LevelProgress>;
  settings: { sfx: number; music: number; haptics: boolean };
}

const DEFAULT: SaveData = {
  currency: 0,
  unlocks: {},
  levels: {},
  settings: { sfx: 1, music: 0.6, haptics: true },
};

class GameStateClass {
  private data: SaveData = structuredClone(DEFAULT);

  load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      this.data = { ...DEFAULT, ...parsed, settings: { ...DEFAULT.settings, ...(parsed.settings ?? {}) } };
    } catch (e) {
      console.warn("Save load failed", e);
    }
  }

  save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch (e) {
      console.warn("Save failed", e);
    }
  }

  get currency() { return this.data.currency; }
  addCurrency(n: number) { this.data.currency = Math.max(0, this.data.currency + n); this.save(); }
  spend(n: number): boolean {
    if (this.data.currency < n) return false;
    this.data.currency -= n;
    this.save();
    return true;
  }

  isUnlocked(key: string) { return !!this.data.unlocks[key]; }
  unlock(key: string) { this.data.unlocks[key] = true; this.save(); }

  getLevel(id: string): LevelProgress {
    return this.data.levels[id] ?? { cleared: false, bestScore: 0, bestStars: 0 };
  }
  recordLevel(id: string, score: number, stars: number) {
    const prev = this.getLevel(id);
    this.data.levels[id] = {
      cleared: true,
      bestScore: Math.max(prev.bestScore, score),
      bestStars: Math.max(prev.bestStars, stars),
    };
    this.save();
  }

  isLevelUnlocked(levelId: string, levelOrder: string[]): boolean {
    const idx = levelOrder.indexOf(levelId);
    if (idx <= 0) return true;
    const prev = levelOrder[idx - 1];
    return this.getLevel(prev).cleared;
  }

  getSettings() { return this.data.settings; }
  setSetting<K extends keyof SaveData["settings"]>(key: K, value: SaveData["settings"][K]) {
    this.data.settings[key] = value;
    this.save();
  }

  reset() {
    this.data = structuredClone(DEFAULT);
    this.save();
  }
}

export const GameState = new GameStateClass();
