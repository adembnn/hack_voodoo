import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import { GameState, MAX_LIVES } from "../game/GameState";
import { topbarMarkup, bottomNavMarkup, bindChrome, refreshHeartTimer } from "../ui/Chrome";
import { MysteryBox, MYSTERY_BOX_COST, type RollResult, type Rarity } from "../game/MysteryBox";

interface BundleDef {
  id: string;
  name: string;
  badge?: string;       // "ONE TIME OFFER" etc.
  color: "orange" | "purple" | "blue" | "pink" | "yellow";
  coins: number;        // amount of coin reward
  busPlus?: number;     // +1 bus capacity boost (cosmetic placeholder)
  magicHat?: number;    // mystery box rolls
  hammer?: number;      // tool stickers
  infiniteHearts?: number; // duration in ms
  priceLabel: string;   // "€5,99"
}

interface CoinPackDef {
  id: string;
  amount: number;
  glyph: string;
  priceLabel: string;
  color: "yellow" | "green" | "blue" | "purple" | "orange";
}

const SPECIAL_OFFERS: BundleDef[] = [
  {
    id: "starter",
    name: "Starter Bundle",
    badge: "One Time Offer",
    color: "orange",
    coins: 3000,
    busPlus: 1,
    magicHat: 1,
    hammer: 1,
    infiniteHearts: 60 * 60 * 1000,
    priceLabel: "€5,99",
  },
];

const BUNDLES: BundleDef[] = [
  {
    id: "small",
    name: "Small Bundle",
    color: "purple",
    coins: 2500,
    infiniteHearts: 30 * 60 * 1000,
    priceLabel: "€6,99",
  },
  {
    id: "medium",
    name: "Power Bundle",
    color: "blue",
    coins: 6000,
    busPlus: 1,
    magicHat: 2,
    hammer: 2,
    infiniteHearts: 60 * 60 * 1000,
    priceLabel: "€12,99",
  },
  {
    id: "big",
    name: "Mega Bundle",
    color: "pink",
    coins: 15000,
    busPlus: 2,
    magicHat: 5,
    hammer: 5,
    infiniteHearts: 3 * 60 * 60 * 1000,
    priceLabel: "€29,99",
  },
];

const COIN_PACKS: CoinPackDef[] = [
  { id: "pack_s",  amount: 500,   glyph: "🚌", priceLabel: "€0,99", color: "yellow" },
  { id: "pack_m",  amount: 1500,  glyph: "💰", priceLabel: "€2,99", color: "green" },
  { id: "pack_l",  amount: 4000,  glyph: "💎", priceLabel: "€6,99", color: "blue" },
  { id: "pack_xl", amount: 12000, glyph: "👑", priceLabel: "€19,99", color: "purple" },
];

export class ShopScene implements BaseScene {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
  private root?: HTMLDivElement;
  private ctx!: SceneContext;
  private heartTimerInterval: number | null = null;

  enter(ctx: SceneContext) {
    this.ctx = ctx;
    this.scene.background = new THREE.Color(0xfff7e8);

    const root = document.createElement("div");
    root.className = "menu-screen menu-shop solid";
    ctx.uiRoot.appendChild(root);
    this.root = root;
    this.render();

    this.heartTimerInterval = window.setInterval(() => {
      if (this.root) refreshHeartTimer(this.root);
    }, 1000);
  }

  private render() {
    if (!this.root) return;
    const sectionsHtml = `
      ${topbarMarkup()}
      <div class="shop-header-strip"></div>
      <div class="shop-content">
        <h1 class="title is-sm shop-page-title">Shop</h1>

        <h2 class="section-heading">Special Offers</h2>
        ${SPECIAL_OFFERS.map((b) => this.renderBundle(b, true)).join("")}

        <h2 class="section-heading">Bundles</h2>
        ${BUNDLES.map((b) => this.renderBundle(b, false)).join("")}

        <h2 class="section-heading">Coins</h2>
        <div class="coin-pack-grid">
          ${COIN_PACKS.map((p) => this.renderCoinPack(p)).join("")}
        </div>

        <h2 class="section-heading">Try Your Luck</h2>
        ${this.renderMysteryBox()}
      </div>
      ${bottomNavMarkup("shop")}
    `;
    this.root.innerHTML = sectionsHtml;
    this.bindEvents();
  }

  private renderBundle(b: BundleDef, special: boolean): string {
    const colorClass = `is-bundle-${b.color}`;
    const rewards: string[] = [];
    if (b.busPlus) rewards.push(`<div class="reward-tile-mini"><div class="glyph">🚌</div>x${b.busPlus}</div>`);
    if (b.magicHat) rewards.push(`<div class="reward-tile-mini"><div class="glyph">🎩</div>x${b.magicHat}</div>`);
    if (b.hammer) rewards.push(`<div class="reward-tile-mini"><div class="glyph">🔨</div>x${b.hammer}</div>`);
    if (b.infiniteHearts) rewards.push(`<div class="reward-tile-mini"><div class="glyph">♥∞</div>${formatDuration(b.infiniteHearts)}</div>`);

    return `
      <div class="bundle-card ${colorClass}">
        ${special && b.badge ? `<span class="one-time-tag">${b.badge}</span>` : ""}
        <div class="bundle-body">
          <div class="bundle-thumb"><span class="bundle-thumb-coins">💰</span></div>
          <div class="bundle-info">
            <div class="bundle-coins-amount">${formatNumber(b.coins)}</div>
            ${rewards.length > 0
              ? `<div class="reward-row">${rewards.join("")}</div>`
              : ""
            }
          </div>
        </div>
        <div class="bundle-foot">
          <span class="bundle-name">${b.name}</span>
          <button class="btn-3d is-green is-sm price-button" data-buy-bundle="${b.id}">${b.priceLabel}</button>
        </div>
      </div>
    `;
  }

  private renderCoinPack(p: CoinPackDef): string {
    return `
      <div class="coin-pack" data-coin-pack="${p.id}">
        <span class="coin-pack-glyph">${p.glyph}</span>
        <span class="coin-pack-amount">${formatNumber(p.amount)}</span>
        <button class="btn-3d is-green is-sm" data-buy-pack="${p.id}">${p.priceLabel}</button>
      </div>
    `;
  }

  private renderMysteryBox(): string {
    const o = MysteryBox.ownership();
    const affordable = MysteryBox.canAfford();
    return `
      <div class="bundle-card is-bundle-yellow">
        <div class="bundle-body">
          <div class="bundle-thumb"><span class="bundle-thumb-coins">🎁</span></div>
          <div class="bundle-info">
            <div class="bundle-coins-amount">Mystery Box</div>
            <div class="reward-row">
              <div class="reward-tile-mini"><div class="glyph">🚌</div>${o.owned}/${o.total}</div>
            </div>
          </div>
        </div>
        <div class="bundle-foot">
          <span class="bundle-name">${MYSTERY_BOX_COST}🚌</span>
          <button class="btn-3d is-green is-sm price-button ${affordable ? "" : "is-disabled"}" data-mystery>OPEN</button>
        </div>
      </div>
    `;
  }

  private bindEvents() {
    if (!this.root) return;
    bindChrome({ root: this.root, go: (k) => void this.ctx.go(k) });

    this.root.querySelectorAll<HTMLButtonElement>("[data-buy-bundle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.buyBundle!;
        const def = [...SPECIAL_OFFERS, ...BUNDLES].find((b) => b.id === id);
        if (def) this.purchaseBundle(def);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>("[data-buy-pack]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.buyPack!;
        const def = COIN_PACKS.find((p) => p.id === id);
        if (def) this.purchaseCoinPack(def);
      });
    });

    this.root.querySelector<HTMLButtonElement>("[data-mystery]")?.addEventListener("click", () => {
      this.openMysteryBox();
    });
  }

  // --------------------------------------------------------------
  //                        IAP STUBS
  // Hackathon scope: real payments aren't wired. We grant the bundle
  // contents directly (free), surface a celebratory unlock toast,
  // and let the player keep playing.
  // --------------------------------------------------------------

  private purchaseBundle(def: BundleDef) {
    if (def.coins) GameState.addCurrency(def.coins);
    if (def.infiniteHearts) GameState.enableInfiniteHearts(def.infiniteHearts);
    if (def.busPlus) GameState.addLives(MAX_LIVES); // also top up hearts
    this.showPurchaseModal(`${def.name} unlocked!`, [
      def.coins ? `+ ★ ${formatNumber(def.coins)}` : "",
      def.infiniteHearts ? `Infinite ♥ for ${formatDuration(def.infiniteHearts)}` : "",
      def.magicHat ? `+${def.magicHat} Mystery Box${def.magicHat > 1 ? "es" : ""}` : "",
    ].filter(Boolean));
    this.render();
  }

  private purchaseCoinPack(def: CoinPackDef) {
    GameState.addCurrency(def.amount);
    this.showPurchaseModal(`Coin pack unlocked!`, [`+ ★ ${formatNumber(def.amount)}`]);
    this.render();
  }

  private openMysteryBox() {
    if (!MysteryBox.canAfford()) {
      this.flashLowCoins();
      return;
    }
    let result: RollResult;
    try {
      result = MysteryBox.roll();
    } catch {
      this.flashLowCoins();
      return;
    }
    this.showMysteryReveal(result);
  }

  private showMysteryReveal(result: RollResult) {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    const colorHex = "#" + result.skin.color.toString(16).padStart(6, "0");
    const rarity: Rarity = result.skin.rarity;

    overlay.innerHTML = `
      <div class="modal mystery-reveal is-rarity-${rarity}">
        <span class="ribbon">${result.duplicate ? "Duplicate" : "New unlock!"}</span>
        <div class="reveal-stage">
          <div class="reveal-card-wrap">
            <div class="reveal-card-back">?</div>
            <div class="reveal-card-front" style="background:${colorHex}">🚌</div>
          </div>
        </div>
        <span class="chip ${rarityChip(rarity)}">${rarity.toUpperCase()}</span>
        <h2>${escapeHtml(result.skin.name)}</h2>
        ${result.duplicate
          ? `<p>Already in your collection — converted to <strong>★ ${result.coinsAwarded}</strong>.</p>`
          : `<p>Added to your collection.</p>`
        }
        <div class="actions">
          <button class="btn-3d is-green is-block" data-close>Continue</button>
          ${MysteryBox.canAfford()
            ? `<button class="btn-3d is-blue is-block" data-roll-again>Roll again — ★ ${MYSTERY_BOX_COST}</button>`
            : ""}
        </div>
      </div>
    `;
    if (this.root) this.root.appendChild(overlay);

    requestAnimationFrame(() => {
      overlay.querySelector(".reveal-card-wrap")?.classList.add("is-flipped");
    });

    overlay.querySelector<HTMLButtonElement>("[data-close]")?.addEventListener("click", () => {
      overlay.remove();
      this.render();
    });
    overlay.querySelector<HTMLButtonElement>("[data-roll-again]")?.addEventListener("click", () => {
      overlay.remove();
      this.openMysteryBox();
    });
  }

  private showPurchaseModal(title: string, lines: string[]) {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.innerHTML = `
      <div class="modal">
        <span class="ribbon">Cha-ching!</span>
        <h2 class="is-success">${escapeHtml(title)}</h2>
        ${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}
        <div class="actions">
          <button class="btn-3d is-green is-block" data-close>Awesome</button>
        </div>
      </div>
    `;
    if (this.root) this.root.appendChild(overlay);
    overlay.querySelector<HTMLButtonElement>("[data-close]")?.addEventListener("click", () => overlay.remove());
  }

  private flashLowCoins() {
    if (!this.root) return;
    const pill = this.root.querySelector<HTMLElement>("#coin-pill");
    if (!pill) return;
    pill.classList.remove("pf-shake");
    void pill.offsetWidth;
    pill.classList.add("pf-shake");
    setTimeout(() => pill.classList.remove("pf-shake"), 400);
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

function rarityChip(r: Rarity): string {
  if (r === "legendary") return "is-yellow";
  if (r === "rare") return "is-blue";
  return "is-ink";
}

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function formatDuration(ms: number): string {
  const h = Math.round(ms / (60 * 60 * 1000));
  const m = Math.round(ms / (60 * 1000));
  if (h >= 1) return `${h}h`;
  return `${m}m`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
