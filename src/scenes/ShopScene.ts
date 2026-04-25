import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import { GameState } from "../game/GameState";

interface ShopItem { key: string; name: string; desc: string; price: number; }

const ITEMS: ShopItem[] = [
  { key: "bus_double", name: "Double Decker", desc: "Hold +1 passenger", price: 200 },
  { key: "bus_articulated", name: "Articulated", desc: "Wider boost zone", price: 350 },
  { key: "powerup_extra", name: "Extra Boosts", desc: "+1 of each powerup", price: 150 },
];

export class ShopScene implements BaseScene {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);

  enter(ctx: SceneContext) {
    this.scene.background = new THREE.Color(0x1a1c30);

    const root = document.createElement("div");
    root.className = "menu-screen";
    const render = () => {
      root.innerHTML = `
        <button class="btn ghost back-btn" data-go="menu">← Back</button>
        <h2 class="menu-title" style="font-size:48px;">Shop</h2>
        <div class="currency-pill">★ ${GameState.currency}</div>
        <div class="shop-grid">
          ${ITEMS.map((it) => this.card(it)).join("")}
        </div>
      `;
      root.querySelectorAll<HTMLButtonElement>("button[data-go]").forEach((btn) => {
        btn.addEventListener("click", () => void ctx.go(btn.dataset.go!));
      });
      root.querySelectorAll<HTMLButtonElement>("button[data-buy]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const key = btn.dataset.buy!;
          const item = ITEMS.find((i) => i.key === key)!;
          if (GameState.isUnlocked(key)) return;
          if (GameState.spend(item.price)) {
            GameState.unlock(key);
            render();
          }
        });
      });
    };
    ctx.uiRoot.appendChild(root);
    render();
  }

  private card(item: ShopItem): string {
    const owned = GameState.isUnlocked(item.key);
    return `
      <div class="shop-card ${owned ? "owned" : ""}">
        <div class="name">${item.name}</div>
        <div class="desc">${item.desc}</div>
        ${owned ? `<div class="badge">Owned</div>` : `
          <div class="price">★ ${item.price}</div>
          <button class="btn small" data-buy="${item.key}">Buy</button>
        `}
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
