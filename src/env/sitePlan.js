/**
 * Top-down zen garden plan (metres, +z toward the default hero camera).
 *
 * Design intent
 * ─────────────
 * Golden ratio φ and Japanese garden principles (fukinsei asymmetry, ma / empty
 * space, shizen naturalness, yugen depth) drive placement — not a grid.
 *
 * ASCII (N = −z, camera enters from bottom):
 *
 *                    (−z) mountains
 *         knoll·                 ·knoll
 *              grove[0] ★
 *                    ★ hero          grove[1] ·
 *               sanzon·   ·lantern
 *         basin·              creek ≈→  ford·
 *              ·gravel spiral / sandō
 *                    ⛩ torii (threshold)
 *              grove[2]?
 *                    (camera +z)
 *
 * Distances grow by φ from the crown: path nodes, alley spacing, creek offset.
 */

export const PHI = 1.618033988749895;

/** Hero bole / collar — compositional origin (hilltop y = 0). */
export const HERO = Object.freeze({ x: 0, z: 0 });

/** Crown reference used to scale the plan (matches mature default). */
export const PLAN_CROWN_R = 4;

/**
 * Sakura alley — companions share hero size/params; only seeds differ.
 * Spacing ≈ φ · crown diameter so canopies read as a grove, not a clump.
 */
export const GROVE_SLOTS = Object.freeze([
  { x: -PHI * 8.0, z: -PHI * 5.0, yaw: 0.52, seedOffset: 1009 }, // NW depth
  { x: PHI * 7.6, z: PHI * 3.4, yaw: -0.58, seedOffset: 2027 }, // E toward creek
  { x: -PHI * 5.8, z: PHI * 9.2, yaw: 0.2, seedOffset: 3041 } // S approach left
]);

export const GROVE_MAX = 3;
export const GROVE_DEFAULT_COUNT = 2;

/** Torii as sandō threshold — off-axis (fukinsei), facing the clearing. */
export const TORII = Object.freeze({ x: PHI * 3.4, z: PHI * 7.1, yaw: -0.48 });

/** Tsukubai in the quiet west nook (ma beside the bole). */
export const BASIN = Object.freeze({ x: -PHI * 2.35, z: PHI * 1.05, yaw: 0.7 });

/** Stone lanterns — path marker + creek edge (not mirrored). */
export const LANTERNS = Object.freeze([
  { x: -0.55, z: PHI * 3.4, yaw: 0.5, scale: 1.05 },
  { x: PHI * 3.55, z: PHI * 1.55, yaw: -0.9, scale: 0.9 }
]);

/** 三尊 stone triads: root accent, west flank, creek bank. */
export const SANZON = Object.freeze([
  { cx: 1.45, cz: -1.4, yaw: 0.35, seeds: [11, 19, 23], scales: [0.95, 0.72, 0.55] },
  { cx: -PHI * 4.1, cz: PHI * 2.0, yaw: -0.55, seeds: [31, 37, 41], scales: [1.05, 0.8, 0.58] },
  { cx: PHI * 3.7, cz: PHI * 2.35, yaw: 1.05, seeds: [47, 53, 59], scales: [0.9, 0.7, 0.52] }
]);

/** Lone depth stone behind the hero. */
export const REAR_STONE = Object.freeze({ x: -2.6, z: -PHI * 3.3, yaw: 1.15, scale: 1.2 });

/**
 * Sandō / gravel approach — φ-spaced nodes from south threshold to bole, then to ford.
 * Used for stepping stones + continuous gravel ribbon.
 */
export const PATH_NODES = Object.freeze([
  [4.2, 14.2],
  [4.0, 13.0],
  [3.7, 11.9],
  [3.2, 10.7],
  [2.5, 9.5],
  [1.7, 8.3],
  [0.95, 7.1],
  [0.35, 5.9],
  [-0.05, 4.7],
  [-0.15, 3.55],
  [0.35, 2.55],
  [1.25, 2.05],
  [2.35, 2.35],
  [3.45, 3.2],
  [4.4, 4.15],
  [5.15, 5.15]
]);

/** Explicit meadow knolls (Gaussian bumps) for near-country relief — zen “borrowed” hills. */
export const KNOLLS = Object.freeze([
  { x: -28, z: -18, r: 14, h: 3.4 },
  { x: 32, z: -12, r: 16, h: 4.0 },
  { x: -22, z: 30, r: 12, h: 2.6 },
  { x: 24, z: 26, r: 13, h: 3.1 },
  { x: 8, z: -36, r: 18, h: 4.6 }
]);

/** Creek ford stones (offsets from river centreline). */
export const FORD = Object.freeze([
  { z: 5.0, ox: -0.5 },
  { z: 5.7, ox: 0.2 },
  { z: 6.4, ox: -0.3 },
  { z: 7.1, ox: 0.4 },
  { z: 7.85, ox: -0.15 },
  { z: 8.55, ox: 0.3 }
]);

export function groveSeed(baseSeed, slotIndex, salt = 0) {
  const slot = GROVE_SLOTS[slotIndex];
  const off = slot?.seedOffset ?? 17 * (slotIndex + 1);
  return ((baseSeed >>> 0) + off + (salt >>> 0)) >>> 0;
}

/** Sample a smooth path polyline (t in 0..1). */
export function pathPoint(t) {
  const nodes = PATH_NODES;
  const n = nodes.length - 1;
  const u = Math.min(1, Math.max(0, t)) * n;
  const i = Math.min(n - 1, Math.floor(u));
  const f = u - i;
  const a = nodes[i];
  const b = nodes[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
