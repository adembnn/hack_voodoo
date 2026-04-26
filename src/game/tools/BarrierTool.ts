import * as THREE from "three";
import { Tween, Easing } from "@tweenjs/tween.js";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

const ARM_NAME = "mesh_rep_0_ori_repair_quadobj_1";

export class BarrierTool implements Tool {
  def: ToolDef;
  obj: THREE.Group;
  raised = false;
  private arm: THREE.Object3D | null = null;
  private pivot: THREE.Group | null = null;
  private activeTween?: Tween<THREE.Euler>;

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3, yaw: number) {
    this.def = def;
    this.obj = new THREE.Group();
    this.obj.position.copy(pos);
    this.obj.rotation.y = yaw + Math.PI / 2;
    this.obj.userData.toolId = def.id;
    parent.add(this.obj);

    const visual = assets.get("tool_barrier");
    visual.scale.setScalar(1.25);
    this.obj.add(visual);

    visual.traverse((child) => {
      if (child.name === ARM_NAME) this.arm = child;
    });

    // Log geometry bbox to find hinge position
    const mesh = this.arm as THREE.Mesh | null;
    if (mesh?.geometry) {
      mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox!;
      console.log("[barrier] geom bbox min:", bb.min.toArray().map(v => +v.toFixed(3)), "max:", bb.max.toArray().map(v => +v.toFixed(3)));
    }

    // Click zone
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(1.1, 24),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.05;
    pad.userData.toolId = def.id;
    this.obj.add(pad);

  }

  toggle() {
    // Build pivot on first toggle (world matrices are ready after first render)
    if (!this.pivot && this.arm) {
      const mesh = this.arm as THREE.Mesh;
      if (mesh.geometry) {
        mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox!;

        // Arm extends along Z. Hinge = the Z end closest to 0 (attachment to post).
        const hingeX = (bb.min.x + bb.max.x) / 2;
        const hingeY = (bb.min.y + bb.max.y) / 2;
        const hingeZ = Math.abs(bb.min.z) < Math.abs(bb.max.z) ? bb.min.z : bb.max.z;
        const hinge = new THREE.Vector3(hingeX, hingeY, hingeZ);

        console.log("[barrier] hinge at geom local:", hinge.toArray().map(v => +v.toFixed(3)));

        // Create pivot at hinge position in arm's parent local space
        // (arm.position = [0,0,0], so geom local ≈ parent local before scale)
        const armParent = this.arm.parent!;
        this.pivot = new THREE.Group();
        this.pivot.position.copy(hinge);
        armParent.add(this.pivot);

        armParent.remove(this.arm);
        this.arm.position.sub(hinge);
        this.pivot.add(this.arm);
      }
    }

    this.raised = !this.raised;
    const target = this.raised ? Math.PI / 2 : 0;
    const rotObj = this.pivot ?? this.arm ?? this.obj;

    this.activeTween?.stop();
    this.activeTween = new Tween(rotObj.rotation)
      .to({ x: target }, 160)
      .easing(Easing.Cubic.Out)
      .start() as unknown as Tween<THREE.Euler>;
  }

  isBlocked(): boolean { return !this.raised; }

  destroy() { this.obj.parent?.remove(this.obj); }
}
