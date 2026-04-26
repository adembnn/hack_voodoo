const SAVE_KEY = "pathflow.save.v1";

export interface LevelProgress {
  cleared: boolean;
  bestScore: number;
  bestStars: number;
}

export interface DailyData {
  /** Last date (YYYY-MM-DD) on which the player cleared the daily challenge. */
  lastClearedDate: string;
  /** Number of consecutive days the daily was cleared up to and including `lastClearedDate`. */
  streak: number;
  /** Best streak ever reached. */
  bestStreak: number;
}

export interface DailyRewardsData {
  /** Last date (YYYY-MM-DD) on which the player claimed a login reward. */
  lastClaimDate: string;
  /**
   * Current position in the 7-day login calendar (1..7). Represents the day
   * the player will claim **next** (or that they just claimed today). Wraps
   * back to 1 after Day 7 is claimed, and resets to 1 if the player misses
   * a day.
   */
  currentDay: number;
}

export interface LivesData {
  /** Current life count (clamped 0..MAX_LIVES). Spent by Last Chance only. */
  count: number;
  /** Remaining ms of *active session play* until the next life refills. 0 = full. */
  nextRefillRemainingMs: number;
  /** Epoch ms when an "infinite hearts" bundle expires (0 = none). */
  infiniteUntil: number;
}

interface SaveData {
  currency: number;
  unlocks: Record<string, boolean>;
  levels: Record<string, LevelProgress>;
  daily: DailyData;
  dailyRewards: DailyRewardsData;
  lives: LivesData;
  notifications: boolean;
  settings: { sfx: number; music: number; haptics: boolean };
}

export const MAX_LIVES = 4;
/**
 * Hearts now refill purely based on **active session play time** (the player
 * must actually be on the site with the tab visible). One heart every 60 min
 * of cumulative active time. Wall-clock time elapsed while the tab is hidden
 * or while the user is offline does NOT count — see `tickActiveLives()`.
 */
export const LIFE_REFILL_MS = 60 * 60 * 1000; // 1 hour of active play per life

const DEFAULT: SaveData = {
  currency: 500,
  unlocks: {},
  levels: {},
  daily: { lastClearedDate: "", streak: 0, bestStreak: 0 },
  dailyRewards: { lastClaimDate: "", currentDay: 1 },
  lives: { count: MAX_LIVES, nextRefillRemainingMs: 0, infiniteUntil: 0 },
  notifications: true,
  settings: { sfx: 1, music: 0.6, haptics: true },
};

class GameStateClass {
  private data: SaveData = structuredClone(DEFAULT);

  load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      // Backward compat: older saves shipped `nextRefillAt` (epoch ms).
      // Translate it to the new active-time remaining counter so existing
      // players don't suddenly find themselves with broken life timers.
      const rawLives = (parsed.lives ?? {}) as Partial<LivesData> & { nextRefillAt?: number };
      const lives: LivesData = {
        count: typeof rawLives.count === "number" ? rawLives.count : DEFAULT.lives.count,
        nextRefillRemainingMs:
          typeof rawLives.nextRefillRemainingMs === "number"
            ? rawLives.nextRefillRemainingMs
            : (rawLives.count != null && rawLives.count < MAX_LIVES ? LIFE_REFILL_MS : 0),
        infiniteUntil: rawLives.infiniteUntil ?? 0,
      };
      this.data = {
        ...DEFAULT,
        ...parsed,
        settings:      { ...DEFAULT.settings,      ...(parsed.settings ?? {}) },
        daily:         { ...DEFAULT.daily,         ...(parsed.daily ?? {}) },
        dailyRewards:  { ...DEFAULT.dailyRewards,  ...(parsed.dailyRewards ?? {}) },
        lives,
      };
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

  /**
   * A level is unlocked when the player has earned **at least 2 stars** on the
   * previous level in `levelOrder`. The first level is always unlocked.
   * Levels not present in `levelOrder` are also treated as unlocked (custom /
   * user-made levels live in their own sandbox).
   */
  isLevelUnlocked(levelId: string, levelOrder: string[]): boolean {
    if (!levelOrder || levelOrder.length === 0) return true;
    const idx = levelOrder.indexOf(levelId);
    if (idx <= 0) return true;
    const prevId = levelOrder[idx - 1];
    const prev = this.getLevel(prevId);
    return prev.bestStars >= 2;
  }

  /** Daily challenge persistence. Dates passed as YYYY-MM-DD. */
  getDaily(): DailyData { return { ...this.data.daily }; }
  isDailyClearedOn(dateStr: string): boolean { return this.data.daily.lastClearedDate === dateStr; }

  /**
   * Records a daily-challenge clear. If `dateStr` is the day after `lastClearedDate`
   * the streak increments; if there's a gap of >=1 day, it resets to 1.
   * Returns the resulting streak and whether it was a fresh clear.
   */
  recordDailyClear(dateStr: string): { streak: number; bestStreak: number; freshClear: boolean } {
    const d = this.data.daily;
    if (d.lastClearedDate === dateStr) {
      return { streak: d.streak, bestStreak: d.bestStreak, freshClear: false };
    }
    const consecutive = isPreviousDay(d.lastClearedDate, dateStr);
    d.streak = consecutive ? d.streak + 1 : 1;
    d.lastClearedDate = dateStr;
    d.bestStreak = Math.max(d.bestStreak, d.streak);
    this.save();
    return { streak: d.streak, bestStreak: d.bestStreak, freshClear: true };
  }

  /** If the player misses a day, expose this so the UI can show streak=0. */
  effectiveStreak(todayStr: string): number {
    const d = this.data.daily;
    if (!d.lastClearedDate) return 0;
    if (d.lastClearedDate === todayStr) return d.streak;
    if (isPreviousDay(d.lastClearedDate, todayStr)) return d.streak;
    return 0;
  }

  // ============================================================
  //                    DAILY LOGIN REWARDS
  // ============================================================
  /**
   * 7-day login calendar — returns the current persisted state. The actual
   * reward amounts and "claimable today" logic live in `DailyRewards.ts`,
   * which calls into the helpers below.
   */
  getDailyRewards(): DailyRewardsData { return { ...this.data.dailyRewards }; }

  /** Whether the player can claim a login reward today (last claim was on a different date). */
  isDailyRewardClaimable(todayStr: string): boolean {
    return this.data.dailyRewards.lastClaimDate !== todayStr;
  }

  /**
   * Resolves which slot (1..7) the player should claim today, applying the
   * "miss a day → reset to Day 1" rule without mutating state. Used to render
   * the modal accurately *before* the player taps Claim.
   */
  pendingDailyRewardDay(todayStr: string): number {
    const d = this.data.dailyRewards;
    if (d.lastClaimDate === todayStr) return d.currentDay;        // already claimed today
    if (!d.lastClaimDate) return 1;                                // first ever claim
    if (isPreviousDay(d.lastClaimDate, todayStr)) return d.currentDay; // streak continues
    return 1;                                                      // missed at least one day
  }

  /**
   * Claims today's login reward. Idempotent within a single day: if the player
   * already claimed today, returns the same `{ day, alreadyClaimed: true }`.
   * Advances `currentDay` (1→2…7→1) and stamps `lastClaimDate`.
   */
  claimDailyReward(todayStr: string): { day: number; alreadyClaimed: boolean } {
    const d = this.data.dailyRewards;
    if (d.lastClaimDate === todayStr) {
      return { day: d.currentDay, alreadyClaimed: true };
    }
    const day = this.pendingDailyRewardDay(todayStr);
    d.currentDay = day === 7 ? 1 : day + 1;
    d.lastClaimDate = todayStr;
    this.save();
    return { day, alreadyClaimed: false };
  }

  getSettings() { return this.data.settings; }
  setSetting<K extends keyof SaveData["settings"]>(key: K, value: SaveData["settings"][K]) {
    this.data.settings[key] = value;
    this.save();
  }

  getNotifications(): boolean { return this.data.notifications; }
  setNotifications(on: boolean) { this.data.notifications = on; this.save(); }

  // ============================================================
  //                          LIVES
  // ============================================================
  /**
   * Active-session life regeneration. The lives counter advances only via
   * `tickActiveLives()`, which is driven by `SessionTimer` from `main.ts`
   * and only ticks while the tab is visible. There is NO wall-clock refill.
   */
  getLives(): { count: number; isInfinite: boolean; nextInMs: number; max: number } {
    const d = this.data.lives;
    const isInfinite = d.infiniteUntil > Date.now();
    const nextInMs = isInfinite ? 0 : Math.max(0, d.nextRefillRemainingMs);
    return { count: isInfinite ? MAX_LIVES : d.count, isInfinite, nextInMs, max: MAX_LIVES };
  }

  /** Consume one life; returns true on success, false if no life available. */
  consumeLife(): boolean {
    const d = this.data.lives;
    if (d.infiniteUntil > Date.now()) return true; // free play
    if (d.count <= 0) return false;
    d.count -= 1;
    // If we just dropped below max and no countdown is running, kick one off.
    if (d.count < MAX_LIVES && d.nextRefillRemainingMs <= 0) {
      d.nextRefillRemainingMs = LIFE_REFILL_MS;
    }
    this.save();
    return true;
  }

  /** Add `n` lives (capped at MAX_LIVES). Bundle purchases call this. */
  addLives(n: number) {
    this.data.lives.count = Math.min(MAX_LIVES, this.data.lives.count + n);
    if (this.data.lives.count >= MAX_LIVES) this.data.lives.nextRefillRemainingMs = 0;
    this.save();
  }

  /** Activate "infinite hearts" for `durationMs`. Stacks if already active. */
  enableInfiniteHearts(durationMs: number) {
    const now = Date.now();
    const base = Math.max(now, this.data.lives.infiniteUntil);
    this.data.lives.infiniteUntil = base + durationMs;
    this.save();
  }

  /**
   * Drains `dtMs` from the active-time refill counter; rolls over multiple
   * lives if `dtMs` is unusually large. Should be called from a single
   * source (`SessionTimer`) every few hundred ms while the page is visible.
   * Persisting only when something actually changes keeps localStorage churn
   * minimal.
   */
  tickActiveLives(dtMs: number) {
    const d = this.data.lives;
    if (d.count >= MAX_LIVES) {
      if (d.nextRefillRemainingMs !== 0) {
        d.nextRefillRemainingMs = 0;
        this.save();
      }
      return;
    }
    let remaining = d.nextRefillRemainingMs;
    if (remaining <= 0) remaining = LIFE_REFILL_MS;
    let dirty = false;
    let dt = Math.max(0, dtMs);
    while (d.count < MAX_LIVES && dt > 0) {
      if (dt >= remaining) {
        dt -= remaining;
        d.count += 1;
        dirty = true;
        remaining = d.count >= MAX_LIVES ? 0 : LIFE_REFILL_MS;
      } else {
        remaining -= dt;
        dt = 0;
        dirty = true;
      }
    }
    d.nextRefillRemainingMs = remaining;
    // Save sparingly — only when something visible changed (count++ or every
    // ~5 seconds of countdown progress to capture across reloads).
    if (dirty) {
      // Coalesce the high-frequency "remaining drained" updates: we only
      // hit disk when crossed a 5s boundary, or when count changed.
      if ((Math.floor(remaining / 5000)) !== (Math.floor((remaining + dtMs) / 5000))) {
        this.save();
      }
    }
  }

  reset() {
    this.data = structuredClone(DEFAULT);
    this.save();
  }
}

export const GameState = new GameStateClass();

function isPreviousDay(prev: string, current: string): boolean {
  if (!prev || !current) return false;
  const pd = new Date(prev + "T00:00:00Z").getTime();
  const cd = new Date(current + "T00:00:00Z").getTime();
  if (Number.isNaN(pd) || Number.isNaN(cd)) return false;
  const diff = cd - pd;
  return diff > 0 && diff <= 24 * 3600 * 1000 + 1000;
}
