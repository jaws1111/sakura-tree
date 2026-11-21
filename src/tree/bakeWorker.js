/**
 * Web Worker: Stages A–C of the bark bake (skeleton + hybrid/MC mesh).
 * Returns transferable typed arrays — main thread builds BufferGeometry + Mesh
 * and re-attaches woodSurface (functions cannot cross the worker boundary).
 */
import { buildSpaceColonizationSkeleton } from './skeleton.js';
import { bakeMarchingCubes } from './mesher.js';
import { bakeHybrid, HYBRID_DEFAULTS } from './hybridMesher.js';
import { SDF_VOXEL_TRUNK_M } from '../units.js';

function packGeometry(geometry) {
  const pos = geometry.getAttribute('position').array;
  const nrm = geometry.getAttribute('normal').array;
  const uv = geometry.getAttribute('uv').array;
  const idx = geometry.getIndex().array;
  const P = pos.slice();
  const N = nrm.slice();
  const U = uv.slice();
  const I = idx instanceof Uint32Array ? idx.slice() : new Uint32Array(idx);
  return {
    P,
    N,
    U,
    I,
    barkIndexCount: geometry.userData?.barkIndexCount ?? null
  };
}

self.onmessage = (ev) => {
  const { id, params } = ev.data || {};
  const t0 = performance.now();
  try {
    const skeleton = buildSpaceColonizationSkeleton({
      seed: params.seed,
      attractorCount: params.attractorCount,
      rootAttractorCount: params.rootAttractorCount,
      stepPrimaryM: params.stepPrimaryM,
      stepTwigM: params.stepTwigM,
      stepRootM: params.stepRootM,
      killRadiusM: params.killRadiusM,
      influenceRadiusM: params.influenceRadiusM,
      rootKillRadiusM: params.rootKillRadiusM,
      rootInfluenceRadiusM: params.rootInfluenceRadiusM,
      maxIterations: params.maxIterations,
      maxRootIterations: params.maxRootIterations,
      tropism: params.tropism,
      geotropism: params.geotropism,
      rootEmergence: params.rootEmergence ?? 0,
      includeRoots: params.includeRoots !== false,
      leaderCount: params.leaderCount,
      twigDensity: params.twigDensity,
      twigBranchMult: params.twigBranchMult,
      forkYM: params.forkYM,
      heightM: params.heightM,
      crownRadiusM: params.crownRadiusM,
      trunkBaseRadiusM: params.trunkBaseRadiusM,
      maxAerialNodes: params.maxAerialNodes
    });
    const tSk = performance.now();
    self.postMessage({
      id,
      progress: 'skeleton',
      nodes: skeleton.nodes.length,
      edges: skeleton.edges.length
    });

    let geometry;
    let stats;
    if (params.mesher === 'mc') {
      delete skeleton.woodSurface;
      ({ geometry, stats } = bakeMarchingCubes(skeleton, {
        voxelM: params.voxelM ?? SDF_VOXEL_TRUNK_M * 2,
        nearestK: params.nearestK,
        includeBark: params.includeBark,
        simplifyCellScale: params.simplifyCellScale ?? 1.15
      }));
      stats.mesher = 'mc';
    } else {
      const cellM =
        params.hybridCellM ?? Math.min(0.12, Math.max(0.03, (params.voxelM ?? 0.065) * 0.6));
      ({ geometry, stats } = bakeHybrid(skeleton, {
        cellM,
        decimateReduction: params.hybridDecimate ?? HYBRID_DEFAULTS.decimateReduction,
        capTubeBase: params.capTubeBase ?? false
      }));
    }
    const tMesh = performance.now();
    stats.skeletonMs = tSk - t0;
    stats.meshMs = tMesh - tSk;
    stats.bakeMs = tMesh - t0;
    stats.edgeCount = skeleton.edges.length;
    stats.nodeCount = skeleton.nodes.length;
    stats.worker = true;
    stats.barkIndexCount = stats.barkIndexCount ?? geometry.userData?.barkIndexCount;

    // Drop non-cloneable woodSurface before postMessage
    const hadWood = Boolean(skeleton.woodSurface);
    delete skeleton.woodSurface;

    const packed = packGeometry(geometry);
    self.postMessage({
      id,
      progress: 'before-post',
      nodes: skeleton.nodes.length,
      edges: skeleton.edges.length,
      verts: packed.P.length / 3,
      triangles: (packed.I.length / 3) | 0
    });
    const transfer = [packed.P.buffer, packed.N.buffer, packed.U.buffer, packed.I.buffer];
    self.postMessage(
      {
        id,
        ok: true,
        packed,
        stats,
        skeleton,
        hadWood,
        hybridOpts: {
          cellM: stats.cellM ?? params.voxelM,
          minSides: HYBRID_DEFAULTS.minSides,
          capTubeBase: params.capTubeBase ?? false,
          rCutScale: HYBRID_DEFAULTS.rCutScale,
          rCutMin: HYBRID_DEFAULTS.rCutMin
        }
      },
      transfer
    );
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: String(err?.stack || err)
    });
  }
};
