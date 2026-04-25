import * as THREE from "three";
import type { PathGraph } from "./PathGraph";

interface EdgeArrows {
  group: THREE.Group;
  arrows: THREE.Mesh[];
  fromA: boolean;
  active: boolean;
  length: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

const ACTIVE_COLOR = 0xffe066;
const IDLE_COLOR = 0x4a5172;

export class FlowField {
  private byEdge = new Map<string, EdgeArrows>();
  private offset = 0;

  build(graph: PathGraph, parent: THREE.Object3D) {
    for (const e of graph.edges.values()) {
      const group = new THREE.Group();
      const arrows: THREE.Mesh[] = [];
      const count = Math.max(2, Math.floor(e.length / 0.9));
      const geo = new THREE.ConeGeometry(0.13, 0.28, 4);
      for (let i = 0; i < count; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: IDLE_COLOR, transparent: true, opacity: 0.5 });
        const m = new THREE.Mesh(geo, mat);
        m.rotation.z = -Math.PI / 2;
        group.add(m);
        arrows.push(m);
      }
      parent.add(group);
      this.byEdge.set(e.def.id, {
        group,
        arrows,
        fromA: true,
        active: false,
        length: e.length,
        ax: e.a.pos3.x,
        az: e.a.pos3.z,
        bx: e.b.pos3.x,
        bz: e.b.pos3.z,
      });
    }
  }

  resetActive() {
    for (const ea of this.byEdge.values()) {
      ea.active = false;
      for (const a of ea.arrows) {
        const mat = a.material as THREE.MeshBasicMaterial;
        mat.color.setHex(IDLE_COLOR);
        mat.opacity = 0.35;
      }
    }
  }

  setActive(edgeId: string, fromA: boolean) {
    const ea = this.byEdge.get(edgeId);
    if (!ea) return;
    ea.fromA = fromA;
    ea.active = true;
    for (const a of ea.arrows) {
      const mat = a.material as THREE.MeshBasicMaterial;
      mat.color.setHex(ACTIVE_COLOR);
      mat.opacity = 0.95;
    }
  }

  update(dt: number) {
    this.offset = (this.offset + dt * 0.6) % 1;
    for (const ea of this.byEdge.values()) {
      const ax = ea.fromA ? ea.ax : ea.bx;
      const az = ea.fromA ? ea.az : ea.bz;
      const bx = ea.fromA ? ea.bx : ea.ax;
      const bz = ea.fromA ? ea.bz : ea.az;
      const dx = bx - ax;
      const dz = bz - az;
      const yaw = Math.atan2(dx, dz);
      const len = ea.length;
      const n = ea.arrows.length;
      for (let i = 0; i < n; i++) {
        const u = ((i + this.offset * (ea.active ? 1 : 0.25)) / n) % 1;
        const fx = ax + dx * u;
        const fz = az + dz * u;
        ea.arrows[i].position.set(fx, 0.18, fz);
        ea.arrows[i].rotation.y = yaw;
      }
    }
  }

  dispose(parent: THREE.Object3D) {
    for (const ea of this.byEdge.values()) {
      parent.remove(ea.group);
      for (const a of ea.arrows) (a.material as THREE.Material).dispose();
    }
    this.byEdge.clear();
  }
}
