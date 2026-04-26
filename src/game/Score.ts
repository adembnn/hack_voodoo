export interface ScoreState {
  score: number;
  combo: number;
  comboTimer: number;
  delivered: number;
  crashed: number;
  /** Total stickmen pickups spawned by stations during the run. */
  totalSpawned: number;
}

const COMBO_WINDOW = 3.0;
const COMBO_MAX = 6;
const BASE_DELIVER = 100;
const BONUS_PER_COMBO = 50;

export class ScoreTracker {
  state: ScoreState = {
    score: 0,
    combo: 0,
    comboTimer: 0,
    delivered: 0,
    crashed: 0,
    totalSpawned: 0,
  };

  update(dt: number) {
    if (this.state.comboTimer > 0) {
      this.state.comboTimer = Math.max(0, this.state.comboTimer - dt);
      if (this.state.comboTimer === 0) this.state.combo = 0;
    }
  }

  delivery(): number {
    this.state.delivered++;
    this.state.combo = Math.min(COMBO_MAX, this.state.combo + 1);
    this.state.comboTimer = COMBO_WINDOW;
    const gain = BASE_DELIVER + (this.state.combo - 1) * BONUS_PER_COMBO;
    this.state.score += gain;
    return gain;
  }

  crash() {
    this.state.crashed++;
    this.state.combo = 0;
    this.state.comboTimer = 0;
    this.state.score = Math.max(0, this.state.score - 50);
  }

  /** Called whenever a station emits a new stickman pickup. */
  pickupSpawned() {
    this.state.totalSpawned++;
  }

  /** Ratio in [0, 1] of stickmen recovered (delivered) vs. spawned. */
  recoveryRatio(): number {
    if (this.state.totalSpawned === 0) return 1;
    return Math.min(1, this.state.delivered / this.state.totalSpawned);
  }

  /**
   * Stars are awarded based on % of stickmen recovered:
   *  - 100%       → 3
   *  - 80%–<100%  → 2
   *  - 50%–<80%   → 1
   *  - < 50%      → 0
   * If no pickups spawned at all (edge case), award full stars.
   */
  computeStars(): number {
    const r = this.recoveryRatio();
    if (r >= 1)    return 3;
    if (r >= 0.8)  return 2;
    if (r >= 0.5)  return 1;
    return 0;
  }
}
