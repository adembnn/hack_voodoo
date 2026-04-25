import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";

export class BootScene implements BaseScene {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);

  enter(ctx: SceneContext) {
    void ctx.go("menu");
  }

  exit() {}
  update() {}
}
