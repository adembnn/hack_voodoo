# PathFlow – Claude Code Settings

## Autonomy
- Auto mode: execute immediately, minimal interruptions
- Make reasonable assumptions on low-risk work
- Ask before destructive operations (delete files/branches, force-push, drop data)

## Code style
- TypeScript strict, no `any`
- No comments unless the WHY is non-obvious
- No trailing summaries at end of responses – user can read the diff
- No defensive error handling for impossible cases
- No premature abstractions – three similar lines beats a helper

## Stack
- Vite + TypeScript + Three.js
- `@tweenjs/tween.js` for animations (`tweenUpdate(timeMs)` called in main loop)
- `dt` in `update(dt)` is **seconds** (from `THREE.Clock.getDelta()`)
- All Three.js Object3D parented directly to `scene` use **world space** for `.position`
- `assets.get(key)` always returns a **fresh deep clone** – safe to mutate materials
- `userData.restScale` pattern prevents tween scale compounding on collisions

## Architecture
- `SceneManager` drives the game loop: `update(dt)` → `tweenUpdate(timeMs)` → `render()`
- Scenes: `boot → menu → levelmap → game / editor`
- `PathGraph` + `Pathfinder` handle routing; `FlowField` visualises predicted paths
- `Bus.ts`: scale 0.1, obj at y=0.45, roof ≈ y=0.52; `roofPosition(seatIdx)` for boarding spots
- `Station.ts`: `collect(p)` destroys pickup; `takePickup(p)` keeps obj alive for boarding anim
- `Pickup.ts`: scale 0.25, bob animation via `update(dt)`, `taken` flag

## Key patterns
- Sign/switch override applied **before** blocked-edge filter in `Pathfinder.nextEdge`
- Barrier physically stops buses via `applyBarrierStop` – sign override still routes into the edge
- `squash()` reads `userData.restScale`; always set it before calling squash on an object

## Preferences
- Never mock the game loop or Three.js in tests
- Prefer editing existing files over creating new ones
- When touching animation code, verify the tween group gets `tweenUpdate(timeMs)` called
