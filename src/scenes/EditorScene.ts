import * as THREE from "three";
import type { BaseScene, SceneContext } from "../SceneManager";
import type { LevelDef, NodeDef, EdgeDef, ToolDef, ColorKey } from "../game/types";
import { setupToonLighting } from "../game/fx/ToonLights";

type Tool = "node" | "edge" | "stop" | "switch" | "spawn" | "delete";

export class EditorScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.OrthographicCamera;
  private level: LevelDef = {
    id: "custom",
    name: "Custom",
    difficulty: 1,
    par: 1000,
    timeLimit: 90,
    nodes: [],
    edges: [],
    stops: [],
    spawns: [],
    tools: [],
    objectives: [{ type: "delivery", target: 5 }],
  };
  private tool: Tool = "node";
  private edgeStart?: string;
  private nodeMeshes = new Map<string, THREE.Mesh>();
  private edgeMeshes = new Map<string, THREE.Mesh>();
  private uiRoot!: HTMLElement;
  private ctxRef!: SceneContext;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private ground!: THREE.Mesh;

  constructor() {
    const aspect = 1;
    this.camera = new THREE.OrthographicCamera(-10 * aspect, 10 * aspect, 10, -10, 0.1, 50);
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

    this.buildPanel();
    ctx.renderer.domElement.addEventListener("pointerdown", this.handlePointer);
  }

  private buildPanel() {
    const root = document.createElement("div");
    root.className = "menu-screen transparent";
    root.style.justifyContent = "flex-start";
    root.innerHTML = `
      <button class="btn ghost back-btn" data-go="menu">← Back</button>
      <div class="editor-panel">
        <h3>Level Editor</h3>
        <div class="editor-tool">
          <button data-tool="node">Node</button>
          <button data-tool="edge">Edge</button>
          <button data-tool="stop">Stop</button>
          <button data-tool="switch">Switch</button>
          <button data-tool="spawn">Spawn</button>
          <button data-tool="delete">Delete</button>
        </div>
        <div class="hint">Click empty grid to place. Click two nodes for edge. Stop adds red passengers.</div>
        <button class="btn small" data-act="export">Export JSON</button>
        <button class="btn small ghost" data-act="clear">Clear</button>
      </div>
    `;
    this.uiRoot.appendChild(root);
    const updateTool = () => {
      root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => {
        b.classList.toggle("active", b.dataset.tool === this.tool);
      });
    };
    updateTool();
    root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => {
      b.addEventListener("click", () => {
        this.tool = b.dataset.tool as Tool;
        this.edgeStart = undefined;
        updateTool();
      });
    });
    root.querySelector<HTMLButtonElement>("[data-act='export']")?.addEventListener("click", () => {
      const json = JSON.stringify(this.level, null, 2);
      navigator.clipboard?.writeText(json).catch(() => {});
      console.log(json);
      alert("Level JSON copied to clipboard");
    });
    root.querySelector<HTMLButtonElement>("[data-act='clear']")?.addEventListener("click", () => {
      this.level.nodes = [];
      this.level.edges = [];
      this.level.stops = [];
      this.level.spawns = [];
      this.level.tools = [];
      for (const m of this.nodeMeshes.values()) this.scene.remove(m);
      for (const m of this.edgeMeshes.values()) this.scene.remove(m);
      this.nodeMeshes.clear();
      this.edgeMeshes.clear();
    });
    root.querySelector<HTMLButtonElement>("[data-go]")?.addEventListener("click", () => {
      void this.ctxRef.go("menu");
    });
  }

  private handlePointer = (e: PointerEvent) => {
    const rect = this.ctxRef.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const nodeHits = this.raycaster.intersectObjects([...this.nodeMeshes.values()], false);
    const groundHits = this.raycaster.intersectObject(this.ground, false);
    const hitNode = nodeHits[0]?.object as THREE.Mesh | undefined;
    const hitNodeId = hitNode ? this.findNodeId(hitNode) : undefined;
    const ground = groundHits[0]?.point;

    if (this.tool === "node" && ground && !hitNodeId) {
      const id = `n${this.level.nodes.length + 1}`;
      const node: NodeDef = { id, pos: { x: round(ground.x), y: round(ground.z) } };
      this.level.nodes.push(node);
      this.drawNode(node);
      return;
    }
    if (this.tool === "edge" && hitNodeId) {
      if (!this.edgeStart) { this.edgeStart = hitNodeId; return; }
      if (this.edgeStart === hitNodeId) { this.edgeStart = undefined; return; }
      const id = `e${this.level.edges.length + 1}`;
      const edge: EdgeDef = { id, a: this.edgeStart, b: hitNodeId };
      this.level.edges.push(edge);
      this.drawEdge(edge);
      this.edgeStart = undefined;
      return;
    }
    if (this.tool === "stop" && hitNodeId) {
      const exists = this.level.stops.find((s) => s.nodeId === hitNodeId);
      if (exists) exists.passengers.push("red" as ColorKey);
      else this.level.stops.push({ nodeId: hitNodeId, passengers: ["red"] });
      this.markNode(hitNodeId, 0xff5b6e);
      return;
    }
    if (this.tool === "switch" && hitNodeId) {
      const id = `sw${this.level.tools.length + 1}`;
      const tool: ToolDef = { id, type: "switch", nodeId: hitNodeId, config: { options: [] } };
      this.level.tools.push(tool);
      this.markNode(hitNodeId, 0x46d2ff);
      return;
    }
    if (this.tool === "spawn") {
      const edgeHits = this.raycaster.intersectObjects([...this.edgeMeshes.values()], false);
      const m = edgeHits[0]?.object as THREE.Mesh | undefined;
      if (!m) return;
      const eid = this.findEdgeId(m);
      if (!eid) return;
      this.level.spawns.push({ edgeId: eid, at: this.level.spawns.length * 6 + 2, busColor: "red" });
      return;
    }
    if (this.tool === "delete" && hitNodeId) {
      this.level.nodes = this.level.nodes.filter((n) => n.id !== hitNodeId);
      this.level.edges = this.level.edges.filter((e) => e.a !== hitNodeId && e.b !== hitNodeId);
      this.level.stops = this.level.stops.filter((s) => s.nodeId !== hitNodeId);
      const m = this.nodeMeshes.get(hitNodeId);
      if (m) { this.scene.remove(m); this.nodeMeshes.delete(hitNodeId); }
    }
  };

  private drawNode(def: NodeDef) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.4, 0.12, 16),
      new THREE.MeshToonMaterial({ color: 0x6470a4 }),
    );
    m.position.set(def.pos.x, 0.1, def.pos.y);
    this.scene.add(m);
    this.nodeMeshes.set(def.id, m);
  }

  private drawEdge(def: EdgeDef) {
    const a = this.level.nodes.find((n) => n.id === def.a)!;
    const b = this.level.nodes.find((n) => n.id === def.b)!;
    const ax = a.pos.x, ay = a.pos.y, bx = b.pos.x, by = b.pos.y;
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(len, 0.04, 0.4),
      new THREE.MeshToonMaterial({ color: 0x44475a }),
    );
    m.position.set((ax + bx) / 2, 0.04, (ay + by) / 2);
    m.rotation.y = -Math.atan2(dy, dx);
    this.scene.add(m);
    this.edgeMeshes.set(def.id, m);
  }

  private markNode(id: string, color: number) {
    const m = this.nodeMeshes.get(id);
    if (!m) return;
    (m.material as THREE.MeshToonMaterial).color.setHex(color);
  }

  private findNodeId(mesh: THREE.Mesh): string | undefined {
    for (const [id, m] of this.nodeMeshes) if (m === mesh) return id;
    return undefined;
  }
  private findEdgeId(mesh: THREE.Mesh): string | undefined {
    for (const [id, m] of this.edgeMeshes) if (m === mesh) return id;
    return undefined;
  }

  exit() {
    this.ctxRef.renderer.domElement.removeEventListener("pointerdown", this.handlePointer);
  }
  update() {}
  resize(w: number, h: number) {
    const aspect = w / h;
    this.camera.left = -10 * aspect;
    this.camera.right = 10 * aspect;
    this.camera.top = 10;
    this.camera.bottom = -10;
    this.camera.updateProjectionMatrix();
  }
}

function round(v: number) { return Math.round(v); }
