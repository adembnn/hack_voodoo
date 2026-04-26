/**
 * microPress — global tactile feedback layer.
 *
 * Hooks into pointerdown on the document and applies a tiny press animation
 * + click sound + haptic pulse to any element matching the configured
 * selectors. Pure DOM, no per-element listeners — one delegated handler.
 *
 * Mounted once from `main.ts`. Idempotent.
 */

import { GameState } from "../game/GameState";

let mounted = false;

const SELECTORS = ".btn-poster, .icon-btn, .pill, .level-tab, .level-node, .card.is-clickable, [data-go], [data-buy], [data-mystery], [data-action], [data-daily]";

let audioCtx: AudioContext | null = null;

/**
 * Lazily-instantiated, **process-wide** AudioContext shared by every SFX
 * helper (microPress, SoundFx). Keeping a single context avoids the iOS
 * Safari 6-context-per-tab limit and prevents lag spikes from spinning up
 * a new audio graph on every tap.
 *
 * On iOS Safari the context is born `suspended` if created outside a user
 * gesture — every playback helper calls `resumeAudioCtx()` first to be safe.
 */
export function getAudioCtx(): AudioContext | null {
  if (audioCtx) return audioCtx;
  try {
    const Ctor = window.AudioContext
      || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  } catch {
    audioCtx = null;
  }
  return audioCtx;
}

/** Resume the shared ctx if the browser parked it in `suspended` (iOS Safari autoplay policy). */
export function resumeAudioCtx(): void {
  const ac = getAudioCtx();
  if (ac && ac.state === "suspended") {
    // Best-effort — if it rejects we silently fall back to a no-op.
    void ac.resume().catch(() => undefined);
  }
}

/** Volume multiplier 0..1 from user settings. Returns 0 if SFX are muted. */
export function getSfxVolume(): number {
  return Math.max(0, Math.min(1, GameState.getSettings().sfx));
}

function playClick(volume = 0.35) {
  const audioCtx = getAudioCtx();
  if (!audioCtx) return;
  resumeAudioCtx();
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = volume * sfx;
  try {
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(880, t0);
    osc.frequency.exponentialRampToValueAtTime(220, t0 + 0.07);
    gain.gain.setValueAtTime(v, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.09);
  } catch { /* ignore */ }
}

function vibrate(ms: number) {
  const settings = GameState.getSettings();
  if (!settings.haptics) return;
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(ms);
  }
}

/**
 * Attach the global press handlers. Call once in `main.ts`.
 */
export function mountMicroPress() {
  if (mounted) return;
  mounted = true;

  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Element | null;
    if (!t) return;
    const el = (t.closest(SELECTORS) as HTMLElement | null);
    if (!el) return;
    if (el.classList.contains("is-disabled") || el.hasAttribute("disabled")) return;

    el.classList.add("is-pressed");
    playClick();
    vibrate(8);

    const release = () => {
      el.classList.remove("is-pressed");
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  }, { passive: true });
}

/**
 * Imperative: programmatically pulse a specific element (e.g. a wallet pill
 * after a coin gain, when no user action happened).
 */
export function pulse(el: HTMLElement) {
  el.classList.remove("pf-shake");
  // Reflow to restart animation.
  void el.offsetWidth;
  el.classList.add("pf-shake");
  setTimeout(() => el.classList.remove("pf-shake"), 400);
}

/**
 * Programmatic click sound — for non-DOM events (pickup, combo step, etc.).
 * @param pitch 0..1 — 0 is low (combo x1), 1 is high (combo x5+).
 */
export function clickSound(pitch = 0.5, volume = 0.4) {
  const audioCtx = getAudioCtx();
  if (!audioCtx) return;
  resumeAudioCtx();
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = volume * sfx;
  try {
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    const baseFreq = 440 + pitch * 660;
    osc.frequency.setValueAtTime(baseFreq, t0);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.5, t0 + 0.08);
    gain.gain.setValueAtTime(v, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.1);
  } catch { /* ignore */ }
}
