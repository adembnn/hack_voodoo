import * as THREE from "three";

export class ScreenShake {
  private trauma = 0;
  private decay = 1.6;
  // Slightly punchier than before to keep the impact feel now that offsets
  // no longer accumulate (the previous bug made the shake look more violent
  // than the underlying values because each frame's offset was added on top
  // of all the previous ones).
  private maxOffset = 0.55;
  private maxRot = 0.06;
  private offset = new THREE.Vector3();
  private rot = 0;
  // Track the last offset/rotation actually applied to the camera so we can
  // revert it on the next frame. Without this, repeated collisions cause
  // each random offset to accumulate (and the final offset is never undone
  // once trauma reaches 0), making the camera drift away permanently.
  private lastAppliedOffset = new THREE.Vector3();
  private lastAppliedRot = 0;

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
    // Always revert the previous frame's shake first so the camera returns
    // to its base transform every frame. Then apply the new shake (which is
    // zero when trauma has decayed), so on no-shake frames we leave the
    // camera exactly where the scene placed it.
    camera.position.x -= this.lastAppliedOffset.x;
    camera.position.y -= this.lastAppliedOffset.y;
    camera.position.z -= this.lastAppliedOffset.z;
    camera.rotation.z -= this.lastAppliedRot;

    camera.position.x += this.offset.x;
    camera.position.y += this.offset.y;
    camera.rotation.z += this.rot;

    this.lastAppliedOffset.copy(this.offset);
    this.lastAppliedRot = this.rot;
  }
}
