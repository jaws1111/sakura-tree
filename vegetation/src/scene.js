import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { getSpec, listCatalog } from './registry.js';
import {
  MEADOW_PATCHES,
  DEFAULT_TOTAL,
  COUNT_MIN,
  COUNT_MAX,
  MEADOW_BASE_RADIUS,
  SIZE_MIN,
  SIZE_MAX,
  SIZE_DEFAULT,
  mulberry32,
  placementsForPatch,
  scalePatchesToTotal
} from './fieldLayout.js';
import { createInstancedSpecies } from './instanceField.js';
import { tickWindMaterials } from './organic.js';
import './registerBatch1.js';

const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('#canvas'));
const hudLabel = /** @type {HTMLElement} */ (document.querySelector('#hud-label'));
const hudErr = /** @type {HTMLElement} */ (document.querySelector('#hud-err'));
const legendList = /** @type {HTMLElement} */ (document.querySelector('#legend-list'));
const countSlider = /** @type {HTMLInputElement} */ (document.querySelector('#count-slider'));
const countValue = /** @type {HTMLElement} */ (document.querySelector('#count-value'));
const sizeSlider = /** @type {HTMLInputElement} */ (document.querySelector('#size-slider'));
const sizeValue = /** @type {HTMLElement} */ (document.querySelector('#size-value'));
const perfLabel = /** @type {HTMLElement | null} */ (document.querySelector('#perf-label'));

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

/**
 * @param {ReturnType<typeof scalePatchesToTotal>} patches
 */
function fillLegend(patches) {
  legendList.innerHTML = patches
    .filter((p) => p.id !== 'veg-meadow-grass-04')
    .map(
      (p) =>
        `<span><i style="background:${p.swatch}"></i>${p.label} ×${p.count}</span>`
    )
    .join('');
}

const params = new URLSearchParams(location.search);
const initialCount = (() => {
  const raw = Number(params.get('count'));
  if (Number.isFinite(raw) && raw > 0) {
    return Math.max(COUNT_MIN, Math.min(COUNT_MAX, Math.round(raw)));
  }
  return DEFAULT_TOTAL;
})();
const initialSize = (() => {
  const raw = Number(params.get('size'));
  if (Number.isFinite(raw) && raw > 0) {
    return Math.max(SIZE_MIN, Math.min(SIZE_MAX, raw));
  }
  // Migrate old ?density= into an approximate radius
  const dens = Number(params.get('density'));
  if (Number.isFinite(dens) && dens > 0) {
    return Math.max(SIZE_MIN, Math.min(SIZE_MAX, MEADOW_BASE_RADIUS / dens));
  }
  return SIZE_DEFAULT;
})();

countSlider.min = String(COUNT_MIN);
countSlider.max = String(COUNT_MAX);
countSlider.value = String(initialCount);
countValue.textContent = String(initialCount);
sizeSlider.min = String(SIZE_MIN);
sizeSlider.max = String(SIZE_MAX);
sizeSlider.step = '0.5';
sizeSlider.value = String(initialSize);
sizeValue.textContent = `${initialSize.toFixed(1)} m`;

let currentCount = initialCount;
let currentSize = initialSize;

// --- renderer ----------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x9eb6c8, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.info.autoReset = true;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xb7c6bc, 0.01);
scene.background = new THREE.Color(0x9eb6c8);

const camera = new THREE.PerspectiveCamera(40, 1, 0.08, 2000);
camera.position.set(6.4, 4.8, 7.6);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 2.2;
controls.maxDistance = 22;
controls.target.set(0.2, 0.7, 0.1);

const sunDir = new THREE.Vector3();
sunDir.setFromSphericalCoords(
  1,
  THREE.MathUtils.degToRad(90 - 48),
  THREE.MathUtils.degToRad(38)
);

const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
scene.environment = envRT.texture;
scene.environmentIntensity = 0.48;

const hemi = new THREE.HemisphereLight(0xeaf3ff, 0x6a7c58, 0.85);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff2e0, 2.8);
sun.position.copy(sunDir).multiplyScalar(28);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0001;
sun.shadow.normalBias = 0.028;
sun.shadow.radius = 1.6;
sun.target.position.set(0, 0, 0);
scene.add(sun);
scene.add(sun.target);

const fill = new THREE.DirectionalLight(0xc5d8ff, 0.38);
fill.position.set(-10, 6, -8);
scene.add(fill);

const rim = new THREE.DirectionalLight(0xffe0c0, 0.28);
rim.position.set(4, 3, -14);
scene.add(rim);

const groundMat = new THREE.MeshStandardMaterial({
  color: 0x7a965e,
  roughness: 0.9,
  metalness: 0,
  envMapIntensity: 0.45,
  vertexColors: true
});
const ground = new THREE.Mesh(new THREE.CircleGeometry(MEADOW_BASE_RADIUS, 64), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const apron = new THREE.Mesh(
  new THREE.CircleGeometry(MEADOW_BASE_RADIUS * 1.45, 48),
  new THREE.MeshStandardMaterial({
    color: 0x5a734c,
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: 0.4,
    depthWrite: false
  })
);
apron.rotation.x = -Math.PI / 2;
apron.position.y = -0.01;
apron.receiveShadow = true;
scene.add(apron);

/**
 * Resize ground + shadow frustum + camera/fog for the current meadow radius.
 * @param {number} radius
 * @param {number} plantN
 */
function setMeadowExtent(radius, plantN) {
  const segs = Math.min(160, 48 + Math.floor(radius / 3));
  ground.geometry.dispose();
  const gGeo = new THREE.CircleGeometry(radius, segs);
  {
    const cols = [];
    const pos = gGeo.attributes.position;
    const cCenter = new THREE.Color(0x8aaa68);
    const cEdge = new THREE.Color(0x5a7548);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const r = Math.sqrt(x * x + y * y) / Math.max(1e-6, radius);
      tmp.copy(cCenter).lerp(cEdge, THREE.MathUtils.smoothstep(r, 0.4, 1));
      cols.push(tmp.r, tmp.g, tmp.b);
    }
    gGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  }
  ground.geometry = gGeo;

  apron.geometry.dispose();
  apron.geometry = new THREE.CircleGeometry(radius * 1.35, Math.min(96, segs));

  const span = radius * 1.05;
  Object.assign(sun.shadow.camera, {
    left: -span,
    right: span,
    top: span,
    bottom: -span,
    near: Math.max(2, radius * 0.15),
    far: radius * 6 + 40
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.position.copy(sunDir).multiplyScalar(radius * 3.2 + 18);
  // Heavy fields: drop plant shadow casting (ground still receives)
  sun.castShadow = plantN <= 2500;
  sun.shadow.mapSize.set(plantN > 800 ? 1024 : 2048, plantN > 800 ? 1024 : 2048);

  camera.far = Math.max(200, radius * 5);
  camera.updateProjectionMatrix();
  controls.maxDistance = Math.max(22, radius * 2.4);
  if (scene.fog && scene.fog.isFogExp2) {
    scene.fog.density = Math.max(0.0009, 0.01 * (MEADOW_BASE_RADIUS / radius));
  }
}

/** @type {ReturnType<typeof createInstancedSpecies>[]} */
let fields = [];
let plantCount = 0;
/** @type {string[]} */
let missing = [];
/** @type {ReturnType<typeof scalePatchesToTotal>} */
let activePatches = scalePatchesToTotal(initialCount, initialSize);
const batch1Ready = listCatalog().filter((e) => e.batch === 1 && e.status === 'qc_ready').length;

let gtaoEnabled = true;
let meadowRadius = initialSize;

/**
 * @param {number} [total]
 * @param {number} [sizeM]
 */
function rebuildMeadow(total = currentCount, sizeM = currentSize) {
  const target = Math.max(COUNT_MIN, Math.min(COUNT_MAX, Math.round(total)));
  const size = Math.max(SIZE_MIN, Math.min(SIZE_MAX, sizeM));
  currentCount = target;
  currentSize = size;
  setHud(`Building ${target.toLocaleString()} plants…`);
  countSlider.disabled = true;
  sizeSlider.disabled = true;

  // Let the HUD paint before the sync bake/fill stalls the main thread.
  requestAnimationFrame(() => {
    for (const f of fields) {
      scene.remove(f.root);
      f.dispose();
    }
    fields = [];
    missing = [];
    plantCount = 0;

    meadowRadius = size;
    setMeadowExtent(meadowRadius, target);

    activePatches = scalePatchesToTotal(target, size);
    const rand = mulberry32(0x5a6b7a ^ (target * 2654435761) ^ Math.round(size * 100));

    // Keep camera-distance LOD alive; only drop near / force far at extreme counts.
    const skipNear = target > 25000;
    const farOnly = target > 70000;
    const castShadow = target <= 2500;

    for (const patch of activePatches) {
      if (!getSpec(patch.id)) {
        missing.push(patch.id);
        continue;
      }
      try {
        const spots = placementsForPatch(patch, rand);
        const field = createInstancedSpecies(patch.id, spots, {
          skipNear,
          farOnly,
          castShadow,
          nearDist: 10,
          midDist: 28
        });
        scene.add(field.root);
        fields.push(field);
        plantCount += field.count;
      } catch (e) {
        missing.push(`${patch.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    gtaoEnabled = plantCount <= 180;
    gtaoPass.enabled = gtaoEnabled;

    const area = Math.PI * meadowRadius * meadowRadius;
    const dens = plantCount / Math.max(1e-3, area);

    fillLegend(activePatches);
    countValue.textContent = String(plantCount);
    countSlider.value = String(target);
    sizeValue.textContent = `${size.toFixed(1)} m`;
    sizeSlider.value = String(size);
    countSlider.disabled = false;
    sizeSlider.disabled = false;
    const lodNote = farOnly ? ' · far-only' : skipNear ? ' · mid+far LOD' : ' · full LOD';
    setHud(
      `${plantCount.toLocaleString()} plants · ⌀${meadowRadius.toFixed(1)}m · ~${dens.toFixed(2)}/m² · ${batch1Ready} species${lodNote} · IBL${gtaoEnabled ? ' + GTAO' : ''}${castShadow ? ' + shadows' : ''}`,
      missing.length ? `Skipped: ${missing.slice(0, 3).join('; ')}` : ''
    );

    const url = new URL(location.href);
    if (target === DEFAULT_TOTAL) url.searchParams.delete('count');
    else url.searchParams.set('count', String(target));
    if (Math.abs(size - SIZE_DEFAULT) < 0.05) url.searchParams.delete('size');
    else url.searchParams.set('size', size.toFixed(1));
    url.searchParams.delete('density');
    history.replaceState(null, '', url);

    for (const f of fields) f.update(camera);

    window.__VEG_SCENE__ = {
      ready: true,
      plantCount,
      targetCount: target,
      meadowRadius,
      density: dens,
      species: MEADOW_PATCHES.map((p) => p.id),
      camera,
      controls,
      scene,
      features: {
        shadows: sun.castShadow,
        softShadows: renderer.shadowMap.type === THREE.PCFSoftShadowMap,
        environment: Boolean(scene.environment),
        gtao: gtaoEnabled,
        bloom: bloom.enabled,
        smaa: true,
        instanced: true,
        fullLod: !skipNear && !farOnly,
        foliageDetail: true,
        areaWind: true
      },
      error: missing.length ? missing.join('; ') : null
    };
  });
}
// --- post --------------------------------------------------------------------
const size = new THREE.Vector2();
renderer.getSize(size);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));

const gtaoPass = new GTAOPass(scene, camera, size.x, size.y, undefined, {
  radius: 0.28,
  distanceFallOff: 0.85,
  thickness: 1.2,
  scale: 1.15
});
gtaoPass.output = GTAOPass.OUTPUT.Default;
gtaoPass.blendIntensity = 0.55;
composer.addPass(gtaoPass);

const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0, 0.4, 0.95);
bloom.enabled = false;
composer.addPass(bloom);

const smaa = new SMAAPass();
composer.addPass(smaa);
composer.addPass(new OutputPass());

rebuildMeadow(initialCount, initialSize);

let rebuildTimer = 0;
function scheduleRebuild() {
  window.clearTimeout(rebuildTimer);
  const delay =
    currentCount > 20000 ? 500 : currentCount > 5000 ? 320 : currentCount > 1000 ? 200 : 140;
  rebuildTimer = window.setTimeout(() => rebuildMeadow(currentCount, currentSize), delay);
}
countSlider.addEventListener('input', () => {
  currentCount = Number(countSlider.value);
  countValue.textContent = String(currentCount);
  scheduleRebuild();
});
sizeSlider.addEventListener('input', () => {
  currentSize = Number(sizeSlider.value);
  sizeValue.textContent = `${currentSize.toFixed(1)} m`;
  scheduleRebuild();
});

const clock = new THREE.Clock();
let fpsFrames = 0;
let fpsLast = performance.now();
let fpsSmooth = 0;

/** @type {null | ((x:number,y:number,z:number,t:number,out?:THREE.Vector3)=>THREE.Vector3)} */
let sampleWindFn = null;
import('../../src/env/wind.js')
  .then((m) => {
    sampleWindFn = m.sampleWindPressure ?? m.sampleWind;
  })
  .catch(() => {
    sampleWindFn = null;
  });

function resize() {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  gtaoPass.setSize(w, h);
  bloom.setSize(w, h);
  const pr = renderer.getPixelRatio();
  smaa.setSize(w * pr, h * pr);
}
window.addEventListener('resize', resize);
resize();

function tick() {
  const t = clock.getElapsedTime();
  tickWindMaterials(t);
  for (const f of fields) f.update(camera, t, sampleWindFn);
  controls.update();
  composer.render();

  fpsFrames += 1;
  const now = performance.now();
  if (now - fpsLast >= 400) {
    fpsSmooth = Math.round((fpsFrames * 1000) / (now - fpsLast));
    fpsFrames = 0;
    fpsLast = now;
    // Composer fullscreen pass pollutes renderer.info — count scene meshes instead.
    let draws = 0;
    let tris = 0;
    scene.traverseVisible((obj) => {
      if (!obj.isMesh) return;
      const count = obj.isInstancedMesh ? obj.count : 1;
      if (count <= 0) return;
      draws += 1;
      const geo = obj.geometry;
      if (!geo) return;
      const one =
        geo.index != null
          ? geo.index.count / 3
          : (geo.attributes.position?.count ?? 0) / 3;
      tris += Math.floor(one * count);
    });
    if (perfLabel) {
      perfLabel.textContent = `${fpsSmooth} fps · ${draws} draws · ${tris} tris · ${fields.length} batches`;
    }
    if (window.__VEG_SCENE__) {
      window.__VEG_SCENE__.fps = fpsSmooth;
      window.__VEG_SCENE__.draws = draws;
      window.__VEG_SCENE__.triangles = tris;
    }
  }
  requestAnimationFrame(tick);
}
tick();
