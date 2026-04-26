import * as THREE from "three";
import type { AssetLoader } from "../assets/AssetLoader";
import type { ColorKey } from "./types";
import { COLOR_HEX } from "./types";

export class Pickup {
  color: ColorKey;
  edgeId: string;
  t: number;
  fromA: boolean;
  obj: THREE.Object3D;
  taken = false;
  private bobPhase = Math.random() * Math.PI * 2;

  constructor(color: ColorKey, edgeId: string, t: number, fromA: boolean, pos: THREE.Vector3, parent: THREE.Object3D, assets: AssetLoader) {
    this.color = color;
    this.edgeId = edgeId;
    this.t = t;
    this.fromA = fromA;

    this.obj = assets.get("passenger_a");
    this.obj.scale.setScalar(0.25);

    // tint all materials with the pickup color, strip textures so color is pure
    this.obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          const mat = m as THREE.MeshStandardMaterial;
          mat.map = null;
          mat.color.setHex(COLOR_HEX[color]);
          mat.needsUpdate = true;
        }
      }
    });

    this.obj.position.copy(pos);
    this.obj.position.y = 0.45;
    this.obj.castShadow = true;
    parent.add(this.obj);
  }

  update(dt: number) {
    this.bobPhase += dt * 4;
    this.obj.position.y = 0.45 + Math.sin(this.bobPhase) * 0.05;
    this.obj.rotation.y += dt * 0.5;
  }

  destroy() {
    this.obj.parent?.remove(this.obj);
  }
}
