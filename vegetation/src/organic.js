import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WIND_PRESSURE_GLSL } from '../../src/env/wind.js';

/**
 * Organic geometry + foliage materials (procedural detail + grass blade bend).
 */

/** @type {Set<{ time: { value: number }, amp: { value: number } }>} */
const foliageWindUniforms = new Set();

/**
 * @param {{
 *   color?: number|string,
 *   roughness?: number,
 *   metalness?: number,
 *   vertexColors?: boolean,
 *   doubleSide?: boolean,
 *   transparent?: boolean,
 *   opacity?: number,
 *   depthWrite?: boolean,
 *   detail?: boolean,
 *   detailStrength?: number,
 *   bumpStrength?: number,
 *   profile?: 'default'|'grass',
 *   windBend?: number,
 *   emissive?: number|string,
 *   emissiveLift?: number,
 *   emissiveIntensity?: number
 * }} [opts]
 */
export function foliageMaterial(opts = {}) {
  const color = new THREE.Color(opts.color ?? 0xffffff);
  // Soft emissive lift so DoubleSide leaves/petals don't crush to black in flat light.
  const emissive = opts.emissive != null
    ? new THREE.Color(opts.emissive)
    : color.clone().multiplyScalar(opts.emissiveLift ?? 0.12);
  const isGrass = opts.profile === 'grass';
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: opts.emissiveIntensity ?? 0.22,
    roughness: opts.roughness ?? (isGrass ? 0.72 : 0.78),
    metalness: opts.metalness ?? 0,
    vertexColors: Boolean(opts.vertexColors),
    side: opts.doubleSide === false ? THREE.FrontSide : THREE.DoubleSide,
    transparent: Boolean(opts.transparent),
    opacity: opts.opacity ?? 1,
    depthWrite:
      opts.depthWrite != null ? Boolean(opts.depthWrite) : opts.transparent ? false : true
  });

  // Procedural micro-albedo + normal bump from local position (no texture fetch).
  if (opts.detail !== false) {
    const detailStrength = opts.detailStrength ?? (isGrass ? 0.38 : 0.16);
    const bumpStrength = opts.bumpStrength ?? (isGrass ? 1.15 : 0.14);
    const profile = isGrass ? 1 : 0;
    // Grass bump is UV-driven; force USE_UV so blade midrib UVs stay wired
    if (isGrass) mat.defines = { ...(mat.defines ?? {}), USE_UV: '' };
    const windU = isGrass
      ? { time: { value: 0 }, amp: { value: opts.windBend ?? 0.32 } }
      : null;
    if (windU) foliageWindUniforms.add(windU);
    mat.userData.foliageWind = windU;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFoliageDetail = { value: detailStrength };
      shader.uniforms.uFoliageBump = { value: bumpStrength };
      shader.uniforms.uFoliageProfile = { value: profile };
      if (windU) {
        shader.uniforms.uWindTime = windU.time;
        shader.uniforms.uWindAmp = windU.amp;
      } else {
        shader.uniforms.uWindTime = { value: 0 };
        shader.uniforms.uWindAmp = { value: 0 };
      }
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
varying vec3 vFoliagePos;
varying vec2 vFoliageUv;
uniform float uFoliageProfile;
uniform float uWindTime;
uniform float uWindAmp;
${WIND_PRESSURE_GLSL}`
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
vFoliagePos = position;
#ifdef USE_UV
vFoliageUv = uv;
#else
vFoliageUv = vec2(0.5, clamp(position.y * 2.0, 0.0, 1.0));
#endif
// Grass wind: tip-weighted lean in local space, hard-capped at 60° from vertical
if (uFoliageProfile > 0.5 && uWindAmp > 0.001) {
  float t2 = vFoliageUv.y * vFoliageUv.y;
  vec4 rootW4 = vec4(0.0, 0.0, 0.0, 1.0);
  #ifdef USE_INSTANCING
    rootW4 = instanceMatrix * rootW4;
  #endif
  rootW4 = modelMatrix * rootW4;
  vec3 wind = sampleWindPressureGLSL(rootW4.xyz, uWindTime);
  float gust = length(wind.xz);
  // Bring wind into local XZ (ignore scale)
  vec3 windL;
  #ifdef USE_INSTANCING
    mat3 iR = mat3(instanceMatrix);
    float s2 = max(dot(iR[0], iR[0]), 1e-5);
    windL = transpose(iR) * vec3(wind.x, 0.0, wind.z) / s2;
  #else
    mat3 mR = mat3(modelMatrix);
    float s2m = max(dot(mR[0], mR[0]), 1e-5);
    windL = transpose(mR) * vec3(wind.x, 0.0, wind.z) / s2m;
  #endif
  vec2 wdir = length(windL.xz) > 1e-5 ? normalize(windL.xz) : vec2(1.0, 0.0);
  float ang = min(gust * uWindAmp * 0.2, 1.04719755) * t2;
  float lift = max(transformed.y, 0.0);
  transformed.x += wdir.x * lift * sin(ang);
  transformed.z += wdir.y * lift * sin(ang);
  transformed.y += lift * (cos(ang) - 1.0);
}`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
uniform float uFoliageDetail;
uniform float uFoliageBump;
uniform float uFoliageProfile;
varying vec3 vFoliagePos;
varying vec2 vFoliageUv;
float foliageHash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}
float foliageNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = foliageHash(i);
  float n100 = foliageHash(i + vec3(1.0, 0.0, 0.0));
  float n010 = foliageHash(i + vec3(0.0, 1.0, 0.0));
  float n110 = foliageHash(i + vec3(1.0, 1.0, 0.0));
  float n001 = foliageHash(i + vec3(0.0, 0.0, 1.0));
  float n101 = foliageHash(i + vec3(1.0, 0.0, 1.0));
  float n011 = foliageHash(i + vec3(0.0, 1.0, 1.0));
  float n111 = foliageHash(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}
float foliageHeightPos(vec3 p) {
  float n = foliageNoise(p * 48.0);
  float n2 = foliageNoise(p * 96.0 + 2.7);
  return mix(n, n2, 0.45);
}
// UV-space blade height: dominant midrib ridge + soft parallel veins
float foliageHeightUv(vec2 uv) {
  float across = uv.x * 2.0 - 1.0;
  float midrib = exp(-abs(across) * 8.0);
  float parallel = exp(-pow(abs(across) - 0.4, 2.0) * 36.0);
  // Soft length variation — avoid high-freq veins that read as jagged stripes
  float along = foliageNoise(vec3(across * 3.0, uv.y * 8.0, 0.7));
  float edge = smoothstep(0.82, 1.0, abs(across));
  return midrib * 0.7 + parallel * 0.2 + along * 0.08 - edge * 0.06;
}
float foliageHeight(vec3 p, vec2 uv) {
  if (uFoliageProfile > 0.5) return foliageHeightUv(uv);
  return foliageHeightPos(p);
}`
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
{
  float h = foliageHeight(vFoliagePos, vFoliageUv);
  if (uFoliageProfile > 0.5) {
    float across = vFoliageUv.x * 2.0 - 1.0;
    float midrib = exp(-abs(across) * 9.0);
    // Keep albedo close to card LOD (minimal midrib darkening)
    diffuseColor.rgb *= mix(1.0, 0.96, midrib * 0.3);
    diffuseColor.rgb *= 1.0 + (h - 0.5) * uFoliageDetail * 0.12;
  } else {
    diffuseColor.rgb *= 1.0 + (h - 0.5) * uFoliageDetail * 0.55;
  }
}`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `#include <roughnessmap_fragment>
{
  if (uFoliageProfile > 0.5) {
    float hR = foliageHeightUv(vFoliageUv);
    roughnessFactor = clamp(roughnessFactor + (0.48 - hR) * 0.12, 0.4, 1.0);
  }
}`
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
{
  float hC = foliageHeight(vFoliagePos, vFoliageUv);
  vec2 dHdxy;
  if (uFoliageProfile > 0.5) {
    // Screen-space height derivatives → proper bump (works on thin blades)
    float hX = foliageHeightUv(vFoliageUv + dFdx(vFoliageUv));
    float hY = foliageHeightUv(vFoliageUv + dFdy(vFoliageUv));
    dHdxy = vec2(hX - hC, hY - hC) * uFoliageBump * 1.6;
  } else {
    float e = 0.04;
    float nL = foliageHeightPos(vFoliagePos + vec3(-e, 0.0, 0.0));
    float nR = foliageHeightPos(vFoliagePos + vec3( e, 0.0, 0.0));
    float nD = foliageHeightPos(vFoliagePos + vec3(0.0, -e, 0.0));
    float nU = foliageHeightPos(vFoliagePos + vec3(0.0,  e, 0.0));
    dHdxy = vec2(nL - nR, nD - nU) * uFoliageBump * 0.9;
  }
  vec3 surfPos = vViewPosition;
  vec3 sigmaX = dFdx(surfPos);
  vec3 sigmaY = dFdy(surfPos);
  vec3 N = normalize(normal);
  vec3 R1 = cross(sigmaY, N);
  vec3 R2 = cross(N, sigmaX);
  float det = dot(sigmaX, R1);
  vec3 grad = sign(det) * (dHdxy.x * R1 + dHdxy.y * R2);
  normal = normalize(abs(det) * N - grad);
}`
        );
    };
    mat.customProgramCacheKey = () =>
      `foliage-detail-v9-${profile}-${detailStrength.toFixed(2)}-${bumpStrength.toFixed(2)}-${(opts.windBend ?? 0.18).toFixed(2)}`;
  }
  return mat;
}

/** @deprecated materials now carry wind via foliage profile; kept for asset imports */
export function applyWindSway(material) {
  return material;
}

/** Advance grass blade vertex-wind uniforms (call once per frame). */
export function tickWindMaterials(t = 0) {
  for (const u of foliageWindUniforms) u.time.value = t;
}

/**
 * Soft petal with rounded outline + slight Z cup.
 */
export function softPetalGeometry(opts = {}) {
  const length = opts.length ?? 0.12;
  const width = opts.width ?? 0.08;
  const tipSharp = opts.tipSharp ?? 0.2;
  const segs = Math.max(6, opts.segs ?? 10);
  const cup = opts.cup ?? 0.022;
  const cBase = opts.colorBase != null ? new THREE.Color(opts.colorBase) : null;
  const cTip = opts.colorTip != null ? new THREE.Color(opts.colorTip) : null;
  const useColor = Boolean(cBase && cTip);
  const tmp = new THREE.Color();

  const positions = [0, length * 0.12, cup * 0.35];
  const uvs = [0.5, 0.12];
  const colors = useColor ? [cBase.r, cBase.g, cBase.b] : null;
  const outline = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const halfW =
      (width * 0.5) *
      Math.pow(Math.sin(u * Math.PI), 0.72) *
      (1 - tipSharp * Math.pow(u, 2.2));
    const py = length * (0.02 + 0.98 * u);
    const pz = Math.sin(u * Math.PI) * cup;
    outline.push([-halfW, py, pz * 0.4, 0, u]);
  }
  for (let i = segs; i >= 0; i--) {
    const u = i / segs;
    const halfW =
      (width * 0.5) *
      Math.pow(Math.sin(u * Math.PI), 0.72) *
      (1 - tipSharp * Math.pow(u, 2.2));
    const py = length * (0.02 + 0.98 * u);
    const pz = Math.sin(u * Math.PI) * cup;
    outline.push([halfW, py, pz * 0.4, 1, u]);
  }

  for (const p of outline) {
    positions.push(p[0], p[1], p[2]);
    uvs.push(p[3], p[4]);
    if (useColor) {
      tmp.copy(cBase).lerp(cTip, p[1] / length);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const indices = [];
  const rimStart = 1;
  const rimCount = outline.length;
  for (let i = 0; i < rimCount; i++) {
    indices.push(0, rimStart + i, rimStart + ((i + 1) % rimCount));
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (useColor) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Tapered grass/leaf ribbon.
 * Rest pose follows common real-time grass practice: sideways lean ∝ t² (stiff root,
 * flexible tip) and tip drop ∝ lean² so the blade does not stretch when bent.
 * `lean` / `arch` are fractions of blade height.
 */
export function softBladeGeometry(opts = {}) {
  const height = opts.height ?? 0.4;
  const width = opts.width ?? 0.012;
  const leanFrac = opts.lean ?? 0.42;
  const lean = leanFrac * height;
  const segs = Math.max(3, opts.segs ?? 6);
  const arch = (opts.arch ?? 0.2) * height;
  // Optional soft midrib fold (grass). Keep shallow — deep V reads as a jagged crease.
  const fold = Boolean(opts.fold);
  const rib = opts.rib ?? (fold ? Math.max(width * 0.45, 0.0028) : 0);
  const cBase = opts.colorBase != null ? new THREE.Color(opts.colorBase) : null;
  const cTip = opts.colorTip != null ? new THREE.Color(opts.colorTip) : null;
  const useColor = Boolean(cBase && cTip);
  const tmp = new THREE.Color();

  const positions = [];
  const uvs = [];
  const colors = useColor ? [] : null;
  const indices = [];
  const cols = fold ? 3 : 2;

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    // More samples near the tip where curvature is highest → smoother silhouette
    const t = 1 - Math.pow(1 - u, 1.35);
    // Tip-heavier cantilever (stiff base, flexible tip)
    const curve = t * t * (0.28 + 0.72 * t);
    const w = width * (1 - t * 0.92) * (0.65 + 0.35 * Math.sin(Math.PI * Math.min(1, t * 1.15)));
    const xLean = lean * curve;
    // Length preservation: bent tip sits lower (≈ lean² · curve · 0.35 · H)
    const y = height * t - leanFrac * leanFrac * curve * 0.35 * height;
    const zArch = Math.sin(t * Math.PI) * arch + lean * 0.14 * curve;
    if (fold) {
      const ribZ = zArch + rib * (1 - t * 0.85);
      positions.push(-w + xLean, y, zArch, xLean, y, ribZ, w + xLean, y, zArch);
      uvs.push(0, t, 0.5, t, 1, t);
      if (useColor) {
        tmp.copy(cBase).lerp(cTip, t);
        const dark = tmp.clone().multiplyScalar(0.9);
        colors.push(tmp.r, tmp.g, tmp.b, dark.r, dark.g, dark.b, tmp.r, tmp.g, tmp.b);
      }
    } else {
      positions.push(-w + xLean, y, zArch, w + xLean, y, zArch);
      uvs.push(0, t, 1, t);
      if (useColor) {
        tmp.copy(cBase).lerp(cTip, t);
        colors.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
      }
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = i * cols;
    const b = (i + 1) * cols;
    if (fold) {
      indices.push(a, a + 1, b, a + 1, b + 1, b);
      indices.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
    } else {
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const tipCurve = 1;
  const tipX = lean * tipCurve + 0.001;
  const tipY = height - leanFrac * leanFrac * tipCurve * 0.35 * height;
  const tipZ = arch * 0.12 + lean * 0.14 * tipCurve + (fold ? rib * 0.12 : 0);
  positions.push(tipX, tipY, tipZ);
  uvs.push(0.5, 1);
  if (useColor) colors.push(cTip.r, cTip.g, cTip.b);
  const tip = positions.length / 3 - 1;
  const last = segs * cols;
  if (fold) indices.push(last, last + 1, tip, last + 1, last + 2, tip);
  else indices.push(last, last + 1, tip);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (useColor) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Single vertical grass card (1 quad = 2 tris). UV: u across, v up (root→tip).
 * @param {{ height?: number, width?: number, yaw?: number }} [opts]
 */
export function grassCardGeometry(opts = {}) {
  const height = opts.height ?? 0.5;
  const width = opts.width ?? 0.32;
  const yaw = opts.yaw ?? 0;
  const hw = width * 0.5;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Local X offset rotated around Y into XZ
  const x0 = -hw * c;
  const z0 = hw * s;
  const x1 = hw * c;
  const z1 = -hw * s;
  const positions = [
    x0, 0, z0,
    x1, 0, z1,
    x1, height, z1,
    x0, height, z0
  ];
  const uvs = [0, 0, 1, 0, 1, 1, 0, 1];
  const indices = [0, 1, 2, 0, 2, 3];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Far-LOD tuft: crossed cards (2–3 quads) so the silhouette reads from all angles.
 * @param {{ height?: number, width?: number, cards?: 2|3 }} [opts]
 */
export function grassCardTuftGeometry(opts = {}) {
  const height = opts.height ?? 0.5;
  const width = opts.width ?? 0.34;
  const cards = opts.cards === 3 ? 3 : 2;
  const geos = [];
  for (let i = 0; i < cards; i++) {
    geos.push(
      grassCardGeometry({
        height,
        width: width * (i === 0 ? 1 : 0.92),
        yaw: (i / cards) * Math.PI
      })
    );
  }
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return grassCardGeometry({ height, width });
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Alpha-clipped procedural grass on a card (far LOD). Blade shapes live in the
 * fragment shader — geometry is just square faces.
 * @param {{
 *   color?: number|string,
 *   tipColor?: number|string,
 *   windBend?: number,
 *   bladeCount?: number,
 *   roughness?: number,
 *   emissiveLift?: number,
 *   emissiveIntensity?: number
 * }} [opts]
 */
export function grassCardMaterial(opts = {}) {
  const color = new THREE.Color(opts.color ?? 0x6b8e23);
  const tipColor = new THREE.Color(opts.tipColor ?? opts.color ?? 0x7a9e2e);
  const windBend = opts.windBend ?? 0.32;
  const bladeCount = Math.max(3, Math.min(8, opts.bladeCount ?? 5));
  const emissiveLift = opts.emissiveLift ?? 0;
  const mat = new THREE.MeshStandardMaterial({
    color,
    // No emissive boost — overlapping cards + IBL were reading as a neon far wall
    emissive: emissiveLift > 0 ? color.clone().multiplyScalar(emissiveLift) : new THREE.Color(0x000000),
    emissiveIntensity: emissiveLift > 0 ? (opts.emissiveIntensity ?? 0.16) : 0,
    roughness: opts.roughness ?? 0.8,
    metalness: 0,
    side: THREE.DoubleSide,
    alphaTest: 0.5,
    transparent: false,
    depthWrite: true
  });
  mat.defines = { ...(mat.defines ?? {}), USE_UV: '' };
  const windU = { time: { value: 0 }, amp: { value: windBend } };
  foliageWindUniforms.add(windU);
  mat.userData.foliageWind = windU;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windU.time;
    shader.uniforms.uWindAmp = windU.amp;
    shader.uniforms.uCardTip = { value: tipColor };
    shader.uniforms.uBladeCount = { value: bladeCount };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec2 vCardUv;
uniform float uWindTime;
uniform float uWindAmp;
${WIND_PRESSURE_GLSL}`
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vCardUv = uv;
// Same local-space ≤60°-from-vertical clamp as ribbon grass
{
  float t2 = uv.y * uv.y;
  vec4 rootW4 = vec4(0.0, 0.0, 0.0, 1.0);
  #ifdef USE_INSTANCING
    rootW4 = instanceMatrix * rootW4;
  #endif
  rootW4 = modelMatrix * rootW4;
  vec3 wind = sampleWindPressureGLSL(rootW4.xyz, uWindTime);
  float gust = length(wind.xz);
  vec3 windL;
  #ifdef USE_INSTANCING
    mat3 iR = mat3(instanceMatrix);
    float s2 = max(dot(iR[0], iR[0]), 1e-5);
    windL = transpose(iR) * vec3(wind.x, 0.0, wind.z) / s2;
  #else
    mat3 mR = mat3(modelMatrix);
    float s2m = max(dot(mR[0], mR[0]), 1e-5);
    windL = transpose(mR) * vec3(wind.x, 0.0, wind.z) / s2m;
  #endif
  vec2 wdir = length(windL.xz) > 1e-5 ? normalize(windL.xz) : vec2(1.0, 0.0);
  float ang = min(gust * uWindAmp * 0.2, 1.04719755) * t2;
  float lift = max(transformed.y, 0.0);
  transformed.x += wdir.x * lift * sin(ang);
  transformed.z += wdir.y * lift * sin(ang);
  transformed.y += lift * (cos(ang) - 1.0);
}`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec2 vCardUv;
uniform vec3 uCardTip;
uniform float uBladeCount;
float cardHash(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}
// Procedural blade silhouettes packed into the card UV
float grassCardMask(vec2 uv) {
  float m = 0.0;
  float n = max(uBladeCount, 1.0);
  for (int i = 0; i < 8; i++) {
    if (float(i) >= n) break;
    float fi = float(i);
    float cx = (fi + 0.5) / n + (cardHash(fi + 1.7) - 0.5) * 0.08;
    float lean = (cardHash(fi + 3.1) - 0.5) * 0.12 * uv.y;
    float across = abs(uv.x - cx - lean);
    // Thin blades — closer to sparse ribbon silhouette, not a filled hedge
    float halfW = mix(0.1, 0.022, pow(uv.y, 1.1)) * (0.95 / sqrt(n));
    float blade = 1.0 - smoothstep(halfW * 0.55, halfW, across);
    blade *= 1.0 - smoothstep(0.88, 1.0, uv.y);
    blade *= smoothstep(0.0, 0.05, uv.y);
    m = max(m, blade);
  }
  return m;
}`
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float mask = grassCardMask(vCardUv);
  diffuseColor.a *= mask;
  float tip = smoothstep(0.3, 0.95, vCardUv.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, uCardTip, tip * 0.08);
  // Match near-LOD average shading (ribbons self-shadow; cards need a value pull-down)
  diffuseColor.rgb *= 0.78;
}`
      );
  };
  mat.customProgramCacheKey = () =>
    `grass-card-v6-${bladeCount}-${windBend.toFixed(2)}-${color.getHexString()}-${tipColor.getHexString()}`;
  return mat;
}

function buildTaperedTube(curve, tubular, radial, r0, r1) {
  const positions = [];
  const normals = [];
  const indices = [];
  const frames = curve.computeFrenetFrames(tubular, false);
  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = THREE.MathUtils.lerp(r0, r1, t);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const cx = Math.cos(a);
      const sx = Math.sin(a);
      const nx = N.x * cx + B.x * sx;
      const ny = N.y * cx + B.y * sx;
      const nz = N.z * cx + B.z * sx;
      positions.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
      normals.push(nx, ny, nz);
    }
  }
  for (let i = 0; i < tubular; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      const c = (i + 1) * radial + ((j + 1) % radial);
      const d = (i + 1) * radial + j;
      indices.push(a, b, d, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

export function makeStemCurve(opts = {}) {
  const height = opts.height ?? 0.3;
  const bend = opts.bend ?? 0.035;
  return new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(bend * 0.7, height * 0.48, bend * 0.25),
    new THREE.Vector3(bend * 0.12, height, 0)
  );
}

export function stemPoint(curve, t = 1) {
  return curve.getPointAt(THREE.MathUtils.clamp(t, 0, 1));
}

export function stemTangent(curve, t = 1) {
  return curve.getTangentAt(THREE.MathUtils.clamp(t, 0, 1)).normalize();
}

export function curvedStemGeometry(opts = {}) {
  const height = opts.height ?? 0.3;
  const radiusTop = opts.radiusTop ?? 0.0025;
  const radiusBottom = opts.radiusBottom ?? 0.004;
  const radial = Math.max(3, opts.radial ?? 5);
  const tubular = Math.max(3, opts.tubular ?? 6);
  const path = opts.curve ?? makeStemCurve({ height, bend: opts.bend ?? 0.035 });
  return buildTaperedTube(path, tubular, radial, radiusBottom, radiusTop);
}

export function pedicelGeometry(from, to, opts = {}) {
  const radial = opts.radial ?? 3;
  const radius = opts.radius ?? 0.0012;
  const len = Math.max(from.distanceTo(to), 1e-5);
  return new THREE.CylinderGeometry(radius * 0.7, radius, len, radial, 1, true);
}

export function placePedicel(mesh, from, to) {
  const mid = from.clone().add(to).multiplyScalar(0.5);
  mesh.position.copy(mid);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  return mesh;
}

export function smallBlossomGroup(opts = {}) {
  const size = opts.size ?? 0.025;
  const segs = opts.segs ?? 6;
  const primary = opts.primary ?? 0x5dade2;
  const secondary = opts.secondary ?? 0xf4d03f;
  const g = new THREE.Group();
  const petalMat = foliageMaterial({ color: primary, roughness: 0.85 });
  const eyeMat = foliageMaterial({ color: secondary, roughness: 0.7, doubleSide: false });
  for (let i = 0; i < 5; i++) {
    const mesh = new THREE.Mesh(
      softPetalGeometry({ length: size, width: size * 0.68, segs, tipSharp: 0.28, cup: size * 0.35 }),
      petalMat
    );
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = (i / 5) * Math.PI * 2;
    mesh.rotation.x = -0.55;
    g.add(mesh);
  }
  const eye = new THREE.Mesh(new THREE.SphereGeometry(size * 0.16, 5, 4), eyeMat);
  eye.position.y = size * 0.06;
  g.add(eye);
  return g;
}

export function softBellGeometry(opts = {}) {
  const length = opts.length ?? 0.06;
  const radius = opts.radius ?? 0.018;
  const radial = opts.radial ?? 6;
  const tubular = opts.tubular ?? 6;
  const throat = opts.throat ?? 0.45;
  const path = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.002, length * 0.25, 0.004),
    new THREE.Vector3(0.008, length * 0.65, 0.018),
    new THREE.Vector3(0.004, length, 0.01)
  );
  return buildTaperedTube(path, tubular, radial, radius * throat, radius * 1.15);
}

export function placeAlong(obj, point, tangent) {
  obj.position.copy(point);
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent.clone().normalize());
  return obj;
}

/** Shift a group so its world AABB sits on y=0 (local). */
export function groundGroupToOrigin(group) {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  if (!Number.isFinite(box.min.y)) return box;
  if (Math.abs(box.min.y) > 1e-5) {
    group.position.y -= box.min.y;
    group.updateMatrixWorld(true);
  }
  return new THREE.Box3().setFromObject(group);
}

/**
 * Fit a single (non-LOD) group to scaleM and ground it.
 * LOD roots are fitted inside assembleLodAsset — this is a no-op for them.
 */
export function groundAndFit(root, scaleM) {
  if (root?.isLOD) return root;
  const box = new THREE.Box3().setFromObject(root);
  const sizeY = box.max.y - box.min.y;
  if (sizeY > 1e-6) root.scale.setScalar(scaleM / sizeY);
  root.updateMatrixWorld(true);
  groundGroupToOrigin(root);
  return root;
}
