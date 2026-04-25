import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import { GameState } from "../game/GameState";
import { LevelLoader } from "../game/LevelLoader";

export class LevelMapScene implements BaseScene {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
  private loader = new LevelLoader();

  enter(ctx: SceneContext) {
    this.scene.background = new THREE.Color(0x1a1c30);

    const root = document.createElement("div");
    root.className = "menu-screen";
    const ids = this.loader.list();

    root.innerHTML = `
      <button class="btn ghost back-btn" data-go="menu">← Back</button>
      <h2 class="menu-title" style="font-size:48px;">Levels</h2>
      <div class="currency-pill">★ ${GameState.currency}</div>
      <div class="level-map">
        <div class="level-path">
          ${ids.map((id, idx) => this.renderNode(id, idx, ids)).join("")}
        </div>
      </div>
    `;
    ctx.uiRoot.appendChild(root);

    root.querySelectorAll<HTMLButtonElement>("button[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => void ctx.go(btn.dataset.go!));
    });
    root.querySelectorAll<HTMLDivElement>(".level-node:not(.locked)").forEach((node) => {
      node.addEventListener("click", () => {
        const id = node.dataset.id!;
        void ctx.go("game", { levelId: id });
      });
    });
  }

  private renderNode(id: string, idx: number, all: string[]): string {
    const unlocked = GameState.isLevelUnlocked(id, all);
    const progress = GameState.getLevel(id);
    const cls = unlocked ? (progress.cleared ? "level-node cleared" : "level-node") : "level-node locked";
    const stars = "★".repeat(progress.bestStars) + "☆".repeat(3 - progress.bestStars);
    return `
      <div class="level-node-row">
        <div class="${cls}" data-id="${id}">
          <span class="level-num">${idx + 1}</span>
        </div>
        ${unlocked ? `<div class="level-stars">${stars}</div>` : ""}
      </div>
    `;
  }

  exit() {}
  update() {}
  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
