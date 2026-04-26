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

let clickAudio: HTMLAudioElement | null = null;

function ensureAudio(): HTMLAudioElement | null {
  if (clickAudio) return clickAudio;
  // Tiny click sound generated as a base64 wav — minimalistic "tk" tick.
  // Synth: 80 samples of decaying square at ~6kHz.
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    // Do not actually play here — rather keep ctx around for runtime synthesis.
    // We use a global AudioContext on demand.
    audioCtx = ctx;
  } catch { /* no-op */ }
  return null;
}

let audioCtx: AudioContext | null = null;

function playClick(volume = 0.35) {
  if (!audioCtx) ensureAudio();
  if (!audioCtx) return;
  const settings = GameState.getSettings();
  if (settings.sfx <= 0) return;
  const v = volume * settings.sfx;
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
  if (!audioCtx) ensureAudio();
  if (!audioCtx) return;
  const s = GameState.getSettings();
  if (s.sfx <= 0) return;
  const v = volume * s.sfx;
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
