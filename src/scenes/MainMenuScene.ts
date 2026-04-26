import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import { setupToonLighting } from "../game/fx/ToonLights";
import { GameState } from "../game/GameState";
import { LevelLoader } from "../game/LevelLoader";
import { DailyChallenge } from "../game/DailyChallenge";
import { DailyRewards } from "../game/DailyRewards";
import { topbarMarkup, bottomNavMarkup, bindChrome, refreshHeartTimer } from "../ui/Chrome";
import { clickSound } from "../ui/microPress";

const FLOWER_COLORS = [0xff5b8a, 0xff9148, 0xffd23f, 0xa479e0, 0xff8aa3, 0xff5b5b];

/** Reward per popped balloon. */
const BALLOON_COIN_REWARD = 500;
/**
 * Persistent set of balloon ids that the player has already popped during the
 * current "menu session". A balloon stays popped (no respawn) until the
 * player **launches a new game** — at that moment we reset this set.
 * Module-level so it survives the menu → shop → menu navigation loop.
 */
const poppedBalloons = new Set<string>();

/** Called from `startLaunch()` when the player taps "Tap to play". */
function resetBalloonsForNextSession() {
  poppedBalloons.clear();
}

/**
 * MainMenuScene — Voodoo Candy diorama.
 *
 * A small 3D world built from the existing GLB assets: rolling green hills,
 * a winding cream road into the distance, a row of trees flanking it, and
 * a small bus driving away from the camera. Sky-blue background with CSS
 * clouds layered on top of the canvas via the DOM.
 *
 * The DOM (topbar, big PLAY button, bottom nav) sits on top with cream
 * surfaces — the colorful 3D world is the framing background.
 */
export class MainMenuScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private bus?: THREE.Object3D;
  private trees: THREE.Object3D[] = [];
  private elapsed = 0;
  private root?: HTMLDivElement;
  private heartTimerInterval: number | null = null;
  // ----- Launch animation state -----
  // The "tap to play" CTA fires a 1.1s sequence: bus accelerates away,
  // explodes in a particle burst + screen flash, then we transition to
  // the game scene. Tracked via a non-null `launchTimer` (seconds).
  private launchTimer: number | null = null;
  private launchStartZ = -3.5;
  private launchTargetLevel: string | null = null;
  private launchCtx: SceneContext | null = null;
  private launchFlash: HTMLDivElement | null = null;
  private busRestY = 0.05; // y after snapToGround()

  constructor() {
    this.scene.background = new THREE.Color(0x9fd9f5);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 80);
    // Slightly low + back camera, looking past the bus into the distance.
    // Pulled further back + tilted lower so the bus reads as a small toy
    // in the middle of a wide diorama, not the hero of the frame.
    this.camera.position.set(0, 4.2, 9);
    this.camera.lookAt(0, 0.4, -4);
  }

  enter(ctx: SceneContext) {
    setupToonLighting(this.scene);

    // ============================================================
    //                       3D world
    // ============================================================

    // Vertical sky gradient on a large plane far behind everything.
    this.scene.add(this.makeSkyPlane());

    // Rolling green ground that reaches well past the camera frustum.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 120, 1, 1),
      new THREE.MeshToonMaterial({ color: 0x8acf5e }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Cream road running from foreground to vanishing point.
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 30),
      new THREE.MeshToonMaterial({ color: 0xf2dfb1 }),
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.005, -8);
    road.receiveShadow = true;
    this.scene.add(road);

    // Hills in the distance — three flattened spheres of varying radius.
    const hillMat = new THREE.MeshToonMaterial({ color: 0x6dba47 });
    const hill = (x: number, z: number, r: number) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), hillMat);
      m.position.set(x, -r * 0.55, z);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };
    this.scene.add(hill(-7, -16, 4.5));
    this.scene.add(hill( 8, -18, 5.0));
    this.scene.add(hill( 0, -22, 6.0));
    this.scene.add(hill(-12, -10, 3.0));
    this.scene.add(hill( 13, -12, 3.5));

    // Trees flanking the road at increasing distances.
    // Big & bright — towering pines that frame the road.
    const treePositions: { x: number; z: number; s: number }[] = [
      { x: -2.8, z:  1.8, s: 1.9 },
      { x:  2.8, z:  1.5, s: 2.0 },
      { x: -3.6, z: -1.5, s: 2.4 },
      { x:  3.7, z: -1.0, s: 2.1 },
      { x: -4.4, z: -4.5, s: 2.7 },
      { x:  4.2, z: -4.2, s: 2.4 },
      { x: -5.4, z: -7.5, s: 2.1 },
      { x:  5.2, z: -8.0, s: 2.2 },
      { x: -6.6, z: -11,  s: 1.6 },
      { x:  6.2, z: -11,  s: 1.7 },
    ];
    for (const t of treePositions) {
      const tree = ctx.assets.get("env_tree");
      // Tree GLB origin appears centered; lift proportionally to scale so
      // trunks rest on the ground. We keep the GLB's original materials
      // and textures so the trees match their authored look — but we still
      // disable shadow casting/receiving so they don't darken under the
      // toon lighting.
      tree.position.set(t.x, t.s * 0.8, t.z);
      tree.scale.setScalar(t.s);
      tree.rotation.y = Math.random() * Math.PI * 2;
      tree.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = false;
          o.receiveShadow = false;
        }
      });
      this.scene.add(tree);
      this.trees.push(tree);
    }

    // ============================================================
    //                 Colorful "addiction" garnish
    // ============================================================

    // (No 3D wildflowers — kept the ground clean and use CSS twinkling
    // stars + balloons + sun rays for the colorful feel instead.)

    // Big cartoon sun (3D sphere) — DOM `.sun-rays` adds the halo on top.
    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xffd75e }),
    );
    sun.position.set(8, 7, -16);
    this.scene.add(sun);

    // Bus — small, mid-distance, idling on the road, FACING the camera so
    // when the launch animation kicks in it can drive forward AT us.
    const bus = ctx.assets.get("bus_basic");
    bus.scale.setScalar(0.25);
    bus.rotation.y = 0;                  // face camera (toward +Z / towards us)
    bus.position.set(0, 0, this.launchStartZ);
    this.scene.add(bus);
    this.snapToGround(bus, 0.012);       // road plane is at y=0.005, leave 7mm clearance
    this.busRestY = bus.position.y;
    this.bus = bus;

    // ============================================================
    //                       DOM overlay
    // ============================================================

    const loader = new LevelLoader();
    const ids = loader.list();
    // The "current" level is the first level the player can still progress on:
    //   - first uncleared level *that is unlocked* (≥ 2★ on the previous one)
    //   - else the last cleared level with < 3★ (so the player can keep
    //     improving and unlock the next one)
    //   - else the very last unlocked level
    const firstUnlockedUncleared = ids.findIndex(
      (id) => GameState.isLevelUnlocked(id, ids) && !GameState.getLevel(id).cleared,
    );
    let currentIdx = firstUnlockedUncleared;
    if (currentIdx < 0) {
      // No new level to clear: send the player back to the latest cleared
      // level that still has room for improvement (so they can grind for the
      // 2★ that unlocks the next one).
      currentIdx = (() => {
        for (let i = ids.length - 1; i >= 0; i--) {
          const p = GameState.getLevel(ids[i]);
          if (p.cleared && p.bestStars < 3) return i;
        }
        return ids.length - 1;
      })();
    }
    if (currentIdx < 0) currentIdx = 0;
    const currentId = ids[currentIdx] ?? ids[0] ?? "level_001";
    const levelNum = currentIdx + 1;

    // Daily challenge level (still used by GameScene end-of-level flow); the
    // 🎁 icon no longer launches it.
    void DailyChallenge.getToday();
    const rewardClaimable = DailyRewards.getStatus().claimable;

    const root = document.createElement("div");
    root.className = "menu-screen menu-home transparent";
    root.innerHTML = `
      <div class="sky-clouds" aria-hidden="true">
        <span class="cloud cloud-1">☁</span>
        <span class="cloud cloud-2">☁</span>
        <span class="cloud cloud-3">☁</span>
        <span class="cloud cloud-4">☁</span>
      </div>
      <div class="sun-rays" aria-hidden="true"></div>
      <div class="sky-stars" aria-hidden="true">
        ${Array.from({ length: 14 }).map((_, i) => `<span class="sk-star sk-${i + 1}">★</span>`).join("")}
      </div>
      <div class="home-balloons">
        <span class="balloon b1 ${poppedBalloons.has("b1") ? "is-popped" : ""}" data-balloon="b1" role="button" aria-label="Pop balloon for 500 coins">🎈</span>
        <span class="balloon b2 ${poppedBalloons.has("b2") ? "is-popped" : ""}" data-balloon="b2" role="button" aria-label="Pop balloon for 500 coins">🎈</span>
        <span class="balloon b3 ${poppedBalloons.has("b3") ? "is-popped" : ""}" data-balloon="b3" role="button" aria-label="Pop balloon for 500 coins">🎈</span>
        <span class="balloon b4 ${poppedBalloons.has("b4") ? "is-popped" : ""}" data-balloon="b4" role="button" aria-label="Pop balloon for 500 coins">🎈</span>
      </div>
      ${topbarMarkup()}

      <button class="daily-gift ${rewardClaimable ? "is-claimable" : ""}" data-daily-rewards aria-label="Daily reward">
        <span class="daily-gift-icon">🎁</span>
        <span class="daily-gift-label">Daily</span>
        ${rewardClaimable ? `<span class="daily-gift-pulse" aria-hidden="true"></span>` : ""}
      </button>

      <button class="editor-btn" data-editor aria-label="Level editor">
        <span class="editor-btn-icon">🛠️</span>
        <span class="editor-btn-label">Editor</span>
      </button>

      <button class="mylevels-btn" data-mylevels aria-label="My levels">
        <span class="mylevels-btn-icon">📚</span>
        <span class="mylevels-btn-label">My&nbsp;Levels</span>
      </button>

      <button class="levels-btn" data-levels aria-label="Levels map">
        <span class="levels-btn-icon">🗺️</span>
        <span class="levels-btn-label">Levels</span>
      </button>

      <div class="mylevels-modal" data-mylevels-modal aria-hidden="true">
        <div class="mylevels-card">
          <button class="mylevels-close" data-mylevels-close aria-label="Close">✕</button>
          <h3 class="mylevels-title">My Levels</h3>
          <div class="mylevels-list" data-mylevels-list></div>
        </div>
      </div>

      <div class="daily-rewards-modal" data-daily-rewards-modal aria-hidden="true">
        <div class="daily-rewards-card">
          <button class="daily-rewards-close" data-daily-rewards-close aria-label="Close">✕</button>
          <div class="daily-rewards-body" data-daily-rewards-body></div>
        </div>
      </div>

      <div class="home-spacer"></div>

      <div class="home-cta-wrap">
        <div class="home-cta-aura" aria-hidden="true"></div>
        <button class="btn-3d is-green home-cta is-bouncy" data-play data-level="${currentId}">
          <span class="cta-eyebrow">Tap to play</span>
          <span class="cta-main">Level ${levelNum}</span>
        </button>
        <div class="home-cta-confetti" aria-hidden="true">
          <span class="conf c1">★</span><span class="conf c2">●</span><span class="conf c3">▲</span>
          <span class="conf c4">★</span><span class="conf c5">●</span><span class="conf c6">★</span>
        </div>
      </div>

      <div class="home-spacer-bottom-sm"></div>
      ${bottomNavMarkup("home")}

      <div class="launch-flash" data-launch-flash aria-hidden="true"></div>
      <div class="launch-burst" data-launch-burst aria-hidden="true">
        ${this.buildSparks(48)}
      </div>
    `;
    ctx.uiRoot.appendChild(root);
    this.root = root;
    this.launchFlash = root.querySelector<HTMLDivElement>("[data-launch-flash]");

    bindChrome({ root, go: (k) => void ctx.go(k) });
    root.querySelector<HTMLButtonElement>("[data-play]")?.addEventListener("click", (e) => {
      if (this.launchTimer !== null) return; // already launching
      const id = (e.currentTarget as HTMLButtonElement).dataset.level!;
      this.startLaunch(ctx, id);
    });
    root.querySelector<HTMLButtonElement>("[data-daily-rewards]")?.addEventListener("click", () => {
      if (this.launchTimer !== null) return;
      this.openDailyRewardsModal();
    });
    root.querySelector<HTMLButtonElement>("[data-editor]")?.addEventListener("click", () => {
      if (this.launchTimer !== null) return;
      void ctx.go("editor");
    });
    root.querySelector<HTMLButtonElement>("[data-mylevels]")?.addEventListener("click", () => {
      if (this.launchTimer !== null) return;
      this.openMyLevelsModal(ctx);
    });
    root.querySelector<HTMLButtonElement>("[data-levels]")?.addEventListener("click", () => {
      if (this.launchTimer !== null) return;
      void ctx.go("levelmap");
    });
    root.querySelector<HTMLButtonElement>("[data-mylevels-close]")?.addEventListener("click", () => {
      this.closeMyLevelsModal();
    });
    root.querySelector<HTMLDivElement>("[data-mylevels-modal]")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) this.closeMyLevelsModal();
    });
    root.querySelector<HTMLButtonElement>("[data-daily-rewards-close]")?.addEventListener("click", () => {
      this.closeDailyRewardsModal();
    });
    root.querySelector<HTMLDivElement>("[data-daily-rewards-modal]")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) this.closeDailyRewardsModal();
    });

    this.bindBalloons(root);

    this.heartTimerInterval = window.setInterval(() => {
      if (this.root) refreshHeartTimer(this.root);
    }, 1000);
  }

  /**
   * Each balloon on the home screen can be popped once for `BALLOON_COIN_REWARD`.
   * Popped balloons stay popped until `startLaunch()` runs (player taps Play),
   * which clears the `poppedBalloons` set. This means navigating to the shop
   * or settings and coming back doesn't grant a fresh batch — by design.
   */
  private bindBalloons(root: HTMLDivElement) {
    root.querySelectorAll<HTMLSpanElement>("[data-balloon]").forEach((el) => {
      const id = el.dataset.balloon!;
      if (poppedBalloons.has(id)) return;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (poppedBalloons.has(id) || el.classList.contains("is-popped")) return;
        poppedBalloons.add(id);
        el.classList.add("is-popped");
        GameState.addCurrency(BALLOON_COIN_REWARD);
        clickSound(0.85, 0.45);

        // "+500 🚌" floats up from the balloon's center for ~900 ms.
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const pop = document.createElement("div");
        pop.className = "score-pop balloon-pop";
        pop.textContent = `+${BALLOON_COIN_REWARD} 🚌`;
        pop.style.left = `${cx}px`;
        pop.style.top = `${cy}px`;
        pop.style.color = "#ffd23f";
        document.body.appendChild(pop);
        setTimeout(() => pop.remove(), 950);

        // Visually nudge the topbar coin pill so the new amount is obvious.
        const coinPill = root.querySelector<HTMLElement>("#coin-pill");
        if (coinPill) {
          coinPill.classList.remove("is-flash");
          void coinPill.offsetWidth;
          coinPill.classList.add("is-flash");
          const valueEl = coinPill.querySelector<HTMLElement>(".pill-value");
          if (valueEl) valueEl.textContent = String(GameState.currency);
        }
      });
    });
  }

  /**
   * Force every mesh in the tree to a single uniform colour AND switch to a
   * MeshBasicMaterial so the trees never get darkened by lighting / shadow
   * receiving. Also disable shadow casting/receiving so they read as bright,
   * flat cartoon props rather than dark silhouettes.
   */
  private recolorTree(tree: THREE.Object3D) {
    const trunk = new THREE.Color(0x8a5a2e);   // warm caramel
    const leaves = new THREE.Color(0x6fc340);  // bright vivid green
    let hasSetTrunk = false;
    tree.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = false;
      o.receiveShadow = false;
      // Heuristic: the smallest-bbox mesh is the trunk; everything bigger is leaves.
      o.geometry.computeBoundingSphere();
      const r = o.geometry.boundingSphere?.radius ?? 1;
      const target = !hasSetTrunk && r < 0.35 ? trunk : leaves;
      if (!hasSetTrunk && r < 0.35) hasSetTrunk = true;
      // Replace material with a flat MeshBasicMaterial so light/shadow has zero effect.
      o.material = new THREE.MeshBasicMaterial({ color: target });
    });
  }

  /**
   * Compute the world-space bounding box of `obj` (after current scale) and
   * offset it vertically so its bottom sits exactly at `targetY`.
   */
  private snapToGround(obj: THREE.Object3D, targetY: number) {
    const box = new THREE.Box3().setFromObject(obj);
    if (!isFinite(box.min.y)) return;
    const dy = targetY - box.min.y;
    obj.position.y += dy;
  }

  /**
   * Generates `count` star-spark spans with random trajectories, sizes and
   * colors, baked into inline CSS custom properties. Used by the launch
   * sequence so we can show a much larger, denser burst than what static
   * `.sp-N` rules can give us.
   */
  private buildSparks(count: number): string {
    const colors = ["#ffd23f", "#ff5b8a", "#4ab1ee", "#a479e0", "#ff8aa3", "#94d76b", "#ffa83a", "#ffffff"];
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      // Inner ring vs outer ring: half the sparks travel further.
      const isOuter = i % 2 === 0;
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const dist = isOuter ? 320 + Math.random() * 200 : 140 + Math.random() * 120;
      const tx = Math.cos(angle) * dist;
      const ty = Math.sin(angle) * dist - 30; // slight upward bias
      const color = colors[i % colors.length];
      const delay = Math.floor(Math.random() * 80);
      const size = isOuter ? 28 + Math.random() * 16 : 18 + Math.random() * 10;
      const rot = (Math.random() - 0.5) * 1080;
      const style =
        `--tx:${tx.toFixed(0)}px;--ty:${ty.toFixed(0)}px;--rot:${rot.toFixed(0)}deg;` +
        `font-size:${size.toFixed(0)}px;color:${color};animation-delay:${delay}ms;`;
      const glyph = isOuter ? "★" : (i % 5 === 0 ? "✦" : "★");
      out.push(`<span class="spark" style="${style}">${glyph}</span>`);
    }
    return out.join("");
  }

  /**
   * Open the "My Levels" modal and render the list of locally saved user
   * levels. Each row exposes Play / Edit / Delete actions. Closes when the
   * user taps the backdrop, the close button, or selects an action.
   */
  private openMyLevelsModal(ctx: SceneContext) {
    if (!this.root) return;
    const modal = this.root.querySelector<HTMLDivElement>("[data-mylevels-modal]");
    const list = this.root.querySelector<HTMLDivElement>("[data-mylevels-list]");
    if (!modal || !list) return;

    const entries = LevelLoader.listMyLevels().sort((a, b) => b.savedAt - a.savedAt);
    if (entries.length === 0) {
      list.innerHTML = `
        <div class="mylevels-empty">
          <div class="mylevels-empty-icon">🛠️</div>
          <div class="mylevels-empty-title">No levels yet</div>
          <div class="mylevels-empty-sub">Open the editor to create one.</div>
          <button class="btn-3d is-purple mylevels-empty-cta" data-mylevels-go-editor>Open editor</button>
        </div>
      `;
      list.querySelector<HTMLButtonElement>("[data-mylevels-go-editor]")?.addEventListener("click", () => {
        this.closeMyLevelsModal();
        void ctx.go("editor");
      });
    } else {
      list.innerHTML = entries
        .map((e) => {
          const date = new Date(e.savedAt);
          const stamp = `${date.toLocaleDateString()} · ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
          const safeName = (e.name || "Untitled").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
          return `
            <div class="mylevels-row" data-row-id="${e.id}">
              <div class="mylevels-row-info">
                <div class="mylevels-row-name">${safeName}</div>
                <div class="mylevels-row-meta">${stamp}</div>
              </div>
              <div class="mylevels-row-actions">
                <button class="mylevels-action is-play"   data-action="play"   data-id="${e.id}" aria-label="Play">▶</button>
                <button class="mylevels-action is-edit"   data-action="edit"   data-id="${e.id}" aria-label="Edit">✎</button>
                <button class="mylevels-action is-delete" data-action="delete" data-id="${e.id}" aria-label="Delete">🗑</button>
              </div>
            </div>
          `;
        })
        .join("");

      list.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const id = btn.dataset.id!;
          switch (btn.dataset.action) {
            case "play":
              this.closeMyLevelsModal();
              void ctx.go("game", { levelId: id, sessionLevel: true });
              break;
            case "edit":
              this.closeMyLevelsModal();
              void ctx.go("editor", { loadLevelId: id });
              break;
            case "delete":
              if (confirm("Delete this level? This cannot be undone.")) {
                LevelLoader.deleteMyLevel(id);
                // Re-render the list in place
                this.openMyLevelsModal(ctx);
              }
              break;
          }
        });
      });
    }

    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
  }

  private closeMyLevelsModal() {
    if (!this.root) return;
    const modal = this.root.querySelector<HTMLDivElement>("[data-mylevels-modal]");
    if (!modal) return;
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
  }

  // ============================================================
  //                  Daily login-rewards modal
  // ============================================================

  /**
   * Render the body of the daily-rewards modal based on the current
   * `DailyRewards.getStatus()`. Called both when opening the modal and
   * after a successful claim so the day cards reflect the new state.
   */
  private renderDailyRewardsBody() {
    if (!this.root) return;
    const body = this.root.querySelector<HTMLDivElement>("[data-daily-rewards-body]");
    if (!body) return;

    const status = DailyRewards.getStatus();
    const { rewards, currentDay, claimable } = status;

    const title = claimable ? "You have a new reward!" : "Come back tomorrow";
    const subtitle = claimable
      ? "Tap claim to collect today's bonus."
      : "You've already collected today's reward.";

    const cards = rewards
      .map((reward, i) => {
        const day = i + 1;
        const isCurrent = day === currentDay;
        const isClaimed = !claimable && isCurrent; // just-claimed slot
        // A slot before `currentDay` in the same cycle has already been
        // claimed in previous days. We don't have per-slot history, so
        // we visually mark only the *just-claimed* day as claimed and
        // leave earlier days as "?" — keeps the UX simple while still
        // celebrating today's claim.
        const isPreview = !isCurrent && !isClaimed && reward.preview === true;
        const cls = isClaimed
          ? "is-claimed"
          : isCurrent && claimable
            ? "is-current"
            : isPreview
              ? "is-preview"
              : "is-locked";
        const isJackpot = day === 7;
        const reveal = isClaimed || (isCurrent && claimable) || isPreview;
        const valueMarkup = reveal
          ? this.renderRewardValue(reward)
          : `<span class="dr-day-mystery">?</span>`;
        return `
          <div class="dr-day ${cls} ${isJackpot ? "is-jackpot" : ""} ${reward.type === "heart" ? "is-heart" : "is-coins"}" data-day="${day}">
            <div class="dr-day-label">Day ${day}</div>
            <div class="dr-day-reward">${valueMarkup}</div>
            ${isClaimed ? `<div class="dr-day-check" aria-hidden="true">✓</div>` : ""}
          </div>
        `;
      })
      .join("");

    const todayReward = rewards[currentDay - 1] ?? { type: "coins" as const, amount: 0 };
    const ctaIcon = todayReward.type === "heart" ? "❤️" : "🚌";
    const cta = claimable
      ? `<button class="btn-3d is-green dr-claim-btn" data-daily-rewards-claim>
           Claim <span class="dr-claim-amount">+${todayReward.amount} ${ctaIcon}</span>
         </button>`
      : `<button class="btn-3d is-gray dr-claim-btn is-disabled" disabled>Already claimed</button>`;

    body.innerHTML = `
      <div class="dr-header">
        <div class="dr-title">${title}</div>
        <div class="dr-subtitle">${subtitle}</div>
      </div>
      <div class="daily-rewards-grid">${cards}</div>
      <div class="dr-cta-row">${cta}</div>
    `;

    body
      .querySelector<HTMLButtonElement>("[data-daily-rewards-claim]")
      ?.addEventListener("click", () => this.claimDailyRewardFromModal());
  }

  /**
   * Open the daily-rewards modal. Mirrors `openMyLevelsModal()` — backdrop
   * click + ✕ button close it.
   */
  private openDailyRewardsModal() {
    if (!this.root) return;
    const modal = this.root.querySelector<HTMLDivElement>("[data-daily-rewards-modal]");
    if (!modal) return;
    this.renderDailyRewardsBody();
    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
  }

  private closeDailyRewardsModal() {
    if (!this.root) return;
    const modal = this.root.querySelector<HTMLDivElement>("[data-daily-rewards-modal]");
    if (!modal) return;
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
  }

  /** Inline reward markup (icon + amount). Centralised so card + claim CTA stay in sync. */
  private renderRewardValue(reward: { type: "coins" | "heart"; amount: number }): string {
    if (reward.type === "heart") {
      return `<span class="dr-day-heart">❤️</span><span class="dr-day-value">${
        reward.amount > 1 ? `×${reward.amount}` : "Life"
      }</span>`;
    }
    return `<span class="dr-day-coin">🚌</span><span class="dr-day-value">${reward.amount}</span>`;
  }

  /**
   * Player tapped the "Claim" button inside the rewards modal. Hands over
   * to `DailyRewards.claim()` (which mutates `GameState`), then plays the
   * standard pill-flash + "+N {icon}" floater used by the balloon pops.
   * Routes to the coin or heart pill depending on the reward type.
   */
  private claimDailyRewardFromModal() {
    if (!this.root) return;
    const status = DailyRewards.getStatus();
    if (!status.claimable) return; // double-tap guard

    const result = DailyRewards.claim();
    if (!result.granted) return;

    clickSound(0.85, 0.45);

    const isHeart = result.reward.type === "heart";
    const icon = isHeart ? "❤️" : "🚌";
    const popColor = isHeart ? "#ff5b8a" : "#ffd23f";
    // Anchor the floater + flash to the matching pill in the topbar.
    const pillSelector = isHeart ? "#heart-pill" : "#coin-pill";
    const pill = this.root.querySelector<HTMLElement>(pillSelector);
    if (pill) {
      const rect = pill.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2 + rect.height;
      const pop = document.createElement("div");
      pop.className = "score-pop balloon-pop";
      pop.textContent = `+${result.reward.amount} ${icon}`;
      pop.style.left = `${cx}px`;
      pop.style.top = `${cy}px`;
      pop.style.color = popColor;
      document.body.appendChild(pop);
      setTimeout(() => pop.remove(), 950);

      pill.classList.remove("is-flash");
      void pill.offsetWidth;
      pill.classList.add("is-flash");
      const valueEl = pill.querySelector<HTMLElement>(".pill-value");
      if (valueEl) {
        valueEl.textContent = isHeart
          ? String(GameState.getLives().count)
          : String(GameState.currency);
      }
    }

    // The 🎁 icon should drop its claimable affordance (pulse + tint) since
    // there's nothing to grab until tomorrow.
    const giftBtn = this.root.querySelector<HTMLButtonElement>("[data-daily-rewards]");
    if (giftBtn) {
      giftBtn.classList.remove("is-claimable");
      giftBtn.querySelector(".daily-gift-pulse")?.remove();
    }

    // Re-render the modal body so Day N flips to its "claimed" state and
    // the CTA becomes "Already claimed".
    this.renderDailyRewardsBody();
  }

  /**
   * Begin the "tap to play" launch sequence. Bus drives toward the camera,
   * scaling up to fill the screen, then explodes in a giant star burst +
   * white flash before we transition to the game scene.
   */
  private startLaunch(ctx: SceneContext, levelId: string) {
    this.launchTimer = 0;
    this.launchStartZ = this.bus?.position.z ?? -3.5;
    this.launchTargetLevel = levelId;
    this.launchCtx = ctx;
    if (this.root) this.root.classList.add("is-launching");
    // Tapping play counts as "starting a new game" — the next time the menu
    // opens, the four balloons are restored fresh for another round of pops.
    resetBalloonsForNextSession();
  }

  /**
   * Sky gradient: a large vertical plane behind the camera frustum painted
   * with a 2-stop blue gradient.
   */
  private makeSkyPlane(): THREE.Mesh {
    const canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, "#76c7e5");
    grad.addColorStop(0.55, "#b2e3f5");
    grad.addColorStop(1, "#d9f1fa");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 50),
      new THREE.MeshBasicMaterial({ map: tex, depthWrite: false }),
    );
    mesh.position.set(0, 18, -36);
    return mesh;
  }

  exit() {
    if (this.heartTimerInterval !== null) {
      clearInterval(this.heartTimerInterval);
      this.heartTimerInterval = null;
    }
    if (this.root) this.root.remove();
  }

  update(dt: number) {
    this.elapsed += dt;

    // Trees gently sway whether or not we're launching.
    for (let i = 0; i < this.trees.length; i++) {
      this.trees[i].rotation.z = Math.sin(this.elapsed * 1.2 + i * 0.7) * 0.015;
    }

    if (this.launchTimer === null) {
      // Idle: bus bobs gently around its rest height, gently rocks side to side.
      if (this.bus) {
        this.bus.position.y = this.busRestY + Math.sin(this.elapsed * 2.2) * 0.03;
        this.bus.rotation.y = 0 + Math.sin(this.elapsed * 0.7) * 0.04;
      }
      return;
    }

    // ---- Launching: bus drives TOWARD the camera at a measured pace,
    //      growing only modestly. We keep the final scale small enough
    //      that the camera angle never reveals through the windows, then
    //      explode before any closer movement could.
    //      Total: ~1100ms. Game scene mounts at 1300ms.
    this.launchTimer += dt;
    const t = this.launchTimer;
    const explodeAt = 0.95;   // measured, satisfying drive-up
    const goAt      = 1.25;   // navigate to game scene

    if (this.bus) {
      // Smooth ease-out — punchy start, gentle settle near impact.
      const k = Math.min(1, t / explodeAt);
      const eased = 1 - Math.pow(1 - k, 2.4);
      // Travel only ~3.8 units forward — the bus stops well shy of the
      // camera so the perspective never angles up into the windows.
      this.bus.position.z = this.launchStartZ + eased * 3.8;
      this.bus.position.y = this.busRestY + eased * 0.25 + Math.sin(t * 24) * 0.05;
      this.bus.rotation.y = 0 + Math.sin(t * 18) * 0.06;
      // Scale only grows to ~1.45 — the silhouette dominates the lower
      // third of the frame, never enough to expose the interior.
      this.bus.scale.setScalar(0.25 + eased * 1.2);

      if (t >= explodeAt) {
        this.bus.visible = false;
        this.triggerExplosion();
      }
    }

    if (t >= goAt && this.launchCtx && this.launchTargetLevel) {
      const ctx = this.launchCtx;
      const levelId = this.launchTargetLevel;
      this.launchTimer = null;
      this.launchCtx = null;
      this.launchTargetLevel = null;
      void ctx.go("game", { levelId });
    }
  }

  /** Fire the burst once during the launch sequence (idempotent). */
  private explosionFired = false;
  private triggerExplosion() {
    if (this.explosionFired) return;
    this.explosionFired = true;
    if (this.root) this.root.classList.add("is-exploding");
    if (this.launchFlash) {
      this.launchFlash.classList.add("is-active");
    }
  }

  resize(w: number, h: number) {
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Pull the menu camera back / widen on portrait so the bus + flanking
    // trees stay nicely framed regardless of phone aspect ratio.
    const t = Math.max(0, Math.min(1, (1 - aspect) / 0.55));
    this.camera.fov = 40 + t * 16;       // 40° → 56°
    const camY = 4.2 + t * 1.6;          // 4.2 → 5.8
    const camZ = 9 + t * 2.5;            // 9   → 11.5
    this.camera.position.set(0, camY, camZ);
    this.camera.lookAt(0, 0.4, -4);
    this.camera.updateProjectionMatrix();
  }
}
