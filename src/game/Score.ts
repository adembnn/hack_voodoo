export interface ScoreState {
  score: number;
  combo: number;
  comboTimer: number;
  delivered: number;
  crashed: number;
}

const COMBO_WINDOW = 3.0;
const COMBO_MAX = 6;
const BASE_DELIVER = 100;
const BONUS_PER_COMBO = 50;

export class ScoreTracker {
  state: ScoreState = { score: 0, combo: 0, comboTimer: 0, delivered: 0, crashed: 0 };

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

  computeStars(par: number): number {
    if (this.state.score >= par * 1.5) return 3;
    if (this.state.score >= par) return 2;
    if (this.state.score >= par * 0.6) return 1;
    return 0;
  }
}
