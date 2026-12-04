import * as THREE from 'three';
import { heightAt, riverCenterX } from './terrain.js';
import { ATMOS_U } from './sceneUniforms.js';
import { GLSL_NOISE } from './glslCommon.js';
import { FORD } from './sitePlan.js';

/**
 * Shallow creek ribbon that S-curves past the sakura hill (shared centreline with terrain carve).
 */

const WATER_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSunLight;
varying vec2 vUv;
varying vec3 vWorld;
${GLSL_NOISE}

void main() {
  float foam = sk_fbm2(vWorld.xz * 0.55 + vec2(uTime * 0.04, -uTime * 0.025));
  float ripple = sk_noise2(vWorld.xz * 2.8 + uTime * 0.15);
  float edge = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
  vec3 col = mix(uDeep, uShallow, 0.35 + 0.45 * foam);
  col += uSunLight * (0.08 + 0.12 * ripple);
  float fres = pow(1.0 - abs(dot(normalize(vWorld - cameraPosition), vec3(0.0, 1.0, 0.0))), 2.2);
  col = mix(col, uSunLight * 1.1, fres * 0.25);
  float alpha = 0.55 * edge * (0.75 + 0.25 * foam);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * @returns {{ group: THREE.Group, mesh: THREE.Mesh, refresh: Function, dispose: Function }}
 */
export function createRiver() {
  const segs = 96;
  const halfW = 1.85;
  const positions = [];
  const uvs = [];
  const indices = [];
  const z0 = -14;
  const z1 = 48;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = THREE.MathUtils.lerp(z0, z1, t);
    const cx = riverCenterX(z);
    const yL = heightAt(cx - halfW, z) + 0.04;
    const yR = heightAt(cx + halfW, z) + 0.04;
    const y = Math.min(yL, yR) + 0.02;
    positions.push(cx - halfW, y, z, cx + halfW, y, z);
    uvs.push(0, t, 1, t);
    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: ATMOS_U.uTime,
      uDeep: { value: new THREE.Color(0x1a4a5c) },
      uShallow: { value: new THREE.Color(0x4a8a8e) },
      uSunLight: ATMOS_U.uSunLight
    },
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'river';
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;

  const stones = new THREE.Group();
  stones.name = 'riverSteppingStones';
  const stoneGeo = new THREE.DodecahedronGeometry(0.28, 0);
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x6a6560,
    roughness: 0.92,
    metalness: 0.05
  });
  const ford = FORD;
  for (let k = 0; k < ford.length; k++) {
    const { z, ox } = ford[k];
    const cx = riverCenterX(z);
    const x = cx + ox;
    const s = new THREE.Mesh(stoneGeo, stoneMat);
    s.position.set(x, heightAt(x, z) + 0.06, z);
    s.scale.set(0.65 + (k % 3) * 0.12, 0.32, 0.8);
    s.rotation.set(0.15, k * 0.85, 0.08);
    s.castShadow = true;
    s.receiveShadow = true;
    stones.add(s);
  }

  const group = new THREE.Group();
  group.name = 'riverRoot';
  group.add(mesh, stones);

  return {
    group,
    mesh,
    refresh() {
      const pos = geo.attributes.position;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const z = THREE.MathUtils.lerp(z0, z1, t);
        const cx = riverCenterX(z);
        const yL = heightAt(cx - halfW, z) + 0.04;
        const yR = heightAt(cx + halfW, z) + 0.04;
        const y = Math.min(yL, yR) + 0.02;
        pos.setXYZ(i * 2, cx - halfW, y, z);
        pos.setXYZ(i * 2 + 1, cx + halfW, y, z);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      stones.children.forEach((s, k) => {
        const { z, ox } = ford[k];
        const cx = riverCenterX(z);
        const x = cx + ox;
        s.position.set(x, heightAt(x, z) + 0.06, z);
      });
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      stoneGeo.dispose();
      stoneMat.dispose();
    }
  };
}
