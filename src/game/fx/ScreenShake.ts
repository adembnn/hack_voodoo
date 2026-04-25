import * as THREE from "three";

export class ScreenShake {
  private trauma = 0;
  private decay = 1.6;
  private maxOffset = 0.4;
  private maxRot = 0.04;
  private offset = new THREE.Vector3();
  private rot = 0;

  add(amount: number) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  update(dt: number) {
    if (this.trauma <= 0) {
      this.offset.set(0, 0, 0);
      this.rot = 0;
      return;
    }
    const t2 = this.trauma * this.trauma;
    this.offset.set(
      (Math.random() * 2 - 1) * this.maxOffset * t2,
      (Math.random() * 2 - 1) * this.maxOffset * t2,
      0,
    );
    this.rot = (Math.random() * 2 - 1) * this.maxRot * t2;
    this.trauma = Math.max(0, this.trauma - this.decay * dt);
  }

  applyTo(camera: THREE.Camera) {
    if (this.trauma <= 0) return;
    camera.position.x += this.offset.x;
    camera.position.y += this.offset.y;
    camera.rotation.z += this.rot;
  }
}
