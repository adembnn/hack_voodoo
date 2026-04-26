/**
 * SessionTimer — drives "active session play time" used by the heart system.
 *
 * Behaviour:
 *   • Hearts only refill while the user is *actually* on the page (tab
 *     visible). Switching tabs or minimising the browser pauses the timer.
 *   • The main rAF loop calls `tickFromMs(timeMs)` once per frame; we diff
 *     that against `lastTickMs` to obtain a real `dt`. If the tab was
 *     hidden the diff is huge — we discard it (capped at 5 s) so coming
 *     back from a long-hidden tab doesn't suddenly drop in 5 hearts.
 *   • If `document.visibilityState !== "visible"` we don't accumulate.
 *
 * Consumers don't need to know the implementation: we just call
 * `GameState.tickActiveLives(dtMs)` with the validated delta.
 */
import { GameState } from "./GameState";

/** Maximum dt we'll credit per tick. Anything bigger is treated as a stall. */
const MAX_DT_MS = 5_000;

let lastTickMs: number | null = null;
let visible = typeof document !== "undefined" ? document.visibilityState === "visible" : true;

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    visible = document.visibilityState === "visible";
    // Always reset the baseline on visibility change so the first frame
    // after returning from a hidden tab doesn't inflate dt.
    lastTickMs = null;
  });
}

/**
 * Called from the main rAF loop. `timeMs` is the high-res timestamp
 * (typically `performance.now()` or the rAF callback argument).
 */
export function tickFromMs(timeMs: number): void {
  if (!visible) {
    lastTickMs = null;
    return;
  }
  if (lastTickMs == null) {
    lastTickMs = timeMs;
    return;
  }
  const raw = timeMs - lastTickMs;
  lastTickMs = timeMs;
  if (!Number.isFinite(raw) || raw <= 0) return;
  const dt = Math.min(MAX_DT_MS, raw);
  GameState.tickActiveLives(dt);
}

/** Force the timer baseline to reset (e.g., after a bundle "infinite hearts"). */
export function resetSessionBaseline() {
  lastTickMs = null;
}
