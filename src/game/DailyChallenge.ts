/**
 * Daily Challenge — picks a deterministic level for today + persists streak.
 *
 * Single source of truth for "today's challenge" identity. The picked level
 * is stable for the whole calendar day in the player's local timezone. Two
 * players opening the app on the same day get the same level; the same
 * player reopening across days gets a new one.
 *
 * Streak persistence lives in `GameState.daily`. We expose simple helpers:
 *   getToday()        → { dateStr, levelId, cleared, streak }
 *   markCompleted()   → updates streak, returns the new streak object
 */

import { GameState } from "./GameState";
import { LevelLoader } from "./LevelLoader";

export interface TodayChallenge {
  dateStr: string;          // YYYY-MM-DD (local)
  levelId: string;          // deterministic pick from public levels
  cleared: boolean;         // already completed today?
  streak: number;           // current consecutive-day streak
  bestStreak: number;
}

export const DailyChallenge = {
  /** Returns today's local date as YYYY-MM-DD. */
  todayStr(): string {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  },

  /**
   * Compute today's challenge. Reads the public level catalog through
   * LevelLoader; level pick is `hash(dateStr) mod count`.
   */
  getToday(loader = new LevelLoader()): TodayChallenge {
    const dateStr = this.todayStr();
    const ids = loader.list();
    const pickIdx = ids.length > 0 ? hashStr(dateStr) % ids.length : 0;
    const levelId = ids[pickIdx] ?? "level_001";
    const cleared = GameState.isDailyClearedOn(dateStr);
    const streak = GameState.effectiveStreak(dateStr);
    const bestStreak = GameState.getDaily().bestStreak;
    return { dateStr, levelId, cleared, streak, bestStreak };
  },

  /**
   * Marks today's challenge as completed. Idempotent within a single day.
   * Returns the new daily snapshot.
   */
  markCompleted(): TodayChallenge {
    const dateStr = this.todayStr();
    GameState.recordDailyClear(dateStr);
    return this.getToday();
  },

  /**
   * Whether the given levelId completion at a given datetime should also
   * count as a daily clear. Useful for `GameScene.endLevel()` to opportunistically
   * detect and reward daily wins. The caller passes the levelId they completed.
   */
  isTodayLevel(levelId: string): boolean {
    return this.getToday().levelId === levelId;
  },
};

/** Tiny stable string hash → 31-bit unsigned. */
function hashStr(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h >>> 0;
}
