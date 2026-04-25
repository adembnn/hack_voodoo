import * as THREE from "three";

export function setupToonLighting(scene: THREE.Scene): { sun: THREE.DirectionalLight; ambient: THREE.AmbientLight } {
  const ambient = new THREE.AmbientLight(0xffffff, 0.55);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xffffff, 1.0);
  sun.position.set(6, 10, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -10;
  sun.shadow.camera.right = 10;
  sun.shadow.camera.top = 10;
  sun.shadow.camera.bottom = -10;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 30;
  scene.add(sun);

  const fill = new THREE.HemisphereLight(0xffeec8, 0x404060, 0.4);
  scene.add(fill);

  return { sun, ambient };
}
