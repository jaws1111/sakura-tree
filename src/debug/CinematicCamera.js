/**
 * Cinematic camera director — scripted paths that vary angle, FOV, speed and mood.
 * Disables OrbitControls while active; scales every shot to the live tree size.
 */
import * as THREE from 'three';
import { CAMERA_EYE_M, TREE_HEIGHT_M, CROWN_RADIUS_M } from '../units.js';
import { heightAt, LANDSCAPE } from '../env/terrain.js';

/** @typedef {{ id: string, label: string, hint: string, fov: number, fovAmp?: number, speed: number, near?: number }} CineModeMeta */

/** Sub-modes: serenity ↔ motion, close-up ↔ horizon, macro ↔ landscape. */
export const CINEMATIC_MODES = Object.freeze({
  serene: {
    id: 'serene',
    label: 'Serene orbit',
    hint: 'Slow circle around the crown — calm, medium FOV',
    fov: 42,
    fovAmp: 1.2,
    speed: 0.55
  },
  drift: {
    id: 'drift',
    label: 'Dream drift',
    hint: 'Barely-moving Lissajous float with soft FOV breath',
    fov: 40,
    fovAmp: 3.5,
    speed: 0.28
  },
  flyby: {
    id: 'flyby',
    label: 'Flyby',
    hint: 'Sweeping arcs, rising and falling — more movement',
    fov: 52,
    fovAmp: 4,
    speed: 1.35
  },
  horizon: {
    id: 'horizon',
    label: 'Horizon',
    hint: 'Eye-level on the hill, gazing toward distant mountains',
    fov: 58,
    fovAmp: 1.5,
    speed: 0.4
  },
  macro: {
    id: 'macro',
    label: 'Macro blossom',
    hint: 'Intimate telephoto among the flowers',
    fov: 26,
    fovAmp: 1.8,
    speed: 0.35,
    near: 0.05
  },
  canopy: {
    id: 'canopy',
    label: 'Under canopy',
    hint: 'Wide lens beneath the crown looking up',
    fov: 68,
    fovAmp: 2.5,
    speed: 0.5
  },
  reveal: {
    id: 'reveal',
    label: 'Hero reveal',
    hint: 'Pull back from the bole to the full tree',
    fov: 38,
    fovAmp: 10,
    speed: 0.7
  },
  tour: {
    id: 'tour',
    label: 'Tour',
    hint: 'Cycles every mood — orbit → macro → horizon → flyby…',
    fov: 45,
    fovAmp: 0,
    speed: 1
  }
});

export const CINEMATIC_MODE_IDS = Object.freeze(Object.keys(CINEMATIC_MODES));

const TOUR_BEATS = ['serene', 'macro', 'canopy', 'horizon', 'flyby', 'drift', 'reveal'];
/** Seconds each tour beat holds before crossfading. */
const TOUR_HOLD_S = 14;
const TOUR_FADE_S = 3.5;

const _pos = new THREE.Vector3();
const _tgt = new THREE.Vector3();
const _posB = new THREE.Vector3();
const _tgtB = new THREE.Vector3();

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * @param {{
 *   camera: THREE.PerspectiveCamera,
 *   controls: import('three/addons/controls/OrbitControls.js').OrbitControls,
 *   getTreeSpec?: () => { heightM: number, crownRadiusM: number },
 * }} opts
 */
export function createCinematicCamera(opts) {
  const { camera, controls } = opts;
  const getSpec = opts.getTreeSpec ?? (() => ({ heightM: TREE_HEIGHT_M, crownRadiusM: CROWN_RADIUS_M }));

  let enabled = false;
  let modeId = 'serene';
  let speedMul = 1;
  let time = 0;
  let tourIndex = 0;
  let tourClock = 0;

  const baseFov = camera.fov;
  const baseNear = camera.near;
  const baseFar = camera.far;

  const curPos = new THREE.Vector3().copy(camera.position);
  const curTgt = new THREE.Vector3().copy(controls.target);
  let curFov = camera.fov;
  let blend = 1; // 1 = fully on desired shot

  function tree() {
    const s = getSpec() || {};
    const H = Math.max(1.5, Number(s.heightM) || TREE_HEIGHT_M);
    const R = Math.max(0.8, Number(s.crownRadiusM) || CROWN_RADIUS_M);
    return { H, R };
  }

  function clearFloor(x, y, z) {
    const floor = heightAt(x, z) + 0.45;
    return Math.max(y, floor);
  }

  /**
   * Evaluate a shot. Writes into _pos / _tgt, returns desired FOV.
   * @param {string} id
   * @param {number} t local time (s)
   */
  function evalShot(id, t) {
    const { H, R } = tree();
    const meta = CINEMATIC_MODES[id] || CINEMATIC_MODES.serene;
    const spd = meta.speed * speedMul;
    const u = t * spd;

    let fov = meta.fov;
    if (meta.fovAmp) fov += Math.sin(u * 0.23) * meta.fovAmp;

    if (id === 'serene') {
      const rad = R * 2.15 + H * 0.22;
      const elev = CAMERA_EYE_M + H * 0.38 + Math.sin(u * 0.35) * H * 0.04;
      _pos.set(Math.cos(u * 0.22) * rad, elev, Math.sin(u * 0.22) * rad);
      _tgt.set(0, H * 0.42, 0);
    } else if (id === 'drift') {
      const rad = R * 1.9 + H * 0.18;
      _pos.set(
        Math.cos(u * 0.11) * rad + Math.sin(u * 0.07) * R * 0.35,
        CAMERA_EYE_M + H * 0.32 + Math.sin(u * 0.09) * H * 0.08,
        Math.sin(u * 0.13) * rad * 0.85 + Math.cos(u * 0.05) * R * 0.4
      );
      _tgt.set(Math.sin(u * 0.04) * R * 0.15, H * 0.4 + Math.sin(u * 0.06) * H * 0.05, Math.cos(u * 0.05) * R * 0.1);
    } else if (id === 'flyby') {
      const rad = R * 2.6 + H * 0.35;
      const elev = CAMERA_EYE_M + H * (0.25 + 0.45 * (0.5 + 0.5 * Math.sin(u * 0.4)));
      const a = u * 0.48;
      _pos.set(Math.cos(a) * rad, elev, Math.sin(a * 0.85) * rad * 0.75);
      _tgt.set(Math.sin(a * 0.3) * R * 0.2, H * (0.35 + 0.2 * Math.sin(u * 0.35)), 0);
    } else if (id === 'horizon') {
      // Face the mountain range; stand on the near shoulder of the hill
      const az = LANDSCAPE.mountainAzimuth;
      const stand = H * 0.85 + R * 0.4;
      const px = Math.cos(az + Math.PI) * stand * 0.55 + Math.sin(u * 0.08) * R * 0.25;
      const pz = Math.sin(az + Math.PI) * stand * 0.55 + Math.cos(u * 0.07) * R * 0.2;
      const eye = heightAt(px, pz) + CAMERA_EYE_M + 0.15;
      _pos.set(px, eye, pz);
      // Look past the tree toward the far peaks
      const lookDist = 80 + H * 4;
      _tgt.set(
        Math.cos(az) * lookDist + Math.sin(u * 0.05) * 8,
        H * 0.35 + Math.sin(u * 0.06) * 2,
        Math.sin(az) * lookDist + Math.cos(u * 0.05) * 8
      );
    } else if (id === 'macro') {
      // Nestle just outside the crown — telephoto into blossoms
      const rad = R * 0.72 + 0.35;
      const elev = H * (0.55 + 0.08 * Math.sin(u * 0.4));
      const a = u * 0.18 + 0.6;
      _pos.set(Math.cos(a) * rad, elev, Math.sin(a) * rad);
      _tgt.set(Math.cos(a + 0.9) * R * 0.35, elev + Math.sin(u * 0.5) * 0.12, Math.sin(a + 0.9) * R * 0.35);
    } else if (id === 'canopy') {
      const rad = R * 0.22 + 0.15;
      _pos.set(Math.cos(u * 0.2) * rad, CAMERA_EYE_M + H * 0.02, Math.sin(u * 0.2) * rad);
      _tgt.set(Math.sin(u * 0.15) * 0.4, H * 0.72, Math.cos(u * 0.15) * 0.4);
    } else if (id === 'reveal') {
      // 0→1 dollies from bole portrait to hero wide
      const cycle = (u * 0.12) % (Math.PI * 2);
      const k = smoothstep(0, Math.PI, cycle > Math.PI ? Math.PI * 2 - cycle : cycle);
      const nearRad = R * 0.55 + H * 0.08;
      const farRad = R * 2.3 + H * 0.45;
      const rad = lerp(nearRad, farRad, k);
      const elev = lerp(H * 0.18, CAMERA_EYE_M + H * 0.42, k);
      const a = -0.55 + k * 0.35;
      _pos.set(Math.cos(a) * rad, elev, Math.sin(a) * rad + rad * 0.15);
      _tgt.set(0, lerp(H * 0.22, H * 0.42, k), 0);
      fov = lerp(32, 48, k);
    } else {
      // fallback serene
      const rad = R * 2.1;
      _pos.set(Math.cos(u * 0.2) * rad, CAMERA_EYE_M + H * 0.4, Math.sin(u * 0.2) * rad);
      _tgt.set(0, H * 0.4, 0);
    }

    _pos.y = clearFloor(_pos.x, _pos.y, _pos.z);
    return fov;
  }

  function activeShotId() {
    if (modeId !== 'tour') return modeId;
    return TOUR_BEATS[tourIndex % TOUR_BEATS.length];
  }

  function applyNear(id) {
    const meta = CINEMATIC_MODES[id];
    const near = meta?.near ?? baseNear;
    if (Math.abs(camera.near - near) > 1e-4) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  function setEnabled(v) {
    const next = Boolean(v);
    if (next === enabled) return enabled;
    enabled = next;
    if (enabled) {
      controls.enabled = false;
      curPos.copy(camera.position);
      curTgt.copy(controls.target);
      curFov = camera.fov;
      time = 0;
      tourIndex = 0;
      tourClock = 0;
      blend = 0;
    } else {
      controls.enabled = true;
      controls.target.copy(curTgt);
      camera.fov = baseFov;
      camera.near = baseNear;
      camera.far = baseFar;
      camera.updateProjectionMatrix();
      controls.update();
    }
    return enabled;
  }

  function setMode(id) {
    if (!CINEMATIC_MODES[id]) return modeId;
    if (id === modeId) return modeId;
    modeId = id;
    tourIndex = 0;
    tourClock = 0;
    blend = 0;
    return modeId;
  }

  function cycle(dir = 1) {
    const i = CINEMATIC_MODE_IDS.indexOf(modeId);
    const next = CINEMATIC_MODE_IDS[(i + dir + CINEMATIC_MODE_IDS.length) % CINEMATIC_MODE_IDS.length];
    return setMode(next);
  }

  /**
   * @param {number} dt
   */
  function tick(dt) {
    if (!enabled) return null;
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 0.1) dt = 0.1;
    time += dt;

    let shot = activeShotId();
    let fovDesire;

    if (modeId === 'tour') {
      tourClock += dt * speedMul;
      const beatLen = TOUR_HOLD_S + TOUR_FADE_S;
      if (tourClock >= beatLen) {
        tourClock -= beatLen;
        tourIndex = (tourIndex + 1) % TOUR_BEATS.length;
        blend = 0;
      }
      shot = TOUR_BEATS[tourIndex % TOUR_BEATS.length];
      const nextShot = TOUR_BEATS[(tourIndex + 1) % TOUR_BEATS.length];
      const fadeT = tourClock - TOUR_HOLD_S;
      if (fadeT > 0) {
        const k = smoothstep(0, TOUR_FADE_S, fadeT);
        const fovA = evalShot(shot, time);
        _posB.copy(_pos);
        _tgtB.copy(_tgt);
        const fovB = evalShot(nextShot, time);
        _pos.lerpVectors(_posB, _pos, k);
        _tgt.lerpVectors(_tgtB, _tgt, k);
        fovDesire = lerp(fovA, fovB, k);
      } else {
        fovDesire = evalShot(shot, time);
      }
    } else {
      fovDesire = evalShot(shot, time);
    }

    applyNear(shot);

    // Ease onto a new mode so cuts never pop
    blend = Math.min(1, blend + dt * 0.65);
    const k = smoothstep(0, 1, blend);
    // Follow rate: serene sticks closer; flyby lags a touch for weight
    const follow = lerp(1.8, 4.5, k) * (shot === 'flyby' ? 1.25 : 1) * dt;
    const fk = 1 - Math.exp(-follow);
    curPos.lerp(_pos, fk);
    curTgt.lerp(_tgt, fk);
    curFov = lerp(curFov, fovDesire, 1 - Math.exp(-2.2 * dt));

    curPos.y = clearFloor(curPos.x, curPos.y, curPos.z);
    camera.position.copy(curPos);
    camera.fov = curFov;
    camera.updateProjectionMatrix();
    camera.lookAt(curTgt);
    controls.target.copy(curTgt);

    return {
      mode: modeId,
      shot,
      fov: curFov,
      speed: speedMul
    };
  }

  return {
    get enabled() {
      return enabled;
    },
    get mode() {
      return modeId;
    },
    get speed() {
      return speedMul;
    },
    get modes() {
      return CINEMATIC_MODES;
    },
    setEnabled,
    toggle() {
      return setEnabled(!enabled);
    },
    setMode,
    cycle,
    setSpeed(v) {
      speedMul = Math.min(3, Math.max(0.15, Number(v) || 1));
      return speedMul;
    },
    tick,
    /** Snapshot for HUD / QC. */
    snapshot() {
      return {
        enabled,
        mode: modeId,
        shot: enabled ? activeShotId() : null,
        speed: speedMul,
        fov: camera.fov
      };
    }
  };
}
