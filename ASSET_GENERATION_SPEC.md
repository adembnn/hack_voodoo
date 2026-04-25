# PathFlow — Asset Generation Spec

> Pure execution doc for the artist. Read top-to-bottom. Every asset has a tool, a prompt, and a checklist. Goal: every `.glb` and texture in the asset list, generated and validated, in ~4 hours. **All-Scenario pipeline.**

## TL;DR

| Stage | Tool | Output |
|---|---|---|
| Style anchor | **Scenario** style model | A reusable visual style every other prompt inherits |
| Concept frames (for hero models) | **Scenario** image generation | 2D 3/4 reference image |
| Image → 3D | **Scenario 3D** (Rodin Gen-2 / Hunyuan 3D 3.1 PRO / Tripo 3.1) | `.glb` mesh with textures |
| Text → 3D (props) | **Scenario 3D** text-to-3D | `.glb` mesh, faster |
| Textures | **Scenario** image gen, "Seamless tile" | `.png` |
| Skyboxes | **Scenario** image gen, equirect | `.png` |
| UI icons, particles, logo | **Scenario** image gen, transparent BG | `.png` |
| Cleanup pass | **Blender** (~5 min per `.glb`) | Origin, scale, named material slots, re-export |
| Drop-in location | `public/assets/{models,textures,skyboxes,icons,particles}/` | Loaded by name |

**Why Scenario-only:** Scenario integrated 20+ 3D models in 2026 — Rodin Gen-2 is their flagship, plus Hunyuan 3D 3.1 PRO, Tripo 3.1, Sparc3D 2.0, Trellis 2, and even Meshy is accessible from inside Scenario. One account, one credit pool, one UI — covers every asset class we need.

**Fallback if Scenario credits run low:** generate fewer hero assets via image-to-3D, more props via text-to-3D (cheaper). Last-ditch: kenney.nl free CC0 models, or procedural geometry in code (see DEVELOPER_BRIEF.md).

---

## 1. Setup — do this FIRST (30 min)

### 1.1 Train a Scenario style model
Every future prompt rides this model. Without it, assets drift visually.

- Collect 6–10 reference screenshots from Voodoo / Mob Control / Bus Jam / Untitled Goose / Mini Motorways.
- Scenario → "Models" → "Train new model" → upload references → label it **`pathflow_style`**.
- Style description to type into Scenario:

> *"Voodoo-style hyper-casual 3D look. Saturated colors, flat-shaded cartoon, low-poly, soft rounded silhouettes, slight squash. Cute friendly characters with simple eyes only — no mouths, no realism. Top-down 3/4 camera, clean cel-shaded look, soft blob shadows."*

- Submit training **first thing** — it runs ~15–30 min in the background. Do everything else in parallel.

### 1.2 Pick your default 3D model on Scenario
Scenario gives you 20+ 3D backbones. For our stylized cartoon style, the right defaults:

- **Hero models (bus, passenger, key tools):** **Rodin Gen-2 (Detail mode)** — best quality, supports T-pose enforcement and high-density topology. Costs more credits per generation but worth it for the assets the camera focuses on.
- **Mid-tier (props, decorative tools):** **Hunyuan 3D 3.1 PRO** or **Tripo 3.1** — production-quality, faster, cheaper.
- **Bulk simple props (cone, bin, bench):** **Tripo 3.1** or **Rodin Gen-2 (Sketch / Smooth mode)** — fastest.

If a generation looks weak in one model, **re-roll in another** — Scenario's UI lets you compare across models without re-uploading the source image.

### 1.3 Install Blender (free, optional but recommended)
- blender.org — version 4.x.
- Used for the 5-min cleanup pass per `.glb`: fix origin, rename material slots, decimate if over budget, re-export. Even Scenario's clean GLBs benefit from this.
- If you skip Blender, validate each `.glb` carefully in `gltf-viewer.donmccurdy.com` — material slot names and origin position are often wrong by default and the runtime needs them right.

---

## 2. Workflow tiers (pick per asset)

### Tier A — Premium (use for hero assets: bus, passenger, key tools)
1. Scenario image gen → **front view + 3/4 view** concept image, transparent BG, 1024².
2. Scenario 3D → **Image-to-3D** (Rodin Gen-2 Detail) → upload concept → generate → review in 3D viewer → **Refine** if needed → download `.glb`.
3. Blender → 5-min cleanup ([§4 checklist](#4-blender-post-processing-checklist)) → re-export `.glb`.
4. Drop into `public/assets/models/<name>.glb`.

Time per asset: 8–15 min including iteration.

### Tier B — Fast (use for simple props: tree, lamppost, bench, traffic cone)
1. Scenario 3D → **Text-to-3D** (Tripo 3.1 or Rodin Sketch) → paste prompt verbatim from §3 → generate → download `.glb`.
2. Blender cleanup → export.
3. Drop in.

Time: 4–7 min per asset.

### Tier C — 2D textures, skyboxes, UI (no Blender)
1. Scenario image generation with `pathflow_style` model → prompt from §3.
2. Tileable textures: enable Scenario's **"Seamless tile"** option.
3. Skyboxes: use Scenario's **Skybox** tool (or image gen at 2:1 equirect aspect).
4. Drop into `public/assets/{textures,skyboxes,icons,particles}/`.

Time: 2–3 min per asset.

---

## 3. Per-asset generation specs

> Format: each asset has its **Tier**, **Prompt** (copy-paste verbatim), **Tri budget**, **Material slots**, **Notes**, and **Output path**. All 3D generation happens inside Scenario.

### 3.1 Bus (`bus.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A cute cartoon bus, soft rounded edges, single tone solid pastel red body color, large windshield, friendly headlights, no logos no text, isolated on white background, 3/4 front view, top-down camera angle slightly elevated, low-poly stylized 3D, Voodoo hyper-casual style, flat-shaded cartoon."
- **Scenario 3D refine prompt** *(after upload to Image-to-3D, in the additional prompt field)*: "low poly, clean topology, single body color, no text, no decals."
- **Tri budget:** ≤300 tris (use Blender Decimate if over).
- **Material slot:** rename main body material to **`BodyColor`** in Blender. The runtime overrides this slot's color (red/blue/yellow/green) per bus.
- **Origin:** at base of wheels (0, 0, 0). Y-up. Front of bus along +Z.
- **Notes:** generate ONE bus, not four colors. Color is runtime-tinted.
- **Output:** `public/assets/models/bus.glb`

### 3.2 Passenger blob (`passenger.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A cute cartoon character, simple round teardrop body, two large round eyes only, no mouth, no arms, no hair, soft pastel blue body, blob style, front view, isolated on white background, top-down 3/4 angle, Voodoo Mob Control style, flat-shaded cartoon, low-poly 3D."
- **Scenario 3D refine prompt:** "smooth round body, no limbs, just eyes, low poly, clean."
- **Tri budget:** ≤200 tris.
- **Material slots:** body → **`BodyColor`**, eyes → keep as `Eyes` (white).
- **Origin:** at feet/base. Y-up.
- **Notes:** plain blob — no clothes, no details. Runtime squash/stretch + shader displacement give the alive feel; the model is pose-neutral.
- **Output:** `public/assets/models/passenger.glb`

### 3.3 Switch lever (`tool_switch.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A cute cartoon switch lever, two-position toggle, bright red ball handle on a chrome metal stick mounted to a small base, isolated on white, 3/4 view, low-poly 3D, Voodoo cartoon style, flat-shaded."
- **Tri budget:** ≤150 tris.
- **Material slots:** `Handle` (red), `Stick` (metal), `Base` (dark).
- **Origin:** at the pivot point of the lever.
- **Notes:** the lever animates in code (rotates ±30° on toggle). Model in neutral upright position.
- **Output:** `public/assets/models/tool_switch.glb`

### 3.4 Stoplight (`tool_stoplight.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A cute cartoon traffic light on a pole, three round bulbs stacked vertically — red on top, yellow middle, green bottom — all bulbs unlit and white in color, isolated on white background, 3/4 view, low-poly 3D, Voodoo cartoon style, flat-shaded."
- **Tri budget:** ≤200 tris.
- **Material slots:** `Pole` (dark), `Casing` (dark), `RedBulb`, `YellowBulb`, `GreenBulb` (start unlit). Runtime toggles emissive on the active bulb.
- **Origin:** at base of pole.
- **Notes:** **bulbs must be separate material slots.** Scenario sometimes bakes them into one — split manually in Blender (Edit Mode → select bulb faces → Assign new material → rename slot).
- **Output:** `public/assets/models/tool_stoplight.glb`

### 3.5 Portal ring (`tool_portal.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A glowing cartoon teleport portal, vertical floating torus ring with a flat swirling disc inside, magical glowing aura, isolated on white, 3/4 view, low-poly 3D, Voodoo cartoon stylized magic effect, flat-shaded."
- **Tri budget:** ≤250 tris.
- **Material slots:** `Ring`, `Swirl` (we drive emissive intensity for active/inactive).
- **Origin:** at base, ring stands vertically (axis is +Y).
- **Notes:** generate one — paired portal is just two instances with matched colors.
- **Output:** `public/assets/models/tool_portal.glb`

### 3.6 Barrier gate (`tool_barrier.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A cute cartoon boom-gate barrier, red and white striped horizontal arm pivoting on a small yellow base, arm in horizontal position, isolated on white, 3/4 view, low-poly 3D, Voodoo cartoon style, flat-shaded."
- **Tri budget:** ≤180 tris.
- **Material slots:** `Arm`, `Base`.
- **Origin:** at the pivot point of the arm. Arm rotates ±90° between up/down in code.
- **Output:** `public/assets/models/tool_barrier.glb`

### 3.7 Direction sign (`tool_sign.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A cute cartoon arrow sign on a pole, single chunky arrow pointing forward, bright yellow with black border, mounted on a wooden post, isolated on white, 3/4 view, low-poly 3D, Voodoo cartoon style, flat-shaded."
- **Tri budget:** ≤150 tris.
- **Material slots:** `Arrow`, `Post`.
- **Origin:** at base of post. Arrow rotates around Y-axis in code.
- **Output:** `public/assets/models/tool_sign.glb`

### 3.8 Speed zone marker (`tool_speedzone.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon double yellow chevron arrow tile flat on the ground, glowing yellow, no shading, top-down view, hyper-casual game style"
- **Tri budget:** ≤80 tris.
- **Material slot:** `Glow` (we pulse emissive when active).
- **Origin:** centered, lays flat on ground (XZ plane).
- **Output:** `public/assets/models/tool_speedzone.glb`

### 3.9 Magnet (`tool_magnet.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon U-shaped horseshoe magnet, classic red and silver, isolated, hyper-casual cute Voodoo style"
- **Tri budget:** ≤120 tris.
- **Material slot:** `Magnet`.
- **Output:** `public/assets/models/tool_magnet.glb`

### 3.10 Hole (`tool_hole.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon dark hole on the ground, simple black circle with subtle inner gradient, isolated, top-down, hyper-casual game style"
- **Tri budget:** ≤60 tris (it's a disc).
- **Material slot:** `Void` (we tween scale 0→1 when opening).
- **Origin:** centered, lays flat on ground.
- **Notes:** OR skip this asset and use a `THREE.CircleGeometry` with a custom shader. Honestly cleaner.
- **Output:** `public/assets/models/tool_hole.glb`

### 3.11 Coin (`coin.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon gold coin, thick disc shape, slightly rounded edges, embossed star on each face, glowing yellow, isolated, hyper-casual Voodoo style"
- **Tri budget:** ≤80 tris.
- **Material slot:** `Gold` (single emissive material).
- **Origin:** centered. We rotate around Y in code.
- **Output:** `public/assets/models/coin.glb`

### 3.12 Metro entrance (`prop_metro.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A stylized cartoon metro entrance, decorative arch above stairs descending into the ground, dark stairwell, simple iron railing, isolated on white background, 3/4 view, low-poly 3D, Voodoo cartoon style, flat-shaded."
- **Tri budget:** ≤300 tris.
- **Material slots:** `Arch`, `Stairs`, `Rail`.
- **Origin:** at the front-center of the entrance, on the ground.
- **Notes:** passengers spawn-animate emerging from this. Keep the stairwell a clear dark cavity for spawn-tween anchor.
- **Output:** `public/assets/models/prop_metro.glb`

### 3.13 Tree (forest theme) (`prop_tree.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon tree, single fluffy spherical green canopy on a short brown trunk, no leaves visible, hyper-casual cute Voodoo style, isolated"
- **Tri budget:** ≤200 tris.
- **Material slots:** `Canopy`, `Trunk`.
- **Notes:** generate 2–3 variants for visual variety (`prop_tree_a`, `prop_tree_b`, `prop_tree_c`).
- **Output:** `public/assets/models/prop_tree_a.glb` etc.

### 3.14 Eiffel Tower silhouette (Paris theme) (`prop_eiffel.glb`)
- **Tier:** A
- **Scenario concept prompt:**
  > "A stylized cartoon Eiffel Tower, simple low-poly silhouette with chunky proportions, brown-bronze color, four arched legs, three platforms, antenna spire, isolated on white, 3/4 view, low-poly 3D, hyper-casual Voodoo style, flat-shaded."
- **Tri budget:** ≤400 tris (background prop, can be larger).
- **Material slot:** `Tower`.
- **Notes:** background only, decorative. Place far behind play area.
- **Output:** `public/assets/models/prop_eiffel.glb`

### 3.15 Lamppost (Paris theme) (`prop_lamppost.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon Parisian street lamp, ornate dark green pole with a single hanging glass globe lantern at the top, hyper-casual Voodoo style"
- **Tri budget:** ≤120 tris.
- **Material slots:** `Pole`, `Lamp` (emissive at night).
- **Output:** `public/assets/models/prop_lamppost.glb`

### 3.16 Bench (`prop_bench.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon park bench, dark green slatted seat with black iron legs, hyper-casual Voodoo style, isolated"
- **Tri budget:** ≤100 tris.
- **Output:** `public/assets/models/prop_bench.glb`

### 3.17 Traffic cone (city theme) (`prop_cone.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon orange traffic cone with a white reflective stripe, hyper-casual Voodoo style, isolated"
- **Tri budget:** ≤60 tris.
- **Output:** `public/assets/models/prop_cone.glb`

### 3.18 Dustbin (city theme) (`prop_bin.glb`)
- **Tier:** B
- **Scenario text-to-3D prompt:**
  > "low poly cartoon city street dustbin, dark gray cylindrical metal trash can, hyper-casual Voodoo style, isolated"
- **Tri budget:** ≤80 tris.
- **Output:** `public/assets/models/prop_bin.glb`

---

### 3.19 Floor texture — city (`floor_city.png`)
- **Tier:** C
- **Scenario prompt** (use `pathflow_style` model + Seamless tile):
  > "Tileable seamless top-down asphalt road texture, dark gray, subtle grime and crack details, no markings, hyper-casual cartoon style, flat-shaded look, 2048×2048."
- **Output:** `public/assets/textures/floor_city.png`

### 3.20 Floor texture — forest (`floor_forest.png`)
- **Scenario prompt** (Seamless tile):
  > "Tileable seamless top-down grass texture with occasional dirt patches and tiny pebbles, bright saturated green, hyper-casual cartoon style, flat-shaded, 2048×2048."
- **Output:** `public/assets/textures/floor_forest.png`

### 3.21 Floor texture — Paris (`floor_paris.png`)
- **Scenario prompt** (Seamless tile):
  > "Tileable seamless top-down cobblestone texture, beige and warm gray stones with subtle mortar lines, hyper-casual cartoon style, flat-shaded, 2048×2048."
- **Output:** `public/assets/textures/floor_paris.png`

### 3.22 Road texture (`road.png`)
- **Scenario prompt** (Seamless tile, oriented):
  > "Tileable top-down asphalt road segment with white dashed centerline running vertically through the middle, dark gray, hyper-casual cartoon style, 1024×1024."
- **Tile axis:** vertical (we extrude along path ribbon).
- **Output:** `public/assets/textures/road.png`

### 3.23 Skybox — city (`sky_city.png`)
- **Tier:** C — use Scenario's **Skybox** tool (or image gen at 2:1 equirect aspect).
- **Prompt:**
  > "Stylized hyper-casual cartoon city skyline at warm sunset, low-poly buildings on the horizon, soft orange-pink gradient sky, fluffy cartoon clouds, no realism."
- **Output:** Equirectangular PNG. Save as `public/assets/skyboxes/sky_city.png`.

### 3.24 Skybox — forest (`sky_forest.png`)
- **Skybox prompt:**
  > "Stylized hyper-casual cartoon forest sky, looking up through tree canopies, dappled sunlight, soft blue sky with green canopy fringes, no realism."
- **Output:** `public/assets/skyboxes/sky_forest.png`

### 3.25 Skybox — Paris (`sky_paris.png`)
- **Skybox prompt:**
  > "Stylized hyper-casual cartoon Paris skyline at golden hour, Haussmann-style rooftops on the horizon, faint Eiffel Tower in the distance, warm soft sky, no realism."
- **Output:** `public/assets/skyboxes/sky_paris.png`

---

### 3.26 UI button frame (`ui_button.png`)
- **Tier:** C
- **Scenario prompt:**
  > "Hyper-casual game UI button frame, rounded rectangle with thick playful border, soft drop shadow, plain white center for tinting, transparent background, top-down flat design, 9-slice ready, 512×256."
- **Variants:** generate 3 — idle, hover (slight glow), pressed (darker, smaller shadow).
- **Output:** `public/assets/icons/ui_button_idle.png`, `_hover.png`, `_pressed.png`.

### 3.27 Tool 2D icons (HUD)
For each: switch, stoplight, portal, barrier, sign, speed, magnet, hole.
- **Scenario prompt template:**
  > "Hyper-casual game UI icon of a [TOOL DESCRIPTION], cute round circular badge background in pastel [COLOR], thick black outline, flat cartoon style, isolated on transparent background, 256×256."
- Fill `[TOOL DESCRIPTION]` and `[COLOR]`:
  - Switch → "two-position lever"; pastel red
  - Stoplight → "traffic light with three bulbs"; pastel orange
  - Portal → "glowing magical ring"; pastel purple
  - Barrier → "red-white striped boom gate"; pastel yellow
  - Sign → "bold yellow arrow"; pastel teal
  - Speed → "double chevron arrow"; pastel green
  - Magnet → "U-shaped horseshoe magnet"; pastel pink
  - Hole → "dark void circle"; pastel gray
- **Output:** `public/assets/icons/icon_<tool>.png`

### 3.28 Power-up icons (HUD + shop)
- Slow / Speed / People-Mover — same template:
  > "Hyper-casual game UI power-up icon of a [POWERUP], cute circular badge with thick outline, vibrant colors, flat cartoon style, isolated transparent BG, 256×256."
- Fill:
  - Slow → "snail with motion lines"
  - Speed → "lightning bolt with motion lines"
  - PeopleMover → "hand grabbing a small character"
- **Output:** `public/assets/icons/powerup_<name>.png`

### 3.29 Particle textures
For each: star, sparkle, smoke puff, heart, sweat drop, dust ring, gold flake.
- **Scenario prompt template:**
  > "Single small game particle [SHAPE], soft white-to-transparent gradient, isolated centered on transparent background, 64×64."
- Fill `[SHAPE]`: "five-point star", "four-point sparkle", "round smoke puff", "tiny red heart", "blue water droplet", "circular dust ring", "diamond gold flake".
- **Output:** `public/assets/particles/particle_<name>.png`

### 3.30 Logo (`logo.png`)
- **Scenario prompt:**
  > "PathFlow game logo wordmark, chunky rounded display lettering, vibrant gradient blue-to-pink, soft shadow, hyper-casual cute style, transparent background, 1024×512."
- **Output:** `public/assets/icons/logo.png`

---

## 4. Blender post-processing checklist

Run for **every** `.glb` from Scenario. Maximum 5 minutes per asset.

1. **Import:** `File → Import → glTF 2.0` → select downloaded `.glb`.
2. **Center origin to base:**
   - Object Mode → select mesh → `Object → Set Origin → Origin to 3D Cursor`.
   - 3D Cursor should be at world (0,0,0). If not: `Shift+S → Cursor to World Origin`.
   - Then `G Z` and snap base of mesh to ground.
3. **Apply transforms:** `Ctrl+A → All Transforms` (so scale = 1, rotation = 0).
4. **Check tris count:** `N` panel → Statistics. If over budget, add **Decimate modifier** (Ratio 0.5) → Apply.
5. **Rename material(s):**
   - Properties → Material tab.
   - Rename to **exact** name from §3 (e.g. `BodyColor`, `Arm`, `RedBulb`).
   - **Material slot names matter** — runtime lookups use them.
6. **Strip baked texture if present** (only for tintable parts):
   - Remove "Image Texture" node connected to Base Color.
   - Set Base Color to neutral white — runtime overrides anyway.
7. **Export:**
   - `File → Export → glTF 2.0`.
   - Format: **`.glb`** (binary).
   - Include: Selected Objects, Materials.
   - Transform: **+Y Up**.
   - Geometry: Apply Modifiers ✓, UVs ✓, Normals ✓.
   - Animation: off (no baked anims).
8. **Validate file size:** target < 200KB simple, < 500KB hero. If much larger, you have unnecessary high-res textures embedded — investigate.
9. **Drop into repo** at the path specified in §3.

---

## 5. Validation checklist (per asset)

After dropping in, sanity-check:

- [ ] File exists at the exact path in §3, with the exact filename.
- [ ] Loads without error in [gltf-viewer.donmccurdy.com](https://gltf-viewer.donmccurdy.com).
- [ ] Y-up confirmed (asset stands upright when loaded).
- [ ] Origin at base (asset rests *on* the ground plane, not floating or sunk).
- [ ] Material slot names match §3 exactly (test: code can `getObjectByName` the slot).
- [ ] Tri count under budget (visible in viewer's Inspector).
- [ ] No baked animations in the file.

If any check fails → fix in Blender → re-export → re-validate. **Don't ship a broken asset; the runtime will fail silently.**

---

## 6. Optional — automated pipeline (great for "AI Usage" judging)

If the team has 2 spare hours and wants a stronger AI-Usage story for the jury:

```
scripts/
  generate-assets.ts      # reads asset_manifest.json, calls Anthropic + Scenario APIs
  asset_manifest.json     # the §3 prompts in machine-readable form
```

Flow per asset:
1. Read manifest entry.
2. Anthropic SDK → ask Claude to refine the prompt with style-model context.
3. Scenario API → image generation (POST `/generate` → poll status → download concept PNG).
4. Scenario 3D API → Image-to-3D using `pathflow_style` + Rodin Gen-2 → poll → download `.glb`.
5. Save into `public/assets/models/<name>.glb`.
6. Log all prompt/response pairs to `scripts/generation-log.md` for the presentation slide.

This script is **the** demo for the AI Usage criterion ("reusable systems that go beyond the game itself"). One API key, one script, full asset pipeline. Build it if you can spare the time; skip it if you can't.

API keys needed:
- `ANTHROPIC_API_KEY` (provided by hackathon)
- `SCENARIO_API_KEY` (from Scenario dashboard → API Keys)

Store in `.env.local` (already gitignored by Vite default).

---

## 7. If something can't be generated in Scenario

Fallback order:
1. **Try a different 3D model in Scenario** — same upload, switch from Rodin Gen-2 → Hunyuan 3D 3.1 PRO → Tripo 3.1. Cheap to try, often a different model nails what the first one missed.
2. **Re-roll with a tighter prompt** — add explicit constraints ("no text", "single mesh", "low poly under 300 tris").
3. **Use a kenney.nl free CC0 asset** — hyper-casual style packs exist; rename and recolor in Blender.
4. **Replace with procedural geometry** in code — see `DEVELOPER_BRIEF.md`. Switch lever, hole, coin, and speed zone all work fine as primitives.

Never block on a single asset — ship the placeholder primitive and revisit if there's time.
