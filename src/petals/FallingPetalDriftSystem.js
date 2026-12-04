import * as THREE from 'three';
import {
  G_EARTH,
  TREE_HEIGHT_M,
  CROWN_RADIUS_M,
  PETAL_LENGTH_M,
  V_TERM_PETAL_MPS,
  WIND_AMBIENT_MPS
} from '../units.js';
import { heightAt as terrainHeightAt, normalAt as terrainNormalAt } from '../env/terrain.js';
import { sampleWind } from '../env/wind.js';
import { swayOffset } from '../env/windSway.js';
import { SakuraMaterialFactory } from './SakuraMaterialFactory.js';
import { FallingPetalCompute } from './FallingPetalCompute.js';

export const PETAL_DRIFT_MODE = Object.freeze({
  CURL_NOISE: 'CURL_NOISE',
  BOIDS: 'BOIDS'
});

/** Particle states. */
const FREE = 0;
const AIR = 1;
const GROUND = 2;
const FADING = 3;

/** Soft wind-following gain (s⁻¹). */
const K_WIND = 1.05;
/** Curl-noise steering gain (s⁻¹). */
const K_CURL = 4.4;
/** Lift coefficient for AoA-modulated gravity. */
const C_LIFT = 0.55;
/** A petal in the air never falls slower than this (m·s⁻¹) — nothing can hover. */
const MIN_FALL_MPS = 0.1;
/** Safety net: an airborne petal older than this is recycled (s). */
const MAX_AIR_S = 140;
/** Ground petal fade-out / sink duration (s) — long enough that the carpet reads as settled. */
const FADE_S = 22;
/** Soft stack: centres closer than this × petal radius nudge lift instead of discarding. */
const STACK_DIST_FACTOR = 0.55;
/** Hard reject only when a cell is already this deep (keeps a carpet, not a pillar). */
const MAX_STACK_PER_CELL = 5;

export const FALLING_PETAL_COUNT_MIN = 200;
export const FALLING_PETAL_COUNT_MAX = 48_000;

const smooth01 = (x) => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

/**
 * Continuous petal shower.
 *
 * Every petal slot cycles  FREE → AIR → GROUND → FADING → FREE …
 *  • an emitter releases `emissionRate` petals per second from the blossom seats (wood attach points),
 *  • each falls through the shared wind field with flutter, tumble and curl noise,
 *  • on landing it lies on the grass layer for a lifetime that adapts to the pool size (so the pool can never run dry),
 *  • then it fades out and the slot is reused.
 * This is what keeps the shower going indefinitely: v1.1 petals stayed on the ground forever, so after
 * count/rate seconds every slot was a resting petal and nothing fell any more.
 *
 * SI — positions m, velocities m·s⁻¹, accelerations m·s⁻², Δt s.
 */
export class FallingPetalDriftSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {number} [count=3000] pool size
   * @param {object} [opts]
   * @param {THREE.BufferGeometry} [opts.geometry] shared canopy blossom mesh
   * @param {THREE.Material} [opts.material] material for the free (non-swaying) petals
   */
  constructor(scene, count = 3000, opts = {}) {
    this.count = count;
    this.mode = PETAL_DRIFT_MODE.CURL_NOISE;
    this.gravity = new THREE.Vector3(G_EARTH.x, G_EARTH.y, G_EARTH.z);
    this.vTerm = V_TERM_PETAL_MPS;
    this.windAmbient = new THREE.Vector3(WIND_AMBIENT_MPS, 0, 0.25);

    // ── user-facing knobs ──
    /** petals released per second (kept modest so the carpet can linger) */
    this.emissionRate = 14;
    /** × terminal fall speed */
    this.fallScale = 1;
    /** × how strongly the local wind carries a petal */
    this.windGain = 1.05;
    /** × side-to-side flutter */
    this.flutter = 1.55;
    /** × multi-octave curl swirl (eddies that spin petals off the ambient breeze) */
    this.swirl = 1.65;
    /** × per-petal individuality (phase-offset curl, gust impulses, tumble) */
    this.turbulence = 1.35;
    /** lower bound for ground rest before fade (s) */
    this.groundLifeMin = 120;
    /** upper bound for how long a petal rests on the ground before sinking (s) */
    this.groundLifeMax = 900;
    /** whether the shower is running */
    this.enabled = true;
    /**
     * Distance LOD (m). Beyond this, petals are parked off-screen and skip sim work.
     * Canopy blossoms already use dual near/far meshes + screen-space cull; falling petals
     * are 1–2-quad impostors so meshopt geometry LOD adds little — distance culling is the win.
     */
    this.lodFarM = 58;
    /** @type {THREE.Camera|null} */
    this._lodCamera = null;

    this.petalScale = 1;
    this.attachPoints = null;
    this.attachCount = 0;
    this.crown = { height: TREE_HEIGHT_M, radius: CROWN_RADIUS_M };
    this.heightAt = typeof terrainHeightAt === 'function' ? terrainHeightAt : () => 0;
    this.normalAt =
      typeof terrainNormalAt === 'function'
        ? terrainNormalAt
        : (_x, _z, target = new THREE.Vector3()) => target.set(0, 1, 0);
    /** optional (x,z) → extra metres a petal rests above the soil (grass layer) */
    this.supportAt = null;

    this._ownsGeometry = true;
    this.geometry = opts.geometry
      ? opts.geometry.clone()
      : new THREE.PlaneGeometry(0.014, 0.018, 2, 3);
    this.geometry.deleteAttribute('aClusterCenter');
    this.geometry.deleteAttribute('aInstancePhase');
    this._ownsMaterial = !opts.material;
    this.material = opts.material ?? SakuraMaterialFactory.createBlossomMaterial();
    if (opts.material) this.material.userData.shared = true;

    this.instancedMesh = new THREE.InstancedMesh(this.geometry, this.material, count);
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedMesh.frustumCulled = false;
    this.instancedMesh.castShadow = false;
    this.instancedMesh.receiveShadow = true;
    this.instancedMesh.name = 'fallingPetals';
    this.material.receiveShadow = true;
    this.depthMaterial = SakuraMaterialFactory.createPetalDepthMaterial({ sway: false });
    this.instancedMesh.customDepthMaterial = this.depthMaterial;

    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.rotations = new Float32Array(count * 3);
    this.rotVelocities = new Float32Array(count * 3);
    this.state = new Uint8Array(count);
    /** Settle age (s); < 0 = not resting. Kept for API compatibility with v1.1. */
    this.settleAge = new Float32Array(count).fill(-1);
    this._born = new Float32Array(count);
    this._landed = new Float32Array(count);
    this._fadeT = new Float32Array(count);
    this._lift = new Float32Array(count);

    this._freeStack = new Int32Array(count);
    this._freeTop = 0;
    this._gQ = new Int32Array(count);
    this._gHead = 0;
    this._gSize = 0;
    this.groundCount = 0;
    this._groundHash = new Map();
    this._groundCell = Math.max(0.04, PETAL_LENGTH_M * 1.2);
    this._acc = 0;
    this._time = 0;
    this._prewarmed = false;
    this.gpu = null;
    this.computeBackend = 'cpu';
    /** When true, airborne integration uses WebGPU (async). Default off — mapAsync every frame stalls WebGL. */
    this.gpuLive = false;
    this._gpuBusy = false;

    // shader attributes (the free-petal shader only needs a phase; cluster centre is unused with sway off)
    this._phases = new Float32Array(count);
    for (let i = 0; i < count; i++) this._phases[i] = Math.random() * Math.PI * 2;
    this._centerAttr = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this._phaseAttr = new THREE.InstancedBufferAttribute(this._phases, 1);
    this.geometry.setAttribute('aClusterCenter', this._centerAttr);
    this.geometry.setAttribute('aInstancePhase', this._phaseAttr);

    this.dummy = new THREE.Object3D();
    this._curl = new THREE.Vector3();
    this._wind = new THREE.Vector3();
    this._groundN = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._yawQ = new THREE.Quaternion();
    this._euler = new THREE.Euler();
    this._up = new THREE.Vector3(0, 1, 0);
    this._petalN = new THREE.Vector3();
    this._vel = new THREE.Vector3();
    this._torque = new THREE.Vector3();
    this._sway = { x: 0, y: 0, z: 0 };

    for (let i = count - 1; i >= 0; i--) this._freeStack[this._freeTop++] = i;
    for (let i = 0; i < count; i++) this.#writeHidden(i);
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.instancedMesh);
  }

  // ───────────────────────── configuration ─────────────────────────

  /** Spawn seats (xyz triplets) from the canopy. Releases airborne petals so they originate from the new tree. */
  setAttachPoints(points) {
    if (points && points.length >= 3) {
      this.attachPoints = points;
      this.attachCount = Math.floor(points.length / 3);
    } else {
      this.attachPoints = null;
      this.attachCount = 0;
    }
  }

  /** Tree footprint for the no-seats fallback emitter. */
  setCrown(heightM, radiusM) {
    this.crown.height = heightM;
    this.crown.radius = radiusM;
  }

  setPetalScale(s) {
    this.petalScale = Math.max(0.2, Math.min(4, Number(s) || 1));
    this._groundCell = Math.max(0.04, PETAL_LENGTH_M * this.petalScale * 1.2);
  }

  /**
   * Live-resize the petal pool (GUI cap). Rebuilds instance buffers; clears the carpet.
   * @param {number} n
   * @returns {number} applied count
   */
  setCount(n) {
    const target = THREE.MathUtils.clamp(
      Math.floor(Number(n) || this.count),
      FALLING_PETAL_COUNT_MIN,
      FALLING_PETAL_COUNT_MAX
    );
    if (target === this.count) return this.count;

    const scene = this.instancedMesh.parent;
    const oldMesh = this.instancedMesh;
    this.count = target;

    this.positions = new Float32Array(target * 3);
    this.velocities = new Float32Array(target * 3);
    this.rotations = new Float32Array(target * 3);
    this.rotVelocities = new Float32Array(target * 3);
    this.state = new Uint8Array(target);
    this.settleAge = new Float32Array(target).fill(-1);
    this._born = new Float32Array(target);
    this._landed = new Float32Array(target);
    this._fadeT = new Float32Array(target);
    this._lift = new Float32Array(target);
    this._freeStack = new Int32Array(target);
    this._freeTop = 0;
    this._gQ = new Int32Array(target);
    this._gHead = 0;
    this._gSize = 0;
    this.groundCount = 0;
    this._groundHash = new Map();
    this._acc = 0;
    this._prewarmed = false;

    this._phases = new Float32Array(target);
    for (let i = 0; i < target; i++) this._phases[i] = Math.random() * Math.PI * 2;
    this._centerAttr = new THREE.InstancedBufferAttribute(new Float32Array(target * 3), 3);
    this._phaseAttr = new THREE.InstancedBufferAttribute(this._phases, 1);
    this.geometry.setAttribute('aClusterCenter', this._centerAttr);
    this.geometry.setAttribute('aInstancePhase', this._phaseAttr);

    this.instancedMesh = new THREE.InstancedMesh(this.geometry, this.material, target);
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedMesh.frustumCulled = false;
    this.instancedMesh.castShadow = false;
    this.instancedMesh.receiveShadow = true;
    this.instancedMesh.name = 'fallingPetals';
    this.instancedMesh.customDepthMaterial = this.depthMaterial;
    this.instancedMesh.material.receiveShadow = true;

    for (let i = target - 1; i >= 0; i--) this._freeStack[this._freeTop++] = i;
    for (let i = 0; i < target; i++) this.#writeHidden(i);
    this.instancedMesh.instanceMatrix.needsUpdate = true;

    if (oldMesh) {
      oldMesh.removeFromParent();
      // geometry/material/depth are shared — do not dispose
    }
    if (scene) scene.add(this.instancedMesh);
    this.gpu?.dispose?.();
    this.gpu = null;
    this.computeBackend = 'cpu';
    return this.count;
  }

  setSharedAssets(geometry, material) {
    if (!geometry || !material) return;
    const old = this.geometry;
    const clone = geometry.clone();
    clone.deleteAttribute('aClusterCenter');
    clone.deleteAttribute('aInstancePhase');
    clone.setAttribute('aClusterCenter', this._centerAttr);
    clone.setAttribute('aInstancePhase', this._phaseAttr);
    this.geometry = clone;
    this.material = material;
    this.material.userData.shared = true;
    this._ownsMaterial = false;
    this.instancedMesh.geometry = clone;
    this.instancedMesh.material = material;
    if (old && old !== clone) old.dispose();
  }

  /** Drop airborne petals (e.g. after the tree is rebuilt) and, optionally, the resting carpet too. */
  reseed({ clearGround = false } = {}) {
    for (let i = 0; i < this.count; i++) {
      const s = this.state[i];
      if (s === AIR || (clearGround && (s === GROUND || s === FADING))) this.#free(i);
    }
    if (clearGround) {
      this._gHead = 0;
      this._gSize = 0;
    }
    this._prewarmed = false;
  }

  /** Number of petals in each state. */
  stats() {
    let a = 0;
    let g = 0;
    let f = 0;
    for (let i = 0; i < this.count; i++) {
      const s = this.state[i];
      if (s === AIR) a++;
      else if (s === GROUND) g++;
      else if (s === FADING) f++;
    }
    return { airborne: a, ground: g, fading: f, free: this.count - a - g - f };
  }

  /** Mean fall time (s) from the canopy — used to size the ground lifetime. */
  #fallTimeEstimate() {
    const v = Math.max(0.25, 0.62 * this.vTerm * this.fallScale);
    return Math.max(2, this.crown.height * 0.75 / v);
  }

  #groundLife() {
    // Sustainable rest time ≈ (pool share for carpet) / emission − fall time.
    // Prefer a long carpet: most of the pool stays on the ground; emission pauses when free slots run out.
    const rate = Math.max(0.5, this.emissionRate);
    const budget = (0.96 * this.count) / rate - this.#fallTimeEstimate();
    const lo = Math.max(45, this.groundLifeMin ?? 120);
    return THREE.MathUtils.clamp(budget, lo, this.groundLifeMax);
  }

  // ───────────────────────── slot management ─────────────────────────

  #writeHidden(i) {
    this.dummy.position.set(0, -1000, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
  }

  #free(i) {
    const s = this.state[i];
    // a freed GROUND petal leaves a stale entry in the FIFO; it is skipped when it reaches the head
    if (s === GROUND) this.#removeFromHash(i);
    if (s !== FREE) {
      this.state[i] = FREE;
      this.settleAge[i] = -1;
      this.#writeHidden(i);
      this._freeStack[this._freeTop++] = i;
    }
  }

  #cellKey(ix, iz) {
    return (ix & 0xffff) | ((iz & 0xffff) << 16);
  }

  #removeFromHash(i) {
    const c = this._groundCell;
    const key = this.#cellKey(
      Math.floor(this.positions[i * 3] / c),
      Math.floor(this.positions[i * 3 + 2] / c)
    );
    const bucket = this._groundHash.get(key);
    if (!bucket) return;
    const k = bucket.indexOf(i);
    if (k >= 0) bucket.splice(k, 1);
    if (bucket.length === 0) this._groundHash.delete(key);
    this.groundCount = Math.max(0, this.groundCount - 1);
  }

  #addToHash(i) {
    const c = this._groundCell;
    const key = this.#cellKey(
      Math.floor(this.positions[i * 3] / c),
      Math.floor(this.positions[i * 3 + 2] / c)
    );
    let bucket = this._groundHash.get(key);
    if (!bucket) {
      bucket = [];
      this._groundHash.set(key, bucket);
    }
    bucket.push(i);
    this.groundCount += 1;
  }

  /**
   * Ground-carpet policy: allow soft stacks (raise lift) so the meadow stays covered.
   * Only discard when a cell is already a deep pile — never cull the first layers.
   * @returns {'ok'|'stack'|'reject'}
   */
  #groundSettlePolicy(i) {
    const c = this._groundCell;
    const x = this.positions[i * 3];
    const z = this.positions[i * 3 + 2];
    const R = PETAL_LENGTH_M * 0.55 * this.petalScale;
    const maxD2 = (R * STACK_DIST_FACTOR) ** 2;
    const ix = Math.floor(x / c);
    const iz = Math.floor(z / c);
    let near = 0;
    let maxLift = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = this._groundHash.get(this.#cellKey(ix + dx, iz + dz));
        if (!bucket) continue;
        for (const j of bucket) {
          const ddx = this.positions[j * 3] - x;
          const ddz = this.positions[j * 3 + 2] - z;
          if (ddx * ddx + ddz * ddz < maxD2) {
            near++;
            if (this._lift[j] > maxLift) maxLift = this._lift[j];
          }
        }
      }
    }
    if (near === 0) return 'ok';
    if (near >= MAX_STACK_PER_CELL) return 'reject';
    // Soft stack: sit a hair above the neighbour so the carpet densifies
    this._lift[i] = maxLift + 0.0018 + Math.random() * 0.0025;
    return 'stack';
  }

  // ───────────────────────── emission ─────────────────────────

  /**
   * Release petal `i` from a blossom seat (or the crown cylinder when no seats exist yet).
   * @param {number} i
   * @param {boolean} [spread] scatter along the whole fall column (used once at start-up)
   */
  #spawn(i, spread = false) {
    const i3 = i * 3;
    let sx;
    let sy;
    let sz;
    if (this.attachCount > 0 && this.attachPoints) {
      const j = Math.floor(Math.random() * this.attachCount) * 3;
      sx = this.attachPoints[j] + (Math.random() - 0.5) * 0.04;
      sy = this.attachPoints[j + 1] + Math.random() * 0.03;
      sz = this.attachPoints[j + 2] + (Math.random() - 0.5) * 0.04;
      // leave from the *swaying* twig
      swayOffset(sx, sy, sz, this._time, this._sway);
      sx += this._sway.x;
      sy += this._sway.y;
      sz += this._sway.z;
    } else {
      const H = this.crown.height;
      const R = this.crown.radius;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * R * 1.05;
      sx = Math.cos(a) * r;
      sz = Math.sin(a) * r;
      sy = H * (0.55 + Math.random() * 0.45);
    }
    if (spread) {
      const g = this.heightAt(sx, sz);
      sy = g + (sy - g) * Math.random();
    }
    this.positions[i3] = sx;
    this.positions[i3 + 1] = sy;
    this.positions[i3 + 2] = sz;

    sampleWind(sx, sy, sz, this._time, this._wind);
    // Wide initial scatter so the shower starts as individuals, not a ribbon
    this.velocities[i3] = (Math.random() - 0.5) * 0.85 + this._wind.x * 0.22;
    this.velocities[i3 + 1] = -this.vTerm * this.fallScale * (0.18 + Math.random() * 0.55);
    this.velocities[i3 + 2] = (Math.random() - 0.5) * 0.85 + this._wind.z * 0.22;

    this.rotations[i3] = Math.random() * Math.PI * 2;
    this.rotations[i3 + 1] = Math.random() * Math.PI * 2;
    this.rotations[i3 + 2] = Math.random() * Math.PI * 2;
    this.rotVelocities[i3] = (Math.random() - 0.5) * 6.5;
    this.rotVelocities[i3 + 1] = (Math.random() - 0.5) * 6.5;
    this.rotVelocities[i3 + 2] = (Math.random() - 0.5) * 6.5;

    this.state[i] = AIR;
    this.settleAge[i] = -1;
    this._born[i] = this._time;
    this.#writeInstance(i, 1);
  }

  /** Scatter an initial shower along the fall column so the scene never starts empty. */
  prewarm(n) {
    const k = Math.min(n, this._freeTop);
    for (let q = 0; q < k; q++) this.#spawn(this._freeStack[--this._freeTop], true);
    this._prewarmed = true;
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  // ───────────────────────── per-particle helpers ─────────────────────────

  #writeInstance(i, scaleMul) {
    const i3 = i * 3;
    const cam = this._lodCamera;
    if (cam && this.lodFarM > 0) {
      const dx = this.positions[i3] - cam.position.x;
      const dy = this.positions[i3 + 1] - cam.position.y;
      const dz = this.positions[i3 + 2] - cam.position.z;
      if (dx * dx + dy * dy + dz * dz > this.lodFarM * this.lodFarM) {
        this.dummy.position.set(0, -2000, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
        return;
      }
    }
    this.dummy.position.set(this.positions[i3], this.positions[i3 + 1], this.positions[i3 + 2]);
    this.dummy.rotation.set(this.rotations[i3], this.rotations[i3 + 1], this.rotations[i3 + 2]);
    this.dummy.scale.setScalar((this.petalScale || 1) * scaleMul);
    this.dummy.updateMatrix();
    this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
  }

  #petalNormal(i3, target) {
    this.dummy.rotation.set(this.rotations[i3], this.rotations[i3 + 1], this.rotations[i3 + 2]);
    return target.set(0, 0, 1).applyQuaternion(this.dummy.quaternion).normalize();
  }

  /** Quadratic drag toward terminal speed: a = −k‖v‖v with k = g/v_term². */
  #drag(i3, dt) {
    const vx = this.velocities[i3];
    const vy = this.velocities[i3 + 1];
    const vz = this.velocities[i3 + 2];
    const spd = Math.hypot(vx, vy, vz) + 1e-6;
    const vt = Math.max(0.2, this.vTerm * this.fallScale);
    const kd = Math.abs(this.gravity.y) / (vt * vt);
    const s = Math.min(0.9, kd * spd * dt);
    this.velocities[i3] -= vx * s;
    this.velocities[i3 + 1] -= vy * s;
    this.velocities[i3 + 2] -= vz * s;
  }

  /**
   * Multi-octave divergence-free curl field (m·s⁻¹), phase-shifted per petal so
   * neighbours braid apart instead of riding one shared eddy.
   * @param {number} [phase] per-petal seed in [0, 2π)
   */
  #curlField(x, y, z, time, target, phase = 0) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    const ph = phase;
    const turb = this.turbulence ?? 1;
    // freq (rad·m⁻¹), time scale, amplitude (m·s⁻¹), vertical scale
    // octaves ≈ 14 m, 5 m, 1.6 m, 0.55 m, 0.22 m — fine octave is per-petal dominant
    const oct = [
      [0.22, 0.48, 0.42, 0.26],
      [0.55, 0.95, 0.34, 0.38],
      [1.45, 1.85, 0.28, 0.55],
      [3.6, 3.4, 0.18, 0.72],
      [7.2, 5.1, 0.11, 0.85]
    ];
    for (let o = 0; o < oct.length; o++) {
      const f = oct[o][0];
      const ts = oct[o][1];
      const amp = oct[o][2] * (o >= 2 ? turb : 0.75 + 0.25 * turb);
      const vy = oct[o][3];
      // Unique spatial offset so two petals at the same (x,y,z) still diverge
      const ox = Math.sin(ph * (1.7 + o * 0.37) + o) * (0.35 + o * 0.12);
      const oy = Math.cos(ph * (2.1 + o * 0.29)) * (0.2 + o * 0.08);
      const oz = Math.sin(ph * (1.3 + o * 0.41) + 2.2) * (0.35 + o * 0.12);
      const px = (x + ox) * f;
      const py = (y + oy) * f * 0.85;
      const pz = (z + oz) * f;
      const tt = time * ts * (0.85 + 0.3 * ((ph * (3 + o)) % 1)) + o * 1.7 + ph;
      const n1 = Math.sin(py + tt) + Math.cos(pz - tt * 0.9);
      const n2 = Math.sin(pz + tt * 1.1) + Math.cos(px - tt * 0.85);
      const n3 = Math.sin(px + tt * 0.95) + Math.cos(py - tt);
      cx += (n3 - n2) * amp;
      cy += (n1 - n3) * amp * vy;
      cz += (n2 - n1) * amp;
    }
    // Weak park-scale vortex (shared) — kept soft so individuality wins
    const vx = Math.sin(time * 0.19) * 6;
    const vz = Math.cos(time * 0.15) * 5;
    const dx = x - vx;
    const dz = z - vz;
    const r2 = dx * dx + dz * dz + 2.5;
    const spin = (0.45 / r2) * (0.7 + 0.3 * Math.sin(time * 0.9 + y * 0.4 + ph));
    cx += -dz * spin;
    cz += dx * spin;
    // Per-petal micro-gusts (horizontal + slight loft)
    const g1 = Math.sin(time * (2.4 + (ph % 1) * 3.1) + ph * 4.1);
    const g2 = Math.cos(time * (1.9 + (ph * 1.7) % 1) * 2.6 + ph * 2.3);
    cx += g1 * 0.22 * turb;
    cz += g2 * 0.22 * turb;
    cy += Math.sin(time * 2.1 + ph * 5.2) * 0.1 * turb;
    const s = this.swirl;
    return target.set(cx * s, cy * s, cz * s);
  }

  #land(i, gy) {
    const i3 = i * 3;
    const x = this.positions[i3];
    const z = this.positions[i3 + 2];
    const sup = this.supportAt ? this.supportAt(x, z) : 0;
    const lift = 0.008 + sup * (0.3 + 0.7 * Math.random()) + Math.random() * 0.006;
    this._lift[i] = lift;

    // lie flat on the local slope with a random yaw
    this.normalAt(x, z, this._groundN);
    this._quat.setFromUnitVectors(this._up, this._groundN);
    this._yawQ.setFromAxisAngle(this._groundN, Math.random() * Math.PI * 2);
    this._quat.multiply(this._yawQ);
    this._euler.setFromQuaternion(this._quat, 'YXZ');
    this.rotations[i3] = this._euler.x;
    this.rotations[i3 + 1] = this._euler.y;
    this.rotations[i3 + 2] = this._euler.z;

    const policy = this.#groundSettlePolicy(i);
    if (policy === 'reject') {
      // cell already a deep pile — recycle rather than grow a tower
      this.#free(i);
      return;
    }
    this.positions[i3 + 1] = gy + this._lift[i];
    this.velocities[i3] = this.velocities[i3 + 1] = this.velocities[i3 + 2] = 0;
    this.rotVelocities[i3] = this.rotVelocities[i3 + 1] = this.rotVelocities[i3 + 2] = 0;

    this.state[i] = GROUND;
    this.settleAge[i] = 0;
    this._landed[i] = this._time;
    this.#addToHash(i);
    this._gQ[(this._gHead + this._gSize) % this.count] = i;
    this._gSize++;
    this.#writeInstance(i, 1);
  }

  /** Try to enable WebGPU compute for airborne integration. */
  async enableCompute() {
    if (this.gpu?.ok) {
      this.computeBackend = 'webgpu';
      return true;
    }
    const gpu = new FallingPetalCompute();
    const ok = await gpu.init(this.count);
    if (ok) {
      this.gpu = gpu;
      this.computeBackend = 'webgpu';
      return true;
    }
    this.computeBackend = gpu.backend || 'cpu';
    gpu.dispose();
    return false;
  }

  // ───────────────────────── simulation ─────────────────────────

  /**
   * @param {number} dt Δt in seconds
   * @param {number} t elapsed time in seconds
   * @param {THREE.Camera} [camera] enables distance LOD culling
   */
  update(dt, t, camera = null) {
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;
    this._time = t;
    this._lodCamera = camera || null;

    // If the whole crown is far past lodFar, throttle emission (keep a trickle so return isn't empty)
    let emitScale = 1;
    if (camera && this.attachCount > 0 && this.attachPoints) {
      const ax = this.attachPoints[0];
      const ay = this.attachPoints[1];
      const az = this.attachPoints[2];
      const dCrown = Math.hypot(
        ax - camera.position.x,
        ay - camera.position.y,
        az - camera.position.z
      );
      if (dCrown > this.lodFarM * 1.15) emitScale = 0.08;
      else if (dCrown > this.lodFarM * 0.75) emitScale = 0.35;
    }

    if (!this._prewarmed && this.enabled) this.prewarm(Math.min(this.count * 0.5, this.emissionRate * this.#fallTimeEstimate() * 0.8));

    // 1) emission
    if (this.enabled && this.emissionRate > 0) {
      this._acc += this.emissionRate * emitScale * dt;
      let k = Math.floor(this._acc);
      this._acc -= k;
      while (k-- > 0 && this._freeTop > 0) this.#spawn(this._freeStack[--this._freeTop], false);
    }

    // 2) retire oldest resting petals only after their lifetime, or when the pool is starved of free slots
    const life = this.#groundLife();
    // Keep ~94 % of the pool as carpet; only reclaim when free slots can't sustain the shower
    const groundMax = Math.max(16, Math.floor(this.count * 0.94));
    const needFree = Math.max(4, Math.ceil(this.emissionRate * 0.35));
    while (this._gSize > 0) {
      const id = this._gQ[this._gHead];
      if (this.state[id] !== GROUND) {
        // freed early (deep-stack reject / reseed): drop the stale queue entry
        this._gHead = (this._gHead + 1) % this.count;
        this._gSize--;
        continue;
      }
      const agedOut = t - this._landed[id] > life;
      const poolStarved = this.groundCount > groundMax && this._freeTop < needFree;
      if (agedOut || poolStarved) {
        this._gHead = (this._gHead + 1) % this.count;
        this._gSize--;
        this.#removeFromHash(id);
        this.state[id] = FADING;
        this._fadeT[id] = 0;
        this.settleAge[id] = -1;
      } else break;
    }

    // Fading always on CPU
    for (let i = 0; i < this.count; i++) {
      if (this.state[i] !== FADING) continue;
      this._fadeT[i] += dt;
      const k = 1 - smooth01(this._fadeT[i] / FADE_S);
      if (k <= 0.001) this.#free(i);
      else this.#writeInstance(i, k);
    }

    // Airborne: optional WebGPU path (opt-in via gpuLive); CPU is the default hot path
    if (this.gpu?.ok && this.gpuLive) {
      if (!this._gpuBusy) {
        this._gpuBusy = true;
        const wind = this.windAmbient;
        this.gpu
          .integrate({
            positions: this.positions,
            velocities: this.velocities,
            state: this.state,
            dt,
            time: t,
            wind,
            swirl: this.swirl,
            fallScale: this.fallScale,
            vTerm: this.vTerm
          })
          .then((ok) => {
            if (ok) this.#postGpuAir(t);
          })
          .finally(() => {
            this._gpuBusy = false;
          });
      }
      for (let i = 0; i < this.count; i++) {
        if (this.state[i] === AIR) this.#writeInstance(i, 1);
      }
    } else {
      this.#cpuAir(dt, t);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  #postGpuAir(t) {
    for (let i = 0; i < this.count; i++) {
      if (this.state[i] !== AIR) continue;
      const i3 = i * 3;
      this.rotations[i3 + 1] += 1.2 * 0.016;
      const px = this.positions[i3];
      const pz = this.positions[i3 + 2];
      const gy = this.heightAt(px, pz);
      if (this.positions[i3 + 1] <= gy + 0.012) {
        this.#land(i, gy);
        continue;
      }
      if (Math.abs(px) > 90 || Math.abs(pz) > 90 || t - this._born[i] > MAX_AIR_S) {
        this.#free(i);
        continue;
      }
      this.#writeInstance(i, 1);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }

  #cpuAir(dt, t) {
    const wind = this._wind;
    const gScaleG = this.gravity.y;
    for (let i = 0; i < this.count; i++) {
      const s = this.state[i];
      if (s !== AIR) continue;
      const i3 = i * 3;

      const x = this.positions[i3];
      const y = this.positions[i3 + 1];
      const z = this.positions[i3 + 2];

      sampleWind(x, y, z, t, wind);
      const wg = this.windGain;
      // Softer wind lock so curl/flutter can pull individuals off the mean breeze
      const windFollow = K_WIND * (0.72 + 0.2 / (this.turbulence || 1));
      this.velocities[i3] += (wind.x * wg - this.velocities[i3]) * windFollow * dt;
      this.velocities[i3 + 2] += (wind.z * wg - this.velocities[i3 + 2]) * windFollow * dt;
      this.velocities[i3 + 1] += wind.y * wg * 0.55 * windFollow * dt;

      this.#petalNormal(i3, this._petalN);
      this._vel.set(this.velocities[i3], this.velocities[i3 + 1], this.velocities[i3 + 2]);
      const spd = this._vel.length() + 1e-6;
      const aoa = Math.abs(this._vel.dot(this._petalN) / spd);
      this.velocities[i3 + 1] += gScaleG * (1.0 - C_LIFT * aoa) * dt;

      const ph = this._phases[i];
      const turb = this.turbulence ?? 1;
      const fl = this.flutter * (0.85 + 0.45 * turb);
      // Distinct frequencies per petal — avoids flock synchrony
      const fx = 0.7 + 2.4 * ((ph * 7.3) % 1);
      const fz = 0.55 + 2.1 * ((ph * 3.1) % 1);
      const fy = 0.9 + 1.8 * ((ph * 5.1) % 1);
      this.velocities[i3] += Math.cos(t * fx + ph) * fl * dt;
      this.velocities[i3 + 2] += Math.sin(t * fz + ph * 1.7) * fl * dt;
      this.velocities[i3 + 1] += Math.sin(t * fy + ph * 2.2) * fl * 0.42 * dt;
      // Occasional tumble impulse unique to this petal
      const impulse = Math.sin(t * (0.35 + (ph % 1) * 0.55) + ph * 6.0);
      if (impulse > 0.92) {
        this.velocities[i3] += (Math.sin(ph * 9.1) * 0.55) * turb * dt * 18;
        this.velocities[i3 + 2] += (Math.cos(ph * 7.7) * 0.55) * turb * dt * 18;
        this.rotVelocities[i3] += (Math.sin(ph * 4.3) * 6) * turb * dt;
      }
      const curl = this.#curlField(x, y, z, t, this._curl, ph);
      this.velocities[i3] += curl.x * K_CURL * dt;
      this.velocities[i3 + 1] += curl.y * K_CURL * dt;
      this.velocities[i3 + 2] += curl.z * K_CURL * dt;

      const swirlSpin = 0.95 + 0.65 * Math.min(1.4, Math.hypot(curl.x, curl.z) * 0.9) * turb;
      this._torque.copy(this._vel).cross(this._petalN).multiplyScalar(swirlSpin);
      this.rotVelocities[i3] += this._torque.x * dt;
      this.rotVelocities[i3 + 1] += this._torque.y * dt + Math.sin(t * fx + ph) * 0.8 * turb * dt;
      this.rotVelocities[i3 + 2] += this._torque.z * dt;
      const damp = Math.max(0, 1 - 0.28 * dt);
      this.rotVelocities[i3] *= damp;
      this.rotVelocities[i3 + 1] *= damp;
      this.rotVelocities[i3 + 2] *= damp;

      this.#drag(i3, dt);

      this.velocities[i3] = THREE.MathUtils.clamp(this.velocities[i3], -6, 6);
      this.velocities[i3 + 2] = THREE.MathUtils.clamp(this.velocities[i3 + 2], -6, 6);
      this.velocities[i3 + 1] = THREE.MathUtils.clamp(this.velocities[i3 + 1], -2.5, -MIN_FALL_MPS);

      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;
      this.rotations[i3] += this.rotVelocities[i3] * dt;
      this.rotations[i3 + 1] += this.rotVelocities[i3 + 1] * dt;
      this.rotations[i3 + 2] += this.rotVelocities[i3 + 2] * dt;

      const px = this.positions[i3];
      const pz = this.positions[i3 + 2];
      const gy = this.heightAt(px, pz);
      if (this.positions[i3 + 1] <= gy + 0.012) {
        this.#land(i, gy);
        continue;
      }
      if (Math.abs(px) > 90 || Math.abs(pz) > 90 || t - this._born[i] > MAX_AIR_S) {
        this.#free(i);
        continue;
      }
      this.#writeInstance(i, 1);
    }
  }

  dispose() {
    this.instancedMesh.removeFromParent();
    if (this._ownsGeometry) this.geometry?.dispose();
    if (this._ownsMaterial && this.material && !this.material.userData?.shared) {
      this.material.dispose();
    }
    this.depthMaterial?.dispose?.();
    this.gpu?.dispose?.();
  }
}
