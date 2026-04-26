/**
 * Mobile responsive QA — visits each scene at multiple viewport sizes and
 * takes a screenshot to inspect the layout. Runs against the local dev
 * server (http://localhost:5173) using the system Chrome via puppeteer-core.
 *
 * Usage:
 *   node scripts/mobile-qa.mjs                   # all viewports
 *   node scripts/mobile-qa.mjs iphone-se         # single viewport
 */

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const URL_BASE = process.env.URL_BASE ?? "http://localhost:5173";
const OUT_DIR = path.join(__dirname, "../qa-screens");

const VIEWPORTS = {
  "iphone-se":     { width: 375, height: 667, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  "iphone-12":     { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  "galaxy-s5":     { width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  "iphone-14plus": { width: 414, height: 896, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  "landscape":     { width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  "tablet":        { width: 768, height: 1024, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

const SCENES = [
  // Each entry: id, then a function that navigates from the home menu (after
  // boot-splash + menu render) to the target scene and waits for it to be
  // visible. Returns when the scene is ready for screenshot.
  { id: "01-menu",     setup: async () => { /* boot is already there */ } },
  { id: "02-levelmap", setup: async (page) => { await tap(page, ".levels-btn"); await page.waitForSelector(".menu-levelmap", { timeout: 6000 }); } },
  { id: "03-shop",     setup: async (page) => { await tap(page, ".bottom-nav [data-nav='shop']"); await page.waitForSelector(".menu-shop", { timeout: 6000 }); } },
  { id: "04-settings", setup: async (page) => { await tap(page, ".bottom-nav [data-nav='settings']"); await page.waitForSelector(".menu-settings", { timeout: 6000 }); } },
  { id: "05-editor",   setup: async (page) => { await tap(page, ".editor-btn"); await page.waitForSelector(".editor-panel", { timeout: 6000 }); } },
  { id: "06-editor-open", setup: async (page) => { await tap(page, "[data-handle]"); await page.waitForFunction(
        () => document.querySelector(".editor-panel")?.classList.contains("is-open"),
        { timeout: 4000 }).catch(() => null); } },
  { id: "07-game",     setup: async (page) => {
        // Find tap-to-play button on home, click level node first
        await page.goto(URL_BASE, { waitUntil: "load" });
        await page.waitForSelector(".home-cta", { timeout: 8000 });
        await tap(page, ".home-cta");
        // Wait for HUD topbar to appear (game scene).
        await page.waitForSelector(".hud-topbar", { timeout: 12000 });
        await page.waitForTimeout?.(800).catch(() => null) ?? new Promise((r) => setTimeout(r, 800));
      } },
];

async function tap(page, selector) {
  await page.waitForSelector(selector, { timeout: 8000 });
  // Use page.tap() so touch events are dispatched on mobile emulation.
  await page.tap(selector).catch(async () => {
    // Fallback to click in case tap fails
    await page.click(selector);
  });
}

async function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function captureViewport(browser, viewportName, viewport) {
  const dir = path.join(OUT_DIR, viewportName);
  await mkdir(dir, { recursive: true });

  for (const scene of SCENES) {
    const page = await browser.newPage();
    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error" || /warn/i.test(text)) {
        console.warn(`[${viewportName}/${scene.id}] ${msg.type()}: ${text}`);
      }
    });
    page.on("pageerror", (err) => {
      console.error(`[${viewportName}/${scene.id}] PAGE ERROR: ${err.message}`);
    });

    try {
      await page.setViewport(viewport);
      // Always start from the home menu — boot-splash auto-fades after assets load.
      await page.goto(URL_BASE, { waitUntil: "load", timeout: 20000 });
      // Wait for boot splash to disappear (max 8s)
      await page.waitForFunction(
        () => {
          const splash = document.getElementById("boot-splash");
          return !splash || splash.classList.contains("hidden");
        },
        { timeout: 12000 },
      ).catch(() => null);
      // Give the menu a moment to settle (CSS animations, balloon spawn, etc.).
      await delay(500);

      await scene.setup(page);
      // Settle any animation / reflow.
      await delay(700);

      const filePath = path.join(dir, `${scene.id}.png`);
      await page.screenshot({ path: filePath, fullPage: false });
      console.log(`✓ ${viewportName}/${scene.id} → ${filePath}`);
    } catch (err) {
      console.error(`✗ ${viewportName}/${scene.id}: ${err.message}`);
    } finally {
      await page.close();
    }
  }
}

async function main() {
  const filterName = process.argv[2];
  const viewports = filterName
    ? { [filterName]: VIEWPORTS[filterName] }
    : VIEWPORTS;

  if (filterName && !VIEWPORTS[filterName]) {
    console.error(`Unknown viewport ${filterName}. Choose: ${Object.keys(VIEWPORTS).join(", ")}`);
    process.exit(1);
  }

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: "new",
    args: [
      "--no-sandbox",
      "--disable-gpu", // keeps headless screenshot stable on macOS
      "--use-gl=swiftshader", // software WebGL
      "--enable-webgl",
      "--ignore-gpu-blacklist",
    ],
  });
  try {
    for (const [name, viewport] of Object.entries(viewports)) {
      console.log(`\n=== ${name} (${viewport.width}×${viewport.height}) ===`);
      await captureViewport(browser, name, viewport);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
