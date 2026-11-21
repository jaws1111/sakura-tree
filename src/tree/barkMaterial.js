/**
 * Procedural cherry bark — MeshStandardMaterial with horizontal lenticels, vertical furrows (bump), a faint
 * algae tint near the ground, and wind sway shared with the blossoms and the shadow pass.
 * Mesh uv.x = θ/2π (periodic), uv.y = skeleton arc length in metres; pitch from units.js.
 */

import * as THREE from 'three';
import { LENTICEL_PITCH_M } from '../units.js';
import { GLSL_BUMP } from '../env/glslCommon.js';
import { SWAY_GLSL, bindSwayUniforms } from '../env/windSway.js';

/**
 * @param {object} [opts]
 * @returns {THREE.MeshStandardMaterial}
 */
export function createBarkMaterial(opts = {}) {
  const {
    color = 0x85705f,
    roughness = 0.92,
    metalness = 0.02,
    lenticelPitchM = LENTICEL_PITCH_M,
    bump = 0.55
  } = opts;

  const material = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness
  });

  material.userData.lenticelPitchM = lenticelPitchM;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLenticelPitchM = { value: lenticelPitchM };
    shader.uniforms.uBarkTint = { value: new THREE.Color(0x3a2e2c) };
    shader.uniforms.uLenticelColor = { value: new THREE.Color(0xd9c3a0) };
    shader.uniforms.uBarkBump = { value: bump };
    bindSwayUniforms(shader);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vBarkUv;
varying vec3 vBarkObj;
${SWAY_GLSL}
`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
vBarkUv = uv;
`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBarkObj = transformed;
transformed += skSway((modelMatrix * vec4(transformed, 1.0)).xyz);
`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uLenticelPitchM;
uniform vec3 uBarkTint;
uniform vec3 uLenticelColor;
uniform float uBarkBump;
varying vec2 vBarkUv;
varying vec3 vBarkObj;
${GLSL_BUMP}

float barkHash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// value noise periodic in x (θ wraps at the UV seam)
float barkPNoise(vec2 p, float px) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = barkHash21(vec2(mod(i.x, px), i.y));
  float b = barkHash21(vec2(mod(i.x + 1.0, px), i.y));
  float c = barkHash21(vec2(mod(i.x, px), i.y + 1.0));
  float d = barkHash21(vec2(mod(i.x + 1.0, px), i.y + 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float proceduralBarkLenticels(vec2 uv) {
  // uv.x = θ/2π ; uv.y = arc length (metres)
  float pitch = max(uLenticelPitchM, 1e-4);
  vec2 st = vec2(uv.x * 8.0, uv.y / pitch);
  vec2 ipos = floor(st);
  vec2 fpos = fract(st);
  float n = barkHash21(ipos);
  float lenticel = 0.0;
  if (n > 0.62) {
    float xCenter = 0.5 + 0.3 * sin(n * 6.2831853);
    float dist = abs(fpos.x - xCenter) * 1.8 + abs(fpos.y - 0.5) * 2.6;
    lenticel = smoothstep(0.4, 0.0, dist) * n;
  }
  return lenticel;
}

// bump height: long vertical furrows + broken plates + raised lenticels
float barkHeight(vec2 uv, float lent) {
  float f = barkPNoise(vec2(uv.x * 16.0, uv.y * 2.6), 16.0);
  float ridge = 1.0 - abs(2.0 * f - 1.0);
  float plates = barkPNoise(vec2(uv.x * 32.0, uv.y * 8.0 + f * 2.0), 32.0);
  return ridge * 0.55 + plates * 0.3 + lent * 0.45;
}
float barkLent;
float barkH;
`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  barkLent = proceduralBarkLenticels(vBarkUv);
  barkH = barkHeight(vBarkUv, barkLent);
  float furrow = 0.08 * abs(sin(vBarkUv.x * 6.2831853 * 7.0));
  vec3 bark = mix(diffuseColor.rgb, uBarkTint, 0.3 + furrow);
  bark *= 0.78 + 0.4 * barkH;
  // damp, slightly green foot of the trunk
  float algae = smoothstep(1.4, 0.0, vBarkObj.y) * (0.4 + 0.6 * barkPNoise(vBarkUv * vec2(16.0, 3.0), 16.0));
  bark = mix(bark, vec3(0.06, 0.1, 0.045), algae * 0.4);
  diffuseColor.rgb = mix(bark, uLenticelColor, barkLent * 0.85);
}
`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  roughnessFactor = clamp(roughnessFactor - barkLent * 0.15, 0.05, 1.0);
}
`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal = sk_perturbNormal(-vViewPosition, normal, vec2(dFdx(barkH), dFdy(barkH)) * uBarkBump, faceDirection);
`
      );

    material.userData.shader = shader;
  };

  material.customProgramCacheKey = () => `bark-lenticels-${lenticelPitchM}-v12`;

  return material;
}
