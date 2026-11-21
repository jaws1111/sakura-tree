/**
 * Small deterministic noise toolkit (CPU). Used by the terrain height-field, ground control maps and the
 * procedural ground textures, so every consumer sees exactly the same landscape.
 */

/** Integer lattice hash → [0, 1). */
export function ihash(ix, iz, seed = 0) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth value noise in [-1, 1]. */
export function noise2(x, z, seed = 0) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fade(fx);
  const v = fade(fz);
  const a = ihash(ix, iz, seed);
  const b = ihash(ix + 1, iz, seed);
  const c = ihash(ix, iz + 1, seed);
  const d = ihash(ix + 1, iz + 1, seed);
  const r = a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  return r * 2 - 1;
}

/** Fractal Brownian motion, roughly [-1, 1]. */
export function fbm2(x, z, octaves = 4, seed = 0, lacunarity = 2.03, gain = 0.5) {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let fx = x;
  let fz = z;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2(fx, fz, seed + o * 17);
    norm += amp;
    amp *= gain;
    // rotate the lattice slightly each octave to hide grid axes
    const nx = fx * lacunarity * 0.8 - fz * lacunarity * 0.6 + 13.7;
    const nz = fx * lacunarity * 0.6 + fz * lacunarity * 0.8 - 5.1;
    fx = nx;
    fz = nz;
  }
  return sum / norm;
}

/** Ridged multifractal in [0, 1] — sharp crests, soft valleys (mountains). */
export function ridged2(x, z, octaves = 5, seed = 0) {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let fx = x;
  let fz = z;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(noise2(fx, fz, seed + o * 31));
    n *= n;
    n *= weight;
    weight = Math.min(1, Math.max(0, n * 1.8));
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    const nx = fx * 2.07 - fz * 0.4 + 7.3;
    const nz = fx * 0.4 + fz * 2.07 - 3.9;
    fx = nx;
    fz = nz;
  }
  return sum / norm;
}

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
export const mix = (a, b, t) => a + (b - a) * t;

// ── Tileable variants (texture generation) ──────────────────────────────────

/** Periodic value noise: repeats every `period` lattice cells. Returns [-1, 1]. */
export function tnoise(x, z, period, seed = 0) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const m = (n) => ((n % period) + period) % period;
  const x0 = m(ix);
  const x1 = m(ix + 1);
  const z0 = m(iz);
  const z1 = m(iz + 1);
  const u = fade(fx);
  const v = fade(fz);
  const a = ihash(x0, z0, seed);
  const b = ihash(x1, z0, seed);
  const c = ihash(x0, z1, seed);
  const d = ihash(x1, z1, seed);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

/** Periodic fbm; `period` is the base lattice period, doubled each octave. */
export function tfbm(x, z, period, octaves = 4, seed = 0) {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let p = period;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tnoise(x * f, z * f, p, seed + o * 13);
    norm += amp;
    amp *= 0.5;
    f *= 2;
    p *= 2;
  }
  return sum / norm;
}

/**
 * Periodic Worley (cellular) noise. Returns { f1, f2, id } distances in cell units for a `period`×`period` grid.
 */
export function tworley(x, z, period, seed = 0) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cz = iz + dz;
      const wx = ((cx % period) + period) % period;
      const wz = ((cz % period) + period) % period;
      const px = cx + ihash(wx, wz, seed);
      const pz = cz + ihash(wx, wz, seed + 101);
      const d = Math.hypot(x - px, z - pz);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = ihash(wx, wz, seed + 7);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2, id };
}
