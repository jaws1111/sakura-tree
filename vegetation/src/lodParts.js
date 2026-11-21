import * as THREE from 'three';
import { VEG_LOD_DIST_M, VEG_LOD_TRI_CAP } from './constants.js';
import { groundGroupToOrigin } from './organic.js';

/**
 * Part-based LOD assembly for vegetation prototypes.
 *
 * Domain shape:
 *   PartDef = { name, build(level: 0|1|2) => Object3D | null }
 *   level 0 near, 1 mid, 2 far — far may return null to drop a part.
 *
 * Each LOD level is grounded independently and scaled from the near-level
 * height so mid/far swaps do not pop vertically.
 */

export function countTriangles(root) {
  let n = 0;
  if (!root) return 0;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const geo = obj.geometry;
    if (!(geo instanceof THREE.BufferGeometry)) return;
    if (geo.index) n += geo.index.count / 3;
    else if (geo.attributes.position) n += geo.attributes.position.count / 3;
  });
  return Math.floor(n);
}

/**
 * @param {string} partName
 * @param {0|1|2} level
 * @param {THREE.Object3D | null} obj
 * @param {number} [cap]
 */
export function assertPartBudget(partName, level, obj, cap = VEG_LOD_TRI_CAP[level]) {
  const tris = countTriangles(obj);
  if (tris > cap) {
    throw new Error(
      `[vegetation] part "${partName}" LOD${level} has ${tris} tris > cap ${cap}`
    );
  }
  return tris;
}

/**
 * Build one LOD level group from part defs. Optionally filter to a single part.
 * @param {Array<{ name: string, build: (level: number) => THREE.Object3D | null }>} parts
 * @param {0|1|2} level
 * @param {{ part?: string, enforceBudget?: boolean }} [opts]
 */
export function buildLevelGroup(parts, level, opts = {}) {
  const group = new THREE.Group();
  group.name = `lod${level}`;
  const enforce = opts.enforceBudget !== false;
  for (const part of parts) {
    if (opts.part && part.name !== opts.part) continue;
    const obj = part.build(level);
    if (!obj) continue;
    obj.name = obj.name || part.name;
    if (enforce) assertPartBudget(part.name, level, obj);
    group.add(obj);
  }
  if (enforce) {
    const total = countTriangles(group);
    const cap = VEG_LOD_TRI_CAP[level];
    if (total > cap) {
      throw new Error(`[vegetation] LOD${level} total ${total} tris > cap ${cap}`);
    }
  }
  return group;
}

/**
 * Ground + uniform scale a level group so base sits on y=0 at target height.
 * @param {THREE.Object3D} group
 * @param {number} scaleM
 * @param {number} [refHeight] height of LOD0 before scale; if omitted, use this group
 */
export function fitLevelGroup(group, scaleM, refHeight) {
  groundGroupToOrigin(group);
  const box = new THREE.Box3().setFromObject(group);
  const h = refHeight ?? Math.max(1e-6, box.max.y - box.min.y);
  const s = scaleM / Math.max(1e-6, h);
  group.scale.setScalar(s);
  groundGroupToOrigin(group);
  return h;
}

/**
 * @param {{
 *   id: string,
 *   primaryHex: string,
 *   scaleM: number,
 *   lodBias?: number,
 *   parts: Array<{ name: string, build: (level: number) => THREE.Object3D | null }>
 * }} def
 * @param {{ lodForce?: 0|1|2, part?: string }} [opts]
 * @returns {THREE.Object3D}
 */
export function assembleLodAsset(def, opts = {}) {
  const bias = Math.max(0.5, def.lodBias ?? 1);
  const parts = def.parts;
  const scaleM = def.scaleM ?? 1;

  if (opts.part != null || opts.lodForce != null) {
    const level = opts.lodForce ?? 0;
    const g = buildLevelGroup(parts, level, { part: opts.part, enforceBudget: true });
    g.name = def.id;
    g.userData.primaryHex = def.primaryHex;
    g.userData.scaleM = scaleM;
    g.userData.lodForce = level;
    g.userData.part = opts.part ?? null;
    // Fitting deferred to groundAndFit() in asset create()
    return g;
  }

  const lod = new THREE.LOD();
  lod.name = def.id;
  lod.userData.primaryHex = def.primaryHex;
  lod.userData.scaleM = scaleM;
  lod.userData.lodBias = bias;

  /** @type {THREE.Group[]} */
  const groups = [];
  let refHeight = 1;
  for (const level of [0, 1, 2]) {
    const group = buildLevelGroup(parts, level);
    if (level === 0) {
      groundGroupToOrigin(group);
      const box = new THREE.Box3().setFromObject(group);
      refHeight = Math.max(1e-6, box.max.y - box.min.y);
    }
    fitLevelGroup(group, scaleM, refHeight);
    groups.push(group);
    const dist = VEG_LOD_DIST_M[level] * bias;
    lod.addLevel(group, dist);
  }

  lod.userData.refHeight = refHeight;
  return lod;
}
