import * as THREE from 'three';
import { ATMOS_U, SWAY_U } from '../env/sceneUniforms.js';
import { SWAY_GLSL, bindSwayUniforms } from '../env/windSway.js';

/** Shared petal silhouette SDF (colour + depth passes). */
const PETAL_SDF_GLSL = /* glsl */ `
float petalSDF(vec2 p) {
  vec2 q = p;
  q.x *= 1.05;
  q.y *= 0.92;
  float body = length(q / vec2(0.40, 0.55)) - 1.0;
  body = max(body, q.y - 0.52);
  body = max(body, -q.y - 0.48);
  float baseTaper = smoothstep(-0.15, -0.45, q.y);
  body += baseTaper * abs(q.x) * 0.35;
  float notch = 0.11 - length(vec2(q.x * 2.8, q.y - 0.42));
  body = max(body, notch);
  return body;
}
`;

const VERT = /* glsl */ `
        #include <common>
        #include <shadowmap_pars_vertex>
        attribute vec3 aClusterCenter;
        attribute float aInstancePhase;
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec3 uWindDirection;
        uniform float uFlutterAmpM;
        uniform float uSwayOn;
        ${SWAY_GLSL}
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vCenterDist;

        void main() {
          vUv = uv;
          vec3 pos = position;
          pos.z += sin(uv.y * 3.14159) * 0.04 * (1.0 - abs(uv.x - 0.5) * 2.0)
                   * max(length(position.xy), 0.01) * 0.55;

          float phase = aInstancePhase;
          float flutter = sin(uTime * 3.6 + phase + pos.x * 40.0) *
                          cos(uTime * 2.2 + pos.y * 30.0);
          float gust = sin(uTime * 1.0 + phase * 0.37) * 0.5 + 0.5;
          float amp = uFlutterAmpM * uWindStrength * (0.55 + 0.45 * gust);
          pos += uWindDirection * (flutter * amp);

          vec4 world = modelMatrix * instanceMatrix * vec4(pos, 1.0);
          world.xyz += skSway(aClusterCenter) * uSwayOn;
          vWorldPos = world.xyz;
          vCenterDist = length(pos.xyz);

          // shadowmap_vertex needs transformedNormal (normal bias) — same path as Three's beginnormal/defaultnormal
          vec3 objectNormal = vec3(normal);
          vec3 transformedNormal = objectNormal;
          #ifdef USE_INSTANCING
            mat3 im = mat3(instanceMatrix);
            transformedNormal /= vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
            transformedNormal = im * transformedNormal;
          #endif
          transformedNormal = normalMatrix * transformedNormal;

          vec4 worldPosition = world;
          #include <shadowmap_vertex>

          gl_Position = projectionMatrix * viewMatrix * world;
        }
`;

const FRAG = /* glsl */ `
        #include <common>
        #include <packing>
        #include <lights_pars_begin>
        #include <shadowmap_pars_fragment>
        #include <shadowmask_pars_fragment>
        uniform vec3 uColorPrimary;
        uniform vec3 uColorCenter;
        uniform float uEdgeFade;
        uniform float uOpacity;
        uniform float uBrightBoost;
        uniform float uAOStrength;
        uniform float uEmissiveIntensity;
        uniform float uRoughness;
        uniform vec3 uKeyDir;
        uniform vec3 uSunLight;
        uniform vec3 uSkyLight;
        uniform float uNight;
        uniform float uReceiveShadow;
        uniform float uShadowStrength;
        uniform float uTransmission;
        uniform float uThickness;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vCenterDist;
        ${PETAL_SDF_GLSL}

        // CSM: pick nearest in-frustum cascade. No locals inside the unroll — Three
        // duplicates the body and GLSL rejects redefinitions (tel: shader).
        float petalShadowFactor() {
          float s = 1.0;
          float found = 0.0;
          #if NUM_DIR_LIGHT_SHADOWS > 0
            #pragma unroll_loop_start
            for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
              s = mix(
                s,
                mix(
                  s,
                  getShadow(
                    directionalShadowMap[ i ],
                    directionalLightShadows[ i ].shadowMapSize,
                    directionalLightShadows[ i ].shadowIntensity,
                    directionalLightShadows[ i ].shadowBias,
                    directionalLightShadows[ i ].shadowRadius,
                    vDirectionalShadowCoord[ i ]
                  ),
                  float(
                    ( vDirectionalShadowCoord[ i ].x / vDirectionalShadowCoord[ i ].w ) >= 0.0 &&
                    ( vDirectionalShadowCoord[ i ].x / vDirectionalShadowCoord[ i ].w ) <= 1.0 &&
                    ( vDirectionalShadowCoord[ i ].y / vDirectionalShadowCoord[ i ].w ) >= 0.0 &&
                    ( vDirectionalShadowCoord[ i ].y / vDirectionalShadowCoord[ i ].w ) <= 1.0 &&
                    ( vDirectionalShadowCoord[ i ].z / vDirectionalShadowCoord[ i ].w ) <= 1.0 &&
                    ( vDirectionalShadowCoord[ i ].z / vDirectionalShadowCoord[ i ].w ) >= 0.0
                  )
                ),
                1.0 - found
              );
              found = max(
                found,
                float(
                  ( vDirectionalShadowCoord[ i ].x / vDirectionalShadowCoord[ i ].w ) >= 0.0 &&
                  ( vDirectionalShadowCoord[ i ].x / vDirectionalShadowCoord[ i ].w ) <= 1.0 &&
                  ( vDirectionalShadowCoord[ i ].y / vDirectionalShadowCoord[ i ].w ) >= 0.0 &&
                  ( vDirectionalShadowCoord[ i ].y / vDirectionalShadowCoord[ i ].w ) <= 1.0 &&
                  ( vDirectionalShadowCoord[ i ].z / vDirectionalShadowCoord[ i ].w ) <= 1.0 &&
                  ( vDirectionalShadowCoord[ i ].z / vDirectionalShadowCoord[ i ].w ) >= 0.0
                )
              );
            }
            #pragma unroll_loop_end
          #endif
          return s;
        }

        void main() {
          vec2 p = (vUv - 0.5) * vec2(1.0, 1.3);
          float d = petalSDF(p);

          float edge = smoothstep(uEdgeFade, 0.0, d);
          float alpha = edge * uOpacity;
          if (d > 0.0 || alpha < 0.04) discard;

          float grad = smoothstep(-0.28, 0.38, p.y);
          vec3 color = mix(uColorCenter, uColorPrimary, grad);

          float vein = smoothstep(0.022, 0.0, abs(p.x)) * (1.0 - smoothstep(-0.1, 0.5, p.y));
          color += vein * 0.06;
          color += color * uBrightBoost * 0.3;

          float eyeAo = smoothstep(0.028, 0.004, vCenterDist);
          float baseAo = 1.0 - smoothstep(-0.45, -0.05, p.y);
          float creaseAo = smoothstep(0.08, 0.0, abs(p.x)) * (0.35 + 0.65 * baseAo);
          float rimAo = smoothstep(0.02, -0.02, d) * 0.25;
          float ao = 1.0 - uAOStrength * clamp(
            eyeAo * 0.75 + baseAo * 0.45 + creaseAo * 0.28 + rimAo,
            0.0,
            0.85
          );
          color *= ao;

          vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
          float ndl = abs(dot(n, uKeyDir));
          vec3 vdir = normalize(vWorldPos - cameraPosition);
          float backLit = smoothstep(0.05, -0.85, dot(vdir, uKeyDir)) * (1.0 - 0.55 * ndl);
          // Thin-film / SSS transmission — stronger when near and back-lit (macro LOD feel)
          float thin = exp(-uThickness * 18.0) * uTransmission;
          float trans = mix(backLit, backLit * (0.55 + 0.9 * thin), clamp(uTransmission, 0.0, 1.0));
          // Warm scatter through the petal body
          color += uColorPrimary * vec3(1.05, 0.72, 0.85) * trans * thin * 0.55;

          float shadow = 1.0;
          if (uReceiveShadow > 0.5) {
            shadow = mix(1.0, petalShadowFactor(), clamp(uShadowStrength, 0.0, 1.0));
          }
          float gloss = 1.0 - clamp(uRoughness, 0.05, 1.0);
          float spec = pow(ndl, mix(2.0, 48.0, gloss)) * gloss * gloss;
          vec3 lightTerm = uSkyLight * 0.68 + uSunLight * (0.38 * ndl + 0.62 * trans) * shadow;
          lightTerm += uSunLight * spec * 0.35 * shadow;
          color *= lightTerm;
          // GUI emissive — soft self-glow from the petal core colour
          color += uColorCenter * uEmissiveIntensity;
          color += uColorPrimary * 0.05 * uNight;

          gl_FragColor = vec4(min(color, vec3(2.2)), alpha);
        }
`;

/**
 * Shared blossom material — folded-plane petal SDF, edge fade, contact AO, live sun/moon lighting,
 * directional shadow receive, back-lit translucency and tree-sway.
 */
export class SakuraMaterialFactory {
  /**
   * @returns {THREE.ShaderMaterial}
   */
  static createBlossomMaterial() {
    const uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        // Defaults swapped: deeper pink at the eye, pale rim toward the tip
        uColorPrimary: { value: new THREE.Color(0xfff2f7) },
        uColorCenter: { value: new THREE.Color(0xff8fb8) },
        uEdgeFade: { value: 0.045 },
        uOpacity: { value: 0.94 },
        uBrightBoost: { value: 0.1 },
        uAOStrength: { value: 0.55 },
        uEmissiveIntensity: { value: 0 },
        uRoughness: { value: 0.6 },
        uTime: { value: 0 },
        uWindStrength: { value: 0.3 },
        uWindDirection: { value: new THREE.Vector3(1.0, 0.2, 0.5).normalize() },
        uFlutterAmpM: { value: 0.006 },
        uKeyDir: ATMOS_U.uKeyDir,
        uSunLight: ATMOS_U.uSunLight,
        uSkyLight: ATMOS_U.uSkyLight,
        uNight: ATMOS_U.uNight,
        uReceiveShadow: { value: 1 },
        uShadowStrength: { value: 0.88 },
        uTransmission: { value: 0.85 },
        uThickness: { value: 0.018 }
      }
    ]);

    const material = SakuraMaterialFactory.#make(uniforms, 1);
    material.color = uniforms.uColorPrimary.value;
    material.emissive = uniforms.uColorCenter.value;
    material.emissiveIntensity = 0;
    material.roughness = 0.6;
    material.opacity = uniforms.uOpacity.value;
    material.userData.uniforms = {
      ...uniforms,
      uPetalCore: uniforms.uColorCenter,
      uPetalRim: uniforms.uColorPrimary
    };
    material.userData.isBlossomShader = true;
    material.userData.hasTransmission = true;
    return material;
  }

  /**
   * Non-swaying twin sharing every uniform object with `material` (falling petals).
   * @param {THREE.ShaderMaterial} material
   */
  static createFreeTwin(material) {
    const twin = SakuraMaterialFactory.#make(material.uniforms, 0);
    twin.color = material.color;
    twin.emissive = material.emissive;
    twin.userData = material.userData;
    twin.userData.shared = true;
    twin.receiveShadow = true;
    return twin;
  }

  static #make(sharedUniforms, swayOn) {
    const uniforms = { ...sharedUniforms, ...SWAY_U, uSwayOn: { value: swayOn } };
    const material = new THREE.ShaderMaterial({
      lights: true,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: true,
      alphaTest: 0.04,
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG
    });
    material.customProgramCacheKey = () => 'sakura-folded-petal-v16-color-swap';
    material.receiveShadow = true;
    return material;
  }

  /** Near-LOD / cinematic macro: boost thin-film transmission. */
  static setTransmission(material, transmission = 0.85, thickness = 0.018) {
    const u = material?.uniforms ?? material?.userData?.uniforms;
    if (u?.uTransmission) u.uTransmission.value = transmission;
    if (u?.uThickness) u.uThickness.value = thickness;
  }

  /**
   * Shadow-pass depth with petal SDF discard + optional crown sway.
   * @param {{ sway?: boolean }} [opts]
   */
  static createPetalDepthMaterial(opts = {}) {
    const sway = opts.sway !== false;
    // DepthTexture shadow maps need BasicDepthPacking (RGBA packing writes colour, not depth)
    const m = new THREE.MeshDepthMaterial({
      depthPacking: THREE.BasicDepthPacking,
      side: THREE.DoubleSide
    });
    m.onBeforeCompile = (shader) => {
      if (sway) bindSwayUniforms(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vPetalUv;
          ${PETAL_SDF_GLSL}`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            // Inflated silhouette — thin SDF petals otherwise vanish under CSM normalBias + PCF
            float pd = petalSDF((vPetalUv - 0.5) * vec2(0.82, 1.05));
            if (pd > 0.08) discard;
          }`
        );
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vPetalUv;
          ${sway ? `attribute vec3 aClusterCenter;\n${SWAY_GLSL}` : ''}`
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          vPetalUv = uv;`
        );
      if (sway) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          mvPosition.xyz += (viewMatrix * vec4(skSway(aClusterCenter), 0.0)).xyz;
          gl_Position = projectionMatrix * mvPosition;`
        );
      }
    };
    m.customProgramCacheKey = () => (sway ? 'sakura-petal-depth-sway-v4' : 'sakura-petal-depth-free-v4');
    return m;
  }

  /** @deprecated use createPetalDepthMaterial({ sway: true }) */
  static createSwayDepthMaterial() {
    return SakuraMaterialFactory.createPetalDepthMaterial({ sway: true });
  }

  static updateBlossomMaterial(material, time, windStrength) {
    const u = material?.userData?.uniforms;
    if (!u) return;
    if (u.uTime) u.uTime.value = time;
    if (windStrength !== undefined && u.uWindStrength) {
      u.uWindStrength.value = windStrength;
    }
  }

  /** Drive receive-shadow uniform from the GUI flag. */
  static setReceiveShadow(material, on) {
    const u = material?.uniforms?.uReceiveShadow ?? material?.userData?.uniforms?.uReceiveShadow;
    if (u) u.value = on ? 1 : 0;
  }
}
