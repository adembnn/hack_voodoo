import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import { setupToonLighting } from "../game/fx/ToonLights";

export class MainMenuScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private bus?: THREE.Object3D;
  private elapsed = 0;

  constructor() {
    this.scene.background = new THREE.Color(0x1a1c30);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
    this.camera.position.set(0, 4, 7);
    this.camera.lookAt(0, 0.4, 0);
  }

  enter(ctx: SceneContext) {
    setupToonLighting(this.scene);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(8, 32),
      new THREE.MeshToonMaterial({ color: 0x2a2c45 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const bus = ctx.assets.get("bus_basic");
    bus.position.set(0, 0.2, 0);
    bus.scale.set(2, 2, 2);
    this.scene.add(bus);
    this.bus = bus;

    const root = document.createElement("div");
    root.className = "menu-screen transparent";
    root.innerHTML = `
      <h1 class="menu-title">PathFlow</h1>
      <div class="menu-subtitle">Bus puzzles. Big feels.</div>
      <div class="menu-stack">
        <button class="btn" data-go="levelmap">Play</button>
        <button class="btn secondary" data-go="shop">Shop</button>
        <button class="btn ghost" data-go="editor">Editor</button>
      </div>
    `;
    ctx.uiRoot.appendChild(root);
    root.querySelectorAll<HTMLButtonElement>("button[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.go!;
        void ctx.go(target);
      });
    });
  }

  exit() {}

  update(dt: number) {
    this.elapsed += dt;
    if (this.bus) {
      this.bus.rotation.y = Math.sin(this.elapsed * 0.6) * 0.5;
      this.bus.position.y = 0.2 + Math.sin(this.elapsed * 2) * 0.04;
    }
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
