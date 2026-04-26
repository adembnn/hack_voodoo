import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

const MODEL_KEYS = [
  "bus_basic",
  "bus_double",
  "bus_articulated",
  "passenger_a",
  "passenger_b",
  "stop_basic",
  "stop_premium",
  "tool_switch",
  "tool_direction",
  "direction_sign",
  "tool_portal",
  "tool_barrier",
  "tool_speedzone",
  "tool_magnet",
  "tool_hole",
  "fx_burst",
  "env_tile_grass",
  "env_tile_road",
  "env_tree",
  "env_building_a",
] as const;

export type ModelKey = (typeof MODEL_KEYS)[number];

export class AssetLoader {
  private models = new Map<ModelKey, THREE.Group>();
  private gltfLoader = new GLTFLoader();

  async preload(onProgress?: (p: number) => void): Promise<void> {
    let done = 0;
    const total = MODEL_KEYS.length;
    for (const key of MODEL_KEYS) {
      try {
        const path = key === "tool_barrier" ? `./models/barreer.glb`
          : (key === "passenger_a" || key === "passenger_b") ? `./models/stickmen.glb`
          : key === "env_tree" ? `./models/tree.glb`
          : `./models/${key}.glb`;
        const gltf = await this.tryLoad(path);
        this.models.set(key, gltf.scene);
      } catch {
        // No-op: fallback primitives are generated lazily on first use.
      }
      done++;
      onProgress?.(done / total);
    }
  }

  private tryLoad(url: string): Promise<GLTF> {
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (g) => resolve(g),
        undefined,
        (err) => reject(err),
      );
    });
  }

  has(key: ModelKey): boolean { return this.models.has(key); }

  get(key: ModelKey): THREE.Object3D {
    const m = this.models.get(key);
    if (m) return cloneScene(m);
    return makeFallback(key);
  }
}

function cloneScene(src: THREE.Group): THREE.Object3D {
  const cloned = src.clone(true);
  cloned.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (Array.isArray(o.material)) {
        o.material = o.material.map((m) => toToon(m.clone()));
      } else if (o.material) {
        o.material = toToon((o.material as THREE.Material).clone());
      }
    }
  });
  return cloned;
}

// Shared 3-step gradient ramp — gives MeshToonMaterial pronounced
// cartoon banding rather than the default soft 2-step ramp.
let TOON_RAMP: THREE.DataTexture | null = null;
function getToonRamp(): THREE.DataTexture {
  if (TOON_RAMP) return TOON_RAMP;
  // 3 stops: shadow / mid / lit. RGBA format for r137+ compatibility.
  const data = new Uint8Array([
    80, 80, 80, 255,
    175, 175, 175, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  TOON_RAMP = tex;
  return tex;
}

// Convert any Standard / Physical / Phong / Lambert material into a
// MeshToonMaterial preserving color, map, transparency, name & emissive
// info. This kills all specular highlights and gives a strong cartoon read.
function toToon(mat: THREE.Material): THREE.Material {
  const m = mat as unknown as {
    color?: THREE.Color;
    map?: THREE.Texture | null;
    normalMap?: THREE.Texture | null;
    transparent?: boolean;
    opacity?: number;
    alphaTest?: number;
    side?: THREE.Side;
    vertexColors?: boolean;
    emissive?: THREE.Color;
    emissiveMap?: THREE.Texture | null;
    emissiveIntensity?: number;
    name?: string;
    isMeshStandardMaterial?: boolean;
    isMeshPhysicalMaterial?: boolean;
    isMeshPhongMaterial?: boolean;
    isMeshLambertMaterial?: boolean;
    isMeshToonMaterial?: boolean;
  };
  if (m.isMeshToonMaterial) {
    if (!(mat as THREE.MeshToonMaterial).gradientMap) {
      (mat as THREE.MeshToonMaterial).gradientMap = getToonRamp();
      mat.needsUpdate = true;
    }
    return mat;
  }
  const shouldConvert = m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.isMeshPhongMaterial || m.isMeshLambertMaterial;
  if (!shouldConvert) return mat;
  const toon = new THREE.MeshToonMaterial({
    color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
    map: m.map ?? null,
    normalMap: m.normalMap ?? null,
    transparent: m.transparent ?? false,
    opacity: m.opacity ?? 1,
    alphaTest: m.alphaTest ?? 0,
    side: m.side ?? THREE.FrontSide,
    vertexColors: m.vertexColors ?? false,
    emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: m.emissiveMap ?? null,
    emissiveIntensity: m.emissiveIntensity ?? 1,
    gradientMap: getToonRamp(),
  });
  toon.name = m.name ?? "";
  mat.dispose();
  return toon;
}

function tintedMat(color: number) {
  return new THREE.MeshToonMaterial({ color });
}

function makeFallback(key: ModelKey): THREE.Object3D {
  const group = new THREE.Group();
  group.name = `fallback_${key}`;

  if (key === "bus_basic" || key === "bus_double" || key === "bus_articulated") {
    const w = key === "bus_articulated" ? 1.6 : key === "bus_double" ? 1.0 : 0.9;
    const h = key === "bus_double" ? 0.7 : 0.45;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.55), tintedMat(0xffffff));
    body.material.name = "BodyColor";
    body.position.y = h / 2 + 0.05;
    body.castShadow = true;
    group.add(body);
    const win = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.75, h * 0.4, 0.57),
      new THREE.MeshToonMaterial({ color: 0x223344 }),
    );
    win.position.y = h * 0.65;
    group.add(win);
    return group;
  }

  if (key === "passenger_a" || key === "passenger_b") {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 8), tintedMat(0xffffff));
    body.material.name = "BodyColor";
    body.position.y = 0.18;
    body.castShadow = true;
    group.add(body);
    return group;
  }

  if (key === "stop_basic" || key === "stop_premium") {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.08, 16), tintedMat(0xeeeeee));
    base.receiveShadow = true;
    group.add(base);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.7, 8), tintedMat(0xcccccc));
    post.position.y = 0.4;
    group.add(post);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.25, 0.05), tintedMat(0xff5b6e));
    sign.material.name = "BodyColor";
    sign.position.y = 0.78;
    group.add(sign);
    return group;
  }

  if (key === "tool_switch") {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.4), tintedMat(0x444466));
    group.add(base);
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.4, 0.08), tintedMat(0xff5b6e));
    lever.material.name = "BodyColor";
    lever.position.y = 0.25;
    group.add(lever);
    return group;
  }

  if (key === "tool_direction") {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.8, 8), tintedMat(0x222222));
    post.position.y = 0.4;
    group.add(post);
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.3, 4), tintedMat(0x46d2ff));
    arrow.material.name = "BodyColor";
    arrow.rotation.z = -Math.PI / 2;
    arrow.position.set(0.2, 0.85, 0);
    group.add(arrow);
    return group;
  }

  if (key === "tool_portal") {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.06, 8, 24), tintedMat(0xb586ff));
    ring.material.name = "BodyColor";
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.4;
    group.add(ring);
    return group;
  }

  if (key === "tool_barrier") {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.08), tintedMat(0xff3c47));
    bar.material.name = "BodyColor";
    bar.position.y = 0.5;
    group.add(bar);
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.08), tintedMat(0xffffff));
    a.position.set(-0.45, 0.25, 0);
    group.add(a);
    return group;
  }

  if (key === "tool_speedzone") {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.6), tintedMat(0x74e07c));
    pad.material.name = "BodyColor";
    pad.position.y = 0.02;
    group.add(pad);
    return group;
  }

  if (key === "tool_magnet") {
    const u = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.07, 6, 16, Math.PI), tintedMat(0xff5b6e));
    u.material.name = "BodyColor";
    u.position.y = 0.3;
    group.add(u);
    return group;
  }

  if (key === "tool_hole") {
    const pit = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 0.1, 18), tintedMat(0x111122));
    pit.position.y = 0.05;
    group.add(pit);
    return group;
  }

  if (key === "fx_burst") {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), tintedMat(0xffffff));
    m.material.name = "BodyColor";
    group.add(m);
    return group;
  }

  if (key === "env_tile_grass") {
    const t = new THREE.Mesh(new THREE.BoxGeometry(1, 0.05, 1), tintedMat(0x6fcc7a));
    t.receiveShadow = true;
    group.add(t);
    return group;
  }

  if (key === "env_tile_road") {
    const t = new THREE.Mesh(new THREE.BoxGeometry(1, 0.04, 1), tintedMat(0x44475a));
    t.receiveShadow = true;
    group.add(t);
    return group;
  }

  if (key === "env_tree") {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.4, 6), tintedMat(0x6b4023));
    trunk.position.y = 0.2;
    group.add(trunk);
    const leaves = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), tintedMat(0x55b069));
    leaves.position.y = 0.55;
    leaves.castShadow = true;
    group.add(leaves);
    return group;
  }

  if (key === "env_building_a") {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.7), tintedMat(0xddc8a8));
    b.position.y = 0.45;
    b.castShadow = true;
    group.add(b);
    return group;
  }

  return group;
}

export function tintBodyColor(obj: THREE.Object3D, hex: number) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (m.name === "Body") {
          const mat = m as THREE.MeshStandardMaterial;
          mat.map = null;
          mat.color.setHex(hex);
          mat.needsUpdate = true;
        }
      }
    }
  });
}
