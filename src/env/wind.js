import * as THREE from 'three';
import { WIND_AMBIENT_MPS, WIND_GUST_MPS } from '../units.js';

const _out = new THREE.Vector3();

/**
 * Shared world wind field W(x,y,z,t) in m·s⁻¹.
 * Ambient breeze + multi-scale gusts + drifting horizontal eddies so grass, moss,
 * petals and branches stay coherent but the air visibly swirls (§7.4).
 *
 * @param {number} x metres
 * @param {number} y metres
 * @param {number} z metres
 * @param {number} t seconds
 * @param {THREE.Vector3} [target]
 * @returns {THREE.Vector3} wind velocity (m·s⁻¹)
 */
export function sampleWind(x, y, z, t, target = _out) {
  const ax = WIND_AMBIENT_MPS;
  const az = WIND_AMBIENT_MPS * 0.17;
  const gustScale = (WIND_GUST_MPS - WIND_AMBIENT_MPS) * 0.55;

  // Macro gust (wavelength ~12–18 m, period ~4–6 s)
  const g1 =
    Math.sin(x * 0.085 + z * 0.055 + t * 1.15) *
    Math.sin(z * 0.07 - t * 0.65);
  // Mid gust (wavelength ~4–7 m)
  const gMid =
    Math.sin(x * 0.22 - z * 0.18 + t * 1.9) *
    Math.cos(z * 0.19 + x * 0.11 - t * 1.35);
  // Micro flutter (wavelength ~1.5–3 m)
  const g2 =
    Math.sin(x * 0.55 + z * 0.42 + t * 3.4) *
    Math.cos(z * 0.48 - x * 0.22 + t * 2.1);

  // Drifting horizontal eddies (vortex-like crossflow). Two centres wander so the
  // park breeze never reads as a single axis.
  const e1x = Math.sin(z * 0.14 + t * 0.62) * Math.cos(x * 0.09 - t * 0.41);
  const e1z = Math.cos(x * 0.13 - t * 0.55) * Math.sin(z * 0.1 + t * 0.48);
  const e2x = Math.sin(z * 0.31 - t * 1.15) * Math.cos(x * 0.27 + t * 0.88);
  const e2z = Math.cos(x * 0.29 + t * 1.05) * Math.sin(z * 0.25 - t * 0.92);
  // Soft local whirl around a slowly roaming centre (~25 m wander)
  const cx = Math.sin(t * 0.11) * 18 + Math.sin(t * 0.037) * 9;
  const cz = Math.cos(t * 0.09) * 16 + Math.cos(t * 0.029) * 7;
  const dx = x - cx;
  const dz = z - cz;
  const r2 = dx * dx + dz * dz + 12;
  const whirl = (1.8 / r2) * (0.65 + 0.35 * Math.sin(t * 0.7 + x * 0.05));
  const wvx = -dz * whirl + 0.55 * e1x + 0.3 * e2x;
  const wvz = dx * whirl + 0.55 * e1z + 0.3 * e2z;

  // Mild height shear: freer flow above ~1 m; eddies strengthen slightly with height
  const shear = 1.0 + Math.min(Math.max(y, 0) * 0.08, 0.35);
  const eddyH = 0.75 + Math.min(Math.max(y, 0) * 0.06, 0.45);

  const gust = 0.55 * g1 + 0.28 * gMid + 0.17 * g2;
  const wx = (ax + gustScale * (0.7 * gust + 0.85 * wvx * eddyH)) * shear;
  const wz = (az + gustScale * (0.55 * gust * 0.9 + 0.85 * wvz * eddyH)) * shear;
  // Vertical puff stays small (grass bends in XZ); petals add their own curl lift
  const wy = (0.045 * g2 + 0.03 * gMid + 0.04 * e1x) * shear;

  return target.set(wx, wy, wz);
}

/**
 * Coherent pressure-wave wind for vegetation lean.
 * Samples on a coarse XZ grid so nearby plants share the same gust and move in unison;
 * micro flutter is dropped so the wave front reads clearly across a meadow.
 *
 * @param {number} x metres
 * @param {number} y metres
 * @param {number} z metres
 * @param {number} t seconds
 * @param {THREE.Vector3} [target]
 * @returns {THREE.Vector3}
 */
export function sampleWindPressure(x, y, z, t, target = _out) {
  const cell = 1.85;
  const qx = Math.round(x / cell) * cell;
  const qz = Math.round(z / cell) * cell;
  const ax = WIND_AMBIENT_MPS;
  const az = WIND_AMBIENT_MPS * 0.17;
  const gustScale = (WIND_GUST_MPS - WIND_AMBIENT_MPS) * 0.72;

  // Travelling pressure fronts (~10–16 m wavelength)
  const wave =
    Math.sin(qx * 0.09 + qz * 0.06 + t * 1.05) *
    Math.sin(qz * 0.075 - t * 0.58 + 0.4);
  const wave2 =
    Math.sin(qx * 0.16 - qz * 0.12 + t * 1.55) *
    Math.cos(qz * 0.14 + qx * 0.08 - t * 1.1);

  const shear = 1.0 + Math.min(Math.max(y, 0) * 0.06, 0.28);
  const gust = 0.72 * wave + 0.28 * wave2;
  const wx = (ax + gustScale * gust) * shear;
  const wz = (az + gustScale * gust * 0.88) * shear;
  const wy = 0.02 * wave2 * shear;
  return target.set(wx, wy, wz);
}

/** Coherent pressure-wave wind for grass blade vertex bend (cell-quantized). */
export const WIND_PRESSURE_GLSL = /* glsl */ `
vec3 sampleWindPressureGLSL(vec3 p, float t) {
  float cell = 1.85;
  float qx = floor(p.x / cell + 0.5) * cell;
  float qz = floor(p.z / cell + 0.5) * cell;
  float ax = ${WIND_AMBIENT_MPS.toFixed(4)};
  float az = ${(WIND_AMBIENT_MPS * 0.17).toFixed(4)};
  float gustScale = ${((WIND_GUST_MPS - WIND_AMBIENT_MPS) * 0.72).toFixed(4)};
  float wave = sin(qx * 0.09 + qz * 0.06 + t * 1.05) * sin(qz * 0.075 - t * 0.58 + 0.4);
  float wave2 = sin(qx * 0.16 - qz * 0.12 + t * 1.55) * cos(qz * 0.14 + qx * 0.08 - t * 1.1);
  float shear = 1.0 + clamp(p.y * 0.06, 0.0, 0.28);
  float gust = 0.72 * wave + 0.28 * wave2;
  float wx = (ax + gustScale * gust) * shear;
  float wz = (az + gustScale * gust * 0.88) * shear;
  return vec3(wx, 0.0, wz);
}
`;

/** GLSL snippet mirroring sampleWind for vertex shaders (world-space metres, t in seconds). */
export const WIND_GLSL = /* glsl */ `
vec3 sampleWindGLSL(vec3 p, float t) {
  float ax = ${WIND_AMBIENT_MPS.toFixed(4)};
  float az = ${(WIND_AMBIENT_MPS * 0.17).toFixed(4)};
  float gustScale = ${((WIND_GUST_MPS - WIND_AMBIENT_MPS) * 0.55).toFixed(4)};
  float g1 = sin(p.x * 0.085 + p.z * 0.055 + t * 1.15) * sin(p.z * 0.07 - t * 0.65);
  float gMid = sin(p.x * 0.22 - p.z * 0.18 + t * 1.9) * cos(p.z * 0.19 + p.x * 0.11 - t * 1.35);
  float g2 = sin(p.x * 0.55 + p.z * 0.42 + t * 3.4) * cos(p.z * 0.48 - p.x * 0.22 + t * 2.1);
  float e1x = sin(p.z * 0.14 + t * 0.62) * cos(p.x * 0.09 - t * 0.41);
  float e1z = cos(p.x * 0.13 - t * 0.55) * sin(p.z * 0.1 + t * 0.48);
  float e2x = sin(p.z * 0.31 - t * 1.15) * cos(p.x * 0.27 + t * 0.88);
  float e2z = cos(p.x * 0.29 + t * 1.05) * sin(p.z * 0.25 - t * 0.92);
  float cx = sin(t * 0.11) * 18.0 + sin(t * 0.037) * 9.0;
  float cz = cos(t * 0.09) * 16.0 + cos(t * 0.029) * 7.0;
  float dx = p.x - cx;
  float dz = p.z - cz;
  float r2 = dx * dx + dz * dz + 12.0;
  float whirl = (1.8 / r2) * (0.65 + 0.35 * sin(t * 0.7 + p.x * 0.05));
  float wvx = -dz * whirl + 0.55 * e1x + 0.3 * e2x;
  float wvz = dx * whirl + 0.55 * e1z + 0.3 * e2z;
  float shear = 1.0 + clamp(p.y * 0.08, 0.0, 0.35);
  float eddyH = 0.75 + clamp(p.y * 0.06, 0.0, 0.45);
  float gust = 0.55 * g1 + 0.28 * gMid + 0.17 * g2;
  float wx = (ax + gustScale * (0.7 * gust + 0.85 * wvx * eddyH)) * shear;
  float wz = (az + gustScale * (0.55 * gust * 0.9 + 0.85 * wvz * eddyH)) * shear;
  float wy = (0.045 * g2 + 0.03 * gMid + 0.04 * e1x) * shear;
  return vec3(wx, wy, wz);
}
`;
