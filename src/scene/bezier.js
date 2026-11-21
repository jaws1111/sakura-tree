import * as THREE from 'three';

/**
 * Open Catmull-Rom path on the XZ plane (y ignored for shape; height sampled later).
 * Control points are [x, z] or {x,z}.
 */

export function toVec3(p, y = 0) {
  if (Array.isArray(p)) return new THREE.Vector3(p[0], y, p[1] ?? p[2] ?? 0);
  return new THREE.Vector3(p.x, y, p.z);
}

export function fromVec3(v) {
  return [+v.x.toFixed(3), +v.z.toFixed(3)];
}

/**
 * @param {Array<[number,number]|{x:number,z:number}>} points
 * @param {number} [samples=64]
 * @returns {THREE.Vector3[]}
 */
export function samplePath(points, samples = 64) {
  if (!points?.length) return [];
  if (points.length === 1) return [toVec3(points[0])];
  if (points.length === 2) {
    const a = toVec3(points[0]);
    const b = toVec3(points[1]);
    const out = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      out.push(new THREE.Vector3().lerpVectors(a, b, t));
    }
    return out;
  }
  const pts = points.map((p) => toVec3(p));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
  return curve.getPoints(samples);
}

/** Arc-length ~metres along samples. */
export function pathLength(samples) {
  let len = 0;
  for (let i = 1; i < samples.length; i++) len += samples[i].distanceTo(samples[i - 1]);
  return len;
}

/**
 * Build a multi-strip ground-conforming ribbon mesh along an XZ path.
 * Subdividing across width lets the ribbon follow terrain undulations and edge skirts cleanly.
 * @param {THREE.Vector3[]} centerline
 * @param {number} halfW
 * @param {(x:number,z:number)=>number} heightFn
 * @param {{ crossSegs?: number, yOffset?: number }} [opts]
 */
export function buildRibbonGeometry(centerline, halfW, heightFn, opts = {}) {
  const n = centerline.length;
  if (n < 2) return new THREE.BufferGeometry();
  const cols = Math.max(1, Math.floor(opts.crossSegs ?? 6));
  const yOffset = opts.yOffset ?? 0.016;
  const stride = cols + 1;
  const positions = [];
  const uvs = [];
  const arcUvs = [];
  const indices = [];
  const right = new THREE.Vector3();
  const forward = new THREE.Vector3();

  let arc = 0;
  for (let i = 0; i < n; i++) {
    const p = centerline[i];
    if (i > 0) arc += p.distanceTo(centerline[i - 1]);
    if (i === 0) forward.subVectors(centerline[1], p);
    else if (i === n - 1) forward.subVectors(p, centerline[n - 2]);
    else forward.subVectors(centerline[i + 1], centerline[i - 1]);
    forward.y = 0;
    if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1);
    else forward.normalize();
    right.set(-forward.z, 0, forward.x);

    const vNorm = i / (n - 1);
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const s = (u * 2 - 1) * halfW;
      const x = p.x + right.x * s;
      const z = p.z + right.z * s;
      const y = heightFn(x, z) + yOffset;
      positions.push(x, y, z);
      uvs.push(u, vNorm);
      arcUvs.push(s, arc);
    }

    if (i < n - 1) {
      const row0 = i * stride;
      const row1 = (i + 1) * stride;
      for (let c = 0; c < cols; c++) {
        const a = row0 + c;
        const b = row0 + c + 1;
        const d = row1 + c;
        const e = row1 + c + 1;
        indices.push(a, b, d, b, e, d);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aArcUv', new THREE.Float32BufferAttribute(arcUvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a strictly horizontal planar water mesh (all vertices at y = waterY) along an XZ spline,
 * including semicircular headwater and outflow basin caps and hydraulic flow/depth attributes.
 * @param {THREE.Vector3[]} centerline
 * @param {number} halfW
 * @param {number} waterY
 * @param {(x:number,z:number)=>number} heightFn
 * @param {{ crossSegs?: number }} [opts]
 */
export function buildHorizontalWaterGeometry(centerline, halfW, waterY, heightFn, opts = {}) {
  const n = centerline.length;
  if (n < 2) return new THREE.BufferGeometry();
  const cols = Math.max(4, Math.floor(opts.crossSegs ?? 8));
  const stride = cols + 1;
  const positions = [];
  const normals = [];
  const uvs = [];
  const flowData = []; // vec4(flowDir.x, flowDir.z, speed, depth)
  const indices = [];
  const right = new THREE.Vector3();
  const forward = new THREE.Vector3();

  // Extend slightly at caps with rounded semicircular fan rings so water fits inside capped banks
  const capRings = 4;
  const stations = [];
  const fStart = new THREE.Vector3().subVectors(centerline[1], centerline[0]).setY(0).normalize();
  const fEnd = new THREE.Vector3().subVectors(centerline[n - 1], centerline[n - 2]).setY(0).normalize();

  for (let k = capRings; k >= 1; k--) {
    const frac = k / (capRings + 1);
    const shrink = Math.sqrt(Math.max(0.04, 1 - frac * frac));
    stations.push({
      x: centerline[0].x - fStart.x * halfW * frac * 0.85,
      z: centerline[0].z - fStart.z * halfW * frac * 0.85,
      fx: fStart.x,
      fz: fStart.z,
      wScale: shrink
    });
  }
  for (let i = 0; i < n; i++) {
    const p = centerline[i];
    if (i === 0) forward.copy(fStart);
    else if (i === n - 1) forward.copy(fEnd);
    else forward.subVectors(centerline[i + 1], centerline[i - 1]).setY(0).normalize();
    if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1);
    stations.push({ x: p.x, z: p.z, fx: forward.x, fz: forward.z, wScale: 1 });
  }
  for (let k = 1; k <= capRings; k++) {
    const frac = k / (capRings + 1);
    const shrink = Math.sqrt(Math.max(0.04, 1 - frac * frac));
    stations.push({
      x: centerline[n - 1].x + fEnd.x * halfW * frac * 0.85,
      z: centerline[n - 1].z + fEnd.z * halfW * frac * 0.85,
      fx: fEnd.x,
      fz: fEnd.z,
      wScale: shrink
    });
  }

  let arc = 0;
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    if (i > 0) {
      arc += Math.hypot(st.x - stations[i - 1].x, st.z - stations[i - 1].z);
    }
    right.set(-st.fz, 0, st.fx);
    const localHalfW = halfW * st.wScale;

    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const centered = u * 2 - 1;
      const s = centered * localHalfW;
      const x = st.x + right.x * s;
      const z = st.z + right.z * s;
      const bedY = heightFn(x, z);
      const depth = Math.max(0, waterY - bedY);
      // Manning hydraulic profile: faster over deep thalweg, gently retarded near banks
      const bankProfile = Math.max(0.18, 1 - 0.65 * centered * centered);
      const manning = Math.pow(Math.max(depth, 0.08), 0.67);
      const speed = (0.35 + 1.35 * manning * bankProfile) * st.wScale;

      positions.push(x, waterY, z);
      normals.push(0, 1, 0);
      uvs.push(u, arc);
      flowData.push(st.fx, st.fz, speed, depth);
    }

    if (i < stations.length - 1) {
      const row0 = i * stride;
      const row1 = (i + 1) * stride;
      for (let c = 0; c < cols; c++) {
        const a = row0 + c;
        const b = row0 + c + 1;
        const d = row1 + c;
        const e = row1 + c + 1;
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aWaterData', new THREE.Float32BufferAttribute(flowData, 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Min distance from (x,z) to a polyline of Vector3 samples. */
export function distToPolyline(x, z, samples) {
  if (!samples?.length) return Infinity;
  let best = Infinity;
  const p = new THREE.Vector2(x, z);
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const ax = a.x;
    const az = a.z;
    const bx = b.x;
    const bz = b.z;
    const abx = bx - ax;
    const abz = bz - az;
    const apx = x - ax;
    const apz = z - az;
    const ab2 = abx * abx + abz * abz || 1e-8;
    let t = (apx * abx + apz * abz) / ab2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + abx * t;
    const qz = az + abz * t;
    const d = Math.hypot(x - qx, z - qz);
    if (d < best) best = d;
  }
  void p;
  return best;
}
