import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { tickWindMaterials } from './organic.js';
import { createAsset, getSpec, listCatalog } from './registry.js';
import { countTriangles } from './lodParts.js';
import { VEG_LOD_TRI_CAP } from './constants.js';
import './registerBatch1.js';

const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('#canvas'));
const hudLabel = /** @type {HTMLElement} */ (document.querySelector('#hud-label'));
const hudErr = /** @type {HTMLElement} */ (document.querySelector('#hud-err'));

const params = new URLSearchParams(location.search);
const defaultId = listCatalog().find((e) => e.batch === 1)?.id ?? 'veg-poppy-01';
const assetId = params.get('asset') || defaultId;
const partFilter = params.get('part') || undefined;
const lodParam = params.get('lod');
const lodForce = lodParam != null && lodParam !== '' ? Number(lodParam) : undefined;
const spec = getSpec(assetId);

function setHud(label, err = '') {
  hudLabel.textContent = label;
  if (err) {
    hudErr.hidden = false;
    hudErr.textContent = err;
  } else {
    hudErr.hidden = true;
    hudErr.textContent = '';
  }
}

function bboxPayload(box) {
  return {
    min: { x: box.min.x, y: box.min.y, z: box.min.z },
    max: { x: box.max.x, y: box.max.y, z: box.max.z },
    size: { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z }
  };
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc5d0c6);

const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
camera.position.set(0.6, 0.45, 0.9);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.target.set(0, (spec?.scaleM ?? 0.3) * 0.45, 0);

const hemi = new THREE.HemisphereLight(0xf2f7ef, 0x5a6a52, 0.72);
scene.add(hemi);
const dir = new THREE.DirectionalLight(0xfff8ee, 1.35);
dir.position.set(2.8, 4.2, 1.6);
scene.add(dir);
const fill = new THREE.DirectionalLight(0xd0e0ff, 0.28);
fill.position.set(-2.2, 2.2, -1.8);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xffe8d0, 0.35);
rim.position.set(0.5, 1.2, -3);
scene.add(rim);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(8, 8),
  new THREE.MeshStandardMaterial({ color: 0x6b7d63, roughness: 0.92, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

let assetObject = null;
let loadError = null;

const createOpts = {};
if (partFilter) createOpts.part = partFilter;
if (lodForce === 0 || lodForce === 1 || lodForce === 2) createOpts.lodForce = lodForce;

const hudBits = [spec ? `${spec.id} — ${spec.name}` : assetId];
if (createOpts.lodForce != null) hudBits.push(`lod${createOpts.lodForce}`);
if (createOpts.part) hudBits.push(`part:${createOpts.part}`);

if (!spec) {
  loadError = `Unknown catalog id "${assetId}"`;
  setHud(assetId, loadError);
} else {
  setHud(hudBits.join(' · '));
  try {
    assetObject = createAsset(assetId, createOpts);
    assetObject.position.y = 0;
    scene.add(assetObject);
  } catch (e) {
    loadError = e instanceof Error ? e.message : String(e);
    setHud(hudBits.join(' · '), loadError);
  }
}

const box = new THREE.Box3();
if (assetObject) {
  box.setFromObject(assetObject);
  if (box.isEmpty()) {
    box.set(new THREE.Vector3(-0.1, 0, -0.1), new THREE.Vector3(0.1, spec?.scaleM ?? 0.3, 0.1));
  }
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const dist = Math.max(size.x, size.y, size.z) * 2.2 + 0.25;
  camera.position.set(center.x + dist * 0.65, center.y + size.y * 0.55 + 0.08, center.z + dist);
  controls.target.copy(center);
  controls.update();
}

const measureRoot =
  assetObject && assetObject.isLOD && createOpts.lodForce == null
    ? assetObject.levels?.[0]?.object
    : assetObject;
const triangleCount = measureRoot ? countTriangles(measureRoot) : 0;
const bbox = assetObject ? bboxPayload(box) : null;
const primaryHex = spec?.hexPrimary ?? null;
const lodLevelCount = assetObject?.isLOD ? assetObject.levels.length : createOpts.lodForce != null ? 1 : 0;

window.__VEG_QC__ = {
  id: assetId,
  spec: spec ?? null,
  object: assetObject,
  triangleCount,
  bbox,
  primaryHex,
  lodLevelCount,
  lodForce: createOpts.lodForce ?? null,
  part: createOpts.part ?? null,
  lodCaps: VEG_LOD_TRI_CAP,
  ready: Boolean(assetObject && !loadError),
  error: loadError ?? null
};

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener('resize', resize);

const clock = new THREE.Clock();
const baseRotZ = assetObject ? assetObject.rotation.z : 0;
const basePos = assetObject ? assetObject.position.clone() : new THREE.Vector3();
/** @type {null | ((x:number,y:number,z:number,t:number)=>THREE.Vector3)} */
let sampleWindFn = null;
import('../../src/env/wind.js')
  .then((m) => {
    sampleWindFn = m.sampleWindPressure ?? m.sampleWind;
  })
  .catch(() => {
    sampleWindFn = null;
  });

function tick() {
  const t = clock.getElapsedTime();
  tickWindMaterials(t);
  if (assetObject) {
    assetObject.rotation.z = baseRotZ + Math.sin(t * 1.35) * 0.022;
    if (sampleWindFn) {
      const w = sampleWindFn(basePos.x, basePos.y + 0.2, basePos.z, t);
      assetObject.position.x = basePos.x + w.x * 0.004;
      assetObject.position.z = basePos.z + w.z * 0.004;
    }
  }
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
tick();
