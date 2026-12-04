/** Shared GLSL building blocks (noise, bump, haze). Concatenate into onBeforeCompile / ShaderMaterial sources. */

export const GLSL_NOISE = /* glsl */ `
float sk_hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float sk_hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 sk_hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float sk_noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = sk_hash12(i);
  float b = sk_hash12(i + vec2(1.0, 0.0));
  float c = sk_hash12(i + vec2(0.0, 1.0));
  float d = sk_hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float sk_noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = sk_hash13(i);
  float n100 = sk_hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = sk_hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = sk_hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = sk_hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = sk_hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = sk_hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = sk_hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
             mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float sk_fbm2(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) {
    s += a * sk_noise2(p);
    p = m * p;
    a *= 0.5;
  }
  return s / 0.96875;
}
float sk_fbm2_3(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 3; i++) {
    s += a * sk_noise2(p);
    p = m * p;
    a *= 0.5;
  }
  return s / 0.875;
}
// Cellular noise: x = nearest, y = second nearest distance, z = cell id
vec3 sk_worley2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  float id = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = sk_hash22(i + g);
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; id = sk_hash12(i + g + 7.7); }
      else if (d < d2) { d2 = d; }
    }
  }
  return vec3(d1, d2, id);
}
`;

/**
 * Derivative-based bump mapping: perturb the shading normal so it follows a scalar height field h.
 * Same math as three.js' perturbNormalArb, but driven by a procedural height instead of a texture.
 */
export const GLSL_BUMP = /* glsl */ `
vec3 sk_perturbNormal(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection) {
  vec3 vSigmaX = normalize(dFdx(surf_pos.xyz));
  vec3 vSigmaY = normalize(dFdy(surf_pos.xyz));
  vec3 vN = surf_norm;
  vec3 R1 = cross(vSigmaY, vN);
  vec3 R2 = cross(vN, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDirection;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}
`;
