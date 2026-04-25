import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import type {
  LevelDef,
  NodeDef,
  EdgeDef,
  ToolDef,
  ColorKey,
  NodeKind,
  StationDef,
  SpawnDef,
} from "../game/types";
import { ALL_COLORS, COLOR_HEX, COLOR_HEX_CSS } from "../game/types";
import { setupToonLighting } from "../game/fx/ToonLights";
import { PathGraph } from "../game/PathGraph";
import { Pathfinder } from "../game/Pathfinder";
import { FlowField } from "../game/FlowField";

type Tab = "roads" | "logic" | "tools";
type RoadTool = "node" | "edge" | "delete";
type LogicTool = "spawn" | "station" | "exit" | "junction";
type ToolToolKind = "switch" | "stoplight" | "barrier" | "speedZone" | "portal";

const NODE_COLOR: Record<NodeKind, number> = {
  junction: 0x5a6196,
  spawn: 0xffaa44,
  station: 0xff5b6e,
  exit: 0x74e07c,
};

interface NodeMesh {
  base: THREE.Mesh;
  ring?: THREE.Mesh;
}

export class EditorScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.OrthographicCamera;

  private level: LevelDef = makeEmptyLevel();
  private tab: Tab = "roads";
  private roadTool: RoadTool = "node";
  private logicTool: LogicTool = "junction";
  private toolKind: ToolToolKind = "switch";
  private edgeStart?: string;

  private nodeMeshes = new Map<string, NodeMesh>();
  private edgeMeshes = new Map<string, THREE.Mesh>();
  private toolMeshes = new Map<string, THREE.Mesh>();

  private uiRoot!: HTMLElement;
  private ctxRef!: SceneContext;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private ground!: THREE.Mesh;
  private flow = new FlowField();
  private flowGroup = new THREE.Group();
  private panel!: HTMLElement;

  constructor() {
    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 50);
    this.camera.position.set(0, 12, 0);
    this.camera.lookAt(0, 0, 0);
  }

  enter(ctx: SceneContext) {
    this.ctxRef = ctx;
    this.uiRoot = ctx.uiRoot;
    this.scene.background = new THREE.Color(0x1a1c30);
    setupToonLighting(this.scene);

    const grid = new THREE.GridHelper(20, 20, 0x444466, 0x2a2c45);
    this.scene.add(grid);

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshBasicMaterial({ color: 0x16182b, transparent: true, opacity: 0.01 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.scene.add(this.ground);
    this.scene.add(this.flowGroup);

    this.buildPanel();
    ctx.renderer.domElement.addEventListener("pointerdown", this.handlePointer);
  }

  private buildPanel() {
    const back = document.createElement("button");
    back.className = "btn ghost back-btn";
    back.textContent = "← Back";
    back.addEventListener("click", () => void this.ctxRef.go("menu"));
    this.uiRoot.appendChild(back);

    const root = document.createElement("div");
    root.className = "editor-panel";
    root.innerHTML = `
      <h3>Editor</h3>
      <div class="editor-tabs">
        <button data-tab="roads">1 · Roads</button>
        <button data-tab="logic">2 · Logic</button>
        <button data-tab="tools">3 · Tools</button>
      </div>
      <div class="editor-body" data-body></div>
      <div class="editor-actions">
        <button class="btn small" data-act="play">Test Play</button>
        <button class="btn small ghost" data-act="export">Export</button>
        <button class="btn small ghost" data-act="clear">Clear</button>
      </div>
    `;
    this.uiRoot.appendChild(root);
    this.panel = root;

    root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab as Tab;
        this.edgeStart = undefined;
        this.renderPanelBody();
      });
    });
    root.querySelector<HTMLButtonElement>("[data-act='export']")?.addEventListener("click", () => {
      const json = JSON.stringify(this.level, null, 2);
      navigator.clipboard?.writeText(json).catch(() => {});
      console.log(json);
      alert("Level JSON copied to clipboard. Save it as public/levels/<id>.json");
    });
    root.querySelector<HTMLButtonElement>("[data-act='clear']")?.addEventListener("click", () => {
      this.clearLevel();
    });
    root.querySelector<HTMLButtonElement>("[data-act='play']")?.addEventListener("click", () => {
      this.playTest();
    });

    this.renderPanelBody();
  }

  private renderPanelBody() {
    const body = this.panel.querySelector<HTMLDivElement>("[data-body]");
    if (!body) return;
    const tabs = this.panel.querySelectorAll<HTMLButtonElement>("[data-tab]");
    tabs.forEach((b) => b.classList.toggle("active", b.dataset.tab === this.tab));

    if (this.tab === "roads") {
      body.innerHTML = `
        <div class="hint">Step 1: place nodes, draw edges between them.</div>
        <div class="editor-tool">
          <button data-rtool="node">Node</button>
          <button data-rtool="edge">Edge</button>
          <button data-rtool="delete">Delete</button>
        </div>
      `;
      body.querySelectorAll<HTMLButtonElement>("[data-rtool]").forEach((b) => {
        b.classList.toggle("active", b.dataset.rtool === this.roadTool);
        b.addEventListener("click", () => {
          this.roadTool = b.dataset.rtool as RoadTool;
          this.edgeStart = undefined;
          this.renderPanelBody();
        });
      });
    }

    if (this.tab === "logic") {
      body.innerHTML = `
        <div class="hint">Step 2: tap a node to set role. Spawn = bus origin. Station = emits people. Exit = delivery target.</div>
        <div class="editor-tool">
          <button data-ltool="junction">Junction</button>
          <button data-ltool="spawn">Spawn</button>
          <button data-ltool="station">Station</button>
          <button data-ltool="exit">Exit</button>
        </div>
        <div class="hint">Spawn / Station options:</div>
        <div class="color-row">
          ${ALL_COLORS.map((c) => `<button data-color="${c}" style="background:${COLOR_HEX_CSS[c]}"></button>`).join("")}
        </div>
        <label class="hint">Emit interval (s): <input type="number" min="1" max="20" step="1" data-interval value="4" /></label>
      `;
      body.querySelectorAll<HTMLButtonElement>("[data-ltool]").forEach((b) => {
        b.classList.toggle("active", b.dataset.ltool === this.logicTool);
        b.addEventListener("click", () => {
          this.logicTool = b.dataset.ltool as LogicTool;
          this.renderPanelBody();
        });
      });
      body.querySelectorAll<HTMLButtonElement>("[data-color]").forEach((b) => {
        b.classList.toggle("active", b.dataset.color === this.currentColor);
        b.addEventListener("click", () => {
          this.currentColor = b.dataset.color as ColorKey;
          this.renderPanelBody();
        });
      });
      const intInp = body.querySelector<HTMLInputElement>("[data-interval]");
      if (intInp) {
        intInp.value = String(this.currentInterval);
        intInp.addEventListener("change", () => {
          this.currentInterval = Math.max(1, Number(intInp.value) || 4);
        });
      }
    }

    if (this.tab === "tools") {
      body.innerHTML = `
        <div class="hint">Step 3: tap a node (Switch) or edge (others) to add a tool.</div>
        <div class="editor-tool">
          <button data-ttool="switch">Switch</button>
          <button data-ttool="stoplight">Stoplight</button>
          <button data-ttool="barrier">Barrier</button>
          <button data-ttool="speedZone">Speed</button>
          <button data-ttool="portal">Portal</button>
        </div>
      `;
      body.querySelectorAll<HTMLButtonElement>("[data-ttool]").forEach((b) => {
        b.classList.toggle("active", b.dataset.ttool === this.toolKind);
        b.addEventListener("click", () => {
          this.toolKind = b.dataset.ttool as ToolToolKind;
          this.renderPanelBody();
        });
      });
    }
  }

  private currentColor: ColorKey = "red";
  private currentInterval = 4;

  private clearLevel() {
    this.level = makeEmptyLevel();
    for (const m of this.nodeMeshes.values()) {
      this.scene.remove(m.base);
      if (m.ring) this.scene.remove(m.ring);
    }
    for (const m of this.edgeMeshes.values()) this.scene.remove(m);
    for (const m of this.toolMeshes.values()) this.scene.remove(m);
    this.nodeMeshes.clear();
    this.edgeMeshes.clear();
    this.toolMeshes.clear();
    this.flow.dispose(this.flowGroup);
  }

  private async playTest() {
    if (this.level.nodes.length === 0) { alert("Place some nodes first"); return; }
    if (this.level.spawns.length === 0) { alert("Add at least one Spawn node with a bus"); return; }
    if (this.level.exits.length === 0) { alert("Add at least one Exit node"); return; }
    const id = `_editor_${Date.now()}`;
    const def: LevelDef = { ...this.level, id, name: "Editor Playtest" };
    sessionStorage.setItem(`pathflow.editor.${id}`, JSON.stringify(def));
    void this.ctxRef.go("game", { levelId: id, sessionLevel: true });
  }

  private handlePointer = (e: PointerEvent) => {
    const tgt = e.target as HTMLElement | null;
    if (tgt && tgt.closest && tgt.closest(".editor-panel, .back-btn, .modal-backdrop, .btn")) return;

    const rect = this.ctxRef.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const nodeHits = this.raycaster.intersectObjects([...this.nodeMeshes.values()].map((m) => m.base), false);
    const edgeHits = this.raycaster.intersectObjects([...this.edgeMeshes.values()], false);
    const groundHits = this.raycaster.intersectObject(this.ground, false);
    const hitNodeId = nodeHits[0] ? this.findKey(this.nodeMeshes, nodeHits[0].object as THREE.Mesh, (n) => n.base) : undefined;
    const hitEdgeId = edgeHits[0] ? this.findKey(this.edgeMeshes, edgeHits[0].object as THREE.Mesh, (m) => m) : undefined;
    const ground = groundHits[0]?.point;

    if (this.tab === "roads") {
      if (this.roadTool === "node" && ground && !hitNodeId) {
        const id = nextId(this.level.nodes, "n");
        const node: NodeDef = { id, pos: { x: round(ground.x), y: round(ground.z) }, kind: "junction" };
        this.level.nodes.push(node);
        this.drawNode(node);
        this.refreshFlow();
        return;
      }
      if (this.roadTool === "edge" && hitNodeId) {
        if (!this.edgeStart) { this.edgeStart = hitNodeId; this.markRing(hitNodeId, true); return; }
        if (this.edgeStart === hitNodeId) { this.markRing(hitNodeId, false); this.edgeStart = undefined; return; }
        const id = nextId(this.level.edges, "e");
        const edge: EdgeDef = { id, a: this.edgeStart, b: hitNodeId };
        this.level.edges.push(edge);
        this.drawEdge(edge);
        this.markRing(this.edgeStart, false);
        this.edgeStart = undefined;
        this.refreshFlow();
        return;
      }
      if (this.roadTool === "delete" && hitNodeId) {
        this.deleteNode(hitNodeId);
        this.refreshFlow();
        return;
      }
      if (this.roadTool === "delete" && hitEdgeId) {
        this.deleteEdge(hitEdgeId);
        this.refreshFlow();
        return;
      }
    }

    if (this.tab === "logic" && hitNodeId) {
      this.applyLogic(hitNodeId);
      this.refreshFlow();
      return;
    }

    if (this.tab === "tools") {
      if (this.toolKind === "switch" && hitNodeId) {
        this.addSwitchTool(hitNodeId);
        this.refreshFlow();
        return;
      }
      if (hitEdgeId) {
        this.addEdgeTool(hitEdgeId, this.toolKind);
        this.refreshFlow();
        return;
      }
    }
  };

  private applyLogic(nodeId: string) {
    const node = this.level.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const kind: NodeKind = this.logicTool === "junction" ? "junction" : this.logicTool;
    node.kind = kind;
    this.markNodeColor(nodeId, NODE_COLOR[kind]);

    this.level.spawns = this.level.spawns.filter((s) => s.nodeId !== nodeId);
    this.level.stations = this.level.stations.filter((s) => s.nodeId !== nodeId);
    this.level.exits = this.level.exits.filter((s) => s.nodeId !== nodeId);

    if (kind === "spawn") {
      const incident = this.level.edges.find((e) => e.a === nodeId || e.b === nodeId);
      if (!incident) { alert("Connect this node to an edge before making it a Spawn"); return; }
      const spawn: SpawnDef = {
        nodeId,
        startEdge: incident.id,
        busColor: this.currentColor,
        at: 1,
        interval: Math.max(4, this.currentInterval * 1.5),
      };
      this.level.spawns.push(spawn);
    } else if (kind === "station") {
      const incident = this.level.edges.find((e) => e.a === nodeId || e.b === nodeId);
      if (!incident) { alert("Connect this node to an edge before making it a Station"); return; }
      const station: StationDef = {
        nodeId,
        emitEdge: incident.id,
        color: this.currentColor,
        emitInterval: this.currentInterval,
        maxPickups: 3,
      };
      this.level.stations.push(station);
    } else if (kind === "exit") {
      this.level.exits.push({ nodeId });
    }
  }

  private addSwitchTool(nodeId: string) {
    const incident = this.level.edges.filter((e) => e.a === nodeId || e.b === nodeId);
    if (incident.length < 2) { alert("Switch needs at least 2 edges at this node"); return; }
    const existing = this.level.tools.find((t) => t.type === "switch" && t.nodeId === nodeId);
    if (existing) { alert("Switch already on this node"); return; }
    const id = `t_${this.level.tools.length + 1}`;
    const tool: ToolDef = {
      id,
      type: "switch",
      nodeId,
      config: { options: incident.map((e) => e.id) },
    };
    this.level.tools.push(tool);
    this.drawTool(tool);
  }

  private addEdgeTool(edgeId: string, type: ToolToolKind) {
    if (type === "switch") return;
    const id = `t_${this.level.tools.length + 1}`;
    const tool: ToolDef = { id, type, edgeId };
    this.level.tools.push(tool);
    this.drawTool(tool);
  }

  private drawNode(def: NodeDef) {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.16, 18),
      new THREE.MeshToonMaterial({ color: NODE_COLOR[def.kind] }),
    );
    base.position.set(def.pos.x, 0.08, def.pos.y);
    this.scene.add(base);
    this.nodeMeshes.set(def.id, { base });
  }

  private drawEdge(def: EdgeDef) {
    const a = this.level.nodes.find((n) => n.id === def.a);
    const b = this.level.nodes.find((n) => n.id === def.b);
    if (!a || !b) return;
    const dx = b.pos.x - a.pos.x;
    const dy = b.pos.y - a.pos.y;
    const len = Math.hypot(dx, dy);
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(len, 0.06, 0.55),
      new THREE.MeshToonMaterial({ color: 0x3c3f5a }),
    );
    m.position.set((a.pos.x + b.pos.x) / 2, 0.04, (a.pos.y + b.pos.y) / 2);
    m.rotation.y = -Math.atan2(dy, dx);
    this.scene.add(m);
    this.edgeMeshes.set(def.id, m);
  }

  private drawTool(def: ToolDef) {
    let pos = new THREE.Vector3();
    if (def.nodeId) {
      const n = this.level.nodes.find((x) => x.id === def.nodeId);
      if (n) pos.set(n.pos.x, 0.5, n.pos.y);
    } else if (def.edgeId) {
      const e = this.level.edges.find((x) => x.id === def.edgeId);
      if (e) {
        const a = this.level.nodes.find((n) => n.id === e.a)!;
        const b = this.level.nodes.find((n) => n.id === e.b)!;
        pos.set((a.pos.x + b.pos.x) / 2, 0.4, (a.pos.y + b.pos.y) / 2);
      }
    }
    const colorMap: Record<ToolToolKind, number> = {
      switch: 0xffe066, stoplight: 0xff3c47, barrier: 0xff5b6e, speedZone: 0x74e07c, portal: 0xb586ff,
    };
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(0.35, 0.35, 0.35),
      new THREE.MeshToonMaterial({ color: colorMap[def.type as ToolToolKind] ?? 0xffffff }),
    );
    m.position.copy(pos);
    this.scene.add(m);
    this.toolMeshes.set(def.id, m);
  }

  private deleteNode(id: string) {
    this.level.nodes = this.level.nodes.filter((n) => n.id !== id);
    const removedEdges = this.level.edges.filter((e) => e.a === id || e.b === id).map((e) => e.id);
    this.level.edges = this.level.edges.filter((e) => !removedEdges.includes(e.id));
    this.level.spawns = this.level.spawns.filter((s) => s.nodeId !== id);
    this.level.stations = this.level.stations.filter((s) => s.nodeId !== id);
    this.level.exits = this.level.exits.filter((s) => s.nodeId !== id);
    this.level.tools = this.level.tools.filter((t) => t.nodeId !== id && !(t.edgeId && removedEdges.includes(t.edgeId)));
    const m = this.nodeMeshes.get(id);
    if (m) { this.scene.remove(m.base); if (m.ring) this.scene.remove(m.ring); this.nodeMeshes.delete(id); }
    for (const eid of removedEdges) {
      const em = this.edgeMeshes.get(eid);
      if (em) { this.scene.remove(em); this.edgeMeshes.delete(eid); }
    }
  }

  private deleteEdge(id: string) {
    this.level.edges = this.level.edges.filter((e) => e.id !== id);
    this.level.tools = this.level.tools.filter((t) => t.edgeId !== id);
    const m = this.edgeMeshes.get(id);
    if (m) { this.scene.remove(m); this.edgeMeshes.delete(id); }
  }

  private markRing(nodeId: string, on: boolean) {
    const nm = this.nodeMeshes.get(nodeId);
    if (!nm) return;
    if (on && !nm.ring) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.55, 0.7, 24),
        new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(nm.base.position.x, 0.06, nm.base.position.z);
      this.scene.add(ring);
      nm.ring = ring;
    } else if (!on && nm.ring) {
      this.scene.remove(nm.ring);
      nm.ring = undefined;
    }
  }

  private markNodeColor(id: string, color: number) {
    const nm = this.nodeMeshes.get(id);
    if (!nm) return;
    (nm.base.material as THREE.MeshToonMaterial).color.setHex(color);
    const node = this.level.nodes.find((n) => n.id === id);
    if (!node) return;
    if (node.kind === "station") {
      const def = this.level.stations.find((s) => s.nodeId === id);
      if (def) (nm.base.material as THREE.MeshToonMaterial).color.setHex(COLOR_HEX[def.color]);
    }
    if (node.kind === "spawn") {
      const def = this.level.spawns.find((s) => s.nodeId === id);
      if (def) (nm.base.material as THREE.MeshToonMaterial).color.setHex(COLOR_HEX[def.busColor]);
    }
  }

  private refreshFlow() {
    this.flow.dispose(this.flowGroup);
    if (this.level.nodes.length < 2 || this.level.edges.length === 0) return;
    const lvl: LevelDef = { ...this.level };
    const graph = PathGraph.fromLevel(lvl);
    this.flow.build(graph, this.flowGroup);
    const ctx = {
      switchOverrides: new Map<string, string>(),
      blocked: new Set<string>(),
      exits: new Set(this.level.exits.map((e) => e.nodeId)),
    };
    for (const t of this.level.tools) {
      if (t.type === "switch" && t.nodeId && t.config) {
        const opts = (t.config as { options?: string[] }).options ?? [];
        if (opts[0]) ctx.switchOverrides.set(t.nodeId, opts[0]);
      }
    }
    for (const s of this.level.spawns) {
      const path = Pathfinder.simulateFlow(graph, s.nodeId, s.startEdge, ctx);
      for (const step of path) this.flow.setActive(step.edge, step.fromA);
    }
  }

  private findKey<T, V>(map: Map<string, T>, target: V, accessor: (t: T) => V): string | undefined {
    for (const [id, v] of map) if (accessor(v) === target) return id;
    return undefined;
  }

  exit() {
    this.ctxRef.renderer.domElement.removeEventListener("pointerdown", this.handlePointer);
  }
  update(dt: number) {
    this.flow.update(dt);
  }
  resize(w: number, h: number) {
    const aspect = w / h;
    this.camera.left = -10 * aspect;
    this.camera.right = 10 * aspect;
    this.camera.top = 10;
    this.camera.bottom = -10;
    this.camera.updateProjectionMatrix();
  }
}

function makeEmptyLevel(): LevelDef {
  return {
    id: "custom",
    name: "Custom",
    difficulty: 1,
    par: 1000,
    timeLimit: 90,
    nodes: [],
    edges: [],
    spawns: [],
    stations: [],
    exits: [],
    tools: [],
    objectives: [{ type: "delivery", target: 5 }],
  };
}

function nextId(arr: { id: string }[], prefix: string): string {
  let i = arr.length + 1;
  while (arr.some((x) => x.id === `${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

function round(v: number) { return Math.round(v); }
