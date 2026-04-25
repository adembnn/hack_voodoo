import * as THREE from "three";
import { update as tweenUpdate } from "@tweenjs/tween.js";
import { SceneManager } from "./SceneManager";
import { GameState } from "./game/GameState";
import { AssetLoader } from "./assets/AssetLoader";
import { BootScene } from "./scenes/BootScene";
import { MainMenuScene } from "./scenes/MainMenuScene";
import { LevelMapScene } from "./scenes/LevelMapScene";
import { ShopScene } from "./scenes/ShopScene";
import { GameScene } from "./scenes/GameScene";
import { EditorScene } from "./scenes/EditorScene";
import { ScreenShake } from "./game/fx/ScreenShake";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const uiRoot = document.getElementById("ui-root") as HTMLDivElement;
const splash = document.getElementById("boot-splash") as HTMLDivElement;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const handleResize = () => {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
};
window.addEventListener("resize", handleResize);
handleResize();

GameState.load();

const assets = new AssetLoader();
const sceneManager = new SceneManager({ renderer, uiRoot, assets });
const shake = new ScreenShake();
sceneManager.setShake(shake);

const setProgress = (p: number) => {
  const fill = splash.querySelector(".boot-fill") as HTMLDivElement | null;
  if (fill) fill.style.width = `${Math.round(p * 100)}%`;
};

const hideSplash = () => {
  splash.classList.add("hidden");
  setTimeout(() => splash.remove(), 600);
};

(async () => {
  sceneManager.register("boot", () => new BootScene());
  sceneManager.register("menu", () => new MainMenuScene());
  sceneManager.register("levelmap", () => new LevelMapScene());
  sceneManager.register("shop", () => new ShopScene());
  sceneManager.register("game", () => new GameScene());
  sceneManager.register("editor", () => new EditorScene());

  await assets.preload(setProgress);
  hideSplash();

  await sceneManager.go("menu");

  const clock = new THREE.Clock();
  let lastFrame = performance.now();

  const tick = (timeMs: number) => {
    const dt = clock.getDelta();
    sceneManager.update(dt);
    shake.update(dt);
    tweenUpdate(timeMs);
    sceneManager.render();
    lastFrame = timeMs;
    requestAnimationFrame(tick);
  };

  requestAnimationFrame(tick);
})();
