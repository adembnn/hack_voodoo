import * as THREE from "three";
import { Tween, Easing } from "@tweenjs/tween.js";

export function squash(obj: THREE.Object3D, intensity = 0.25, duration = 220): void {
  // Save the rest scale once — never re-capture mid-animation to avoid compounding growth.
  if (!obj.userData.restScale) obj.userData.restScale = obj.scale.clone();
  const rest = obj.userData.restScale as THREE.Vector3;
  const sq = { x: rest.x * (1 + intensity), y: rest.y * (1 - intensity), z: rest.z * (1 + intensity) };
  const rt = { x: rest.x, y: rest.y, z: rest.z };
  new Tween(obj.scale)
    .to(sq, duration * 0.4)
    .easing(Easing.Quadratic.Out)
    .chain(new Tween(obj.scale).to(rt, duration * 0.6).easing(Easing.Bounce.Out))
    .start();
}

export function popIn(obj: THREE.Object3D, duration = 280): void {
  const target = obj.scale.clone();
  obj.scale.set(0.001, 0.001, 0.001);
  new Tween(obj.scale)
    .to(target, duration)
    .easing(Easing.Back.Out)
    .start();
}
