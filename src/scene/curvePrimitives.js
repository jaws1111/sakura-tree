import * as THREE from 'three';
import { samplePath, buildRibbonGeometry, buildHorizontalWaterGeometry } from './bezier.js';
import { ATMOS_U } from '../env/sceneUniforms.js';
import { GLSL_NOISE, GLSL_BUMP } from '../env/glslCommon.js';
import { getGroundTextures } from '../env/groundTextures.js';
import { getRiverWaterLevel } from '../env/terrain.js';

const PATH_FRAG_PARS = /* glsl */ `
uniform sampler2D uTexGravel;
uniform sampler2D uTexSoil;
uniform sampler2D uTexGrass;
uniform sampler2D uTexDry;
uniform sampler2D uTexMoss;
uniform sampler2D uTexRock;
uniform float uStoneMode;
uniform vec3 uHazeColor;
uniform vec3 uHazeSunColor;
uniform vec3 uSunDir;
uniform float uHazeDensity;
uniform float uHazeK;
varying vec2 vPathUv;
varying vec2 vArcUv;
varying vec3 vWPos;
float skPathH = 0.5;
float skPathRough = 0.94;
${GLSL_NOISE}
${GLSL_BUMP}
vec4 skPathTex(sampler2D t, vec2 p, float s) {
  vec4 a = texture2D(t, p * s);
  vec4 b = texture2D(t, mat2(0.8, 0.6, -0.6, 0.8) * p * s * 0.41 + 0.31);
  return mix(a, b, 0.45);
}
`;

const PATH_COLOR_BLOCK = /* glsl */ `
{
  vec2 xz = vWPos.xz;
  float edge = abs(vPathUv.x - 0.5) * 2.0;

  // Multi-scale organic edge meander so path borders never look ruler-straight
  float meander = (sk_fbm2_3(xz * 1.15 + 4.3) - 0.5) * 0.24 + (sk_noise2(xz * 4.6 - 1.9) - 0.5) * 0.10;
  float e = clamp(edge + meander, 0.0, 1.25);

  vec4 tGrav = skPathTex(uTexGravel, xz, 2.35);
  vec4 tRock = skPathTex(uTexRock, xz, 1.15);
  vec4 tSoil = skPathTex(uTexSoil, xz, 1.75);
  vec4 tGrass = skPathTex(uTexGrass, xz, 0.92);
  vec4 tDry = skPathTex(uTexDry, xz, 0.85);
  vec4 tMoss = skPathTex(uTexMoss, xz, 2.15);

  // Stony path mixes crushed granite with darker compacted stone grit
  vec4 centerTex = mix(tGrav, mix(tGrav, tRock, 0.48), uStoneMode);
  // Subtle footpath compaction along the inner walk line
  float wear = 1.0 - 0.08 * exp(-pow(edge / 0.34, 2.0));
  centerTex.rgb *= wear;

  float mossPatch = smoothstep(0.42, 0.78, 0.5 + 0.5 * sk_fbm2_3(xz * 0.65 + 11.0));
  float dryPatch = smoothstep(0.48, 0.82, 0.5 + 0.5 * sk_fbm2_3(xz * 0.22 - 7.0));
  vec4 surroundTurf = mix(tGrass, tDry, dryPatch * 0.45);

  // Zone weights from center (0) -> gravel core -> loam/moss shoulder -> surrounding meadow (1)
  float wCore = 1.0 - smoothstep(0.36, 0.68, e);
  float wSoil = smoothstep(0.28, 0.56, e) * (1.0 - smoothstep(0.68, 0.94, e));
  float wMoss = smoothstep(0.44, 0.68, e) * (1.0 - smoothstep(0.78, 0.98, e)) * (0.35 + 0.65 * mossPatch);
  float wTurf = smoothstep(0.54, 0.84, e);

  // Height-aware splatting: proud pebbles poke into soil and grass tufts interleave at the verge
  wCore *= 0.32 + centerTex.a * 1.15;
  wSoil *= 0.32 + tSoil.a * 0.95;
  wMoss *= 0.28 + tMoss.a * 1.20;
  wTurf *= 0.30 + surroundTurf.a * 1.05;

  float wSum = wCore + wSoil + wMoss + wTurf + 1e-4;
  vec3 alb = (centerTex.rgb * wCore + tSoil.rgb * wSoil + tMoss.rgb * wMoss + surroundTurf.rgb * wTurf) / wSum;
  skPathH = (centerTex.a * wCore + tSoil.a * wSoil + tMoss.a * wMoss * 1.2 + surroundTurf.a * wTurf) / wSum;
  skPathRough = (0.89 * wCore + 0.96 * wSoil + 0.99 * wMoss + 0.94 * wTurf) / wSum;

  // Feather outer skirt smoothly into the terrain below with pebble-height modulation
  float alpha = 1.0 - smoothstep(0.64, 0.98, e - (skPathH - 0.45) * 0.16);
  if (alpha < 0.01) discard;

  diffuseColor.rgb = alb;
  diffuseColor.a *= alpha;
}
`;

const PATH_HAZE_BLOCK = /* glsl */ `
{
  vec3 toP = vWPos - cameraPosition;
  float dist = length(toP);
  vec3 vdir = toP / max(dist, 1e-3);
  float yAvg = max(0.5 * (vWPos.y + cameraPosition.y), 0.0);
  float hAtt = exp(-yAvg * uHazeK);
  float amt = 1.0 - exp(-uHazeDensity * dist * (0.22 + 0.78 * hAtt));
  float sunAmt = pow(max(dot(vdir, uSunDir), 0.0), 6.0);
  vec3 hc = mix(uHazeColor, uHazeSunColor, sunAmt * 0.85);
  outgoingLight = mix(outgoingLight, hc, clamp(amt, 0.0, 1.0));
}
`;

function createBlendedPathMaterial(type, csm) {
  const tex = getGroundTextures();
  const isStone = type === 'stonyPath' ? 1 : 0;
  const uniforms = {
    uTexGravel: { value: tex.gravel },
    uTexSoil: { value: tex.soil },
    uTexGrass: { value: tex.grass },
    uTexDry: { value: tex.dry },
    uTexMoss: { value: tex.moss },
    uTexRock: { value: tex.rock },
    uStoneMode: { value: isStone },
    uHazeColor: ATMOS_U.uHazeColor,
    uHazeSunColor: ATMOS_U.uHazeSunColor,
    uSunDir: ATMOS_U.uSunDir,
    uHazeDensity: ATMOS_U.uHazeDensity,
    uHazeK: ATMOS_U.uHazeK
  };

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.01,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    fog: false
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 aArcUv;\nvarying vec2 vPathUv;\nvarying vec2 vArcUv;\nvarying vec3 vWPos;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPathUv = uv;
        vArcUv = aArcUv;
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PATH_FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PATH_COLOR_BLOCK}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = skPathRough;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = sk_perturbNormal(-vViewPosition, normal, vec2(dFdx(skPathH), dFdy(skPathH)) * 0.52, faceDirection);`
      )
      .replace('#include <opaque_fragment>', `${PATH_HAZE_BLOCK}\n#include <opaque_fragment>`);
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => `sakura-blended-path-v2-${isStone}`;
  if (csm) csm.setupMaterial?.(mat);
  return mat;
}

const BANK_FRAG_PARS = /* glsl */ `
uniform sampler2D uTexGravel;
uniform sampler2D uTexRock;
uniform sampler2D uTexSoil;
uniform sampler2D uTexMoss;
uniform sampler2D uTexGrass;
uniform float uWaterLevel;
uniform vec3 uHazeColor;
uniform vec3 uHazeSunColor;
uniform vec3 uSunDir;
uniform float uHazeDensity;
uniform float uHazeK;
varying vec2 vBankUv;
varying vec3 vWPos;
float skBankH = 0.5;
float skBankRough = 0.9;
${GLSL_NOISE}
${GLSL_BUMP}
vec4 skBankTex(sampler2D t, vec2 p, float s) {
  vec4 a = texture2D(t, p * s);
  vec4 b = texture2D(t, mat2(0.8, 0.6, -0.6, 0.8) * p * s * 0.39 + 0.27);
  return mix(a, b, 0.45);
}
`;

const BANK_COLOR_BLOCK = /* glsl */ `
{
  vec2 xz = vWPos.xz;
  float edge = abs(vBankUv.x - 0.5) * 2.0;
  float warp = (sk_fbm2_3(xz * 0.95 + 2.7) - 0.5) * 0.18;
  float e = clamp(edge + warp, 0.0, 1.2);

  vec4 tGrav = skBankTex(uTexGravel, xz, 2.1);
  vec4 tRock = skBankTex(uTexRock, xz, 1.25);
  vec4 tSoil = skBankTex(uTexSoil, xz, 1.65);
  vec4 tMoss = skBankTex(uTexMoss, xz, 2.1);
  vec4 tGrass = skBankTex(uTexGrass, xz, 0.9);

  float aboveWater = vWPos.y - uWaterLevel;
  float submerged = 1.0 - smoothstep(-0.04, 0.10, aboveWater);
  float wetBand = 1.0 - smoothstep(-0.02, 0.24, aboveWater);
  float mossSuit = smoothstep(0.05, 0.26, aboveWater) * (1.0 - smoothstep(0.58, 0.92, e));

  vec4 bedCobble = mix(tGrav, tRock, 0.55);
  vec4 bankEarth = mix(tSoil, tMoss, clamp(mossSuit * 0.85, 0.0, 1.0));
  bankEarth = mix(bankEarth, tGrass, smoothstep(0.62, 0.92, e));

  vec4 surf = mix(bankEarth, bedCobble, submerged);
  // Wet capillary darkening along the waterline and submerged stones
  surf.rgb *= mix(1.0, 0.56, wetBand);
  skBankH = surf.a;
  skBankRough = mix(0.93, 0.32, wetBand);

  float alpha = 1.0 - smoothstep(0.72, 0.99, e);
  if (alpha < 0.01) discard;
  diffuseColor.rgb = surf.rgb;
  diffuseColor.a *= alpha;
}
`;

function createRiverBankMaterial(csm) {
  const tex = getGroundTextures();
  const uniforms = {
    uTexGravel: { value: tex.gravel },
    uTexRock: { value: tex.rock },
    uTexSoil: { value: tex.soil },
    uTexMoss: { value: tex.moss },
    uTexGrass: { value: tex.grass },
    uWaterLevel: { value: getRiverWaterLevel() },
    uHazeColor: ATMOS_U.uHazeColor,
    uHazeSunColor: ATMOS_U.uHazeSunColor,
    uSunDir: ATMOS_U.uSunDir,
    uHazeDensity: ATMOS_U.uHazeDensity,
    uHazeK: ATMOS_U.uHazeK
  };

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.02,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    fog: false
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBankUv;\nvarying vec3 vWPos;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBankUv = uv;
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BANK_FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${BANK_COLOR_BLOCK}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = skBankRough;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = sk_perturbNormal(-vViewPosition, normal, vec2(dFdx(skBankH), dFdy(skBankH)) * 0.55, faceDirection);`
      )
      .replace('#include <opaque_fragment>', `${PATH_HAZE_BLOCK}\n#include <opaque_fragment>`);
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => 'sakura-river-bank-v2';
  mat.userData.uniforms = uniforms;
  if (csm) csm.setupMaterial?.(mat);
  return mat;
}

const WATER_VERT = /* glsl */ `
attribute vec4 aWaterData;
varying vec2 vUv;
varying vec3 vWorld;
varying vec4 vWaterData;
void main() {
  vUv = uv;
  vWaterData = aWaterData;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/**
 * Hydraulically grounded horizontal stream shader:
 *  - Two-phase flow map advection (variance-preserving crossfade, zero UV stretching)
 *  - Multi-scale normal slopes + wind cat's-paws
 *  - Refracted cobble bed + projected sunlight caustics
 *  - Per-channel Beer-Lambert exponential absorption + volume scattering
 *  - Schlick Fresnel reflection (sky gradient + canopy bounce + crisp sun specular)
 *  - Carried lacy foam along shallow banks, riffles, and stones
 */
const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSunLight;
uniform vec3 uSunDir;
uniform vec3 uHazeColor;
uniform vec3 uHazeSunColor;
uniform float uHazeDensity;
uniform float uHazeK;
uniform sampler2D uTexGravel;
uniform sampler2D uTexRock;
uniform float uRipple;
uniform float uFoamAmt;
uniform float uClarity;

varying vec2 vUv;
varying vec3 vWorld;
varying vec4 vWaterData;
${GLSL_NOISE}

vec3 sampleRippleField(vec2 p) {
  float eps = 0.07;
  float h0 = sk_fbm2_3(p);
  float hx = sk_fbm2_3(p + vec2(eps, 0.0));
  float hz = sk_fbm2_3(p + vec2(0.0, eps));
  vec2 slope = vec2(hx - h0, hz - h0) / eps;
  // Lacy cellular foam web from intersecting wave crests
  float crest = smoothstep(0.46, 0.78, h0) * smoothstep(0.42, 0.76, sk_noise2(p * 2.3 + 5.7));
  return vec3(slope, crest);
}

void main() {
  vec2 flowDir = normalize(vWaterData.xy + vec2(1e-5, 0.0));
  float speed = clamp(vWaterData.z, 0.12, 2.4);
  float rawDepth = max(vWaterData.w, 0.0);

  // Subtle shoreline organic micro-variation while keeping water surface strictly horizontal
  float shoreJitter = (sk_noise2(vWorld.xz * 2.8) - 0.5) * 0.025;
  float depth = max(0.0, rawDepth + shoreJitter);
  if (depth <= 0.002) discard;

  // Two-phase flow-map clock with spatial noise offset to eliminate global pulsing
  float cycleT = 1.65;
  float phaseOff = sk_noise2(vWorld.xz * 0.42 + 13.7);
  float p0 = fract(uTime / cycleT + phaseOff);
  float p1 = fract(uTime / cycleT + phaseOff + 0.5);
  float w0 = 1.0 - abs(1.0 - 2.0 * p0);
  float w1 = 1.0 - w0;
  float invVar = inversesqrt(max(w0 * w0 + w1 * w1, 0.25));

  vec2 vel = flowDir * speed * 0.72;
  vec2 uv0A = (vWorld.xz - vel * p0 * cycleT) * 1.15 + vec2(17.3, 9.1);
  vec2 uv1A = (vWorld.xz - vel * p1 * cycleT) * 1.15 + vec2(41.7, 28.4);
  vec3 rA0 = sampleRippleField(uv0A);
  vec3 rA1 = sampleRippleField(uv1A);

  vec2 uv0B = (vWorld.xz - vel * p0 * cycleT) * 2.85 + vec2(7.9, 53.2);
  vec2 uv1B = (vWorld.xz - vel * p1 * cycleT) * 2.85 + vec2(63.1, 19.8);
  vec3 rB0 = sampleRippleField(uv0B);
  vec3 rB1 = sampleRippleField(uv1B);

  vec2 slopeA = (rA0.xy * w0 + rA1.xy * w1) * invVar;
  vec2 slopeB = (rB0.xy * w0 + rB1.xy * w1) * invVar;
  float foamPat = 0.58 * (rA0.z * w0 + rA1.z * w1) + 0.42 * (rB0.z * w0 + rB1.z * w1);

  // Drifting wind cat's-paws across calm pools
  float catsPaw = smoothstep(0.45, 0.78, 0.5 + 0.5 * sk_fbm2_3(vWorld.xz * 0.18 + vec2(uTime * 0.06, -uTime * 0.04)));
  vec2 windSlope = sampleRippleField(vWorld.xz * 4.2 + vec2(uTime * 0.32, uTime * 0.18)).xy * catsPaw * 0.35;

  float shallowTurb = 1.0 - smoothstep(0.03, 0.22, depth);
  float amp = uRipple * (0.045 + 0.36 * min(speed, 2.2) + 0.28 * shallowTurb);
  vec2 totalSlope = (slopeA * 0.65 + slopeB * 0.45) * amp + windSlope * uRipple;
  vec3 N = normalize(vec3(-totalSlope.x, 1.0, -totalSlope.y));

  vec3 toCam = cameraPosition - vWorld;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);

  // Refracted ray into the stream bed
  vec3 refr = refract(-V, N, 1.0 / 1.333);
  float pathLen = depth / max(-refr.y, 0.24);
  vec2 bedXZ = vWorld.xz + N.xz * min(depth * 0.48, 0.32);

  vec3 gBed = texture2D(uTexGravel, bedXZ * 0.72).rgb;
  vec3 rBed = texture2D(uTexRock, bedXZ * 0.38 + 0.23).rgb;
  vec3 bedAlb = mix(gBed, rBed, 0.46) * 0.52;

  // Projected sunlight caustics dancing on submerged pebbles
  vec2 sunShift = uSunDir.xz / max(uSunDir.y + 0.35, 0.25);
  vec2 caustXZ = bedXZ - sunShift * depth * 0.55;
  float c0 = sampleRippleField((caustXZ - vel * p0 * cycleT) * 2.2 + 3.1).z;
  float c1 = sampleRippleField((caustXZ - vel * p1 * cycleT) * 2.2 + 21.4).z;
  float caustics = pow(clamp((c0 * w0 + c1 * w1) * 1.45, 0.0, 1.0), 1.7) * smoothstep(0.02, 0.16, depth);
  float sunVis = clamp(uSunDir.y * 2.2, 0.0, 1.0);
  vec3 bedLit = bedAlb * (vec3(0.32, 0.38, 0.44) + uSunLight * (0.65 + 1.35 * caustics * sunVis));

  // Per-channel Beer-Lambert absorption (red attenuates fastest -> crystal emerald-jade pools)
  vec3 sigma = vec3(0.58, 0.19, 0.13) / max(uClarity, 0.25);
  vec3 transmittance = exp(-sigma * pathLen * 2.35);
  vec3 scatterCol = mix(uShallow, uDeep, smoothstep(0.12, 0.85, pathLen)) * (0.42 + 0.58 * uSunLight);
  vec3 underwater = bedLit * transmittance + scatterCol * (1.0 - transmittance);

  // Schlick Fresnel reflection (F0 = 0.02 for water)
  float NoV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

  vec3 R = reflect(-V, N);
  float skyGrad = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 zenithSky = mix(uHazeColor * 0.88, vec3(0.36, 0.56, 0.82) * (0.35 + 0.65 * length(uSunLight) * 0.58), 0.55);
  vec3 skyRefl = mix(uHazeColor, zenithSky, pow(skyGrad, 0.75));
  // Subtle reflected sakura-blossom & foliage warmth near the hero grove
  float groveProx = 1.0 - smoothstep(6.0, 26.0, length(vWorld.xz));
  vec3 canopyRefl = mix(vec3(0.16, 0.24, 0.14), vec3(0.68, 0.50, 0.56), 0.55) * (0.35 + 0.45 * uSunLight);
  skyRefl = mix(skyRefl, canopyRefl, groveProx * 0.28 * (1.0 - smoothstep(0.05, 0.55, R.y)));

  // Crisp solar specular highlight
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 220.0) * 2.6 + pow(max(dot(N, H), 0.0), 28.0) * 0.14;
  vec3 sunGlint = uSunLight * spec * sunVis;

  vec3 waterCol = mix(underwater, skyRefl, clamp(fresnel, 0.0, 0.94)) + sunGlint;

  // Carried bank & riffle foam
  float riffleFoam = smoothstep(1.05, 1.85, speed) * 0.55;
  float shoreFoam = (1.0 - smoothstep(0.015, 0.11, depth)) * 0.68;
  float foamDrive = clamp((riffleFoam + shoreFoam) * uFoamAmt, 0.0, 0.95);
  float foamMask = smoothstep(1.02 - foamDrive, 1.28 - foamDrive, foamPat + shoreFoam * 0.42);
  vec3 foamColor = mix(vec3(0.84, 0.89, 0.92), vec3(0.98, 0.97, 0.96) * max(uSunLight, vec3(0.45)), 0.65);
  waterCol = mix(waterCol, foamColor, foamMask * 0.82);

  // Atmospheric valley haze
  float yAvg = max(0.5 * (vWorld.y + cameraPosition.y), 0.0);
  float hAtt = exp(-yAvg * uHazeK);
  float hazeAmt = 1.0 - exp(-uHazeDensity * camDist * (0.22 + 0.78 * hAtt));
  float sunHaze = pow(max(dot(-V, L), 0.0), 6.0);
  vec3 hc = mix(uHazeColor, uHazeSunColor, sunHaze * 0.85);
  waterCol = mix(waterCol, hc, clamp(hazeAmt, 0.0, 1.0));

  // Feather-soft meniscus right at zero-depth shoreline; fully opaque optical body away from shore
  float shoreAlpha = smoothstep(0.0, 0.042, depth);
  float bodyAlpha = clamp(0.86 + 0.14 * fresnel + foamMask * 0.2, 0.0, 0.99);
  gl_FragColor = vec4(waterCol, shoreAlpha * bodyAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function buildBankLinerPoints(samples, halfW) {
  if (samples.length < 2) return samples;
  const n = samples.length;
  const fStart = new THREE.Vector3().subVectors(samples[1], samples[0]).setY(0).normalize();
  const fEnd = new THREE.Vector3().subVectors(samples[n - 1], samples[n - 2]).setY(0).normalize();
  const ext = halfW * 0.92;
  return [
    new THREE.Vector3(samples[0].x - fStart.x * ext, 0, samples[0].z - fStart.z * ext),
    ...samples,
    new THREE.Vector3(samples[n - 1].x + fEnd.x * ext, 0, samples[n - 1].z + fEnd.z * ext)
  ];
}

/**
 * @param {'river'|'gravelPath'|'stonyPath'} type
 * @param {object} def
 * @param {(x:number,z:number)=>number} heightFn
 * @param {{ csm?: object }} [opts]
 */
export function createCurvePrimitive(type, def, heightFn, opts = {}) {
  const points = def.points || [];
  const width = def.width ?? (type === 'river' ? 3.8 : type === 'gravelPath' ? 1.7 : 1.0);
  const sampleCount = def.samples ?? (type === 'river' ? 112 : 72);
  const samples = samplePath(points, sampleCount);
  const halfW = width * 0.5;

  const group = new THREE.Group();
  group.name = `curve:${def.id || type}`;
  group.userData.sceneKind = 'curve';
  group.userData.curveType = type;
  group.userData.curveId = def.id;

  let mat;
  let mesh;
  let channelMesh = null;
  let channelMat = null;
  let decorGroup = new THREE.Group();
  decorGroup.name = `${def.id || type}:decor`;

  if (type === 'river') {
    const tex = getGroundTextures();
    const waterY = getRiverWaterLevel();

    channelMat = createRiverBankMaterial(opts.csm);
    const linerSamples = buildBankLinerPoints(samples, halfW);
    const channelGeo = buildRibbonGeometry(linerSamples, halfW * 1.62, heightFn, {
      crossSegs: 14,
      yOffset: 0.006
    });
    channelMesh = new THREE.Mesh(channelGeo, channelMat);
    channelMesh.name = `${def.id || 'river'}:channel`;
    channelMesh.receiveShadow = true;
    channelMesh.castShadow = false;
    channelMesh.renderOrder = 1;
    group.add(channelMesh);

    const waterGeo = buildHorizontalWaterGeometry(samples, halfW * 1.05, waterY, heightFn, {
      crossSegs: 10
    });
    mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: ATMOS_U.uTime,
        uDeep: { value: new THREE.Color(0x113d4a) },
        uShallow: { value: new THREE.Color(0x3a7f80) },
        uSunLight: ATMOS_U.uSunLight,
        uSunDir: ATMOS_U.uSunDir,
        uHazeColor: ATMOS_U.uHazeColor,
        uHazeSunColor: ATMOS_U.uHazeSunColor,
        uHazeDensity: ATMOS_U.uHazeDensity,
        uHazeK: ATMOS_U.uHazeK,
        uTexGravel: { value: tex.gravel },
        uTexRock: { value: tex.rock },
        uRipple: { value: 1.0 },
        uFoamAmt: { value: 1.0 },
        uClarity: { value: 1.35 }
      },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    mesh = new THREE.Mesh(waterGeo, mat);
    mesh.renderOrder = 2;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else {
    mat = createBlendedPathMaterial(type, opts.csm);
    const pathGeo = buildRibbonGeometry(samples, halfW * 1.34, heightFn, {
      crossSegs: 8,
      yOffset: 0.013
    });
    mesh = new THREE.Mesh(pathGeo, mat);
    mesh.renderOrder = 1;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
  }

  mesh.name = def.id || type;
  mesh.userData.sceneKind = 'curve';
  mesh.userData.curveType = type;
  mesh.userData.curveId = def.id;
  mesh.userData.points = points.map((p) => (Array.isArray(p) ? [...p] : [p.x, p.z]));
  mesh.userData.width = width;
  group.add(decorGroup);

  let stoneGeo = null;
  let stoneMat = null;
  if (type === 'stonyPath') {
    stoneGeo = new THREE.CylinderGeometry(0.31, 0.36, 0.055, 8);
    stoneMat = new THREE.MeshStandardMaterial({ color: 0x827d75, roughness: 0.9, metalness: 0.02 });
    if (opts.csm) opts.csm.setupMaterial?.(stoneMat);
  } else if (type === 'river') {
    stoneGeo = new THREE.DodecahedronGeometry(0.28, 1);
    stoneMat = new THREE.MeshStandardMaterial({ color: 0x625e59, roughness: 0.88, metalness: 0.03 });
    if (opts.csm) opts.csm.setupMaterial?.(stoneMat);
  }

  function populateDecor(samp, w, hf) {
    while (decorGroup.children.length) decorGroup.remove(decorGroup.children[0]);
    const hw = w * 0.5;
    if (type === 'stonyPath' && samp.length > 2 && stoneGeo) {
      const step = Math.max(1, Math.floor(samp.length / 15));
      for (let i = 0; i < samp.length; i += step) {
        const p = samp[i];
        const s = new THREE.Mesh(stoneGeo, stoneMat);
        const lat = ((i * 7) % 3 - 1) * 0.06;
        s.position.set(p.x + lat, hf(p.x + lat, p.z) + 0.028, p.z);
        s.rotation.y = i * 0.43;
        s.scale.set(0.92 + (i % 3) * 0.1, 1, 0.88 + ((i + 1) % 3) * 0.1);
        s.receiveShadow = true;
        s.castShadow = false;
        decorGroup.add(s);
      }
    } else if (type === 'river' && samp.length > 4 && stoneGeo) {
      for (let i = 3; i < samp.length - 3; i += 4) {
        const p = samp[i];
        const q = samp[i + 1] || p;
        const fx = q.x - p.x;
        const fz = q.z - p.z;
        const len = Math.hypot(fx, fz) || 1;
        const rx = (-fz / len) * (hw * 1.03);
        const rz = (fx / len) * (hw * 1.03);
        for (const side of [-1, 1]) {
          if ((i + (side > 0 ? 1 : 0)) % 2 === 0) continue;
          const x = p.x + rx * side;
          const z = p.z + rz * side;
          const r = new THREE.Mesh(stoneGeo, stoneMat);
          r.position.set(x, hf(x, z) + 0.04, z);
          r.scale.set(0.75 + (i % 3) * 0.18, 0.42, 0.85 + ((i + 2) % 3) * 0.14);
          r.rotation.set(0.16, i * 0.62, 0.09);
          r.castShadow = false;
          r.receiveShadow = true;
          decorGroup.add(r);
        }
      }
    }
  }

  populateDecor(samples, width, heightFn);

  return {
    group,
    mesh,
    channelMesh,
    samples,
    type,
    id: def.id,
    points: mesh.userData.points,
    width,
    get waterLevel() {
      return type === 'river' ? getRiverWaterLevel() : null;
    },
    sampleSamples(newPoints) {
      return samplePath(newPoints || this.points, sampleCount);
    },
    rebuild(newPoints, newWidth, hf) {
      const fn = hf || heightFn;
      const pts = newPoints || this.points;
      const w = newWidth ?? this.width;
      this.points = pts.map((p) => [...p]);
      this.width = w;
      mesh.userData.points = this.points;
      mesh.userData.width = w;
      const samp = samplePath(this.points, sampleCount);
      this.samples = samp;
      const hw = w * 0.5;

      if (type === 'river') {
        const waterY = getRiverWaterLevel();
        if (channelMesh) {
          if (channelMat?.userData?.uniforms?.uWaterLevel) {
            channelMat.userData.uniforms.uWaterLevel.value = waterY;
          }
          const linerSamples = buildBankLinerPoints(samp, hw);
          const nextChannel = buildRibbonGeometry(linerSamples, hw * 1.62, fn, {
            crossSegs: 14,
            yOffset: 0.006
          });
          channelMesh.geometry.dispose();
          channelMesh.geometry = nextChannel;
        }
        const nextWater = buildHorizontalWaterGeometry(samp, hw * 1.05, waterY, fn, {
          crossSegs: 10
        });
        mesh.geometry.dispose();
        mesh.geometry = nextWater;
      } else {
        const nextPath = buildRibbonGeometry(samp, hw * 1.34, fn, {
          crossSegs: 8,
          yOffset: 0.013
        });
        mesh.geometry.dispose();
        mesh.geometry = nextPath;
      }
      populateDecor(samp, w, fn);
      return samp;
    },
    dispose() {
      if (channelMesh) {
        channelMesh.geometry?.dispose?.();
        channelMat?.dispose?.();
      }
      stoneGeo?.dispose?.();
      stoneMat?.dispose?.();
      mesh.geometry?.dispose?.();
      mat?.dispose?.();
    },
    toJSON() {
      return {
        id: this.id,
        type: this.type,
        width: this.width,
        points: this.points.map((p) => [...p])
      };
    }
  };
}
