import * as THREE from 'three';
import { assembleLodAsset } from '../lodParts.js';
import {
  softPetalGeometry,
  softBellGeometry,
  softBladeGeometry,
  curvedStemGeometry,
  makeStemCurve,
  stemPoint,
  stemTangent,
  pedicelGeometry,
  placePedicel,
  foliageMaterial,
  applyWindSway,
  groundAndFit
} from '../organic.js';

export const ASSET_ID = 'veg-foxglove-19';

const PRIMARY_HEX = '#FF69B4';
const PRIMARY = 0xff69b4;
const SECONDARY = 0x6a0dad;
const LEAF = 0x5a8f52;
const SCALE_M = 1.2;
const LOD_BIAS = 0.65;
const STEM_H = 1.08;
const STEM_BEND = 0.055;

const bellMat = applyWindSway(
  foliageMaterial({ color: PRIMARY, roughness: 0.78, metalness: 0.02 }),
  { strength: 0.006 }
);
const throatMat = foliageMaterial({ color: SECONDARY, roughness: 0.7, doubleSide: false });
const stemMat = applyWindSway(foliageMaterial({ color: 0x4a6848, roughness: 0.9, doubleSide: false }), {
  strength: 0.005
});
const leafMat = foliageMaterial({ color: LEAF, roughness: 0.88, vertexColors: true });
const farMat = foliageMaterial({ color: PRIMARY, roughness: 0.82 });

const BELL_T = [0.28, 0.38, 0.48, 0.58, 0.68, 0.76, 0.84, 0.9, 0.95, 0.99];

function stemCurve(height = STEM_H) {
  return makeStemCurve({ height, bend: STEM_BEND });
}

function buildSpikeStem(level) {
  // Same height all LODs — mid/far used to shrink and pop vertically.
  const mesh = new THREE.Mesh(
    curvedStemGeometry({
      curve: stemCurve(STEM_H),
      radiusTop: level === 2 ? 0.0024 : 0.003,
      radiusBottom: level === 2 ? 0.0045 : 0.0055,
      radial: level === 0 ? 5 : 3,
      tubular: level === 0 ? 7 : level === 1 ? 4 : 3
    }),
    stemMat
  );
  mesh.name = 'spikeStem';
  return mesh;
}

function buildTubeBell(level) {
  const g = new THREE.Group();
  g.name = 'tubeBell';
  const curve = stemCurve(STEM_H);
  if (level === 2) {
    const tip = stemPoint(curve, 0.72);
    const card = new THREE.Mesh(
      softPetalGeometry({ length: 0.22, width: 0.11, segs: 4, tipSharp: 0.08, cup: 0.035 }),
      farMat
    );
    card.position.copy(tip);
    card.rotation.order = 'YXZ';
    card.rotation.x = -0.55;
    g.add(card);
    return g;
  }

  const count = level === 0 ? 10 : 4;
  // Real Digitalis bells are ~4–5 cm on a ~1 m spike — keep readable after scaleM fit.
  const bellGeo = softBellGeometry({
    length: level === 0 ? 0.12 : 0.1,
    radius: level === 0 ? 0.042 : 0.036,
    radial: 4,
    tubular: 4,
    throat: 0.38
  });
  const bells = new THREE.InstancedMesh(bellGeo, bellMat, count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    const t = BELL_T[i];
    const onStem = stemPoint(curve, t);
    const tan = stemTangent(curve, t);
    const side = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const sign = i % 2 === 0 ? 1 : -1;
    const blossomPos = onStem
      .clone()
      .addScaledVector(side, sign * 0.038)
      .addScaledVector(tan, 0.01);

    const ped = new THREE.Mesh(
      pedicelGeometry(onStem, blossomPos, { radius: level === 0 ? 0.0036 : 0.0026, radial: 4 }),
      stemMat
    );
    placePedicel(ped, onStem, blossomPos);
    ped.name = 'pedicel';
    g.add(ped);

    // Hang bell from pedicel end, mouth slightly downward
    const orient = tan.clone().multiplyScalar(-0.2).addScaledVector(side, sign * 0.9).normalize();
    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), orient);
    p.copy(blossomPos);
    m.compose(p, q, s);
    bells.setMatrixAt(i, m);

    if (level === 0 && i % 2 === 0) {
      const throat = new THREE.Mesh(new THREE.SphereGeometry(0.01, 4, 3), throatMat);
      throat.position.copy(blossomPos).addScaledVector(side, sign * -0.006);
      g.add(throat);
    }
  }
  bells.instanceMatrix.needsUpdate = true;
  g.add(bells);
  return g;
}

function buildRosetteLeaf(level) {
  if (level === 2) return null;
  const g = new THREE.Group();
  g.name = 'rosetteLeaf';
  const h = level === 0 ? 0.3 : 0.2;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.35;
    const leaf = new THREE.Mesh(
      softBladeGeometry({
        height: h,
        width: 0.02,
        lean: 0.12,
        segs: level === 0 ? 4 : 3,
        arch: 0.08,
        colorBase: 0x2a4a30,
        colorTip: LEAF
      }),
      leafMat
    );
    leaf.position.set(Math.cos(a) * 0.05, 0.012, Math.sin(a) * 0.05);
    leaf.rotation.y = a;
    leaf.rotation.z = -0.55;
    g.add(leaf);
  }
  return g;
}

const parts = [
  { name: 'spikeStem', build: buildSpikeStem },
  { name: 'tubeBell', build: buildTubeBell },
  { name: 'rosetteLeaf', build: buildRosetteLeaf }
];

/** @param {{ lodForce?: 0|1|2, part?: string }} [opts] */
export function create(opts = {}) {
  const root = assembleLodAsset(
    { id: ASSET_ID, primaryHex: PRIMARY_HEX, scaleM: SCALE_M, lodBias: LOD_BIAS, parts },
    opts
  );
  root.userData.windMaterials = [stemMat, bellMat];
  return groundAndFit(root, SCALE_M);
}
