import * as THREE from "three";
import { Tween, Easing } from "@tweenjs/tween.js";

export function squash(obj: THREE.Object3D, intensity = 0.25, duration = 220): void {
  const start = obj.scale.clone();
  const squashed = start.clone().multiply(new THREE.Vector3(1 + intensity, 1 - intensity, 1 + intensity));
  new Tween(obj.scale)
    .to(squashed, duration * 0.4)
    .easing(Easing.Quadratic.Out)
    .chain(
      new Tween(obj.scale)
        .to(start, duration * 0.6)
        .easing(Easing.Bounce.Out),
    )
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
