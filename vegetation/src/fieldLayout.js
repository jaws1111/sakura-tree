/**
 * Deterministic meadow layout — organic clumps / drifts for each batch-1 species.
 * Positions are meters on XZ; Y is always ground.
 * Meadow radius is user-controlled; plant count + radius set density.
 */

/** @typedef {{ id: string, label: string, swatch: string, count: number, cx: number, cz: number, radius: number, scaleJitter?: number, yawJitter?: number, leanJitter?: number, mode?: 'clumps'|'scatter'|'disk'|'ring' }} PatchDef */

/** @type {PatchDef[]} */
export const MEADOW_PATCHES = [
  {
    id: 'veg-meadow-grass-04',
    label: 'Meadow fescue',
    swatch: '#6B8E23',
    count: 48,
    cx: 0,
    cz: 0.2,
    radius: 5.6,
    scaleJitter: 0.28,
    yawJitter: Math.PI,
    leanJitter: 0.1,
    mode: 'scatter'
  },
  {
    id: 'veg-poppy-01',
    label: 'Field poppy',
    swatch: '#C41E3A',
    count: 11,
    cx: -2.4,
    cz: 1.1,
    radius: 2.4,
    scaleJitter: 0.22,
    yawJitter: Math.PI,
    leanJitter: 0.28,
    mode: 'clumps'
  },
  {
    id: 'veg-marigold-02',
    label: 'French marigold',
    swatch: '#E85D04',
    count: 14,
    cx: -1.1,
    cz: -1.8,
    radius: 2.2,
    scaleJitter: 0.2,
    yawJitter: Math.PI,
    leanJitter: 0.26,
    mode: 'clumps'
  },
  {
    id: 'veg-dandelion-03',
    label: 'Dandelion',
    swatch: '#F4D03F',
    count: 12,
    cx: 0.5,
    cz: 0.3,
    radius: 3.2,
    scaleJitter: 0.24,
    yawJitter: Math.PI,
    leanJitter: 0.3,
    mode: 'clumps'
  },
  {
    id: 'veg-lady-fern-05',
    label: 'Lady fern',
    swatch: '#3f8a62',
    count: 7,
    cx: -3.6,
    cz: -0.6,
    radius: 2.0,
    scaleJitter: 0.18,
    yawJitter: Math.PI,
    leanJitter: 0.24,
    mode: 'clumps'
  },
  {
    id: 'veg-forget-me-not-07',
    label: 'Forget-me-not',
    swatch: '#5DADE2',
    count: 18,
    cx: 1.8,
    cz: 1.2,
    radius: 2.5,
    scaleJitter: 0.22,
    yawJitter: Math.PI,
    leanJitter: 0.26,
    mode: 'clumps'
  },
  {
    id: 'veg-lavender-09',
    label: 'Lavender',
    swatch: '#7B68EE',
    count: 9,
    cx: 1.4,
    cz: -2.6,
    radius: 2.8,
    scaleJitter: 0.2,
    yawJitter: Math.PI,
    leanJitter: 0.28,
    mode: 'clumps'
  },
  {
    id: 'veg-foxglove-19',
    label: 'Foxglove',
    swatch: '#FF69B4',
    count: 7,
    cx: 0.5,
    cz: 2.8,
    radius: 2.6,
    scaleJitter: 0.22,
    yawJitter: Math.PI,
    leanJitter: 0.32,
    mode: 'clumps'
  }
];

/** Baseline plant count for the authored layout. */
export const DEFAULT_TOTAL = MEADOW_PATCHES.reduce((sum, p) => sum + p.count, 0);

export const COUNT_MIN = 8;
export const COUNT_MAX = 100_000;

/** Authored meadow disk radius (m) at DEFAULT_TOTAL. */
export const MEADOW_BASE_RADIUS = 7.5;

export const SIZE_MIN = 4;
export const SIZE_MAX = 60;
export const SIZE_DEFAULT = MEADOW_BASE_RADIUS;

/**
 * Grow meadow area with √count so mean spacing stays roughly constant.
 * Kept for callers that want auto-sizing; meadow UI uses SIZE slider instead.
 * @param {number} total
 */
export function meadowRadiusForCount(total) {
  const n = Math.max(DEFAULT_TOTAL, total);
  return MEADOW_BASE_RADIUS * Math.sqrt(n / DEFAULT_TOTAL);
}

/** Mulberry32 — stable jitter so the meadow does not reshuffle every reload. */
export function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** @deprecated density controls removed — size + count set packing */
export const DENSITY_MIN = 0.25;
/** @deprecated */
export const DENSITY_MAX = 3;
/** @deprecated */
export const DENSITY_DEFAULT = 1;

/**
 * Scale patch counts + footprint to a target total inside `meadowRadius`.
 * Density emerges from count / area.
 * @param {number} total
 * @param {number} [meadowRadius=SIZE_DEFAULT]
 * @returns {PatchDef[]}
 */
export function scalePatchesToTotal(total, meadowRadius = SIZE_DEFAULT) {
  const clamped = Math.max(COUNT_MIN, Math.min(COUNT_MAX, Math.round(total)));
  const radius = Math.max(SIZE_MIN, Math.min(SIZE_MAX, meadowRadius));
  const n = MEADOW_PATCHES.length;
  const ensureOne = clamped >= n;
  const reserve = ensureOne ? n : 0;
  const pool = clamped - reserve;
  const weights = MEADOW_PATCHES.map((p) => p.count / DEFAULT_TOTAL);
  const raw = weights.map((w) => w * pool);
  const floors = raw.map((v) => Math.floor(v));
  let used = floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac);
  const extras = new Array(n).fill(0);
  for (let k = 0; used < pool && k < order.length; k++, used++) {
    extras[order[k].i] += 1;
  }
  const spread = radius / MEADOW_BASE_RADIUS;
  return MEADOW_PATCHES.map((p, i) => ({
    ...p,
    count: (ensureOne ? 1 : 0) + floors[i] + extras[i],
    cx: p.cx * spread,
    cz: p.cz * spread,
    radius: p.radius * spread
  }));
}

/** @deprecated use meadow radius directly */
export function meadowRadiusForCountAndDensity(total, density = DENSITY_DEFAULT) {
  const dens = Math.max(DENSITY_MIN, Math.min(DENSITY_MAX, density));
  return meadowRadiusForCount(total) / dens;
}

/**
 * Place plants as soft irregular clumps with a few loners — organic patches,
 * not perfect disks/rings.
 * @param {PatchDef} patch
 * @param {() => number} rand
 * @returns {{ x: number, z: number, yaw: number, scale: number, tiltX: number, tiltZ: number }[]}
 */
export function placementsForPatch(patch, rand) {
  const out = [];
  const n = patch.count;
  let mode = patch.mode ?? 'clumps';
  if (n > 500 && mode !== 'scatter') mode = 'scatter';

  if (mode === 'scatter') {
    for (let i = 0; i < n; i++) {
      // Mild density mottling via two overlapping soft blobs
      const useA = rand() < 0.62;
      const ox = useA ? patch.cx * 0.35 : -patch.cx * 0.2;
      const oz = useA ? patch.cz * 0.35 : -patch.cz * 0.25;
      const a = rand() * Math.PI * 2;
      const r = Math.pow(rand(), 0.72) * patch.radius * (0.55 + 0.45 * rand());
      const x = patch.cx * 0.15 + ox + Math.cos(a) * r;
      const z = patch.cz * 0.15 + oz + Math.sin(a) * r;
      out.push(makeSpot(x, z, patch, rand));
    }
    return out;
  }

  if (mode === 'ring' || mode === 'disk') {
    // Legacy modes kept but softened with jitter
    for (let i = 0; i < n; i++) {
      let x;
      let z;
      if (mode === 'ring') {
        const t = (i + 0.2 * rand()) / n;
        const a = t * Math.PI * 2 + rand() * 0.35;
        const r = patch.radius * (0.45 + 0.55 * rand());
        x = patch.cx + Math.cos(a) * r + (rand() - 0.5) * patch.radius * 0.2;
        z = patch.cz + Math.sin(a) * r * 0.55 + (rand() - 0.5) * patch.radius * 0.2;
      } else {
        const a = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * patch.radius;
        x = patch.cx + Math.cos(a) * r;
        z = patch.cz + Math.sin(a) * r;
      }
      out.push(makeSpot(x, z, patch, rand));
    }
    return out;
  }

  // --- organic clumps --------------------------------------------------------
  // Fewer, fatter blobs for small counts so groups don't read as dotted lines
  const clumpN = Math.max(1, Math.min(6, Math.round(n / 5 + 0.6 + rand())));
  /** @type {{ cx: number, cz: number, r: number, weight: number, stretch: number, twist: number }[]} */
  const clumps = [];
  let weightSum = 0;
  for (let c = 0; c < clumpN; c++) {
    let cx = patch.cx;
    let cz = patch.cz;
    // Rejection: keep centres apart so clumps don't merge into a corridor
    for (let attempt = 0; attempt < 10; attempt++) {
      const ang = (c / clumpN) * Math.PI * 2 + rand() * 1.4 + attempt * 0.7;
      const dist = Math.pow(rand(), 0.45) * patch.radius * (0.55 + 0.45 * rand());
      const tx = patch.cx + Math.cos(ang) * dist;
      const tz = patch.cz + Math.sin(ang) * dist * (0.85 + 0.3 * rand());
      let ok = true;
      for (const prev of clumps) {
        const dx = tx - prev.cx;
        const dz = tz - prev.cz;
        if (dx * dx + dz * dz < (prev.r + patch.radius * 0.22) ** 2) {
          ok = false;
          break;
        }
      }
      cx = tx;
      cz = tz;
      if (ok) break;
    }
    const cr = patch.radius * (0.28 + 0.5 * rand()) * Math.max(0.4, 1.15 / Math.sqrt(clumpN));
    const w = 0.55 + rand() * 1.1;
    weightSum += w;
    clumps.push({
      cx,
      cz,
      r: cr,
      weight: w,
      stretch: 0.55 + rand() * 0.75,
      twist: rand() * Math.PI
    });
  }

  const lonerFrac = 0.18 + 0.12 * rand();
  for (let i = 0; i < n; i++) {
    if (rand() < lonerFrac || clumps.length === 0) {
      const a = rand() * Math.PI * 2;
      const r = Math.pow(rand(), 0.55) * patch.radius * 1.15;
      out.push(
        makeSpot(patch.cx + Math.cos(a) * r, patch.cz + Math.sin(a) * r, patch, rand)
      );
      continue;
    }
    let pick = rand() * weightSum;
    let clump = clumps[0];
    for (const c of clumps) {
      pick -= c.weight;
      if (pick <= 0) {
        clump = c;
        break;
      }
    }
    // Soft blob in local ellipse (rotated) — irregular patch, not a ring
    const u = Math.pow((rand() + rand() + rand()) / 3, 0.85);
    const a = rand() * Math.PI * 2;
    const lx = Math.cos(a) * u * clump.r;
    const lz = Math.sin(a) * u * clump.r * clump.stretch;
    const ct = Math.cos(clump.twist);
    const st = Math.sin(clump.twist);
    const x = clump.cx + lx * ct - lz * st;
    const z = clump.cz + lx * st + lz * ct;
    out.push(makeSpot(x, z, patch, rand));
  }
  return out;
}

/**
 * @param {number} x
 * @param {number} z
 * @param {PatchDef} patch
 * @param {() => number} rand
 */
function makeSpot(x, z, patch, rand) {
  const yaw = (rand() - 0.5) * 2 * (patch.yawJitter ?? Math.PI);
  const sj = patch.scaleJitter ?? 0.2;
  // Slight size variation per instance (±sj); clamp so extremes stay natural
  const scale = Math.min(1.38, Math.max(0.68, 1 + (rand() - 0.5) * 2 * sj));
  // Gentle rest lean so petals/leaves aren't all tipped the same compass way
  const lj = patch.leanJitter ?? 0.14;
  const tiltX = (rand() - 0.5) * 2 * lj;
  const tiltZ = (rand() - 0.5) * 2 * lj;
  return { x, z, yaw, scale, tiltX, tiltZ };
}
