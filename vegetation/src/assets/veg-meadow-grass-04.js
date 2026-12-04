import * as THREE from 'three';
import { assembleLodAsset } from '../lodParts.js';
import {
  softBladeGeometry,
  foliageMaterial,
  applyWindSway,
  groundAndFit
} from '../organic.js';

export const ASSET_ID = 'veg-meadow-grass-04';

/** One green family for every LOD — swaps must not pop hue/value. */
const PRIMARY_HEX = '#6B8E23';
const PRIMARY = 0x6b8e23;
const TIP = 0x738f28;
const SCALE_M = 0.55;
const LOD_BIAS = 1.2;
const WIND_BEND = 0.18;

const grassMatOpts = {
  color: PRIMARY,
  roughness: 0.8,
  profile: 'grass',
  detailStrength: 0.22,
  bumpStrength: 0.55,
  emissiveLift: 0.1,
  emissiveIntensity: 0.16,
  windBend: WIND_BEND
};

const bladeMaterial = applyWindSway(
  foliageMaterial({
    ...grassMatOpts,
    vertexColors: true
  }),
  { strength: 0.022, speed: 1.8 }
);

/** LOD0 only — soft 10% fade so near blades read less heavy. */
const bladeMaterialNear = applyWindSway(
  foliageMaterial({
    ...grassMatOpts,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: true
  }),
  { strength: 0.022, speed: 1.8 }
);

// Same tuft family at every LOD — only blade count / segs drop (no card "pictures")
const BLADES_LOD0 = [
  { x: 0.012, z: 0.008, yaw: 0.2, h: 0.5, w: 0.024, lean: 0.22, arch: 0.14, tilt: 0.05 },
  { x: -0.018, z: 0.014, yaw: 1.9, h: 0.46, w: 0.022, lean: 0.26, arch: 0.12, tilt: -0.05 },
  { x: 0.022, z: -0.016, yaw: 4.1, h: 0.52, w: 0.025, lean: 0.24, arch: 0.16, tilt: 0.06 },
  { x: -0.008, z: -0.02, yaw: 3.5, h: 0.44, w: 0.021, lean: 0.28, arch: 0.11, tilt: -0.04 },
  { x: 0.026, z: 0.018, yaw: 0.85, h: 0.48, w: 0.023, lean: 0.25, arch: 0.15, tilt: 0.05 },
  { x: -0.024, z: -0.006, yaw: 2.65, h: 0.45, w: 0.022, lean: 0.2, arch: 0.13, tilt: 0.04 },
  { x: 0.004, z: 0.024, yaw: 5.4, h: 0.42, w: 0.02, lean: 0.3, arch: 0.12, tilt: -0.06 },
  { x: -0.014, z: 0.022, yaw: 1.15, h: 0.49, w: 0.024, lean: 0.21, arch: 0.14, tilt: 0.04 }
];
const BLADES_LOD1 = BLADES_LOD0.slice(0, 4);
/** Far: 2 folded ribbons (14 tris each ≈ 28) — stays under LOD2 cap 32, same look family. */
const BLADES_LOD2 = BLADES_LOD0.slice(0, 2);

function addSoftBlades(g, specs, segs, mat, fold = true) {
  for (const b of specs) {
    const mesh = new THREE.Mesh(
      softBladeGeometry({
        height: b.h,
        width: b.w,
        lean: b.lean,
        arch: b.arch,
        segs,
        fold,
        colorBase: PRIMARY,
        colorTip: TIP
      }),
      mat
    );
    mesh.name = 'blade';
    mesh.position.set(b.x, 0, b.z);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = b.yaw;
    mesh.rotation.z = b.tilt;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
}

function buildBladeTapered(level) {
  const g = new THREE.Group();
  g.name = 'bladeTapered';
  const segs = level === 0 ? 15 : level === 1 ? 5 : 3;
  const specs = level === 0 ? BLADES_LOD0 : level === 1 ? BLADES_LOD1 : BLADES_LOD2;
  const mat = level === 0 ? bladeMaterialNear : bladeMaterial;
  addSoftBlades(g, specs, segs, mat, true);
  return g;
}

const parts = [{ name: 'bladeTapered', build: buildBladeTapered }];

/** @param {{ lodForce?: 0|1|2, part?: string }} [opts] */
export function create(opts = {}) {
  const root = assembleLodAsset(
    { id: ASSET_ID, primaryHex: PRIMARY_HEX, scaleM: SCALE_M, lodBias: LOD_BIAS, parts },
    opts
  );
  root.userData.windMaterials = [bladeMaterialNear, bladeMaterial];
  return groundAndFit(root, SCALE_M);
}
