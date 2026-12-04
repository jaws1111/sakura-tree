/**
 * Benchmark + sanity check of the v1.2 tree size / complexity model (headless).
 *
 *   node scripts/bench-tree-size.mjs [--json out.json] [--quick]
 *
 * For every size preset × complexity it builds the skeleton and the hybrid bark mesh with deriveBakeParams() and reports
 * node count, triangles, timings and whether the generated crown really spans the requested height / radius.
 */
import fs from 'node:fs';
import { BarkVolumeMesher, DEFAULT_BAKE_PARAMS } from '../src/tree/BarkVolumeMesher.js';
import { SIZE_PRESETS, deriveBakeParams, estimateCost } from '../src/tree/treeSpec.js';

const argv = process.argv.slice(2);
const quick = argv.includes('--quick');
const jsonIdx = argv.indexOf('--json');
const rows = [];
const complexities = quick ? [1] : [0.5, 1, 1.5];

console.log('size      H     R   cx   attr  nodes   edges  skel ms  mesh ms   tris     topY  spreadR  est');
for (const [key, preset] of Object.entries(SIZE_PRESETS)) {
  for (const cx of complexities) {
    const spec = { ...preset, complexity: cx };
    const derived = deriveBakeParams(spec);
    const mesher = new BarkVolumeMesher();
    const t0 = performance.now();
    const sk = mesher.buildSkeleton({ ...DEFAULT_BAKE_PARAMS, ...derived });
    const t1 = performance.now();
    const bake = mesher.bakeMesh(sk, { ...DEFAULT_BAKE_PARAMS, ...derived });
    const t2 = performance.now();
    let topY = -Infinity;
    let spread = 0;
    for (const n of sk.nodes) {
      if (n.position.y >= 0) {
        topY = Math.max(topY, n.position.y);
        spread = Math.max(spread, Math.hypot(n.position.x, n.position.z));
      }
    }
    const tris = (bake.geometry.getIndex()?.count ?? 0) / 3;
    const est = estimateCost(spec);
    const row = {
      size: key,
      heightM: preset.heightM,
      crownRadiusM: preset.crownRadiusM,
      complexity: cx,
      attractors: derived.attractorCount,
      nodes: sk.nodes.length,
      edges: sk.edges.length,
      skeletonMs: Math.round(t1 - t0),
      meshMs: Math.round(t2 - t1),
      tris,
      topY: Number(topY.toFixed(2)),
      spreadR: Number(spread.toFixed(2)),
      estCost: est.costClass
    };
    rows.push(row);
    console.log(
      `${key.padEnd(8)} ${String(row.heightM).padStart(4)} ${String(row.crownRadiusM).padStart(4)} ${String(cx).padStart(4)} ${String(row.attractors).padStart(5)} ${String(row.nodes).padStart(6)} ${String(row.edges).padStart(7)} ${String(row.skeletonMs).padStart(8)} ${String(row.meshMs).padStart(8)} ${String(tris).padStart(7)} ${String(row.topY).padStart(8)} ${String(row.spreadR).padStart(8)}  ${est.costClass}`
    );
  }
}
if (jsonIdx >= 0) fs.writeFileSync(argv[jsonIdx + 1], JSON.stringify(rows, null, 2));
