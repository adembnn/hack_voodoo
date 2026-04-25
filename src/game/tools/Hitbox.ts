import * as THREE from "three";

const HITBOX_GEO = new THREE.BoxGeometry(2.2, 2.2, 2.2);
const HITBOX_MAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });

export function attachHitbox(obj: THREE.Object3D, toolId: string): THREE.Mesh {
  const hit = new THREE.Mesh(HITBOX_GEO, HITBOX_MAT);
  hit.position.y = 0.6;
  hit.userData.toolId = toolId;
  hit.userData.isHitbox = true;
  hit.renderOrder = -1;
  obj.add(hit);

  const padGeo = new THREE.RingGeometry(0.7, 0.95, 32);
  const padMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  const pad = new THREE.Mesh(padGeo, padMat);
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = 0.07;
  pad.userData.toolId = toolId;
  pad.userData.isClickPad = true;
  obj.add(pad);

  return hit;
}
