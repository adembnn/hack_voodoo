/**
 * Chrome — shared topbar (coin + heart pills) and bottom nav (Shop / Home / Settings).
 *
 * Each menu scene mounts these strings into its DOM tree, then calls
 * `bindChrome()` to wire navigation + IAP-style "+ buy" stubs.
 *
 * Single source of truth for the persistent pieces that surround every
 * non-game screen, matching the Voodoo / hyper-casual reference UI.
 */

import { GameState } from "../game/GameState";

export type ActiveTab = "shop" | "home" | "settings";

/** Returns the topbar markup (coin pill + heart pill with refill timer). */
export function topbarMarkup(): string {
  const lives = GameState.getLives();
  const timerLabel = lives.isInfinite
    ? formatInfinite(lives)
    : (lives.count >= lives.max ? "FULL" : msToTimer(lives.nextInMs));
  const countBadge = lives.isInfinite ? "∞" : String(lives.count);

  return `
    <div class="topbar">
      <div class="pill-3d" id="coin-pill" data-pill="coin">
        <span class="pill-icon-bubble">🚌</span>
        <span class="pill-value">${GameState.currency}</span>
        <button class="pill-plus" data-buy-coins>+</button>
      </div>
      <div class="pill-3d is-heart" id="heart-pill" data-pill="hearts">
        <span class="pill-icon-bubble">
          <span class="heart-glyph">❤</span>
          <span class="pill-heart-count" data-heart-count>${countBadge}</span>
        </span>
        <span class="pill-value" data-life-timer>${timerLabel}</span>
        <button class="pill-plus" data-buy-hearts>+</button>
      </div>
    </div>
  `;
}

/** Returns the bottom-nav markup with the active tab pre-highlighted. */
export function bottomNavMarkup(active: ActiveTab): string {
  const cls = (id: ActiveTab) => `nav-tab${id === active ? " is-active" : ""}`;
  return `
    <nav class="bottom-nav" data-bottom-nav>
      <button class="${cls("shop")}" data-nav="shop">
        <span class="nav-icon">🏪</span>
        <span class="nav-label">Shop</span>
      </button>
      <button class="${cls("home")}" data-nav="home">
        <span class="nav-icon">🚌</span>
        <span class="nav-label">Home</span>
      </button>
      <button class="${cls("settings")}" data-nav="settings">
        <span class="nav-icon">⚙️</span>
        <span class="nav-label">Settings</span>
      </button>
    </nav>
  `;
}

interface BindOpts {
  root: HTMLElement;
  go: (key: string) => void;
}

/** Wires nav clicks and pill `+` shortcuts to the shop. */
export function bindChrome(opts: BindOpts) {
  opts.root.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.nav!;
      switch (target) {
        case "home":     opts.go("menu");      break;
        case "shop":     opts.go("shop");      break;
        case "settings": opts.go("settings");  break;
      }
    });
  });
  opts.root.querySelectorAll<HTMLButtonElement>("[data-buy-coins], [data-buy-hearts]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      opts.go("shop");
    });
  });
}

/** Live-update the heart timer pill (call once per second from a scene update). */
export function refreshHeartTimer(root: HTMLElement) {
  const lives = GameState.getLives();
  const heartPill = root.querySelector<HTMLElement>("#heart-pill");
  if (!heartPill) return;
  const countEl = heartPill.querySelector<HTMLElement>("[data-heart-count]");
  const timer = heartPill.querySelector<HTMLElement>("[data-life-timer]");
  if (countEl) countEl.textContent = lives.isInfinite ? "∞" : String(lives.count);
  if (timer) {
    timer.textContent = lives.isInfinite
      ? formatInfinite(lives)
      : (lives.count >= lives.max ? "FULL" : msToTimer(lives.nextInMs));
  }
}

function msToTimer(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  // Hearts now refill at 1h cadence — show H:MM when >= 1h, else MM:SS so the
  // countdown stays meaningful at every magnitude.
  if (total >= 3600) {
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return `${h}:${String(m).padStart(2, "0")}`;
  }
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatInfinite(lives: { isInfinite: boolean; nextInMs: number }): string {
  // Currently we don't expose infiniteUntil on the public type — just show "∞".
  void lives;
  return "∞";
}
