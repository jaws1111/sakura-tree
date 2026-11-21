import catalogData from '../catalog.json';
import { validateAssetSpec } from './AssetSpec.js';

/** @typedef {typeof catalogData[number]} CatalogEntry */

/** @typedef {{ lodForce?: 0|1|2, part?: string }} CreateOpts */

/** @type {Map<string, (opts?: CreateOpts) => import('three').Object3D>} */
const factories = new Map();

/** @type {Map<string, CatalogEntry>} */
const specById = new Map();

for (const entry of catalogData) {
  const { ok, errors } = validateAssetSpec(entry);
  if (!ok) {
    console.warn(`[vegetation] invalid catalog entry ${entry?.id ?? '?'}:`, errors);
  }
  if (entry?.id) specById.set(entry.id, entry);
}

/**
 * @param {string} id
 * @param {(opts?: CreateOpts) => import('three').Object3D} createFn
 */
export function register(id, createFn) {
  if (!specById.has(id)) {
    throw new Error(`Cannot register unknown catalog id: ${id}`);
  }
  factories.set(id, createFn);
}

/**
 * @param {string} id
 * @param {CreateOpts} [opts]
 * @returns {import('three').Object3D}
 */
export function createAsset(id, opts = {}) {
  const fn = factories.get(id);
  if (!fn) {
    throw new Error(`No vegetation factory registered for id "${id}" (asset lands in a later PR).`);
  }
  return fn(opts);
}

/** @returns {CatalogEntry[]} */
export function listCatalog() {
  return [...specById.values()];
}

/**
 * @param {string} id
 * @returns {CatalogEntry | undefined}
 */
export function getSpec(id) {
  return specById.get(id);
}

export function hasFactory(id) {
  return factories.has(id);
}
