/**
 * Live FPS / frame-split / draw-call HUD with frustum visibility counts.
 * Three.js does not expose culled-object totals, so we frustum-test object
 * bounding spheres after the camera updates (same test the renderer uses).
 */
import * as THREE from 'three';

const _frustum = new THREE.Frustum();
const _proj = new THREE.Matrix4();
const _sphere = new THREE.Sphere();

function fmt(n) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  if (n >= 1000) return `${(n / 1e3).toFixed(2)}k`;
  return String(Math.round(n));
}

function uniqueVerts(geo) {
  return geo?.attributes?.position?.count ?? 0;
}

/** True if obj and every ancestor is visible. */
function isDrawn(obj) {
  let p = obj;
  while (p) {
    if (p.visible === false) return false;
    p = p.parent;
  }
  return true;
}

/**
 * World-space bounding sphere used for frustum tests (mirrors WebGLRenderer).
 * @param {THREE.Object3D} obj
 * @returns {THREE.Sphere | null}
 */
function worldSphere(obj) {
  if (obj.isInstancedMesh) {
    if (!obj.boundingSphere) obj.computeBoundingSphere();
    if (!obj.boundingSphere) return null;
    _sphere.copy(obj.boundingSphere).applyMatrix4(obj.matrixWorld);
    return _sphere;
  }
  const geo = obj.geometry;
  if (!geo) return null;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  if (!geo.boundingSphere) return null;
  _sphere.copy(geo.boundingSphere).applyMatrix4(obj.matrixWorld);
  return _sphere;
}

/**
 * Frustum-visibility walk. Counts Mesh / Line / Points / InstancedMesh.
 * @param {THREE.Scene} scene
 * @param {THREE.Camera} camera
 */
export function countFrustum(scene, camera) {
  camera.updateMatrixWorld();
  _proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_proj);

  let objects = 0;
  let visible = 0;
  let culled = 0;
  let visibleVerts = 0;
  let sceneVerts = 0;
  let instances = 0;
  let visibleInstances = 0;

  scene.traverse((obj) => {
    if (!obj.isMesh && !obj.isLine && !obj.isPoints && !obj.isSprite) return;
    if (!isDrawn(obj)) return;

    objects++;
    const geo = obj.geometry;
    const verts = uniqueVerts(geo);
    const instCount = obj.isInstancedMesh ? obj.count : 1;
    sceneVerts += verts * instCount;
    if (obj.isInstancedMesh) instances += obj.count;

    let inView = true;
    if (obj.frustumCulled !== false) {
      const sph = worldSphere(obj);
      if (sph) inView = _frustum.intersectsSphere(sph);
    }

    if (inView) {
      visible++;
      visibleVerts += verts * instCount;
      if (obj.isInstancedMesh) visibleInstances += obj.count;
    } else {
      culled++;
    }
  });

  return {
    objects,
    visible,
    culled,
    visibleVerts,
    sceneVerts,
    instances,
    visibleInstances
  };
}

/**
 * @param {{ parent?: HTMLElement, visible?: boolean }} [opts]
 */
export function createPerfHud(opts = {}) {
  const el = document.createElement('div');
  el.id = 'perf-hud';
  el.dataset.testid = 'perf-hud';
  (opts.parent || document.body).appendChild(el);
  el.style.display = opts.visible === false ? 'none' : '';

  let lastT = performance.now();
  let fpsEma = 60;
  let msEma = 16.7;
  let updEma = 0;
  let rndEma = 0;
  let frames = 0;
  let textEvery = 0;
  /** @type {null | object} */
  let lastSnap = null;

  return {
    el,
    get snapshot() {
      return lastSnap;
    },
    setVisible(v) {
      el.style.display = v ? '' : 'none';
    },
    toggle() {
      const on = el.style.display === 'none';
      el.style.display = on ? '' : 'none';
      return on;
    },
    /**
     * Call once per animation frame around update + render.
     * @param {{ scene: THREE.Scene, camera: THREE.Camera, renderer: THREE.WebGLRenderer, update: () => void, render?: () => void }} ctx
     */
    frame(ctx) {
      const t0 = performance.now();
      ctx.update();
      const t1 = performance.now();

      if (ctx.render) ctx.render();
      else ctx.renderer.render(ctx.scene, ctx.camera);
      const t2 = performance.now();

      const dt = t0 - lastT;
      lastT = t0;
      if (dt > 0 && dt < 1000) {
        const fps = 1000 / dt;
        const a = frames < 30 ? 0.25 : 0.08;
        fpsEma += (fps - fpsEma) * a;
        msEma += (dt - msEma) * a;
        updEma += (t1 - t0 - updEma) * a;
        rndEma += (t2 - t1 - rndEma) * a;
        frames++;
      }

      textEvery += dt > 0 && dt < 1000 ? dt : 16;
      if (textEvery < 120 && lastSnap) return;
      textEvery = 0;

      const info = ctx.renderer.info;
      // EffectComposer’s last pass is one triangle, so info.render is not the scene.
      const sceneDraw = ctx.renderer.userData?.sceneDraw;
      const drawCalls = sceneDraw?.calls ?? info.render.calls;
      const drawTris = sceneDraw?.triangles ?? info.render.triangles;
      const drawLines = sceneDraw?.lines ?? info.render.lines;
      const drawPoints = sceneDraw?.points ?? info.render.points;
      const cull = countFrustum(ctx.scene, ctx.camera);
      const other = Math.max(0, msEma - updEma - rndEma);
      lastSnap = {
        fps: fpsEma,
        ms: msEma,
        updateMs: updEma,
        renderMs: rndEma,
        otherMs: other,
        calls: drawCalls,
        triangles: drawTris,
        points: drawPoints,
        lines: drawLines,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        objects: cull.objects,
        visible: cull.visible,
        culled: cull.culled,
        visibleVerts: cull.visibleVerts,
        sceneVerts: cull.sceneVerts,
        instances: cull.instances,
        visibleInstances: cull.visibleInstances
      };

      const fpsColor = fpsEma >= 55 ? '#7dffa0' : fpsEma >= 30 ? '#ffd27a' : '#ff8a8a';
      el.innerHTML = [
        `<div class="ph-fps" style="color:${fpsColor}">${fpsEma.toFixed(1)} <span class="ph-unit">fps</span> · ${msEma.toFixed(1)} <span class="ph-unit">ms</span></div>`,
        `<div class="ph-row"><span class="ph-k">split</span> upd ${updEma.toFixed(1)} · rnd ${rndEma.toFixed(1)} · oth ${other.toFixed(1)}</div>`,
        `<div class="ph-row"><span class="ph-k">draw</span> ${fmt(drawCalls)} calls · ${fmt(drawTris)} tris</div>`,
        `<div class="ph-row"><span class="ph-k">prim</span> ${fmt(drawLines)} lines · ${fmt(drawPoints)} pts</div>`,
        `<div class="ph-row"><span class="ph-k">verts</span> ${fmt(cull.visibleVerts)} vis / ${fmt(cull.sceneVerts)} scene</div>`,
        `<div class="ph-row"><span class="ph-k">obj</span> ${cull.visible} vis · ${cull.culled} culled · ${cull.objects} tot</div>`,
        `<div class="ph-row"><span class="ph-k">inst</span> ${fmt(cull.visibleInstances)} vis / ${fmt(cull.instances)}</div>`,
        `<div class="ph-row"><span class="ph-k">mem</span> ${info.memory.geometries} geo · ${info.memory.textures} tex</div>`
      ].join('');
    },
    dispose() {
      el.remove();
    }
  };
}
