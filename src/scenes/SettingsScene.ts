import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import { GameState } from "../game/GameState";
import { topbarMarkup, bottomNavMarkup, bindChrome, refreshHeartTimer } from "../ui/Chrome";

/**
 * SettingsScene — Voodoo-style settings page.
 *
 * Tan/wood background with chunky tiles for Vibration / Sound, a wide pill
 * row for Notifications, links for Privacy Policy + Restore Purchases.
 * Mirrors the IMG_5453.PNG inspiration screenshot.
 */
export class SettingsScene implements BaseScene {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
  private root?: HTMLDivElement;
  private ctx!: SceneContext;
  private heartTimerInterval: number | null = null;

  enter(ctx: SceneContext) {
    this.ctx = ctx;
    this.scene.background = new THREE.Color(0xc79b5e);

    const root = document.createElement("div");
    root.className = "menu-screen menu-settings solid";
    ctx.uiRoot.appendChild(root);
    this.root = root;
    this.render();

    this.heartTimerInterval = window.setInterval(() => {
      if (this.root) refreshHeartTimer(this.root);
    }, 1000);
  }

  private render() {
    if (!this.root) return;
    const settings = GameState.getSettings();
    const haptics = settings.haptics;
    const sfx = settings.sfx > 0;
    const notif = GameState.getNotifications();

    this.root.innerHTML = `
      ${topbarMarkup()}
      <div class="settings-title-wrap">
        <h1 class="title settings-title">Settings</h1>
      </div>

      <div class="settings-content">
        <div class="settings-card">
          <div class="settings-tile-row">
            <div class="settings-tile">
              <button class="icon-tile ${haptics ? "" : "is-off"}" data-toggle-haptics title="Vibration">📳</button>
              <span class="settings-tile-label">Vibration</span>
            </div>
            <div class="settings-tile">
              <button class="icon-tile ${sfx ? "" : "is-off"}" data-toggle-sfx title="Sound">🔊</button>
              <span class="settings-tile-label">Sound</span>
            </div>
          </div>
        </div>

        <div class="settings-row-wide">
          <span class="row-label"><span class="row-icon">🔔</span> Notification</span>
          <button class="toggle-3d ${notif ? "is-on" : ""}" data-toggle-notif aria-pressed="${notif}"></button>
        </div>

        <button class="settings-link" data-privacy>Privacy Policy</button>

        <button class="btn-3d is-blue" data-restore>Restore Purchases</button>
      </div>

      ${bottomNavMarkup("settings")}
    `;
    this.bindEvents();
  }

  private bindEvents() {
    if (!this.root) return;
    bindChrome({ root: this.root, go: (k) => void this.ctx.go(k) });

    this.root.querySelector<HTMLButtonElement>("[data-toggle-haptics]")?.addEventListener("click", (e) => {
      const cur = GameState.getSettings().haptics;
      GameState.setSetting("haptics", !cur);
      (e.currentTarget as HTMLElement).classList.toggle("is-off", cur);
      if (!cur && navigator.vibrate) navigator.vibrate(20);
    });

    this.root.querySelector<HTMLButtonElement>("[data-toggle-sfx]")?.addEventListener("click", (e) => {
      const cur = GameState.getSettings().sfx > 0;
      GameState.setSetting("sfx", cur ? 0 : 1);
      (e.currentTarget as HTMLElement).classList.toggle("is-off", cur);
    });

    this.root.querySelector<HTMLButtonElement>("[data-toggle-notif]")?.addEventListener("click", (e) => {
      const cur = GameState.getNotifications();
      GameState.setNotifications(!cur);
      const el = e.currentTarget as HTMLElement;
      el.classList.toggle("is-on", !cur);
      el.setAttribute("aria-pressed", String(!cur));
    });

    this.root.querySelector<HTMLButtonElement>("[data-privacy]")?.addEventListener("click", () => {
      this.showStubModal("Privacy Policy", "Demo build — privacy policy lives at the studio's website.");
    });

    this.root.querySelector<HTMLButtonElement>("[data-restore]")?.addEventListener("click", () => {
      this.showStubModal("Restore Purchases", "Nothing to restore on this device.");
    });
  }

  private showStubModal(title: string, body: string) {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.innerHTML = `
      <div class="modal">
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(body)}</p>
        <div class="actions">
          <button class="btn-3d is-green is-block" data-close>OK</button>
        </div>
      </div>
    `;
    if (this.root) this.root.appendChild(overlay);
    overlay.querySelector<HTMLButtonElement>("[data-close]")?.addEventListener("click", () => overlay.remove());
  }

  exit() {
    if (this.heartTimerInterval !== null) {
      clearInterval(this.heartTimerInterval);
      this.heartTimerInterval = null;
    }
    if (this.root) this.root.remove();
  }
  update() {}
  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
