import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEG_LOD_DIST_M } from './constants.js';
import { createAsset, getSpec } from './registry.js';
import { foliageMaterial } from './organic.js';

/**
 * Bake a planted asset into one BufferGeometry in the asset's local space
 * (after groundAndFit). Vertex colors carry material tint.
 * @param {THREE.Object3D} root
 * @returns {THREE.BufferGeometry | null}
 */
export function bakeMergedGeometry(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  /** @type {THREE.BufferGeometry[]} */
  const geos = [];
  const _c = new THREE.Color();
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const src = obj.geometry;
    if (!(src instanceof THREE.BufferGeometry)) return;
    const g = src.clone();
    g.applyMatrix4(obj.matrixWorld);
    g.applyMatrix4(inv);
    g.deleteAttribute('uv2');
    g.deleteAttribute('tangent');
    const n = g.getAttribute('position')?.count ?? 0;
    // Keep/synthesize UV so grass midrib/vein bump survives the bake merge
    if (n > 0 && !g.getAttribute('uv')) {
      const pos = g.getAttribute('position');
      const uvArr = new Float32Array(n * 2);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < n; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const dx = Math.max(1e-5, maxX - minX);
      const dy = Math.max(1e-5, maxY - minY);
      for (let i = 0; i < n; i++) {
        uvArr[i * 2] = (pos.getX(i) - minX) / dx;
        uvArr[i * 2 + 1] = (pos.getY(i) - minY) / dy;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    }
    if (n > 0 && !g.getAttribute('color')) {
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat?.color) _c.copy(mat.color);
      else _c.set(0xffffff);
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = _c.r;
        arr[i * 3 + 1] = _c.g;
        arr[i * 3 + 2] = _c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    geos.push(g);
  });
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return null;
  merged.computeBoundingSphere();
  return merged;
}

/**
 * @param {string} assetId
 */
export function bakeSpeciesLods(assetId) {
  const spec = getSpec(assetId);
  const lodBias = Math.max(0.5, spec?.lodBias ?? 1);
  const scaleM = spec?.scaleM ?? 1;
  const isGrass = spec?.category === 'grass' || assetId.includes('grass');
  /** @type {(THREE.BufferGeometry|null)[]} */
  const geos = [];
  const tint = new THREE.Color(spec?.hexPrimary ?? '#ffffff');
  for (const level of [0, 1, 2]) {
    const proto = createAsset(assetId, { lodForce: /** @type {0|1|2} */ (level) });
    geos.push(bakeMergedGeometry(proto));
    proto.traverse((obj) => {
      if (obj.isMesh) obj.geometry?.dispose?.();
    });
  }
  // Same ribbon shader at every grass LOD — far is fewer blades, not card "pictures"
  const grassWind = 0.18;
  const ribbonOpts = {
    color: 0xffffff,
    roughness: 0.8,
    metalness: 0,
    vertexColors: true,
    emissive: tint.clone().multiplyScalar(isGrass ? 0.1 : 0.1),
    emissiveIntensity: 0.16,
    detail: true,
    profile: isGrass ? 'grass' : 'default',
    detailStrength: isGrass ? 0.22 : 0.14,
    bumpStrength: isGrass ? 0.55 : 0.12,
    windBend: isGrass ? grassWind : 0
  };
  const material = foliageMaterial(ribbonOpts);
  // LOD0 grass: ~10% transparent so near blades feel less heavy
  const materialNear = isGrass
    ? foliageMaterial({
        ...ribbonOpts,
        transparent: true,
        opacity: 0.9,
        depthWrite: true
      })
    : null;
  return { geos, material, materialNear, materialFar: null, lodBias, scaleM, isGrass };
}

/**
 * ≤3 draw calls per species (near/mid/far InstancedMesh), LOD by camera distance.
 * @param {string} assetId
 * @param {{ x:number, z:number, yaw:number, scale:number, tiltX?:number, tiltZ?:number }[]} transforms
 * @param {{
 *   skipNear?: boolean,
 *   farOnly?: boolean,
 *   dualLod?: boolean,
 *   castShadow?: boolean,
 *   nearDist?: number,
 *   midDist?: number,
 *   heightAt?: (x:number, z:number) => number
 * }} [opts]
 */
/**
 * Wind lean amplitude by catalog category / id (radians per m·s⁻¹-ish).
 * @param {string} assetId
 * @param {{ category?: string, windResponse?: string } | undefined} spec
 */
function windStrengthFor(assetId, spec) {
  const wr = spec?.windResponse;
  // Keep gusts readable, but below rest-lean jitter so plants don't all tip alike
  if (wr === 'high' || assetId.includes('grass')) return 0.1;
  if (wr === 'low' || wr === 'rigid') return 0.05;
  if (spec?.category === 'fern') return 0.07;
  if (spec?.category === 'shrub') return 0.055;
  return 0.065;
}

export function createInstancedSpecies(assetId, transforms, opts = {}) {
  const castShadow = Boolean(opts.castShadow);
  const farOnly = Boolean(opts.farOnly);
  const skipNear = farOnly || Boolean(opts.skipNear);
  const dualLod = Boolean(opts.dualLod) && !farOnly;
  const spec = getSpec(assetId);
  const { geos, material, materialNear, materialFar, lodBias, isGrass } = bakeSpeciesLods(assetId);
  // Grass blade bend is vertex-shader tip-weighted; keep only a light whole-tuft lean
  const windAmp = opts.windStrength ?? (isGrass ? 0.045 : windStrengthFor(assetId, spec));
  const root = new THREE.Group();
  root.name = `inst:${assetId}`;
  root.userData.assetId = assetId;

  const n = transforms.length;
  /** @type {(THREE.InstancedMesh|null)[]} */
  const meshes = [];
  // Grass: keep ribbon LODs longer so card far-LOD doesn't form a bright wall mid-field
  const midDist =
    opts.nearDist ??
    Math.max(isGrass ? 14 : 9, VEG_LOD_DIST_M[1] * lodBias * (isGrass ? 1.15 : 1));
  const farDist =
    opts.midDist ??
    Math.max(isGrass ? 36 : 22, VEG_LOD_DIST_M[2] * lodBias * (isGrass ? 1.35 : 1));

  for (let level = 0; level < 3; level++) {
    if (farOnly && level !== 2) {
      meshes.push(null);
      continue;
    }
    if (skipNear && level === 0) {
      meshes.push(null);
      continue;
    }
    // Scenery dual LOD: near + far only (skip mid draw)
    if (dualLod && level === 1) {
      meshes.push(null);
      continue;
    }
    const geo = geos[level];
    if (!geo || n === 0) {
      meshes.push(null);
      continue;
    }
    const matForLevel =
      level === 2 && materialFar
        ? materialFar
        : level === 0 && materialNear
          ? materialNear
          : material;
    const mesh = new THREE.InstancedMesh(geo, matForLevel, n);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    // Instance matrices are dynamic — keep CPU frustum off; hide when count===0 instead
    mesh.frustumCulled = false;
    mesh.name = `lod${level}`;
    root.add(mesh);
    meshes.push(mesh);
  }

  const heightAt = typeof opts.heightAt === 'function' ? opts.heightAt : null;
  const yaws = transforms.map((t) => t.yaw);
  const scales = transforms.map((t) => t.scale);
  const tiltXs = transforms.map((t) => t.tiltX ?? 0);
  const tiltZs = transforms.map((t) => t.tiltZ ?? 0);
  // y holds tip-ish sample height for wind / LOD distance (updated in matrixAt)
  const positions = transforms.map((t) => {
    const y0 = heightAt ? heightAt(t.x, t.z) : 0;
    return new THREE.Vector3(t.x, y0 + 0.45, t.z);
  });
  const counts = [0, 0, 0];
  let frame = 0;
  const updateEvery = n > 20000 ? 4 : n > 6000 ? 2 : 1;
  /** @type {{ distance: number, range: number, thin: boolean } | null} */
  let focusPolicy = null;

  const _wind = new THREE.Vector3();
  const _euler = new THREE.Euler();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  const _m = new THREE.Matrix4();
  const _pos = new THREE.Vector3();

  function pickLevel(d) {
    let level;
    if (dualLod) {
      level = d < farDist * 0.62 ? 0 : 2;
    } else {
      level = d < midDist ? 0 : d < farDist ? 1 : 2;
    }
    if (focusPolicy) {
      const defocus = Math.abs(d - focusPolicy.distance);
      if (defocus > focusPolicy.range) level = 2;
    }
    if (meshes[level]) return level;
    for (const alt of dualLod ? [0, 2, 1] : [1, 0, 2]) {
      if (meshes[alt]) return alt;
    }
    return 0;
  }

  /**
   * DOF helper: force far LOD (and optional thinning) outside the focus band.
   * @param {{ distance: number, range: number, thin?: boolean } | null} policy
   */
  function setFocusPolicy(policy) {
    focusPolicy =
      policy && Number.isFinite(policy.distance)
        ? {
            distance: policy.distance,
            range: Math.max(1, policy.range ?? 8),
            thin: Boolean(policy.thin)
          }
        : null;
  }

  /**
   * Compose instance matrix with rest lean + area wind sampled at plant xz.
   * @param {number} i
   * @param {number} t
   * @param {null | ((x:number,y:number,z:number,t:number,out?:THREE.Vector3)=>THREE.Vector3)} sampleWind
   */
  function matrixAt(i, t, sampleWind) {
    const p = positions[i];
    const groundY = heightAt ? heightAt(p.x, p.z) : 0;
    let ax = tiltXs[i];
    let az = tiltZs[i];
    if (sampleWind && windAmp > 0) {
      // Pressure field is already cell-quantized → neighbors lean in unison
      sampleWind(p.x, groundY + 0.4, p.z, t, _wind);
      ax += THREE.MathUtils.clamp(_wind.z * windAmp, -0.72, 0.72);
      az += THREE.MathUtils.clamp(-_wind.x * windAmp, -0.72, 0.72);
    }
    // Soft clamp so rest lean + gust stay natural
    ax = THREE.MathUtils.clamp(ax, -0.85, 0.85);
    az = THREE.MathUtils.clamp(az, -0.85, 0.85);
    _euler.set(ax, yaws[i], az, 'YXZ');
    _q.setFromEuler(_euler);
    _s.set(scales[i], scales[i], scales[i]);
    _pos.set(p.x, groundY, p.z);
    _m.compose(_pos, _q, _s);
    p.y = groundY + 0.45;
    return _m;
  }

  function fillLevel(level, t = 0, sampleWind = null) {
    const mesh = meshes[level] || meshes[2] || meshes[1] || meshes[0];
    if (!mesh) return;
    for (let i = 0; i < n; i++) mesh.setMatrixAt(i, matrixAt(i, t, sampleWind));
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
    for (let L = 0; L < 3; L++) {
      if (meshes[L] && meshes[L] !== mesh) {
        meshes[L].count = 0;
        meshes[L].visible = false;
      }
    }
  }

  /**
   * @param {THREE.Camera} camera
   * @param {number} [t]
   * @param {null | ((x:number,y:number,z:number,t:number,out?:THREE.Vector3)=>THREE.Vector3)} [sampleWind]
   */
  function update(camera, t = 0, sampleWind = null) {
    frame += 1;
    if (updateEvery > 1 && frame % updateEvery !== 0) return;

    if (farOnly) {
      fillLevel(2, t, sampleWind);
      return;
    }

    counts[0] = counts[1] = counts[2] = 0;
    const cam = camera.position;
    const thin = Boolean(focusPolicy?.thin);
    const thinRange = focusPolicy ? focusPolicy.range * 2.2 : 0;
    for (let i = 0; i < n; i++) {
      const d = cam.distanceTo(positions[i]);
      if (thin && focusPolicy && Math.abs(d - focusPolicy.distance) > thinRange && (i & 1) === 1) {
        continue;
      }
      const level = pickLevel(d);
      const mesh = meshes[level];
      if (!mesh) continue;
      mesh.setMatrixAt(counts[level]++, matrixAt(i, t, sampleWind));
    }
    for (let level = 0; level < 3; level++) {
      const mesh = meshes[level];
      if (!mesh) continue;
      mesh.count = counts[level];
      mesh.visible = counts[level] > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  {
    const seed = farOnly ? 2 : meshes[0] ? 0 : meshes[1] ? 1 : 2;
    fillLevel(seed);
  }

  function dispose() {
    for (const mesh of meshes) {
      if (!mesh) continue;
      root.remove(mesh);
      mesh.geometry?.dispose?.();
      mesh.dispose?.();
    }
    material.dispose();
    materialNear?.dispose?.();
    materialFar?.dispose?.();
  }

  return {
    root,
    update,
    dispose,
    setFocusPolicy,
    count: n,
    assetId,
    midDist,
    farDist,
    windAmp
  };
}
