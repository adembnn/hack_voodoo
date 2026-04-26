/**
 * DailyRewards — 7-day login calendar.
 *
 * Pure-coin rewards for opening the app on N consecutive days. Independent
 * from `DailyChallenge` (which is about clearing a daily *level*) — this
 * one only requires that the player tap the 🎁 icon and hit Claim.
 *
 * Single source of truth for the schedule + status. The DOM lives in
 * `MainMenuScene` and the persisted state lives in `GameState.dailyRewards`.
 */

import { GameState } from "./GameState";

export type RewardType = "coins" | "heart";

export interface RewardDef {
  /** What kind of resource this slot grants. */
  type: RewardType;
  /** Coins (when `type === "coins"`) or hearts count (when `type === "heart"`). */
  amount: number;
  /**
   * When true, the day's reward is shown to the player even before they reach
   * that slot (acts as a teaser). When false, the slot is rendered as "?".
   * The current day and the just-claimed day are always revealed regardless
   * of this flag.
   */
  preview?: boolean;
}

/**
 * 7-day login calendar. Index 0 = Day 1, index 6 = Day 7. Day 7 is a jackpot
 * to incentivise completing the full week. Tweak freely — UI auto-adapts.
 *
 * `preview: true` reveals the reward in the UI ahead of time so the player
 * knows what to look forward to. By default Days 2 and 3 are previewed
 * (heart + 5000 coins) to set up the next two days, while later days stay
 * mysterious.
 */
export const REWARDS: readonly RewardDef[] = [
  { type: "coins", amount: 1000 },                  // Day 1
  { type: "heart", amount: 1, preview: true },      // Day 2 — life refill
  { type: "coins", amount: 5000, preview: true },   // Day 3 — big coin drop
  { type: "coins", amount: 2500 },                  // Day 4
  { type: "coins", amount: 3000 },                  // Day 5
  { type: "coins", amount: 4000 },                  // Day 6
  { type: "coins", amount: 7500 },                  // Day 7 — jackpot
];

export interface DailyRewardsStatus {
  /** Typed reward definition for each of the 7 days (always length 7). */
  rewards: readonly RewardDef[];
  /** The day slot (1..7) the player is on right now (claimed today, or pending). */
  currentDay: number;
  /** True when there is a reward to claim today. */
  claimable: boolean;
  /** True when the player has already claimed today. */
  alreadyClaimedToday: boolean;
}

export interface ClaimResult {
  /** The day slot (1..7) that was just claimed. */
  day: number;
  /** The reward definition that was just granted. */
  reward: RewardDef;
  /** Whether this call actually granted the reward (false = idempotent no-op). */
  granted: boolean;
}

export const DailyRewards = {
  /** Returns today's local date as YYYY-MM-DD. */
  todayStr(): string {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  },

  /**
   * Snapshot of the current calendar state. Safe to call repeatedly — does
   * not mutate persistence.
   */
  getStatus(): DailyRewardsStatus {
    const today = this.todayStr();
    const claimable = GameState.isDailyRewardClaimable(today);
    const persisted = GameState.getDailyRewards();
    // When claimable, the slot to highlight is the *pending* one (which
    // factors in the "missed a day → reset to 1" rule). When already
    // claimed, show the slot the player just claimed (`persisted.currentDay`
    // is the *next* slot, so subtract one with wrap-around).
    let currentDay: number;
    if (claimable) {
      currentDay = GameState.pendingDailyRewardDay(today);
    } else {
      // currentDay holds the NEXT slot post-claim, so the slot just claimed
      // is currentDay - 1, wrapping 1 → 7.
      currentDay = persisted.currentDay === 1 ? 7 : persisted.currentDay - 1;
    }
    return {
      rewards: REWARDS,
      currentDay,
      claimable,
      alreadyClaimedToday: !claimable,
    };
  },

  /**
   * Claim today's reward. Idempotent within a single day: claiming twice
   * returns `granted: false` the second time. Hearts route through
   * `GameState.addLives()` so they obey the MAX_LIVES cap.
   */
  claim(): ClaimResult {
    const today = this.todayStr();
    const before = GameState.claimDailyReward(today);
    const reward = REWARDS[before.day - 1] ?? { type: "coins", amount: 0 };
    if (before.alreadyClaimed) {
      return { day: before.day, reward, granted: false };
    }
    if (reward.type === "coins" && reward.amount > 0) {
      GameState.addCurrency(reward.amount);
    } else if (reward.type === "heart" && reward.amount > 0) {
      GameState.addLives(reward.amount);
    }
    return { day: before.day, reward, granted: true };
  },
};
