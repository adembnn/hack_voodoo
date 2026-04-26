import * as THREE from "three";

/**
 * TutorialHand — first-time-user pointing-finger cue.
 *
 * Hovers near a target (typically a Switch tool) with a gentle "tap" loop:
 * bobs toward the target, scales, and rocks slightly, then springs back.
 * Sprite-based so it always faces the camera regardless of how the player
 * rotates the level view; sized in world units so it matches the scale of
 * nearby tools.
 *
 * Visual: loads `public/textures/tutorial_hand.png` (a transparent line-art
 * pointing hand). White-ish pixels are keyed to alpha at load time so a
 * non-transparent PNG still composites cleanly over the road. If the asset
 * fails to load we fall back to a procedurally drawn 2D hand so the cue is
 * never invisible.
 *
 * Pointing accuracy: at construction time we project both the rest position
 * and the target into screen space, derive the on-screen vector that
 * connects them, and:
 *   1. Rotate the sprite (`SpriteMaterial.rotation`) so the index finger
 *      points along that vector — guaranteed correct for any camera angle.
 *   2. Compute a 3D `tapDir` whose screen projection is exactly that
 *      vector, so the tap "dip" animation visibly travels toward the
 *      target instead of toward an arbitrary 3D point.
 *
 * Lifecycle is owned by `GameScene`:
 *   - `update(dt)` advances the bob/scale/rock animation
 *   - `dismiss()` plays a quick fade-out then removes the sprite from the
 *     scene; safe to call multiple times (idempotent)
 *   - `destroy()` synchronous teardown for scene shutdown
 */
export class TutorialHand {
  readonly obj: THREE.Group;
  private sprite: THREE.Sprite;
  private spriteMat: THREE.SpriteMaterial;
  private texture: THREE.CanvasTexture;
  private canvas: HTMLCanvasElement;
  private parent: THREE.Object3D;
  /** Anchor in world space (the spot we're pointing AT). */
  private target: THREE.Vector3;
  /** Resting position offset from `target`. */
  private restOffset: THREE.Vector3;
  /** 3D direction whose on-screen projection points from rest -> target. */
  private tapDir: THREE.Vector3;
  /**
   * Base rotation (radians, CCW in screen space) that orients the line-art
   * hand so its index finger points toward the target. Layered with a
   * subtle rocking animation in `update`.
   */
  private baseRotation: number;
  /** Internal animation clock (seconds). */
  private elapsed = 0;
  /** Once `true`, the hand fades and removes itself. */
  private dismissing = false;
  private dismissT = 0;
  private dismissed = false;
  /** Public flag the scene can check to skip update calls. */
  get done(): boolean { return this.dismissed; }

  constructor(parent: THREE.Object3D, target: THREE.Vector3, camera: THREE.Camera) {
    this.parent = parent;
    this.target = target.clone();

    // Offset placement: above the switch and slightly toward the camera
    // (the camera looks down the -Z direction in this game, so +Z = toward
    // the player's eye). The Y lift keeps the hand clear of the chevron
    // arrow + any hovering pickups, and the Z push keeps it from being
    // exactly superimposed on the switch base. Slightly tighter than the
    // previous emoji version so the fingertip lands on the chevron at the
    // peak of the tap.
    this.restOffset = new THREE.Vector3(0.55, 0.95, 0.45);

    const restPos = this.target.clone().add(this.restOffset);

    // ---- Compute screen-space delta rest -> target ---------------------
    // We project both points to NDC and use the 2D delta both for sprite
    // rotation and for deriving a 3D tap direction that *visually* travels
    // toward the target, not toward an arbitrary 3D point.
    const aNdc = restPos.clone().project(camera);
    const bNdc = this.target.clone().project(camera);
    const dx = bNdc.x - aNdc.x;
    const dy = bNdc.y - aNdc.y;
    const len = Math.hypot(dx, dy) || 1e-6;
    const ndx = dx / len;
    const ndy = dy / len;

    // The reference PNG draws the hand with its index finger pointing
    // toward the upper-right of the canvas (canvas-X = +1, canvas-Y = -1
    // in pixel coords, which maps to (+u, +v) on the sprite quad — i.e.
    // up-right in screen space, angle = +π/4). To make the finger point
    // along the screen vector we computed, we set the material rotation
    // to (target_angle − π/4). SpriteMaterial.rotation is CCW.
    this.baseRotation = Math.atan2(ndy, ndx) - Math.PI / 4;

    // 3D tap direction: take a tiny step in NDC along the screen vector,
    // unproject, and use the resulting world-space delta. This guarantees
    // the screen projection of `tapDir` points at the target regardless
    // of camera angle/perspective.
    const probe = new THREE.Vector3(aNdc.x + ndx * 0.05, aNdc.y + ndy * 0.05, aNdc.z)
      .unproject(camera);
    this.tapDir = probe.sub(restPos).normalize();

    // ---- Texture: halo first, then async-load + composite the hand ----
    this.canvas = document.createElement("canvas");
    this.canvas.width = 256;
    this.canvas.height = 256;
    drawHalo(this.canvas);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.texture.needsUpdate = true;

    this.spriteMat = new THREE.SpriteMaterial({
      map: this.texture,
      transparent: true,
      depthTest: false,    // always draw on top of the switch base
      depthWrite: false,
      sizeAttenuation: true,
      rotation: this.baseRotation,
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

    // Kick off async load. On success or failure repaint the canvas with
    // halo + hand and flag the texture for re-upload.
    loadHandImage("textures/tutorial_hand.png")
      .then((handCanvas) => {
        compositeHand(this.canvas, handCanvas);
        this.texture.needsUpdate = true;
      })
      .catch(() => {
        const fallback = drawProceduralHand();
        compositeHand(this.canvas, fallback);
        this.texture.needsUpdate = true;
      });
  }

  update(dt: number) {
    if (this.dismissed) return;
    this.elapsed += dt;

    // ---- Fade-in over the first 0.5s -----------------------------------
    const fadeIn = Math.min(1, this.elapsed / 0.5);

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
    const dipDist = 0.42; // world units traveled during the press
    const restPos = this.target.clone().add(this.restOffset);
    this.obj.position
      .copy(restPos)
      .add(this.tapDir.clone().multiplyScalar(dipDist * dip));

    // Tiny vertical bob layered on top so the hand never feels frozen
    // even between taps.
    this.obj.position.y += Math.sin(this.elapsed * 4) * 0.03;

    // Scale punch synced with the dip — the hand "grows" slightly as it
    // taps, then shrinks back.
    const scale = 1.4 + 0.22 * dip;
    this.sprite.scale.set(scale, scale, scale);

    // Subtle rocking ±4° to make the hand feel alive even between taps.
    // One full sine cycle per tap PERIOD, decoupled from the dip curve so
    // the rock and the dip don't peak at the exact same instant — that
    // visual offset reads more naturally.
    const rock = Math.sin((this.elapsed * Math.PI * 2) / PERIOD) * (4 * Math.PI / 180);
    this.spriteMat.rotation = this.baseRotation + rock;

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

// ---------------------------------------------------------------------------
// Texture helpers
// ---------------------------------------------------------------------------

/**
 * Paint a soft yellow halo onto `canvas` (clearing it first). Used both as
 * the initial texture (so the cue is at least visible while the PNG is
 * loading) and as the backdrop behind the hand once it's loaded.
 */
function drawHalo(canvas: HTMLCanvasElement) {
  const c = canvas.getContext("2d");
  if (!c) return;
  const W = canvas.width, H = canvas.height;
  c.clearRect(0, 0, W, H);
  const grad = c.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W * 0.45);
  grad.addColorStop(0, "rgba(255, 226, 102, 0.55)");
  grad.addColorStop(0.6, "rgba(255, 200, 64, 0.18)");
  grad.addColorStop(1, "rgba(255, 200, 64, 0)");
  c.fillStyle = grad;
  c.fillRect(0, 0, W, H);
}

/**
 * Repaint the live texture canvas: clear, draw the halo, then draw the
 * (already pre-processed) hand canvas centered on top with a soft drop
 * shadow so the line art reads on bright backgrounds.
 */
function compositeHand(target: HTMLCanvasElement, hand: HTMLCanvasElement) {
  const c = target.getContext("2d");
  if (!c) return;
  drawHalo(target);
  const W = target.width, H = target.height;
  // Fit the hand inside ~80% of the canvas, preserving aspect ratio so the
  // finger doesn't get squished if the source PNG isn't square.
  const maxSide = W * 0.8;
  const aspect = hand.width / hand.height;
  const w = aspect >= 1 ? maxSide : maxSide * aspect;
  const h = aspect >= 1 ? maxSide / aspect : maxSide;
  c.save();
  c.shadowColor = "rgba(0, 0, 0, 0.45)";
  c.shadowBlur = 10;
  c.shadowOffsetY = 3;
  c.drawImage(hand, (W - w) / 2, (H - h) / 2, w, h);
  c.restore();
}

/**
 * Load the line-art hand PNG and key out near-white pixels so the line art
 * composites cleanly even if the source asset has a solid white background.
 * Resolves with a canvas the same size as the source image.
 */
function loadHandImage(url: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth || 256;
        c.height = img.naturalHeight || 256;
        const ctx = c.getContext("2d");
        if (!ctx) return reject(new Error("no 2d context"));
        ctx.drawImage(img, 0, 0);
        // Alpha-key near-white pixels so a non-transparent PNG still
        // composites without an ugly square. Threshold is generous to
        // catch JPEG-style halos around line art.
        try {
          const data = ctx.getImageData(0, 0, c.width, c.height);
          const px = data.data;
          for (let i = 0; i < px.length; i += 4) {
            if (px[i] > 235 && px[i + 1] > 235 && px[i + 2] > 235) {
              px[i + 3] = 0;
            }
          }
          ctx.putImageData(data, 0, 0);
        } catch {
          // CORS-tainted canvas — accept the raw image as-is.
        }
        resolve(c);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error(`failed to load ${url}`));
    img.src = url;
  });
}

/**
 * Procedural fallback: a stylised line-art pointing hand drawn directly
 * with Canvas2D paths. Used when the PNG asset is missing/unavailable so
 * the tutorial cue is never invisible. The shape is roughly compatible
 * with the PNG (index finger pointing toward the upper-right) so the
 * sprite rotation logic still aims it correctly at the target.
 */
function drawProceduralHand(): HTMLCanvasElement {
  const SIZE = 256;
  const c = document.createElement("canvas");
  c.width = SIZE;
  c.height = SIZE;
  const g = c.getContext("2d");
  if (!g) return c;

  g.lineWidth = 6;
  g.lineJoin = "round";
  g.lineCap = "round";
  g.strokeStyle = "#1a1a1a";
  g.fillStyle = "#fff";

  // Body of the hand (rough fist shape) on the lower-left, finger
  // extending to the upper-right.
  g.beginPath();
  // Wrist
  g.moveTo(40, 230);
  g.bezierCurveTo(40, 180, 50, 150, 80, 140);
  // Knuckles (curled fingers)
  g.bezierCurveTo(70, 110, 100, 95, 120, 110);
  g.bezierCurveTo(110, 90, 135, 80, 150, 95);
  g.bezierCurveTo(140, 78, 165, 70, 175, 90);
  // Index finger extending up-right
  g.bezierCurveTo(195, 70, 215, 55, 235, 35);
  g.lineTo(245, 25);
  g.bezierCurveTo(225, 60, 210, 80, 200, 100);
  // Thumb side back down to wrist
  g.bezierCurveTo(190, 120, 170, 130, 150, 140);
  g.bezierCurveTo(130, 150, 110, 165, 100, 195);
  g.bezierCurveTo(95, 215, 80, 235, 60, 240);
  g.closePath();
  g.fill();
  g.stroke();

  // Fingernail hint at the tip.
  g.beginPath();
  g.moveTo(232, 36);
  g.lineTo(244, 26);
  g.stroke();

  return c;
}
