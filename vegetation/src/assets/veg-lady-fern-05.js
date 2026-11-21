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

export const ASSET_ID = 'veg-lady-fern-05';

const PRIMARY_HEX = '#2D6A4F';
const PRIMARY = 0x4a9a6e;
const SECONDARY = 0x347850;
const SCALE_M = 0.6;
const LOD_BIAS = 1.1;

const FROND_AZIMUTH = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
const FROND_BEND = [0.055, 0.048, 0.052];
const LEAFLET_T_LOD0 = [0.28, 0.5, 0.72];
const LEAFLET_T_LOD1 = [0.45];

const stemMat = applyWindSway(
  foliageMaterial({ color: SECONDARY, roughness: 0.88, doubleSide: false, emissiveLift: 0.14 }),
  { strength: 0.008 }
);
const leafletMat = applyWindSway(
  foliageMaterial({ color: PRIMARY, roughness: 0.72, vertexColors: true, emissiveLift: 0.2 }),
  { strength: 0.014 }
);
const rhizomeMat = foliageMaterial({
  color: SECONDARY,
  roughness: 0.9,
  vertexColors: true,
  emissiveLift: 0.12
});
const farMat = foliageMaterial({ color: PRIMARY, roughness: 0.8, vertexColors: true, emissiveLift: 0.18 });

/** One shared curve per frond — rachis tube and pinnae both sample this. */
function frondCurve(azimuth, bend, height = 0.54) {
  const curve = makeStemCurve({ height, bend });
  // Rotate curve points into azimuth by transforming a cloned curve via matrix
  const m = new THREE.Matrix4().makeRotationY(azimuth);
  const p0 = curve.v0.clone().applyMatrix4(m);
  const p1 = curve.v1.clone().applyMatrix4(m);
  const p2 = curve.v2.clone().applyMatrix4(m);
  // Lean outward slightly
  p1.x += Math.cos(azimuth) * 0.04;
  p1.z += Math.sin(azimuth) * 0.04;
  p2.x += Math.cos(azimuth) * 0.08;
  p2.z += Math.sin(azimuth) * 0.08;
  return new THREE.QuadraticBezierCurve3(p0, p1, p2);
}

function buildFrond(frondG, azimuth, bend, level, leafletT) {
  const curve = frondCurve(azimuth, bend, level === 0 ? 0.54 : 0.48);
  const rachis = new THREE.Mesh(
    curvedStemGeometry({
      curve,
      radiusTop: 0.0016,
      radiusBottom: 0.0034,
      radial: level === 0 ? 4 : 3,
      tubular: level === 0 ? 5 : 3
    }),
    stemMat
  );
  rachis.name = 'rachis';
  frondG.add(rachis);

  for (const t of leafletT) {
    const center = stemPoint(curve, t);
    const tan = stemTangent(curve, t);
    let outward = new THREE.Vector3(center.x, 0, center.z);
    if (outward.lengthSq() < 1e-8) outward.set(Math.cos(azimuth), 0, Math.sin(azimuth));
    else outward.normalize();
    const hw = 0.016 + 0.04 * Math.sin(t * Math.PI) * (0.45 + 0.55 * t);
    const pinLen = hw * 2.0;
    const pinW = hw * 1.4;
    const segs = level === 0 ? 5 : 3;

    for (const side of [-1, 1]) {
      const geo = softBladeGeometry({
        height: pinLen,
        width: pinW * (level === 0 ? 0.55 : 0.4),
        lean: side * 0.06,
        arch: 0.03,
        segs,
        colorBase: SECONDARY,
        colorTip: PRIMARY
      });
      const mesh = new THREE.Mesh(geo, leafletMat);
      mesh.name = 'pinna';
      const sideDir = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 1, 0));
      if (sideDir.lengthSq() < 1e-6) sideDir.set(-outward.z, 0, outward.x);
      sideDir.normalize();
      mesh.position.copy(center).addScaledVector(sideDir, side * hw * 0.15);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.y = Math.atan2(outward.x, outward.z) + side * 0.55;
      mesh.rotation.x = -0.4 - t * 0.1;
      frondG.add(mesh);
    }
  }
}

function buildRhizomeBase(level) {
  const g = new THREE.Group();
  g.name = 'rhizomeBase';
  const count = level === 0 ? 4 : level === 1 ? 2 : 1;
  const segs = level === 0 ? 4 : 3;
  for (let i = 0; i < count; i++) {
    const a = (i / Math.max(1, count)) * Math.PI * 2;
    const mesh = new THREE.Mesh(
      softPetalGeometry({
        length: 0.026,
        width: 0.02,
        segs,
        tipSharp: 0.3,
        cup: 0.008,
        colorBase: SECONDARY,
        colorTip: PRIMARY
      }),
      rhizomeMat
    );
    mesh.name = 'rhizome';
    mesh.rotation.x = -Math.PI * 0.5;
    mesh.rotation.y = a;
    mesh.position.set(Math.cos(a) * 0.022, 0.003, Math.sin(a) * 0.022);
    g.add(mesh);
  }
  return g;
}

function buildFrondArch(level) {
  const g = new THREE.Group();
  g.name = 'frondArch';
  if (level === 2) {
    // Grounded blade (origin at base) matching near frond height — no mid-air float.
    const blade = new THREE.Mesh(
      softBladeGeometry({
        height: 0.5,
        width: 0.022,
        lean: 0.06,
        arch: 0.08,
        segs: 3,
        colorBase: SECONDARY,
        colorTip: PRIMARY
      }),
      farMat
    );
    blade.name = 'frondCard';
    blade.position.set(0, 0, 0);
    blade.rotation.y = FROND_AZIMUTH[0];
    blade.rotation.x = -0.25;
    g.add(blade);
    return g;
  }
  const leafletT = level === 0 ? LEAFLET_T_LOD0 : LEAFLET_T_LOD1;
  for (let f = 0; f < FROND_AZIMUTH.length; f++) {
    const frondG = new THREE.Group();
    frondG.name = `frond${f}`;
    buildFrond(frondG, FROND_AZIMUTH[f], FROND_BEND[f], level, leafletT);
    g.add(frondG);
  }
  return g;
}

const parts = [
  { name: 'rhizomeBase', build: buildRhizomeBase },
  { name: 'frondArch', build: buildFrondArch }
];

/** @param {{ lodForce?: 0|1|2, part?: string }} [opts] */
export function create(opts = {}) {
  const root = assembleLodAsset(
    { id: ASSET_ID, primaryHex: PRIMARY_HEX, scaleM: SCALE_M, lodBias: LOD_BIAS, parts },
    opts
  );
  root.userData.windMaterials = [stemMat, leafletMat];
  return groundAndFit(root, SCALE_M);
}
