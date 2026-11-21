import * as THREE from 'three';
import { noise2, fbm2, ridged2, smoothstep } from './noise.js';
import { GLSL_NOISE, GLSL_BUMP } from './glslCommon.js';
import { getGroundTextures } from './groundTextures.js';
import { ATMOS_U } from './sceneUniforms.js';
import { KNOLLS } from './sitePlan.js';

/**
 * Landscape: the tree stands alone on a hilltop. Land falls away into valleys and rolling country;
 * only distant mountains rise higher than the summit. One analytic height-field h(x,z) drives mesh
 * vertices *and* every CPU query (grass roots, petals, camera), so they stay bit-compatible. Metres.
 */
export const TERRAIN_RADIUS_M = 6000;

/** Flat pad under the bole / roots (m). */
const SUMMIT_PAD_M = 7;
/** Distance where the main slope meets the valley floor (m). */
const SUMMIT_SHOULDER_M = 95;
/** How far below the summit the near valleys sit at full falloff (m). */
const SUMMIT_DROP_M = 22;

/** Live landscape knobs (see setLandscape). */
export const LANDSCAPE = {
  seed: 0,
  /** multiplies summit→valley drop and mid-country relief (still kept below the summit) */
  hillScale: 1,
  /** multiplies the ridged mountain band (≳ 600 m) — these alone overtop the tree hill */
  mountainScale: 1,
  /** compass direction (radians, atan2(z,x)) of the tallest range; default = behind the hero view (−z) */
  mountainAzimuth: -Math.PI / 2,
  /** multiplies fine grassy texture on the summit and near slopes */
  meadowScale: 1,
  /** 0 = no creek carve, 1 = default bed depth */
  riverScale: 1,
  /** Horizontal water plane elevation (m) for the contained garden stream */
  waterLevel: -0.62
};

export function getRiverWaterLevel() {
  return LANDSCAPE.waterLevel;
}

/**
 * Creek centreline X (m) at world Z. Soft S-curve that frames the hero tree on the
 * right from the default camera without cutting the summit pad.
 */
export function riverCenterX(z) {
  const t = z * 0.024 + 0.18;
  // Closer S-curve so the creek reads in the hero frame (right edge)
  return 7.0 + 3.8 * Math.sin(t) + 1.55 * Math.sin(t * 2.4);
}

/** Optional scene-driven river samples (Vector3[] or {x,z}[]). */
let _riverPolyline = null;
let _riverHalfW = 1.95;

/** Drive terrain creek carve from a bezier/Catmull sample polyline. */
export function setRiverPolyline(samples, halfW = 1.95) {
  _riverPolyline = samples?.length ? samples : null;
  _riverHalfW = halfW;
}

/** Horizontal distance to the creek centreline (m), capped cleanly at headwater and outflow ends. */
export function riverCenterDist(x, z) {
  if (_riverPolyline?.length) {
    let best = Infinity;
    for (let i = 0; i < _riverPolyline.length - 1; i++) {
      const a = _riverPolyline[i];
      const b = _riverPolyline[i + 1];
      const ax = a.x;
      const az = a.z;
      const bx = b.x;
      const bz = b.z;
      const abx = bx - ax;
      const abz = bz - az;
      const ab2 = abx * abx + abz * abz || 1e-8;
      let t = ((x - ax) * abx + (z - az) * abz) / ab2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (ax + abx * t), z - (az + abz * t));
      if (d < best) best = d;
    }
    return best;
  }
  const cz = Math.max(-16, Math.min(44, z));
  const cx = riverCenterX(cz);
  return Math.hypot(x - cx, z - cz);
}

/**
 * Sculpt a horizontal-water containment channel: wet pebble bed below `LANDSCAPE.waterLevel`,
 * shoreline pinned at `u = 0.98`, and raised containment banks on the downhill side that blend
 * smoothly back into the surrounding hillside.
 */
export function sculptRiverCorridor(x, z, baseH) {
  if (!(LANDSCAPE.riverScale > 0.01)) return baseH;
  const halfW = Math.max(0.5, _riverHalfW);
  const outerR = halfW + 7.4;
  const d = riverCenterDist(x, z);
  if (d >= outerR) return baseH;

  const away = smoothstep(5.4, 9.4, Math.hypot(x, z));
  if (away <= 0.001) return baseH;

  const waterY = LANDSCAPE.waterLevel;
  const bankNoise = noise2(x * 0.24 + 4.1, z * 0.24 - 1.9, 67);
  const bankRimY = waterY + 0.30 + 0.07 * bankNoise;
  const terraceY = Math.max(baseH, bankRimY);
  const shelfW = 1 - smoothstep(halfW + 2.2, outerR, d);
  const hBanked = baseH + (terraceY - baseH) * shelfW;

  const u = d / halfW;
  let channelY = hBanked;
  if (u < 0.98) {
    const poolNoise = 0.5 + 0.5 * noise2(x * 0.13 + 3.7, z * 0.13 - 2.1, 61);
    const cobble = 0.032 * noise2(x * 1.15, z * 1.15, 63);
    const maxDepth = (0.44 + 0.44 * poolNoise) * LANDSCAPE.riverScale;
    const s = u / 0.98;
    const profile = 1 - Math.pow(s, 2.15);
    channelY = waterY - maxDepth * profile + cobble * (1 - s * s);
  } else if (u < 1.38) {
    const b = smoothstep(0.98, 1.38, u);
    channelY = waterY + (hBanked - waterY) * b;
  }

  return baseH + (channelY - baseH) * away;
}

/** Backwards-compatible bed delta helper. */
export function riverBedDelta(x, z) {
  return sculptRiverCorridor(x, z, 0);
}

export function setLandscape(patch = {}) {
  Object.assign(LANDSCAPE, patch);
}

/**
 * Height of the ground (m). Collar (0,0) is the hilltop at y = 0 so the root flare sits on the soil;
 * surroundings are below that, distant mountains above.
 */
export function heightAt(x, z) {
  const d2 = x * x + z * z;
  const d = Math.sqrt(d2);
  const s = LANDSCAPE.seed;

  // Soft radial fall from the summit pad into the valley floor.
  const fall = smoothstep(SUMMIT_PAD_M, SUMMIT_SHOULDER_M, d);
  let h = -LANDSCAPE.hillScale * SUMMIT_DROP_M * fall;

  // Fine surface texture on the hill and near slopes (never enough to erase the summit reading).
  h +=
    LANDSCAPE.meadowScale *
    (1 - 0.55 * fall) *
    (0.22 * noise2(x * 0.034 + s * 3.1, z * 0.034 - s, 11) +
      0.12 * noise2(x * 0.09, z * 0.09 + 5, 12) +
      0.05 * noise2(x * 0.23, z * 0.23, 13) +
      0.02 * noise2(x * 0.6, z * 0.6, 14));

  // Rolling country below the summit: ridges stay under y≈0 so the tree remains the local high point.
  if (d > SUMMIT_PAD_M) {
    const cw = smoothstep(SUMMIT_PAD_M, 220, d);
    const country = 0.5 + 0.5 * fbm2(x * 0.004 + s, z * 0.004 - 2 * s, 4, 21);
    const ripples = noise2(x * 0.012, z * 0.012, 22);
    // Bias negative: floor ~−28 m, occasional shoulders up to about −2 m under the summit.
    h += cw * LANDSCAPE.hillScale * (-10 - 16 * country * country + 4 * ripples);
  }

  // Designed near knolls (zen “borrowed scenery”) — Gaussian bumps that never overtop the collar.
  for (let k = 0; k < KNOLLS.length; k++) {
    const kn = KNOLLS[k];
    const dx = x - kn.x;
    const dz = z - kn.z;
    const rr = dx * dx + dz * dz;
    const r2 = kn.r * kn.r;
    if (rr < r2 * 4) {
      const g = Math.exp(-rr / (r2 * 0.55));
      // Keep knoll tops below the summit pad
      h += LANDSCAPE.hillScale * kn.h * g * smoothstep(SUMMIT_PAD_M * 0.7, SUMMIT_PAD_M + 4, d);
    }
  }

  // Mountains: ridged noise in a band 0.6–6 km out, tallest in one compass direction — higher than the hill.
  if (d > 560) {
    const mw = smoothstep(560, 2900, d);
    const a = Math.atan2(z, x);
    const dirW = 0.32 + 0.68 * Math.pow(0.5 + 0.5 * Math.cos(a - LANDSCAPE.mountainAzimuth), 1.25);
    const ridge = ridged2(x * 0.00042 + s * 0.7, z * 0.00042 - s * 0.3, 5, 41);
    const massif = 0.5 + 0.5 * fbm2(x * 0.0009 + 9, z * 0.0009, 2, 51);
    h += mw * LANDSCAPE.mountainScale * dirW * (140 + 640 * ridge * ridge * (0.4 + 0.6 * massif));
  }

  // Contained horizontal-water creek corridor past the summit (keeps the collar pad dry)
  h = sculptRiverCorridor(x, z, h);

  // Keep the collar flat so roots/bole meet the ground cleanly.
  const flat = 0.04 + 0.96 * smoothstep(0.55, 3.8, d);
  return h * flat;
}

/** Approximate terrain normal from central differences (metres). */
export function normalAt(x, z, target = new THREE.Vector3()) {
  const e = 0.05;
  const hx = heightAt(x + e, z) - heightAt(x - e, z);
  const hz = heightAt(x, z + e) - heightAt(x, z - e);
  return target.set(-hx / (2 * e), 1, -hz / (2 * e)).normalize();
}

/** Slope angle in radians from horizontal. */
export function slopeAt(x, z) {
  const n = normalAt(x, z);
  return Math.acos(THREE.MathUtils.clamp(n.y, -1, 1));
}

/**
 * Polar grid: dense near the tree, then progressively coarser — but denser than before in the mountain
 * band so distant ridges silhouette more smoothly (~70 k vertices).
 */
function buildPolarGrid(segs = 320) {
  const rings = [0];
  let r = 0;
  while (r < TERRAIN_RADIUS_M) {
    // meadow / hills: ~3.2 % · far mountains: ~2.0 % so ridges don't stair-step
    const step = r < 400 ? Math.max(0.3, r * 0.032) : r < 1800 ? r * 0.026 : r * 0.02;
    r += step;
    rings.push(Math.min(r, TERRAIN_RADIUS_M));
  }
  const nRing = rings.length; // includes the centre point (ring 0)
  const vertCount = 1 + (nRing - 1) * segs;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const n = new THREE.Vector3();
  const setV = (i, x, z) => {
    positions[i * 3] = x;
    positions[i * 3 + 1] = heightAt(x, z);
    positions[i * 3 + 2] = z;
    const e = THREE.MathUtils.clamp(Math.hypot(x, z) * 0.012, 0.06, 30);
    const hx = heightAt(x + e, z) - heightAt(x - e, z);
    const hz = heightAt(x, z + e) - heightAt(x, z - e);
    n.set(-hx / (2 * e), 1, -hz / (2 * e)).normalize();
    normals[i * 3] = n.x;
    normals[i * 3 + 1] = n.y;
    normals[i * 3 + 2] = n.z;
  };
  setV(0, 0, 0);
  for (let k = 1; k < nRing; k++) {
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      setV(1 + (k - 1) * segs + s, Math.cos(a) * rings[k], Math.sin(a) * rings[k]);
    }
  }
  const idx = [];
  const ringBase = (k) => 1 + (k - 1) * segs;
  for (let s = 0; s < segs; s++) {
    // centre fan (counter-clockwise seen from +y)
    idx.push(0, ringBase(1) + ((s + 1) % segs), ringBase(1) + s);
  }
  for (let k = 1; k < nRing - 1; k++) {
    const a = ringBase(k);
    const b = ringBase(k + 1);
    for (let s = 0; s < segs; s++) {
      const s1 = (s + 1) % segs;
      idx.push(a + s, a + s1, b + s);
      idx.push(a + s1, b + s1, b + s);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setIndex(idx);
  geom.computeBoundingSphere();
  geom.boundingSphere.radius = TERRAIN_RADIUS_M * 1.05;
  return geom;
}

/** Rewrite vertex heights/normals in place (after setLandscape). */
function refreshGeometry(geom) {
  const pos = geom.attributes.position;
  const nor = geom.attributes.normal;
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
    const e = THREE.MathUtils.clamp(Math.hypot(x, z) * 0.012, 0.06, 30);
    const hx = heightAt(x + e, z) - heightAt(x - e, z);
    const hz = heightAt(x, z + e) - heightAt(x, z - e);
    n.set(-hx / (2 * e), 1, -hz / (2 * e)).normalize();
    nor.setXYZ(i, n.x, n.y, n.z);
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
}

const FRAG_PARS = /* glsl */ `
uniform sampler2D uTexGrass;
uniform sampler2D uTexDry;
uniform sampler2D uTexSoil;
uniform sampler2D uTexRock;
uniform sampler2D uTexMoss;
uniform sampler2D uMaps;
uniform float uMapHalf;
uniform float uMossCover;
uniform float uFlowerAmt;
uniform float uWet;
uniform float uBumpAmt;
uniform float uDetailTile;
uniform vec3 uGrassTint;
uniform vec3 uHazeColor;
uniform vec3 uHazeSunColor;
uniform vec3 uSunDir;
uniform float uHazeDensity;
uniform float uHazeK;
varying vec3 vWPos;
varying vec3 vWNrm;
float skH = 0.0;
float skRough = 0.92;
${GLSL_NOISE}
${GLSL_BUMP}
vec4 skTex(sampler2D t, vec2 p, float s) {
  vec4 a = texture2D(t, p * s);
  vec4 b = texture2D(t, mat2(0.8, 0.6, -0.6, 0.8) * p * s * 0.37 + 0.37);
  return mix(a, b, 0.45);
}
`;

const COLOR_BLOCK = /* glsl */ `
{
  vec2 xz = vWPos.xz;
  float dist = length(vWPos - cameraPosition);
  float nearW = 1.0 - smoothstep(26.0, 110.0, dist);
  float slope = 1.0 - clamp(vWNrm.y, 0.0, 1.0);
  float nA = sk_fbm2_3(xz * 0.31);
  float nL = sk_fbm2_3(xz * 0.0045 + 17.0);
  float nM = sk_noise2(xz * 0.9);

  vec2 muv = xz / (2.0 * uMapHalf) + 0.5;
  float inMap = 1.0 - smoothstep(0.78, 0.98, max(abs(xz.x), abs(xz.y)) / uMapHalf);
  vec4 mp = texture2D(uMaps, clamp(muv, 0.0, 1.0));
  mp = mix(vec4(0.0, 0.25, 0.0, 0.0), mp, inMap);

  float mossW = smoothstep(0.2, 0.5, mp.r * (0.55 + 0.9 * nA) * uMossCover * (0.85 + 0.3 * nM));
  float dryW = clamp(mp.g * smoothstep(0.25, 0.7, nA + 0.2), 0.0, 1.0);
  float soilW = clamp(mp.b * (0.6 + 0.8 * nM), 0.0, 1.0);
  float rockW = smoothstep(0.12, 0.30, slope);

  // --- textured near field (always sampled so derivatives stay uniform) ---
  vec4 tg = skTex(uTexGrass, xz, 0.85 * uDetailTile);
  vec4 td = skTex(uTexDry, xz, 0.8 * uDetailTile);
  vec4 ts = skTex(uTexSoil, xz, 1.6 * uDetailTile);
  vec4 tr = skTex(uTexRock, xz, 0.55 * uDetailTile);
  vec4 tm = skTex(uTexMoss, xz, 2.1 * uDetailTile);

  float wG = (1.0 - dryW) * (1.0 - soilW) * (1.0 - rockW) * (1.0 - mossW);
  float wD = dryW * (1.0 - soilW) * (1.0 - rockW) * (1.0 - mossW);
  float wS = soilW * (1.0 - rockW) * (1.0 - mossW * 0.7);
  float wR = rockW;
  float wM = mossW * (1.0 - rockW * 0.5);
  // height-aware blending: taller texels win at the transition → ragged, natural edges
  wG *= 0.35 + tg.a;
  wD *= 0.35 + td.a;
  wS *= 0.35 + ts.a;
  wR *= 0.35 + tr.a;
  wM *= 0.30 + tm.a * 1.2;
  float ws = wG + wD + wS + wR + wM + 1e-4;
  vec3 nearAlb = (tg.rgb * wG + td.rgb * wD + ts.rgb * wS + tr.rgb * wR + tm.rgb * wM) / ws;
  nearAlb *= mix(vec3(1.0), uGrassTint, wG / ws);
  float nearH = (tg.a * wG + td.a * wD + ts.a * wS + tr.a * wR + tm.a * wM * 1.5) / ws;
  float nearRough = (0.93 * wG + 0.96 * wD + 0.97 * wS + 0.82 * wR + 0.99 * wM) / ws;

  // Wildflower beds — multi-scale jittered cells, wider palette (clover / daisy / buttercup / violet / forget-me-not)
  float flow = 0.0;
  vec3 flowCol = vec3(1.0);
  if (uFlowerAmt > 0.001) {
    for (int fi = 0; fi < 2; fi++) {
      float dens = fi == 0 ? 6.2 : 11.5;
      vec2 fc = xz * dens + float(fi) * 17.3;
      vec2 id = floor(fc);
      vec2 jit = sk_hash22(id + float(fi) * 5.1) - 0.5;
      float r = sk_hash12(id + 3.3 + float(fi));
      float chance = mp.a * uFlowerAmt * (fi == 0 ? 0.55 : 0.32);
      float on = step(r, chance) * (1.0 - mossW) * (1.0 - soilW * 0.85);
      float rad = fi == 0 ? 0.11 : 0.07;
      float d = length(fract(fc) - 0.5 - jit * 0.55);
      float petal = on * smoothstep(rad, rad * 0.35, d) * nearW;
      float k = sk_hash12(id + 9.1 + float(fi) * 2.7);
      vec3 col =
        k < 0.28 ? vec3(0.92, 0.92, 0.88) :
        k < 0.48 ? vec3(0.95, 0.78, 0.12) :
        k < 0.64 ? vec3(0.86, 0.42, 0.55) :
        k < 0.78 ? vec3(0.55, 0.32, 0.72) :
        k < 0.90 ? vec3(0.35, 0.55, 0.88) :
                   vec3(0.95, 0.55, 0.2);
      flowCol = mix(flowCol, col, petal / max(petal + flow, 1e-3));
      flow = max(flow, petal);
    }
  }
  nearAlb = mix(nearAlb, flowCol, flow);

  // --- far field: meadow ↔ forest ↔ rock ↔ snow by height, slope and landscape noise ---
  float forestN = sk_fbm2_3(xz * 0.0032 + 5.0);
  float forest = smoothstep(0.5, 0.64, forestN) * smoothstep(0.42, 0.12, slope) * smoothstep(40.0, 260.0, dist);
  vec3 meadow = mix(vec3(0.06, 0.12, 0.028), vec3(0.19, 0.21, 0.058), nL);
  // field patchwork (mown / hay / lush) and fine grain so the mid-distance never reads as a flat colour
  float fieldN = sk_fbm2_3(xz * 0.013 + 3.0);
  meadow = mix(meadow, vec3(0.26, 0.23, 0.08), smoothstep(0.56, 0.74, fieldN) * 0.65);
  meadow = mix(meadow, vec3(0.04, 0.1, 0.02), smoothstep(0.42, 0.28, fieldN) * 0.5);
  meadow *= (0.78 + 0.44 * sk_fbm2_3(xz * 0.085)) * (0.88 + 0.24 * sk_noise2(xz * 0.7));
  meadow = mix(meadow, vec3(0.2, 0.17, 0.07), dryW * 0.7);
  vec3 farCol = mix(meadow, vec3(0.012, 0.035, 0.014), forest);
  float treeline = 360.0 + 110.0 * nL;
  float strata = 0.7 + 0.6 * sk_fbm2_3(xz * 0.012 + vec2(0.0, vWPos.y * 0.02));
  vec3 rockCol = mix(vec3(0.17, 0.15, 0.135), vec3(0.3, 0.27, 0.24), strata * 0.7) * (0.75 + 0.5 * nM);
  float rockMix = max(smoothstep(treeline - 70.0, treeline + 50.0, vWPos.y), smoothstep(0.32, 0.62, slope));
  // soften mountain colour transitions so coarse far geometry reads smoother
  rockMix = smoothstep(0.15, 0.85, rockMix);
  farCol = mix(farCol, rockCol, rockMix);
  float snow = smoothstep(treeline + 170.0 + 90.0 * nL, treeline + 300.0, vWPos.y) * smoothstep(0.95, 0.3, slope);
  snow = smoothstep(0.05, 0.9, snow);
  farCol = mix(farCol, vec3(0.72, 0.76, 0.82), snow);

  vec3 alb = mix(farCol, nearAlb, nearW);
  alb *= 1.0 - 0.12 * mp.r * nearW;
  alb *= 1.0 - 0.3 * uWet;
  diffuseColor.rgb = alb;
  skH = nearH * nearW;
  skRough = mix(0.9, nearRough, nearW);
  skRough = mix(skRough, 0.55, snow);
  skRough = mix(skRough, 0.35, uWet * 0.7 * nearW);
}
`;

const HAZE_BLOCK = /* glsl */ `
{
  vec3 toP = vWPos - cameraPosition;
  float dist = length(toP);
  vec3 vdir = toP / max(dist, 1e-3);
  float yAvg = max(0.5 * (vWPos.y + cameraPosition.y), 0.0);
  float hAtt = exp(-yAvg * uHazeK);
  float amt = 1.0 - exp(-uHazeDensity * dist * (0.22 + 0.78 * hAtt));
  // the far rim of the mesh dissolves completely into the sky colour
  amt = max(amt, smoothstep(3800.0, 5700.0, dist));
  float sunAmt = pow(max(dot(vdir, uSunDir), 0.0), 6.0);
  vec3 hc = mix(uHazeColor, uHazeSunColor, sunAmt * 0.85);
  outgoingLight = mix(outgoingLight, hc, clamp(amt, 0.0, 1.0));
}
`;

/**
 * Create the terrain group.
 * @param {{ maps: import('./groundMaps.js').GroundMaps }} opts
 */
export function createTerrain({ maps }) {
  const geom = buildPolarGrid();
  const tex = getGroundTextures();

  const uniforms = {
    uTexGrass: { value: tex.grass },
    uTexDry: { value: tex.dry },
    uTexSoil: { value: tex.soil },
    uTexRock: { value: tex.rock },
    uTexMoss: { value: tex.moss },
    uMaps: { value: maps.texture },
    uMapHalf: { value: maps.half },
    uMossCover: { value: 1 },
    uFlowerAmt: { value: 1.05 },
    uWet: { value: 0 },
    uBumpAmt: { value: 0.5 },
    uDetailTile: { value: 1 },
    uGrassTint: { value: new THREE.Color(1, 1, 1) },
    uHazeColor: ATMOS_U.uHazeColor,
    uHazeSunColor: ATMOS_U.uHazeSunColor,
    uSunDir: ATMOS_U.uSunDir,
    uHazeDensity: ATMOS_U.uHazeDensity,
    uHazeK: ATMOS_U.uHazeK
  };

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, fog: false });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * normal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOR_BLOCK}`)
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = skRough;'
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = sk_perturbNormal(-vViewPosition, normal, vec2(dFdx(skH), dFdy(skH)) * uBumpAmt, faceDirection);`
      )
      .replace('#include <opaque_fragment>', `${HAZE_BLOCK}\n#include <opaque_fragment>`);
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => 'sakura-terrain-v12-mtn';

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = mesh.name || 'terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.userData.shadowPolicy = 'receive-only';
  mesh.frustumCulled = false;
  mesh.name = 'terrain';

  const group = new THREE.Group();
  group.name = 'terrainRoot';
  group.add(mesh);

  return {
    group,
    mesh,
    uniforms,
    heightAt,
    normalAt,
    slopeAt,
    /** Re-evaluate vertex heights after setLandscape(). */
    refresh() {
      refreshGeometry(geom);
      geom.computeBoundingSphere();
      geom.boundingSphere.radius = TERRAIN_RADIUS_M * 1.05;
    },
    dispose() {
      geom.dispose();
      mat.dispose();
    }
  };
}
