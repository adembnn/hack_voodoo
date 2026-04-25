import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import type { LevelDef, SpawnDef } from "../game/types";
import { COLOR_HEX, COLOR_HEX_CSS } from "../game/types";
import { LevelLoader } from "../game/LevelLoader";
import { PathGraph } from "../game/PathGraph";
import { Bus } from "../game/Bus";
import { Stop } from "../game/Stop";
import { makeTool, type Tool, type ToolContext } from "../game/tools";
import { setupToonLighting } from "../game/fx/ToonLights";
import { ParticleBurst } from "../game/fx/ParticleBurst";
import { squash, popIn } from "../game/fx/Squash";
import { ScoreTracker } from "../game/Score";
import { PowerupBag, type PowerupKey } from "../game/Powerup";
import { GameState } from "../game/GameState";

interface PendingSpawn extends SpawnDef { fired: boolean; }

export class GameScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;

  private level?: LevelDef;
  private graph?: PathGraph;
  private buses: Bus[] = [];
  private stops = new Map<string, Stop>();
  private tools = new Map<string, Tool>();
  private spawns: PendingSpawn[] = [];
  private elapsed = 0;
  private timeLeft = 0;
  private score = new ScoreTracker();
  private powerups = new PowerupBag();
  private burst!: ParticleBurst;
  private hud!: HTMLElement;
  private uiRoot!: HTMLElement;
  private ctxRef!: SceneContext;
  private over = false;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();

  constructor() {
    this.scene.background = new THREE.Color(0x161830);
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.1, 100);
    this.camera.position.set(0, 12, 10);
    this.camera.lookAt(0, 0, 0);
  }

  async enter(ctx: SceneContext, params?: Record<string, unknown>) {
    this.ctxRef = ctx;
    this.uiRoot = ctx.uiRoot;
    setupToonLighting(this.scene);
    this.burst = new ParticleBurst(this.scene);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      new THREE.MeshToonMaterial({ color: 0x2a2c45 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const levelId = (params?.levelId as string) ?? "level_001";
    const loader = new LevelLoader();
    const level = await loader.load(levelId);
    this.level = level;
    this.timeLeft = level.timeLimit;

    const graph = PathGraph.fromLevel(level);
    this.graph = graph;
    this.drawTrack();
    this.spawnStops();
    this.spawnTools();
    this.spawns = level.spawns.map((s) => ({ ...s, fired: false }));
    this.buildHUD();

    ctx.renderer.domElement.addEventListener("pointerdown", this.handlePointer);
  }

  private drawTrack() {
    if (!this.graph) return;
    const lineMat = new THREE.MeshToonMaterial({ color: 0x44475a });
    for (const e of this.graph.edges.values()) {
      const dir = new THREE.Vector3().subVectors(e.b.pos3, e.a.pos3);
      const len = dir.length();
      const geo = new THREE.BoxGeometry(len, 0.06, 0.6);
      const mesh = new THREE.Mesh(geo, lineMat);
      mesh.position.copy(e.a.pos3).addScaledVector(dir, 0.5);
      mesh.position.y = 0.03;
      mesh.rotation.y = Math.atan2(dir.x, dir.z) - Math.PI / 2;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
    const nodeMat = new THREE.MeshToonMaterial({ color: 0x6470a4 });
    for (const n of this.graph.nodes.values()) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.08, 18), nodeMat);
      m.position.copy(n.pos3);
      m.position.y = 0.04;
      this.scene.add(m);
    }
  }

  private spawnStops() {
    if (!this.graph || !this.level) return;
    for (const def of this.level.stops) {
      const node = this.graph.node(def.nodeId);
      if (!node) continue;
      const stop = new Stop(def.nodeId, node.pos3, def.passengers, this.ctxRef.assets, this.scene);
      popIn(stop.obj);
      this.stops.set(def.nodeId, stop);
    }
  }

  private spawnTools() {
    if (!this.graph || !this.level) return;
    this.scene.userData.tools = this.tools;
    for (const def of this.level.tools) {
      const tool = makeTool(def, this.ctxRef.assets, this.scene, this.graph);
      if (tool) {
        this.tools.set(def.id, tool);
        popIn(tool.obj);
      }
    }
  }

  private toolContext(): ToolContext {
    return {
      graph: this.graph!,
      assets: this.ctxRef.assets,
      parent: this.scene,
      onCrash: (bus) => this.handleCrash(bus),
    };
  }

  private buildHUD() {
    const root = document.createElement("div");
    root.className = "hud";
    root.innerHTML = `
      <div class="hud-score"><span class="label">SCORE</span><span class="value" data-score>0</span></div>
      <div class="hud-time" data-time>${Math.ceil(this.timeLeft)}</div>
      <div class="hud-queue" data-queue></div>
      <div class="hud-combo" data-combo></div>
      <div class="hud-bottom">
        <div class="hud-powerup" data-power="slowDown">SLOW<span class="count">${this.powerups.counts.slowDown}</span></div>
        <div class="hud-powerup" data-power="speedUp">FAST<span class="count">${this.powerups.counts.speedUp}</span></div>
        <div class="hud-powerup" data-power="peopleMover">MOVE<span class="count">${this.powerups.counts.peopleMover}</span></div>
      </div>
      <button class="btn small ghost hud-pause" data-go="menu">Quit</button>
    `;
    this.uiRoot.appendChild(root);
    this.hud = root;

    root.querySelectorAll<HTMLDivElement>("[data-power]").forEach((el) => {
      el.addEventListener("click", () => {
        const key = el.dataset.power as PowerupKey;
        if (this.powerups.trigger(key, this.buses)) this.refreshHUD();
      });
    });
    root.querySelector<HTMLButtonElement>("[data-go]")?.addEventListener("click", () => {
      void this.ctxRef.go("menu");
    });
  }

  private refreshHUD() {
    const scoreEl = this.hud.querySelector<HTMLSpanElement>("[data-score]");
    const timeEl = this.hud.querySelector<HTMLDivElement>("[data-time]");
    const queueEl = this.hud.querySelector<HTMLDivElement>("[data-queue]");
    const comboEl = this.hud.querySelector<HTMLDivElement>("[data-combo]");
    if (scoreEl) scoreEl.textContent = String(this.score.state.score);
    if (timeEl) {
      timeEl.textContent = String(Math.max(0, Math.ceil(this.timeLeft)));
      timeEl.classList.toggle("warn", this.timeLeft < 20 && this.timeLeft >= 10);
      timeEl.classList.toggle("bad", this.timeLeft < 10);
    }
    if (queueEl) {
      const upcoming = this.spawns.filter((s) => !s.fired).slice(0, 8);
      queueEl.innerHTML = upcoming
        .map((s, i) => `<div class="q-bus ${i === 0 ? "next" : ""}" style="background:${COLOR_HEX_CSS[s.busColor]}"></div>`)
        .join("");
    }
    if (comboEl) {
      if (this.score.state.combo >= 2) {
        comboEl.textContent = `${this.score.state.combo}× COMBO`;
        comboEl.classList.add("active");
      } else {
        comboEl.classList.remove("active");
      }
    }
    this.hud.querySelectorAll<HTMLDivElement>("[data-power]").forEach((el) => {
      const key = el.dataset.power as PowerupKey;
      const count = this.powerups.counts[key];
      const c = el.querySelector<HTMLSpanElement>(".count");
      if (c) c.textContent = String(count);
      el.classList.toggle("disabled", count <= 0);
    });
  }

  private handlePointer = (e: PointerEvent) => {
    if (!this.graph || this.over) return;
    const rect = this.ctxRef.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.scene.children, true);
    for (const h of hits) {
      const tool = this.findToolByObject(h.object);
      if (tool && tool.toggle) {
        tool.toggle();
        squash(tool.obj);
        return;
      }
    }
  };

  private findToolByObject(obj: THREE.Object3D): Tool | undefined {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      for (const t of this.tools.values()) {
        if (t.obj === cur) return t;
      }
      cur = cur.parent;
    }
    return undefined;
  }

  private handleCrash(bus: Bus) {
    this.score.crash();
    this.ctxRef.shake.add(0.6);
    this.burst.emit(bus.obj.position, 0xff3c47, 16);
    bus.destroy();
    this.buses = this.buses.filter((b) => b !== bus);
    if (this.score.state.crashed >= 3) this.endLevel(false);
  }

  update(dt: number) {
    if (this.over || !this.graph || !this.level) return;
    this.elapsed += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);

    for (const s of this.spawns) {
      if (!s.fired && this.elapsed >= s.at) {
        s.fired = true;
        this.spawnBus(s);
      }
    }

    this.score.update(dt);
    this.powerups.update(dt, this.buses);

    const ctx = this.toolContext();
    for (const tool of this.tools.values()) tool.update?.(dt, ctx);

    for (const bus of [...this.buses]) {
      const r = bus.update(dt, this.graph);
      for (const tool of this.tools.values()) tool.onBusEnterEdge?.(bus, ctx);
      if (r.reachedNode) {
        for (const tool of this.tools.values()) tool.onBusReachNode?.(bus, r.reachedNode, ctx);
        this.handleNodeArrival(bus, r.reachedNode);
      }
    }

    this.burst.update(dt);
    this.refreshHUD();

    if (this.timeLeft <= 0) this.endLevel(false);
  }

  private spawnBus(s: PendingSpawn) {
    if (!this.graph) return;
    const bus = new Bus(
      {
        id: `bus_${this.buses.length}`,
        color: s.busColor,
        edgeId: s.edgeId,
        fromA: true,
        speed: s.speed ?? 2.4,
        passengers: s.passengers ?? [],
      },
      this.ctxRef.assets,
      this.scene,
    );
    popIn(bus.obj);
    this.buses.push(bus);
  }

  private handleNodeArrival(bus: Bus, nodeId: string) {
    if (bus.state !== "running" || !this.graph || !this.level) return;
    const stop = this.stops.get(nodeId);
    if (stop && stop.takeColor(bus.color, this.ctxRef.assets)) {
      const gain = this.score.delivery();
      this.burst.emit(bus.obj.position, COLOR_HEX[bus.color], 14);
      this.ctxRef.shake.add(0.15);
      squash(bus.obj, 0.3, 260);
      this.popScore(bus.obj.position, gain);
      bus.state = "delivered";
      bus.destroy();
      this.buses = this.buses.filter((b) => b !== bus);
      const target = this.level.objectives.find((o) => o.type === "delivery")?.target ?? Infinity;
      if (this.score.state.delivered >= target) this.endLevel(true);
      return;
    }
    const next = this.graph.pickNextEdge(bus.edgeId, nodeId, bus.preferredEdge);
    bus.preferredEdge = undefined;
    if (!next) {
      bus.state = "delivered";
      bus.destroy();
      this.buses = this.buses.filter((b) => b !== bus);
      return;
    }
    const e = this.graph.edge(next);
    if (!e) return;
    bus.enterEdge(next, e.a.def.id === nodeId);
  }

  private popScore(pos: THREE.Vector3, gain: number) {
    const screen = pos.clone().project(this.camera);
    const x = (screen.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-screen.y * 0.5 + 0.5) * window.innerHeight;
    const el = document.createElement("div");
    el.className = "score-pop";
    el.textContent = `+${gain}`;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.color = "#ffcc00";
    this.uiRoot.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  private endLevel(won: boolean) {
    if (this.over || !this.level) return;
    this.over = true;
    const stars = won ? this.score.computeStars(this.level.par) : 0;
    if (won) {
      GameState.recordLevel(this.level.id, this.score.state.score, stars);
      GameState.addCurrency(this.score.state.delivered * 10 + stars * 25);
    }
    const back = document.createElement("div");
    back.className = "modal-backdrop";
    back.innerHTML = `
      <div class="modal">
        <h2>${won ? "Level Cleared!" : "Time's Up"}</h2>
        <div class="stats">
          <div><span class="label">SCORE</span><span class="value">${this.score.state.score}</span></div>
          <div><span class="label">DELIVERED</span><span class="value">${this.score.state.delivered}</span></div>
          <div><span class="label">STARS</span><span class="value">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</span></div>
        </div>
        <div class="menu-row">
          <button class="btn" data-go="levelmap">Continue</button>
          <button class="btn ghost" data-go="menu">Menu</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(back);
    back.querySelectorAll<HTMLButtonElement>("button[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => void this.ctxRef.go(btn.dataset.go!));
    });
  }

  exit() {
    this.ctxRef.renderer.domElement.removeEventListener("pointerdown", this.handlePointer);
    for (const bus of this.buses) bus.destroy();
    for (const tool of this.tools.values()) tool.destroy();
    this.burst?.dispose();
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
