import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { heightAt } from './terrain.js';
import {
  TORII,
  BASIN,
  LANTERNS,
  SANZON,
  REAR_STONE,
  PATH_NODES,
  pathPoint
} from './sitePlan.js';

/**
 * Japanese garden dressing from the φ / zen site plan:
 * sandō gravel → torii threshold → clearing → creek ford.
 */

export function makeTorii() {
  const g = new THREE.Group();
  g.name = 'torii';
  const wood = new THREE.MeshStandardMaterial({ color: 0x8b1a1a, roughness: 0.72, metalness: 0.05 });
  const black = new THREE.MeshStandardMaterial({ color: 0x1a1210, roughness: 0.85 });
  const post = new THREE.CylinderGeometry(0.12, 0.14, 3.2, 10);
  const pL = new THREE.Mesh(post, wood);
  const pR = new THREE.Mesh(post, wood);
  pL.position.set(-1.15, 1.6, 0);
  pR.position.set(1.15, 1.6, 0);
  const kasagi = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 0.28), black);
  kasagi.position.set(0, 3.15, 0);
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.12, 0.18), wood);
  nuki.position.set(0, 2.55, 0);
  const shimaki = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.1, 0.22), wood);
  shimaki.position.set(0, 2.85, 0);
  for (const m of [pL, pR, kasagi, nuki, shimaki]) {
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

export function makeBasin() {
  const g = new THREE.Group();
  g.name = 'tsukubai';
  const stone = new THREE.MeshStandardMaterial({ color: 0x5c5852, roughness: 0.95 });
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.35, 12), stone);
  bowl.position.y = 0.2;
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(0.28, 16),
    new THREE.MeshStandardMaterial({
      color: 0x3a6a72,
      roughness: 0.15,
      metalness: 0.2,
      transparent: true,
      opacity: 0.75
    })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.36;
  const bamboo = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.035, 0.7, 6),
    new THREE.MeshStandardMaterial({ color: 0x6b8f3a, roughness: 0.7 })
  );
  bamboo.position.set(0.35, 0.45, 0.1);
  bamboo.rotation.z = 0.9;
  for (const m of [bowl, water, bamboo]) {
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

export function makeBoulder(seed) {
  const geo = new THREE.IcosahedronGeometry(0.55 + (seed % 5) * 0.08, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = Math.sin(x * 7 + seed) * Math.cos(z * 5 + seed * 0.3) * 0.08;
    pos.setXYZ(i, x * (1 + n), y * (0.55 + 0.2 * Math.abs(n)), z * (1 + n));
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setHSL(0.08, 0.08, 0.28 + (seed % 7) * 0.03),
    roughness: 0.94,
    metalness: 0.02
  });
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function placeOnGround(obj, x, z, yaw = 0, yOff = 0) {
  const y = heightAt(x, z);
  obj.position.set(x, y + yOff, z);
  obj.rotation.set(0, yaw, 0);
  obj.userData.ground = { x, z, yOff };
}

function placeSanzon(group, spec) {
  const offsets = [
    [0, 0],
    [0.85, 0.35],
    [-0.55, 0.7]
  ];
  for (let i = 0; i < 3; i++) {
    const [ox, oz] = offsets[i];
    const rx = spec.cx + Math.cos(spec.yaw) * ox - Math.sin(spec.yaw) * oz;
    const rz = spec.cz + Math.sin(spec.yaw) * ox + Math.cos(spec.yaw) * oz;
    const b = makeBoulder(spec.seeds[i]);
    placeOnGround(b, rx, rz, spec.yaw + i * 0.4, -0.04);
    b.scale.setScalar(spec.scales[i]);
    group.add(b);
  }
}

/** Continuous gravel ribbon along the sandō (fills between stepping stones). */
function makeGravelRibbon(group, mat) {
  const segs = 48;
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const [x, z] = pathPoint(t);
    // Slight weave so it reads as raked gravel, not a laser line
    const weave = Math.sin(t * Math.PI * 5.2) * 0.12;
    const dx = Math.cos(t * 6.1) * weave;
    const dz = Math.sin(t * 4.7) * weave;
    const w = 0.55 + 0.25 * Math.sin(t * Math.PI);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.55, w * 0.6, 0.03, 7), mat);
    placeOnGround(disc, x + dx, z + dz, t * 2.1, 0.008);
    disc.receiveShadow = true;
    disc.castShadow = false;
    group.add(disc);
  }
}

/**
 * @param {{ csm?: { setupMaterial: Function } }} [opts]
 */
export async function createGardenProps(opts = {}) {
  const group = new THREE.Group();
  group.name = 'gardenProps';

  const torii = makeTorii();
  placeOnGround(torii, TORII.x, TORII.z, TORII.yaw, 0);
  group.add(torii);

  const basin = makeBasin();
  placeOnGround(basin, BASIN.x, BASIN.z, BASIN.yaw, 0);
  group.add(basin);

  for (const s of SANZON) placeSanzon(group, s);

  const rear = makeBoulder(71);
  placeOnGround(rear, REAR_STONE.x, REAR_STONE.z, REAR_STONE.yaw, -0.05);
  rear.scale.setScalar(REAR_STONE.scale);
  group.add(rear);

  const gravelMat = new THREE.MeshStandardMaterial({ color: 0xb8b09a, roughness: 0.98 });
  const gravelMatSoft = new THREE.MeshStandardMaterial({ color: 0xc4bba6, roughness: 0.99 });
  makeGravelRibbon(group, gravelMatSoft);

  // Larger stepping stones on the φ path nodes
  for (let i = 0; i < PATH_NODES.length; i++) {
    const [x, z] = PATH_NODES[i];
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4 + (i % 3) * 0.07, 0.46 + (i % 3) * 0.05, 0.045, 8),
      gravelMat
    );
    placeOnGround(disc, x, z, i * 0.37, 0.018);
    disc.receiveShadow = true;
    group.add(disc);
  }

  try {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync('/props/stone-lantern.glb');
    const lantern = gltf.scene;
    lantern.name = 'stoneLantern';
    lantern.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
        if (opts.csm && c.material) opts.csm.setupMaterial(c.material);
      }
    });
    const L0 = LANTERNS[0];
    placeOnGround(lantern, L0.x, L0.z, L0.yaw, 0);
    lantern.scale.setScalar(L0.scale);
    group.add(lantern);

    const lantern2 = lantern.clone(true);
    lantern2.name = 'stoneLantern2';
    const L1 = LANTERNS[1];
    placeOnGround(lantern2, L1.x, L1.z, L1.yaw, 0);
    lantern2.scale.setScalar(L1.scale);
    group.add(lantern2);
  } catch (err) {
    console.warn('[GardenProps] lantern GLB failed, procedural fallback', err);
    const fallback = makeBoulder(99);
    fallback.scale.set(0.5, 1.4, 0.5);
    placeOnGround(fallback, LANTERNS[0].x, LANTERNS[0].z, 0, 0);
    group.add(fallback);
  }

  if (opts.csm) {
    group.traverse((c) => {
      if (c.isMesh && c.material && !c.material.userData?.csmBound) {
        opts.csm.setupMaterial(c.material);
      }
    });
  }

  return {
    group,
    refresh() {
      group.traverse((child) => {
        const g = child.userData?.ground;
        if (!g) return;
        child.position.y = heightAt(g.x, g.z) + (g.yOff ?? 0);
      });
    },
    dispose() {
      group.traverse((c) => {
        if (c.isMesh) {
          c.geometry?.dispose?.();
          if (Array.isArray(c.material)) c.material.forEach((m) => m.dispose?.());
          else c.material?.dispose?.();
        }
      });
    }
  };
}
