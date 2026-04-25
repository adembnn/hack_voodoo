import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import type { LevelDef, SpawnDef, ColorKey } from "../game/types";
import { COLOR_HEX, COLOR_HEX_CSS } from "../game/types";
import { LevelLoader } from "../game/LevelLoader";
import { PathGraph } from "../game/PathGraph";
import { Bus } from "../game/Bus";
import { Station } from "../game/Station";
import { Pickup } from "../game/Pickup";
import { makeTool, type Tool } from "../game/tools";
import { SwitchTool } from "../game/tools/SwitchTool";
import { DirectionSignTool } from "../game/tools/DirectionSignTool";
import { StoplightTool } from "../game/tools/StoplightTool";
import { BarrierTool } from "../game/tools/BarrierTool";
import { SpeedZoneTool } from "../game/tools/SpeedZoneTool";
import { PortalTool } from "../game/tools/PortalTool";
import { Pathfinder, type PathContext } from "../game/Pathfinder";
import { FlowField } from "../game/FlowField";
import { setupToonLighting } from "../game/fx/ToonLights";
import { ParticleBurst } from "../game/fx/ParticleBurst";
import { squash, popIn } from "../game/fx/Squash";
import { ScoreTracker } from "../game/Score";
import { PowerupBag, type PowerupKey } from "../game/Powerup";
import { GameState } from "../game/GameState";

interface PendingSpawn extends SpawnDef { nextAt: number; }

const PICKUP_DIST = 0.45;
const BUS_CAPACITY_DEFAULT = 4;

export class GameScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;

  private level?: LevelDef;
  private graph?: PathGraph;
  private buses: Bus[] = [];
  private stations = new Map<string, Station>();
  private exits = new Set<string>();
  private exitMarkers: THREE.Object3D[] = [];
  private tools = new Map<string, Tool>();
  private spawns: PendingSpawn[] = [];
  private elapsed = 0;
  private timeLeft = 0;
  private score = new ScoreTracker();
  private powerups = new PowerupBag();
  private burst!: ParticleBurst;
  private flow = new FlowField();
  private hud!: HTMLElement;
  private uiRoot!: HTMLElement;
  private ctxRef!: SceneContext;
  private over = false;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private mode: "play" | "swap" = "play";
  private swapPick: Station | null = null;
  private banner: HTMLDivElement | null = null;

  constructor() {
    this.scene.background = new THREE.Color(0x161830);
    this.camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100);
    this.camera.position.set(0, 12, 9);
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
    this.flow.build(graph, this.scene);
    this.spawnExits();
    this.spawnStations();
    this.spawnTools();
    this.spawns = level.spawns.map((s) => ({ ...s, nextAt: s.at }));
    this.buildHUD();
    this.recomputeFlow();

    ctx.renderer.domElement.addEventListener("pointerdown", this.handlePointer);
  }

  private drawTrack() {
    if (!this.graph) return;
    const lineMat = new THREE.MeshToonMaterial({ color: 0x3c3f5a });
    for (const e of this.graph.edges.values()) {
      const dir = new THREE.Vector3().subVectors(e.b.pos3, e.a.pos3);
      const len = dir.length();
      const geo = new THREE.BoxGeometry(len, 0.06, 0.7);
      const mesh = new THREE.Mesh(geo, lineMat);
      mesh.position.copy(e.a.pos3).addScaledVector(dir, 0.5);
      mesh.position.y = 0.03;
      mesh.rotation.y = Math.atan2(dir.x, dir.z) - Math.PI / 2;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
    const nodeMat = new THREE.MeshToonMaterial({ color: 0x5a6196 });
    for (const n of this.graph.nodes.values()) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.08, 18), nodeMat);
      m.position.copy(n.pos3);
      m.position.y = 0.04;
      this.scene.add(m);
    }
  }

  private spawnStations() {
    if (!this.graph || !this.level) return;
    for (const def of this.level.stations) {
      const node = this.graph.node(def.nodeId);
      if (!node) continue;
      const s = new Station(def, node.pos3, this.scene, this.ctxRef.assets);
      popIn(s.obj);
      this.stations.set(def.nodeId, s);
    }
  }

  private spawnExits() {
    if (!this.graph || !this.level) return;
    for (const def of this.level.exits) {
      this.exits.add(def.nodeId);
      const node = this.graph.node(def.nodeId);
      if (!node) continue;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.6, 0.85, 24),
        new THREE.MeshBasicMaterial({ color: 0x74e07c, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(node.pos3);
      ring.position.y = 0.06;
      this.scene.add(ring);
      const flag = new THREE.Mesh(
        new THREE.ConeGeometry(0.3, 0.7, 4),
        new THREE.MeshToonMaterial({ color: 0x74e07c }),
      );
      flag.position.copy(node.pos3);
      flag.position.y = 0.5;
      this.scene.add(flag);
      this.exitMarkers.push(ring, flag);
    }
  }

  private spawnTools() {
    if (!this.graph || !this.level) return;
    for (const def of this.level.tools) {
      const tool = makeTool(def, this.ctxRef.assets, this.scene, this.graph);
      if (tool) {
        this.tools.set(def.id, tool);
        popIn(tool.obj);
      }
    }
  }

  private pathContext(): PathContext {
    const overrides = new Map<string, string>();
    const blocked = new Set<string>();
    for (const t of this.tools.values()) {
      if (t instanceof SwitchTool || t instanceof DirectionSignTool) {
        const e = t.preferredEdge();
        if (t.def.nodeId && e) overrides.set(t.def.nodeId, e);
      }
      if (t instanceof StoplightTool && t.isBlocked() && t.def.edgeId) blocked.add(t.def.edgeId);
      if (t instanceof BarrierTool && t.isBlocked() && t.def.edgeId) blocked.add(t.def.edgeId);
    }
    return { switchOverrides: overrides, blocked, exits: this.exits };
  }

  private recomputeFlow() {
    if (!this.graph || !this.level) return;
    this.flow.resetActive();
    const ctx = this.pathContext();
    for (const s of this.level.spawns) {
      const path = Pathfinder.simulateFlow(this.graph, s.nodeId, s.startEdge, ctx);
      for (const step of path) this.flow.setActive(step.edge, step.fromA);
    }
    for (const bus of this.buses) {
      const e = this.graph.edge(bus.edgeId);
      if (e) this.flow.setActive(bus.edgeId, bus.fromA);
      const startNode = e ? (bus.fromA ? e.b.def.id : e.a.def.id) : undefined;
      if (!startNode) continue;
      let curEdge = bus.edgeId;
      let curNode = startNode;
      const seen = new Set<string>();
      for (let i = 0; i < 32; i++) {
        if (this.exits.has(curNode)) break;
        const next = Pathfinder.nextEdge(this.graph, curNode, curEdge, ctx);
        if (!next) break;
        const ne = this.graph.edge(next);
        if (!ne) break;
        const fromA = ne.a.def.id === curNode;
        this.flow.setActive(next, fromA);
        const tip = fromA ? ne.b.def.id : ne.a.def.id;
        const key = `${next}:${tip}`;
        if (seen.has(key)) break;
        seen.add(key);
        curEdge = next;
        curNode = tip;
      }
    }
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
        <div class="hud-powerup" data-power="peopleMover">SWAP<span class="count">${this.powerups.counts.peopleMover}</span></div>
      </div>
      <button class="btn small ghost hud-pause" data-go="menu">Quit</button>
      <div class="hud-banner" data-banner></div>
      <div class="hud-debug" data-debug>tap a switch to toggle</div>
    `;
    this.uiRoot.appendChild(root);
    this.hud = root;
    this.banner = root.querySelector<HTMLDivElement>("[data-banner]")!;

    root.querySelectorAll<HTMLDivElement>("[data-power]").forEach((el) => {
      el.addEventListener("click", () => {
        const key = el.dataset.power as PowerupKey;
        if (key === "peopleMover") {
          if (!this.powerups.has(key)) return;
          this.enterSwapMode();
          return;
        }
        if (this.powerups.trigger(key, this.buses)) this.refreshHUD();
      });
    });
    root.querySelector<HTMLButtonElement>("[data-go]")?.addEventListener("click", () => {
      void this.ctxRef.go("menu");
    });
  }

  private enterSwapMode() {
    if (this.mode === "swap") return;
    this.mode = "swap";
    this.swapPick = null;
    if (this.banner) {
      this.banner.textContent = "SWAP — pick first station";
      this.banner.classList.add("active");
    }
  }

  private exitSwapMode(committed: boolean) {
    this.mode = "play";
    if (this.swapPick) this.swapPick.setSelected(false);
    this.swapPick = null;
    if (this.banner) {
      this.banner.textContent = "";
      this.banner.classList.remove("active");
    }
    if (committed) this.refreshHUD();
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
      const upcoming = this.spawns.filter((s) => this.elapsed < s.nextAt).slice(0, 8);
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
    if (this.over) return;
    if (e.target !== this.ctxRef.renderer.domElement) return;

    const rect = this.ctxRef.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(groundPlane, hitPoint)) return;
    this.spawnClickRippleAt(hitPoint);

    if (this.mode === "swap") {
      const station = this.findClosestStation(hitPoint, 1.5);
      this.setDebug(`SWAP click @ (${hitPoint.x.toFixed(1)}, ${hitPoint.z.toFixed(1)}) → ${station ? station.def.nodeId : "none"}`);
      if (!station) return;
      if (!this.swapPick) {
        this.swapPick = station;
        station.setSelected(true);
        if (this.banner) this.banner.textContent = "SWAP — pick second station";
        return;
      }
      if (station === this.swapPick) {
        this.exitSwapMode(false);
        return;
      }
      const a = this.swapPick.color;
      const b = station.color;
      this.swapPick.setColor(b);
      station.setColor(a);
      this.powerups.consume("peopleMover");
      this.exitSwapMode(true);
      return;
    }

    const tool = this.findClosestTool(hitPoint, 1.6);
    this.setDebug(`click @ (${hitPoint.x.toFixed(1)}, ${hitPoint.z.toFixed(1)}) → ${tool ? `${tool.def.type}:${tool.def.id}` : "no tool nearby"}`);
    if (!tool || !tool.toggle) return;
    tool.toggle();
    squash(tool.obj, 0.4, 320);
    this.flashTool(tool.obj);
    this.ctxRef.shake.add(0.06);
    this.recomputeFlow();
  };

  private findClosestTool(point: THREE.Vector3, maxDist: number): Tool | undefined {
    let best: Tool | undefined;
    let bestD = Infinity;
    for (const t of this.tools.values()) {
      const dx = t.obj.position.x - point.x;
      const dz = t.obj.position.z - point.z;
      const d = Math.hypot(dx, dz);
      if (d < maxDist && d < bestD) { best = t; bestD = d; }
    }
    return best;
  }

  private findClosestStation(point: THREE.Vector3, maxDist: number): Station | undefined {
    let best: Station | undefined;
    let bestD = Infinity;
    for (const s of this.stations.values()) {
      const dx = s.obj.position.x - point.x;
      const dz = s.obj.position.z - point.z;
      const d = Math.hypot(dx, dz);
      if (d < maxDist && d < bestD) { best = s; bestD = d; }
    }
    return best;
  }

  private setDebug(text: string) {
    const el = this.hud?.querySelector<HTMLDivElement>("[data-debug]");
    if (el) el.textContent = text;
  }

  private spawnClickRippleAt(point: THREE.Vector3) {
    const geo = new THREE.RingGeometry(0.1, 0.3, 24);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(point);
    ring.position.y = 0.09;
    this.scene.add(ring);
    let t = 0;
    const tick = () => {
      t += 0.06;
      const s = 1 + t * 4;
      ring.scale.set(s, s, s);
      mat.opacity = Math.max(0, 0.95 - t);
      if (t < 1) requestAnimationFrame(tick);
      else { this.scene.remove(ring); geo.dispose(); mat.dispose(); }
    };
    tick();
  }

  private flashTool(obj: THREE.Object3D) {
    const colors: Array<{ mat: THREE.MeshStandardMaterial; orig: number }> = [];
    obj.traverse((c) => {
      if (c instanceof THREE.Mesh && !c.userData.isHitbox && !c.userData.isClickPad) {
        const m = c.material as THREE.MeshStandardMaterial;
        if (m && "color" in m) {
          colors.push({ mat: m, orig: m.color.getHex() });
          m.color.setHex(0xffffff);
        }
      }
    });
    setTimeout(() => {
      for (const { mat, orig } of colors) mat.color.setHex(orig);
    }, 110);
  }

  update(dt: number) {
    if (this.over || !this.graph || !this.level) return;
    this.elapsed += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);

    let pathDirty = false;
    for (const s of this.spawns) {
      while (this.elapsed >= s.nextAt && s.nextAt < Infinity) {
        this.fireSpawn(s);
        if (s.interval && s.interval > 0) s.nextAt += s.interval;
        else s.nextAt = Infinity;
        pathDirty = true;
      }
    }

    this.score.update(dt);
    this.powerups.update(dt, this.buses);

    for (const tool of this.tools.values()) tool.update?.(dt);
    for (const station of this.stations.values()) station.update(dt, this.graph, this.scene);

    const ctx = this.pathContext();
    for (const bus of [...this.buses]) {
      this.applySpeedModifiers(bus);
      const r = bus.update(dt, this.graph);
      this.collectPickupsAlong(bus);
      if (r.reachedNode) {
        this.handleNodeArrival(bus, r.reachedNode, ctx);
        pathDirty = true;
      }
    }

    if (pathDirty) this.recomputeFlow();

    this.flow.update(dt);
    this.burst.update(dt);
    this.refreshHUD();

    if (this.timeLeft <= 0) this.endLevel(false);
  }

  private applySpeedModifiers(bus: Bus) {
    let mult = 1;
    for (const t of this.tools.values()) {
      if (t instanceof SpeedZoneTool && t.def.edgeId === bus.edgeId) mult = t.multiplier;
    }
    for (const a of this.powerups.active) {
      if (a.def.key === "slowDown") mult *= 0.45;
      if (a.def.key === "speedUp") mult *= 1.7;
    }
    bus.setSpeed(mult);
  }

  private collectPickupsAlong(bus: Bus) {
    if (bus.isFull()) return;
    for (const station of this.stations.values()) {
      for (const p of [...station.pickups]) {
        if (p.taken) continue;
        if (p.edgeId !== bus.edgeId) continue;
        const onSameDir = p.fromA === bus.fromA;
        const busAlong = bus.fromA ? bus.t : 1 - bus.t;
        const pickupAlong = onSameDir ? p.t : 1 - p.t;
        if (Math.abs(busAlong - pickupAlong) > 0.05) continue;
        if (!bus.canPickup(p.color)) continue;
        bus.pickup(p.color);
        station.collect(p);
        this.burst.emit(p.obj.position, COLOR_HEX[p.color], 6);
        this.ctxRef.shake.add(0.08);
        squash(bus.obj, 0.15, 180);
        this.popText(bus.obj.position, "+1", "#ffe066");
      }
    }
    void PICKUP_DIST;
  }

  private fireSpawn(s: PendingSpawn) {
    if (!this.graph) return;
    const startEdge = this.graph.edge(s.startEdge);
    if (!startEdge) return;
    const fromA = startEdge.a.def.id === s.nodeId;
    const bus = new Bus(
      {
        id: `bus_${this.buses.length}_${Math.random().toString(36).slice(2, 6)}`,
        color: s.busColor,
        edgeId: s.startEdge,
        fromA,
        speed: s.speed ?? 2.4,
        capacity: s.capacity ?? BUS_CAPACITY_DEFAULT,
      },
      this.ctxRef.assets,
      this.scene,
    );
    popIn(bus.obj);
    this.buses.push(bus);
  }

  private handleNodeArrival(bus: Bus, nodeId: string, ctx: PathContext) {
    if (bus.state !== "running" || !this.graph) return;
    if (this.exits.has(nodeId)) {
      const delivered = bus.passengers.length;
      let totalGain = 0;
      for (let i = 0; i < delivered; i++) {
        totalGain += this.score.delivery();
      }
      this.burst.emit(bus.obj.position, COLOR_HEX[bus.color], 14 + delivered * 4);
      this.ctxRef.shake.add(0.18 + delivered * 0.04);
      squash(bus.obj, 0.3, 260);
      if (totalGain > 0) this.popText(bus.obj.position, `+${totalGain}`, "#ffcc00");
      else this.popText(bus.obj.position, "EMPTY", "#9aa0c0");
      bus.state = "delivered";
      bus.destroy();
      this.buses = this.buses.filter((b) => b !== bus);
      const target = this.level?.objectives.find((o) => o.type === "delivery")?.target ?? Infinity;
      if (this.score.state.delivered >= target) this.endLevel(true);
      return;
    }
    const next = Pathfinder.nextEdge(this.graph, nodeId, bus.edgeId, ctx);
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

  private popText(pos: THREE.Vector3, text: string, color: string) {
    const screen = pos.clone().project(this.camera);
    const x = (screen.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-screen.y * 0.5 + 0.5) * window.innerHeight;
    const el = document.createElement("div");
    el.className = "score-pop";
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.color = color;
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
    for (const s of this.stations.values()) s.destroy();
    for (const tool of this.tools.values()) tool.destroy();
    for (const m of this.exitMarkers) m.parent?.remove(m);
    this.flow.dispose(this.scene);
    this.burst?.dispose();
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

void PortalTool;
void Pickup;
void (null as unknown as ColorKey);
