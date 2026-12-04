import * as THREE from 'three';
import { assembleLodAsset } from '../lodParts.js';
import {
  softPetalGeometry,
  softBladeGeometry,
  curvedStemGeometry,
  makeStemCurve,
  stemPoint,
  stemTangent,
  foliageMaterial,
  applyWindSway,
  groundAndFit
} from '../organic.js';

export const ASSET_ID = 'veg-marigold-02';

const PRIMARY_HEX = '#E85D04';
const PRIMARY = 0xe85d04;
const SECONDARY = 0x8b4513;
const STEM = 0x4a6b38;
const LEAF = 0x5a8a40;
const SCALE_M = 0.28;
const LOD_BIAS = 1.0;
const STEM_H = 0.24;
const STEM_BEND = 0.048;

const stemMat = applyWindSway(foliageMaterial({ color: STEM, roughness: 0.88, doubleSide: false }), {
  strength: 0.005
});
const leafMat = foliageMaterial({ color: LEAF, roughness: 0.9, vertexColors: true });
const petalMat = applyWindSway(
  foliageMaterial({ color: PRIMARY, roughness: 0.72, vertexColors: true }),
  { strength: 0.008 }
);
const receptacleMat = foliageMaterial({ color: SECONDARY, roughness: 0.85, doubleSide: false });
const farMat = foliageMaterial({ color: PRIMARY, roughness: 0.9 });

function stemCurve() {
  return makeStemCurve({ height: STEM_H, bend: STEM_BEND });
}

function buildStem(level) {
  const mesh = new THREE.Mesh(
    curvedStemGeometry({
      curve: stemCurve(),
      radiusTop: level === 2 ? 0.0016 : 0.002,
      radiusBottom: level === 2 ? 0.0026 : 0.0032,
      radial: level === 0 ? 5 : 3,
      tubular: level === 0 ? 6 : 3
    }),
    stemMat
  );
  mesh.name = 'stem';
  return mesh;
}

function buildLeafLinear(level) {
  if (level !== 0) return null;
  const g = new THREE.Group();
  g.name = 'leafLinear';
  const curve = stemCurve();
  const attach = [
    { t: 0.34, side: 1 },
    { t: 0.24, side: -1 }
  ];
  for (const { t, side } of attach) {
    const p = stemPoint(curve, t);
    const tan = stemTangent(curve, t);
    const sideV = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 1, 0));
    if (sideV.lengthSq() < 1e-6) sideV.set(1, 0, 0);
    sideV.normalize().multiplyScalar(side * 0.008);
    const leaf = new THREE.Mesh(
      softBladeGeometry({
        height: side > 0 ? 0.055 : 0.048,
        width: 0.009,
        lean: side * 0.12,
        segs: 5,
        arch: 0.06,
        colorBase: 0x2d4a22,
        colorTip: LEAF
      }),
      leafMat
    );
    leaf.position.copy(p).add(sideV);
    leaf.rotation.order = 'YXZ';
    leaf.rotation.y = Math.atan2(sideV.x, sideV.z);
    leaf.rotation.z = side * -0.4;
    g.add(leaf);
  }
  return g;
}

/** Petals live in a local head frame (+Y = stem tip up) so the pom sits on the receptacle. */
function addPetalRingLocal(pom, count, ringR, baseY, length, width, tilt, yaw0, segs) {
  const petalGeo = softPetalGeometry({
    length,
    width,
    segs,
    tipSharp: 0.16,
    cup: 0.016,
    colorBase: SECONDARY,
    colorTip: PRIMARY
  });
  const step = (Math.PI * 2) / count;
  for (let i = 0; i < count; i++) {
    const yaw = yaw0 + step * i;
    const mesh = new THREE.Mesh(petalGeo, petalMat);
    mesh.position.set(Math.cos(yaw) * ringR, baseY, Math.sin(yaw) * ringR);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = yaw;
    mesh.rotation.x = -tilt;
    pom.add(mesh);
  }
}

function buildPetalRing(level) {
  const head = new THREE.Group();
  head.name = 'petalRing';
  const tip = stemPoint(stemCurve(), 1);
  const up = stemTangent(stemCurve(), 1);

  const pom = new THREE.Group();
  pom.position.copy(tip);
  pom.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up.clone().normalize());
  head.add(pom);

  if (level === 2) {
    const card = new THREE.Mesh(
      softPetalGeometry({ length: 0.08, width: 0.07, segs: 5, tipSharp: 0.1, cup: 0.018 }),
      farMat
    );
    card.position.y = 0.02;
    card.rotation.x = -0.3;
    pom.add(card);
    return head;
  }

  const receptacle = new THREE.Mesh(
    new THREE.SphereGeometry(0.012, level === 0 ? 7 : 4, level === 0 ? 4 : 3),
    receptacleMat
  );
  receptacle.scale.set(1.15, 0.6, 1.15);
  pom.add(receptacle);

  if (level === 0) {
    addPetalRingLocal(pom, 6, 0.012, 0.008, 0.048, 0.018, 0.75, 0, 6);
    addPetalRingLocal(pom, 6, 0.016, 0.018, 0.052, 0.019, 0.62, Math.PI / 6, 6);
  } else {
    addPetalRingLocal(pom, 3, 0.013, 0.01, 0.042, 0.016, 0.7, 0, 4);
    addPetalRingLocal(pom, 2, 0.015, 0.016, 0.046, 0.017, 0.6, Math.PI / 3, 4);
  }
  return head;
}

const parts = [
  { name: 'stem', build: buildStem },
  { name: 'leafLinear', build: buildLeafLinear },
  { name: 'petalRing', build: buildPetalRing }
];

/** @param {{ lodForce?: 0|1|2, part?: string }} [opts] */
export function create(opts = {}) {
  const root = assembleLodAsset(
    { id: ASSET_ID, primaryHex: PRIMARY_HEX, scaleM: SCALE_M, lodBias: LOD_BIAS, parts },
    opts
  );
  root.userData.windMaterials = [stemMat, petalMat];
  return groundAndFit(root, SCALE_M);
}
