import * as THREE from 'three';
import { assembleLodAsset } from '../lodParts.js';
import {
  softPetalGeometry,
  softBladeGeometry,
  curvedStemGeometry,
  makeStemCurve,
  stemPoint,
  foliageMaterial,
  applyWindSway,
  groundAndFit
} from '../organic.js';

export const ASSET_ID = 'veg-lavender-09';

const PRIMARY_HEX = '#7B68EE';
const PRIMARY = 0x7b68ee;
const SECONDARY = 0xa9c4a9;
const LEAF = 0xa9c4a9;
const SCALE_M = 0.35;
const LOD_BIAS = 1.0;

const floretMat = foliageMaterial({ color: PRIMARY, roughness: 0.7, emissiveLift: 0.18 });
const moundMat = foliageMaterial({ color: SECONDARY, roughness: 0.88, doubleSide: false, emissiveLift: 0.1 });
const stemMat = applyWindSway(foliageMaterial({ color: 0x6a7a62, roughness: 0.88, doubleSide: false }), {
  strength: 0.006
});
const leafMat = foliageMaterial({ color: LEAF, roughness: 0.85, vertexColors: true, emissiveLift: 0.14 });
const farMat = foliageMaterial({ color: PRIMARY, roughness: 0.82, emissiveLift: 0.16 });

const SPIKE_AZIM = [0.35, Math.PI * 0.66, Math.PI * 1.42];

function spikeCurve(az, height, bend = 0.045) {
  const base = new THREE.Vector3(Math.cos(az) * 0.03, 0.04, Math.sin(az) * 0.03);
  const mid = base
    .clone()
    .add(new THREE.Vector3(Math.cos(az) * bend * 1.15, height * 0.48, Math.sin(az) * bend * 0.85));
  const tip = base
    .clone()
    .add(new THREE.Vector3(Math.cos(az) * bend * 0.55, height, Math.sin(az) * bend * 0.4));
  return new THREE.QuadraticBezierCurve3(base, mid, tip);
}

function buildMoundBase(level) {
  if (level === 2) return null;
  const g = new THREE.Group();
  g.name = 'moundBase';
  const seg = level === 0 ? 6 : 4;
  const mound = new THREE.Mesh(
    new THREE.SphereGeometry(level === 0 ? 0.06 : 0.05, seg, level === 0 ? 5 : 3, 0, Math.PI * 2, 0, Math.PI * 0.52),
    moundMat
  );
  mound.position.y = 0.026;
  g.add(mound);
  return g;
}

function buildLeafLinear(level) {
  if (level === 2) return null;
  const g = new THREE.Group();
  g.name = 'leafLinear';
  const count = level === 0 ? 8 : 2;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + 0.2;
    const leaf = new THREE.Mesh(
      softBladeGeometry({
        height: level === 0 ? 0.045 : 0.032,
        width: 0.005,
        lean: 0.08,
        segs: level === 0 ? 4 : 3,
        arch: 0.04,
        colorBase: 0x6a8068,
        colorTip: LEAF
      }),
      leafMat
    );
    leaf.name = 'leaf';
    const r = 0.036;
    leaf.position.set(Math.cos(a) * r, 0.022, Math.sin(a) * r);
    leaf.rotation.y = a + Math.PI * 0.5;
    leaf.rotation.z = -0.4;
    g.add(leaf);
  }
  return g;
}

function buildSpikeSquare(level) {
  const g = new THREE.Group();
  g.name = 'spikeSquare';
  if (level === 2) {
    for (let s = 0; s < 2; s++) {
      const az = SPIKE_AZIM[s];
      const base = new THREE.Vector3(Math.cos(az) * 0.03, 0.02, Math.sin(az) * 0.03);
      const card = new THREE.Mesh(
        softBladeGeometry({
          height: 0.18,
          width: 0.018,
          lean: 0.02,
          segs: 3,
          arch: 0.03,
          colorBase: 0x6a58c8,
          colorTip: PRIMARY
        }),
        farMat
      );
      // Blade origin at base — plant from mound, not floating mid-spike
      card.position.copy(base);
      card.rotation.y = az;
      g.add(card);
    }
    return g;
  }

  const spikeCount = level === 0 ? 3 : 2;
  const floretCounts = level === 0 ? [8, 7, 7] : [4, 3];
  const spikeH = level === 0 ? 0.18 : 0.1;
  // Readable florets on the spike (were ~1 cm — looked like beads).
  const floretGeo = softPetalGeometry({
    length: level === 0 ? 0.024 : 0.022,
    width: level === 0 ? 0.018 : 0.016,
    segs: 5,
    tipSharp: 0.22,
    cup: 0.008
  });

  for (let s = 0; s < spikeCount; s++) {
    const az = SPIKE_AZIM[s];
    const bend = 0.038 + s * 0.012;
    const curve = spikeCurve(az, spikeH, bend);
    const spike = new THREE.Group();
    spike.name = `spike${s}`;

    const stem = new THREE.Mesh(
      curvedStemGeometry({
        curve,
        radiusTop: 0.0013,
        radiusBottom: 0.002,
        radial: 3,
        tubular: level === 0 ? 4 : 3
      }),
      stemMat
    );
    stem.name = 'spikeStem';
    spike.add(stem);

    const n = floretCounts[s];
    const florets = new THREE.InstancedMesh(floretGeo, floretMat, n);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const t = 0.2 + (i / Math.max(1, n - 1)) * 0.72;
      p.copy(stemPoint(curve, t));
      // Petal cups outward from spike
      q.setFromEuler(new THREE.Euler(-0.55, (i * 1.1 + s) % (Math.PI * 2), 0, 'YXZ'));
      const sval = 0.95 + (i % 3) * 0.04;
      sc.set(sval, sval, sval);
      m.compose(p, q, sc);
      florets.setMatrixAt(i, m);
    }
    florets.instanceMatrix.needsUpdate = true;
    spike.add(florets);
    g.add(spike);
  }
  return g;
}

const parts = [
  { name: 'moundBase', build: buildMoundBase },
  { name: 'leafLinear', build: buildLeafLinear },
  { name: 'spikeSquare', build: buildSpikeSquare }
];

/** @param {{ lodForce?: 0|1|2, part?: string }} [opts] */
export function create(opts = {}) {
  const root = assembleLodAsset(
    { id: ASSET_ID, primaryHex: PRIMARY_HEX, scaleM: SCALE_M, lodBias: LOD_BIAS, parts },
    opts
  );
  root.userData.windMaterials = [stemMat];
  return groundAndFit(root, SCALE_M);
}
