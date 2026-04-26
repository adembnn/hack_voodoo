import * as THREE from "three";

const HITBOX_GEO = new THREE.BoxGeometry(1.2, 1.8, 1.2);
const HITBOX_MAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });

export function attachHitbox(obj: THREE.Object3D, toolId: string): THREE.Mesh {
  const hit = new THREE.Mesh(HITBOX_GEO, HITBOX_MAT);
  hit.position.y = 0.6;
  hit.userData.toolId = toolId;
  hit.userData.isHitbox = true;
  hit.renderOrder = -1;
  obj.add(hit);

  return hit;
}
