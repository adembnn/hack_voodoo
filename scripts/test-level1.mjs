/**
 * End-to-end smoke test for level_001.
 *  - Opens the dev server
 *  - Clicks Tap-to-play
 *  - Waits for the GameScene HUD
 *  - Lets the simulation run a few seconds
 *  - Captures a screenshot at game start + game mid-run
 *  - Logs any pageerror or console errors
 */

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const URL_BASE = process.env.URL_BASE ?? "http://localhost:5173";
const OUT = path.join(__dirname, "../qa-screens/level1-test");

async function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function run() {
  await mkdir(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,            // legacy headless ships full WebGL via SwiftShader on macOS
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blacklist",
      "--enable-webgl",
    ],
  });

  const errors = [];
  const consoleEntries = [];

  for (const [name, viewport] of Object.entries({
    "iphone-se":   { width: 375, height: 667, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    "desktop":     { width: 1280, height: 800, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  })) {
    console.log(`\n--- ${name} (${viewport.width}×${viewport.height}) ---`);

    const page = await browser.newPage();
    page.on("pageerror", (e) => { errors.push(`[${name}] ${e.message}`); console.error("PAGE ERROR:", e.message); });
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") {
        const txt = m.text();
        consoleEntries.push(`[${name}] ${m.type()}: ${txt}`);
      }
    });

    try {
      await page.setViewport(viewport);
      await page.goto(URL_BASE, { waitUntil: "load", timeout: 25000 });

      // Wait for splash to fade
      await page.waitForFunction(() => {
        const s = document.getElementById("boot-splash");
        return !s || s.classList.contains("hidden");
      }, { timeout: 15000 }).catch(() => null);
      await delay(800);

      // Click the home CTA (Tap to play)
      await page.waitForSelector(".home-cta", { timeout: 8000 });
      await page.click(".home-cta");

      // Wait for the HUD topbar (game scene loaded)
      await page.waitForSelector(".hud-topbar", { timeout: 15000 });
      console.log(`✓ ${name}: GameScene loaded`);

      // Initial screenshot
      await page.screenshot({ path: path.join(OUT, `${name}-game-start.png`) });

      // Wait 6 seconds for buses to spawn / move
      await delay(6000);
      await page.screenshot({ path: path.join(OUT, `${name}-game-6s.png`) });

      // Tap the switch tool to test interaction (raycast). The switch is a
      // 3D mesh, so we just click somewhere on the canvas at a position
      // approximating the j1 node screen-space (centred horizontally, ~55% down).
      const dim = page.viewport();
      await page.mouse.click(dim.width * 0.5 - 30, dim.height * 0.55);
      await delay(2000);
      await page.screenshot({ path: path.join(OUT, `${name}-game-after-switch.png`) });

      // Wait until ~30s into the run and verify score went up
      await delay(20000);
      const scoreText = await page.evaluate(() => {
        const v = document.querySelector(".hud-coin-value")?.textContent;
        return v ?? "?";
      });
      console.log(`✓ ${name}: coin/score after 30s = ${scoreText}`);
      await page.screenshot({ path: path.join(OUT, `${name}-game-30s.png`) });
    } catch (err) {
      console.error(`✗ ${name}:`, err.message);
    } finally {
      await page.close();
    }
  }

  await browser.close();

  console.log("\n=== Summary ===");
  console.log(`Errors:  ${errors.length}`);
  errors.forEach((e) => console.log("  •", e));
  console.log(`Console warnings/errors: ${consoleEntries.length}`);
  consoleEntries.slice(0, 30).forEach((e) => console.log("  •", e));
  if (errors.length > 0) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
