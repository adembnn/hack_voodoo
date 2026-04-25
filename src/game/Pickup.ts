import * as THREE from "three";
import type { ColorKey } from "./types";
import { COLOR_HEX } from "./types";

export class Pickup {
  color: ColorKey;
  edgeId: string;
  t: number;
  fromA: boolean;
  obj: THREE.Group;
  taken = false;
  private bobPhase = Math.random() * Math.PI * 2;
  private body: THREE.Mesh;
  private head: THREE.Mesh;

  constructor(color: ColorKey, edgeId: string, t: number, fromA: boolean, pos: THREE.Vector3, parent: THREE.Object3D) {
    this.color = color;
    this.edgeId = edgeId;
    this.t = t;
    this.fromA = fromA;

    this.obj = new THREE.Group();
    const mat = new THREE.MeshToonMaterial({ color: COLOR_HEX[color] });
    this.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.18, 4, 8), mat);
    this.body.position.y = 0.22;
    this.body.castShadow = true;
    this.head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), mat);
    this.head.position.y = 0.46;
    this.head.castShadow = true;
    this.obj.add(this.body);
    this.obj.add(this.head);
    this.obj.position.copy(pos);
    parent.add(this.obj);
  }

  update(dt: number) {
    this.bobPhase += dt * 4;
    this.obj.position.y = Math.sin(this.bobPhase) * 0.05;
    this.obj.rotation.y += dt * 0.5;
  }

  destroy() {
    this.obj.parent?.remove(this.obj);
  }
}
