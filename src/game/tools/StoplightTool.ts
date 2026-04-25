import * as THREE from "three";
import type { AssetLoader } from "../../assets/AssetLoader";
import type { Bus } from "../Bus";
import type { Tool } from "./Tool";
import type { ToolDef } from "../types";

export class StoplightTool implements Tool {
  def: ToolDef;
  obj: THREE.Object3D;
  isRed = true;
  private buses = new Set<Bus>();

  constructor(def: ToolDef, assets: AssetLoader, parent: THREE.Object3D, pos: THREE.Vector3) {
    this.def = def;
    this.obj = assets.get("tool_stoplight");
    this.obj.position.copy(pos);
    parent.add(this.obj);
    this.applyVisual();
  }

  toggle() {
    this.isRed = !this.isRed;
    this.applyVisual();
    if (!this.isRed) {
      for (const b of this.buses) b.setSpeed(1);
    } else {
      for (const b of this.buses) b.setSpeed(0);
    }
  }

  private applyVisual() {
    const lamp = this.obj.children.find((c) => (c as THREE.Mesh).material && ((c as THREE.Mesh).material as THREE.Material).name === "BodyColor") as THREE.Mesh | undefined;
    if (lamp) {
      const m = lamp.material as THREE.MeshStandardMaterial;
      m.color.setHex(this.isRed ? 0xff3c47 : 0x74e07c);
    }
  }

  onBusEnterEdge(bus: Bus) {
    if (this.def.edgeId !== bus.edgeId) return;
    if (this.isRed) {
      bus.setSpeed(0);
      this.buses.add(bus);
    }
  }

  onBusReachNode(bus: Bus) {
    this.buses.delete(bus);
    bus.setSpeed(1);
  }

  destroy() { this.obj.parent?.remove(this.obj); }
}
