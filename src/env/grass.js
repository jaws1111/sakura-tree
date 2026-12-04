import * as THREE from 'three';
import {
  GRASS_HEIGHT_MIN_M,
  GRASS_HEIGHT_MAX_M,
  CROWN_RADIUS_M,
  TRUNK_BASE_RADIUS_M
} from '../units.js';
import { PLAYABLE } from '../budget.js';
import { heightAt, normalAt } from './terrain.js';
import { WIND_GLSL } from './wind.js';
import { ihash, fbm2 } from './noise.js';
import { ATMOS_U } from './sceneUniforms.js';
import { exponentialDensity } from '../optimize/screenSpace.js';

/** Blades per instanced tuft. Each blade is 6 triangles (three segments + pointed tip). */
export const BLADES_PER_TUFT = 9;
export const GRASS_DEFAULT_COUNT = PLAYABLE.grassCount;
/** Characteristic falloff length for the camera-distance density cull (m). */
const DENSITY_LAMBDA_M = 8.5;
/** Tufts are scattered with a Gaussian footprint of this σ around the tree (m). */
const FOOTPRINT_SIGMA_M = 11;
const FOOTPRINT_MAX_R_M = 30;
const MAX_SLOPE_RAD = (38 * Math.PI) / 180;

function rngFrom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One tuft: BLADES_PER_TUFT curved, tapered blades fanning out of a ~6 cm patch. y ∈ [0,1] is scaled by the
 * instance (grass height); x/z are metres.
 */
function createTuftGeometry() {
  const rand = rngFrom(1234);
  const positions = [];
  const normals = [];
  const uvs = [];
  const blade = [];
  const indices = [];
  let v = 0;
  for (let b = 0; b < BLADES_PER_TUFT; b++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * 0.032;
    const rx = Math.cos(ang) * rad;
    const rz = Math.sin(ang) * rad;
    const yaw = ang + (rand() - 0.5) * 1.4; // roughly outward, with scatter
    const hb = 0.55 + rand() * 0.45;
    const lean = 0.35 + rand() * 0.9; // m of tip displacement per unit height
    const hw = 0.0034 + rand() * 0.0022;
    const dx = Math.cos(yaw);
    const dz = Math.sin(yaw);
    // across-blade axis (perpendicular to the lean direction, in the ground plane)
    const ax = -dz;
    const az = dx;
    const id = rand();
    const rows = [
      { t: 0.0, w: 1.0 },
      { t: 0.32, w: 0.88 },
      { t: 0.62, w: 0.62 },
      { t: 1.0, w: 0.0 }
    ];
    const rowStart = v;
    for (const row of rows) {
      const t = row.t;
      const lx = dx * lean * (0.08 * t + 0.12 * t * t);
      const lz = dz * lean * (0.08 * t + 0.12 * t * t);
      const px = rx + lx;
      const pz = rz + lz;
      const py = hb * t;
      const w = hw * row.w;
      const nx = dx;
      const nz = dz;
      if (row.w > 0) {
        positions.push(px - ax * w, py, pz - az * w, px + ax * w, py, pz + az * w);
        normals.push(nx, 0.25, nz, nx, 0.25, nz);
        uvs.push(0, t, 1, t);
        blade.push(id, id);
        v += 2;
      } else {
        positions.push(px, py, pz);
        normals.push(nx, 0.25, nz);
        uvs.push(0.5, t);
        blade.push(id);
        v += 1;
      }
    }
    // three quads (6 tris) from base → mid → upper → tip
    indices.push(
      rowStart,
      rowStart + 1,
      rowStart + 2,
      rowStart + 1,
      rowStart + 3,
      rowStart + 2,
      rowStart + 2,
      rowStart + 3,
      rowStart + 4,
      rowStart + 3,
      rowStart + 5,
      rowStart + 4,
      rowStart + 4,
      rowStart + 5,
      rowStart + 6
    );
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 1));
  geom.setIndex(indices);
  return geom;
}

function createGrassMaterial(shared) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.0,
    side: THREE.DoubleSide
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uHeightScale;
        uniform float uWindAmt;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        attribute float aBlade;
        varying float vT;
        varying float vBlade;
        varying float vAcross;
        varying float vWorldY;
        varying vec3 vWorldPos;
        ${WIND_GLSL}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vT = uv.y;
        vBlade = aBlade;
        vAcross = abs(uv.x - 0.5) * 2.0;
        #if defined( USE_BATCHING )
          mat4 skIM = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
        #elif defined( USE_INSTANCING )
          mat4 skIM = instanceMatrix;
        #else
          mat4 skIM = mat4(1.0);
        #endif
        vec3 skBase = (modelMatrix * skIM * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float skFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, distance(skBase, cameraPosition));
        transformed.y *= uHeightScale;
        transformed *= skFade;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          // world-space wind push (coherent across tufts regardless of their yaw): stronger toward the tip
          vec3 skW = sampleWindGLSL(skBase, uTime);
          float skT = vT * vT;
          float flutter = sin(uTime * (3.1 + vBlade * 2.7) + vBlade * 40.0 + skBase.x * 1.7) * 0.008;
          vec3 push = vec3(skW.x, 0.0, skW.z) * (0.020 + 0.012 * vBlade) * uWindAmt * skT
                    + vec3(flutter, 0.0, flutter * 0.6) * skT * uWindAmt;
          mvPosition.xyz += (viewMatrix * vec4(push * skFade, 0.0)).xyz;
          gl_Position = projectionMatrix * mvPosition;
          vWorldPos = (modelMatrix * skIM * vec4(transformed, 1.0)).xyz + push;
        }`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uKeyDir;
        uniform vec3 uSunLight;
        varying float vT;
        varying float vBlade;
        varying float vAcross;
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          // per-blade tone, root-to-tip gradient, darker midrib, contact shadow at the base
          vec3 tip = diffuseColor.rgb * vec3(1.18, 1.14, 0.82);
          vec3 root = diffuseColor.rgb * vec3(0.38, 0.52, 0.32);
          vec3 c = mix(root, tip, smoothstep(0.0, 0.85, vT));
          c *= 0.82 + 0.36 * vBlade;
          c *= 1.0 - 0.18 * (1.0 - vAcross) * (1.0 - vT);
          c *= mix(0.55, 1.0, smoothstep(0.0, 0.35, vT));
          diffuseColor.rgb = c;
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // meadow shading: bend blade normals toward the sky so the field reads as one soft surface
          vec3 skUpV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          normal = normalize(mix(normal, skUpV * faceDirection, 0.5));
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // light shining through thin blades (only when looking toward the light)
          vec3 vdir = normalize(vWorldPos - cameraPosition);
          float tr = pow(clamp(dot(vdir, uKeyDir), 0.0, 1.0), 3.0) * smoothstep(0.15, 0.9, vT);
          totalEmissiveRadiance += diffuseColor.rgb * uSunLight * tr * 0.55;
        }`
      );
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => 'grass-tuft-v12-batch';
  return mat;
}

/** Alpha-ish depth for near grass casting soft contact shadows. */
function createGrassDepthMaterial(shared) {
  const m = new THREE.MeshDepthMaterial({
    depthPacking: THREE.BasicDepthPacking,
    alphaTest: 0.35,
    side: THREE.DoubleSide
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uHeightScale;
        uniform float uWindAmt;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        attribute float aBlade;
        varying float vT;
        ${WIND_GLSL}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vT = uv.y;
        #if defined( USE_BATCHING )
          mat4 skIM = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
        #elif defined( USE_INSTANCING )
          mat4 skIM = instanceMatrix;
        #else
          mat4 skIM = mat4(1.0);
        #endif
        vec3 skBase = (modelMatrix * skIM * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float skFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, distance(skBase, cameraPosition));
        transformed.y *= uHeightScale;
        transformed *= skFade;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          vec3 skW = sampleWindGLSL(skBase, uTime);
          float skT = vT * vT;
          vec3 push = vec3(skW.x, 0.0, skW.z) * 0.022 * uWindAmt * skT;
          mvPosition.xyz += (viewMatrix * vec4(push * skFade, 0.0)).xyz;
          gl_Position = projectionMatrix * mvPosition;
        }`
      );
  };
  m.customProgramCacheKey = () => 'grass-depth-cast-v2-basic';
  return m;
}

/**
 * Meadow of instanced tufts.
 *  1) placement is driven by the ground control map (no grass on bare soil / dense moss, drier & shorter on dry patches)
 *  2) per-frame exponential camera-distance cull ρ = exp(−(d−d0)/λ), stable per tuft (no flicker)
 *  3) tufts shrink into the ground at the draw distance, so the textured terrain takes over without popping
 *
 * @param {object} opts
 * @param {import('./groundMaps.js').GroundMaps} opts.maps
 * @param {number} [opts.maxCount]
 */
export function createGrass(opts = {}) {
  const maps = opts.maps;
  const state = {
    maxCount: opts.maxCount ?? GRASS_DEFAULT_COUNT,
    heightScale: 1,
    seed: 5
  };

  const geom = createTuftGeometry();
  const shared = {
    uTime: { value: 0 },
    uHeightScale: { value: 1 },
    uWindAmt: { value: 1 },
    uFadeStart: { value: 26 },
    uFadeEnd: { value: 44 },
    uKeyDir: ATMOS_U.uKeyDir,
    uSunLight: ATMOS_U.uSunLight
  };
  const mat = createGrassMaterial(shared);
  const depthMat = createGrassDepthMaterial(shared);

  let mesh = null;
  let shadowMesh = null;
  let geoId = -1;
  let instanceIds = [];
  let tufts = [];
  let matrices = [];
  let colors = [];
  let lastCamX = Infinity;
  let lastCamY = Infinity;
  let lastCamZ = Infinity;
  let dirty = true;

  const group = new THREE.Group();
  group.name = 'grassRoot';

  const dummy = new THREE.Object3D();
  const n = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  const ident = new THREE.Quaternion();
  const color = new THREE.Color();
  const tmp = [0, 0, 0, 0];

  const GREEN_A = new THREE.Color(0.2, 0.4, 0.1);
  const GREEN_B = new THREE.Color(0.32, 0.55, 0.14);
  const STRAW = new THREE.Color(0.5, 0.4, 0.17);

  function build() {
    const count = state.maxCount;
    // Gaussian footprint: ∫ exp(−d²/2σ²) dA = 2πσ² → spacing so the pool is ~count
    const area = 2 * Math.PI * FOOTPRINT_SIGMA_M * FOOTPRINT_SIGMA_M;
    const spacing = Math.max(0.05, Math.sqrt(area / Math.max(1, count)));
    const half = FOOTPRINT_MAX_R_M;
    const iMax = Math.ceil(half / spacing);
    const seed = state.seed;
    const pool = [];
    for (let iz = -iMax; iz <= iMax; iz++) {
      for (let ix = -iMax; ix <= iMax; ix++) {
        const x = (ix + (ihash(ix, iz, seed) - 0.5) * 0.95) * spacing;
        const z = (iz + (ihash(iz, ix, seed + 3) - 0.5) * 0.95) * spacing;
        const d2 = x * x + z * z;
        if (d2 > half * half) continue;
        const foot = Math.exp(-d2 / (2 * FOOTPRINT_SIGMA_M * FOOTPRINT_SIGMA_M));
        const keep = ihash(ix, iz, seed + 7);
        if (keep > foot) continue;
        const d = Math.sqrt(d2);
        if (d < TRUNK_BASE_RADIUS_M * 1.3) continue;
        maps.sample(x, z, tmp);
        const moss = tmp[0];
        const dry = tmp[1];
        const soil = tmp[2];
        // bare soil / thick moss carpets leave gaps; shade under the crown thins the sward a little
        const cover = (1 - Math.min(1, soil * 1.25)) * (1 - 0.8 * Math.max(0, moss - 0.35));
        if (ihash(ix + 11, iz - 5, seed) > cover) continue;
        normalAt(x, z, n);
        if (Math.acos(n.y) > MAX_SLOPE_RAD) continue;
        pool.push({ x, z, d, dry, moss, keep, nx: n.x, ny: n.y, nz: n.z, ix, iz });
      }
    }
    // even-stride cap to the requested count
    const stride = pool.length > count ? pool.length / count : 1;
    tufts = [];
    for (let s = 0; s < pool.length && tufts.length < count; s += stride) tufts.push(pool[Math.floor(s)]);

    matrices = new Array(tufts.length);
    colors = new Array(tufts.length);
    for (let i = 0; i < tufts.length; i++) {
      const b = tufts[i];
      const y = heightAt(b.x, b.z);
      b.y = y;
      const shade = Math.exp(-Math.pow(b.d / (CROWN_RADIUS_M * 1.1), 2)) * 0.2; // a touch lusher in the open
      const hN = 0.5 + 0.5 * fbm2(b.x * 0.4, b.z * 0.4, 2, 3);
      const h =
        (GRASS_HEIGHT_MIN_M + (GRASS_HEIGHT_MAX_M - GRASS_HEIGHT_MIN_M) * (0.3 + 0.7 * ihash(b.ix, b.iz, seed + 19))) *
        (0.75 + 0.5 * hN) *
        (1 - 0.35 * b.dry) *
        (1 - 0.3 * b.moss) *
        (1.0 + shade * 0);
      dummy.position.set(b.x, y, b.z);
      n.set(b.nx, b.ny, b.nz);
      quat.setFromUnitVectors(up, n);
      quat.slerp(ident, 0.45); // blades stand mostly upright even on slopes
      dummy.quaternion.copy(quat);
      dummy.rotateY(ihash(b.iz, b.ix, seed + 23) * Math.PI * 2);
      // the tuft geometry spans y ∈ [0.55, 1] (mean ≈ 0.78); scale so the *mean blade* is `h` metres tall
      dummy.scale.set(1, (h * 1.1) / 0.78, 1);
      dummy.updateMatrix();
      matrices[i] = dummy.matrix.clone();

      const v1 = ihash(b.ix, b.iz, seed + 29);
      const v2 = ihash(b.ix, b.iz, seed + 31);
      color.copy(GREEN_A).lerp(GREEN_B, v1);
      color.lerp(STRAW, THREE.MathUtils.clamp(b.dry * (0.55 + 0.45 * v2), 0, 0.9));
      const k = 0.85 + 0.3 * v2;
      color.multiplyScalar(k);
      colors[i] = color.clone();
    }

    if (mesh) {
      group.remove(mesh);
      mesh.dispose();
    }
    const batchCap = Math.max(1, tufts.length);
    const vCount = geom.getAttribute('position').count;
    const iCount = geom.getIndex()?.count ?? vCount;
    mesh = new THREE.BatchedMesh(batchCap, vCount + 8, iCount + 8, mat);
    // Full batch receives; a small near pool casts (10k casters × CSM is unusable)
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.perObjectFrustumCulled = false;
    mesh.name = 'grass';
    geoId = mesh.addGeometry(geom);
    instanceIds = [];
    for (let i = 0; i < tufts.length; i++) {
      const id = mesh.addInstance(geoId);
      instanceIds.push(id);
      mesh.setMatrixAt(id, matrices[i]);
      mesh.setColorAt(id, colors[i]);
      mesh.setVisibleAt(id, true);
    }
    if (shadowMesh) {
      group.remove(shadowMesh);
      shadowMesh.dispose();
    }
    const shadowCap = Math.min(650, tufts.length);
    shadowMesh = new THREE.InstancedMesh(geom, mat, Math.max(1, shadowCap));
    shadowMesh.name = 'grassShadowCasters';
    shadowMesh.castShadow = true;
    shadowMesh.receiveShadow = false;
    shadowMesh.frustumCulled = false;
    shadowMesh.customDepthMaterial = depthMat;
    shadowMesh.count = 0;
    shadowMesh.visible = true;
    // Don't draw colour for casters — depth/shadow only
    shadowMesh.layers.set(1);
    group.add(mesh, shadowMesh);
    api.mesh = mesh;
    api.shadowMesh = shadowMesh;
    api.count = tufts.length;
    api.batched = true;
    api.castShadow = true;
    lastCamX = Infinity;
    dirty = true;
  }

  /** Rebuild the drawn subset: exponential camera falloff hides far tufts. */
  function rebuildVisible(camera) {
    let count = 0;
    const cx = camera?.position.x ?? 0;
    const cy = camera?.position.y ?? 0;
    const cz = camera?.position.z ?? 0;
    const nearCast = [];
    for (let i = 0; i < tufts.length; i++) {
      const b = tufts[i];
      let vis = true;
      let d = 0;
      if (camera) {
        d = Math.hypot(b.x - cx, b.y - cy, b.z - cz);
        if (b.keep > exponentialDensity(d, 5.0, DENSITY_LAMBDA_M) * 1.15) vis = false;
        else if (d > shared.uFadeEnd.value) vis = false;
      }
      const id = instanceIds[i];
      mesh.setVisibleAt(id, vis);
      if (vis) {
        mesh.setMatrixAt(id, matrices[i]);
        mesh.setColorAt(id, colors[i]);
        count++;
        if (camera && d < 14) nearCast.push({ d, i });
      }
    }
    if (shadowMesh) {
      nearCast.sort((a, b) => a.d - b.d);
      const lim = Math.min(shadowMesh.instanceMatrix.count, nearCast.length, 650);
      for (let k = 0; k < lim; k++) {
        shadowMesh.setMatrixAt(k, matrices[nearCast[k].i]);
      }
      shadowMesh.count = lim;
      shadowMesh.instanceMatrix.needsUpdate = true;
      // Ensure sun/CSM cameras see layer 1
      shadowMesh.castShadow = lim > 0;
    }
    return count;
  }

  const api = {
    group,
    mesh: null,
    count: 0,
    visible: 0,
    heightRange: [GRASS_HEIGHT_MIN_M, GRASS_HEIGHT_MAX_M],
    uniforms: shared,
    /** Rebuild with a new tuft budget (density). */
    setCount(n) {
      state.maxCount = Math.max(500, Math.floor(n));
      build();
    },
    /** Blade height multiplier (live, no rebuild). */
    setHeightScale(s) {
      state.heightScale = THREE.MathUtils.clamp(s, 0.3, 3);
      shared.uHeightScale.value = state.heightScale;
    },
    setWindAmount(a) {
      shared.uWindAmt.value = a;
    },
    /** Re-roll placement (new seed) or re-sample the control maps (after moss/soil changes). */
    rebuild(seed) {
      if (seed != null) state.seed = seed;
      build();
    },
    update(t, camera) {
      shared.uTime.value = t;
      if (!camera || !mesh) return;
      const p = camera.position;
      const moved = Math.abs(p.x - lastCamX) + Math.abs(p.y - lastCamY) + Math.abs(p.z - lastCamZ);
      if (dirty || moved > 0.35) {
        api.visible = rebuildVisible(camera);
        lastCamX = p.x;
        lastCamY = p.y;
        lastCamZ = p.z;
        dirty = false;
      }
    },
    dispose() {
      geom.dispose();
      mat.dispose();
      depthMat.dispose();
      mesh?.dispose();
      shadowMesh?.dispose();
    }
  };

  build();
  return api;
}
