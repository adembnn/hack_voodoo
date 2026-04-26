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
import { Pathfinder, type PathContext } from "../game/Pathfinder";
import { FlowField } from "../game/FlowField";
import { Bus } from "../game/Bus";
import { popIn } from "../game/fx/Squash";
import { LevelLoader } from "../game/LevelLoader";
import { ALL_BUS_TYPES, BUS_TYPES, busTypeOf, type BusTypeKey } from "../game/BusTypes";
import { generateLevel, type GenDifficulty } from "../game/LevelGenerator";

type Tab = "roads" | "logic" | "tools" | "design";
type RoadTool = "node" | "edge" | "delete";
type LogicTool = "spawn" | "station" | "exit" | "junction";
type ToolToolKind = "barrier";

type Decoration = { id: string; type: "tree"; x: number; z: number };

const NODE_COLOR: Record<NodeKind, number> = {
  junction: 0x5a6196,
  spawn: 0xffaa44,
  station: 0xff5b6e,
  exit: 0x74e07c,
};

interface NodeMesh { base: THREE.Mesh; ring?: THREE.Mesh; }

interface PreviewItem {
  label: string;
  key: string;
  obj: THREE.Object3D;
  canvas: HTMLCanvasElement;
}

interface PointerDrag {
  nodeId?: string;
  toolId?: string;
  decorId?: string;
  fromPanel?: string;
  worldStart: THREE.Vector3;
  screenStart: { x: number; y: number };
  moved: boolean;
  ghostObj?: THREE.Object3D;
}

export class EditorScene implements BaseScene {
  scene = new THREE.Scene();
  camera: THREE.OrthographicCamera;

  private level: LevelDef = makeEmptyLevel();
  private decorations: Decoration[] = [];
  private tab: Tab = "roads";
  private roadTool: RoadTool = "node";
  private logicTool: LogicTool = "junction";
  private toolKind: ToolToolKind = "barrier";
  private edgeStart?: string;

  private nodeMeshes = new Map<string, NodeMesh>();
  private edgeMeshes = new Map<string, THREE.Mesh>();
  private toolMeshes = new Map<string, THREE.Mesh>();
  private decorationMeshes = new Map<string, THREE.Object3D>();

  private uiRoot!: HTMLElement;
  private ctxRef!: SceneContext;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private ground!: THREE.Mesh;
  private flow = new FlowField();
  private flowGroup = new THREE.Group();
  private panel!: HTMLElement;

  private editorGraph: PathGraph | null = null;
  private buses: Bus[] = [];
  private elapsed = 0;
  private busIdCounter = 0;
  private busNextSpawn = new Map<string, number>();

  private selected: { kind: "node" | "edge" | "tool" | "decor"; id: string } | null = null;
  private selRing: THREE.Mesh | null = null;
  private deleteSelBtn: HTMLButtonElement | null = null;
  private inspectorEl: HTMLElement | null = null;
  private settingsEl: HTMLElement | null = null;
  /**
   * When true, level.timeLimit follows the auto-tune formula and is recomputed
   * whenever the level structure changes. Flipping the time-limit input by
   * hand sets this to false ("user has taken over"). Restoring an existing
   * saved level also sets it to false (level is considered hand-tuned).
   */
  private autoTimeLimit = true;

  private draftId = `user_${Date.now()}`;
  private levelName = "My Level";
  private currentColor: ColorKey = "red";
  private currentInterval = 4;

  // Drag state
  private drag: PointerDrag | null = null;
  private tempEdgeLine: THREE.Line | null = null;

  // Preview renderer — shared mini renderer for all tool cards
  private previewRenderer: THREE.WebGLRenderer | null = null;
  private previewScene = new THREE.Scene();
  private previewCamera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  private previewItems: PreviewItem[] = [];
  private previewDirty = false;

  constructor() {
    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 50);
    this.camera.position.set(0, 12, 0);
    this.camera.lookAt(0, 0, 0);

    this.previewCamera.position.set(1.4, 1.0, 1.4);
    this.previewCamera.lookAt(0, 0.3, 0);
    this.previewScene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(2, 4, 3);
    this.previewScene.add(sun);
  }

  enter(ctx: SceneContext, params?: Record<string, unknown>) {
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

    // If we're loading a saved user level, populate id/name BEFORE buildPanel
    // so the name input picks up the right value at construction time.
    let pendingLevel: LevelDef | null = null;
    if (params?.loadLevelId) {
      const id = String(params.loadLevelId);
      const def = LevelLoader.loadMyLevel(id);
      if (def) {
        this.draftId = id;
        this.levelName = def.name ?? "My Level";
        pendingLevel = def;
      }
    }

    this.buildPreviewRenderer();
    this.buildPanel();

    ctx.renderer.domElement.addEventListener("pointerdown", this.handlePointerDown);
    document.addEventListener("pointermove", this.handlePointerMove);
    document.addEventListener("pointerup", this.handlePointerUp);
    document.addEventListener("keydown", this.handleKeyDown);

    if (pendingLevel) this.restoreLevel(pendingLevel);

    if (params?.restoreDraft) {
      const raw = sessionStorage.getItem("pathflow.editor.draft");
      if (raw) this.restoreLevel(JSON.parse(raw) as LevelDef);
      const savedId = sessionStorage.getItem("pathflow.editor.draftId");
      if (savedId) this.draftId = savedId;
      const savedName = sessionStorage.getItem("pathflow.editor.draftName");
      if (savedName) this.levelName = savedName;
      // Resume the user's auto-tune intent from before play-test.
      const savedAuto = sessionStorage.getItem("pathflow.editor.draftAutoTimeLimit");
      if (savedAuto != null) this.autoTimeLimit = savedAuto === "1";
      this.renderLevelSettings();
    }
  }

  private buildPreviewRenderer() {
    try {
      const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      r.setSize(80, 80);
      r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      r.setClearColor(0x000000, 0);
      this.previewRenderer = r;
    } catch {
      // WebGL not available — previews will be blank canvases
    }
  }

  private makePreviewObj(key: string): THREE.Object3D {
    const g = new THREE.Group();
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c });
    switch (key) {
      case "node": {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.16, 20), toon(0x5a6196));
        m.position.y = 0.08; g.add(m); break;
      }
      case "edge": {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.25), toon(0x3c3f5a));
        m.position.y = 0.05; g.add(m); break;
      }
      case "delete": {
        const a = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), toon(0xff3c47));
        a.rotation.z = Math.PI / 4; a.position.y = 0.35; g.add(a);
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), toon(0xff3c47));
        b.rotation.z = -Math.PI / 4; b.position.y = 0.35; g.add(b); break;
      }
      case "junction": {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.16, 20), toon(0x5a6196));
        m.position.y = 0.08; g.add(m); break;
      }
      case "spawn": {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.16, 20), toon(0xffaa44));
        base.position.y = 0.08; g.add(base);
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.28, 4), toon(0xffcc00));
        arrow.position.y = 0.5; g.add(arrow); break;
      }
      case "station": {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.16, 20), toon(0xff5b6e));
        base.position.y = 0.08; g.add(base);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.5, 8), toon(0xcccccc));
        post.position.y = 0.35; g.add(post);
        const sign = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.18, 0.05), toon(0xff5b6e));
        sign.position.y = 0.65; g.add(sign); break;
      }
      case "exit": {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.08, 8, 24), toon(0x74e07c));
        ring.rotation.x = Math.PI / 2; ring.position.y = 0.35; g.add(ring);
        const flag = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.4, 4), toon(0x74e07c));
        flag.position.y = 0.6; g.add(flag); break;
      }
      case "barrier": {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.07, 0.07), toon(0xff3c47));
        bar.position.y = 0.4; g.add(bar);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.4, 0.07), toon(0xffffff));
        post.position.set(-0.35, 0.2, 0); g.add(post); break;
      }
      case "speedZone": {
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.04, 0.45), toon(0x74e07c));
        pad.position.y = 0.02; g.add(pad);
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 4), toon(0xffffff));
        arrow.rotation.z = -Math.PI / 2; arrow.position.set(0.1, 0.18, 0); g.add(arrow); break;
      }
      case "portal": {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.06, 8, 24), toon(0xb586ff));
        ring.rotation.x = Math.PI / 2; ring.position.y = 0.4; g.add(ring); break;
      }
      case "tree": {
        // Use asset if available, else fallback
        if (this.ctxRef?.assets) {
          try { return this.ctxRef.assets.get("env_tree"); } catch { /* fallback */ }
        }
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.4, 6), toon(0x6b4023));
        trunk.position.y = 0.2; g.add(trunk);
        const leaves = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), toon(0x55b069));
        leaves.position.y = 0.6; g.add(leaves); break;
      }
    }
    return g;
  }

  private addPreviewItem(label: string, key: string, canvas: HTMLCanvasElement) {
    const obj = this.makePreviewObj(key);
    this.previewItems.push({ label, key, obj, canvas });
    this.previewDirty = true;
  }

  private renderPreviews() {
    const r = this.previewRenderer;
    if (!r) return;
    for (const item of this.previewItems) {
      while (this.previewScene.children.length > 2) this.previewScene.remove(this.previewScene.children[2]);
      this.previewScene.add(item.obj);
      r.render(this.previewScene, this.previewCamera);
      const ctx2d = item.canvas.getContext("2d");
      if (ctx2d) {
        ctx2d.clearRect(0, 0, 80, 80);
        ctx2d.drawImage(r.domElement, 0, 0, 80, 80);
      }
    }
  }

  private restoreLevel(level: LevelDef) {
    this.level = level;
    // A persisted level already ships with a curated timeLimit — respect it
    // and let the user re-enable auto via the ⚙ Auto button if they want.
    this.autoTimeLimit = false;
    this.renderLevelSettings();
    this.decorations = (level.decorations ?? []).map((d) => ({ ...d }));
    for (const node of level.nodes) this.drawNode(node);
    for (const node of level.nodes) this.markNodeColor(node.id, NODE_COLOR[node.kind]);
    for (const edge of level.edges) this.drawEdge(edge);
    for (const tool of level.tools) this.drawTool(tool);
    for (const d of this.decorations) this.drawDecoration(d);
    this.refreshFlow();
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
      <button class="editor-panel-handle" data-handle type="button" aria-label="Toggle editor panel">Editor tools</button>
      <h3>Editor</h3>
      <input class="editor-name-input" data-name type="text" placeholder="Level name…" value="My Level" />
      <div class="editor-tabs">
        <button data-tab="roads">Roads</button>
        <button data-tab="logic">Logic</button>
        <button data-tab="tools">Tools</button>
        <button data-tab="design">Design</button>
      </div>
      <div class="editor-settings" data-settings></div>
      <div class="editor-body" data-body></div>
      <div class="editor-inspector" data-inspector hidden></div>
      <div class="editor-actions">
        <button class="btn small" data-act="play">▶ Test</button>
        <button class="btn small ghost" data-act="generate" title="Generate a level">✨ Generate</button>
        <button class="btn small ghost" data-act="export">Export</button>
        <button class="btn small ghost" data-act="clear">Clear</button>
      </div>
      <button class="btn small editor-delete-btn" data-act="delete-sel" disabled>× Delete</button>
    `;
    this.uiRoot.appendChild(root);
    this.panel = root;

    // Mobile bottom-sheet toggle. The CSS makes the panel translate so only
    // the handle (`56px`) sticks out — tap the handle to slide the body up.
    const handle = root.querySelector<HTMLButtonElement>("[data-handle]");
    handle?.addEventListener("click", (e) => {
      e.stopPropagation();
      root.classList.toggle("is-open");
    });
    // Tapping the canvas should auto-close the panel so the user can edit
    // without an obstructing UI overlay. We register the listener on the
    // renderer's canvas so it doesn't interfere with the panel itself.
    this.ctxRef.renderer.domElement.addEventListener("pointerdown", () => {
      if (root.classList.contains("is-open")) root.classList.remove("is-open");
    });

    root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab as Tab;
        this.edgeStart = undefined;
        this.removeTempEdgeLine();
        this.previewItems = [];
        this.renderPanelBody();
      });
    });
    root.querySelector<HTMLButtonElement>("[data-act='export']")?.addEventListener("click", () => {
      const json = JSON.stringify({ ...this.level, decorations: this.decorations }, null, 2);
      navigator.clipboard?.writeText(json).catch(() => {});
      console.log(json);
      alert("Level JSON copied to clipboard.");
    });
    root.querySelector<HTMLButtonElement>("[data-act='clear']")?.addEventListener("click", () => this.clearLevel());
    root.querySelector<HTMLButtonElement>("[data-act='play']")?.addEventListener("click", () => this.playTest());
    root.querySelector<HTMLButtonElement>("[data-act='generate']")?.addEventListener("click", () => this.openGenerateModal());
    this.deleteSelBtn = root.querySelector<HTMLButtonElement>("[data-act='delete-sel']");
    this.deleteSelBtn?.addEventListener("click", () => this.deleteSelected());
    this.inspectorEl = root.querySelector<HTMLElement>("[data-inspector]");
    this.settingsEl = root.querySelector<HTMLElement>("[data-settings]");
    this.renderLevelSettings();

    const nameInput = root.querySelector<HTMLInputElement>("[data-name]");
    if (nameInput) {
      nameInput.value = this.levelName;
      nameInput.addEventListener("input", () => { this.levelName = nameInput.value.trim() || "My Level"; });
    }

    this.renderPanelBody();
  }

  private makeCardGrid(
    items: Array<{ key: string; label: string; active?: boolean; onClick: () => void }>,
  ): HTMLElement {
    const grid = document.createElement("div");
    grid.className = "tool-cards";
    for (const item of items) {
      const card = document.createElement("div");
      card.className = "tool-card" + (item.active ? " active" : "");
      card.dataset.cardKey = item.key;

      const canvas = document.createElement("canvas");
      canvas.width = 80;
      canvas.height = 80;
      canvas.className = "preview-canvas";

      const label = document.createElement("span");
      label.className = "tool-card-label";
      label.textContent = item.label;

      card.appendChild(canvas);
      card.appendChild(label);
      grid.appendChild(card);

      // Register preview — defer one frame so DOM is mounted
      requestAnimationFrame(() => this.addPreviewItem(item.label, item.key, canvas));

      card.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        item.onClick();
        // If design tab: begin panel-drag (will create ghost on first pointermove)
        if (this.tab === "design") {
          this.drag = {
            fromPanel: item.key,
            worldStart: new THREE.Vector3(),
            screenStart: { x: e.clientX, y: e.clientY },
            moved: false,
          };
        }
      });
    }
    return grid;
  }

  private renderPanelBody() {
    const body = this.panel.querySelector<HTMLDivElement>("[data-body]");
    if (!body) return;
    this.panel.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.classList.toggle("active", b.dataset.tab === this.tab),
    );
    body.innerHTML = "";
    // Clear old preview registrations for this tab rebuild
    this.previewItems = [];

    if (this.tab === "roads") {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent = "Drag nodes to reposition. Edge: drag node→node.";
      body.appendChild(hint);

      const cards = this.makeCardGrid([
        { key: "node", label: "Node", active: this.roadTool === "node", onClick: () => { this.roadTool = "node"; this.renderPanelBody(); } },
        { key: "edge", label: "Edge", active: this.roadTool === "edge", onClick: () => { this.roadTool = "edge"; this.edgeStart = undefined; this.removeTempEdgeLine(); this.renderPanelBody(); } },
        { key: "delete", label: "Delete", active: this.roadTool === "delete", onClick: () => { this.roadTool = "delete"; this.renderPanelBody(); } },
      ]);
      body.appendChild(cards);
    }

    if (this.tab === "logic") {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent = "Tap a node to set its role.";
      body.appendChild(hint);

      const cards = this.makeCardGrid([
        { key: "junction", label: "Junction", active: this.logicTool === "junction", onClick: () => { this.logicTool = "junction"; this.renderPanelBody(); } },
        { key: "spawn", label: "Spawn", active: this.logicTool === "spawn", onClick: () => { this.logicTool = "spawn"; this.renderPanelBody(); } },
        { key: "station", label: "Station", active: this.logicTool === "station", onClick: () => { this.logicTool = "station"; this.renderPanelBody(); } },
        { key: "exit", label: "Exit", active: this.logicTool === "exit", onClick: () => { this.logicTool = "exit"; this.renderPanelBody(); } },
      ]);
      body.appendChild(cards);

      const colorLabel = document.createElement("div");
      colorLabel.className = "hint";
      colorLabel.textContent = "Color:";
      body.appendChild(colorLabel);

      const colorRow = document.createElement("div");
      colorRow.className = "color-row";
      colorRow.innerHTML = ALL_COLORS.map(
        (c) => `<button data-color="${c}" style="background:${COLOR_HEX_CSS[c]}" class="${c === this.currentColor ? "active" : ""}"></button>`,
      ).join("");
      colorRow.querySelectorAll<HTMLButtonElement>("[data-color]").forEach((b) => {
        b.addEventListener("click", () => { this.currentColor = b.dataset.color as ColorKey; this.renderPanelBody(); });
      });
      body.appendChild(colorRow);

      const intLabel = document.createElement("label");
      intLabel.className = "hint editor-inline-field";
      intLabel.innerHTML = `Emit interval (s): <input type="number" min="1" max="20" step="1" data-interval value="${this.currentInterval}" />`;
      const intInp = intLabel.querySelector<HTMLInputElement>("[data-interval]")!;
      intInp.addEventListener("change", () => { this.currentInterval = Math.max(1, Number(intInp.value) || 4); });
      body.appendChild(intLabel);
    }

    if (this.tab === "tools") {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent = "Tap an edge to place the tool.";
      body.appendChild(hint);

      const cards = this.makeCardGrid([
        { key: "barrier", label: "Barrier", active: this.toolKind === "barrier", onClick: () => { this.toolKind = "barrier"; this.renderPanelBody(); } },
      ]);
      body.appendChild(cards);
    }

    if (this.tab === "design") {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent = "Drag onto the map to place.";
      body.appendChild(hint);

      const cards = this.makeCardGrid([
        { key: "tree", label: "Tree", active: false, onClick: () => {} },
      ]);
      body.appendChild(cards);
    }

    // Force preview render on next frame once canvases are registered
    requestAnimationFrame(() => { this.previewDirty = true; });
  }

  private getWorldPos(e: PointerEvent): THREE.Vector3 | null {
    const rect = this.ctxRef.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const groundHits = this.raycaster.intersectObject(this.ground, false);
    return groundHits[0]?.point ?? null;
  }

  private handlePointerDown = (e: PointerEvent) => {
    const tgt = e.target as HTMLElement | null;
    if (tgt?.closest(".editor-panel, .back-btn, .modal-backdrop, .btn")) return;

    const world = this.getWorldPos(e);
    const nodeHits = this.raycaster.intersectObjects([...this.nodeMeshes.values()].map((m) => m.base), false);
    const edgeHits = this.raycaster.intersectObjects([...this.edgeMeshes.values()], false);
    const toolHits = this.raycaster.intersectObjects([...this.toolMeshes.values()], false);
    const decorHits = this.raycaster.intersectObjects([...this.decorationMeshes.values()], true);

    const hitNodeId = nodeHits[0] ? this.findKey(this.nodeMeshes, nodeHits[0].object as THREE.Mesh, (n) => n.base) : undefined;
    const hitEdgeId = edgeHits[0] ? this.findKey(this.edgeMeshes, edgeHits[0].object as THREE.Mesh, (m) => m) : undefined;
    const hitToolId = toolHits[0] ? this.findKey(this.toolMeshes, toolHits[0].object as THREE.Mesh, (m) => m) : undefined;
    let hitDecorId: string | undefined;
    if (decorHits[0]) {
      const hitObj = decorHits[0].object;
      for (const [id, obj] of this.decorationMeshes) {
        let found = false;
        obj.traverse((c) => { if (c === hitObj) found = true; });
        if (found) { hitDecorId = id; break; }
      }
    }

    if (hitToolId) this.selectObject("tool", hitToolId);
    else if (hitNodeId) this.selectObject("node", hitNodeId);
    else if (hitEdgeId) this.selectObject("edge", hitEdgeId);
    else if (hitDecorId) this.selectObject("decor", hitDecorId);
    else this.clearSelection();

    if (!world) return;

    // Drag existing node
    if (hitNodeId && this.tab !== "roads") {
      // non-roads tabs: just select, no drag
    } else if (hitNodeId && this.roadTool === "edge") {
      // Edge mode: clicks toggle the edge endpoints — don't drag-move
      // the node, just track the click so handleClick can run on pointerup.
      this.drag = {
        worldStart: world.clone(),
        screenStart: { x: e.clientX, y: e.clientY },
        moved: false,
      };
      return;
    } else if (hitNodeId && this.roadTool !== "delete") {
      // Node tool (and other non-delete road tools): allow drag-to-move.
      this.drag = {
        nodeId: hitNodeId,
        worldStart: world.clone(),
        screenStart: { x: e.clientX, y: e.clientY },
        moved: false,
      };
      return;
    }

    // Drag existing tool
    if (hitToolId && this.tab === "tools") {
      this.drag = { toolId: hitToolId, worldStart: world.clone(), screenStart: { x: e.clientX, y: e.clientY }, moved: false };
      return;
    }

    // Drag existing decoration
    if (hitDecorId && this.tab === "design") {
      this.drag = { decorId: hitDecorId, worldStart: world.clone(), screenStart: { x: e.clientX, y: e.clientY }, moved: false };
      return;
    }

    this.drag = { worldStart: world.clone(), screenStart: { x: e.clientX, y: e.clientY }, moved: false };
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.drag) return;
    const dx = e.clientX - this.drag.screenStart.x;
    const dz = e.clientY - this.drag.screenStart.y;
    if (!this.drag.moved && Math.hypot(dx, dz) < 5) return;
    this.drag.moved = true;

    const world = this.getWorldPos(e);
    if (!world) return;

    // Move existing node
    if (this.drag.nodeId) {
      const nm = this.nodeMeshes.get(this.drag.nodeId);
      if (nm) {
        nm.base.position.set(round(world.x), 0.08, round(world.z));
        if (nm.ring) nm.ring.position.set(round(world.x), 0.06, round(world.z));
        if (this.selRing) this.selRing.position.set(round(world.x), 0.12, round(world.z));
      }
      // If also dragging edge start, update temp line
      if (this.edgeStart === this.drag.nodeId) this.updateTempEdgeLine(world);
      // Redraw dependent edges live
      this.redrawEdgesForNode(this.drag.nodeId, round(world.x), round(world.z));
      return;
    }

    // Move tool along edge (simplified: free move for now)
    if (this.drag.toolId) {
      const m = this.toolMeshes.get(this.drag.toolId);
      if (m) m.position.set(world.x, m.position.y, world.z);
      return;
    }

    // Move decoration
    if (this.drag.decorId) {
      const m = this.decorationMeshes.get(this.drag.decorId);
      if (m) m.position.set(round(world.x), m.position.y, round(world.z));
      return;
    }

    // Edge draw temp line (no specific nodeId drag but edgeStart set)
    if (this.edgeStart) {
      this.updateTempEdgeLine(world);
      return;
    }

    // Ghost for panel drag
    if (this.drag.fromPanel) {
      if (!this.drag.ghostObj) {
        const ghost = this.makePreviewObj(this.drag.fromPanel);
        ghost.traverse((c) => {
          if (c instanceof THREE.Mesh) {
            (c.material as THREE.Material).transparent = true;
            (c.material as THREE.Material).opacity = 0.55;
          }
        });
        this.scene.add(ghost);
        this.drag.ghostObj = ghost;
      }
      this.drag.ghostObj.position.set(round(world.x), 0, round(world.z));
    }
  };

  private handlePointerUp = (e: PointerEvent) => {
    const drag = this.drag;
    this.drag = null;

    if (!drag) return;
    const world = this.getWorldPos(e);

    // Commit node position
    if (drag.nodeId && drag.moved) {
      if (world) {
        const node = this.level.nodes.find((n) => n.id === drag.nodeId);
        if (node) { node.pos.x = round(world.x); node.pos.y = round(world.z); }
        // Redraw edges with final position
        this.redrawEdgesForNode(drag.nodeId, round(world.x), round(world.z));
        this.refreshFlow();
      }
      // Cancel any edge-start that was being dragged simultaneously
      if (this.edgeStart === drag.nodeId) {
        this.markRing(drag.nodeId, false);
        this.edgeStart = undefined;
        this.removeTempEdgeLine();
      }
      return;
    }

    // Commit tool position
    if (drag.toolId && drag.moved && world) {
      const tool = this.level.tools.find((t) => t.id === drag.toolId);
      if (tool) { tool.pos = { x: world.x, y: world.z }; }
      this.refreshFlow();
      return;
    }

    // Commit decoration drag
    if (drag.decorId && drag.moved && world) {
      const d = this.decorations.find((x) => x.id === drag.decorId);
      if (d) { d.x = round(world.x); d.z = round(world.z); }
      return;
    }

    // Place panel item (ghost → scene)
    if (drag.fromPanel && drag.moved && world) {
      if (drag.ghostObj) { this.scene.remove(drag.ghostObj); drag.ghostObj = undefined; }
      if (drag.fromPanel === "tree") {
        const id = `decor_${Date.now()}`;
        const d: Decoration = { id, type: "tree", x: round(world.x), z: round(world.z) };
        this.decorations.push(d);
        this.drawDecoration(d);
      }
      return;
    }

    // Clean up ghost if drag cancelled
    if (drag.ghostObj) { this.scene.remove(drag.ghostObj); }

    // Not a drag — treat as click
    if (drag.moved) return;

    this.handleClick(e, world);
  };

  private handleClick(e: PointerEvent, world: THREE.Vector3 | null) {
    const tgt = e.target as HTMLElement | null;
    if (tgt?.closest(".editor-panel, .back-btn, .modal-backdrop, .btn")) return;

    // Re-run raycasting for the click
    const nodeHits = this.raycaster.intersectObjects([...this.nodeMeshes.values()].map((m) => m.base), false);
    const edgeHits = this.raycaster.intersectObjects([...this.edgeMeshes.values()], false);
    const toolHits = this.raycaster.intersectObjects([...this.toolMeshes.values()], false);
    const hitNodeId = nodeHits[0] ? this.findKey(this.nodeMeshes, nodeHits[0].object as THREE.Mesh, (n) => n.base) : undefined;
    const hitEdgeId = edgeHits[0] ? this.findKey(this.edgeMeshes, edgeHits[0].object as THREE.Mesh, (m) => m) : undefined;
    const hitToolId = toolHits[0] ? this.findKey(this.toolMeshes, toolHits[0].object as THREE.Mesh, (m) => m) : undefined;

    if (this.tab === "roads") {
      if (this.roadTool === "node" && world && !hitNodeId) {
        const id = nextId(this.level.nodes, "n");
        const node: NodeDef = { id, pos: { x: round(world.x), y: round(world.z) }, kind: "junction" };
        this.level.nodes.push(node);
        this.drawNode(node);
        this.refreshFlow();
        return;
      }
      if (this.roadTool === "edge" && hitNodeId) {
        if (!this.edgeStart) {
          this.edgeStart = hitNodeId;
          this.markRing(hitNodeId, true);
          return;
        }
        if (this.edgeStart === hitNodeId) {
          this.markRing(hitNodeId, false);
          this.edgeStart = undefined;
          this.removeTempEdgeLine();
          return;
        }
        this.createEdge(this.edgeStart, hitNodeId);
        this.markRing(this.edgeStart, false);
        this.edgeStart = undefined;
        this.removeTempEdgeLine();
        return;
      }
      if (this.roadTool === "delete" && hitNodeId) {
        this.clearSelection();
        this.deleteNode(hitNodeId);
        this.refreshFlow();
        return;
      }
      if (this.roadTool === "delete" && hitEdgeId) {
        this.clearSelection();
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
      if (hitEdgeId) {
        this.addEdgeTool(hitEdgeId, this.toolKind, edgeHits[0]?.point);
        this.refreshFlow();
        return;
      }
    }

    // Edge creation: pointerup on a node while edgeStart is set
    if (this.edgeStart && hitNodeId && hitNodeId !== this.edgeStart) {
      this.createEdge(this.edgeStart, hitNodeId);
      this.markRing(this.edgeStart, false);
      this.edgeStart = undefined;
      this.removeTempEdgeLine();
    }

    void hitToolId;
  }

  private createEdge(aId: string, bId: string) {
    const id = nextId(this.level.edges, "e");
    const edge: EdgeDef = { id, a: aId, b: bId };
    this.level.edges.push(edge);
    this.drawEdge(edge);
    this.refreshFlow();
  }

  private updateTempEdgeLine(worldTarget: THREE.Vector3) {
    const startNode = this.level.nodes.find((n) => n.id === this.edgeStart);
    if (!startNode) return;
    this.removeTempEdgeLine();
    const pts = [new THREE.Vector3(startNode.pos.x, 0.1, startNode.pos.y), new THREE.Vector3(worldTarget.x, 0.1, worldTarget.z)];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: 0xffe066, opacity: 0.7, transparent: true });
    this.tempEdgeLine = new THREE.Line(geo, mat);
    this.scene.add(this.tempEdgeLine);
  }

  private removeTempEdgeLine() {
    if (this.tempEdgeLine) {
      this.scene.remove(this.tempEdgeLine);
      (this.tempEdgeLine.geometry as THREE.BufferGeometry).dispose();
      this.tempEdgeLine = null;
    }
  }

  private redrawEdgesForNode(nodeId: string, nx: number, nz: number) {
    for (const edge of this.level.edges) {
      if (edge.a !== nodeId && edge.b !== nodeId) continue;
      const m = this.edgeMeshes.get(edge.id);
      if (!m) continue;
      const aNode = this.level.nodes.find((n) => n.id === edge.a);
      const bNode = this.level.nodes.find((n) => n.id === edge.b);
      if (!aNode || !bNode) continue;
      const ax = edge.a === nodeId ? nx : aNode.pos.x;
      const az = edge.a === nodeId ? nz : aNode.pos.y;
      const bx = edge.b === nodeId ? nx : bNode.pos.x;
      const bz = edge.b === nodeId ? nz : bNode.pos.y;
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz);
      m.position.set((ax + bx) / 2, 0.04, (az + bz) / 2);
      m.scale.set(len / Math.hypot(bNode.pos.x - aNode.pos.x, bNode.pos.y - aNode.pos.y) || 1, 1, 1);
      m.rotation.y = -Math.atan2(dz, dx);
    }
  }

  private drawDecoration(d: Decoration) {
    let obj: THREE.Object3D;
    try { obj = this.ctxRef.assets.get("env_tree"); } catch {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.4, 6), new THREE.MeshToonMaterial({ color: 0x6b4023 }));
      trunk.position.y = 0.2; g.add(trunk);
      const leaves = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), new THREE.MeshToonMaterial({ color: 0x55b069 }));
      leaves.position.y = 0.6; g.add(leaves);
      obj = g;
    }
    obj.position.set(d.x, 0, d.z);
    obj.scale.setScalar(0.8);
    this.scene.add(obj);
    this.decorationMeshes.set(d.id, obj);
    popIn(obj);
  }

  private selectObject(kind: "node" | "edge" | "tool" | "decor", id: string) {
    this.clearSelection();
    this.selected = { kind, id };

    let px = 0, pz = 0;
    if (kind === "node") { const m = this.nodeMeshes.get(id); if (m) { px = m.base.position.x; pz = m.base.position.z; } }
    else if (kind === "edge") { const m = this.edgeMeshes.get(id); if (m) { px = m.position.x; pz = m.position.z; } }
    else if (kind === "tool") { const m = this.toolMeshes.get(id); if (m) { px = m.position.x; pz = m.position.z; } }
    else { const m = this.decorationMeshes.get(id); if (m) { px = m.position.x; pz = m.position.z; } }

    if (!this.selRing) {
      const geo = new THREE.RingGeometry(0.62, 0.82, 28);
      const mat = new THREE.MeshBasicMaterial({ color: 0xff3c47, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
      this.selRing = new THREE.Mesh(geo, mat);
      this.selRing.rotation.x = -Math.PI / 2;
    }
    this.selRing.position.set(px, 0.12, pz);
    this.scene.add(this.selRing);
    if (this.deleteSelBtn) this.deleteSelBtn.disabled = false;
    this.renderInspector();
  }

  private clearSelection() {
    this.selected = null;
    if (this.selRing) this.scene.remove(this.selRing);
    if (this.deleteSelBtn) this.deleteSelBtn.disabled = true;
    this.renderInspector();
  }

  /**
   * Renders the persistent "Level settings" mini-panel (above the tabs):
   * Target (delivery objective), Time limit, Auto-tune button. Both inputs
   * are bidirectional — typing in `Time limit` flips off the auto-mode so the
   * user's value sticks; the "Auto" button forces auto-mode back on and
   * recomputes immediately.
   */
  private renderLevelSettings() {
    const host = this.settingsEl;
    if (!host) return;
    host.innerHTML = "";

    const objective = this.level.objectives.find((o) => o.type === "delivery");
    const target = objective?.target ?? 5;
    const auto = this.computeAutoTimeLimit();
    // In auto-mode, the level's time limit always tracks the formula so the
    // input + the saved level data stay in sync.
    if (this.autoTimeLimit) this.level.timeLimit = auto;
    const current = this.level.timeLimit > 0 ? this.level.timeLimit : auto;

    const row = document.createElement("div");
    row.className = "settings-row";
    row.innerHTML = `
      <label class="settings-field">
        <span class="settings-label">Target ★</span>
        <input type="number" min="1" max="50" step="1" value="${target}" data-target />
      </label>
      <label class="settings-field">
        <span class="settings-label">Time (s) ${this.autoTimeLimit ? "<em class='auto-badge'>auto</em>" : ""}</span>
        <input type="number" min="10" max="600" step="1" value="${current}" placeholder="${auto}" data-time-limit />
      </label>
      <button class="btn small ghost settings-auto" data-act="auto-tune" title="Recompute time limit from level structure">⚙ Auto</button>
    `;
    host.appendChild(row);

    const targetInp = row.querySelector<HTMLInputElement>("[data-target]")!;
    targetInp.addEventListener("change", () => {
      const v = Math.max(1, Math.round(Number(targetInp.value) || 1));
      targetInp.value = String(v);
      if (objective) objective.target = v;
      else this.level.objectives.unshift({ type: "delivery", target: v });
      this.maybeRetuneTimeLimit();
      this.renderLevelSettings();
    });

    const tlInp = row.querySelector<HTMLInputElement>("[data-time-limit]")!;
    tlInp.addEventListener("change", () => {
      const v = Math.max(10, Math.round(Number(tlInp.value) || auto));
      tlInp.value = String(v);
      this.level.timeLimit = v;
      // Manual edit → leave auto-mode
      this.autoTimeLimit = false;
      this.renderLevelSettings();
    });

    row.querySelector<HTMLButtonElement>("[data-act='auto-tune']")
      ?.addEventListener("click", () => {
        this.autoTimeLimit = true;
        this.level.timeLimit = this.computeAutoTimeLimit();
        this.renderLevelSettings();
      });
  }

  /**
   * Tight time-limit estimate. Returns an integer number of seconds.
   *  batches      = ceil(target / busCapacity)
   *  travelTime   = longestSpawnToExit / avgBusSpeed   (≈ 8s if not solvable)
   *  batchTime    = max(avgInterval, travelTime) + 1s
   *  raw          = batches × batchTime × 0.95
   *  result       = max(20, round(raw))
   */
  private computeAutoTimeLimit(): number {
    const target = this.level.objectives.find((o) => o.type === "delivery")?.target ?? 5;
    if (target <= 0) return 30;

    const spawns = this.level.spawns;
    const exits = this.level.exits;
    if (spawns.length === 0 || exits.length === 0) return Math.max(20, target * 6);

    let capacity = 1;
    for (const s of spawns) capacity = Math.max(capacity, busTypeOf(s.busType).capacity);

    const avgInterval =
      spawns.reduce((acc, s) => acc + Math.max(1, s.interval ?? 6), 0) / spawns.length;

    let longest = 0;
    if (this.editorGraph) {
      const ctx: PathContext = {
        switchOverrides: new Map(),
        blocked: new Set(),
        exits: new Set(exits.map((e) => e.nodeId)),
      };
      for (const s of spawns) {
        const dist = Pathfinder.distanceToExit(this.editorGraph, s.startEdge, s.nodeId, ctx);
        if (Number.isFinite(dist) && dist > longest) longest = dist;
      }
    }
    const avgSpeed =
      spawns.reduce((a, s) => a + (s.speed ?? 2.4), 0) / spawns.length;
    const travelTime = longest > 0 && avgSpeed > 0 ? longest / avgSpeed : 8;

    const batches = Math.ceil(target / capacity);
    const batchTime = Math.max(avgInterval, travelTime) + 1;
    const raw = batches * batchTime * 0.95;
    return Math.max(20, Math.round(raw));
  }

  /**
   * Recomputes & applies the auto time limit if the user hasn't taken control.
   * Safe to call from any structural change handler — it's a no-op when the
   * user is in manual mode.
   */
  private maybeRetuneTimeLimit() {
    if (!this.autoTimeLimit) return;
    this.level.timeLimit = this.computeAutoTimeLimit();
    this.renderLevelSettings();
  }

  /**
   * Renders the contextual property panel for the currently selected object.
   *  - Station node → spawn-rate (emitInterval), queue size (maxPickups), color
   *  - Spawn node   → bus interval, bus type, color
   *  - Anything else (or nothing selected) → panel hidden
   */
  private renderInspector() {
    const root = this.inspectorEl;
    if (!root) return;
    root.innerHTML = "";
    if (!this.selected || this.selected.kind !== "node") {
      root.hidden = true;
      return;
    }
    const node = this.level.nodes.find((n) => n.id === this.selected!.id);
    if (!node) { root.hidden = true; return; }

    if (node.kind === "station") {
      const def = this.level.stations.find((s) => s.nodeId === node.id);
      if (!def) { root.hidden = true; return; }
      root.hidden = false;
      root.appendChild(this.buildStationInspector(def));
      return;
    }

    if (node.kind === "spawn") {
      const def = this.level.spawns.find((s) => s.nodeId === node.id);
      if (!def) { root.hidden = true; return; }
      root.hidden = false;
      root.appendChild(this.buildSpawnInspector(def));
      return;
    }

    root.hidden = true;
  }

  private buildStationInspector(def: StationDef): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "inspector-section";

    const title = document.createElement("div");
    title.className = "inspector-title";
    title.textContent = "Station properties";
    wrap.appendChild(title);

    // Color picker — re-uses the same swatch styling as the Logic tab
    const colorLabel = document.createElement("div");
    colorLabel.className = "hint";
    colorLabel.textContent = "Color";
    wrap.appendChild(colorLabel);

    const colorRow = document.createElement("div");
    colorRow.className = "color-row";
    colorRow.innerHTML = ALL_COLORS.map(
      (c) => `<button data-color="${c}" style="background:${COLOR_HEX_CSS[c]}" class="${c === def.color ? "active" : ""}"></button>`,
    ).join("");
    colorRow.querySelectorAll<HTMLButtonElement>("[data-color]").forEach((b) => {
      b.addEventListener("click", () => {
        def.color = b.dataset.color as ColorKey;
        this.markNodeColor(def.nodeId, COLOR_HEX[def.color]);
        this.renderInspector();
      });
    });
    wrap.appendChild(colorRow);

    // Spawn rate (emitInterval, in seconds)
    wrap.appendChild(this.buildNumberField({
      label: "Spawn rate (s)",
      hint: "Seconds between stickmen at this station",
      min: 1,
      max: 30,
      step: 0.5,
      value: def.emitInterval,
      onChange: (v) => { def.emitInterval = Math.max(0.5, v); },
    }));

    // Queue capacity (saturation hard-cap)
    wrap.appendChild(this.buildNumberField({
      label: "Queue capacity",
      hint: "Hard-cap. Run fails if the queue stays full > 1.5s",
      min: 1,
      max: 12,
      step: 1,
      value: def.capacity ?? def.maxPickups ?? 5,
      onChange: (v) => {
        def.capacity = Math.max(1, Math.round(v));
        // Drop the legacy alias so the canonical `capacity` is what we save.
        delete def.maxPickups;
      },
    }));

    return wrap;
  }

  private buildSpawnInspector(def: SpawnDef): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "inspector-section";

    const title = document.createElement("div");
    title.className = "inspector-title";
    title.textContent = "Spawn properties";
    wrap.appendChild(title);

    // Bus color
    const colorLabel = document.createElement("div");
    colorLabel.className = "hint";
    colorLabel.textContent = "Bus color";
    wrap.appendChild(colorLabel);

    const colorRow = document.createElement("div");
    colorRow.className = "color-row";
    colorRow.innerHTML = ALL_COLORS.map(
      (c) => `<button data-color="${c}" style="background:${COLOR_HEX_CSS[c]}" class="${c === def.busColor ? "active" : ""}"></button>`,
    ).join("");
    colorRow.querySelectorAll<HTMLButtonElement>("[data-color]").forEach((b) => {
      b.addEventListener("click", () => {
        def.busColor = b.dataset.color as ColorKey;
        this.markNodeColor(def.nodeId, COLOR_HEX[def.busColor]);
        this.renderInspector();
      });
    });
    wrap.appendChild(colorRow);

    // Bus type dropdown — capacity is implied by the type
    const typeLabel = document.createElement("label");
    typeLabel.className = "inspector-field";
    const currentType: BusTypeKey = (def.busType ?? "basic");
    typeLabel.innerHTML = `
      <span class="inspector-field-label">Bus type</span>
      <select data-bus-type>
        ${ALL_BUS_TYPES.map(
          (k) => `<option value="${k}" ${k === currentType ? "selected" : ""}>${BUS_TYPES[k].label} (cap. ${BUS_TYPES[k].capacity})</option>`,
        ).join("")}
      </select>
    `;
    const sel = typeLabel.querySelector<HTMLSelectElement>("[data-bus-type]")!;
    sel.addEventListener("change", () => {
      def.busType = sel.value as BusTypeKey;
      // Drop any explicit capacity override so the type's value applies
      delete def.capacity;
      this.maybeRetuneTimeLimit();
      this.renderInspector();
    });
    wrap.appendChild(typeLabel);

    // Capacity readout (derived from busType)
    const capLine = document.createElement("div");
    capLine.className = "hint";
    capLine.textContent = `Capacity: ${def.capacity ?? busTypeOf(def.busType).capacity} stickmen`;
    wrap.appendChild(capLine);

    // Spawn interval between buses
    wrap.appendChild(this.buildNumberField({
      label: "Bus interval (s)",
      hint: "Seconds between consecutive buses",
      min: 1,
      max: 60,
      step: 0.5,
      value: def.interval ?? 6,
      onChange: (v) => {
        def.interval = Math.max(0.5, v);
        this.maybeRetuneTimeLimit();
      },
    }));

    return wrap;
  }

  private buildNumberField(opts: {
    label: string;
    hint?: string;
    min: number;
    max: number;
    step: number;
    value: number;
    onChange: (v: number) => void;
  }): HTMLElement {
    const wrap = document.createElement("label");
    wrap.className = "inspector-field";
    wrap.innerHTML = `
      <span class="inspector-field-label">${opts.label}</span>
      <input type="number" min="${opts.min}" max="${opts.max}" step="${opts.step}" value="${opts.value}" />
      ${opts.hint ? `<span class="inspector-field-hint">${opts.hint}</span>` : ""}
    `;
    const inp = wrap.querySelector<HTMLInputElement>("input")!;
    const commit = () => {
      const raw = Number(inp.value);
      if (!Number.isFinite(raw)) return;
      const clamped = Math.min(opts.max, Math.max(opts.min, raw));
      opts.onChange(clamped);
      inp.value = String(clamped);
    };
    inp.addEventListener("change", commit);
    inp.addEventListener("blur", commit);
    return wrap;
  }

  private deleteSelected() {
    if (!this.selected) return;
    const { kind, id } = this.selected;
    this.clearSelection();
    if (kind === "node") { this.deleteNode(id); this.refreshFlow(); }
    else if (kind === "edge") { this.deleteEdge(id); this.refreshFlow(); }
    else if (kind === "tool") { this.deleteTool(id); this.refreshFlow(); }
    else if (kind === "decor") {
      this.decorations = this.decorations.filter((d) => d.id !== id);
      const m = this.decorationMeshes.get(id);
      if (m) { this.scene.remove(m); this.decorationMeshes.delete(id); }
    }
  }

  private deleteTool(id: string) {
    this.level.tools = this.level.tools.filter((t) => t.id !== id);
    const m = this.toolMeshes.get(id);
    if (m) { this.scene.remove(m); this.toolMeshes.delete(id); }
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      if (this.selected) { e.preventDefault(); this.deleteSelected(); }
    }
    if (e.key === "Escape") { this.clearSelection(); this.edgeStart = undefined; this.removeTempEdgeLine(); }
  };

  private async playTest() {
    if (this.level.nodes.length === 0) { alert("Place some nodes first"); return; }
    if (this.level.edges.length === 0) { alert("Draw at least one road between nodes"); return; }
    if (this.level.spawns.length === 0) { alert("Add at least one Spawn node"); return; }
    if (this.level.exits.length === 0) { alert("Add at least one Exit node"); return; }
    const def: LevelDef = { ...this.level, id: this.draftId, name: this.levelName, decorations: this.decorations };
    LevelLoader.saveMyLevel(def, this.levelName);
    sessionStorage.setItem(`pathflow.editor.${this.draftId}`, JSON.stringify(def));
    sessionStorage.setItem("pathflow.editor.draft", JSON.stringify(this.level));
    sessionStorage.setItem("pathflow.editor.draftId", this.draftId);
    sessionStorage.setItem("pathflow.editor.draftName", this.levelName);
    sessionStorage.setItem("pathflow.editor.draftAutoTimeLimit", this.autoTimeLimit ? "1" : "0");
    void this.ctxRef.go("game", { levelId: this.draftId, sessionLevel: true });
  }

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
      this.level.spawns.push({ nodeId, startEdge: incident.id, busColor: this.currentColor, at: 1, interval: Math.max(4, this.currentInterval * 1.5) });
      this.syncSpawnColors();
    } else if (kind === "station") {
      const incident = this.level.edges.find((e) => e.a === nodeId || e.b === nodeId);
      if (!incident) { alert("Connect this node to an edge before making it a Station"); return; }
      this.level.stations.push({ nodeId, emitEdge: incident.id, color: this.currentColor, emitInterval: this.currentInterval, capacity: 5 });
      this.syncSpawnColors();
    } else if (kind === "exit") {
      this.level.exits.push({ nodeId });
    } else {
      this.syncSpawnColors();
    }
  }

  private syncSpawnColors() {
    const colors = [...new Set(this.level.stations.map((s) => s.color))];
    if (colors.length === 0) return;
    const spawnNodeIds = [...new Set(this.level.spawns.map((s) => s.nodeId))];
    if (spawnNodeIds.length === 0) return;
    const stagger = Math.max(2, Math.round(this.currentInterval));
    const interval = stagger * colors.length;
    const newSpawns: SpawnDef[] = [];
    for (const nid of spawnNodeIds) {
      const ref = this.level.spawns.find((s) => s.nodeId === nid);
      const startEdge = ref?.startEdge ?? this.level.edges.find((e) => e.a === nid || e.b === nid)?.id;
      if (!startEdge) continue;
      colors.forEach((color, i) => {
        newSpawns.push({ nodeId: nid, startEdge, busColor: color, at: 1 + i * stagger, interval });
      });
    }
    this.level.spawns = newSpawns;
  }

  private addEdgeTool(edgeId: string, type: ToolToolKind, hitPoint?: THREE.Vector3) {
    if (this.level.tools.find((t) => t.edgeId === edgeId && t.type === type)) return;
    const id = `t_${this.level.tools.length + 1}`;
    const tool: ToolDef = { id, type, edgeId };
    if (hitPoint) {
      tool.pos = { x: hitPoint.x, y: hitPoint.z };
      const e = this.level.edges.find((x) => x.id === edgeId);
      if (e) {
        const a = this.level.nodes.find((n) => n.id === e.a)!;
        const b = this.level.nodes.find((n) => n.id === e.b)!;
        const dx = b.pos.x - a.pos.x, dz = b.pos.y - a.pos.y;
        const lenSq = dx * dx + dz * dz;
        tool.config = { t: lenSq > 0 ? Math.max(0.1, Math.min(0.9, ((hitPoint.x - a.pos.x) * dx + (hitPoint.z - a.pos.y) * dz) / lenSq)) : 0.5 };
      }
    }
    this.level.tools.push(tool);
    this.drawTool(tool);
  }

  private drawNode(def: NodeDef) {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.16, 20),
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
    const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y;
    const len = Math.hypot(dx, dy);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.9), new THREE.MeshToonMaterial({ color: 0x3c3f5a }));
    m.position.set((a.pos.x + b.pos.x) / 2, 0.04, (a.pos.y + b.pos.y) / 2);
    m.rotation.y = -Math.atan2(dy, dx);
    this.scene.add(m);
    this.edgeMeshes.set(def.id, m);
  }

  private drawTool(def: ToolDef) {
    let pos = new THREE.Vector3();
    if (def.pos) { pos.set(def.pos.x, 0.4, def.pos.y); }
    else if (def.nodeId) { const n = this.level.nodes.find((x) => x.id === def.nodeId); if (n) pos.set(n.pos.x, 0.5, n.pos.y); }
    else if (def.edgeId) {
      const e = this.level.edges.find((x) => x.id === def.edgeId);
      if (e) {
        const a = this.level.nodes.find((n) => n.id === e.a)!;
        const b = this.level.nodes.find((n) => n.id === e.b)!;
        pos.set((a.pos.x + b.pos.x) / 2, 0.4, (a.pos.y + b.pos.y) / 2);
      }
    }
    const colorMap: Record<ToolToolKind, number> = {
      barrier: 0xff5b6e,
    };
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.35), new THREE.MeshToonMaterial({ color: colorMap[def.type as ToolToolKind] ?? 0xffffff }));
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
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.7, 24), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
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

  private clearLevel() {
    this.level = makeEmptyLevel();
    // Fresh blank level → resume auto-tune from scratch
    this.autoTimeLimit = true;
    this.renderLevelSettings();
    this.decorations = [];
    for (const m of this.nodeMeshes.values()) { this.scene.remove(m.base); if (m.ring) this.scene.remove(m.ring); }
    for (const m of this.edgeMeshes.values()) this.scene.remove(m);
    for (const m of this.toolMeshes.values()) this.scene.remove(m);
    for (const m of this.decorationMeshes.values()) this.scene.remove(m);
    this.nodeMeshes.clear(); this.edgeMeshes.clear(); this.toolMeshes.clear(); this.decorationMeshes.clear();
    this.flow.dispose(this.flowGroup);
    for (const b of this.buses) b.destroy();
    this.buses = []; this.busNextSpawn.clear(); this.editorGraph = null;
    this.clearSelection();
    this.draftId = `user_${Date.now()}`;
    this.levelName = "My Level";
    sessionStorage.removeItem("pathflow.editor.draftId");
    sessionStorage.removeItem("pathflow.editor.draftName");
  }

  private refreshFlow() {
    this.flow.dispose(this.flowGroup);
    for (const b of this.buses) b.destroy();
    this.buses = []; this.busNextSpawn.clear();
    if (this.level.nodes.length < 2 || this.level.edges.length === 0) {
      this.editorGraph = null;
      // Still let auto-tune react to the empty state (placeholder fallback).
      this.maybeRetuneTimeLimit();
      return;
    }
    const graph = PathGraph.fromLevel({ ...this.level });
    this.editorGraph = graph;
    this.flow.build(graph, this.flowGroup);
    const ctx = this.editorPathContext();
    for (const s of this.level.spawns) {
      const path = Pathfinder.simulateFlow(graph, s.nodeId, s.startEdge, ctx);
      for (const step of path) this.flow.setActive(step.edge, step.fromA);
      this.busNextSpawn.set(s.nodeId, this.elapsed);
    }
    // Re-tune the time limit any time the graph or the spawn list changes.
    this.maybeRetuneTimeLimit();
  }

  private editorPathContext(): PathContext {
    const overrides = new Map<string, string>();
    const exits = new Set(this.level.exits.map((e) => e.nodeId));
    return { switchOverrides: overrides, blocked: new Set(), exits };
  }

  private spawnEditorBus(s: SpawnDef) {
    const graph = this.editorGraph;
    if (!graph) return;
    const startEdge = graph.edge(s.startEdge);
    if (!startEdge) return;
    const fromA = startEdge.a.def.id === s.nodeId;
    const type = busTypeOf(s.busType);
    const bus = new Bus(
      {
        id: `eb_${++this.busIdCounter}`,
        color: s.busColor,
        edgeId: s.startEdge,
        fromA,
        speed: 3.5,
        capacity: s.capacity ?? type.capacity,
        model: type.model,
      },
      this.ctxRef.assets,
      this.scene,
    );
    popIn(bus.obj);
    this.buses.push(bus);
  }

  private updateEditorBuses(dt: number) {
    const graph = this.editorGraph;
    if (!graph) return;
    const ctx = this.editorPathContext();
    for (const s of this.level.spawns) {
      const nextAt = this.busNextSpawn.get(s.nodeId) ?? this.elapsed;
      if (this.elapsed >= nextAt) {
        this.spawnEditorBus(s);
        this.busNextSpawn.set(s.nodeId, this.elapsed + Math.max(3, s.interval ?? 3));
      }
    }
    const toRemove: Bus[] = [];
    for (const bus of this.buses) {
      const { reachedNode } = bus.update(dt, graph);
      if (reachedNode !== undefined) {
        if (ctx.exits.has(reachedNode)) { toRemove.push(bus); continue; }
        const nextEdge = Pathfinder.nextEdge(graph, reachedNode, bus.edgeId, ctx);
        if (!nextEdge) { toRemove.push(bus); continue; }
        const e = graph.edge(nextEdge)!;
        bus.enterEdge(nextEdge, e.a.def.id === reachedNode);
      }
    }
    for (const b of toRemove) { b.destroy(); this.buses = this.buses.filter((x) => x !== b); }
  }

  private findKey<T, V>(map: Map<string, T>, target: V, accessor: (t: T) => V): string | undefined {
    for (const [id, v] of map) if (accessor(v) === target) return id;
    return undefined;
  }

  exit() {
    this.ctxRef.renderer.domElement.removeEventListener("pointerdown", this.handlePointerDown);
    document.removeEventListener("pointermove", this.handlePointerMove);
    document.removeEventListener("pointerup", this.handlePointerUp);
    document.removeEventListener("keydown", this.handleKeyDown);
    this.clearSelection();
    this.removeTempEdgeLine();
    this.closeGenerateModal();
    if (this.previewRenderer) { this.previewRenderer.dispose(); this.previewRenderer = null; }
  }

  // ------------------------------------------------------------------
  // ✨ Generate-a-level modal
  // ------------------------------------------------------------------
  private generateModalEl: HTMLElement | null = null;

  /**
   * Opens a modal asking the user to pick a difficulty (Easy / Medium /
   * Difficult / Impossible). Picking one replaces the current draft with a
   * freshly generated, playable level via {@link generateLevel}.
   */
  private openGenerateModal() {
    this.closeGenerateModal();
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop generate-modal-backdrop";
    backdrop.innerHTML = `
      <div class="modal generate-modal" role="dialog" aria-label="Generate a level">
        <h2>Generate a level</h2>
        <p>Pick a difficulty — a fresh level will be built for you.</p>
        <div class="generate-difficulty-grid">
          <button class="btn generate-diff-btn is-easy"       data-diff="easy">Easy</button>
          <button class="btn generate-diff-btn is-medium"     data-diff="medium">Medium</button>
          <button class="btn generate-diff-btn is-difficult"  data-diff="difficult">Difficult</button>
          <button class="btn generate-diff-btn is-impossible" data-diff="impossible">Impossible</button>
        </div>
        <div class="secondary-actions">
          <button data-act="cancel" type="button">Cancel</button>
        </div>
      </div>
    `;
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this.closeGenerateModal();
    });
    backdrop.querySelector<HTMLButtonElement>("[data-act='cancel']")
      ?.addEventListener("click", () => this.closeGenerateModal());
    backdrop.querySelectorAll<HTMLButtonElement>("[data-diff]").forEach((b) => {
      b.addEventListener("click", () => {
        const diff = b.dataset.diff as GenDifficulty;
        this.applyGeneratedLevel(diff);
        this.closeGenerateModal();
      });
    });
    this.uiRoot.appendChild(backdrop);
    this.generateModalEl = backdrop;
  }

  private closeGenerateModal() {
    if (this.generateModalEl) {
      this.generateModalEl.remove();
      this.generateModalEl = null;
    }
  }

  /**
   * Build a level with the given difficulty and load it into the editor.
   * Reuses {@link clearLevel} + {@link restoreLevel} so all visualisations
   * (nodes, edges, tools, decorations, flow field) are rebuilt cleanly.
   */
  private applyGeneratedLevel(diff: GenDifficulty) {
    const level = generateLevel(diff);
    this.clearLevel();
    // Adopt the generated id/name as the editor's current draft so Test +
    // Export carry the right metadata. We disable auto-time-limit to keep
    // the generator's curated value.
    this.draftId = level.id;
    this.levelName = level.name;
    const nameInput = this.panel.querySelector<HTMLInputElement>("[data-name]");
    if (nameInput) nameInput.value = this.levelName;
    this.restoreLevel(level);
    this.autoTimeLimit = false;
    this.renderLevelSettings();
  }

  update(dt: number) {
    this.elapsed += dt;
    this.flow.update(dt);
    this.updateEditorBuses(dt);

    // Rotate preview objects and render
    if (this.previewItems.length > 0) {
      for (const item of this.previewItems) item.obj.rotation.y += dt * 1.2;
      this.renderPreviews();
    }
  }

  resize(w: number, h: number) {
    const aspect = w / h;
    this.camera.left = -10 * aspect;
    this.camera.right = 10 * aspect;
    this.camera.top = 10; this.camera.bottom = -10;
    this.camera.updateProjectionMatrix();
  }
}

function makeEmptyLevel(): LevelDef {
  return {
    id: "custom", name: "Custom", difficulty: 1, par: 1000, timeLimit: 90,
    nodes: [], edges: [], spawns: [], stations: [], exits: [], tools: [],
    objectives: [{ type: "delivery", target: 5 }],
  };
}

function nextId(arr: { id: string }[], prefix: string): string {
  let i = arr.length + 1;
  while (arr.some((x) => x.id === `${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

function round(v: number) { return Math.round(v); }

void (null as unknown as StationDef);
