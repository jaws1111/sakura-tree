import * as THREE from 'three';
import { fbm2, noise2, smoothstep, clamp01 } from './noise.js';
import { heightAt } from './terrain.js';

/**
 * Low-resolution "ecology" control map for the near meadow (64 m around the tree).
 *   R moss suitability · G dry-grass amount · B bare soil · A flower density
 * Sampled on the CPU (grass / moss / petal placement) *and* as a texture in the ground shader, so the
 * blades, moss cushions and the painted ground always agree.
 */
export const GROUND_MAP_HALF_M = 32;
const RES = 256;

export class GroundMaps {
  constructor({ seed = 1 } = {}) {
    this.seed = seed;
    this.half = GROUND_MAP_HALF_M;
    this.data = new Uint8Array(RES * RES * 4);
    this.f = new Float32Array(RES * RES * 4);
    this.texture = new THREE.DataTexture(this.data, RES, RES, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.NoColorSpace;
    /** crown radius used to place the shaded moss ring */
    this.crownRadiusM = 4;
    /** @type {Array<{x:number, z:number, r?:number}>} */
    this.trees = [{ x: 0, z: 0, r: 4 }];
    /** @type {{ paths: Array<{samples: Array<{x:number,z:number}>, halfW: number}>, river: {samples: Array<{x:number,z:number}>, halfW: number}|null }} */
    this.corridors = { paths: [], river: null };
    this.rebuild();
  }

  setCrownRadius(r) {
    if (Math.abs(r - this.crownRadiusM) < 1e-3) return;
    this.crownRadiusM = r;
    if (this.trees.length) this.trees[0].r = r;
    this.rebuild();
  }

  /** Update hero and companion tree footprints so moss rings and root collars follow moved trees. */
  setTrees(trees = [], { rebuild = true } = {}) {
    this.trees = trees.length
      ? trees.map((t) => ({ x: Number(t.x) || 0, z: Number(t.z) || 0, r: Number(t.r) || this.crownRadiusM }))
      : [{ x: 0, z: 0, r: this.crownRadiusM }];
    if (rebuild) this.rebuild();
  }

  /** Register path and river corridors so grass tufts clear paths/beds and moss hugs damp banks. */
  setCorridors({ paths = [], river = null } = {}, { rebuild = true } = {}) {
    this.corridors = { paths, river };
    if (rebuild) this.rebuild();
  }

  #polyDist(x, z, samples) {
    if (!samples || samples.length < 2) return Infinity;
    let best = Infinity;
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const ab2 = abx * abx + abz * abz || 1e-8;
      let t = ((x - a.x) * abx + (z - a.z) * abz) / ab2;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
      if (d < best) best = d;
    }
    return best;
  }

  /** Pure function of position — used to fill the grid. */
  #evaluate(x, z, out) {
    const s = this.seed;
    const dOrigin = Math.hypot(x, z);

    let ring = 0;
    let collar = 0;
    for (let i = 0; i < this.trees.length; i++) {
      const tr = this.trees[i];
      const dt = Math.hypot(x - tr.x, z - tr.z);
      const R = tr.r || this.crownRadiusM;
      const rVal = smoothstep(0.25, 0.9, dt) * (1 - smoothstep(R * 0.9, R * 2.1 + 2, dt));
      const cVal = Math.exp(-Math.pow((dt - 0.5) / 0.38, 2));
      if (rVal > ring) ring = rVal;
      if (cVal > collar) collar = cVal;
    }

    const patch = 0.5 + 0.5 * fbm2(x * 0.42 + 3.1 * s, z * 0.42 - 1.7, 4, 5 + s);
    const fine = 0.5 + 0.5 * noise2(x * 2.3, z * 2.3, 9 + s);
    // damp hollows (the undulation is slightly lower than its surroundings)
    const h = heightAt(x, z);
    const hollow = smoothstep(0.04, -0.2, h) * (1 - smoothstep(8, 22, dOrigin));
    let moss = clamp01(ring * (0.28 + 0.8 * patch) + 0.35 * hollow * patch + 0.12 * fine * ring);

    const dryN = 0.5 + 0.5 * fbm2(x * 0.065 + 40, z * 0.065 - 12, 3, 31 + s);
    const dry = smoothstep(0.5, 0.78, dryN) * (1 - 0.85 * ring) * 0.9;

    const soilN = 0.5 + 0.5 * fbm2(x * 0.55 - 8, z * 0.55 + 21, 3, 71 + s);
    let soil = clamp01(smoothstep(0.66, 0.84, soilN) * 0.65 * (1 - moss * 0.6) + collar * 0.95);

    // Flower meadows: open sunny patches + soft drifts along the sandō (south/east)
    const flN = 0.5 + 0.5 * fbm2(x * 0.18 + 77, z * 0.18 + 5, 3, 91 + s);
    const flN2 = 0.5 + 0.5 * fbm2(x * 0.09 - 12, z * 0.09 + 40, 2, 101 + s);
    const pathDrift = smoothstep(2.2, 0.6, Math.abs(x - z * 0.22 - 0.8)) * smoothstep(3, 14, z);
    let flower = clamp01(
      smoothstep(0.5, 0.78, flN) * (1 - ring * 0.55) * (1 - soil) * (0.55 + 0.55 * flN2) +
        pathDrift * 0.45 * (1 - soil)
    );

    // Clear grass tufts from gravel/stone path cores and enrich soft verges
    for (let i = 0; i < this.corridors.paths.length; i++) {
      const p = this.corridors.paths[i];
      const dp = this.#polyDist(x, z, p.samples);
      const hw = Math.max(0.3, p.halfW);
      if (dp < hw * 1.45) {
        const core = 1 - smoothstep(hw * 0.52, hw * 0.98, dp);
        const verge = smoothstep(hw * 0.62, hw * 0.95, dp) * (1 - smoothstep(hw * 1.05, hw * 1.42, dp));
        soil = Math.max(soil, core * 0.96);
        moss = clamp01(moss * (1 - core * 0.85) + verge * 0.28 * patch);
        flower = clamp01(flower * (1 - core) + verge * 0.22);
      }
    }

    // Keep underwater riverbed clear of grass tufts and add lush moss along damp riverbanks
    if (this.corridors.river?.samples?.length) {
      const dr = this.#polyDist(x, z, this.corridors.river.samples);
      const rhw = Math.max(0.5, this.corridors.river.halfW);
      if (dr < rhw * 1.95) {
        const wetBed = 1 - smoothstep(rhw * 0.85, rhw * 1.08, dr);
        const dampBank = smoothstep(rhw * 0.92, rhw * 1.18, dr) * (1 - smoothstep(rhw * 1.35, rhw * 1.92, dr));
        soil = Math.max(soil, wetBed);
        moss = clamp01(moss * (1 - wetBed) + dampBank * (0.45 + 0.4 * patch));
        flower *= 1 - wetBed;
      }
    }

    out[0] = moss;
    out[1] = dry;
    out[2] = soil;
    out[3] = flower;
  }

  rebuild() {
    const tmp = [0, 0, 0, 0];
    for (let j = 0; j < RES; j++) {
      const z = ((j + 0.5) / RES) * 2 * GROUND_MAP_HALF_M - GROUND_MAP_HALF_M;
      for (let i = 0; i < RES; i++) {
        const x = ((i + 0.5) / RES) * 2 * GROUND_MAP_HALF_M - GROUND_MAP_HALF_M;
        this.#evaluate(x, z, tmp);
        const o = (j * RES + i) * 4;
        for (let c = 0; c < 4; c++) {
          this.f[o + c] = tmp[c];
          this.data[o + c] = Math.round(clamp01(tmp[c]) * 255);
        }
      }
    }
    this.texture.needsUpdate = true;
  }

  /**
   * Bilinear sample. Outside the map the value fades to "plain meadow" (0 moss / 0 soil).
   * @param {number} x @param {number} z @param {number[]|Float32Array} out
   */
  sample(x, z, out) {
    const u = ((x + GROUND_MAP_HALF_M) / (2 * GROUND_MAP_HALF_M)) * RES - 0.5;
    const v = ((z + GROUND_MAP_HALF_M) / (2 * GROUND_MAP_HALF_M)) * RES - 0.5;
    if (u < 0 || v < 0 || u >= RES - 1 || v >= RES - 1) {
      out[0] = 0;
      out[1] = 0.25;
      out[2] = 0;
      out[3] = 0;
      return out;
    }
    const iu = Math.floor(u);
    const iv = Math.floor(v);
    const fu = u - iu;
    const fv = v - iv;
    const o00 = (iv * RES + iu) * 4;
    const o10 = o00 + 4;
    const o01 = o00 + RES * 4;
    const o11 = o01 + 4;
    for (let c = 0; c < 4; c++) {
      const a = this.f[o00 + c];
      const b = this.f[o10 + c];
      const cc = this.f[o01 + c];
      const d = this.f[o11 + c];
      out[c] = a + (b - a) * fu + (cc - a) * fv + (a - b - cc + d) * fu * fv;
    }
    return out;
  }

  dispose() {
    this.texture.dispose();
  }
}
