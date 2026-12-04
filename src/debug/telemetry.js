/**
 * In-app ring buffer for boot, bake, frame, WebGL, and shader failures.
 * Playwright reads `window.__SAKURA_TEL.snapshot()`.
 */

const MAX_EVENTS = 80;

function detailText(detail) {
  if (detail == null) return '';
  if (detail instanceof Error) return String(detail.stack || detail.message || detail);
  if (typeof detail === 'string') return detail;
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

/**
 * @param {{
 *   renderer: import('three').WebGLRenderer,
 *   canvas: HTMLCanvasElement,
 *   getEngine?: () => object | null,
 *   getPerf?: () => object | null
 * }} opts
 */
export function createTelemetry(opts) {
  const { renderer, canvas } = opts;
  /** @type {{ t: number, kind: string, text: string }[]} */
  const events = [];
  const seen = new Set();
  let stallNotes = 0;
  let contextLost = false;
  let frames = 0;
  let maxWall = 0;
  let updateErrors = 0;
  let renderErrors = 0;
  /** @type {null | { calls: number, triangles: number, lines: number, points: number }} */
  let sceneDraw = null;
  let lastError = null;

  function event(kind, detail) {
    const text = detailText(detail).slice(0, 1500);
    const key = `${kind}|${text.slice(0, 280)}`;
    if (kind === 'stall') {
      if (stallNotes >= 12) return;
      stallNotes++;
    } else if (seen.has(key)) {
      return;
    } else {
      seen.add(key);
    }
    const rec = { t: Math.round(performance.now()), kind, text };
    events.push(rec);
    if (events.length > MAX_EVENTS) events.shift();
    if (kind.includes('error') || kind === 'shader' || kind === 'context-lost' || kind === 'bake-fail') {
      lastError = `${kind}: ${text.slice(0, 240)}`;
    }
    console.info(`[tel] ${kind} ${text.slice(0, 500)}`);
  }

  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...args) => {
    event('console.error', args.map(detailText).join(' ').slice(0, 900));
    origError(...args);
  };
  console.warn = (...args) => {
    event('console.warn', args.map(detailText).join(' ').slice(0, 900));
    origWarn(...args);
  };

  window.addEventListener('error', (ev) => {
    event('window.error', ev.error || ev.message);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    event('unhandledrejection', ev.reason);
  });
  canvas.addEventListener(
    'webglcontextlost',
    (ev) => {
      contextLost = true;
      event('context-lost', ev.statusMessage || 'webglcontextlost');
      ev.preventDefault();
    },
    false
  );
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    event('context-restored', 'webglcontextrestored');
  });

  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    const programLog = (gl.getProgramInfoLog(program) || '').trim();
    const vertexLog = (gl.getShaderInfoLog(vs) || '').trim();
    const fragmentLog = (gl.getShaderInfoLog(fs) || '').trim();
    event('shader', [programLog, vertexLog, fragmentLog].filter(Boolean).join('\n').slice(0, 1200));
  };

  let frameSceneDraw = null;
  const renderScene = renderer.render.bind(renderer);
  renderer.render = function (...args) {
    renderScene(...args);
    const scene = args[0];
    if (!scene?.isScene) return;
    const r = renderer.info.render;
    if (frameSceneDraw && r.triangles <= frameSceneDraw.triangles) return;
    frameSceneDraw = {
      calls: r.calls,
      triangles: r.triangles,
      lines: r.lines,
      points: r.points
    };
    sceneDraw = frameSceneDraw;
    if (!renderer.userData) renderer.userData = {};
    renderer.userData.sceneDraw = sceneDraw;
  };

  function guard(kind, fn) {
    try {
      fn();
    } catch (err) {
      if (kind === 'update') updateErrors++;
      if (kind === 'render') renderErrors++;
      event(`${kind}-error`, err);
    }
  }

  function beginFrame(wallMs) {
    frames++;
    frameSceneDraw = null;
    if (wallMs > maxWall) maxWall = wallMs;
    if (wallMs > 250) event('stall', { ms: Math.round(wallMs), frame: frames });
  }

  function sampleGl() {
    let glError = null;
    let lost = contextLost;
    try {
      const gl = renderer.getContext();
      lost = lost || Boolean(gl.isContextLost?.());
      if (!lost) glError = gl.getError();
    } catch (err) {
      event('gl-query-error', err);
    }
    if (glError) event('gl-error', String(glError));
    const bad = [];
    const programs = renderer.info.programs || [];
    for (const p of programs) {
      if (p.diagnostics && p.diagnostics.runnable === false) {
        const log = [p.diagnostics.programLog, p.diagnostics.vertexShader?.log, p.diagnostics.fragmentShader?.log]
          .filter(Boolean)
          .join('\n')
          .slice(0, 400);
        bad.push(log);
        event('shader', log);
      }
    }
    return { glError, lost, programCount: programs.length, badPrograms: bad.length };
  }

  function engineState() {
    const eng = opts.getEngine?.() ?? null;
    if (!eng) return null;
    const pack = eng.canopy?.getPackingStats?.() ?? null;
    const mat = eng.canopy?.material;
    const matProg = mat ? eng.renderer?.properties?.get(mat)?.currentProgram : null;
    return {
      bark: Boolean(eng.barkMesh),
      barkTris: eng.barkStats?.triangles ?? null,
      mesher: eng.barkStats?.mesher ?? null,
      canopy: eng.canopy?.placed ?? eng.canopy?.count ?? null,
      canopyTarget: eng.canopy?.count ?? null,
      canopyNear: eng.canopy?.meshNear?.count ?? null,
      canopyFar: eng.canopy?.meshFar?.count ?? null,
      blossomCompiled: Boolean(matProg),
      packing: pack
        ? {
            fill: pack.fill,
            minDist: pack.minDist,
            usedDist: pack.usedDist,
            candidates: pack.candidates
          }
        : null,
      grass: eng.grass?.count ?? null,
      wildflora: eng.wildflora?.count ?? null,
      falling: eng.fallingPetals?.count ?? null,
      paused: Boolean(eng.paused),
      shadows: (() => {
        const scene = eng.scene;
        if (!scene) return null;
        let cast = 0;
        let recv = 0;
        let csmBound = 0;
        let stdRecvUnbound = 0;
        scene.traverse((o) => {
          if (!o.isMesh && !o.isInstancedMesh) return;
          if (o.castShadow) cast++;
          if (o.receiveShadow) recv++;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (!m) continue;
            if (m.userData?.csmBound) csmBound++;
            if (
              o.receiveShadow &&
              (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) &&
              !m.userData?.csmBound
            ) {
              stdRecvUnbound++;
            }
          }
        });
        return {
          cast,
          recv,
          csmBound,
          stdRecvUnbound,
          mapOn: Boolean(eng.renderer?.shadowMap?.enabled)
        };
      })()
    };
  }

  function snapshot() {
    const gl = sampleGl();
    return {
      t: Math.round(performance.now()),
      frames,
      maxWallMs: Math.round(maxWall),
      updateErrors,
      renderErrors,
      contextLost: gl.lost,
      glError: gl.glError,
      programCount: gl.programCount,
      badPrograms: gl.badPrograms,
      sceneDraw,
      lastError,
      perf: opts.getPerf?.() ?? null,
      engine: engineState(),
      events: events.slice()
    };
  }

  return {
    event,
    guard,
    beginFrame,
    snapshot,
    get lastError() {
      return lastError;
    }
  };
}
