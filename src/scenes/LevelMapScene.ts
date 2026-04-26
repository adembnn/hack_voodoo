import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import { GameState } from "../game/GameState";
import { LevelLoader } from "../game/LevelLoader";
import type { LevelDef } from "../game/types";
import { topbarMarkup, bottomNavMarkup, bindChrome, refreshHeartTimer } from "../ui/Chrome";

type Tab = "public" | "my";

const CHAPTER_SIZE = 5;
const TOTAL_CHAPTERS = 5;
const CHAPTER_NAMES: { name: string; sub: string }[] = [
  { name: "City Lights",   sub: "Chapter 1" },
  { name: "Old Town",      sub: "Chapter 2" },
  { name: "Riverside",     sub: "Chapter 3" },
  { name: "Night Routes",  sub: "Chapter 4" },
  { name: "Final Loop",    sub: "Chapter 5" },
];

/**
 * LevelMapScene — Voodoo-style chapter path with bottom nav.
 *
 * UX goals (the "unveiled" experience):
 *   • Users immediately see their overall journey progress.
 *   • Future chapters are previewed as "Coming soon" cards so the path
 *     ahead is visible (not hidden behind the absence of data).
 *   • The current level is unmistakable: a prominent ▶ PLAY CTA pinned
 *     beside the pulsing green node, plus auto-scroll on entry.
 *   • Locked nodes show *why* they're locked (stars needed on prev level).
 *   • Each node shows its level name, not just an index.
 */
export class LevelMapScene implements BaseScene {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
  private loader = new LevelLoader();
  private ctx!: SceneContext;
  private activeTab: Tab = "public";
  private content!: HTMLElement;
  private root?: HTMLDivElement;
  private heartTimerInterval: number | null = null;
  /** Cached level metadata (name, par…) keyed by id, populated async. */
  private levelMeta = new Map<string, LevelDef>();

  enter(ctx: SceneContext) {
    this.ctx = ctx;
    this.scene.background = new THREE.Color(0xb2e3f5);

    const root = document.createElement("div");
    root.className = "menu-screen menu-levelmap solid";
    root.innerHTML = `
      ${topbarMarkup()}
      <h1 class="title is-sm" style="text-align:center;margin:6px 0 4px;">Levels</h1>
      <div class="level-tabs-bar" style="align-self:center;">
        <button class="level-tab is-active" data-tab="public">Public</button>
        <button class="level-tab" data-tab="my">My Levels</button>
      </div>
      <div class="level-content"></div>
      ${bottomNavMarkup("home")}
    `;
    ctx.uiRoot.appendChild(root);
    this.root = root;
    this.content = root.querySelector<HTMLElement>(".level-content")!;

    bindChrome({ root, go: (k) => void ctx.go(k) });

    root.querySelectorAll<HTMLButtonElement>(".level-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeTab = btn.dataset.tab as Tab;
        root.querySelectorAll(".level-tab").forEach((b) => b.classList.toggle("is-active", b === btn));
        this.renderContent();
      });
    });

    this.renderContent();
    void this.preloadLevelMeta();

    this.heartTimerInterval = window.setInterval(() => {
      if (this.root) refreshHeartTimer(this.root);
    }, 1000);
  }

  /** Async — fetch level JSONs to enrich nodes with display names. */
  private async preloadLevelMeta() {
    const ids = this.loader.list();
    await Promise.all(ids.map(async (id) => {
      try {
        const def = await this.loader.load(id);
        this.levelMeta.set(id, def);
      } catch { /* keep number-only fallback */ }
    }));
    if (this.activeTab === "public") this.renderContent();
  }

  private renderContent() {
    if (this.activeTab === "public") this.renderPublic();
    else this.renderMyLevels();
  }

  private renderPublic() {
    const ids = this.loader.list();
    const currentIdx = (() => {
      const i = ids.findIndex((id) => !GameState.getLevel(id).cleared);
      return i === -1 ? ids.length - 1 : i; // all done → keep focus on last
    })();
    const groups = this.groupByChapter(ids);

    // Overall progress numbers used in the summary card.
    const totalLevels = ids.length;
    const clearedCount = ids.filter((id) => GameState.getLevel(id).cleared).length;
    const totalStars = ids.reduce((acc, id) => acc + GameState.getLevel(id).bestStars, 0);
    const maxStars = totalLevels * 3;
    const pct = maxStars > 0 ? Math.round((totalStars / maxStars) * 100) : 0;

    this.content.innerHTML = `
      <section class="level-summary" aria-label="Your progress">
        <div class="level-summary-row">
          <div class="level-summary-stat">
            <span class="level-summary-num">${clearedCount}<span class="level-summary-den">/${totalLevels}</span></span>
            <span class="level-summary-label">Cleared</span>
          </div>
          <div class="level-summary-stat">
            <span class="level-summary-num">${totalStars}<span class="level-summary-den">/${maxStars}</span></span>
            <span class="level-summary-label">Stars ★</span>
          </div>
        </div>
        <div class="level-progress-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
          <div class="level-progress-fill" style="width:${pct}%"></div>
        </div>
      </section>

      <div class="level-map">
        ${groups.map((g) => this.renderChapter(g.label, g.sub, g.ids, ids, currentIdx)).join("")}
        ${this.renderComingSoonChapters(groups.length)}
      </div>
    `;

    this.content.querySelectorAll<HTMLDivElement>(".level-node:not(.locked)").forEach((node) => {
      node.addEventListener("click", () => {
        const id = node.dataset.id!;
        void this.ctx.go("game", { levelId: id });
      });
    });
    this.content.querySelectorAll<HTMLButtonElement>("[data-play-current]").forEach((btn) => {
      btn.addEventListener("click", () => void this.ctx.go("game", { levelId: btn.dataset.playCurrent! }));
    });

    // Auto-scroll the current level into view (only if not already visible).
    requestAnimationFrame(() => {
      const cur = this.content.querySelector<HTMLElement>(".level-row.is-current");
      if (cur) cur.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  private groupByChapter(ids: string[]) {
    const groups: { label: string; sub: string; ids: string[] }[] = [];
    for (let i = 0; i < ids.length; i += CHAPTER_SIZE) {
      const c = CHAPTER_NAMES[Math.floor(i / CHAPTER_SIZE)] ?? {
        name: `Stage ${Math.floor(i / CHAPTER_SIZE) + 1}`,
        sub: `Chapter ${Math.floor(i / CHAPTER_SIZE) + 1}`,
      };
      groups.push({ label: c.name, sub: c.sub, ids: ids.slice(i, i + CHAPTER_SIZE) });
    }
    return groups;
  }

  /** Future chapters get a teaser card so the player sees the journey ahead. */
  private renderComingSoonChapters(startIndex: number): string {
    const cards: string[] = [];
    for (let i = startIndex; i < TOTAL_CHAPTERS; i++) {
      const c = CHAPTER_NAMES[i] ?? { name: `Stage ${i + 1}`, sub: `Chapter ${i + 1}` };
      cards.push(`
        <section class="chapter is-coming-soon" aria-label="${escapeHtml(c.name)} (coming soon)">
          <div class="coming-soon-card">
            <span class="eyebrow">${escapeHtml(c.sub)}</span>
            <h2 class="chapter-title is-muted">${escapeHtml(c.name)}</h2>
            <span class="chip is-muted">🚧 Coming soon</span>
          </div>
        </section>
      `);
    }
    return cards.join("");
  }

  private renderChapter(label: string, sub: string, chapterIds: string[], allIds: string[], currentIdx: number): string {
    const cleared = chapterIds.every((id) => GameState.getLevel(id).cleared);
    const stars = chapterIds.reduce((acc, id) => acc + GameState.getLevel(id).bestStars, 0);
    const max = chapterIds.length * 3;
    const headerChip = cleared
      ? `<span class="chip is-green">CLEARED</span>`
      : `<span class="chip">${stars}/${max} ★</span>`;
    return `
      <section class="chapter">
        <header class="chapter-head">
          <span class="eyebrow">${escapeHtml(sub)}</span>
          <h2 class="chapter-title">${escapeHtml(label)}</h2>
          ${headerChip}
        </header>
        <div class="chapter-track">
          ${chapterIds.map((id) => {
            const idxInAll = allIds.indexOf(id);
            const numLabel = String(idxInAll + 1).padStart(2, "0");
            return this.renderPublicNode(id, idxInAll, numLabel, allIds, currentIdx);
          }).join("")}
        </div>
      </section>
    `;
  }

  private renderPublicNode(id: string, idxInAll: number, numLabel: string, allIds: string[], currentIdx: number): string {
    const unlocked = GameState.isLevelUnlocked(id, allIds);
    const progress = GameState.getLevel(id);
    const isCurrent = idxInAll === currentIdx;

    const classes: string[] = ["level-node"];
    if (!unlocked) classes.push("locked");
    if (progress.cleared) classes.push("cleared");
    if (isCurrent && unlocked) classes.push("current");

    const rowClasses = ["level-row"];
    if (isCurrent && unlocked) rowClasses.push("is-current");
    if (!unlocked) rowClasses.push("is-locked");
    if (progress.cleared) rowClasses.push("is-cleared");

    // The shared `.star::before` rule (components.css) injects the glyph, so
    // we deliberately leave the span empty to avoid double-rendering.
    const stars = unlocked
      ? Array.from({ length: 3 })
          .map((_, i) => `<span class="star ${i < progress.bestStars ? "is-filled" : ""}"></span>`)
          .join("")
      : `<span class="stars-locked">★★★</span>`;

    // Friendly title + supporting line below it.
    const meta = this.levelMeta.get(id);
    const title = meta?.name ? escapeHtml(meta.name) : `Level ${idxInAll + 1}`;

    let supporting = "";
    if (!unlocked) {
      const prevIdx = idxInAll - 1;
      const prevLabel = prevIdx >= 0 ? `Level ${prevIdx + 1}` : "the previous level";
      supporting = `<div class="level-sub is-locked">🔒 Earn ★★ on ${prevLabel} to unlock</div>`;
    } else if (progress.cleared && progress.bestStars < 3) {
      supporting = `<div class="level-sub is-replay">Replay for ★★★</div>`;
    } else if (progress.cleared && progress.bestStars >= 3) {
      supporting = `<div class="level-sub is-perfect">Perfect run!</div>`;
    } else if (isCurrent) {
      supporting = `<div class="level-sub is-cta">Tap to play</div>`;
    }

    const ctaButton = isCurrent && unlocked
      ? `<button class="btn-3d is-green level-play-cta" data-play-current="${id}">▶ PLAY</button>`
      : "";

    return `
      <div class="${rowClasses.join(" ")}">
        <div class="${classes.join(" ")}" data-id="${id}" role="button" aria-label="Level ${numLabel} — ${title}">
          <span class="level-num">${numLabel}</span>
          ${unlocked ? "" : `<span class="level-lock">🔒</span>`}
        </div>
        <div class="level-meta">
          <div class="level-name">${title}</div>
          <div class="stars" aria-label="${progress.bestStars} of 3 stars">${stars}</div>
          ${supporting}
          ${ctaButton}
        </div>
      </div>
    `;
  }

  private renderMyLevels() {
    const levels = LevelLoader.listMyLevels();
    if (levels.length === 0) {
      this.content.innerHTML = `
        <div class="my-levels-empty">
          <div class="empty-illustration" aria-hidden="true">🛠️</div>
          <h3 class="empty-title">No custom levels yet</h3>
          <p class="empty-copy">Build your own routes in the editor — saved levels show up here so you can replay or tweak them.</p>
          <button class="btn-3d is-blue is-md" data-go-editor>Open Editor</button>
        </div>
      `;
      this.content.querySelector<HTMLButtonElement>("[data-go-editor]")?.addEventListener("click", () => {
        void this.ctx.go("editor");
      });
      return;
    }

    this.content.innerHTML = `
      <div class="my-levels-list">
        ${levels.slice().reverse().map((m) => `
          <div class="my-level-card" data-id="${m.id}">
            <div class="my-level-info">
              <div class="my-level-name">${escapeHtml(m.name)}</div>
              <div class="my-level-date">Saved ${new Date(m.savedAt).toLocaleDateString()}</div>
            </div>
            <div class="my-level-actions">
              <button class="btn-3d is-green is-sm" data-play="${m.id}" title="Play">▶</button>
              <button class="btn-3d is-blue is-sm" data-edit="${m.id}" title="Edit">✎</button>
              <button class="btn-3d is-red is-sm" data-del="${m.id}" title="Delete">×</button>
            </div>
          </div>
        `).join("")}
      </div>
    `;

    this.content.querySelectorAll<HTMLButtonElement>("[data-play]").forEach((btn) => {
      btn.addEventListener("click", () => void this.ctx.go("game", { levelId: btn.dataset.play! }));
    });
    this.content.querySelectorAll<HTMLButtonElement>("[data-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.edit!;
        sessionStorage.setItem("pathflow.editor.draftId", id);
        const def = LevelLoader.loadMyLevel(id);
        if (def) {
          sessionStorage.setItem("pathflow.editor.draft", JSON.stringify(def));
          sessionStorage.setItem("pathflow.editor.draftName", def.name);
        }
        void this.ctx.go("editor", { restoreDraft: true });
      });
    });
    this.content.querySelectorAll<HTMLButtonElement>("[data-del]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!confirm("Delete this level? This cannot be undone.")) return;
        LevelLoader.deleteMyLevel(btn.dataset.del!);
        this.renderMyLevels();
      });
    });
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

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
