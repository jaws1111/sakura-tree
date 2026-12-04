import * as THREE from 'three';

/**
 * Process-wide uniform objects shared by every environment shader (terrain haze, sky, blossoms, moss …).
 * The Atmosphere writes `.value` each frame; materials reference the *objects*, so no per-material updates.
 */
export const ATMOS_U = {
  uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.5).normalize() },
  /** direction *towards* the active key light (sun by day, moon by night) */
  uKeyDir: { value: new THREE.Vector3(0.3, 0.8, 0.5).normalize() },
  uMoonDir: { value: new THREE.Vector3(-0.3, -0.8, -0.5).normalize() },
  /** colour × intensity of the key light, normalised so 1.0 ≈ the pre-v1.2 midday sun */
  uSunLight: { value: new THREE.Color(1, 1, 1) },
  /** sky / ambient colour × intensity, normalised so 1.0 ≈ the pre-v1.2 hemisphere light */
  uSkyLight: { value: new THREE.Color(1, 1, 1) },
  uGroundLight: { value: new THREE.Color(0.4, 0.35, 0.3) },
  uHazeColor: { value: new THREE.Color(0.65, 0.78, 0.9) },
  uHazeSunColor: { value: new THREE.Color(1.0, 0.9, 0.7) },
  uHazeDensity: { value: 0.00028 },
  uHazeK: { value: 0.0042 },
  uNight: { value: 0 },
  uTime: { value: 0 }
};

/** Tree wind sway (bark, blossoms, shadow depth). Amplitudes in metres per (m/s) of wind. */
export const SWAY_U = {
  uSwayTime: { value: 0 },
  uSwayAmp: { value: 1 },
  uSwayTreeH: { value: 9 },
  uSwayCrownR: { value: 4 },
  uSwayForkY: { value: 2 }
};
