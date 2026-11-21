/** Near-LOD prototype triangle cap (full detail). */
export const VEG_PROTOTYPE_TRI_CAP = 512;

/** Per-LOD triangle caps for a single non-instanced prototype. */
export const VEG_LOD_TRI_CAP = Object.freeze({
  0: 512, // near — hero / close camera
  1: 128, // mid — garden framing
  2: 32 // far — mass instances / distant fill
});

/**
 * Base switch distances (m). Multiplied by asset `lodBias` (≥0.5).
 * Near band is intentionally wide so orbiting a plant still shows LOD0 detail.
 */
export const VEG_LOD_DIST_M = Object.freeze({
  0: 0,
  1: 10, // was 6 — mid starts farther so close camera keeps near meshes
  2: 28
});

export const LOD_NEAR = 0;
export const LOD_MID = 1;
export const LOD_FAR = 2;
