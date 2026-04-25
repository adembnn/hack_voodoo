import * as THREE from "three";

interface Particle {
  obj: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class ParticleBurst {
  private active: Particle[] = [];
  private group: THREE.Group;

  constructor(parent: THREE.Object3D) {
    this.group = new THREE.Group();
    parent.add(this.group);
  }

  emit(pos: THREE.Vector3, color: number, count = 12) {
    const geo = new THREE.SphereGeometry(0.08, 6, 6);
    for (let i = 0; i < count; i++) {
      const m = new THREE.MeshToonMaterial({ color });
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.copy(pos);
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.5 + Math.random() * 2;
      const vel = new THREE.Vector3(
        Math.cos(angle) * speed,
        1.5 + Math.random() * 2.5,
        Math.sin(angle) * speed,
      );
      this.group.add(mesh);
      this.active.push({ obj: mesh, vel, life: 0, maxLife: 0.6 + Math.random() * 0.3 });
    }
  }

  update(dt: number) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.group.remove(p.obj);
        (p.obj.material as THREE.Material).dispose();
        this.active.splice(i, 1);
        continue;
      }
      p.vel.y -= 9 * dt;
      p.obj.position.addScaledVector(p.vel, dt);
      const k = 1 - p.life / p.maxLife;
      p.obj.scale.setScalar(k);
      const m = p.obj.material as THREE.MeshToonMaterial;
      m.opacity = k;
      m.transparent = true;
    }
  }

  dispose() {
    for (const p of this.active) {
      this.group.remove(p.obj);
      (p.obj.material as THREE.Material).dispose();
    }
    this.active = [];
    this.group.parent?.remove(this.group);
  }
}
