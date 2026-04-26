/**
 * EndOfLevelModal — animated outcome modal for both win and game-over states.
 *
 * Win sequence (≈ 1.6 s):
 *   200 ms  modal slides in
 *   320 ms  star 1 pops with chime
 *   460 ms  star 2 pops
 *   600 ms  star 3 pops (when earned)
 *   720 ms  score tick-up begins (≈ 600 ms)
 *  1100 ms  coin shower starts, coins land in wallet pill
 *  1500 ms  NEXT ▶ button bouncy idle activates
 *
 * Game-over sequence (≈ 150 ms):
 *   modal in, RETRY button under thumb is the only highlighted action.
 */

import { CurrencyPill } from "./CurrencyPill";
import { clickSound } from "./microPress";

export interface EOLContext {
  uiRoot: HTMLElement;
  /** Target pill the coin shower flies toward (e.g. a tiny wallet on the HUD). */
  walletPill?: HTMLElement | null;
  /** Optional callback to bump GameState.currency as coins land. */
  onCoinLanded?: (amount: number) => void;
}

export interface WinPayload {
  kind: "win";
  score: number;
  delivered: number;
  stars: number;
  coinsEarned: number;
  /** True when the player just hit a new best score for this level. */
  newBest?: boolean;
  /** Daily challenge reward — show streak bonus if true. */
  dailyStreak?: number;
  onNext: () => void;
  onRetry: () => void;
  onMenu: () => void;
}

export interface FailPayload {
  kind: "fail";
  reason?: string;
  delivered: number;
  onRetry: () => void;
  onMenu: () => void;
  /**
   * Optional Last-Chance hook. When provided AND the player has at least
   * one heart available, the fail modal shows a pink "💖 Dernière Chance"
   * CTA above RETRY. Clicking it consumes one heart and resumes the run
   * with a bonus bus (snapshot/restore handled by the caller).
   */
  onLastChance?: () => void;
  /** True when the player has at least one heart to spend on Last Chance. */
  lastChanceAvailable?: boolean;
}

export type EOLPayload = WinPayload | FailPayload;

export class EndOfLevelModal {
  private overlay?: HTMLDivElement;
  private destroyed = false;

  constructor(private ctx: EOLContext) {}

  /** Display the modal. Resolves once it has been opened (animations may continue). */
  async show(payload: EOLPayload) {
    if (this.destroyed) return;
    if (payload.kind === "win") return this.showWin(payload);
    return this.showFail(payload);
  }

  destroy() {
    this.destroyed = true;
    this.overlay?.remove();
    this.overlay = undefined;
  }

  // ============================================================
  //                            WIN
  // ============================================================

  private async showWin(p: WinPayload) {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.innerHTML = this.winMarkup(p);
    this.ctx.uiRoot.appendChild(overlay);
    this.overlay = overlay;

    // Bind buttons (do this early so user input always works).
    overlay.querySelector<HTMLButtonElement>("[data-next]")?.addEventListener("click", () => {
      this.destroy();
      p.onNext();
    });
    // "Retry for ★★" — same callback as the regular Retry, just visually
    // different to nudge the player toward the unlock requirement.
    overlay.querySelector<HTMLButtonElement>("[data-retry-for-stars]")?.addEventListener("click", () => {
      this.destroy();
      p.onRetry();
    });
    overlay.querySelector<HTMLButtonElement>("[data-retry]")?.addEventListener("click", () => {
      this.destroy();
      p.onRetry();
    });
    overlay.querySelector<HTMLButtonElement>("[data-menu]")?.addEventListener("click", () => {
      this.destroy();
      p.onMenu();
    });

    // Sequenced reveals.
    const starEls = Array.from(overlay.querySelectorAll<HTMLElement>(".eol-star"));
    const STAR_DELAYS = [320, 460, 600];
    starEls.forEach((star, i) => {
      const earned = i < p.stars;
      setTimeout(() => {
        if (earned) {
          star.classList.add("is-filled", "is-pop");
          clickSound(0.3 + i * 0.18, 0.5);
        } else {
          star.classList.add("is-pop");
        }
      }, STAR_DELAYS[i]);
    });

    // Score tick-up
    const scoreEl = overlay.querySelector<HTMLSpanElement>("[data-eol-score]");
    if (scoreEl && p.score > 0) {
      setTimeout(() => this.tickUpNumber(scoreEl, 0, p.score, 600), 720);
    }

    // Coin shower → wallet (if there's a wallet pill on the screen)
    if (p.coinsEarned > 0) {
      setTimeout(() => this.coinShower(overlay, p), 1100);
    }

    // Activate the NEXT (or Retry-for-stars) button bouncy idle after the
    // celebration peaks so the player's eye is drawn to the next action.
    setTimeout(() => {
      overlay.querySelector("[data-next], [data-retry-for-stars]")?.classList.add("is-bouncy");
    }, 1500);
  }

  private winMarkup(p: WinPayload): string {
    const starsHtml = Array.from({ length: 3 })
      .map(() => `<span class="star eol-star"></span>`)
      .join("");
    const subtitle = p.newBest ? "New Best!" : (p.dailyStreak && p.dailyStreak > 0 ? `🔥 Daily streak ${p.dailyStreak}` : "Route cleared");

    // The next level only unlocks at 2★. When the player earns fewer stars
    // we still mark the level cleared (the score is recorded), but we replace
    // the NEXT button with a strong "Retry for 2★" CTA + a notice so they
    // understand why they're not progressing.
    const hasUnlock = p.stars >= 2;
    const ctaButton = hasUnlock
      ? `<button class="btn-poster is-primary is-xl is-block" data-next>
           NEXT <span style="font-size:0.8em">▶</span>
         </button>`
      : `<button class="btn-poster is-warn is-xl is-block is-stack" data-retry-for-stars>
           <span class="btn-main">↻ RETRY</span>
           <span class="btn-sub">Earn ★★ to unlock next level</span>
         </button>`;
    // The stacked retry button already explains the goal, so the extra
    // lock-notice paragraph is redundant when the player has 0–1 stars.
    const lockNotice = "";

    return `
      <div class="modal eol-win">
        ${p.newBest ? `<span class="ribbon">NEW BEST</span>` : ""}
        <span class="eyebrow">${escape(subtitle)}</span>
        <h2 class="is-success">CLEARED!</h2>
        <div class="stars is-xl eol-stars">${starsHtml}</div>
        <div class="stats">
          <div class="stat">
            <span class="label">Score</span>
            <span class="value" data-eol-score>0</span>
          </div>
          <div class="stat">
            <span class="label">Delivered</span>
            <span class="value">${p.delivered}</span>
          </div>
          <div class="stat">
            <span class="label">Coins</span>
            <span class="value">+ ★ ${p.coinsEarned}</span>
          </div>
        </div>
        ${lockNotice}
        <div class="actions">
          ${ctaButton}
        </div>
        <div class="secondary-actions">
          ${hasUnlock ? `<button data-retry>↻ Retry</button>` : ""}
          <button data-menu>⌂ Menu</button>
        </div>
      </div>
    `;
  }

  private tickUpNumber(el: HTMLSpanElement, from: number, to: number, durationMs: number) {
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 2.4);
      const value = Math.round(from + (to - from) * eased);
      el.textContent = String(value);
      if (t < 1) requestAnimationFrame(tick);
      else el.textContent = String(to);
    };
    requestAnimationFrame(tick);
  }

  private async coinShower(overlay: HTMLElement, p: WinPayload) {
    if (p.coinsEarned <= 0) return;
    const wallet = this.ctx.walletPill;
    if (!wallet) {
      // No HUD wallet pill — just fade the coins inside the modal.
      this.localCoinBurst(overlay, p.coinsEarned);
      return;
    }
    const pill = CurrencyPill.attach(wallet);
    const rect = overlay.getBoundingClientRect();
    const fromX = rect.left + rect.width / 2;
    const fromY = rect.top + rect.height / 2;
    pill.shower(p.coinsEarned, {
      fromX,
      fromY,
      onCoinArrive: (amount) => this.ctx.onCoinLanded?.(amount),
    });
  }

  private localCoinBurst(overlay: HTMLElement, total: number) {
    const count = Math.min(10, Math.max(3, Math.floor(total / 10)));
    const rect = overlay.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        const c = document.createElement("div");
        c.className = "coin-fly";
        c.style.left = `${cx - 12}px`;
        c.style.top = `${cy - 12}px`;
        document.body.appendChild(c);
        const a = (i / count) * Math.PI * 2;
        const r = 80 + Math.random() * 40;
        const dx = Math.cos(a) * r;
        const dy = Math.sin(a) * r;
        c.animate([
          { transform: `translate(0,0) scale(0.4)`, opacity: 1 },
          { transform: `translate(${dx}px, ${dy - 30}px) scale(1.1)`, opacity: 1, offset: 0.6 },
          { transform: `translate(${dx}px, ${dy + 200}px) scale(0.6)`, opacity: 0 },
        ], { duration: 900, easing: "cubic-bezier(0.4, 0, 0.6, 1)" });
        setTimeout(() => c.remove(), 900);
      }, i * 60);
    }
  }

  // ============================================================
  //                          GAME OVER
  // ============================================================

  private async showFail(p: FailPayload) {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    const showLastChance = p.lastChanceAvailable && typeof p.onLastChance === "function";
    overlay.innerHTML = `
      <div class="modal eol-fail">
        <span class="eyebrow">Game over</span>
        <h2 class="is-fail">${escape(p.reason ?? "Time's Out")}</h2>
        <p>You delivered ${p.delivered} passenger${p.delivered === 1 ? "" : "s"}. One more try?</p>
        <div class="actions">
          ${showLastChance ? `
            <button class="btn-poster is-pink is-xl is-block is-bouncy is-stack" data-last-chance>
              <span class="btn-main">💖 Last Chance</span>
              <span class="btn-sub">−1 ❤ · resume with a bonus bus</span>
            </button>
          ` : ""}
          <button class="btn-poster ${showLastChance ? "is-secondary" : "is-primary is-bouncy"} is-xl is-block" data-retry>
            ↻ RETRY
          </button>
        </div>
        <div class="secondary-actions">
          <button data-menu>⌂ Menu</button>
        </div>
      </div>
    `;
    this.ctx.uiRoot.appendChild(overlay);
    this.overlay = overlay;

    overlay.querySelector<HTMLButtonElement>("[data-retry]")?.addEventListener("click", () => {
      this.destroy();
      p.onRetry();
    });
    overlay.querySelector<HTMLButtonElement>("[data-menu]")?.addEventListener("click", () => {
      this.destroy();
      p.onMenu();
    });
    overlay.querySelector<HTMLButtonElement>("[data-last-chance]")?.addEventListener("click", () => {
      this.destroy();
      p.onLastChance?.();
    });
  }
}

function escape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
