import * as THREE from 'three';
import { heightAt } from './terrain.js';
import { sampleWindPressure } from './wind.js';
import { PLAN_CROWN_R } from './sitePlan.js';
import '../../vegetation/src/registerBatch1.js';
import {
  MEADOW_PATCHES,
  DEFAULT_TOTAL,
  mulberry32,
  scalePatchesToTotal,
  placementsForPatch
} from '../../vegetation/src/fieldLayout.js';
import { createInstancedSpecies } from '../../vegetation/src/instanceField.js';
import { tickWindMaterials } from '../../vegetation/src/organic.js';

/** Default scenery plant count (all batch-1 species, scaled from meadow layout). */
export const WILDFLORA_DEFAULT_COUNT = 420;
/** Hard cap — ~100× default for dense meadow fills. */
export const WILDFLORA_MAX_COUNT = 42_000;
export const WILDFLORA_MIN_COUNT = 50;
/** Garden footprint radius for wildflora patches at default density (m). */
export const WILDFLORA_RADIUS_M = 24;
export const WILDFLORA_RADIUS_MAX_M = 48;

const COLLAR_CLEAR_M = PLAN_CROWN_R * 0.55;
const _eco = [0, 0, 0, 0];

/**
 * Garden-scaled batch-1 flora: meadow grass tufts + flowers + fern, instanced with LOD.
 * Placement follows meadow clump layout, then filters against ecology maps / collar / slope.
 *
 * @param {{
 *   maps?: { sample:(x:number,z:number,out:number[])=>void },
 *   count?: number,
 *   radiusM?: number,
 *   amount?: number,
 *   castShadow?: boolean,
 *   seed?: number,
 *   csm?: { setupMaterial?:(m:THREE.Material)=>void, bindObject?:(o:THREE.Object3D)=>void }
 * }} [opts]
 */
export function createWildflora(opts = {}) {
  const maps = opts.maps ?? null;
  let baseRadiusM = opts.radiusM ?? WILDFLORA_RADIUS_M;
  // Flora shadows cost ~3× CSM draws each — off by default for scenery
  const castShadowOpt = Boolean(opts.castShadow);
  const seed = opts.seed ?? 0x51f10a;
  /** Ground-paint / ecology bias (0–1.6). Does not hard-cap plant count. */
  let amount = THREE.MathUtils.clamp(opts.amount ?? 1, 0, 1.6);
  let targetCount = THREE.MathUtils.clamp(
    Math.round(opts.count ?? WILDFLORA_DEFAULT_COUNT),
    WILDFLORA_MIN_COUNT,
    WILDFLORA_MAX_COUNT
  );

  const group = new THREE.Group();
  group.name = 'wildflora';

  /** @type {ReturnType<typeof createInstancedSpecies>[]} */
  let fields = [];
  let plantCount = 0;
  let lastRadiusM = baseRadiusM;
  /** @type {{ distance: number, range: number, thin: boolean } | null} */
  let focusPolicy = null;

  function radiusForCount(n) {
    const spread = baseRadiusM * Math.sqrt(n / WILDFLORA_DEFAULT_COUNT);
    return THREE.MathUtils.clamp(spread, baseRadiusM * 0.85, WILDFLORA_RADIUS_MAX_M);
  }

  function acceptSpot(x, z, radiusM, ecoStrict) {
    const d = Math.hypot(x, z);
    if (d < COLLAR_CLEAR_M) return false;
    if (d > radiusM * 1.05) return false;
    const y = heightAt(x, z);
    if (y < -0.35 || y > 4.8) return false;
    if (!maps?.sample) return true;
    maps.sample(x, z, _eco);
    const moss = _eco[0];
    const soil = _eco[2];
    const flower = _eco[3];
    if (soil > (ecoStrict ? 0.72 : 0.88)) return false;
    // High plant counts loosen the flower-map gate so beds can fill
    const gate = ecoStrict ? 0.1 : 0.035;
    return flower * Math.max(0.35, amount) + moss * 0.2 + (1 - soil) * 0.1 > gate;
  }

  function rebuild() {
    for (const f of fields) {
      group.remove(f.root);
      f.dispose();
    }
    fields = [];
    plantCount = 0;

    const n = THREE.MathUtils.clamp(Math.round(targetCount), WILDFLORA_MIN_COUNT, WILDFLORA_MAX_COUNT);
    const radiusM = radiusForCount(n);
    lastRadiusM = radiusM;
    const patches = scalePatchesToTotal(n, radiusM);
    const rand = mulberry32(seed ^ (n * 2654435761) ^ Math.round(radiusM * 100));

    // Density LOD: drop near ribbons / shadows when the field is huge
    const skipNear = n > 8_000;
    const farOnly = n > 28_000;
    const castShadow = castShadowOpt && n <= 2_500;
    const ecoStrict = n < 2_000;

    for (const patch of patches) {
      if (patch.count <= 0) continue;
      try {
        // Oversample so ecology / collar culls still leave ~target density
        const over = ecoStrict ? 1.35 : n > 8000 ? 3.2 : 2.4;
        const inflated = {
          ...patch,
          count: Math.min(80_000, Math.ceil(patch.count * over))
        };
        let spots = placementsForPatch(inflated, rand).filter((s) =>
          acceptSpot(s.x, s.z, radiusM, ecoStrict)
        );
        if (spots.length < patch.count) {
          const raw = placementsForPatch(inflated, rand);
          const extras = raw.filter(
            (s) =>
              Math.hypot(s.x, s.z) >= COLLAR_CLEAR_M &&
              acceptSpot(s.x, s.z, radiusM, false)
          );
          const seen = new Set(spots.map((s) => `${s.x.toFixed(2)},${s.z.toFixed(2)}`));
          for (const s of extras) {
            if (spots.length >= patch.count) break;
            const key = `${s.x.toFixed(2)},${s.z.toFixed(2)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            spots.push(s);
          }
        }
        if (spots.length > patch.count) spots = spots.slice(0, patch.count);
        if (spots.length === 0) continue;

        const field = createInstancedSpecies(patch.id, spots, {
          skipNear,
          farOnly,
          dualLod: !farOnly && !skipNear,
          castShadow,
          nearDist: patch.id.includes('grass') ? 12 : 9,
          midDist: patch.id.includes('grass') ? 32 : 24,
          heightAt
        });
        field.setFocusPolicy?.(focusPolicy);
        if (opts.csm?.bindObject) opts.csm.bindObject(field.root);
        else if (opts.csm?.setupMaterial) {
          field.root.traverse((o) => {
            if (o.isMesh && o.material) opts.csm.setupMaterial(o.material);
          });
        }
        group.add(field.root);
        fields.push(field);
        plantCount += field.count;
      } catch (e) {
        console.warn('[wildflora] skip', patch.id, e);
      }
    }
  }

  rebuild();

  return {
    group,
    get count() {
      return plantCount;
    },
    get targetCount() {
      return targetCount;
    },
    get amount() {
      return amount;
    },
    get radiusM() {
      return lastRadiusM;
    },
    /** Ecology / ground-paint bias only (0–1.6). */
    setAmount(v) {
      amount = THREE.MathUtils.clamp(v, 0, 1.6);
      rebuild();
    },
    /** Absolute plant budget (50–42 000 ≈ 100× default). */
    setCount(v) {
      targetCount = THREE.MathUtils.clamp(
        Math.round(v),
        WILDFLORA_MIN_COUNT,
        WILDFLORA_MAX_COUNT
      );
      rebuild();
    },
    setRadius(v) {
      baseRadiusM = THREE.MathUtils.clamp(v, 12, WILDFLORA_RADIUS_MAX_M);
      rebuild();
    },
    rebuild,
    /**
     * @param {number} t
     * @param {THREE.Camera} [camera]
     */
    /**
     * Drive DOF-aware cheap LOD (far mesh + optional thinning outside focus).
     * @param {{ distance: number, range?: number, thin?: boolean } | null} policy
     */
    setFocusPolicy(policy) {
      focusPolicy =
        policy && Number.isFinite(policy.distance)
          ? {
              distance: policy.distance,
              range: Math.max(1, policy.range ?? 10),
              thin: policy.thin !== false
            }
          : null;
      for (const f of fields) f.setFocusPolicy?.(focusPolicy);
    },
    update(t, camera) {
      tickWindMaterials(t);
      if (!camera) return;
      for (const f of fields) f.update(camera, t, sampleWindPressure);
    },
    dispose() {
      for (const f of fields) {
        group.remove(f.root);
        f.dispose();
      }
      fields = [];
      plantCount = 0;
    },
    species: MEADOW_PATCHES.map((p) => p.id),
    defaultTotal: DEFAULT_TOTAL,
    maxCount: WILDFLORA_MAX_COUNT
  };
}
