/**
 * Tree size & complexity model (v1.2).
 *
 * The UI exposes a few physically meaningful knobs — height, crown radius, trunk (fork) height, complexity — and this
 * module derives every bake parameter from them, so a 2.5 m bonsai and a 17 m ancient tree both get a sensible
 * colonisation density instead of the 9 m hero tree's numbers.
 *
 *   • Resolution of the colonisation follows √(size):  step, influence & kill radii scale with √s, so a big tree has
 *     coarser primary limbs and a small one finer; the *thin* blossom-gauge wood (twig step, 3 mm tips) stays physical.
 *   • Attractor count follows crown volume divided by the cell volume it resolves (∝ V · s^-1.5), times `complexity`.
 *   • Iterations follow height, root effort follows crown radius.
 */
import { TREE_HEIGHT_M, CROWN_RADIUS_M, Y_FORK_M, TRUNK_BASE_RADIUS_M } from '../units.js';

const REF_VOL = CROWN_RADIUS_M * CROWN_RADIUS_M * (TREE_HEIGHT_M - Y_FORK_M);

/** Named sizes. `crownRadiusM` is the half-spread of the crown at its widest. */
export const SIZE_PRESETS = Object.freeze({
  bonsai: { label: 'Bonsai', heightM: 2.5, crownRadiusM: 1.4, forkYM: 0.55 },
  sapling: { label: 'Sapling', heightM: 4.5, crownRadiusM: 2.2, forkYM: 1.0 },
  young: { label: 'Young', heightM: 6.5, crownRadiusM: 3.2, forkYM: 1.5 },
  mature: { label: 'Mature', heightM: 9, crownRadiusM: 4, forkYM: 2 },
  grand: { label: 'Grand', heightM: 13, crownRadiusM: 6.5, forkYM: 2.7 },
  ancient: { label: 'Ancient', heightM: 17, crownRadiusM: 9, forkYM: 3.4 }
});

export const SIZE_LIMITS = Object.freeze({
  heightM: [1.5, 22],
  crownRadiusM: [0.8, 11],
  complexity: [0.25, 2]
});

export const DEFAULT_TREE_SPEC = Object.freeze({
  heightM: TREE_HEIGHT_M,
  crownRadiusM: CROWN_RADIUS_M,
  forkYM: Y_FORK_M,
  /** 0.25 sparse … 1 default … 2 very dense (rebuild cost grows roughly linearly) */
  complexity: 1
});

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** @param {Partial<typeof DEFAULT_TREE_SPEC>} spec  @returns {typeof DEFAULT_TREE_SPEC} */
export function normalizeTreeSpec(spec = {}) {
  const H = clamp(Number(spec.heightM ?? DEFAULT_TREE_SPEC.heightM), ...SIZE_LIMITS.heightM);
  const R = clamp(Number(spec.crownRadiusM ?? DEFAULT_TREE_SPEC.crownRadiusM), ...SIZE_LIMITS.crownRadiusM);
  const fork = clamp(Number(spec.forkYM ?? DEFAULT_TREE_SPEC.forkYM), 0.3, H * 0.6);
  const complexity = clamp(Number(spec.complexity ?? 1), ...SIZE_LIMITS.complexity);
  return { heightM: H, crownRadiusM: R, forkYM: fork, complexity };
}

/**
 * @param {Partial<typeof DEFAULT_TREE_SPEC>} specIn
 * @returns {object} bake parameter overrides (merge over DEFAULT_BAKE_PARAMS)
 */
export function deriveBakeParams(specIn = {}) {
  const spec = normalizeTreeSpec(specIn);
  const { heightM: H, crownRadiusM: R, forkYM: fork, complexity: c } = spec;
  const s = H / TREE_HEIGHT_M;
  const sq = Math.sqrt(s);
  const vol = (R * R * Math.max(0.5, H - fork)) / REF_VOL;
  const rScale = R / CROWN_RADIUS_M;

  const attractorCount = Math.round(clamp(700 * vol * Math.pow(s, -1.5) * c, 60, 2600));
  const rootAttractorCount = Math.round(clamp(350 * rScale * rScale * Math.min(c, 1.5), 80, 900));
  return {
    heightM: H,
    crownRadiusM: R,
    forkYM: fork,
    trunkBaseRadiusM: clamp(TRUNK_BASE_RADIUS_M * Math.pow(s, 1.05) * (0.85 + 0.15 * rScale), 0.035, 0.6),
    attractorCount,
    rootAttractorCount,
    stepPrimaryM: clamp(0.2 * sq, 0.1, 0.3),
    influenceRadiusM: clamp(1.05 * sq, 0.55, 1.6),
    killRadiusM: clamp(0.34 * sq, 0.18, 0.5),
    stepRootM: clamp(0.12 * sq, 0.07, 0.2),
    rootInfluenceRadiusM: clamp(0.9 * sq, 0.5, 1.3),
    rootKillRadiusM: clamp(0.28 * sq, 0.16, 0.42),
    maxIterations: Math.round(clamp(160 * s, 90, 360)),
    maxRootIterations: Math.round(clamp(110 * rScale, 70, 220)),
    leaderCount: Math.round(clamp(4 + 2 * c * Math.sqrt(rScale), 4, 12)),
    twigDensity: clamp(c, 0.3, 2),
    maxAerialNodes: Math.round(clamp(14000 + 14000 * vol * c, 12000, 70000)),
    voxelM: clamp(0.065 * Math.pow(s, 0.5), 0.045, 0.1)
  };
}

/**
 * Cheap pre-bake estimate shown in the UI (calibrated against the benchmark: ~linear in attractors).
 * @returns {{ attractors:number, estNodes:number, estBlossoms:number, costLabel:string, costClass:'low'|'mid'|'high' }}
 */
export function estimateCost(specIn = {}) {
  const p = deriveBakeParams(specIn);
  const spec = normalizeTreeSpec(specIn);
  const estNodes = Math.round(Math.min(p.maxAerialNodes, p.attractorCount * 9 * Math.pow(spec.heightM / TREE_HEIGHT_M, 0.5) + 2500 * spec.complexity));
  const estBlossoms = Math.round(estNodes * 0.6);
  const work = p.attractorCount * p.maxIterations;
  const costClass = work < 150_000 ? 'low' : work < 420_000 ? 'mid' : 'high';
  const costLabel = costClass === 'low' ? 'fast rebuild' : costClass === 'mid' ? 'moderate rebuild' : 'slow rebuild';
  return { attractors: p.attractorCount, estNodes, estBlossoms, costLabel, costClass };
}

/** Closest named preset (for UI highlighting) or null when custom. */
export function matchPreset(specIn = {}) {
  const s = normalizeTreeSpec(specIn);
  for (const [k, v] of Object.entries(SIZE_PRESETS)) {
    if (Math.abs(v.heightM - s.heightM) < 0.05 && Math.abs(v.crownRadiusM - s.crownRadiusM) < 0.05) return k;
  }
  return null;
}
