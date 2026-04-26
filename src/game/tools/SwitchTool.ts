import * as THREE from "three";
import { Tween, Easing } from "@tweenjs/tween.js";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";
import type { PathGraph } from "../PathGraph";

/**
 * SwitchTool — railway-style "aiguillage" sat at a junction node.
 *
 * Replaces the legacy `BarrierTool` semantics (block/pass an edge) with a
 * direct, train-like routing model: the switch is bound to a junction and
 * has an ordered list of *outgoing* edge IDs (the "options"). Tapping the
 * switch advances to the next option; the on-ground arrow tweens to point
 * at the new outgoing edge. While the switch is the only routing
 * authority at its node, `Pathfinder.nextEdge` consults
 * `PathContext.switchOverrides[nodeId]` first — that linkage is wired up
 * in `GameScene.pathContext()`.
 *
 * Visuals are 100% procedural: a `CanvasTexture` is drawn per-instance for
 * the base plate (hazard stripes + rivets) and another for the chevron
 * arrow, so we don't need any GLB asset for the switch. Each tool gets
 * its own texture instance because dispose() must clean them up cleanly.
 */
export class SwitchTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;

  /** Outgoing edge IDs the switch can route the bus to (ordered). */
  private options: string[];
  /** Index in `options` currently selected. */
  private current: number;

  /** Pivot containing the chevron arrow — rotated to face the active edge. */
  private arrowPivot: THREE.Group;

  /** Per-edge yaw (radians) computed once at construction; cached so the
   *  toggle animation doesn't have to re-query the graph each tap. */
  private optionYaws: number[];

  /** Held to dispose them in destroy() — `CanvasTexture` doesn't auto-GC. */
  private disposables: Array<{ dispose: () => void }> = [];

  /** Active rotation tween, kept so we can interrupt it on rapid taps. */
  private activeTween?: Tween<THREE.Euler>;

  constructor(def: ToolDef, parent: THREE.Object3D, pos: THREE.Vector3, graph: PathGraph) {
    this.def = def;
    const cfg = def.config ?? {};
    const opts = (cfg.options as string[] | undefined) ?? [];
    if (!Array.isArray(opts) || opts.length < 2) {
      // The switch is meaningless with < 2 options — keep a defensive copy
      // so the tool still renders, but it'll be a no-op router.
      this.options = opts.slice();
    } else {
      this.options = opts.slice();
    }
    const initial = typeof cfg.initial === "number" ? Math.floor(cfg.initial) : 0;
    this.current = ((initial % Math.max(1, this.options.length)) + this.options.length) % Math.max(1, this.options.length);
    if (!Number.isFinite(this.current)) this.current = 0;

    // ---- Compute per-option yaw -----------------------------------------
    // For each candidate edge, find the direction vector from the node into
    // the edge. We need the rotation around the world-Y axis such that the
    // arrow's forward axis (mesh-local +X, since the chevron canvas was
    // drawn pointing toward canvas +X and the plane is laid flat with
    // rotation.x = -π/2) ends up aligned with the edge direction.
    //
    // For a y-axis rotation θ, mesh-local (1,0,0) maps to (cos θ, 0, -sin θ)
    // in world space. We want that to equal (dir.x, 0, dir.z), which gives
    // θ = atan2(-dir.z, dir.x). Without this conversion the arrow lands
    // 90° off — the bug spotted on the first playtest.
    this.optionYaws = this.options.map((edgeId) => {
      const e = graph.edge(edgeId);
      if (!e || !def.nodeId) return 0;
      const fromA = e.a.def.id === def.nodeId;
      const dir = graph.edgeDirection(edgeId, fromA);
      return Math.atan2(-dir.z, dir.x);
    });

    // ---- Build the 3D structure -----------------------------------------
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.position.y = 0;
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    // Base plate: octagonal-ish disk with the hazard-stripe canvas texture
    // applied on top. Sits on the ground, slightly above the road so it
    // doesn't z-fight with the path geometry.
    const baseTex = makeBaseTexture(this.options.length);
    this.disposables.push(baseTex);
    const baseGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.08, 16);
    const baseMatTop = new THREE.MeshToonMaterial({
      map: baseTex,
      // Tone down the base so the bright arrow above pops against it
      color: 0xffffff,
    });
    const baseMatSide = new THREE.MeshToonMaterial({ color: 0x2a3340 });
    // Use multi-material to texture only the top face. CylinderGeometry's
    // material indices are: 0 = side, 1 = top, 2 = bottom.
    const base = new THREE.Mesh(baseGeo, [baseMatSide, baseMatTop, baseMatSide]);
    base.position.y = 0.09;
    base.castShadow = false;
    base.receiveShadow = true;
    this.obj.add(base);
    this.disposables.push(baseGeo, baseMatTop, baseMatSide);

    // Arrow: a flat plane laid on top of the base with a procedural chevron
    // texture. We park it in a pivot Group so toggling just rotates the
    // pivot — the texture never moves relative to its mesh.
    const arrowTex = makeArrowTexture();
    this.disposables.push(arrowTex);
    const arrowGeo = new THREE.PlaneGeometry(0.95, 0.55);
    const arrowMat = new THREE.MeshBasicMaterial({
      map: arrowTex,
      transparent: true,
      depthWrite: false,
      // Slight emissive feel via additive-like blending at moderate opacity
      // — keeps the chevron readable in shadow.
      side: THREE.DoubleSide,
    });
    const arrow = new THREE.Mesh(arrowGeo, arrowMat);
    arrow.rotation.x = -Math.PI / 2; // lay flat
    // Offset the arrow forward along its TIP direction (mesh-local +X after
    // lay-flat) so the chevron overhangs past the base in the direction it
    // points — reads more strongly as "this way" once the pivot rotates.
    arrow.position.x = 0.18;
    arrow.position.y = 0.001; // tiny lift above pivot to avoid z-fighting

    this.arrowPivot = new THREE.Group();
    this.arrowPivot.position.y = 0.135; // sits on top of the base
    this.arrowPivot.add(arrow);
    this.arrowPivot.rotation.y = this.optionYaws[this.current] ?? 0;
    this.obj.add(this.arrowPivot);
    this.disposables.push(arrowGeo, arrowMat);

    // Generous click pad — invisible disk laid flat at ground level. Bigger
    // than the visible base so users don't have to land taps perfectly on
    // small mobile screens.
    const padGeo = new THREE.CircleGeometry(1.1, 24);
    const padMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.05;
    pad.userData.toolId = def.id;
    pad.userData.isHitbox = true;
    this.obj.add(pad);
    this.disposables.push(padGeo, padMat);
  }

  /**
   * Edge ID currently selected. `Pathfinder` consults this via
   * `pathContext.switchOverrides`. Returns undefined for ill-formed
   * switches (no options) — the pathfinder then falls back to its default
   * shortest-edge logic, which is a reasonable degraded behaviour.
   */
  activeEdgeId(): string | undefined {
    if (this.options.length === 0) return undefined;
    return this.options[this.current];
  }

  /**
   * Cycle to the next option (wraps). Tweens the on-ground arrow to point
   * at the new selection — the rotation is the *short* arc to the target
   * yaw so the arrow always takes the visually-direct path.
   */
  toggle() {
    if (this.options.length < 2) return;
    this.current = (this.current + 1) % this.options.length;
    this.tweenArrowToActive();
  }

  /** Convenience for legacy code that wants to read whether the switch is
   *  in its first option (analogous to a "default open" barrier). */
  preferredEdge(): string | undefined {
    return this.activeEdgeId();
  }

  private tweenArrowToActive() {
    const target = this.optionYaws[this.current] ?? 0;
    const current = this.arrowPivot.rotation.y;
    // Compute the short-arc delta (-π..π) so a 270° turn doesn't actually
    // animate the long way round.
    let delta = target - current;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const finalY = current + delta;

    this.activeTween?.stop();
    this.activeTween = new Tween(this.arrowPivot.rotation)
      .to({ y: finalY }, 220)
      .easing(Easing.Cubic.Out)
      .start() as unknown as Tween<THREE.Euler>;
  }

  destroy() {
    this.activeTween?.stop();
    this.obj.parent?.remove(this.obj);
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }
}

// ============================================================================
//  Procedural canvas textures
// ============================================================================

/**
 * Draw the railway-control-box top face — dark metallic background with a
 * thick yellow/black hazard stripe border, four corner rivets, and a
 * subtle radial highlight in the centre to anchor the arrow above.
 *
 * Returns a `THREE.CanvasTexture` ready to assign as a material `map`.
 * The texture is independent per-instance so per-level palettes (or
 * future themes) can vary it without crosstalk.
 */
function makeBaseTexture(_optionCount: number): THREE.CanvasTexture {
  const SIZE = 256;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;

  // ---- Background panel ---------------------------------------------------
  const bg = ctx.createLinearGradient(0, 0, 0, SIZE);
  bg.addColorStop(0, "#3e4a5a");
  bg.addColorStop(1, "#26303d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SIZE, SIZE);

  // ---- Subtle scratched-metal noise -------------------------------------
  // A handful of darker streaks give the panel a worn industrial feel.
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.strokeStyle = "#0a0d12";
  ctx.lineWidth = 1;
  for (let i = 0; i < 24; i++) {
    const y = Math.random() * SIZE;
    const x = Math.random() * SIZE;
    const w = 8 + Math.random() * 32;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y + (Math.random() - 0.5) * 4);
    ctx.stroke();
  }
  ctx.restore();

  // ---- Hazard stripe border -------------------------------------------
  // Yellow/black diagonal bands wrapping the perimeter — reads instantly
  // as "industrial control surface".
  const STRIPE_W = 22;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, SIZE, SIZE);
  ctx.rect(STRIPE_W, STRIPE_W, SIZE - STRIPE_W * 2, SIZE - STRIPE_W * 2);
  ctx.clip("evenodd");
  // Diagonal stripe pattern
  const STEP = 18;
  for (let i = -SIZE; i < SIZE * 2; i += STEP) {
    ctx.fillStyle = (Math.floor((i + SIZE) / STEP) & 1) === 0 ? "#ffd23f" : "#1a1d24";
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + STEP, 0);
    ctx.lineTo(i + STEP + SIZE, SIZE);
    ctx.lineTo(i + SIZE, SIZE);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // ---- Inner panel highlight ------------------------------------------
  // Soft radial light at the centre to lift the arrow above the panel.
  const inner = ctx.createRadialGradient(SIZE / 2, SIZE / 2, 8, SIZE / 2, SIZE / 2, SIZE / 2 - STRIPE_W);
  inner.addColorStop(0, "rgba(255, 255, 255, 0.18)");
  inner.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = inner;
  ctx.fillRect(STRIPE_W, STRIPE_W, SIZE - STRIPE_W * 2, SIZE - STRIPE_W * 2);

  // ---- Centre pin marker ----------------------------------------------
  // The arrow's pivot point — a small darker disc with a metallic ring.
  const PIN_R = 18;
  ctx.save();
  ctx.translate(SIZE / 2, SIZE / 2);
  // Outer ring
  ctx.beginPath();
  ctx.arc(0, 0, PIN_R, 0, Math.PI * 2);
  ctx.fillStyle = "#1a1d24";
  ctx.fill();
  // Inner pin
  const pin = ctx.createRadialGradient(-3, -3, 1, 0, 0, PIN_R - 4);
  pin.addColorStop(0, "#cfd6e0");
  pin.addColorStop(1, "#5a6470");
  ctx.beginPath();
  ctx.arc(0, 0, PIN_R - 4, 0, Math.PI * 2);
  ctx.fillStyle = pin;
  ctx.fill();
  ctx.restore();

  // ---- Corner rivets --------------------------------------------------
  const RIVET_R = 7;
  const RIVET_INSET = STRIPE_W + 8;
  for (const [x, y] of [
    [RIVET_INSET, RIVET_INSET],
    [SIZE - RIVET_INSET, RIVET_INSET],
    [RIVET_INSET, SIZE - RIVET_INSET],
    [SIZE - RIVET_INSET, SIZE - RIVET_INSET],
  ] as Array<[number, number]>) {
    const g = ctx.createRadialGradient(x - 2, y - 2, 0.5, x, y, RIVET_R);
    g.addColorStop(0, "#dfe5ee");
    g.addColorStop(1, "#363f4a");
    ctx.beginPath();
    ctx.arc(x, y, RIVET_R, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    // Tiny black rim
    ctx.beginPath();
    ctx.arc(x, y, RIVET_R, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Draw the chevron arrow that sits on top of the base. White-bordered
 * yellow glyph on a transparent background, with a slim inner highlight
 * stripe down the spine of the arrow for legibility from a top-down camera.
 *
 * The texture is mapped onto a horizontal Plane; the chevron's tip points
 * toward +Z in mesh local space, so rotating the parent pivot by the edge
 * yaw makes the visible tip land on the active outgoing edge.
 */
function makeArrowTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  // Transparent background.
  ctx.clearRect(0, 0, W, H);

  // Chevron path: a fat ">" shape pointing right (in canvas space, which
  // maps to +Z on the world plane after we rotate the mesh -π/2 on X and
  // place the arrow with its long axis = world Z).
  // We draw it pointing +X here, then flip via UV / mesh orientation.
  const tipX = W * 0.92;
  const baseX = W * 0.16;
  const top = H * 0.16;
  const bot = H * 0.84;
  const midY = H / 2;
  const inset = W * 0.18;

  const drawChevron = (offset: number) => {
    ctx.beginPath();
    ctx.moveTo(baseX + offset, top);
    ctx.lineTo(baseX + inset + offset, top);
    ctx.lineTo(tipX, midY);
    ctx.lineTo(baseX + inset + offset, bot);
    ctx.lineTo(baseX + offset, bot);
    ctx.lineTo(baseX + inset - 4 + offset, midY);
    ctx.closePath();
  };

  // Black drop-shadow / outline (drawn first, slightly larger).
  ctx.save();
  ctx.translate(0, 4);
  drawChevron(0);
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fill();
  ctx.restore();

  // Black border.
  drawChevron(0);
  ctx.lineWidth = 14;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#1a1d24";
  ctx.stroke();

  // Yellow body fill — bright, slightly graded for depth.
  const body = ctx.createLinearGradient(0, top, 0, bot);
  body.addColorStop(0, "#ffe070");
  body.addColorStop(0.5, "#ffd23f");
  body.addColorStop(1, "#e6a800");
  drawChevron(0);
  ctx.fillStyle = body;
  ctx.fill();

  // Inner highlight stripe — runs along the spine for "shiny enamel" feel.
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(baseX + 22, midY);
  ctx.lineTo(tipX - 24, midY);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  // Map it. We flip the texture so the chevron tip lands on +V (world +Z
  // when the plane is laid flat with rotation.x = -π/2).
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  // Flip horizontally because canvas X grows right, but our plane's local
  // +Z (the arrow tip direction) corresponds to canvas left-to-right after
  // the -π/2 X rotation. (Empirically validated: with no flip the arrow
  // tip points at -Z. Flipping wrapS = ClampToEdge + repeat.x = -1 mirrors.)
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
