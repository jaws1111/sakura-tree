import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assembleLodAsset } from '../lodParts.js';
import {
  softPetalGeometry,
  softBladeGeometry,
  curvedStemGeometry,
  makeStemCurve,
  stemPoint,
  stemTangent,
  pedicelGeometry,
  placePedicel,
  smallBlossomGroup,
  foliageMaterial,
  applyWindSway,
  groundAndFit
} from '../organic.js';

export const ASSET_ID = 'veg-forget-me-not-07';

const PRIMARY_HEX = '#5DADE2';
const PRIMARY = 0x5dade2;
const SECONDARY = 0xf4d03f;
const STEM = 0x4a6b48;
const LEAF = 0x6a9a58;
const SCALE_M = 0.18;
const LOD_BIAS = 1.3;
const STEM_H = 0.1;
const STEM_BEND = 0.028;

const petalMat = applyWindSway(
  foliageMaterial({ color: PRIMARY, roughness: 0.8, emissiveLift: 0.16 }),
  { strength: 0.01 }
);
const eyeMat = foliageMaterial({ color: SECONDARY, roughness: 0.68, doubleSide: false, emissiveLift: 0.1 });
const stemMat = applyWindSway(
  foliageMaterial({ color: STEM, roughness: 0.9, doubleSide: false, emissiveLift: 0.1 }),
  { strength: 0.006 }
);
const leafMat = foliageMaterial({ color: LEAF, roughness: 0.86, vertexColors: true, emissiveLift: 0.16 });
const farMat = foliageMaterial({ color: PRIMARY, roughness: 0.86, emissiveLift: 0.14 });

const CYME_LOD0 = [
  [0.72, 0.006, 0.004],
  [0.78, -0.005, 0.005],
  [0.84, 0.006, -0.004],
  [0.88, -0.005, -0.004],
  [0.92, 0.004, 0.004],
  [0.96, -0.003, 0.002],
  [1.0, 0.001, 0],
  [0.75, 0.005, -0.005]
];
const CYME_LOD1 = CYME_LOD0.slice(0, 4);

function stemCurve() {
  return makeStemCurve({ height: STEM_H, bend: STEM_BEND });
}

function blossomGeo(size, segs) {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const g = softPetalGeometry({
      length: size,
      width: size * 0.68,
      segs,
      tipSharp: 0.28,
      cup: size * 0.3
    });
    g.applyMatrix4(
      new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.55, (i / 5) * Math.PI * 2, 0, 'YXZ'))
    );
    parts.push(g);
  }
  return mergeGeometries(parts);
}

const geoLod0 = blossomGeo(0.02, 5);
const geoLod1 = blossomGeo(0.018, 4);
const eyeLod0 = new THREE.SphereGeometry(0.0032, 4, 3);
const eyeLod1 = new THREE.SphereGeometry(0.003, 3, 2);

function buildStemWiry(level) {
  const mesh = new THREE.Mesh(
    curvedStemGeometry({
      curve: stemCurve(),
      radiusTop: level === 2 ? 0.001 : 0.0012,
      radiusBottom: level === 2 ? 0.0015 : 0.0018,
      radial: 3,
      tubular: level === 0 ? 5 : 3
    }),
    stemMat
  );
  mesh.name = 'stemWiry';
  return mesh;
}

function buildCymeCluster(level) {
  const g = new THREE.Group();
  g.name = 'cymeCluster';
  const curve = stemCurve();
  if (level === 2) {
    const tip = stemPoint(curve, 1);
    const card = new THREE.Mesh(
      softPetalGeometry({ length: 0.04, width: 0.035, segs: 4, tipSharp: 0.2, cup: 0.01 }),
      farMat
    );
    card.position.copy(tip);
    card.rotation.x = -0.55;
    g.add(card);
    return g;
  }

  const placements = level === 0 ? CYME_LOD0 : CYME_LOD1;
  const geo = level === 0 ? geoLod0 : geoLod1;
  const eyeGeo = level === 0 ? eyeLod0 : eyeLod1;
  const blossoms = new THREE.InstancedMesh(geo, petalMat, placements.length);
  const eyes = new THREE.InstancedMesh(eyeGeo, eyeMat, placements.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();

  for (let i = 0; i < placements.length; i++) {
    const [t, ox, oz] = placements[i];
    const onStem = stemPoint(curve, t);
    const tan = stemTangent(curve, t);
    const side = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const fwd = new THREE.Vector3().crossVectors(side, tan).normalize();
    const blossomPos = onStem
      .clone()
      .addScaledVector(side, ox)
      .addScaledVector(fwd, oz)
      .addScaledVector(tan, 0.003);

    const ped = new THREE.Mesh(pedicelGeometry(onStem, blossomPos, { radius: 0.0006, radial: 3 }), stemMat);
    placePedicel(ped, onStem, blossomPos);
    ped.name = 'pedicel';
    g.add(ped);

    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan.clone().normalize());
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.7));
    s.set(1, 1, 1);
    p.copy(blossomPos);
    m.compose(p, q, s);
    blossoms.setMatrixAt(i, m);
    m.compose(p.clone().addScaledVector(tan, 0.0015), q, s);
    eyes.setMatrixAt(i, m);
  }
  blossoms.instanceMatrix.needsUpdate = true;
  eyes.instanceMatrix.needsUpdate = true;
  g.add(blossoms);
  g.add(eyes);

  if (level === 0) {
    const tip = stemPoint(curve, 1);
    const hero = smallBlossomGroup({ size: 0.022, segs: 5, primary: PRIMARY, secondary: SECONDARY });
    hero.position.copy(tip).addScaledVector(stemTangent(curve, 1), 0.005);
    g.add(hero);
  }
  return g;
}

function buildFoliage(level) {
  if (level === 2) return null;
  const g = new THREE.Group();
  g.name = 'foliage';
  const curve = stemCurve();
  const count = level === 0 ? 3 : 1;
  for (let i = 0; i < count; i++) {
    const t = 0.2 + i * 0.12;
    const pt = stemPoint(curve, t);
    const tan = stemTangent(curve, t);
    const side = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize().multiplyScalar((i % 2 === 0 ? 1 : -1) * 0.003);
    const leaf = new THREE.Mesh(
      softBladeGeometry({
        height: 0.032,
        width: 0.008,
        lean: 0.035,
        segs: 4,
        arch: 0.018,
        colorBase: 0x4a7040,
        colorTip: LEAF
      }),
      leafMat
    );
    // Seat leaf base flush on stem (blade origin is base)
    leaf.position.copy(pt).add(side).addScaledVector(tan, -0.001);
    leaf.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan.clone().normalize());
    leaf.rotateY(Math.atan2(side.x, side.z));
    leaf.rotateZ((i % 2 === 0 ? -1 : 1) * 0.5);
    leaf.rotateX(-0.2);
    g.add(leaf);
  }
  return g;
}

const parts = [
  { name: 'stemWiry', build: buildStemWiry },
  { name: 'cymeCluster', build: buildCymeCluster },
  { name: 'foliage', build: buildFoliage }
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
