import * as THREE from "three";
import { Tween, Easing } from "@tweenjs/tween.js";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

/**
 * U-turn pad. When `armed`, the next time a bus passes the pad's `t` position
 * on its edge, the bus's direction is flipped (`bus.t = 1 - bus.t`,
 * `bus.fromA = !bus.fromA`). The actual flip is performed by GameScene,
 * which also tracks per-bus `uturnTriggered` to prevent re-firing on the
 * same edge until the bus has switched edges.
 *
 * Visual:
 *   - Disc base, scaled and tinted by `armed` state.
 *   - Two curved arrows facing each other (forming a clockwise loop).
 *   - Idle pulse + spinning arrows when armed; static + dim when disarmed.
 */
export class UturnTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;
  armed = false;
  private disc: THREE.Mesh;
  private discMat: THREE.MeshToonMaterial;
  private arrows: THREE.Group;
  private rim: THREE.Mesh;
  private rimMat: THREE.MeshBasicMaterial;
  private pulseT = 0;

  constructor(def: ToolDef, _assets: unknown, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.position.y = 0.05;
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    // Base disc — sits flush on the ground.
    const discGeo = new THREE.CircleGeometry(0.55, 32);
    this.discMat = new THREE.MeshToonMaterial({
      color: 0x6b7280, // gray when disarmed
      transparent: true,
      opacity: 0.85,
    });
    this.disc = new THREE.Mesh(discGeo, this.discMat);
    this.disc.rotation.x = -Math.PI / 2;
    this.disc.position.y = 0.01;
    this.obj.add(this.disc);

    // Glow rim — a slightly larger ring under the disc that pulses when armed.
    const rimGeo = new THREE.RingGeometry(0.55, 0.75, 32);
    this.rimMat = new THREE.MeshBasicMaterial({
      color: 0x46d2ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rim = new THREE.Mesh(rimGeo, this.rimMat);
    this.rim.rotation.x = -Math.PI / 2;
    this.rim.position.y = 0.005;
    this.obj.add(this.rim);

    // Two curved arrows forming a U-turn glyph (semicircle with arrowheads).
    this.arrows = this.buildArrowsGroup();
    this.arrows.position.y = 0.04;
    this.obj.add(this.arrows);

    // Click hitbox — slightly larger than the disc for fat-finger forgiveness.
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(0.85, 24),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.06;
    pad.userData.toolId = def.id;
    this.obj.add(pad);

    this.applyArmedVisual(false);
  }

  /** Build a flat (XZ-plane) glyph showing two arrows curving back on themselves. */
  private buildArrowsGroup(): THREE.Group {
    const g = new THREE.Group();
    const armMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // Two arc segments (top half and bottom half), each with an arrowhead.
    const makeHalfArc = (sign: 1 | -1) => {
      const arcGroup = new THREE.Group();
      const radius = 0.32;
      const segs = 14;
      const arcWidth = 0.06;
      // Build arc as a thin ring slice using a custom buffer geometry.
      const positions: number[] = [];
      const indices: number[] = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI; // 0..PI
        const cs = Math.cos(a);
        const sn = Math.sin(a) * sign;
        positions.push(cs * (radius - arcWidth / 2), 0, sn * (radius - arcWidth / 2));
        positions.push(cs * (radius + arcWidth / 2), 0, sn * (radius + arcWidth / 2));
      }
      for (let i = 0; i < segs; i++) {
        const k = i * 2;
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geom.setIndex(indices);
      geom.computeVertexNormals();
      const arc = new THREE.Mesh(geom, armMat);
      arcGroup.add(arc);

      // Arrowhead at the END of the arc (i = segs).
      const headSize = 0.13;
      const headGeo = new THREE.ConeGeometry(headSize * 0.55, headSize, 4);
      const head = new THREE.Mesh(headGeo, armMat);
      // End point of arc:
      const endA = Math.PI;
      const endX = Math.cos(endA) * radius;
      const endZ = Math.sin(endA) * sign * radius;
      head.position.set(endX, 0, endZ);
      // Cone points along +Y by default; rotate to lie flat (cone tip toward
      // the tangent direction of the arc end, which is along +Z for sign=1).
      head.rotation.x = Math.PI / 2;
      head.rotation.z = sign > 0 ? Math.PI : 0;
      arcGroup.add(head);
      return arcGroup;
    };

    g.add(makeHalfArc(1));
    g.add(makeHalfArc(-1));
    return g;
  }

  toggle(): void {
    this.armed = !this.armed;
    this.applyArmedVisual(true);
  }

  /** Updates colors / opacity to reflect the current `armed` state. */
  private applyArmedVisual(animate: boolean) {
    const targetDisc = this.armed ? 0xb586ff : 0x6b7280;
    const targetRim = this.armed ? 0.6 : 0;
    if (!animate) {
      this.discMat.color.setHex(targetDisc);
      this.rimMat.opacity = targetRim;
      return;
    }
    // Quick color snap, then a small pop on the disc.
    this.discMat.color.setHex(targetDisc);
    new Tween(this.rimMat)
      .to({ opacity: targetRim }, 200)
      .easing(Easing.Cubic.Out)
      .start();
    const start = { s: 1.4 };
    new Tween(start)
      .to({ s: 1.0 }, 240)
      .easing(Easing.Back.Out)
      .onUpdate(({ s }) => {
        this.disc.scale.set(s, s, s);
      })
      .start();
  }

  update(dt: number): void {
    if (!this.armed) return;
    // Spin arrows + breathing pulse on the rim while armed.
    this.arrows.rotation.y += dt * 1.6;
    this.pulseT += dt;
    const pulse = 0.45 + 0.25 * Math.sin(this.pulseT * 4);
    this.rimMat.opacity = pulse;
  }

  destroy(): void {
    this.obj.parent?.remove(this.obj);
  }
}
