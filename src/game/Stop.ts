import * as THREE from "three";
import { tintBodyColor } from "../assets/AssetLoader";
import type { AssetLoader } from "../assets/AssetLoader";
import type { ColorKey } from "./types";
import { COLOR_HEX } from "./types";

export class Stop {
  readonly nodeId: string;
  passengers: ColorKey[];
  obj: THREE.Object3D;
  passengerObjs: THREE.Object3D[] = [];

  constructor(nodeId: string, pos: THREE.Vector3, passengers: ColorKey[], assets: AssetLoader, parent: THREE.Object3D) {
    this.nodeId = nodeId;
    this.passengers = [...passengers];
    this.obj = assets.get("stop_basic");
    this.obj.position.copy(pos);
    parent.add(this.obj);
    this.rebuildPassengers(assets);
  }

  rebuildPassengers(assets: AssetLoader) {
    for (const p of this.passengerObjs) p.parent?.remove(p);
    this.passengerObjs = [];
    this.passengers.forEach((c, i) => {
      const p = assets.get("passenger_a");
      tintBodyColor(p, COLOR_HEX[c]);
      const angle = (i / 6) * Math.PI * 2;
      p.position.copy(this.obj.position);
      p.position.x += Math.cos(angle) * 0.55;
      p.position.z += Math.sin(angle) * 0.55;
      p.position.y = 0.05;
      this.obj.parent?.add(p);
      this.passengerObjs.push(p);
    });
  }

  takeColor(color: ColorKey, assets: AssetLoader): boolean {
    const idx = this.passengers.indexOf(color);
    if (idx < 0) return false;
    this.passengers.splice(idx, 1);
    this.rebuildPassengers(assets);
    return true;
  }
}
