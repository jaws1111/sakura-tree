import * as THREE from 'three';
import { TRUNK_BASE_RADIUS_M } from '../units.js';
import { heightAt, normalAt } from './terrain.js';
import { fbm2, noise2, ihash, smoothstep } from './noise.js';
import { getGroundTextures } from './groundTextures.js';
import { GLSL_NOISE, GLSL_BUMP } from './glslCommon.js';
import { ATMOS_U } from './sceneUniforms.js';
import { SWAY_GLSL, bindSwayUniforms } from './windSway.js';

/**
 * Moss, reworked (v1.2). Three cooperating layers:
 *
 *  1. Ground — the terrain shader paints a moss carpet (cushion texture + bump) from the ground control map, and
 *     this module adds real 3-D *cushions* (lumpy domes, textured + bump-lit) and *sporophytes* (tiny spore stalks)
 *     exactly where the map says moss lives.
 *  2. Bark — "fur shells": the upward / north-facing, shaded parts of thick limbs get N extruded copies of the skin,
 *     alpha-carved by strand noise so the moss has a soft, fuzzy, volumetric silhouette that sways with the tree.
 *  3. Everything shares one lush↔dry tint, so a single slider changes the whole ecosystem.
 */
export const MOSS_U = {
  uMossLush: { value: 0.75 },
  uMossBump: { value: 0.9 }
};

// ───────────────────────────── Ground cushions ─────────────────────────────

function createCushionGeometry() {
  const g = new THREE.SphereGeometry(0.5, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2);
  g.deleteAttribute('uv');
  return g;
}

function createCushionMaterial() {
  const tex = getGroundTextures();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTexMoss = { value: tex.moss };
    shader.uniforms.uMossLush = MOSS_U.uMossLush;
    shader.uniforms.uMossBump = MOSS_U.uMossBump;
    shader.uniforms.uSkyLight = ATMOS_U.uSkyLight;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vObj;
        varying vec3 vInst;
        ${GLSL_NOISE}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vObj = position;
        #if defined( USE_BATCHING )
          vInst = getBatchingMatrix( getIndirectIndex( gl_DrawID ) )[3].xyz;
        #elif defined( USE_INSTANCING )
          vInst = instanceMatrix[3].xyz;
        #else
          vInst = vec3(0.0);
        #endif
        float skLump = sk_noise3(position * 7.0 + vInst * 11.0) - 0.5;
        transformed += normal * skLump * 0.22;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uTexMoss;
        uniform float uMossLush;
        uniform float uMossBump;
        uniform vec3 uSkyLight;
        varying vec3 vObj;
        varying vec3 vInst;
        float skH = 0.0;
        ${GLSL_NOISE}
        ${GLSL_BUMP}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 uvm = vObj.xz * 3.4 + vInst.xz * 5.17;
          vec4 t1 = texture2D(uTexMoss, uvm);
          vec4 t2 = texture2D(uTexMoss, uvm * 2.3 + 0.41);
          vec4 tm = mix(t1, t2, 0.4);
          skH = tm.a;
          vec3 lush = diffuseColor.rgb * tm.rgb * 2.2;
          vec3 dry = diffuseColor.rgb * tm.rgb * vec3(2.8, 2.3, 1.1);
          diffuseColor.rgb = mix(dry, lush, uMossLush);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = sk_perturbNormal(-vViewPosition, normal, vec2(dFdx(skH), dFdy(skH)) * uMossBump, faceDirection);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // soft fuzzy rim: moss scatters sky light at grazing angles
          float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.6);
          totalEmissiveRadiance += diffuseColor.rgb * uSkyLight * rim * 0.32;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'moss-cushion-v12-batch';
  return mat;
}

/** Spore stalk: 3-sided tapered prism with a small capsule on top, y ∈ [0,1]. */
function createSporophyteGeometry() {
  const pos = [];
  const idx = [];
  const sides = 3;
  const rows = [
    { y: 0.0, r: 0.0005 },
    { y: 0.85, r: 0.00028 }
  ];
  for (const row of rows) {
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      pos.push(Math.cos(a) * row.r, row.y, Math.sin(a) * row.r);
    }
  }
  for (let s = 0; s < sides; s++) {
    const s1 = (s + 1) % sides;
    idx.push(s, s1, sides + s, s1, sides + s1, sides + s);
  }
  // capsule: small double-pyramid
  const cy = 0.93;
  const base = pos.length / 3;
  pos.push(0, 0.85, 0, 0.0009, cy, 0, 0, cy, 0.0009, -0.0009, cy, 0, 0, cy, -0.0009, 0, 1.03, 0);
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3, base, base + 3, base + 4, base, base + 4, base + 1);
  idx.push(base + 5, base + 2, base + 1, base + 5, base + 3, base + 2, base + 5, base + 4, base + 3, base + 5, base + 1, base + 4);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Ground moss: 3-D cushions + sporophytes scattered where the control map has moss.
 * @param {object} opts
 * @param {import('./groundMaps.js').GroundMaps} opts.maps
 * @param {number} [opts.maxCushions]
 * @param {number} [opts.crownRadiusM]
 */
export function createMoss(opts = {}) {
  const maps = opts.maps;
  const state = {
    maxCushions: opts.maxCushions ?? 6000,
    coverage: 1,
    crownR: opts.crownRadiusM ?? 4,
    seed: 3,
    enabled: true
  };
  const group = new THREE.Group();
  group.name = 'mossRoot';

  const cushionGeom = createCushionGeometry();
  const cushionMat = createCushionMaterial();
  const spGeom = createSporophyteGeometry();
  const spMat = new THREE.MeshStandardMaterial({ color: 0xb08a3c, roughness: 0.55, metalness: 0 });

  let cushions = null;
  let spores = null;
  let cushionIds = [];
  let sporeIds = [];
  let cushionData = []; // {x,y,z,matrix,color}
  let sporeData = [];
  let lastCam = [Infinity, Infinity, Infinity];
  let dirty = true;

  const dummy = new THREE.Object3D();
  const n = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  const tmp = [0, 0, 0, 0];
  const color = new THREE.Color();

  function build() {
    const seed = state.seed;
    const extent = Math.min(maps.half * 0.95, state.crownR * 1.9 + 2.5);
    const spacing = 0.085;
    const iMax = Math.ceil(extent / spacing);
    const cand = [];
    for (let iz = -iMax; iz <= iMax; iz++) {
      for (let ix = -iMax; ix <= iMax; ix++) {
        const x = (ix + (ihash(ix, iz, seed) - 0.5) * 0.9) * spacing;
        const z = (iz + (ihash(iz, ix, seed + 2) - 0.5) * 0.9) * spacing;
        const d = Math.hypot(x, z);
        if (d > extent || d < TRUNK_BASE_RADIUS_M * 0.8) continue;
        maps.sample(x, z, tmp);
        const clump = 0.5 + 0.5 * noise2(x * 2.1, z * 2.1, seed + 9);
        const v = tmp[0] * (0.55 + 0.9 * clump) * state.coverage;
        const p = smoothstep(0.2, 0.6, v);
        if (ihash(ix, iz, seed + 5) > p) continue;
        cand.push({ x, z, d, v, ix, iz });
      }
    }
    const stride = cand.length > state.maxCushions ? cand.length / state.maxCushions : 1;
    cushionData = [];
    for (let s = 0; s < cand.length && cushionData.length < state.maxCushions; s += stride) {
      const c = cand[Math.floor(s)];
      const r = 0.035 + 0.085 * Math.min(1, c.v) * (0.35 + 0.65 * ihash(c.ix, c.iz, seed + 11));
      const y = heightAt(c.x, c.z) - r * 0.08;
      normalAt(c.x, c.z, n);
      quat.setFromUnitVectors(up, n);
      dummy.position.set(c.x, y, c.z);
      dummy.quaternion.copy(quat);
      dummy.rotateY(ihash(c.iz, c.ix, seed + 13) * Math.PI * 2);
      dummy.scale.set(r, r * (0.3 + 0.25 * ihash(c.ix, c.iz, seed + 17)), r);
      dummy.updateMatrix();
      const k = ihash(c.ix, c.iz, seed + 19);
      color.setRGB(0.42 + 0.4 * k, 0.62 + 0.18 * ihash(c.ix, c.iz, seed + 21), 0.3 + 0.3 * (1 - k));
      cushionData.push({ x: c.x, y, z: c.z, r, matrix: dummy.matrix.clone(), color: color.clone(), v: c.v });
    }

    // sporophytes cluster on the healthiest cushions
    sporeData = [];
    for (const c of cushionData) {
      if (c.v < 0.45 || ihash(Math.round(c.x * 97), Math.round(c.z * 89), seed + 31) > 0.55) continue;
      const m = 3 + Math.floor(ihash(Math.round(c.x * 53), Math.round(c.z * 71), seed + 37) * 5);
      for (let k = 0; k < m; k++) {
        const a = ihash(Math.round(c.x * 31) + k, Math.round(c.z * 47), seed + 41) * Math.PI * 2;
        const rr = Math.sqrt(ihash(Math.round(c.x * 29), Math.round(c.z * 43) + k, seed + 43)) * c.r * 0.45;
        const sx = c.x + Math.cos(a) * rr;
        const sz = c.z + Math.sin(a) * rr;
        const h = 0.009 + 0.012 * ihash(k, Math.round(c.x * 17), seed + 47);
        dummy.position.set(sx, heightAt(sx, sz) + c.r * 0.12, sz);
        dummy.quaternion.identity();
        dummy.rotateX((ihash(k, 3, seed) - 0.5) * 0.5);
        dummy.rotateZ((ihash(k, 5, seed) - 0.5) * 0.5);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        sporeData.push({ x: sx, z: sz, matrix: dummy.matrix.clone() });
      }
    }

    if (cushions) {
      group.remove(cushions);
      cushions.dispose();
    }
    if (spores) {
      group.remove(spores);
      spores.dispose();
    }
    const cn = Math.max(1, cushionData.length);
    const cv = cushionGeom.getAttribute('position').count;
    const ci = cushionGeom.getIndex()?.count ?? cv;
    cushions = new THREE.BatchedMesh(cn, cv + 4, ci + 4, cushionMat);
    cushions.name = 'mossCushions';
    cushions.receiveShadow = true;
    cushions.castShadow = true;
    cushions.frustumCulled = false;
    cushions.perObjectFrustumCulled = false;
    const cGeoId = cushions.addGeometry(cushionGeom);
    cushionIds = [];
    for (let i = 0; i < cushionData.length; i++) {
      const id = cushions.addInstance(cGeoId);
      cushionIds.push(id);
      cushions.setMatrixAt(id, cushionData[i].matrix);
      cushions.setColorAt(id, cushionData[i].color);
      cushions.setVisibleAt(id, true);
    }
    const sn = Math.max(1, sporeData.length);
    const sv = spGeom.getAttribute('position').count;
    const si = spGeom.getIndex()?.count ?? sv;
    spores = new THREE.BatchedMesh(sn, sv + 4, si + 4, spMat);
    spores.name = 'mossSporophytes';
    spores.receiveShadow = true;
    spores.castShadow = true;
    spores.frustumCulled = false;
    spores.perObjectFrustumCulled = false;
    const sGeoId = spores.addGeometry(spGeom);
    sporeIds = [];
    for (let i = 0; i < sporeData.length; i++) {
      const id = spores.addInstance(sGeoId);
      sporeIds.push(id);
      spores.setMatrixAt(id, sporeData[i].matrix);
      spores.setVisibleAt(id, true);
    }
    group.add(cushions, spores);
    api.cushions = cushions;
    api.batched = true;
    api.groundCount = cushionData.length;
    api.sporeCount = sporeData.length;
    lastCam = [Infinity, Infinity, Infinity];
    dirty = true;
  }

  function cull(camera) {
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    let c = 0;
    for (let i = 0; i < cushionData.length; i++) {
      const m = cushionData[i];
      const vis = Math.hypot(m.x - cx, m.y - cy, m.z - cz) <= 34;
      const id = cushionIds[i];
      cushions.setVisibleAt(id, vis);
      if (vis) {
        cushions.setMatrixAt(id, m.matrix);
        cushions.setColorAt(id, m.color);
        c++;
      }
    }
    let s = 0;
    for (let i = 0; i < sporeData.length; i++) {
      const m = sporeData[i];
      const vis = Math.hypot(m.x - cx, 0.3 - cy, m.z - cz) <= 12;
      const id = sporeIds[i];
      spores.setVisibleAt(id, vis);
      if (vis) {
        spores.setMatrixAt(id, m.matrix);
        s++;
      }
    }
    return { cushions: c, spores: s };
  }

  const api = {
    group,
    cushions: null,
    groundCount: 0,
    sporeCount: 0,
    /** 0 = none … 1.5 = heavy; also drives the terrain carpet through the shader uniform. */
    setCoverage(c) {
      state.coverage = THREE.MathUtils.clamp(c, 0, 1.6);
      build();
    },
    setCrownRadius(r) {
      if (Math.abs(r - state.crownR) < 1e-3) return;
      state.crownR = r;
      build();
    },
    setLush(v) {
      MOSS_U.uMossLush.value = THREE.MathUtils.clamp(v, 0, 1);
    },
    rebuild() {
      build();
    },
    update(_t, camera) {
      if (!camera || !cushions) return;
      const p = camera.position;
      const moved = Math.abs(p.x - lastCam[0]) + Math.abs(p.y - lastCam[1]) + Math.abs(p.z - lastCam[2]);
      if (dirty || moved > 0.6) {
        cull(camera);
        lastCam = [p.x, p.y, p.z];
        dirty = false;
      }
    },
    dispose() {
      cushionGeom.dispose();
      cushionMat.dispose();
      spGeom.dispose();
      spMat.dispose();
      cushions?.dispose();
      spores?.dispose();
    }
  };
  build();
  return api;
}

// ───────────────────────────── Bark moss (fur shells) ─────────────────────────────

const SHELL_LAYERS = 6;

function createShellMaterial(uniforms) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    bindSwayUniforms(shader);
    shader.uniforms.uSkyLight = ATMOS_U.uSkyLight;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aShell;
        attribute float aMask;
        uniform float uMossThick;
        varying float vShell;
        varying float vMask;
        varying vec3 vObj;
        ${SWAY_GLSL}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vShell = aShell;
        vMask = aMask;
        vObj = position;
        // extrude along the skin normal; tips droop a little under their own weight
        float skLen = uMossThick * (0.35 + 0.65 * aMask) * aShell;
        transformed += normal * skLen;
        transformed.y -= skLen * aShell * 0.35;
        // identical to the bark so the shells stay glued to the wood
        transformed += skSway((modelMatrix * vec4(position, 1.0)).xyz);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uMossLush;
        uniform vec3 uSkyLight;
        varying float vShell;
        varying float vMask;
        varying vec3 vObj;
        ${GLSL_NOISE}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          // ragged patch edge: low mask regions are eaten away by noise
          float edge = 0.12 + 0.4 * sk_noise3(vObj * 70.0);
          if (vMask < edge) discard;
          // strand density: fine granular noise + clumps; taller shells keep only the densest strands
          float strand = sk_noise3(vObj * 330.0);
          float clump = sk_noise3(vObj * 52.0);
          float dens = mix(strand, clump, 0.4) * (0.55 + 0.75 * vMask);
          if (vShell > 0.01 && dens < vShell * 0.86) discard;
          vec3 darkC = mix(vec3(0.05, 0.075, 0.025), vec3(0.025, 0.055, 0.02), uMossLush);
          vec3 lightC = mix(vec3(0.34, 0.28, 0.08), vec3(0.17, 0.34, 0.06), uMossLush);
          vec3 c = mix(darkC, lightC, pow(vShell, 0.8));
          c *= 0.78 + 0.5 * clump;
          diffuseColor.rgb = c;
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float rim = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.2);
          totalEmissiveRadiance += diffuseColor.rgb * uSkyLight * rim * 0.4 * (0.4 + vShell);
        }`
      );
  };
  mat.customProgramCacheKey = () => 'moss-shell-v13-recv';
  return mat;
}

/**
 * Build moss shells over the shaded, up-facing parts of the thick wood.
 * @param {THREE.Mesh} barkMesh
 * @param {object} opts
 * @param {number} [opts.indexLimit] only use triangles from this index count (thick wood; tubes are too thin for moss)
 * @param {number} [opts.treeHeight]
 * @param {number} [opts.forkY]
 * @param {number} [opts.coverage]
 * @param {number} [opts.maxTriangles]
 */
export function createBarkMoss(barkMesh, opts = {}) {
  const group = new THREE.Group();
  group.name = 'barkMoss';
  const state = {
    coverage: opts.coverage ?? 0.8,
    thick: opts.thickness ?? 0.011,
    treeH: opts.treeHeight ?? 9,
    forkY: opts.forkY ?? 2,
    indexLimit: opts.indexLimit ?? Infinity,
    maxTris: opts.maxTriangles ?? 40000,
    seed: opts.seed ?? 5
  };
  const uniforms = {
    uMossThick: { value: state.thick },
    uMossLush: MOSS_U.uMossLush
  };
  const material = createShellMaterial(uniforms);

  let mesh = null;
  let geometry = null;
  const api = { group, mesh: null, triangles: 0, shellTriangles: 0 };

  function vertexMask(px, py, pz, nx, ny, nz) {
    const up = smoothstep(0.05, 0.75, ny);
    const north = 0.85 * smoothstep(-0.1, 0.8, -nz) * smoothstep(-0.35, 0.3, ny);
    // damp foot of the trunk and the root flare: moss creeps up from the ground on every side
    const foot = py > -0.15 ? 0.8 * (1 - smoothstep(0.15, 1.1, py)) : 0;
    const facing = Math.max(up, north);
    // lives on the lower crown and the big limbs; thins out toward the top
    const hf = 1 - smoothstep(state.forkY * 0.9, state.forkY + state.treeH * 0.6, py);
    const n = 0.5 + 0.5 * fbm2(px * 1.6 + py * 0.6 + state.seed, pz * 1.6 - py * 0.5, 3, 61);
    const patch = smoothstep(1 - state.coverage * 0.95, 1 - state.coverage * 0.95 + 0.28, n);
    // the foot of the trunk is mossy on every side (only mildly patchy); higher up it is up-/north-facing patches
    return Math.max(facing * (0.25 + 0.75 * hf) * patch, foot * (0.6 + 0.4 * patch) * state.coverage);
  }

  function build() {
    const src = barkMesh?.geometry;
    if (!src) return;
    const pos = src.getAttribute('position');
    const nor = src.getAttribute('normal');
    const index = src.getIndex();
    if (!pos || !nor || !index) return;
    const limit = Math.min(index.count, state.indexLimit);
    const triCount = Math.floor(limit / 3);
    const maskCache = new Float32Array(pos.count).fill(-1);
    const maskOf = (v) => {
      if (maskCache[v] < 0) {
        maskCache[v] = vertexMask(pos.getX(v), pos.getY(v), pos.getZ(v), nor.getX(v), nor.getY(v), nor.getZ(v));
      }
      return maskCache[v];
    };

    const chosen = [];
    for (let t = 0; t < triCount; t++) {
      const a = index.getX(t * 3);
      const b = index.getX(t * 3 + 1);
      const c = index.getX(t * 3 + 2);
      const m = (maskOf(a) + maskOf(b) + maskOf(c)) / 3;
      if (m > 0.1) chosen.push(t);
    }
    // keep within budget with an even stride
    const stride = chosen.length > state.maxTris ? chosen.length / state.maxTris : 1;
    const tris = [];
    for (let s = 0; s < chosen.length && tris.length < state.maxTris; s += stride) tris.push(chosen[Math.floor(s)]);

    const remap = new Map();
    const P = [];
    const N = [];
    const M = [];
    const I = [];
    const add = (v) => {
      let k = remap.get(v);
      if (k === undefined) {
        k = P.length / 3;
        remap.set(v, k);
        P.push(pos.getX(v), pos.getY(v), pos.getZ(v));
        N.push(nor.getX(v), nor.getY(v), nor.getZ(v));
        M.push(Math.min(1, maskOf(v) * 1.5));
      }
      return k;
    };
    for (const t of tris) {
      I.push(add(index.getX(t * 3)), add(index.getX(t * 3 + 1)), add(index.getX(t * 3 + 2)));
    }

    if (mesh) {
      group.remove(mesh);
      mesh.dispose();
    }
    geometry?.dispose();
    api.mesh = null;
    api.triangles = tris.length;
    api.shellTriangles = tris.length * SHELL_LAYERS;
    if (!tris.length) return;

    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    geometry.setAttribute('aMask', new THREE.Float32BufferAttribute(M, 1));
    geometry.setIndex(I);
    const shell = new Float32Array(SHELL_LAYERS);
    for (let s = 0; s < SHELL_LAYERS; s++) shell[s] = s / (SHELL_LAYERS - 1);
    geometry.setAttribute('aShell', new THREE.InstancedBufferAttribute(shell, 1));
    geometry.boundingSphere = barkMesh.geometry.boundingSphere?.clone() ?? null;
    if (geometry.boundingSphere) geometry.boundingSphere.radius += 0.8;
    mesh = new THREE.InstancedMesh(geometry, material, SHELL_LAYERS);
    mesh.name = 'barkMossShells';
    // Receive only — heavy alpha discard makes default depth casters solid black slabs
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.userData.shadowPolicy = 'receive-only';
    // identity instance matrices (the instancing is only used to repeat the skin once per shell)
    const id = new THREE.Matrix4();
    for (let s = 0; s < SHELL_LAYERS; s++) mesh.setMatrixAt(s, id);
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
    api.mesh = mesh;
  }

  Object.assign(api, {
    uniforms,
    setThickness(m) {
      state.thick = THREE.MathUtils.clamp(m, 0.002, 0.04);
      uniforms.uMossThick.value = state.thick;
    },
    setCoverage(c) {
      state.coverage = THREE.MathUtils.clamp(c, 0, 1.2);
      build();
    },
    setTreeBounds(h, forkY) {
      state.treeH = h;
      state.forkY = forkY;
    },
    rebuild() {
      build();
    },
    update(_t) {},
    dispose() {
      mesh?.dispose();
      geometry?.dispose();
      material.dispose();
      group.removeFromParent();
    }
  });
  build();
  return api;
}
