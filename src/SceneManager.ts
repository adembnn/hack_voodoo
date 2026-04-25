import * as THREE from "three";
import type { AssetLoader } from "./assets/AssetLoader";
import type { ScreenShake } from "./game/fx/ScreenShake";

export interface SceneContext {
  renderer: THREE.WebGLRenderer;
  uiRoot: HTMLElement;
  assets: AssetLoader;
  shake: ScreenShake;
  go: (key: string, params?: Record<string, unknown>) => Promise<void>;
}

export interface BaseScene {
  scene: THREE.Scene;
  camera: THREE.Camera;
  enter(ctx: SceneContext, params?: Record<string, unknown>): Promise<void> | void;
  exit(): Promise<void> | void;
  update(dt: number): void;
  resize?(w: number, h: number): void;
}

type SceneFactory = () => BaseScene;

export class SceneManager {
  private factories = new Map<string, SceneFactory>();
  private current: BaseScene | null = null;
  private currentKey: string | null = null;
  private renderer: THREE.WebGLRenderer;
  private uiRoot: HTMLElement;
  private assets: AssetLoader;
  private shake!: ScreenShake;

  constructor(opts: { renderer: THREE.WebGLRenderer; uiRoot: HTMLElement; assets: AssetLoader }) {
    this.renderer = opts.renderer;
    this.uiRoot = opts.uiRoot;
    this.assets = opts.assets;
    window.addEventListener("resize", () => {
      if (this.current?.resize) this.current.resize(window.innerWidth, window.innerHeight);
    });
  }

  setShake(shake: ScreenShake) {
    this.shake = shake;
  }

  register(key: string, factory: SceneFactory) {
    this.factories.set(key, factory);
  }

  async go(key: string, params?: Record<string, unknown>) {
    const factory = this.factories.get(key);
    if (!factory) throw new Error(`Unknown scene: ${key}`);
    if (this.current) {
      await this.current.exit();
      this.uiRoot.innerHTML = "";
    }
    const next = factory();
    this.current = next;
    this.currentKey = key;
    const ctx: SceneContext = {
      renderer: this.renderer,
      uiRoot: this.uiRoot,
      assets: this.assets,
      shake: this.shake,
      go: (k, p) => this.go(k, p),
    };
    await next.enter(ctx, params);
    if (next.resize) next.resize(window.innerWidth, window.innerHeight);
  }

  update(dt: number) {
    if (this.current) this.current.update(dt);
  }

  render() {
    if (!this.current) return;
    this.shake.applyTo(this.current.camera);
    this.renderer.render(this.current.scene, this.current.camera);
  }
}
