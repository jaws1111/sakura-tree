import * as THREE from 'three';
import { ihash } from './noise.js';

/**
 * Procedural, seamlessly tiling ground textures. Each is RGBA8: rgb = sRGB albedo, a = height (bump source).
 * They are generated once on the CPU (a few ms each) so the repo needs no binary assets.
 */

const SIZE = 256;

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Periodic value noise with independent periods per axis, [0,1]. */
function pn(x, z, px, pz, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const m = (n, p) => ((n % p) + p) % p;
  const x0 = m(ix, px);
  const x1 = m(ix + 1, px);
  const z0 = m(iz, pz);
  const z1 = m(iz + 1, pz);
  const u = fade(fx);
  const v = fade(fz);
  const a = ihash(x0, z0, seed);
  const b = ihash(x1, z0, seed);
  const c = ihash(x0, z1, seed);
  const d = ihash(x1, z1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Anisotropic periodic fbm over u,v ∈ [0,1): fx×fz base cells, `oct` octaves. */
function pfbm(u, v, fx, fz, oct, seed) {
  let amp = 0.5;
  let s = 0;
  let n = 0;
  let ax = fx;
  let az = fz;
  for (let o = 0; o < oct; o++) {
    s += amp * pn(u * ax, v * az, ax, az, seed + o * 11);
    n += amp;
    amp *= 0.5;
    ax *= 2;
    az *= 2;
  }
  return s / n;
}

/** Periodic Worley on a `cells`×`cells` grid. */
function worley(u, v, cells, seed) {
  const x = u * cells;
  const z = v * cells;
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cz = iz + dz;
      const wx = ((cx % cells) + cells) % cells;
      const wz = ((cz % cells) + cells) % cells;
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

const lerp = (a, b, t) => a + (b - a) * t;
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ss = (a, b, x) => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function mix3(c0, c1, t) {
  return [lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t)];
}

function makeTexture(fill) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let j = 0; j < SIZE; j++) {
    const v = j / SIZE;
    for (let i = 0; i < SIZE; i++) {
      const u = i / SIZE;
      const o = (j * SIZE + i) * 4;
      const out = fill(u, v);
      data[o] = Math.max(0, Math.min(255, out[0]));
      data[o + 1] = Math.max(0, Math.min(255, out[1]));
      data[o + 2] = Math.max(0, Math.min(255, out[2]));
      data[o + 3] = Math.max(0, Math.min(255, out[3] * 255));
    }
  }
  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function turf(seed, dark, mid, light, streak) {
  return makeTexture((u, v) => {
    // long thin strokes: stretched noise in two skewed directions
    const a = pfbm(u, v, 56, streak, 3, seed);
    const b = pfbm(u + 0.31, v, streak, 56, 3, seed + 5);
    const c = pfbm(u, v, 9, 9, 3, seed + 9);
    const blade = sat(a * 0.62 + b * 0.38);
    const t = sat(blade * 1.25 - 0.1);
    let col = mix3(dark, mid, ss(0.15, 0.6, t));
    col = mix3(col, light, ss(0.55, 0.95, t) * (0.55 + 0.45 * c));
    // soft low-frequency tone drift hides repetition
    const drift = 0.88 + 0.24 * c;
    return [col[0] * drift, col[1] * drift, col[2] * drift, 0.15 + 0.85 * blade];
  });
}

function soilTex(seed) {
  return makeTexture((u, v) => {
    const g = worley(u, v, 38, seed);
    const gr = worley(u, v, 14, seed + 3);
    const n = pfbm(u, v, 7, 7, 4, seed + 1);
    const grain = pfbm(u, v, 90, 90, 1, seed + 2);
    const pebble = ss(0.34, 0.12, gr.f1) * (0.4 + 0.6 * gr.id);
    let col = mix3([54, 38, 27], [96, 72, 52], n * 0.9 + grain * 0.2);
    col = mix3(col, [128, 118, 104], pebble * 0.85);
    const h = 0.35 + 0.35 * (1 - g.f1) * 0.7 + pebble * 0.45 + (grain - 0.5) * 0.2;
    return [col[0], col[1], col[2], h];
  });
}

function rockTex(seed) {
  return makeTexture((u, v) => {
    const strata = pfbm(u, v, 3, 22, 4, seed);
    const body = pfbm(u, v, 6, 6, 5, seed + 4);
    const w = worley(u, v, 9, seed + 8);
    const crack = ss(0.07, 0.0, w.f2 - w.f1);
    let col = mix3([74, 70, 68], [134, 128, 120], body * 0.8 + strata * 0.35);
    col = mix3(col, [96, 88, 78], strata * 0.3);
    col = mix3(col, [30, 28, 28], crack * 0.8);
    const h = sat(0.25 + body * 0.55 + strata * 0.25 - crack * 0.55);
    return [col[0], col[1], col[2], h];
  });
}

function mossTex(seed) {
  return makeTexture((u, v) => {
    const w = worley(u, v, 26, seed);
    const w2 = worley(u, v, 62, seed + 4);
    const n = pfbm(u, v, 12, 12, 3, seed + 2);
    const dome = sat(1 - w.f1 * 1.15);
    const tuft = sat(1 - w2.f1 * 1.25);
    const cushion = dome * 0.65 + tuft * 0.35;
    let col = mix3([20, 44, 15], [74, 118, 30], cushion);
    col = mix3(col, [142, 170, 62], ss(0.72, 1.0, cushion) * (0.4 + 0.6 * w.id));
    // per-cushion hue drift: some lean yellow, some blue-green
    col = mix3(col, [34, 88, 52], 0.25 * ss(0.5, 1, w.id) * (1 - cushion));
    const k = 0.78 + 0.34 * n;
    return [col[0] * k, col[1] * k, col[2] * k, 0.1 + 0.9 * cushion];
  });
}

function gravelTex(seed) {
  return makeTexture((u, v) => {
    const fine = worley(u, v, 44, seed);
    const med = worley(u, v, 19, seed + 6);
    const grit = pfbm(u, v, 88, 88, 2, seed + 13);
    const drift = pfbm(u, v, 8, 8, 3, seed + 21);

    const fineDome = ss(0.58, 0.06, fine.f1);
    const medDome = ss(0.42, 0.08, med.f1) * ss(0.52, 0.88, med.id);
    const gap = ss(0.11, 0.0, fine.f2 - fine.f1);

    const warmStone = [198, 189, 174];
    const coolGranite = [146, 144, 140];
    const paleQuartz = [218, 212, 200];
    const ochreChip = [176, 158, 132];

    let stone = mix3(coolGranite, warmStone, ss(0.2, 0.8, fine.id));
    stone = mix3(stone, paleQuartz, ss(0.72, 0.98, fine.id) * 0.75);
    stone = mix3(stone, ochreChip, ss(0.0, 0.22, fine.id) * 0.65);
    stone = mix3(stone, mix3(coolGranite, paleQuartz, med.id), medDome * 0.7);

    const shade = (0.72 + 0.28 * fineDome) * (0.88 + 0.22 * drift) * (0.9 + 0.2 * grit);
    let col = [stone[0] * shade, stone[1] * shade, stone[2] * shade];
    col = mix3(col, [62, 56, 50], gap * 0.78);

    const h = sat(0.22 + fineDome * 0.56 + medDome * 0.32 - gap * 0.36 + (grit - 0.5) * 0.12);
    return [col[0], col[1], col[2], h];
  });
}

/** @returns {{grass:THREE.DataTexture, dry:THREE.DataTexture, soil:THREE.DataTexture, rock:THREE.DataTexture, moss:THREE.DataTexture, gravel:THREE.DataTexture, dispose:()=>void}} */
export function createGroundTextures() {
  const grass = turf(11, [26, 52, 18], [58, 100, 30], [128, 158, 52], 10);
  const dry = turf(47, [96, 82, 44], [150, 128, 70], [196, 176, 112], 9);
  const soil = soilTex(71);
  const rock = rockTex(93);
  const moss = mossTex(131);
  const gravel = gravelTex(167);
  return {
    grass,
    dry,
    soil,
    rock,
    moss,
    gravel,
    dispose() {
      for (const t of [grass, dry, soil, rock, moss, gravel]) t.dispose();
    }
  };
}

let shared = null;
/** Lazily-created singleton so terrain, bark moss and moss cushions share GPU textures. */
export function getGroundTextures() {
  if (!shared) shared = createGroundTextures();
  return shared;
}
