import type { Bus } from "./Bus";

export type PowerupKey = "slowDown" | "speedUp" | "peopleMover";

export interface PowerupDef {
  key: PowerupKey;
  label: string;
  duration: number;
}

export const POWERUPS: Record<PowerupKey, PowerupDef> = {
  slowDown: { key: "slowDown", label: "SLOW", duration: 4 },
  speedUp:  { key: "speedUp",  label: "FAST", duration: 3 },
  peopleMover: { key: "peopleMover", label: "SWAP", duration: 0 },
};

export interface ActivePowerup {
  def: PowerupDef;
  remaining: number;
  apply: (buses: Bus[]) => void;
  revert: (buses: Bus[]) => void;
}

export class PowerupBag {
  counts: Record<PowerupKey, number> = { slowDown: 2, speedUp: 2, peopleMover: 2 };
  active: ActivePowerup[] = [];

  has(key: PowerupKey): boolean { return (this.counts[key] ?? 0) > 0; }

  consume(key: PowerupKey) {
    if (this.counts[key] > 0) this.counts[key]--;
  }

  trigger(key: PowerupKey, buses: Bus[]): boolean {
    if (!this.has(key)) return false;
    if (key === "peopleMover") return false;
    this.consume(key);
    const def = POWERUPS[key];
    const apply = key === "slowDown"
      ? (b: Bus[]) => b.forEach((x) => x.setSpeed(0.45))
      : (b: Bus[]) => b.forEach((x) => x.setSpeed(1.7));
    const revert = (b: Bus[]) => b.forEach((x) => x.setSpeed(1));
    apply(buses);
    this.active.push({ def, remaining: def.duration, apply, revert });
    return true;
  }

  update(dt: number, buses: Bus[]) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.remaining -= dt;
      if (p.remaining <= 0) {
        p.revert(buses);
        this.active.splice(i, 1);
      }
    }
  }
}
