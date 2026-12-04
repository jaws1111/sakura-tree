import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';

/**
 * Cascaded shadow maps for the directional key light.
 * Chains through existing `onBeforeCompile` hooks (bark / grass / terrain) so CSM
 * uniforms don't wipe material customizations.
 */
export function createCsmShadows({
  scene,
  camera,
  renderer = null,
  cascades = 3,
  shadowMapSize = 2048,
  maxFar = 160
} = {}) {
  const reversed = Boolean(renderer?.capabilities?.reversedDepthBuffer);
  // Classic three/addons CSM.js builds CSMFrustum with webGL clip Z (-1..1) and never
  // sets reversedDepth. After the first render, WebGLRenderer flips camera._reversedDepth
  // and rebuilds the projection matrix; any later updateFrustums() (setTreeBounds on GUI
  // rebuild) then unprojects the wrong near/far planes → cascade ortho sizes explode and
  // all lights snap to one point (shadows vanish for the whole scene). CSMShadowNode does
  // this correctly; mirror that here.
  if (reversed && camera && camera.reversedDepth !== true) {
    camera._reversedDepth = true;
    camera.updateProjectionMatrix();
  }
  const csm = new CSM({
    camera,
    parent: scene,
    cascades,
    maxFar,
    mode: 'practical',
    shadowMapSize,
    // Reversed-Z flips bias polarity. Keep tiny — large positive bias peter-pans the trunk off the ground.
    shadowBias: reversed ? 0.00005 : -0.00015,
    lightDirection: new THREE.Vector3(0.4, -0.85, 0.3).normalize(),
    lightIntensity: 1.35,
    lightNear: 0.5,
    lightFar: 4000,
    lightMargin: 28
  });
  csm.fade = true;
  if (reversed) {
    csm.mainFrustum.zNear = 1;
    csm.mainFrustum.zFar = 0;
    csm.updateFrustums();
  }

  /** Proxy used by Atmosphere as if it were a single DirectionalLight. */
  const sunProxy = {
    isDirectionalLight: true,
    castShadow: true,
    color: new THREE.Color(0xfff2f8),
    intensity: 1.35,
    position: csm.lights[0].position,
    target: csm.lights[0].target,
    shadow: csm.lights[0].shadow,
    get lights() {
      return csm.lights;
    }
  };

  function syncLights() {
    for (let i = 0; i < csm.lights.length; i++) {
      const light = csm.lights[i];
      light.color.copy(sunProxy.color);
      light.intensity = sunProxy.intensity;
      light.castShadow = sunProxy.castShadow;
      // Reversed-Z: tiny positive bias. normalBias must stay small for thin blossom/twig casters.
      light.shadow.bias = csm.shadowBias;
      light.shadow.normalBias = i === 0 ? 0.0008 : i === 1 ? 0.0025 : 0.006;
      light.shadow.radius = i === 0 ? 1.0 : 1.5;
      light.layers.enable(1);
      light.shadow.camera.layers.enable(1);
    }
  }
  syncLights();

  /**
   * Register a material for CSM cascade selection without clobbering prior compiles.
   * @param {THREE.Material} material
   */
  function setupMaterial(material) {
    if (!material || material.userData?.csmBound) return;
    // Custom ShaderMaterials that sample shadows themselves must not get CSM chunk swaps
    if (material.isShaderMaterial && !material.isMeshStandardMaterial) return;
    if (!(material.isMeshStandardMaterial || material.isMeshPhysicalMaterial)) return;
    const prior = material.onBeforeCompile?.bind(material);
    csm.setupMaterial(material);
    const csmCompile = material.onBeforeCompile?.bind(material);
    material.onBeforeCompile = (shader, rendererArg) => {
      prior?.(shader, rendererArg);
      csmCompile?.(shader, rendererArg);
    };
    // Bust customProgramCacheKey caches that ignore defines
    const prevKey = material.customProgramCacheKey?.bind(material);
    material.customProgramCacheKey = () =>
      `${prevKey?.() ?? material.type}-csm${csm.cascades}${reversed ? 'rz' : ''}`;
    material.userData.csmBound = true;
    material.needsUpdate = true;
  }

  /**
   * Drop a material from the CSM uniform map before disposing it.
   * Stale entries after tree rebuild make _updateUniforms touch dead materials and
   * cascade receives go black / shadow maps stop looking correct.
   * @param {THREE.Material|THREE.Material[]|null|undefined} material
   */
  function unregisterMaterial(material) {
    const list = Array.isArray(material) ? material : [material];
    for (const mat of list) {
      if (!mat) continue;
      csm.shaders.delete(mat);
      if (mat.defines) {
        delete mat.defines.USE_CSM;
        delete mat.defines.CSM_CASCADES;
        delete mat.defines.CSM_FADE;
      }
      if (mat.userData) mat.userData.csmBound = false;
    }
  }

  /** Bind every MeshStandard/Physical material under `root` for CSM cascade selection. */
  function bindObject(root) {
    if (!root) return;
    root.traverse((o) => {
      if (!o.isMesh && !o.isInstancedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of mats) setupMaterial(mat);
    });
  }

  /** Remove CSM entries whose materials are no longer referenced by any mesh in `root`. */
  function prune(root) {
    if (!root || !csm.shaders?.size) return;
    const live = new Set();
    root.traverse((o) => {
      if (!o.isMesh && !o.isInstancedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of mats) if (mat) live.add(mat);
    });
    for (const mat of [...csm.shaders.keys()]) {
      if (!live.has(mat)) unregisterMaterial(mat);
    }
  }

  function setLightDirectionFromSunDir(sunDir) {
    csm.lightDirection.set(-sunDir.x, -sunDir.y, -sunDir.z).normalize();
  }

  function update() {
    syncLights();
    // Keep every cascade light casting — Atmosphere only drives color/intensity via sunProxy
    sunProxy.castShadow = true;
    csm.update();
  }

  function updateFrustumsSafe() {
    if (reversed) {
      // Keep in sync if anything recreates cascade frustums / projection flips mid-session
      if (camera && camera.reversedDepth !== true) {
        camera._reversedDepth = true;
        camera.updateProjectionMatrix();
      }
      csm.mainFrustum.zNear = 1;
      csm.mainFrustum.zFar = 0;
    }
    csm.updateFrustums();
  }

  function setTreeBounds(heightM, crownRadiusM) {
    const near = Math.max(36, heightM * 2.8 + crownRadiusM * 2);
    csm.maxFar = Math.max(near * 1.6, 90);
    csm.lightMargin = Math.max(18, heightM * 2.0);
    updateFrustumsSafe();
  }

  function dispose() {
    csm.dispose();
    csm.remove();
  }

  return {
    csm,
    sunProxy,
    setupMaterial,
    unregisterMaterial,
    bindObject,
    prune,
    setLightDirectionFromSunDir,
    update,
    setTreeBounds,
    dispose,
    get enabled() {
      return true;
    },
    get cascades() {
      return csm.cascades;
    }
  };
}
