/**
 * Headless falling-petal soak test (no GL). Runs the real FallingPetalDriftSystem for a few simulated
 * minutes and reports how many petals are airborne / resting / fading, and whether any airborne petal is "stalled"
 * (hovering: it did not descend over a 5 s window).
 *
 *   node scripts/sim-petals.mjs [--seconds 240] [--count 3000] [--rate 30] [--json out.json] [--assert]
 *
 * With --assert it exits non-zero when the shower dies out, when petals stall, or when the pool overflows.
 * (v1.1 failed this: every petal landed and stayed forever, so after count/rate seconds nothing fell any more.)
 */
import * as THREE from 'three';
import fs from 'node:fs';
import { FallingPetalDriftSystem } from '../src/petals/FallingPetalDriftSystem.js';

const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};
const SECONDS = Number(opt('seconds', 240));
const COUNT = Number(opt('count', 3000));
const RATE = Number(opt('rate', 30));
const DT = 1 / 60;
const DO_ASSERT = argv.includes('--assert');

// Fake crown: attach seats scattered over a 8 m wide, 5–8.5 m high shell
let seed = 7;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const seats = new Float32Array(9000 * 3);
for (let i = 0; i < 9000; i++) {
  const a = rnd() * Math.PI * 2;
  const r = Math.sqrt(rnd()) * 3.8;
  seats[i * 3] = Math.cos(a) * r;
  seats[i * 3 + 1] = 5 + rnd() * 3.5;
  seats[i * 3 + 2] = Math.sin(a) * r;
}

const scene = new THREE.Scene();
const sys = new FallingPetalDriftSystem(scene, COUNT, {});
if ('emissionRate' in sys) sys.emissionRate = RATE;
sys.setAttachPoints(seats);

const counts = () => {
  if (typeof sys.stats === 'function') return sys.stats();
  let a = 0;
  let g = 0;
  for (let i = 0; i < sys.count; i++) (sys.settleAge[i] >= 0 ? g++ : a++);
  return { airborne: a, ground: g, fading: 0, free: 0 };
};
const isAir = (i) => (sys.state ? sys.state[i] === 1 : sys.settleAge[i] < 0);

const rows = [];
let t = 0;
let prevY = null;
let worstStall = 0;
let maxGround = 0;
for (let step = 0; t < SECONDS; step++) {
  t += DT;
  sys.update(DT, t);

  // stall probe every 5 s: petals airborne at both samples that did not drop ≥ 0.1 m
  if (step % Math.round(5 / DT) === 0) {
    const cur = new Float32Array(sys.count).fill(NaN);
    let stalled = 0;
    let tracked = 0;
    for (let i = 0; i < sys.count; i++) {
      if (!isAir(i)) continue;
      cur[i] = sys.positions[i * 3 + 1];
      if (prevY && !Number.isNaN(prevY[i])) {
        tracked++;
        if (prevY[i] - cur[i] < 0.1 && cur[i] < prevY[i] + 0.3) stalled++;
      }
    }
    prevY = cur;
    if (t > 30) worstStall = Math.max(worstStall, tracked ? stalled / tracked : 0);
  }

  if (step % Math.round(10 / DT) === 0) {
    const s = counts();
    maxGround = Math.max(maxGround, s.ground);
    rows.push({ t: Math.round(t), airborne: s.airborne, ground: s.ground, fading: s.fading, free: s.free });
  }
}

console.log(' t(s)  airborne  ground  fading   free');
for (const r of rows) {
  console.log(
    `${String(r.t).padStart(5)}  ${String(r.airborne).padStart(8)}  ${String(r.ground).padStart(6)}  ${String(r.fading).padStart(6)}  ${String(r.free).padStart(5)}`
  );
}
const tail = rows.slice(-6);
const minTailAir = Math.min(...tail.map((r) => r.airborne));
console.log(`\nmin airborne over the last 60 s : ${minTailAir} of ${COUNT}`);
console.log(`worst stalled fraction (t>30 s)  : ${(worstStall * 100).toFixed(1)} %`);
console.log(`peak resting petals              : ${maxGround}`);
if (opt('json', null)) fs.writeFileSync(opt('json'), JSON.stringify(rows, null, 2));
if (DO_ASSERT) {
  const failures = [];
  if (minTailAir < Math.min(COUNT * 0.04, RATE * 4)) failures.push('shower died out');
  if (worstStall > 0.02) failures.push('airborne petals are hovering');
  if (maxGround > COUNT) failures.push('pool overflow');
  console.log(failures.length ? `FAIL: ${failures.join('; ')}` : 'PASS: shower keeps falling, nothing hovers');
  process.exit(failures.length ? 1 : 0);
}
