/**
 * CurrencyPill — small wallet widget that animates coin count-ups + pulses.
 *
 * Usage:
 *   const pill = CurrencyPill.attach(document.querySelector("#currency-pill")!);
 *   pill.setValue(GameState.currency, { animate: true });
 *   pill.flash();
 *
 * Or, when you want to "fly" coins from a screen position into the wallet:
 *   pill.shower(50, { fromX, fromY, count: 12, onArrival: () => GameState.addCurrency(50) });
 */

import { GameState } from "../game/GameState";

interface ShowerOpts {
  fromX: number;
  fromY: number;
  count?: number;
  /** Called for each coin landing in the wallet (good place to tick the value). */
  onCoinArrive?: (i: number) => void;
  onComplete?: () => void;
}

export class CurrencyPill {
  private el: HTMLElement;
  private valueEl: HTMLSpanElement;
  private displayed = 0;
  private animTimer: number | null = null;

  private constructor(el: HTMLElement) {
    this.el = el;
    this.valueEl = el.querySelector<HTMLSpanElement>(".pill-value")!;
    if (!this.valueEl) throw new Error("CurrencyPill expects a .pill-value child");
    const initial = parseInt(this.valueEl.textContent ?? "0", 10) || 0;
    this.displayed = initial;
  }

  static attach(el: HTMLElement): CurrencyPill {
    return new CurrencyPill(el);
  }

  /** Sync to GameState's current currency. */
  syncFromState(animate = true) {
    this.setValue(GameState.currency, { animate });
  }

  /** Display a specific value, optionally count-up animated from current. */
  setValue(target: number, opts: { animate?: boolean } = {}) {
    if (this.animTimer) {
      clearInterval(this.animTimer);
      this.animTimer = null;
    }
    if (!opts.animate || target === this.displayed) {
      this.displayed = target;
      this.valueEl.textContent = String(target);
      return;
    }
    const start = this.displayed;
    const delta = target - start;
    const stepCount = Math.min(20, Math.max(6, Math.abs(delta)));
    const stepMs = 24;
    let i = 0;
    this.animTimer = window.setInterval(() => {
      i++;
      const t = i / stepCount;
      const eased = 1 - Math.pow(1 - t, 3);
      this.displayed = Math.round(start + delta * eased);
      this.valueEl.textContent = String(this.displayed);
      if (i >= stepCount) {
        if (this.animTimer) {
          clearInterval(this.animTimer);
          this.animTimer = null;
        }
        this.displayed = target;
        this.valueEl.textContent = String(target);
        this.flash();
      }
    }, stepMs);
  }

  /** Add a single visual flash (also fired automatically when count-up settles). */
  flash() {
    this.el.classList.remove("is-flash");
    void this.el.offsetWidth;
    this.el.classList.add("is-flash");
    setTimeout(() => this.el.classList.remove("is-flash"), 620);
  }

  /**
   * Spawn `count` coin elements that fly from `(fromX, fromY)` toward this
   * pill. Each landing triggers `onCoinArrive(i)`. Resolves when all landed.
   */
  async shower(totalGain: number, opts: ShowerOpts): Promise<void> {
    const count = opts.count ?? Math.min(12, Math.max(3, Math.floor(totalGain / 5)));
    const perCoinValue = Math.ceil(totalGain / count);

    const rect = this.el.getBoundingClientRect();
    const targetX = rect.left + rect.width / 2;
    const targetY = rect.top + rect.height / 2;

    return new Promise((resolve) => {
      let arrived = 0;
      for (let i = 0; i < count; i++) {
        setTimeout(() => {
          this.spawnCoin(opts.fromX, opts.fromY, targetX, targetY, () => {
            arrived++;
            opts.onCoinArrive?.(perCoinValue);
            this.flash();
            if (arrived === count) {
              opts.onComplete?.();
              resolve();
            }
          });
        }, i * 50);
      }
    });
  }

  private spawnCoin(fx: number, fy: number, tx: number, ty: number, onArrive: () => void) {
    const coin = document.createElement("div");
    coin.className = "coin-fly";
    coin.style.left = `${fx - 12}px`;
    coin.style.top = `${fy - 12}px`;
    document.body.appendChild(coin);

    // Random arc — slight horizontal jitter on launch
    const peakDelta = 60 + Math.random() * 40;
    const horizJitter = (Math.random() - 0.5) * 80;
    const duration = 600 + Math.random() * 200;

    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - t, 2);
      const x = fx + (tx - fx) * e + horizJitter * (1 - t);
      // Parabolic Y
      const baseY = fy + (ty - fy) * e;
      const arc = -peakDelta * Math.sin(Math.PI * t);
      const y = baseY + arc;
      coin.style.transform = `translate(${x - fx + 12}px, ${y - fy + 12}px) scale(${0.8 + 0.4 * Math.sin(Math.PI * t)})`;
      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        coin.remove();
        onArrive();
      }
    };
    requestAnimationFrame(tick);
  }

  destroy() {
    if (this.animTimer) {
      clearInterval(this.animTimer);
      this.animTimer = null;
    }
  }
}
