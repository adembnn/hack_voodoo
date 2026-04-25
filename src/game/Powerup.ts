import type { Bus } from "./Bus";

export type PowerupKey = "slowDown" | "speedUp" | "peopleMover";

export interface PowerupDef {
  key: PowerupKey;
  label: string;
  duration: number;
  apply: (buses: Bus[]) => void;
  revert: (buses: Bus[]) => void;
}

export const POWERUPS: Record<PowerupKey, PowerupDef> = {
  slowDown: {
    key: "slowDown",
    label: "SLOW",
    duration: 4,
    apply: (buses) => buses.forEach((b) => b.setSpeed(0.45)),
    revert: (buses) => buses.forEach((b) => b.setSpeed(1)),
  },
  speedUp: {
    key: "speedUp",
    label: "FAST",
    duration: 3,
    apply: (buses) => buses.forEach((b) => b.setSpeed(1.7)),
    revert: (buses) => buses.forEach((b) => b.setSpeed(1)),
  },
  peopleMover: {
    key: "peopleMover",
    label: "MOVE",
    duration: 0.1,
    apply: () => {},
    revert: () => {},
  },
};

export interface ActivePowerup {
  def: PowerupDef;
  remaining: number;
}

export class PowerupBag {
  counts: Record<PowerupKey, number> = { slowDown: 1, speedUp: 1, peopleMover: 1 };
  active: ActivePowerup[] = [];

  trigger(key: PowerupKey, buses: Bus[]): boolean {
    if ((this.counts[key] ?? 0) <= 0) return false;
    this.counts[key]--;
    const def = POWERUPS[key];
    def.apply(buses);
    this.active.push({ def, remaining: def.duration });
    return true;
  }

  update(dt: number, buses: Bus[]) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.remaining -= dt;
      if (p.remaining <= 0) {
        p.def.revert(buses);
        this.active.splice(i, 1);
      }
    }
  }
}
