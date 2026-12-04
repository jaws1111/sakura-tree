import * as THREE from 'three';
import { WIND_GLSL, sampleWind } from './wind.js';
import { SWAY_U } from './sceneUniforms.js';

/**
 * Tree wind sway: ONE smooth displacement field D(p, t) evaluated identically by
 *   • the bark vertex shader, • the blossom vertex shader (at the instance centre), • the shadow depth shaders,
 *   • and on the CPU (petal spawn points).
 * Because D varies slowly in space (wavelength ≫ a twig), a blossom stays attached to its twig without any per-vertex
 * bookkeeping. Roots and the collar do not move; the crown moves most (quadratic in height).
 */
export const SWAY_GLSL = /* glsl */ `
${WIND_GLSL}
uniform float uSwayTime;
uniform float uSwayAmp;
uniform float uSwayTreeH;
uniform float uSwayCrownR;
uniform float uSwayForkY;
vec3 skSway(vec3 p) {
  float y0 = uSwayForkY * 0.3;
  float hN = clamp((p.y - y0) / max(uSwayTreeH - y0, 1.0), 0.0, 1.2);
  float trunk = hN * hN;
  vec3 w = sampleWindGLSL(vec3(0.0, p.y, 0.0), uSwayTime);
  float wl = length(w.xz);
  vec2 wd = w.xz / max(wl, 0.25);
  float rad = clamp(length(p.xz) / max(uSwayCrownR, 1.0), 0.0, 1.4);
  vec2 lean = w.xz * 0.028 * trunk * uSwayAmp;
  float ph = p.x * 0.55 + p.z * 0.4 + p.y * 0.25;
  float limb = 0.6 * sin(uSwayTime * 1.35 + ph) + 0.4 * sin(uSwayTime * 2.2 + ph * 1.7);
  vec2 limbD = wd * limb * (0.006 + 0.012 * wl) * trunk * (0.4 + rad) * uSwayAmp;
  vec2 side = vec2(-wd.y, wd.x) * sin(uSwayTime * 1.05 + ph * 0.8 + 1.7) * 0.004 * wl * trunk * rad * uSwayAmp;
  vec2 xz = lean + limbD + side;
  return vec3(xz.x, -(length(lean) + length(limbD)) * 0.12, xz.y);
}
`;

const _w = new THREE.Vector3();

/**
 * CPU mirror of skSway (same constants). Writes into `out` and returns it.
 * @param {number} x @param {number} y @param {number} z metres
 * @param {number} t seconds
 * @param {{x:number,y:number,z:number}} out
 */
export function swayOffset(x, y, z, t, out = { x: 0, y: 0, z: 0 }) {
  const amp = SWAY_U.uSwayAmp.value;
  const H = SWAY_U.uSwayTreeH.value;
  const R = SWAY_U.uSwayCrownR.value;
  const y0 = SWAY_U.uSwayForkY.value * 0.3;
  const hN = Math.min(Math.max((y - y0) / Math.max(H - y0, 1), 0), 1.2);
  const trunk = hN * hN;
  if (trunk <= 0 || amp <= 0) {
    out.x = out.y = out.z = 0;
    return out;
  }
  sampleWind(0, y, 0, t, _w);
  const wl = Math.hypot(_w.x, _w.z);
  const wdx = _w.x / Math.max(wl, 0.25);
  const wdz = _w.z / Math.max(wl, 0.25);
  const rad = Math.min(Math.max(Math.hypot(x, z) / Math.max(R, 1), 0), 1.4);
  const lx = _w.x * 0.028 * trunk * amp;
  const lz = _w.z * 0.028 * trunk * amp;
  const ph = x * 0.55 + z * 0.4 + y * 0.25;
  const limb = 0.6 * Math.sin(t * 1.35 + ph) + 0.4 * Math.sin(t * 2.2 + ph * 1.7);
  const lk = limb * (0.006 + 0.012 * wl) * trunk * (0.4 + rad) * amp;
  const sd = Math.sin(t * 1.05 + ph * 0.8 + 1.7) * 0.004 * wl * trunk * rad * amp;
  const ox = lx + wdx * lk - wdz * sd;
  const oz = lz + wdz * lk + wdx * sd;
  out.x = ox;
  out.z = oz;
  out.y = -(Math.hypot(lx, lz) + Math.abs(lk)) * 0.12;
  return out;
}

/** Bind the shared sway uniforms into a compiled shader. */
export function bindSwayUniforms(shader) {
  shader.uniforms.uSwayTime = SWAY_U.uSwayTime;
  shader.uniforms.uSwayAmp = SWAY_U.uSwayAmp;
  shader.uniforms.uSwayTreeH = SWAY_U.uSwayTreeH;
  shader.uniforms.uSwayCrownR = SWAY_U.uSwayCrownR;
  shader.uniforms.uSwayForkY = SWAY_U.uSwayForkY;
}

/**
 * Depth material (shadow pass) that applies the same sway as the bark so the shadow follows the geometry.
 * @returns {THREE.MeshDepthMaterial}
 */
export function createSwayDepthMaterial() {
  // BasicDepthPacking — shadow maps use a DepthTexture; RGBA packing leaves empty depths
  const m = new THREE.MeshDepthMaterial({
    depthPacking: THREE.BasicDepthPacking,
    // Tiny offset fights contact acne on thick bark without wiping thin twigs
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1
  });
  m.onBeforeCompile = (shader) => {
    bindSwayUniforms(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SWAY_GLSL}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed += skSway((modelMatrix * vec4(transformed, 1.0)).xyz);`
      );
  };
  m.customProgramCacheKey = () => 'sakura-sway-depth-v3-basic-po';
  return m;
}
