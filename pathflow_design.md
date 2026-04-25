# PathFlow — Game Design Document

## 1. Concept

PathFlow is a real-time puzzle game where colored buses move automatically along a fixed path, and the player manipulates the path's tools — switches, lights, portals, signs, barriers — to route each bus to passengers of matching color before they get angry and leave. The buses never stop on their own. The player's only control is the path.

**One-line pitch:** *Mini Metro × Bus Jam — the buses don't wait for you, but the path obeys you.*

## 2. Inspiration and positioning

- **Mini Metro / Mini Motorways** — real-time path management, calm but constantly demanding
- **Bus Jam / Sort Bus** — color-matching pickup mechanics, mass-market casual appeal
- **Loop Hero** — hands-off movement, hands-on environment
- **Mob Control** — continuous flow with player-as-conductor

PathFlow's edge: the **continuous flow** (Mini Metro feel) combined with **color-match pickups** (Bus Jam feel) is a combination nobody is currently shipping on mobile.

## 3. Core gameplay loop

1. Player loads a level. Path layout, queue of buses, and initial passengers are visible.
2. Player presses Start. Buses begin entering at the entrance and move at a constant speed along the path.
3. Buses approach junctions and other tool nodes. The player must have each tool set correctly so each bus is routed toward passengers of its matching color.
4. When a bus passes within pickup range of a matching-color passenger, the passenger is automatically picked up.
5. Each passenger has a patience timer. If patience runs out, they leave angrily. Penalty applied.
6. New passengers spawn during the level at marked spots.
7. The level ends when the bus queue is empty AND all active buses have exited, OR when the time limit is reached.
8. Player is scored on passengers picked up, patience preserved, combos, and bus efficiency.

## 4. Game elements

### 4.1 Buses

| Property | Description |
|---|---|
| `color` | One of the level's defined colors (default palette: red, blue, yellow, green) |
| `capacity` | Maximum passengers it can hold (typically 2–4) |
| `speed` | Pixels per second; constant per level |
| `state` | `queued` → `entrance` → `routing` → `exiting` → `exited` |

**Rules:**
- Buses move automatically and cannot be stopped except by a path tool (red light, active barrier).
- A bus can only pick up passengers of its own color.
- Once a bus is full, it skips remaining passengers and heads to the exit.
- Buses cannot reverse, leave the path, or change color.
- Multiple buses cannot occupy the same path point — they queue up if blocked.

### 4.2 Passengers

| Property | Description |
|---|---|
| `color` | Must match a bus color to be picked up |
| `position` | Fixed pickup spot on the path |
| `patience` | Decreasing timer, visualized as a ring |
| `state` | `waiting` → `picked-up` OR `leaving` |

**Rules:**
- Passengers stand at predefined pickup spots along the path.
- Patience starts full and decreases at a level-defined rate.
- When patience hits 0, the passenger leaves with an angry animation. Score penalty applied.
- After a slot empties (pickup OR leave), the slot enters a respawn cooldown.
- After the cooldown, a new passenger appears at that slot. Color may be fixed or randomized per level config.
- Some levels include "random-spawn" slots that fire passengers at irregular intervals to add chaos.

### 4.3 Path

The path is a **directed graph** of nodes connected by edges.

**Node types:**
- `entrance` — buses spawn here
- `exit` — buses despawn here (level can have multiple)
- `junction` — node with 2+ outgoing edges, controlled by a tool
- `passenger_stop` — fixed pickup spot, has a color
- `waypoint` — plain pass-through, used to shape the path visually
- `portal` — paired teleport endpoints

**Edges:**
- One-way by default (drawn with directional arrows).
- Each edge has a length (computed from waypoints) used for bus travel time.
- Edges may have an attached tool (stop light, barrier).

The path is fixed for the level — designed in the level editor, not modified during play.

### 4.4 Tools (player-interactive elements)

These are the only things the player can interact with during gameplay. Tap to toggle.

#### Switch
- Attached to a junction with **2 outgoing edges**.
- Toggles which edge is "active" (the one buses follow).
- States: `up` / `down` (or `left` / `right`).
- Visual: a small lever with two positions.

#### Stop light
- Attached to an edge.
- States: `green` (buses pass) / `red` (buses block).
- Buses arriving at a red light queue up behind it.
- Visual: traffic light icon with a glowing color.

#### Direction sign
- Attached to a junction with **3+ outgoing edges**.
- Tap rotates through directions in order.
- States: `0` / `1` / `2` / ...
- Visual: rotating arrow.

#### Portal pair
- Two linked nodes anywhere on the path.
- States: `inactive` / `active`.
- When active, a bus entering portal A is teleported instantly to portal B (one-way) or freely between (two-way; level-defined).
- Visual: matched-color glowing rings.

#### Barrier
- Attached to an edge.
- States: `down` (bus passes) / `up` (bus blocked).
- Functionally similar to a stop light but visually different — used for "force a reroute" scenarios.
- Visual: physical gate or wall.

#### Speed booster (advanced)
- Attached to an edge zone.
- States: `off` / `on`.
- When on, buses passing through gain a temporary speed boost.

#### Slow zone (advanced)
- Inverse of booster.

#### Magnet (advanced)
- Attached to a passenger stop.
- When active, increases pickup radius for that stop.

### 4.5 Tool layout principles

- Every junction must have a tool, otherwise the routing is undefined.
- Tools should be visually distinct and tap-friendly (≥40px target on mobile).
- A level should not require more than ~5 tool toggles per minute on average — overwhelming the player kills casual feel.
- Tool state changes are instant (no cooldown), but the bus already past a junction can't be retroactively rerouted.

## 5. Mechanics

### 5.1 Bus movement
- Each frame, every active bus advances by `speed × dt` pixels along its current edge.
- When a bus reaches an edge endpoint, it transitions to the next edge based on the tool state at that junction (or the only outgoing edge if the node has no tool).
- If the next edge is blocked (red light, active barrier), the bus stops at the junction. Other buses queue behind it.

### 5.2 Pickup
- Each frame, for each active bus and each waiting passenger:
  - If `bus.color == passenger.color` AND `bus.passengers < bus.capacity` AND `distance(bus, passenger) < pickup_radius`:
    - Passenger is picked up. Animation. Score event fires.
- Pickup radius is typically 25–35 pixels.

### 5.3 Patience
- Each waiting passenger's patience decreases by `dt` seconds per second.
- At `patience = 0.6 × max`, the patience ring turns yellow.
- At `patience = 0.3 × max`, it turns red.
- At `patience = 0`, the passenger leaves angrily. Slot enters respawn cooldown.

### 5.4 Respawn
- After a slot empties, it enters cooldown of `respawnDelay` seconds.
- After cooldown, a new passenger appears with full patience.
- Color is fixed per slot by default; some levels can randomize.

### 5.5 Combo
- Pickups within a `comboWindow` (e.g. 1.5 sec) of each other chain into a combo.
- Each combo step gives a bonus multiplier on subsequent pickups.
- Combo resets if no pickup for the window duration or if a passenger leaves angry.

### 5.6 End-of-level
- Triggered when the bus queue is empty AND no active buses remain AND no passengers can still be served.
- OR when the time limit elapses.
- Final score calculated with end-of-level multipliers (e.g. % of passengers served).

## 6. Player input

| Action | Effect |
|---|---|
| Tap a tool | Toggle its state |
| Tap Start | Begin the level |
| Tap Pause | Pause time and bus movement |
| Tap Restart | Reset the level |

That's it. **One-tap-only design.** No drag, no aim, no precision — fully accessible on any phone.

## 7. Scoring

Default scoring (each can be overridden per level):

| Event | Points |
|---|---|
| Passenger picked up | +10 |
| Combo bonus per chain step | +3 × chain depth |
| Passenger leaves angry | −5 |
| Bus exits with full capacity | +5 |
| Bus exits empty | −2 |
| Time bonus per second remaining | +1 |
| End-of-level "served %" multiplier | up to ×2 |

## 8. Win and lose conditions

### Win (any of, level-defined)
- Score ≥ threshold.
- Served-percentage ≥ threshold (e.g. 80% of all passengers picked up).
- All bus queue served with ≤ N angry passengers.

### Lose (any of, level-defined)
- Time runs out and score < threshold.
- Angry-passenger count exceeds limit.
- Deadlock detected (all buses jammed indefinitely).

## 9. Difficulty levers

These are the dials a level designer (or the AI generator) tunes:

| Lever | Easy | Hard |
|---|---|---|
| Bus speed | 60 px/s | 120 px/s |
| Spawn interval | 4–5 sec | 1–2 sec |
| Patience duration | 25 sec | 8 sec |
| Number of colors | 2 | 4–5 |
| Number of junctions | 1 | 4+ |
| Tool complexity | 2-state switches | 3-way signs, portals |
| Random passenger spawns | None | Frequent |
| Bus capacity | 4 | 1–2 |
| Queue length / time limit | Generous | Tight |
| Random color in respawn | Off | On |

## 10. Level data format (JSON schema)

This is the canonical level format the engine reads and the level editor writes.

```json
{
  "id": "level_001",
  "name": "First Steps",
  "difficulty": 1,
  "duration": 90,
  "viewport": { "width": 700, "height": 400 },

  "nodes": [
    { "id": "entrance", "type": "entrance", "x": 50, "y": 200 },
    { "id": "j1", "type": "junction", "x": 200, "y": 200, "tool": "s1" },
    { "id": "stop_b1", "type": "passenger_stop", "x": 340, "y": 110, "color": "blue", "patience": 18, "respawnDelay": 6 },
    { "id": "stop_b2", "type": "passenger_stop", "x": 510, "y": 110, "color": "blue", "patience": 18, "respawnDelay": 6 },
    { "id": "stop_r1", "type": "passenger_stop", "x": 340, "y": 290, "color": "red", "patience": 18, "respawnDelay": 6 },
    { "id": "stop_r2", "type": "passenger_stop", "x": 510, "y": 290, "color": "red", "patience": 18, "respawnDelay": 6 },
    { "id": "exit", "type": "exit", "x": 640, "y": 200 }
  ],

  "edges": [
    { "id": "e1", "from": "entrance", "to": "j1", "waypoints": [] },
    { "id": "e2", "from": "j1", "to": "stop_b1", "waypoints": [{ "x": 240, "y": 110 }], "switch": "s1", "switchValue": "up" },
    { "id": "e3", "from": "stop_b1", "to": "stop_b2", "waypoints": [] },
    { "id": "e4", "from": "stop_b2", "to": "exit", "waypoints": [{ "x": 580, "y": 110 }] },
    { "id": "e5", "from": "j1", "to": "stop_r1", "waypoints": [{ "x": 240, "y": 290 }], "switch": "s1", "switchValue": "down" },
    { "id": "e6", "from": "stop_r1", "to": "stop_r2", "waypoints": [] },
    { "id": "e7", "from": "stop_r2", "to": "exit", "waypoints": [{ "x": 580, "y": 290 }] }
  ],

  "tools": [
    {
      "id": "s1",
      "type": "switch",
      "states": ["up", "down"],
      "initialState": "up",
      "position": { "x": 200, "y": 230 }
    }
  ],

  "buses": {
    "speed": 80,
    "spawnInterval": 3.5,
    "capacity": 2,
    "queue": ["blue", "red", "blue", "blue", "red", "red", "blue", "red"]
  },

  "scoring": {
    "pickup": 10,
    "comboBonus": 3,
    "angryLeave": -5,
    "busExitFull": 5,
    "busExitEmpty": -2
  },

  "winCondition": {
    "minScore": 60,
    "minServedPct": 0.7,
    "maxAngry": 3
  }
}
```

### Schema notes
- Coordinate system origin is top-left, pixel-based.
- `waypoints` are intermediate bend points between two endpoints, drawn as straight segments.
- A junction node references its controlling tool by ID.
- Each outgoing edge from a junction declares which `switchValue` activates it.
- `tools` array stores the tool's interactive position (where the player taps).

## 11. Sample level concepts

### Level 1 — "First Steps" (tutorial)
- Layout: one entrance, one junction with switch, two parallel paths, one exit.
- Colors: blue and red.
- 4 passengers (2 of each color), 8-bus mixed queue.
- Goal: route each bus correctly. Tutorial-grade timing.

### Level 2 — "Three Lanes"
- 3-way junction with direction sign. 3 colors.
- Tighter timing.

### Level 3 — "The Loop"
- Path includes a return loop after the final passenger spot. If a bus misses pickups, the player can route it back around for another chance — at the cost of time.

### Level 4 — "Hold the Light"
- Two parallel paths converge at a single exit. Stop light on each path lets the player meter traffic so a bus doesn't block another.

### Level 5 — "Portal Day"
- Distant pickup spots only reachable via a portal pair the player toggles on/off.

### Level 6 — "Rush Hour"
- 4 colors, 3 junctions, frequent random passenger spawns. Stress test.

### Level 7 — "Express Lane"
- Speed booster on one path. Player chooses speed vs accuracy trade.

### Level 8 — "Crossroads"
- Two entrances, two exits, four-way junction. Buses from both sides need routing.

## 12. AI integration

The LLM does NOT appear during gameplay. Reading text mid-level kills casual feel.

**Where Claude lives in PathFlow:**

1. **Level generator.** Given a difficulty target and player history, Claude emits a level JSON conforming to section 10's schema. One API call per level.
2. **Daily themed packs.** Claude generates 3–5 levels per day with a unifying visual theme ("rush hour", "beach day", "neon city"). Visual theme drives Scenario asset prompts.
3. **Adaptive difficulty.** Claude reads the player's last 5 levels (clear time, score, angry-passenger rate) and tunes the next level's difficulty levers.
4. **Failure recovery.** If a player fails a level twice, Claude generates a slightly easier variant of the same layout — same shape, looser timing.

The pitch: **the AI is the level designer, working invisibly between sessions.** The player sees fresh, well-tuned levels every day without the studio shipping content updates. That's hybrid-casual retention math.

## 13. Visual style

- Top-down view, slightly tilted (axonometric) for depth.
- Bright, saturated colors with clean cartoon shapes.
- Roads in dark gray with white dashed centerlines.
- Buses as rounded rectangles, 32×20 base.
- Passengers as small stick figures or colored circles with cute faces.
- Patience visualized as a circular ring around each passenger that drains and changes color.
- Tools have clear state-aware visuals (arrow direction, light color, portal glow).
- HUD: minimal. Score top-left, queue preview top-center, time top-right.

## 14. Audio

- Ambient road hum during play
- Pickup chime (rising tone)
- Angry leave sound (descending tone)
- Tool toggle click
- Combo escalation chimes

## 15. Glossary

- **Path** — the directed road graph forming the level
- **Bus** — a colored vehicle moving along the path
- **Passenger** — a colored character at a fixed stop
- **Stop** — a node where passengers spawn and can be picked up
- **Junction** — a node with 2+ outgoing edges, controlled by a tool
- **Tool** — interactive element the player toggles (switch, light, portal, etc.)
- **Patience** — countdown timer per passenger
- **Combo** — chain of pickups in a short window
- **Queue** — ordered list of buses waiting to spawn at the entrance
- **Wave** — batch of passengers spawning together
- **Respawn** — passenger reappearing at a slot after cooldown

## 16. Open design questions

These need playtesting to lock in:

1. Should buses queue politely behind blocked buses, or do they pile up forming a visual jam?
2. Should missed-pickup passengers stay forever (with infinite patience) on early levels, or always have patience?
3. Should the player be able to re-route a bus already past the junction (maybe with a paid power-up)?
4. Is there a "cancel" power-up that despawns a bus at any time? (Useful when player misroutes badly.)
5. Should combos require *consecutive* pickups, or any pickups within the time window?
6. Does color count or shape count? (Some players are color-blind — adding a shape per color helps accessibility.)

## 17. Hackathon scope notes

For the 30-hour hackathon build, ship:

- **Must:** core mechanic (continuous flow + switch routing + pickup + patience), 3 hand-built levels, basic juice
- **Should:** Claude-generated level pipeline (even if just one demo level)
- **Nice:** themed visuals, daily challenge, score sharing
- **Cut if behind:** portals, advanced tools, combo system, audio polish

The simulation embedded in the chat alongside this doc demonstrates the must-have layer. Use it as the visual reference when building the editor.
