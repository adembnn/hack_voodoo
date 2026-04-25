# PathFlow — Developer Brief

> Stand-alone implementation guide. Read this top-to-bottom, branch off `main`, and execute the priority list at the bottom.

## TL;DR

We're building **PathFlow**: a real-time, browser-playable puzzle game where colored buses move automatically along a fixed path graph, and the player toggles routing tools (switches, stoplights, portals, barriers, signs) to send each bus to color-matching passengers before patience runs out. Mini Metro × Bus Jam.

**Source of truth for game rules:** [`pathflow_design.md`](./pathflow_design.md) in this repo. Read it fully before coding — every gameplay rule, scoring number, and JSON level schema is there.

**Hackathon context:** VoodooHack 2026, 30-hour sprint, Apr 25–26, Paris. Voodoo + Anthropic + Unaite. Browser-playable game. ≥75% AI-written code. €1,500 prize per track.

---

## Stack (locked)

| Layer | Choice | Why |
|---|---|---|
| Runtime | **Three.js** | Real 3D camera + soft drop shadows + toon shading for the squishy "alive blob" Voodoo aesthetic. No native build, runs anywhere. |
| Language | **TypeScript** | Type-safe level/data schemas, AI-generated code is more reliable with types |
| Bundler | **Vite** | Instant HMR, near-zero config, ships a static `dist/` we can drop on itch.io |
| UI | **DOM + CSS** overlaid on the canvas | Menus, HUD, shop, level map iterate 10× faster as plain HTML than canvas-based UI |
| State | Plain TS classes / a tiny event bus | No need for Redux. Game state lives in a single `GameState` instance. |
| Tweens | **`@tweenjs/tween.js`** | Squash/stretch, bounce, easing — load-bearing for the juice |
| Audio | **`howler.js`** | Trivial sprite playback, fade, pan |
| Lint | **biome** (or eslint+prettier) | Pick one, don't bikeshed |

**Do not** introduce React, Redux, a CSS framework, or a state lib unless the brief explicitly says so. 30 hours.

---

## Setup

```bash
# from repo root, on a fresh feature branch:
npm create vite@latest . -- --template vanilla-ts
npm install three @tweenjs/tween.js howler
npm install -D @types/three @types/howler @biomejs/biome
npm run dev
```

Add to `index.html`:

```html
<canvas id="game"></canvas>
<div id="ui-root"></div>
```

The canvas hosts Three.js. `#ui-root` hosts all DOM-based UI (menus, HUD, shop, editor). They sit in the same viewport; the DOM has `pointer-events: none` by default with explicit `auto` on actual buttons.

---

## Project structure

```
src/
  main.ts                  # entrypoint, mounts the SceneManager
  SceneManager.ts          # owns the active scene, handles transitions
  scenes/
    BootScene.ts           # asset preload + splash
    MainMenuScene.ts       # logo, Play / Shop / Editor / Settings
    LevelMapScene.ts       # Candy Crush-style path of unlocked levels
    ShopScene.ts           # buy car skins + power-ups, shows currency
    GameScene.ts           # the actual gameplay
    EditorScene.ts         # runtime level editor with JSON export
  game/
    GameState.ts           # singleton: score, currency, unlocks, settings
    LevelLoader.ts         # fetch + validate level JSON
    PathGraph.ts           # nodes, edges, traversal
    Bus.ts                 # bus actor + state machine
    Passenger.ts           # passenger actor + patience
    tools/
      Switch.ts
      Stoplight.ts
      Portal.ts
      Barrier.ts
      DirectionSign.ts
      SpeedZone.ts
      Magnet.ts
      Hole.ts              # NEW mechanic — see "Creativity" below
    powerups/
      SlowDown.ts
      SpeedUp.ts
      PeopleMover.ts
    fx/
      ParticleBurst.ts
      ScreenShake.ts
      Squash.ts             # reusable squash/stretch tween
      ToonMaterial.ts       # custom shader material
      Outline.ts            # post-process outline pass
  ui/
    Hud.ts                 # score, queue preview, time, pause
    LevelButton.ts          # for the level map
    ShopCard.ts
    EditorPanel.ts
    Modal.ts
  assets/                  # loader + manifest. Real binary assets live in /public/assets
  styles/
    main.css
    menus.css
    hud.css
public/
  assets/
    models/                # .glb meshes (bus, passenger, tools, props)
    textures/              # tileable surfaces + UI sprites
    skyboxes/              # one per theme
    audio/                 # .ogg / .mp3
    icons/                 # 2D UI icons
  levels/
    level_001.json
    level_002.json
    level_003.json
```

**Naming:** `kebab-case` for files in `public/`, `PascalCase` for TS classes, `camelCase` for instances and JSON fields. JSON level schema must match §10 of the design doc exactly — that's the contract between the level editor, the loader, and the runtime.

---

## Architecture by module

### `SceneManager`
Owns the currently-active scene. Each scene exposes `enter()`, `exit()`, `update(dt)`. Transitions fade-out → unmount old → mount new → fade-in. Single `THREE.WebGLRenderer` and `THREE.Scene` reused across scenes; only the contents swap.

### `GameState` (singleton)
- `currency: number`
- `unlockedLevels: number[]`
- `ownedCars: string[]`
- `ownedPowerups: Record<string, number>`
- `currentLoadout: { car: string, powerups: string[] }`
- `bestScores: Record<levelId, number>`
- `settings: { sfxVol, musicVol, mobile }`
- Persists to `localStorage` on every mutation.

### `PathGraph`
Loads `nodes` and `edges` from level JSON. Computes total length per edge (sum of segments through waypoints). Exposes `getNextEdge(currentNode, toolStates)` — the routing oracle. Edges with active barriers/red lights return `BLOCKED`.

### `Bus`
- State machine: `queued` → `entrance` → `routing` → `exiting` → `exited`
- Per-frame: advance position along edge by `speed × dt`; on edge endpoint, ask `PathGraph` for next edge; on portal entry, teleport.
- Holds `passengers: number`, `capacity: number`, `color: string`.
- Pickups: every frame, scan passengers within `pickupRadius` whose color matches; if `passengers < capacity`, pick up.
- When full: skips remaining stops, beelines to nearest exit.
- Visual: low-poly `.glb` with body color tinted at runtime via `BodyColor` material slot.

### `Passenger`
- States: `waiting | picked-up | leaving`.
- Patience countdown drawn as a ring above head (Three.js `RingGeometry`, color shifts yellow → red).
- On patience zero: angry pose tween + red puff particle + slot enters respawn cooldown.
- Idle bob/wobble is a code-driven sine animation, not a baked clip.

### `Tools`
Each tool extends a `Tool` base class with `state`, `toggle()`, `render()`. The `PathGraph` reads tool state when picking the next edge.

- **Switch:** binary toggle, junction with 2 outgoing edges.
- **Stoplight:** edge-attached, `green | red`. Buses queue at red.
- **DirectionSign:** rotates through N outgoing edges.
- **Portal pair:** `inactive | active`, teleport on entry when active.
- **Barrier:** edge-attached, `down | up`.
- **SpeedZone:** edge-attached, `off | on`, multiplies bus speed within the zone.
- **Magnet:** stop-attached, `off | on`, increases pickup radius.
- **Hole** (NEW — see Creativity): can appear/disappear during play; if a bus is on the edge when a hole opens, the bus is destroyed (animation + score penalty); player must reroute around it.

### `Powerups` (player-controlled, consumable)
- **SlowDown:** all buses 50% speed for 5s.
- **SpeedUp:** all buses 150% speed for 5s.
- **PeopleMover:** tap a passenger, drag to another stop of the same color (one use). The drag is a tween; the passenger doesn't physically walk.

Power-ups are bought in the shop, equipped pre-level, fire from the HUD during play.

### `LevelEditor` (`EditorScene`)
- Click in empty space → place a node (cycle types via radial menu: entrance/exit/junction/stop/waypoint/portal).
- Click two nodes in sequence → create directed edge between them.
- Click a junction → attach a tool from a palette.
- Click a stop → set color and patience via inspector panel.
- Live preview button — runs the level in a sub-frame.
- Export JSON button — downloads valid level file matching §10 schema.
- Import JSON — load and edit existing level.

### Themes (3)
A theme is a bundle of: skybox, floor texture, prop set, palette, music track. Theme is set per-level in the JSON (`"theme": "city" | "forest" | "paris"`). Same gameplay, different dressing.

---

## Code-driven juice (the "alive blob" feel)

The art is intentionally simple low-poly. **The aliveness lives here:**

1. **Squash & stretch** on every event. Tween scale through `(1, 1.25, 0.85, 1)` over 160ms. Pickups, drops, stops, button presses — everything springs.
2. **Bounce easing.** All movement uses `easeOutBack` or `easeOutElastic` for the overshoot wiggle.
3. **Idle bob & wobble.** Passengers sine-bob `y` and gently rotate `±5°` while waiting. Buses idle-rev slight `y` jitter.
4. **Vertex shader displacement.** Passengers have a perlin-noise vertex shader for a subtle breathing/jiggle. ~3% amplitude, 0.5Hz.
5. **Soft blob drop shadows.** Each unit gets a separate dark-alpha quad on the ground, scales with vertical pos.
6. **Toon / 2-tone shader.** Custom `ShaderMaterial` replacing `MeshStandardMaterial` — flat shaded with a single hard light cutoff for the claymation/Voodoo look.
7. **Particle bursts** (`THREE.Points`):
   - Pickup → 6 colored stars + sparks
   - Angry leave → red smoke puff
   - Coin → gold burst + chime
   - Combo step → escalating ring of sparkles
8. **Camera micro-shake** on combo, impact, hole-open. Never on routine actions.
9. **Color flash.** Whitening flash on the bus on pickup, red on the passenger on angry leave. Emissive-modulating tween.
10. **Anticipation poses.** Bus squishes 90% scale 100ms *before* turning; springs back as it accelerates into the new edge.
11. **Trail behind moving buses.** Faded `Line2` segment behind each bus, opacity decays.
12. **Rim light / outline.** Optional `OutlinePass` from `three/examples/postprocessing` for cartoon edge.

Default to **all of these on**. Strip them only if frame rate drops below 50fps on a midrange laptop.

---

## Asset spec — what the designer delivers

The artist will use **Scenario** (AI art) plus optionally Blender. Pass them this table verbatim.

### Tier 1 — Critical
| Asset | Format | Spec | Notes |
|---|---|---|---|
| Bus | `.glb` | Single rounded box, ~200 tris max, Y-up, origin at base | Material slot named `BodyColor` so we tint at runtime. NO baked color on the body. |
| Passenger blob | `.glb` | Capsule/teardrop with eyes, ~150 tris, Y-up, origin at feet | Material slot `BodyColor`. NO baked rig — we animate via transform. |
| Road texture | `.png` 1024², tileable | Asphalt + dashed centerline, top-down | Tiles along path ribbon |
| Floor — city | `.png` 2048², tileable | Asphalt with light grime | |
| Floor — forest | `.png` 2048², tileable | Grass with dirt patches | |
| Floor — Paris | `.png` 2048², tileable | Cobblestone | |
| Switch lever | `.glb` | Two-position lever, ~100 tris | Pivots between two states; rotation animated in code |
| Stoplight | `.glb` | Three bulbs on a pole, ~150 tris | Bulb material slots: `RedBulb`, `YellowBulb`, `GreenBulb` (we toggle emissive) |
| Portal ring | `.glb` | Glowing torus, ~80 tris | Two material slots for the swirl + ring; we drive emissive intensity |
| Barrier gate | `.glb` | Boom-gate style, ~120 tris | One pivot point on the gate arm |
| Direction sign | `.glb` | Arrow on a pole, ~100 tris | Arrow rotates in code |

### Tier 2 — Theme & polish
| Asset | Format | Spec | Notes |
|---|---|---|---|
| Skybox — city | `.png` cube faces 1024² each (or 2048 equirect) | Stylized skyline, dawn or noon | Scenario's skybox tool nails this |
| Skybox — forest | same | Tree canopy, dappled light | |
| Skybox — Paris | same | Haussmann rooftops + Eiffel hint | |
| Tree prop | `.glb` | Stylized cartoon tree, ~200 tris | 2–3 variants nice |
| Eiffel Tower silhouette | `.glb` | Stylized, ~300 tris | Background prop only |
| Lamppost | `.glb` | Parisian street lamp, ~80 tris | |
| Bench, traffic cone, dustbin | `.glb` | Each ~80 tris | Static decoration |
| Coin | `.glb` | Spinning coin, single emissive material | We rotate in code |
| Metro entrance | `.glb` | Stylized stairs-down arch, ~250 tris | Spawns passengers |

### Tier 3 — UI & FX
| Asset | Format | Spec | Notes |
|---|---|---|---|
| Logo | `.png` transparent, 1024×512 | "PathFlow" wordmark | |
| Display font | `.woff2` | Chunky rounded display font | |
| Body font | `.woff2` | Clean sans-serif | |
| Button frame | `.png` 9-slice | 3 states: idle / hover / pressed | One color, we tint per context |
| Tool 2D icons | `.png` 256² each | One per tool (switch/stoplight/portal/barrier/sign/speed/magnet/hole) | For HUD shortcuts |
| Power-up icons | `.png` 256² each | Slow/Speed/PeopleMover | For shop + HUD |
| Particle textures | `.png` 64² | star, smoke puff, heart, sparkle, sweat-drop, dust ring, gold flake | Authoring on transparent BG |
| Patience ring | DO NOT MAKE | — | Drawn in code (`THREE.RingGeometry`) |

### Asset rules — pin these on the artist's wall
- **Top-down 3/4 camera** (≈60° pitch). Models must read clearly from above.
- **Saturated cartoon palette.** Flat-shaded look, no PBR realism, no normal maps.
- **Y-up. Origin at base/feet.** Every imported model.
- **Color via material slots only.** Body tint changes at runtime — never bake color into texture for tintable parts.
- **No baked animations** on bus/passenger/tools — runtime tweens own all motion.
- **Trees, lamps, props can have one looped sway clip if easy** (optional).
- **File naming:** `bus.glb`, `passenger.glb`, `tool_switch.glb`, `tool_stoplight.glb`, `prop_tree.glb`, `floor_city.png`, `sky_paris.png`, `icon_slowdown.png`, `particle_star.png`. Stick to this. The loader will look for these exact names.

### Audio
| Sound | Notes |
|---|---|
| `pickup.ogg` | Rising chime |
| `angry.ogg` | Descending whomp |
| `tool_click.ogg` | Crisp UI click |
| `combo_1..5.ogg` | Escalating arpeggio |
| `coin.ogg` | Sparkle |
| `bus_engine.ogg` | Looped subtle hum |
| `theme_city.ogg` | Loopable music, ~60s |
| `theme_forest.ogg` | Same |
| `theme_paris.ogg` | Same |

---

## Deliverables — priority order

Implement top-down. Don't move to the next tier until current tier ships.

### P0 — Must (minimum requirements)
- [ ] Vite + Three.js + TS scaffold runs and shows a triangle
- [ ] `SceneManager` with at least `BootScene` and `GameScene` working
- [ ] Level JSON loader matching §10 schema (validate on load)
- [ ] `PathGraph` traversal with switch/stoplight tool states
- [ ] `Bus` actor: spawn from queue, traverse path, exit
- [ ] `Passenger` actor: spawn at stops, patience countdown, pickup detection
- [ ] HUD: score, time, queue preview
- [ ] Win / lose conditions per level config
- [ ] **3 levels** (`level_001..003.json`) — easy / medium / hard, hand-authored
- [ ] **Level editor** — minimal but functional: click-place nodes, connect edges, attach a switch, export JSON
- [ ] Production build (`npm run build`) works and runs from `dist/`

### P1 — Should (stretch goals, highest impact)
- [ ] `MainMenuScene` with Play / Shop / Editor / Settings
- [ ] `LevelMapScene` — Candy Crush-style path UI (DOM + scroll), unlocks gated by completion
- [ ] All 7 tools wired (switch / stoplight / sign / portal / barrier / speed / magnet)
- [ ] **Hole mechanic** (the new mechanic that's not in reference games — opens/closes mid-level, can destroy buses, forces rerouting)
- [ ] **Combo system** with HUD multiplier + escalating chime
- [ ] Squash/stretch + bounce easing on EVERYTHING (movement, button presses, pickups)
- [ ] Particle bursts on pickup / angry / coin / combo
- [ ] Camera micro-shake on combo + impact
- [ ] Toon shader applied to all units
- [ ] Soft drop shadows
- [ ] Touch input parity (mobile-friendly)

### P2 — Nice
- [ ] `ShopScene` with car skins + power-ups, currency persists
- [ ] 3 themes (city / forest / paris) — skybox, floor, props swap per level
- [ ] Power-ups (slow / speed / people-mover) functional in-game
- [ ] Daily-challenge entry point (Claude-generated level JSON, fetched from a JSON file in `/public/levels/daily/`)
- [ ] Audio on all events + per-theme music
- [ ] Outline post-process pass

### P3 — Cut if behind
- Portals, magnet, speed zones (any of these can be cut individually)
- Combo bonuses
- Daily challenge
- Themes 2 and 3 (ship one theme polished over three half-done)

---

## How to work this branch

1. `git checkout -b dev/<your-name>` off `main`.
2. Read `pathflow_design.md` end-to-end before writing code. The JSON schema, scoring numbers, and rules are the contract.
3. Scaffold per the **Setup** section.
4. Implement P0 items in order, top-to-bottom. Commit after every working unit ("level loader passes 3 fixtures", "bus traverses single edge", etc.).
5. Open a draft PR against `main` once P0 builds end-to-end. Get a teammate to play one level and review.
6. Move to P1 only when P0 is fully checked off — every P0 box ticked beats half the P1 list.
7. Push often. The hackathon clock is the enemy.

### Things you can hand to Claude
- "Generate a `level_002.json` matching the schema in `pathflow_design.md` §10 with difficulty target 'medium'." (use Claude as the **level generator** mentioned in §12)
- "Write the `Bus` class implementing the state machine in §4.1 + §5.1 with tween-based squash/stretch on edge transitions."
- "Implement `PathGraph.getNextEdge` that picks the active outgoing edge given current tool states."
- These are exactly the kinds of bounded, well-spec'd tasks Claude is best at — leverage them.

### What we do NOT want
- Do not introduce a state library, a UI framework, or a CSS framework.
- Do not write tests. (Yes, really — 30 hours.)
- Do not pre-optimize. Get it running, then juice it, then optimize only if it stutters.
- Do not refactor scaffolded code "for cleanliness" mid-sprint. Ship.

Good luck. Push fast and break things — `main` is the safety net.
