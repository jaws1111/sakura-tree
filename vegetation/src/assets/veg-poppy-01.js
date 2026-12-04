import * as THREE from 'three';
import { assembleLodAsset } from '../lodParts.js';
import {
  softPetalGeometry,
  curvedStemGeometry,
  makeStemCurve,
  stemPoint,
  stemTangent,
  foliageMaterial,
  applyWindSway,
  groundAndFit
} from '../organic.js';

export const ASSET_ID = 'veg-poppy-01';

const PRIMARY_HEX = '#C41E3A';
const PRIMARY = 0xc41e3a;
const SECONDARY = 0x8b0000;
const STEM = 0x3a5f32;
const SCALE_M = 0.45;
const LOD_BIAS = 0.8;
const STEM_H = 0.32;
const STEM_BEND = 0.055;

const petalMat = applyWindSway(
  foliageMaterial({ color: PRIMARY, roughness: 0.86, vertexColors: true }),
  { strength: 0.01 }
);
const stemMat = applyWindSway(foliageMaterial({ color: STEM, roughness: 0.92, doubleSide: false }), {
  strength: 0.006
});
const stamenMat = foliageMaterial({ color: 0x2a1810, roughness: 0.72, metalness: 0.05, doubleSide: false });
const farMat = foliageMaterial({ color: PRIMARY, roughness: 0.9 });

function stemCurve() {
  return makeStemCurve({ height: STEM_H, bend: STEM_BEND });
}

function buildStem(level) {
  const curve = stemCurve();
  const mesh = new THREE.Mesh(
    curvedStemGeometry({
      curve,
      radiusTop: level === 2 ? 0.002 : 0.0024,
      radiusBottom: level === 2 ? 0.0032 : 0.004,
      radial: level === 0 ? 5 : 3,
      tubular: level === 0 ? 6 : level === 1 ? 4 : 3
    }),
    stemMat
  );
  mesh.name = 'stemTube';
  return mesh;
}

function buildPetals(level) {
  const g = new THREE.Group();
  g.name = 'petalSoft';
  const tip = stemPoint(stemCurve(), 1);
  if (level === 2) {
    const card = new THREE.Mesh(
      softPetalGeometry({ length: 0.14, width: 0.12, segs: 5, tipSharp: 0.15, cup: 0.025 }),
      farMat
    );
    // Petal origin is base — seat on stem tip like near LOD
    card.position.copy(tip);
    card.rotation.order = 'YXZ';
    card.rotation.x = -0.85;
    g.add(card);
    return g;
  }
  const segs = level === 0 ? 8 : 5;
  const count = 4;
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(
      softPetalGeometry({
        length: 0.15,
        width: 0.11,
        segs,
        tipSharp: 0.12,
        cup: 0.028,
        colorBase: SECONDARY,
        colorTip: PRIMARY
      }),
      petalMat
    );
    mesh.position.copy(tip);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = (i / count) * Math.PI * 2 + 0.2;
    mesh.rotation.x = -0.85;
    mesh.rotation.z = i % 2 === 0 ? 0.08 : -0.08;
    g.add(mesh);
  }
  return g;
}

function buildStamen(level) {
  if (level === 2) return null;
  const g = new THREE.Group();
  g.name = 'stamenCone';
  const tip = stemPoint(stemCurve(), 1);
  const tan = stemTangent(stemCurve(), 1);
  const radial = level === 0 ? 6 : 4;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.012, radial, 4), stamenMat);
  knob.position.copy(tip).addScaledVector(tan, 0.01);
  g.add(knob);
  if (level === 0) {
    for (let i = 0; i < 5; i++) {
      const anther = new THREE.Mesh(new THREE.SphereGeometry(0.0035, 4, 3), stamenMat);
      const a = (i / 5) * Math.PI * 2;
      anther.position
        .copy(tip)
        .addScaledVector(tan, 0.018)
        .add(new THREE.Vector3(Math.cos(a) * 0.012, 0, Math.sin(a) * 0.012));
      g.add(anther);
    }
  }
  return g;
}

const parts = [
  { name: 'stemTube', build: buildStem },
  { name: 'petalSoft', build: buildPetals },
  { name: 'stamenCone', build: buildStamen }
];

/** @param {{ lodForce?: 0|1|2, part?: string }} [opts] */
export function create(opts = {}) {
  const root = assembleLodAsset(
    { id: ASSET_ID, primaryHex: PRIMARY_HEX, scaleM: SCALE_M, lodBias: LOD_BIAS, parts },
    opts
  );
  root.userData.windMaterials = [petalMat, stemMat];
  return groundAndFit(root, SCALE_M);
}
