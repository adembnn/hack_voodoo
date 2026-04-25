# GameTheWorldVoodoo — PathFlow

VoodooHack 2026 entry. **PathFlow**: a real-time bus-routing puzzle game. Mini Metro × Bus Jam.

## Where to start

1. **[`DEVELOPER_BRIEF.md`](./DEVELOPER_BRIEF.md)** — implementation plan, stack, architecture, asset spec, deliverable priorities. Read first.
2. **[`pathflow_design.md`](./pathflow_design.md)** — game design doc: rules, mechanics, JSON level schema. Source of truth for gameplay.

## Working on this repo

Branch off `main`, follow the priority list at the bottom of `DEVELOPER_BRIEF.md`, push often.

```bash
git checkout -b dev/<your-name>
# scaffold and build per DEVELOPER_BRIEF.md
git push -u origin dev/<your-name>
```

Stack: **Three.js + TypeScript + Vite**. Browser-playable, mobile-friendly stretch.
