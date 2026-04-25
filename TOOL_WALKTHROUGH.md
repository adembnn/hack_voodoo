# PathFlow — Tool Walkthrough

> Step-by-step button-clicks for every tool in the asset pipeline. Pair with `ASSET_GENERATION_SPEC.md` (which has the per-asset prompts). This doc teaches the **process**; the spec gives the **content**. **All-Scenario pipeline**, with an optional Blender cleanup pass.

## Pipeline overview

```
              Scenario                              Blender              Repo
   ┌────────────────────────────────┐    raw .glb   ┌────┐  clean .glb   ┌────┐
   │  Image gen ─► Image-to-3D OR   │  ───────────► │ DCC│  ───────────► │git │
   │              Text-to-3D        │     GLB       │tool│      GLB      │    │
   └────────────────────────────────┘                └────┘                └────┘
   ~30s img + ~3–10 min 3D gen                       ~5 min/asset         drop in
```

All 3D generation lives inside Scenario (Rodin Gen-2 / Hunyuan 3D / Tripo / etc.). One account, one credit pool.

Per asset, total time: **~10–15 min hero models** (Tier A, image-to-3D), **~5–7 min simple props** (Tier B, text-to-3D), **~2 min textures/icons** (Tier C, no Blender step).

---

## Part 1 — Scenario, the 2D side (concept art + textures + UI + skyboxes)

### 1.1 First-time account setup (5 min, once)

1. Open **scenario.com** in a browser. Sign up with email or Google.
2. Verify your email if prompted.
3. You should land on the workspace dashboard. Free tier gives a starter credit pool. Hackathon prize includes Scenario art credits — claim them in your dashboard if not already credited.

### 1.2 Train the project's style model — `pathflow_style` (one-time, ~30 min wall clock, ~5 min hands-on)

**Why:** without a style model, every prompt produces a different look. With it, every asset shares a coherent Voodoo-cartoon style — and the same style flows into 3D generation.

1. In the left sidebar, click **"Models"** → **"Train new model"** (or "Create model").
2. Pick model type: **"Style"** (not "Character" or "Object").
3. Drag in **6–10 reference images** of the look you want. Recommended sources:
   - Voodoo's storefront screenshots: Mob Control, Bus Jam, Hole.io, Aquapark.io
   - Untitled Goose Game press shots
   - Mini Motorways screenshots
   - Save them locally first, then upload.
4. Name it **`pathflow_style`** exactly (the prompts later assume this name).
5. Add a description in the field provided:
   > Voodoo-style hyper-casual 3D look. Saturated colors, flat-shaded cartoon, low-poly, soft rounded silhouettes, slight squash. Cute friendly characters with simple eyes only. Top-down 3/4 camera, clean cel-shaded look, soft blob shadows.
6. Click **"Train"**. Training takes ~15–30 min. **Submit it FIRST**, then do everything else in parallel.

You'll get an in-app notification when training finishes.

### 1.3 Generate a concept image — bus example (the daily flow, ~1–2 min per image)

We'll use the **bus** as a worked example. Same flow for every Tier A asset that needs a concept frame before going through Image-to-3D.

1. Sidebar → **"Generate"** (or "Image generation").
2. **Model dropdown** at the top → select **`pathflow_style`**.
3. **Prompt box** → paste verbatim from `ASSET_GENERATION_SPEC.md` §3.1:
   > "A cute cartoon bus, soft rounded edges, single tone solid pastel red body color, large windshield, friendly headlights, no logos no text, isolated on white background, 3/4 front view, top-down camera angle slightly elevated, low-poly stylized 3D, Voodoo hyper-casual style, flat-shaded cartoon."
4. **Settings panel** (right side):
   - Aspect ratio: **1:1**
   - Resolution: **1024 × 1024**
   - Number of images: **4** (variations to pick from)
   - Quality / steps: **High**
   - Seed: **leave random** the first time
5. Click **"Generate"**. ~30 seconds.
6. Four variations appear. Pick the one with:
   - Cleanest silhouette (no blurry/extra parts)
   - Solid single-tone body (will be re-tinted in code)
   - Background fully white/transparent — no shadows on the ground
7. Click **"Download"** → **PNG**. Save as `bus_concept.png` somewhere temporary (e.g. `~/Downloads/pathflow/`).

**If none of the four are good:**
- Click **"Regenerate"** for 4 more.
- OR click **"Edit prompt"**, tighten the wording, regenerate.
- OR drop a "negative prompt": `text, logos, complex details, photorealism`.

### 1.4 Generate a tileable texture (Tier C)

Same as 1.3 with two differences:

1. **Aspect ratio: 1:1** at **2048 × 2048** for floors, **1024 × 1024** for road.
2. **Enable "Seamless tile"** option (a checkbox or toggle in the right panel).
3. Use the prompts from `ASSET_GENERATION_SPEC.md` §3.19–3.22.

After download, paste into a 2× grid in any image editor (Photoshop, GIMP, Photopea web app) to verify no visible seams. Re-roll if seams show.

### 1.5 Generate a skybox

1. Sidebar → **"Skybox"** tool (sometimes labeled "Environment" or under "Tools"). If Scenario doesn't expose a separate skybox tool, use regular image generation with **aspect ratio 2:1** and resolution **2048 × 1024** for an equirectangular output.
2. Paste prompt from `ASSET_GENERATION_SPEC.md` §3.23–3.25.
3. Generate (~1 min).
4. Download → save to `public/assets/skyboxes/sky_<theme>.png`.

### 1.6 Generate UI icons / particles / logo (Tier C)

Same as 1.3, with:

- **Transparent background** option enabled (Scenario has a toggle for this — sometimes labeled "Remove background" or available as a post-process).
- **Resolution:** 256 × 256 for icons, 64 × 64 for particles, 1024 × 512 for the logo.
- Use prompts from `ASSET_GENERATION_SPEC.md` §3.26–3.30.

If transparent BG comes out dirty, post-process via **remove.bg** (free up to 50/month) or magic-wand the white in any image editor.

---

## Part 2 — Scenario, the 3D side (every `.glb` asset)

Scenario integrates 20+ 3D backbones — Rodin Gen-2, Hunyuan 3D 3.1 PRO, Tripo 3.1, Sparc3D 2.0, Trellis 2, Meshy, and more. You don't pick "where to go" — you pick which **model** to use inside Scenario's 3D generator.

### 2.1 Image-to-3D (Tier A) — bus worked example

**Use this when** you have a concept image from Part 1 and want a high-quality model.

1. Sidebar → **"3D"** (or "Generate 3D" — the section name varies by Scenario release).
2. Pick the entry point: **"Image to 3D"**.
3. **Model selector** at the top → choose **Rodin Gen-2** for hero assets. Pick **"Detail" mode** for highest quality. (For mid-tier props use Hunyuan 3D 3.1 PRO; for fast bulk gen use Tripo 3.1 or Rodin "Sketch".)
4. **Upload** the concept image you saved from §1.3 (`bus_concept.png`). Drag it into the upload zone.
5. **Settings panel:**
   - **Multi-view:** if Scenario asks for additional angles, you can either upload more concept images (front + side + back) or skip for single-view generation. Single is fine for the bus.
   - **Face count / polycount:** set to **Low** or specify a target like **500–800 tris** if Scenario allows. We'll Decimate further in Blender if needed.
   - **Texture resolution:** **Medium (1024)**. We're not relying on baked textures since most parts are runtime-tinted.
   - **T/A pose** (Rodin only): leave off for non-character props; on for the passenger if you want easier rigging later (we don't rig — but it doesn't hurt).
   - **Symmetry:** Auto.
   - **Topology:** Quad if offered.
6. **Optional refine prompt** (some models accept a text hint): paste the refine prompt from §3.1: `"low poly, clean topology, single body color, no text, no decals."`
7. Click **"Generate"**. Cost varies by model (Rodin Detail is most expensive). Typical wait: **3–10 min**.
8. **Inspect the result in the inline 3D viewer.** Drag to rotate. Check:
   - Silhouette matches the concept.
   - No missing/hollow bottom (rotate underneath).
   - Topology looks reasonable (you can toggle wireframe in some Scenario models).
9. **If unsatisfied:** Scenario lets you **compare across models** without re-uploading — try the same concept in Hunyuan or Tripo. Use the variant you like.
10. **Refine** (if available — some models have a Refine step that adds detail at extra credit cost).
11. **Download** → Format dropdown → **GLB** (binary glTF, embedded textures).
12. Save as `bus_raw.glb` in `~/Downloads/pathflow/`.

### 2.2 Text-to-3D (Tier B) — tree worked example

**Use this when** the asset is simple enough to skip the concept-image step (props like trees, cones, benches).

1. Sidebar → **"3D"** → **"Text to 3D"**.
2. **Model selector** → **Tripo 3.1** or **Rodin Gen-2 (Sketch / Smooth mode)** — both are fast and cheap.
3. **Prompt box** → paste from `ASSET_GENERATION_SPEC.md` §3.13:
   > "low poly cartoon tree, single fluffy spherical green canopy on a short brown trunk, no leaves visible, hyper-casual cute Voodoo style, isolated"
4. **Negative prompt** (if exposed): `realism, photorealistic, complex details`
5. **Settings:**
   - Polycount: **Low**
   - Texture resolution: **Medium**
   - Style preset: **"Cartoon"** or **"Stylized"**
6. Click **"Generate"**. Wait ~3–5 min.
7. Inspect → if good, **Download GLB**. If bad, switch model and regenerate.
8. Save as `prop_tree_a_raw.glb`.

### 2.3 Common Scenario 3D issues

| Problem | Fix |
|---|---|
| Result looks like a flat sticker, not 3D | Concept image too 2D. Re-generate concept with stronger 3D-view language: "low-poly 3D model, 3/4 perspective, dimensional." |
| Holes / missing bottom | Try a different model (Rodin Detail vs Hunyuan vs Tripo). Or fix in Blender: **Mesh → Fill Holes** in Edit Mode. |
| Too many polygons (>1000) | Lower the face count in settings. Or use Blender **Decimate modifier** (Ratio 0.3) before re-exporting. |
| Colors are baked into texture | Acceptable for non-tinted assets. For bus/passenger where we tint at runtime, **strip the texture** in Blender (Material → remove the image texture node, leave only the base color). |
| Multiple parts merged into one mesh | If you need separate material slots (stoplight bulbs!), separate manually in Blender (Edit Mode → select faces → P → Selection → assign new material). |
| Generation is slow / queue is long | Pick a faster model (Tripo 3.1, Rodin Sketch). Save Detail-mode for hero assets. |
| Out of credits | Switch to a cheaper model. Or skip the asset and use procedural primitive in code. |

---

## Part 3 — Blender (the 5-min cleanup pass)

### 3.1 Install once

1. Download from **blender.org** (Blender 4.x or later). Free.
2. Install with defaults. Open it.
3. **First-time tip:** in **Edit → Preferences → Keymap**, switch to "Industry Compatible" if you've used Maya/Max — feels more like other DCCs. Otherwise leave default.

### 3.2 Worked example: cleaning `bus_raw.glb` → `bus.glb`

1. **Open Blender.** Default scene has a cube — delete it: click the cube, press `X`, confirm.

2. **Import the raw .glb:**
   `File → Import → glTF 2.0 (.glb/.gltf)` → navigate to `bus_raw.glb` → Import.

3. **Frame the bus** in the viewport: hover the viewport, press `Numpad .` (period) to focus on the selected object. Use middle-mouse-drag to rotate the camera.

4. **Center origin to the base of the wheels:**
   - Press `Numpad 7` to view from top.
   - Note where the bus is in world space. We want its **bottom** at world Y=0.
   - Object Mode (`Tab` to toggle) → select the bus (click it).
   - `Object → Set Origin → Origin to 3D Cursor`.
   - Move the 3D cursor to where the base should be: `Shift+S → Cursor to World Origin`.
   - With bus selected: press `G Z` then `0` then Enter — moves the bus so its origin sits at world (0,0,0). If the bus floats above ground or is buried, drag it `G Z` until the wheels touch the ground plane.
   - Re-set origin if needed: `Object → Set Origin → Origin to 3D Cursor`.

5. **Apply transforms** so scale and rotation are baked: `Ctrl+A → All Transforms`.

6. **Check tri count:**
   - Press `N` to open the side panel → switch to "Item" tab.
   - Or: top header → **Statistics** overlay (the floating menu, click the dropdown that says "Overlays").
   - You should see "Tris: NNN".
   - If over 300 for the bus → add **Decimate**:
     - Properties (right panel) → **Wrench icon** (Modifiers) → **Add Modifier → Decimate**.
     - Set **Ratio** to ~0.5 (this halves the tris).
     - Click the dropdown arrow on the modifier → **Apply**.

7. **Rename the body material to `BodyColor`:**
   - Properties (right panel) → **Sphere icon** (Material).
   - You'll see one or more material slots listed at the top.
   - For the bus, there should be one (or merge into one). Double-click the material name → rename to **`BodyColor`** exactly. Case matters.
   - (For multi-material assets like the stoplight, name each slot per the spec: `RedBulb`, `YellowBulb`, etc. If Scenario merged them, separate in Edit Mode: select faces → `P → Selection`.)

8. **Strip baked texture if present** (only for tintable parts):
   - In the Material tab, scroll down to the "Surface" or "Base Color" field.
   - If it shows an "Image Texture" node connected → click the dot next to "Base Color" → **Remove**.
   - Set Base Color to a neutral white or pastel — runtime overrides this anyway.

9. **Export as final .glb:**
   - With bus selected: `File → Export → glTF 2.0 (.glb/.gltf)`.
   - In the export dialog, **right-side options panel:**
     - **Format:** **glTF Binary (.glb)** — single file with embedded textures.
     - **Selected Objects:** ✓ (only export what's selected).
     - **Transform → +Y Up:** ✓ (CRITICAL — runtime expects Y-up).
     - **Geometry → Apply Modifiers:** ✓.
     - **Geometry → UVs / Normals / Tangents:** ✓ (defaults).
     - **Materials → Materials:** ✓.
     - **Animation:** **uncheck everything** (we have no baked anims).
   - **Filename:** `bus.glb`.
   - **Path:** save directly into the repo at `public/assets/models/bus.glb`. (Or save anywhere then move.)
   - Click **Export glTF 2.0**.

10. **Verify file size:** `bus.glb` should be 50–250 KB. If it's >1 MB, you have unexpected texture data — re-do step 8.

That's the bus. Total time: ~5 min once you've done it twice.

### 3.3 Validate without leaving the browser

1. Open **gltf-viewer.donmccurdy.com** in a browser.
2. Drag `bus.glb` from your Finder/Explorer into the viewer.
3. Check:
   - Loads without errors (no red banner).
   - Y is up (the bus stands on its wheels, not on its side).
   - Origin sits on the ground (the bus rests on the world grid, not floating).
   - Inspect the **Materials** panel (top right) — confirm `BodyColor` is listed.
4. If anything's off → fix in Blender → re-export → re-validate. **Don't ship bad assets.**

---

## Part 4 — Putting it together (the artist's daily rhythm)

Once you've trained the style model and walked through the bus once, every other asset is the same loop:

```
For each asset in ASSET_GENERATION_SPEC.md §3:

  1. Find the asset's tier (A / B / C).

  2. Tier A (hero): Scenario concept image  →  Scenario Image-to-3D (Rodin Detail)  →  Blender clean  →  drop in repo
     Tier B (prop): Scenario Text-to-3D (Tripo / Rodin Sketch)                       →  Blender clean  →  drop in repo
     Tier C (2D):   Scenario image gen / skybox tool                                 →  drop in repo

  3. Validate: gltf-viewer for models, manual eyeball for textures.

  4. Cross off in the Asset List below. Move to next.
```

### Suggested generation order (parallelizable across teammates)

While the Scenario style model trains (30 min):
- Install Blender
- Read this whole doc
- Skim `ASSET_GENERATION_SPEC.md` §3 to understand the full asset list

Once trained, Hour 1:
- Bus (Tier A)
- Passenger (Tier A)
- Tool icons 2D (8 icons, Tier C — fast)

Hour 2:
- Switch, stoplight, portal, barrier, sign (Tier A — 5 hero tools)

Hour 3:
- Trees, lamppost, bench, cone, bin, coin, hole, magnet, speedzone (Tier B — bulk props)

Hour 4:
- Floors × 3, road texture (Tier C)
- Skyboxes × 3 (Tier C)
- Particles, logo, button frames (Tier C)

**Total:** ~4 hours of artist time across 30 assets, fully parallelized with the developer.

---

## Part 5 — Asset progress checklist

Cross items off as you ship them. Each is on `main` once the file exists at the right path.

### Hero models (Tier A — Scenario Image-to-3D + Blender)
- [ ] `models/bus.glb`
- [ ] `models/passenger.glb`
- [ ] `models/tool_switch.glb`
- [ ] `models/tool_stoplight.glb`
- [ ] `models/tool_portal.glb`
- [ ] `models/tool_barrier.glb`
- [ ] `models/tool_sign.glb`
- [ ] `models/prop_metro.glb`
- [ ] `models/prop_eiffel.glb`

### Prop models (Tier B — Scenario Text-to-3D + Blender)
- [ ] `models/tool_speedzone.glb`
- [ ] `models/tool_magnet.glb`
- [ ] `models/tool_hole.glb`
- [ ] `models/coin.glb`
- [ ] `models/prop_tree_a.glb`
- [ ] `models/prop_tree_b.glb`
- [ ] `models/prop_tree_c.glb`
- [ ] `models/prop_lamppost.glb`
- [ ] `models/prop_bench.glb`
- [ ] `models/prop_cone.glb`
- [ ] `models/prop_bin.glb`

### 2D (Tier C — Scenario image gen only)
- [ ] `textures/floor_city.png`
- [ ] `textures/floor_forest.png`
- [ ] `textures/floor_paris.png`
- [ ] `textures/road.png`
- [ ] `skyboxes/sky_city.png`
- [ ] `skyboxes/sky_forest.png`
- [ ] `skyboxes/sky_paris.png`
- [ ] `icons/ui_button_idle.png`, `_hover.png`, `_pressed.png`
- [ ] `icons/icon_switch.png` … `icon_hole.png` (8 tool icons)
- [ ] `icons/powerup_slow.png`, `powerup_speed.png`, `powerup_mover.png`
- [ ] `icons/logo.png`
- [ ] `particles/particle_star.png` (and 6 other particle types)

When this list is fully checked, the artist's job is done.

---

## When in doubt

- **Spec for content (prompts, paths, tri budgets):** `ASSET_GENERATION_SPEC.md`.
- **This doc for process (tool clicks):** `TOOL_WALKTHROUGH.md`.
- **Validate every model:** gltf-viewer.donmccurdy.com.
- **One asset stuck?** Try a different Scenario 3D model (Rodin → Hunyuan → Tripo). Still stuck after 2 tries? Ship a primitive/placeholder, post in team chat, move on. Don't burn an hour on one tree.
