/**
 * EffectComposer replaces the default render target, so canvas MSAA is lost.
 * AA modes restore edges; optional Bokeh DOF pairs with cheap out-of-focus LOD.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';

/** @typedef {'off'|'fxaa'|'smaa'|'msaa2'|'msaa4'|'msaa4smaa'} AaMode */

export const AA_MODES = Object.freeze([
  { id: 'off', label: 'Off' },
  { id: 'fxaa', label: 'FXAA (cheap)' },
  { id: 'smaa', label: 'SMAA' },
  { id: 'msaa2', label: 'MSAA 2×' },
  { id: 'msaa4', label: 'MSAA 4×' },
  { id: 'msaa4smaa', label: 'MSAA 4× + SMAA' }
]);

const GODRAYS_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uSunPos: { value: new THREE.Vector2(0.5, 0.7) },
    uIntensity: { value: 0.35 },
    uDensity: { value: 0.92 },
    uWeight: { value: 0.35 },
    uDecay: { value: 0.94 },
    uExposure: { value: 0.35 },
    uEnabled: { value: 1 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uSunPos;
    uniform float uIntensity;
    uniform float uDensity;
    uniform float uWeight;
    uniform float uDecay;
    uniform float uExposure;
    uniform float uEnabled;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uEnabled < 0.5 || uIntensity < 0.001) {
        gl_FragColor = base;
        return;
      }
      vec2 delta = (vUv - uSunPos) * (1.0 / 12.0) * uDensity;
      vec2 uv = vUv;
      vec3 acc = vec3(0.0);
      float illum = 1.0;
      for (int i = 0; i < 12; i++) {
        uv -= delta;
        vec3 s = texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).rgb;
        float lum = dot(s, vec3(0.299, 0.587, 0.114));
        acc += s * step(0.55, lum) * illum * uWeight;
        illum *= uDecay;
      }
      vec3 shafts = acc * uExposure * uIntensity;
      gl_FragColor = vec4(base.rgb + shafts, base.a);
    }
  `
};

function samplesForMode(mode, maxSamples) {
  if (mode === 'msaa2') return Math.min(2, maxSamples);
  if (mode === 'msaa4' || mode === 'msaa4smaa') return Math.min(4, maxSamples);
  return 0;
}

/**
 * @param {{
 *   renderer: THREE.WebGLRenderer,
 *   scene: THREE.Scene,
 *   camera: THREE.Camera,
 *   getSunDir?: () => THREE.Vector3,
 *   getFocusPoint?: () => THREE.Vector3,
 *   onDofChange?: (state: { enabled: boolean, focus: number, range: number, thin: boolean }) => void
 * }} opts
 */
export function createPostFX(opts) {
  const { renderer, scene, camera } = opts;
  const size = new THREE.Vector2();
  renderer.getSize(size);
  const maxSamples = Math.max(0, renderer.capabilities?.maxSamples || 4);

  /** @type {AaMode} */
  let aaMode = 'msaa4smaa';
  let enabled = true;
  let bloomAmt = 1;
  let raysAmt = 1;
  let bloomBase = { strength: 0.22, radius: 0.55, threshold: 0.88 };
  let rayScaleBase = 1;
  let gradePass = null;
  let viewW = size.x;
  let viewH = size.y;

  let dofEnabled = false;
  let dofFocus = 14;
  let dofAperture = 0.00022;
  let dofMaxblur = 0.008;
  let dofRange = 12;
  let dofThin = true;

  const composerTarget = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
    type: THREE.HalfFloatType,
    samples: samplesForMode(aaMode, maxSamples),
    depthBuffer: true
  });
  composerTarget.texture.name = 'PostFX.rt';

  const composer = new EffectComposer(renderer, composerTarget);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.22, 0.55, 0.88);
  bloom.threshold = 0.88;
  bloom.strength = 0.22;
  bloom.radius = 0.55;
  composer.addPass(bloom);

  const godrays = new ShaderPass(GODRAYS_SHADER);
  composer.addPass(godrays);

  const bokeh = new BokehPass(scene, camera, {
    focus: dofFocus,
    aperture: dofAperture,
    maxblur: dofMaxblur
  });
  bokeh.enabled = false;
  composer.addPass(bokeh);

  const fxaa = new ShaderPass(FXAAShader);
  fxaa.enabled = false;
  composer.addPass(fxaa);

  const pr0 = renderer.getPixelRatio();
  const smaa = new SMAAPass(size.x * pr0, size.y * pr0);
  smaa.enabled = true;
  composer.addPass(smaa);

  const output = new OutputPass();
  composer.addPass(output);

  const _sun = new THREE.Vector3();
  const _ndc = new THREE.Vector3();
  const _focus = new THREE.Vector3();

  function syncAaPasses() {
    const useFxaa = aaMode === 'fxaa';
    const useSmaa = aaMode === 'smaa' || aaMode === 'msaa4smaa';
    fxaa.enabled = useFxaa;
    smaa.enabled = useSmaa;
  }

  function rebuildComposerTargets() {
    const samples = samplesForMode(aaMode, maxSamples);
    const pr = renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(viewW * pr));
    const h = Math.max(1, Math.floor(viewH * pr));
    composer.renderTarget1.dispose();
    composer.renderTarget2.dispose();
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples,
      depthBuffer: true
    });
    rt.texture.name = 'PostFX.rt1';
    composer.renderTarget1 = rt;
    composer.renderTarget2 = rt.clone();
    composer.renderTarget2.texture.name = 'PostFX.rt2';
    composer.writeBuffer = composer.renderTarget1;
    composer.readBuffer = composer.renderTarget2;
    composer.setSize(viewW, viewH);
  }

  function syncBloomFromLookBases() {
    bloom.strength = bloomBase.strength * bloomAmt;
    bloom.radius = bloomBase.radius;
    bloom.threshold = bloomBase.threshold;
    bloom.enabled = bloom.strength > 0.01;
  }

  function syncGradeTexel() {
    const texel = gradePass?.uniforms?.uTexel?.value;
    if (!texel) return;
    const pr = renderer.getPixelRatio();
    texel.set(1 / Math.max(1, viewW * pr), 1 / Math.max(1, viewH * pr));
  }

  function syncFxaaResolution() {
    const pr = renderer.getPixelRatio();
    fxaa.material.uniforms.resolution.value.set(1 / (viewW * pr), 1 / (viewH * pr));
  }

  function syncSunScreen() {
    const dir = opts.getSunDir?.();
    if (!dir || dir.y < -0.02) {
      godrays.uniforms.uEnabled.value = 0;
      return;
    }
    _sun.copy(dir).multiplyScalar(800).add(camera.position);
    _ndc.copy(_sun).project(camera);
    const onScreen = _ndc.z < 1 && Math.abs(_ndc.x) < 1.35 && Math.abs(_ndc.y) < 1.35;
    const lowSun = THREE.MathUtils.clamp(1.15 - Math.abs(dir.y) * 2.2, 0, 1);
    const vis = onScreen && dir.y > -0.02 ? lowSun * raysAmt : 0;
    godrays.uniforms.uEnabled.value = vis > 0.02 ? 1 : 0;
    godrays.uniforms.uIntensity.value = (0.22 + 0.55 * lowSun) * rayScaleBase * raysAmt;
    godrays.uniforms.uSunPos.value.set(_ndc.x * 0.5 + 0.5, _ndc.y * 0.5 + 0.5);
  }

  function syncFocusFromCamera() {
    if (!dofEnabled) return;
    const pt = opts.getFocusPoint?.();
    if (pt) {
      dofFocus = camera.position.distanceTo(pt);
      bokeh.uniforms.focus.value = dofFocus;
    }
  }

  function notifyDof() {
    opts.onDofChange?.({
      enabled: dofEnabled,
      focus: dofFocus,
      range: dofRange,
      thin: dofThin
    });
  }

  function applyDofState() {
    bokeh.enabled = dofEnabled;
    bokeh.uniforms.focus.value = dofFocus;
    bokeh.uniforms.aperture.value = dofAperture;
    bokeh.uniforms.maxblur.value = dofMaxblur;
    // Blur hides aliasing — drop MSAA while DOF is on (big fill/bandwidth save)
    if (dofEnabled && (aaMode === 'msaa2' || aaMode === 'msaa4' || aaMode === 'msaa4smaa')) {
      const prev = aaMode;
      // keep edge AA via SMAA/FXAA without MSAA samples
      aaMode = prev === 'msaa4smaa' || prev === 'msaa4' || prev === 'msaa2' ? 'smaa' : aaMode;
      rebuildComposerTargets();
      syncAaPasses();
      aaMode = prev; // remember preference; samples stay 0 while DOF on via samplesForMode override
    }
    notifyDof();
  }

  // While DOF is on, force 0 MSAA samples regardless of stored mode
  const _samplesForMode = samplesForMode;
  function activeSamples() {
    if (dofEnabled) return 0;
    return _samplesForMode(aaMode, maxSamples);
  }

  // Patch rebuild to use activeSamples
  const _rebuild = rebuildComposerTargets;
  function rebuildComposerTargetsDofAware() {
    const samples = activeSamples();
    const pr = renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(viewW * pr));
    const h = Math.max(1, Math.floor(viewH * pr));
    composer.renderTarget1.dispose();
    composer.renderTarget2.dispose();
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples,
      depthBuffer: true
    });
    rt.texture.name = 'PostFX.rt1';
    composer.renderTarget1 = rt;
    composer.renderTarget2 = rt.clone();
    composer.renderTarget2.texture.name = 'PostFX.rt2';
    composer.writeBuffer = composer.renderTarget1;
    composer.readBuffer = composer.renderTarget2;
    composer.setSize(viewW, viewH);
  }

  syncAaPasses();
  syncBloomFromLookBases();
  syncFxaaResolution();

  return {
    composer,
    bloom,
    godrays,
    bokeh,
    get enabled() {
      return enabled;
    },
    setEnabled(v) {
      enabled = Boolean(v);
    },
    get aaMode() {
      return aaMode;
    },
    /** @param {AaMode} mode */
    setAaMode(mode) {
      const next = AA_MODES.some((m) => m.id === mode) ? mode : 'smaa';
      if (next === aaMode) return;
      aaMode = /** @type {AaMode} */ (next);
      rebuildComposerTargetsDofAware();
      syncAaPasses();
      syncFxaaResolution();
      const pr = renderer.getPixelRatio();
      smaa.setSize(viewW * pr, viewH * pr);
    },
    get smaa() {
      return smaa.enabled;
    },
    setSmaa(v) {
      // Back-compat: map boolean to smaa / off around current MSAA
      if (v) {
        if (aaMode === 'off' || aaMode === 'fxaa') this.setAaMode('smaa');
        else if (aaMode === 'msaa4') this.setAaMode('msaa4smaa');
      } else {
        if (aaMode === 'smaa') this.setAaMode('off');
        else if (aaMode === 'msaa4smaa') this.setAaMode('msaa4');
        else if (aaMode === 'fxaa') this.setAaMode('off');
      }
    },
    get dof() {
      return dofEnabled;
    },
    setDof(v) {
      const on = Boolean(v);
      if (on === dofEnabled) return;
      dofEnabled = on;
      bokeh.enabled = on;
      rebuildComposerTargetsDofAware();
      syncAaPasses();
      notifyDof();
    },
    setDofFocus(m) {
      dofFocus = Math.max(0.5, m);
      bokeh.uniforms.focus.value = dofFocus;
      notifyDof();
    },
    setDofAperture(v) {
      dofAperture = Math.max(0, v);
      bokeh.uniforms.aperture.value = dofAperture;
    },
    setDofMaxBlur(v) {
      dofMaxblur = Math.max(0, v);
      bokeh.uniforms.maxblur.value = dofMaxblur;
    },
    setDofRange(m) {
      dofRange = Math.max(1, m);
      notifyDof();
    },
    setDofThin(v) {
      dofThin = Boolean(v);
      notifyDof();
    },
    getDofState() {
      return {
        enabled: dofEnabled,
        focus: dofFocus,
        aperture: dofAperture,
        maxblur: dofMaxblur,
        range: dofRange,
        thin: dofThin
      };
    },
    setBloom(amount) {
      bloomAmt = Math.max(0, amount);
      syncBloomFromLookBases();
    },
    setGodrays(amount) {
      raysAmt = Math.max(0, amount);
    },
    setLookBases(bloomDoc, rayScale) {
      bloomBase = {
        strength: bloomDoc.strength,
        radius: bloomDoc.radius,
        threshold: bloomDoc.threshold
      };
      rayScaleBase = rayScale;
      syncBloomFromLookBases();
    },
    installGrade(pass) {
      if (gradePass) throw new Error('grade pass already installed');
      const at = composer.passes.indexOf(bokeh);
      if (at < 0) throw new Error('Bokeh pass missing');
      gradePass = pass;
      composer.insertPass(pass, at);
      syncGradeTexel();
    },
    get grade() {
      return gradePass;
    },
    setSize(w, h) {
      viewW = w;
      viewH = h;
      composer.setSize(w, h);
      const pr = renderer.getPixelRatio();
      smaa.setSize(w * pr, h * pr);
      bloom.setSize(w, h);
      bokeh.setSize(w, h);
      syncFxaaResolution();
      syncGradeTexel();
    },
    render() {
      if (!enabled) {
        renderer.render(scene, camera);
        return;
      }
      syncBloomFromLookBases();
      syncSunScreen();
      syncFocusFromCamera();
      composer.render();
    }
  };
}
