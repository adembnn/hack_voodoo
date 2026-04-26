/**
 * SoundFx — small library of procedurally-synthesised gameplay sounds.
 *
 * All helpers share the singleton AudioContext owned by `microPress.ts`
 * (one ctx per tab keeps iOS Safari happy and avoids audible glitches when
 * many sounds fire on the same frame). Volume is multiplied by the user
 * SFX setting (`GameState.settings.sfx`) so muting the game silences
 * everything.
 *
 * Design philosophy: each helper is a 1-shot "dopamine hit" — short attack,
 * exponential decay, no reverb tail. Pickup is the centrepiece: a 3-note
 * arpeggio (bop, Bop, BOP) that climbs in pitch and volume as the bus fills
 * up, rewarding capacity-maxing routes.
 */

import { getAudioCtx, getSfxVolume, resumeAudioCtx } from "../../ui/microPress";

// Frequencies for a C major arpeggio (C5, E5, G5, C6, E6, G6) — covers the
// common bus capacities (1..6 seats) with a satisfying ascending line.
const PICKUP_NOTES = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568.0] as const;

function ctx(): AudioContext | null {
  resumeAudioCtx();
  return getAudioCtx();
}

// ---------------------------------------------------------------------------
//  Bus crash — kept for backwards compatibility with existing call sites.
// ---------------------------------------------------------------------------

export function playCollision(volume = 0.55) {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = volume * sfx;

  // Short noise burst shaped to decay quickly → percussive thud
  const bufLen = Math.floor(ac.sampleRate * 0.18);
  const buf = ac.createBuffer(1, bufLen, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufLen; i++) {
    const decay = Math.pow(1 - i / bufLen, 3);
    data[i] = (Math.random() * 2 - 1) * decay;
  }

  const src = ac.createBufferSource();
  src.buffer = buf;

  // Low-pass to get a dull "thud" rather than a hiss
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 220;
  lp.Q.value = 1.2;

  const gain = ac.createGain();
  gain.gain.setValueAtTime(v, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.18);

  src.connect(lp);
  lp.connect(gain);
  gain.connect(ac.destination);
  src.start();
}

// ---------------------------------------------------------------------------
//  Pickup crescendo — "bop, Bop, BOP"
// ---------------------------------------------------------------------------

/**
 * Triggered every time a bus picks up a stickman. The pitch climbs through
 * an ascending C major arpeggio and the volume rises with the seat index
 * (so the LAST seat collected is the loudest, biggest "BOP"). When the seat
 * also fills the bus to capacity we layer a second oscillator a perfect
 * fifth above for a fuller, "stamp" feel.
 *
 * @param seatIdx  0-based index of the seat just filled (passengers.length-1)
 * @param capacity total seats in the bus (used to brighten the final pickup)
 */
export function playPickupBop(seatIdx: number, capacity: number) {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;

  const noteIdx = Math.min(seatIdx, PICKUP_NOTES.length - 1);
  const baseFreq = PICKUP_NOTES[noteIdx];
  const isLast = capacity > 0 && seatIdx >= capacity - 1;

  // Volume ramps from 0.35 → 0.75 across the seat range, capped at 0.85 for
  // the final seat. Heavily weighted by the user SFX setting.
  const ratio = capacity > 1 ? seatIdx / (capacity - 1) : 1;
  const baseVol = 0.35 + ratio * 0.40;
  const v = (isLast ? baseVol + 0.10 : baseVol) * sfx;

  voiceBlip(ac, baseFreq, v, /*durationMs*/ isLast ? 140 : 100, /*bend*/ 0.08);

  // Layer a perfect fifth on the FINAL pickup → "BOP" reads bigger and
  // signals capacity-max without needing a banner.
  if (isLast) {
    voiceBlip(ac, baseFreq * 1.5, v * 0.6, 140, 0.05);
  }
}

/**
 * Internal: synthesise one short triangle "blip" with an exponential pitch
 * bend (gives it the snappy "bop" character vs. a flat sine).
 */
function voiceBlip(
  ac: AudioContext,
  freq: number,
  volume: number,
  durationMs: number,
  bendAmount = 0.08,
) {
  const t0 = ac.currentTime;
  const dur = durationMs / 1000;
  const osc = ac.createOscillator();
  const gain = ac.createGain();

  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq, t0);
  // Tiny pitch dip for percussive feel.
  osc.frequency.exponentialRampToValueAtTime(freq * (1 - bendAmount), t0 + dur);

  // ADSR-ish: instant attack, exp decay.
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

// ---------------------------------------------------------------------------
//  Bus delivery — combo-aware "ding"
// ---------------------------------------------------------------------------

/**
 * Bright two-note chime fired when a bus reaches an exit. Pitch + length
 * scale with the current combo so back-to-back deliveries sound bigger.
 */
export function playDeliverDing(combo = 1) {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;

  const c = Math.max(1, combo);
  // Root climbs with the combo (1→880, 2→988, 3→1109, ...).
  const root = 880 * Math.pow(2, (c - 1) / 12);
  const v = Math.min(0.7, 0.45 + c * 0.05) * sfx;

  // Two-note chime: root then perfect fifth above, slightly delayed.
  voiceBlip(ac, root, v, 180, 0.04);
  setTimeout(() => {
    const ac2 = ctx();
    if (!ac2) return;
    voiceBlip(ac2, root * 1.5, v * 0.85, 220, 0.03);
  }, 70);
}

// ---------------------------------------------------------------------------
//  U-turn flip — quick "swoosh"
// ---------------------------------------------------------------------------

/**
 * Filtered noise burst with a downward sweep — feels like the bus actually
 * pivoting. Short (~140 ms) so it doesn't drown out simultaneous pickups.
 */
export function playUturnSwoosh() {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = 0.45 * sfx;

  const bufLen = Math.floor(ac.sampleRate * 0.14);
  const buf = ac.createBuffer(1, bufLen, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufLen; i++) {
    const decay = Math.pow(1 - i / bufLen, 1.6);
    data[i] = (Math.random() * 2 - 1) * decay;
  }

  const src = ac.createBufferSource();
  src.buffer = buf;

  const bp = ac.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(2200, ac.currentTime);
  bp.frequency.exponentialRampToValueAtTime(450, ac.currentTime + 0.14);
  bp.Q.value = 1.4;

  const gain = ac.createGain();
  gain.gain.setValueAtTime(v, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.14);

  src.connect(bp).connect(gain).connect(ac.destination);
  src.start();
}

// ---------------------------------------------------------------------------
//  Tool placement — short "thunk"
// ---------------------------------------------------------------------------

/**
 * Used when the player drops a barrier, U-turn pad or any other tool. A
 * mid-low "thunk" that confirms the action without competing with combo
 * chimes.
 */
export function playToolPlace() {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = 0.45 * sfx;

  const t0 = ac.currentTime;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(220, t0);
  osc.frequency.exponentialRampToValueAtTime(110, t0 + 0.10);

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(v, t0 + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);

  // Low-pass to mellow the square wave's harsh harmonics.
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 900;

  osc.connect(lp).connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + 0.14);
}

// ---------------------------------------------------------------------------
//  Station alert — single-shot warning when a station crosses ~80% load
// ---------------------------------------------------------------------------

/**
 * Short rising-pitch beep meant to be played ONCE when a station first
 * crosses the alert threshold of its queue capacity. Designed to cut
 * through pickup/delivery chimes — bright, slightly metallic, non-musical
 * so it reads as "warning" rather than "reward".
 */
export function playStationAlert() {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = 0.45 * sfx;

  const t0 = ac.currentTime;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "square";
  // Quick rising bleep 660 → 990 over 110 ms.
  osc.frequency.setValueAtTime(660, t0);
  osc.frequency.exponentialRampToValueAtTime(990, t0 + 0.11);

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(v, t0 + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13);

  // Mellow the square's harshness.
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 2400;

  osc.connect(lp).connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + 0.16);
}

// ---------------------------------------------------------------------------
//  Station overflow — game-over stinger when a station saturates
// ---------------------------------------------------------------------------

/**
 * Two-note descending wail with a noisy growl underneath. Drama-heavy:
 * fired at the exact frame the saturation grace window expires, before
 * the fail modal pops. Distinct from `playTimeUp()` (now removed in code
 * paths) so the player learns the station-overload audio cue.
 */
export function playStationOverflow() {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = 0.65 * sfx;

  const t0 = ac.currentTime;

  // Voice 1 — sawtooth wail descending 660 → 220 over 700 ms.
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(660, t0);
  osc.frequency.exponentialRampToValueAtTime(330, t0 + 0.30);
  osc.frequency.exponentialRampToValueAtTime(220, t0 + 0.70);

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(v, t0 + 0.02);
  gain.gain.setValueAtTime(v, t0 + 0.55);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.80);

  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1600;
  lp.Q.value = 0.7;

  osc.connect(lp).connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + 0.85);

  // Voice 2 — short noise growl underneath for "warning klaxon" feel.
  const bufLen = Math.floor(ac.sampleRate * 0.40);
  const buf = ac.createBuffer(1, bufLen, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufLen; i++) {
    const decay = Math.pow(1 - i / bufLen, 2);
    data[i] = (Math.random() * 2 - 1) * decay;
  }
  const src = ac.createBufferSource();
  src.buffer = buf;
  const bp = ac.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 280;
  bp.Q.value = 1.4;
  const ng = ac.createGain();
  ng.gain.setValueAtTime(v * 0.7, t0);
  ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.40);
  src.connect(bp).connect(ng).connect(ac.destination);
  src.start(t0);
}

// ---------------------------------------------------------------------------
//  Time's Out — descending "doo-WAH" game-over stinger (legacy)
// ---------------------------------------------------------------------------

/**
 * @deprecated The timer-based fail mode has been removed in favour of
 * station saturation (`playStationOverflow()`). This export is kept for
 * backwards compatibility with any external code that still imports it.
 */
export function playTimeUp() {
  const ac = ctx();
  if (!ac) return;
  const sfx = getSfxVolume();
  if (sfx <= 0) return;
  const v = 0.55 * sfx;

  const t0 = ac.currentTime;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "sawtooth";
  // Two-step descent: 880 → 440 → 220 across 600 ms.
  osc.frequency.setValueAtTime(880, t0);
  osc.frequency.exponentialRampToValueAtTime(440, t0 + 0.30);
  osc.frequency.exponentialRampToValueAtTime(220, t0 + 0.60);

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(v, t0 + 0.02);
  gain.gain.setValueAtTime(v, t0 + 0.45);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.70);

  // A touch of low-pass to round off the sawtooth bite.
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1800;
  lp.Q.value = 0.7;

  osc.connect(lp).connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + 0.75);
}
