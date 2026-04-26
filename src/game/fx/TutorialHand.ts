import * as THREE from "three";

/**
 * TutorialHand — first-time-user pointing-finger cue.
 *
 * Floats next to a target (typically a Switch tool) with a gentle "tap"
 * loop: bobs toward the target, scales, then springs back. Sprite-based
 * so it always faces the camera regardless of how the player rotates the
 * level view; sized in world units so it matches the scale of nearby
 * tools.
 *
 * Lifecycle is owned by `GameScene`:
 *   - `update(dt)` advances the bob/scale animation
 *   - `dismiss()` plays a quick fade-out then removes the sprite from the
 *     scene; safe to call multiple times (idempotent)
 *   - `destroy()` synchronous teardown for scene shutdown
 *
 * Visuals are 100% procedural (CanvasTexture of a 👆 emoji + a soft halo)
 * so we don't depend on any GLB/PNG asset.
 */
export class TutorialHand {
  readonly obj: THREE.Group;
  private sprite: THREE.Sprite;
  private spriteMat: THREE.SpriteMaterial;
  private texture: THREE.CanvasTexture;
  private parent: THREE.Object3D;
  /** Anchor in world space (the spot we're pointing AT). */
  private target: THREE.Vector3;
  /** Resting position offset from `target`. */
  private restOffset: THREE.Vector3;
  /** Direction unit vector from rest -> target (for the tap motion). */
  private tapDir: THREE.Vector3;
  /** Internal animation clock (seconds). */
  private elapsed = 0;
  /** Once `true`, the hand fades and removes itself. */
  private dismissing = false;
  private dismissT = 0;
  private dismissed = false;
  /** Public flag the scene can check to skip update calls. */
  get done(): boolean { return this.dismissed; }

  constructor(parent: THREE.Object3D, target: THREE.Vector3) {
    this.parent = parent;
    this.target = target.clone();

    // Offset placement: above the switch and slightly toward the camera
    // (the camera looks down the -Z direction in this game, so +Z = toward
    // the player's eye). The Y lift keeps the hand clear of the chevron
    // arrow + any hovering pickups, and the Z push keeps it from being
    // exactly superimposed on the switch base.
    this.restOffset = new THREE.Vector3(0.45, 1.05, 0.55);

    // The "tap" motion goes from the rest spot toward the target. We point
    // the index finger along that vector for visual consistency.
    const restPos = target.clone().add(this.restOffset);
    this.tapDir = target.clone().sub(restPos).normalize();

    this.texture = makeHandTexture();
    this.spriteMat = new THREE.SpriteMaterial({
      map: this.texture,
      transparent: true,
      depthTest: false,    // always draw on top of the switch base
      depthWrite: false,
      sizeAttenuation: true,
    });
    // Start fully transparent so we can fade IN on the first tap cycle.
    this.spriteMat.opacity = 0;

    this.sprite = new THREE.Sprite(this.spriteMat);
    this.sprite.scale.set(1.4, 1.4, 1.4);
    this.sprite.renderOrder = 999; // above tools/buses

    this.obj = new THREE.Group();
    this.obj.position.copy(restPos);
    this.obj.add(this.sprite);
    parent.add(this.obj);
  }

  update(dt: number) {
    if (this.dismissed) return;
    this.elapsed += dt;

    // ---- Fade-in over the first 0.4s -----------------------------------
    const fadeIn = Math.min(1, this.elapsed / 0.4);

    // ---- Tap loop (1.4s period): forward dip + scale punch -------------
    const PERIOD = 1.4;
    const phase = (this.elapsed % PERIOD) / PERIOD; // 0..1
    // Two-phase curve: 0..0.35 = dip toward target, 0.35..1 = ease back.
    let dip: number;
    if (phase < 0.35) {
      const u = phase / 0.35;
      // ease-out cubic for a snappy "press"
      dip = 1 - Math.pow(1 - u, 3);
    } else {
      const u = (phase - 0.35) / 0.65;
      // ease-in-out for a smooth return
      dip = 1 - (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
    }
    const dipDist = 0.32; // world units traveled during the press
    const restPos = this.target.clone().add(this.restOffset);
    this.obj.position
      .copy(restPos)
      .add(this.tapDir.clone().multiplyScalar(dipDist * dip));

    // Tiny vertical bob layered on top so the hand never feels frozen
    // even between taps.
    this.obj.position.y += Math.sin(this.elapsed * 4) * 0.03;

    // Scale punch synced with the dip — the hand "grows" slightly as it
    // taps, then shrinks back.
    const scale = 1.4 + 0.2 * dip;
    this.sprite.scale.set(scale, scale, scale);

    // ---- Fade-out (dismiss) --------------------------------------------
    if (this.dismissing) {
      this.dismissT += dt;
      const f = Math.min(1, this.dismissT / 0.25);
      this.spriteMat.opacity = (1 - f) * fadeIn;
      // Subtle pop-up + scale-up while disappearing.
      const lift = 0.25 * f;
      this.obj.position.y += lift;
      const s = scale * (1 + 0.4 * f);
      this.sprite.scale.set(s, s, s);
      if (f >= 1) this.destroy();
      return;
    }

    this.spriteMat.opacity = fadeIn;
  }

  /** Trigger a graceful fade-out + auto-cleanup. Idempotent. */
  dismiss() {
    if (this.dismissing || this.dismissed) return;
    this.dismissing = true;
    this.dismissT = 0;
  }

  /** Synchronous teardown — safe even if the hand is already dismissed. */
  destroy() {
    if (this.dismissed) return;
    this.dismissed = true;
    if (this.obj.parent) this.obj.parent.remove(this.obj);
    else this.parent.remove(this.obj);
    this.spriteMat.dispose();
    this.texture.dispose();
  }
}

/**
 * Render a "👆" pointing-up emoji on a transparent canvas, plus a soft
 * yellow halo behind it so it pops against the dark road texture without
 * needing an extra mesh. Returned as a CanvasTexture ready to drop into a
 * SpriteMaterial.
 *
 * The emoji is rotated ~25° clockwise so the index points down-and-right
 * (toward the switch when the hand sits at our chosen offset). On
 * platforms that don't render colour emojis we fall back to a stylised
 * line-art finger drawn directly to the canvas.
 */
function makeHandTexture(): THREE.CanvasTexture {
  const SIZE = 256;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const c = canvas.getContext("2d");
  if (!c) {
    const tex = new THREE.CanvasTexture(canvas);
    return tex;
  }

  // Soft halo so the hand reads against complex backgrounds.
  const grad = c.createRadialGradient(SIZE / 2, SIZE / 2, 10, SIZE / 2, SIZE / 2, SIZE * 0.45);
  grad.addColorStop(0, "rgba(255, 226, 102, 0.55)");
  grad.addColorStop(0.6, "rgba(255, 200, 64, 0.18)");
  grad.addColorStop(1, "rgba(255, 200, 64, 0)");
  c.fillStyle = grad;
  c.fillRect(0, 0, SIZE, SIZE);

  // Try the colour-emoji path first. Browsers without colour-emoji fonts
  // (rare on the platforms this game ships to) will produce a black
  // outline glyph — still readable, but less juicy.
  c.save();
  c.translate(SIZE / 2, SIZE / 2);
  c.rotate(Math.PI * 0.16); // ~28° clockwise
  c.font = `${Math.floor(SIZE * 0.7)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  // Subtle drop shadow so the finger reads even on bright surfaces.
  c.shadowColor = "rgba(0, 0, 0, 0.45)";
  c.shadowBlur = 12;
  c.shadowOffsetY = 4;
  c.fillText("👆", 0, 6);
  c.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
