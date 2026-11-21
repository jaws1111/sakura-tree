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

export const ASSET_ID = 'veg-dandelion-03';

const PRIMARY_HEX = '#F4D03F';
const PRIMARY = 0xf4d03f;
const SECONDARY = 0xd4ac0d;
const CENTER = 0xc9b80d;
const STEM = 0x5a7a3a;
const SCALE_M = 0.35;
const LOD_BIAS = 0.9;
const STEM_H = 0.33;
const STEM_BEND = 0.07;

const stemMat = applyWindSway(foliageMaterial({ color: STEM, roughness: 0.82, doubleSide: false }), {
  strength: 0.01
});
const receptacleMat = foliageMaterial({ color: SECONDARY, roughness: 0.65, doubleSide: false });
const centerMat = foliageMaterial({ color: CENTER, roughness: 0.55, doubleSide: false });
const liguleMat = applyWindSway(
  foliageMaterial({ color: PRIMARY, roughness: 0.72, vertexColors: true }),
  { strength: 0.008 }
);
const farMat = foliageMaterial({ color: PRIMARY, roughness: 0.78 });

function stemCurve() {
  return makeStemCurve({ height: STEM_H, bend: STEM_BEND });
}

function buildHollowStem(level) {
  const mesh = new THREE.Mesh(
    curvedStemGeometry({
      curve: stemCurve(),
      radiusTop: level === 2 ? 0.0022 : 0.0028,
      radiusBottom: level === 2 ? 0.003 : 0.0036,
      radial: level === 0 ? 6 : 3,
      tubular: level === 0 ? 7 : level === 1 ? 4 : 2
    }),
    stemMat
  );
  mesh.name = 'hollowStem';
  return mesh;
}

function buildLiguleDisc(level) {
  const tip = stemPoint(stemCurve(), 1);
  const up = stemTangent(stemCurve(), 1);
  if (level === 2) {
    const card = new THREE.Mesh(
      softPetalGeometry({ length: 0.08, width: 0.07, segs: 4, tipSharp: 0.1, cup: 0.012 }),
      farMat
    );
    card.name = 'liguleDisc';
    card.position.copy(tip);
    card.rotation.x = -0.55;
    return card;
  }

  const count = level === 0 ? 22 : 8;
  const segs = level === 0 ? 5 : 3;
  const g = new THREE.Group();
  g.name = 'liguleDisc';
  const liguleGeo = softBladeGeometry({
    height: 0.055,
    width: 0.0035,
    lean: 0.02,
    segs,
    arch: 0.012,
    colorBase: SECONDARY,
    colorTip: PRIMARY
  });
  const right = new THREE.Vector3(1, 0, 0);
  if (Math.abs(up.y) < 0.95) right.crossVectors(up, new THREE.Vector3(0, 1, 0)).normalize();
  const fwd = new THREE.Vector3().crossVectors(right, up).normalize();

  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const mesh = new THREE.Mesh(liguleGeo, liguleMat);
    const radial = right
      .clone()
      .multiplyScalar(Math.cos(a) * 0.009)
      .addScaledVector(fwd, Math.sin(a) * 0.009);
    mesh.position.copy(tip).add(radial).addScaledVector(up, 0.006);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = a;
    mesh.rotation.x = -(Math.PI * 0.5 - 0.2);
    g.add(mesh);
  }
  return g;
}

function buildReceptacle(level) {
  if (level === 2) return null;
  const g = new THREE.Group();
  g.name = 'receptacle';
  const tip = stemPoint(stemCurve(), 1);
  const up = stemTangent(stemCurve(), 1);
  const cup = new THREE.Mesh(
    new THREE.SphereGeometry(0.011, level === 0 ? 8 : 4, 3),
    receptacleMat
  );
  cup.position.copy(tip).addScaledVector(up, 0.002);
  cup.scale.set(1.15, 0.65, 1.15);
  g.add(cup);
  if (level === 0) {
    const center = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 6, 4), centerMat);
    center.position.copy(tip).addScaledVector(up, 0.01);
    g.add(center);
  }
  return g;
}

const parts = [
  { name: 'hollowStem', build: buildHollowStem },
  { name: 'liguleDisc', build: buildLiguleDisc },
  { name: 'receptacle', build: buildReceptacle }
];

/** @param {{ lodForce?: 0|1|2, part?: string }} [opts] */
export function create(opts = {}) {
  const root = assembleLodAsset(
    { id: ASSET_ID, primaryHex: PRIMARY_HEX, scaleM: SCALE_M, lodBias: LOD_BIAS, parts },
    opts
  );
  root.userData.windMaterials = [stemMat, liguleMat];
  return groundAndFit(root, SCALE_M);
}
