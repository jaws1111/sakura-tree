import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createCurvePrimitive } from './curvePrimitives.js';
import { fromVec3, toVec3 } from './bezier.js';
import { DEFAULT_SCENE_PRESET_ID, SCENE_PRESETS, SCENE_PRESET_LIST } from './presets.js';
import { heightAt, setRiverPolyline } from '../env/terrain.js';
import { makeTorii, makeBasin, makeBoulder, placeOnGround } from '../env/gardenProps.js';

const STORE_KEY = 'sakura-scene-doc-v1';

/**
 * Data-driven garden layout: bezier curves + placeable props, free 3D / top-down edit modes.
 */
export function createSceneComposer({
  scene,
  camera,
  domElement,
  orbitControls,
  csm = null,
  engine = null,
  renderer = null
} = {}) {
  const root = new THREE.Group();
  root.name = 'sceneComposer';
  scene.add(root);

  const curvesGroup = new THREE.Group();
  curvesGroup.name = 'sceneCurves';
  const propsGroup = new THREE.Group();
  propsGroup.name = 'sceneProps';
  const gizmoGroup = new THREE.Group();
  gizmoGroup.name = 'sceneGizmos';
  root.add(curvesGroup, propsGroup, gizmoGroup);

  /** @type {ReturnType<typeof createCurvePrimitive>[]} */
  let curves = [];
  /** @type {THREE.Object3D[]} */
  let propRoots = [];
  /** @type {THREE.Mesh[]} */
  let handleMeshes = [];
  let doc = null;
  let mode = 'free3d'; // free3d | topdown
  let selected = null;
  let lanternProto = null;

  const ortho = new THREE.OrthographicCamera(-40, 40, 40, -40, 0.5, 500);
  ortho.position.set(0, 80, 0);
  ortho.up.set(0, 0, -1);
  ortho.lookAt(0, 0, 0);
  ortho.name = 'topdownCam';

  let activeCamera = camera;
  const transform = new TransformControls(camera, domElement);
  transform.setMode('translate');
  transform.setSpace('world');
  transform.enabled = false;
  transform.visible = false;
  const transformHelper = transform.getHelper();
  scene.add(transformHelper);

  transform.addEventListener('dragging-changed', (e) => {
    if (orbitControls) orbitControls.enabled = !e.value && mode === 'free3d';
  });
  transform.addEventListener('objectChange', () => {
    onTransformChange();
  });

  async function ensureLantern() {
    if (lanternProto) return lanternProto;
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync('/props/stone-lantern.glb');
      lanternProto = gltf.scene;
      lanternProto.traverse((c) => {
        if (c.isMesh) {
          c.castShadow = true;
          c.receiveShadow = true;
          if (csm) csm.setupMaterial?.(c.material);
        }
      });
    } catch {
      lanternProto = makeBoulder(99);
      lanternProto.scale.set(0.45, 1.3, 0.45);
    }
    return lanternProto;
  }

  function clearBuilt() {
    for (const c of curves) c.dispose();
    curves = [];
    while (curvesGroup.children.length) curvesGroup.remove(curvesGroup.children[0]);
    while (propsGroup.children.length) {
      const o = propsGroup.children[0];
      propsGroup.remove(o);
      o.traverse?.((m) => {
        if (m.isMesh) {
          m.geometry?.dispose?.();
        }
      });
    }
    propRoots = [];
    clearHandles();
    setRiverPolyline(null);
  }

  function clearHandles() {
    for (const h of handleMeshes) {
      gizmoGroup.remove(h);
      h.geometry?.dispose?.();
      h.material?.dispose?.();
    }
    handleMeshes = [];
  }

  function makeHandle(curveId, index, x, z) {
    const geo = new THREE.SphereGeometry(0.35, 10, 8);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xff66aa,
      emissive: 0x441122,
      roughness: 0.5,
      depthTest: true
    });
    const m = new THREE.Mesh(geo, mat);
    m.name = `cp:${curveId}:${index}`;
    m.position.set(x, heightAt(x, z) + 0.4, z);
    m.userData.sceneKind = 'controlPoint';
    m.userData.curveId = curveId;
    m.userData.pointIndex = index;
    m.castShadow = false;
    gizmoGroup.add(m);
    handleMeshes.push(m);
    return m;
  }

  function rebuildHandles() {
    clearHandles();
    if (mode !== 'topdown') return;
    for (const c of curves) {
      c.points.forEach((p, i) => makeHandle(c.id, i, p[0], p[1]));
    }
  }

  function syncRiverTerrain() {
    const river = curves.find((c) => c.type === 'river');
    if (river) {
      setRiverPolyline(river.samples, river.width * 0.5);
      engine?.terrain?.refresh?.();
      engine?.groundMaps?.rebuild?.();
      engine?.grass?.rebuild?.();
      engine?.moss?.rebuild?.();
    } else {
      setRiverPolyline(null);
    }
  }

  function buildProp(def) {
    let obj;
    const kind = def.kind;
    if (kind === 'torii') obj = makeTorii();
    else if (kind === 'basin') obj = makeBasin();
    else if (kind === 'boulder') {
      obj = makeBoulder((def.id || 'x').length * 17 + 3);
      obj.scale.setScalar(def.scale ?? 1);
    } else if (kind === 'lantern') {
      obj = lanternProto ? lanternProto.clone(true) : makeBoulder(50);
      obj.scale.setScalar(def.scale ?? 1);
    } else {
      obj = makeBoulder(7);
    }
    obj.name = def.id || kind;
    placeOnGround(obj, def.x, def.z, def.yaw ?? 0, 0);
    if (def.scale != null && kind !== 'boulder' && kind !== 'lantern') obj.scale.setScalar(def.scale);
    obj.userData.sceneKind = 'prop';
    obj.userData.propId = def.id;
    obj.userData.propKind = kind;
    obj.userData.ground = { x: def.x, z: def.z, yOff: 0 };
    if (csm) {
      obj.traverse((o) => {
        if (o.isMesh && o.material) csm.setupMaterial?.(o.material);
      });
    }
    propsGroup.add(obj);
    propRoots.push(obj);
    return obj;
  }

  async function applyDocument(next, { rebuildGrove = true } = {}) {
    await ensureLantern();
    clearBuilt();
    doc = structuredClone(next);
    for (const curveDef of doc.curves || []) {
      const prim = createCurvePrimitive(curveDef.type, curveDef, heightAt, { csm });
      curves.push(prim);
      curvesGroup.add(prim.group);
    }
    syncRiverTerrain();
    for (const p of doc.props || []) buildProp(p);
    rebuildHandles();

    if (rebuildGrove && engine && doc.grove?.count != null) {
      await engine.setGroveCount?.(doc.grove.count);
    }
    engine?.syncShadows?.();
    return doc;
  }

  function toDocument() {
    const props = propRoots.map((o) => ({
      id: o.userData.propId || o.name,
      kind: o.userData.propKind || 'boulder',
      x: +o.position.x.toFixed(3),
      z: +o.position.z.toFixed(3),
      yaw: +o.rotation.y.toFixed(4),
      scale: +((o.scale.x + o.scale.y + o.scale.z) / 3).toFixed(3)
    }));
    return {
      version: 1,
      name: doc?.name || 'Custom',
      id: doc?.id || 'custom',
      grove: {
        count: engine?.groveCount ?? doc?.grove?.count ?? 2
      },
      curves: curves.map((c) => c.toJSON()),
      props
    };
  }

  function onTransformChange() {
    if (!selected) return;
    const ud = selected.userData;
    if (ud.sceneKind === 'controlPoint') {
      const curve = curves.find((c) => c.id === ud.curveId);
      if (!curve) return;
      const pts = curve.points.map((p) => [...p]);
      pts[ud.pointIndex] = fromVec3(selected.position);
      curve.rebuild(pts, curve.width, heightAt);
      selected.position.y = heightAt(selected.position.x, selected.position.z) + 0.4;
      if (curve.type === 'river') syncRiverTerrain();
    } else if (ud.sceneKind === 'prop') {
      selected.position.y = heightAt(selected.position.x, selected.position.z);
      selected.userData.ground = {
        x: selected.position.x,
        z: selected.position.z,
        yOff: 0
      };
    }
  }

  function selectObject(obj) {
    selected = obj;
    if (!obj || mode !== 'topdown') {
      transform.detach();
      transform.enabled = false;
      transform.visible = false;
      return;
    }
    transform.attach(obj);
    transform.enabled = true;
    transform.visible = true;
    if (obj.userData.sceneKind === 'controlPoint') transform.setMode('translate');
    else transform.setMode('translate');
  }

  function setMode(next) {
    mode = next === 'topdown' ? 'topdown' : 'free3d';
    rebuildHandles();
    if (mode === 'topdown') {
      const span = 36;
      const aspect = (renderer?.domElement?.clientWidth || 1440) / (renderer?.domElement?.clientHeight || 900);
      ortho.left = -span * aspect;
      ortho.right = span * aspect;
      ortho.top = span;
      ortho.bottom = -span;
      ortho.position.set(2, 90, 4);
      ortho.lookAt(2, 0, 4);
      ortho.updateProjectionMatrix();
      activeCamera = ortho;
      if (orbitControls) {
        orbitControls.enabled = false;
      }
      transform.camera = ortho;
      gizmoGroup.visible = true;
    } else {
      activeCamera = camera;
      if (orbitControls) orbitControls.enabled = true;
      transform.camera = camera;
      transform.detach();
      transform.enabled = false;
      transform.visible = false;
      gizmoGroup.visible = false;
      selected = null;
    }
    return mode;
  }

  function pick(ndcX, ndcY) {
    if (mode !== 'topdown') return null;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), activeCamera);
    const targets = [...handleMeshes, ...propRoots];
    const hits = raycaster.intersectObjects(targets, true);
    if (!hits.length) {
      selectObject(null);
      return null;
    }
    let obj = hits[0].object;
    while (obj && !obj.userData?.sceneKind && obj.parent) obj = obj.parent;
    if (obj?.userData?.sceneKind === 'controlPoint' || obj?.userData?.sceneKind === 'prop') {
      selectObject(obj);
      return obj;
    }
    // climb to prop root
    let p = hits[0].object;
    while (p && p.parent !== propsGroup && p.parent) p = p.parent;
    if (p?.userData?.sceneKind === 'prop') {
      selectObject(p);
      return p;
    }
    return null;
  }

  function saveToLocalStorage() {
    const d = toDocument();
    localStorage.setItem(STORE_KEY, JSON.stringify(d));
    return d;
  }

  function loadFromLocalStorage() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function downloadJSON(filename = 'sakura-scene.json') {
    const d = toDocument();
    const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
    return d;
  }

  async function loadJSONText(text) {
    const parsed = JSON.parse(text);
    return applyDocument(parsed);
  }

  async function loadPreset(id) {
    const p = SCENE_PRESETS[id] || SCENE_PRESETS[DEFAULT_SCENE_PRESET_ID];
    return applyDocument(p);
  }

  // Pointer pick in top-down (when not dragging gizmo)
  const onPointer = (ev) => {
    if (mode !== 'topdown' || transform.dragging) return;
    if (ev.button !== 0) return;
    const rect = domElement.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    pick(x, y);
  };
  domElement.addEventListener('pointerdown', onPointer);

  return {
    root,
    get mode() {
      return mode;
    },
    get camera() {
      return activeCamera;
    },
    get document() {
      return doc;
    },
    get presets() {
      return SCENE_PRESET_LIST;
    },
    setMode,
    selectObject,
    pick,
    applyDocument,
    loadPreset,
    toDocument,
    saveToLocalStorage,
    loadFromLocalStorage,
    downloadJSON,
    loadJSONText,
    transform,
    refreshHeights() {
      for (const c of curves) c.rebuild(c.points, c.width, heightAt);
      for (const p of propRoots) {
        p.position.y = heightAt(p.position.x, p.position.z);
      }
      rebuildHandles();
      syncRiverTerrain();
    },
    dispose() {
      domElement.removeEventListener('pointerdown', onPointer);
      clearBuilt();
      transform.dispose?.();
      scene.remove(root);
    }
  };
}

export { SCENE_PRESETS, SCENE_PRESET_LIST, DEFAULT_SCENE_PRESET_ID, STORE_KEY };
