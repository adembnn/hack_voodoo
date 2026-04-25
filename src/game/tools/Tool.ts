import * as THREE from "three";

export interface Tool {
  def: import("../types").ToolDef;
  obj: THREE.Object3D;
  toggle?(): void;
  preferredEdge?(): string | undefined;
  isBlocked?(): boolean;
  update?(dt: number): void;
  destroy(): void;
}
