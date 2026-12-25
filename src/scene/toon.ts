import * as THREE from 'three';

/** Lighting shared by every toon material in the scene. Mutate the values, never replace the objects. */
export const light = {
  uKeyDir: { value: new THREE.Vector3(-0.35, 0.55, 0.75).normalize() },
  uKeyColor: { value: new THREE.Color(0x9fb4d8) },
  uKeyStrength: { value: 0.35 },
  uRimDir: { value: new THREE.Vector3(0.0, 0.25, -1.0).normalize() },
  uRimColor: { value: new THREE.Color(0x4fb8ff) },
  uRimColor2: { value: new THREE.Color(0x7b3fe4) },
  uRimStrength: { value: 2.2 },
  uAmbTop: { value: new THREE.Color(0x1a2240) },
  uAmbBottom: { value: new THREE.Color(0x140c2a) },
  uFogColor: { value: new THREE.Color(0x07080f) },
  uFogDensity: { value: 0.035 },
  uTime: { value: 0 },
  uWindDir: { value: new THREE.Vector3(0.25, 0.05, 1.0).normalize() },
  uWind: { value: 1.0 },
  uGroundGlow: { value: new THREE.Color(0x2a1660) },
  uGroundGlowStrength: { value: 0.0 },
};

export const NOISE_GLSL = /* glsl */ `
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1,0,0));
  float n010 = hash13(i + vec3(0,1,0));
  float n110 = hash13(i + vec3(1,1,0));
  float n001 = hash13(i + vec3(0,0,1));
  float n101 = hash13(i + vec3(1,0,1));
  float n011 = hash13(i + vec3(0,1,1));
  float n111 = hash13(i + vec3(1,1,1));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
             mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
float fbm3(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.02 + 17.1; a *= 0.5; }
  return s;
}
`;

const VERT_COMMON = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform float uTime;
uniform vec3 uWindDir;
uniform float uWind;
uniform float uFlutterAmp;
attribute float aFlutter;
${NOISE_GLSL}

vec3 windOffset(vec3 wp, float flutter) {
  vec3 off = vec3(0.0);
  if (flutter > 0.0) {
    float t = uTime;
    float ph = wp.x * 3.1 + wp.z * 2.3;
    float w1 = sin(t * 2.3 + ph + wp.y * 4.0);
    float w2 = sin(t * 3.7 + ph * 1.7 - wp.y * 6.0) * 0.5;
    float n = fbm3(vec3(wp.x * 2.0, wp.y * 1.5 - t * 1.2, wp.z * 2.0 + t * 0.6)) - 0.5;
    float a = flutter * flutter * uFlutterAmp * uWind;
    off += uWindDir * a * (0.55 + 0.35 * w1 + 0.25 * w2 + n * 0.9);
    off.y += a * 0.25 * (w2 + n);
    vec3 side = normalize(cross(uWindDir, vec3(0.0, 1.0, 0.0)));
    off += side * a * 0.35 * (w1 * 0.6 + n);
  }
  return off;
}
`;

const SKIN_BEGIN = /* glsl */ `
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #ifdef USE_INSTANCING
    transformed = (instanceMatrix * vec4(transformed, 1.0)).xyz;
    objectNormal = mat3(instanceMatrix) * objectNormal;
  #endif
  vec4 wp4 = modelMatrix * vec4(transformed, 1.0);
  vec3 wn = mat3(modelMatrix) * objectNormal;
  float wnl = length(wn);
  wn = wnl > 1e-6 ? wn / wnl : vec3(0.0, 1.0, 0.0);
  wp4.xyz += windOffset(wp4.xyz, aFlutter);
`;

const toonVert = /* glsl */ `
${VERT_COMMON}
varying vec3 vNormalW;
varying vec3 vPosW;
varying float vFlutter;
void main() {
  ${SKIN_BEGIN}
  vNormalW = wn;
  vPosW = wp4.xyz;
  vFlutter = aFlutter;
  gl_Position = projectionMatrix * viewMatrix * wp4;
}
`;

const toonFrag = /* glsl */ `
uniform vec3 uBase;
uniform vec3 uShade;
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform float uKeyStrength;
uniform vec3 uRimDir;
uniform vec3 uRimColor;
uniform vec3 uRimColor2;
uniform float uRimStrength;
uniform float uRimMat;
uniform float uRimWidth;
uniform vec3 uAmbTop;
uniform vec3 uAmbBottom;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uTerm;
uniform float uSoft;
uniform float uClipY;
uniform vec3 uClipColor;
uniform float uBackShade;
uniform vec3 uGroundGlow;
uniform float uGroundGlowStrength;
uniform vec3 uRimTint;
uniform vec3 uHemColor;
uniform float uHemGlow;
uniform float uHemStart;
uniform float uRimUpCut;
varying vec3 vNormalW;
varying vec3 vPosW;
varying float vFlutter;

void main() {
  float clipEdge = 0.0;
  if (uClipY > -50.0) {
    float d = vPosW.y - uClipY;
    if (d < 0.0) discard;
    clipEdge = 1.0 - smoothstep(0.0, 0.06, d);
  }

  vec3 N = vNormalW;
  float nlen = length(N);
  N = nlen > 1e-6 ? N / nlen : vec3(0.0, 1.0, 0.0);
  bool back = !gl_FrontFacing;
  if (back) N = -N;
  vec3 V = normalize(cameraPosition - vPosW);

  float ndl = dot(N, uKeyDir);
  float lit = smoothstep(uTerm - uSoft, uTerm + uSoft, ndl);
  vec3 litCol = uBase * mix(vec3(1.0), uKeyColor * 1.6, 0.5);
  vec3 col = mix(uShade, litCol, lit * uKeyStrength);

  float hemi = N.y * 0.5 + 0.5;
  col += mix(uAmbBottom, uAmbTop, hemi) * 0.35;
  col += uGroundGlow * uGroundGlowStrength * (1.0 - smoothstep(-0.8, 0.2, N.y)) * (1.0 - smoothstep(0.0, 1.6, vPosW.y));

  float fres = 1.0 - max(dot(N, V), 0.0);
  float facing = dot(N, uRimDir);
  float rimMask = smoothstep(uRimWidth, uRimWidth + 0.06, fres) * smoothstep(-0.15, 0.35, facing);
  rimMask *= 1.0 - uRimUpCut * smoothstep(0.3, 0.8, N.y);
  vec3 rimCol = mix(uRimColor2, uRimColor, smoothstep(-0.2, 0.6, N.y + facing * 0.3));
  col += rimCol * uRimTint * rimMask * uRimStrength * uRimMat;
  // below 1 the hem fades in from hemStart to the cloth's free edge (flutter 1); at 1 or above (the default, 2) every
  // vertex is already past where it starts, so the whole surface takes it
  float hem = uHemStart < 1.0 ? smoothstep(uHemStart, 1.0, vFlutter) : 1.0 - smoothstep(1.0, max(uHemStart, 1.001), vFlutter);
  col = mix(col, uHemColor, hem * 0.6);
  col += uHemColor * uHemGlow * pow(hem, 3.0);

  if (back) col *= uBackShade;

  col += uClipColor * clipEdge * 2.5;

  float dist = length(cameraPosition - vPosW);
  float fog = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
  col = mix(col, uFogColor, clamp(fog, 0.0, 1.0));
  col = max(col, vec3(0.0));
  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
  gl_FragColor = vec4(min(col, vec3(60.0)), 1.0);
}
`;

const outlineVert = /* glsl */ `
${VERT_COMMON}
uniform float uOutlinePx;
uniform vec2 uResolution;
uniform float uRefDist;
varying vec3 vPosW;
void main() {
  ${SKIN_BEGIN}
  vPosW = wp4.xyz;
  vec4 clip = projectionMatrix * viewMatrix * wp4;
  vec3 cn = mat3(projectionMatrix) * (mat3(viewMatrix) * wn);
  vec2 dir = cn.xy;
  float l = length(dir);
  dir = l > 1e-5 ? dir / l : vec2(0.0);
  float dist = clip.w;
  float scale = clamp(uRefDist / max(dist, 0.001), 0.45, 1.6);
  clip.xy += dir * uOutlinePx * scale * 2.0 / uResolution * clip.w;
  gl_Position = clip;
}
`;

const outlineFrag = /* glsl */ `
uniform vec3 uOutlineColor;
uniform float uClipY;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec3 vPosW;
void main() {
  if (uClipY > -50.0 && vPosW.y < uClipY) discard;
  float dist = length(cameraPosition - vPosW);
  float fog = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
  gl_FragColor = vec4(mix(uOutlineColor, uFogColor, clamp(fog, 0.0, 1.0)), 1.0);
}
`;

export const outlineShared = {
  uResolution: { value: new THREE.Vector2(1280, 720) },
};

export interface ToonOpts {
  base: THREE.ColorRepresentation;
  shade: THREE.ColorRepresentation;
  rim: number;
  rimWidth: number;
  rimTint: THREE.ColorRepresentation;
  term?: number;
  soft?: number;
  doubleSide?: boolean;
  backShade: number;
  flutterAmp?: number;
  hemColor?: THREE.ColorRepresentation;
  hemGlow?: number;
  hemStart?: number;
  rimUpCut?: number;
}

export function makeToon(o: ToonOpts) {
  return new THREE.ShaderMaterial({
    vertexShader: toonVert,
    fragmentShader: toonFrag,
    side: o.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      ...light,
      uBase: { value: new THREE.Color(o.base) },
      uShade: { value: new THREE.Color(o.shade) },
      uRimMat: { value: o.rim },
      uRimWidth: { value: o.rimWidth },
      uTerm: { value: o.term ?? 0.1 },
      uSoft: { value: o.soft ?? 0.03 },
      uClipY: { value: -100 },
      uClipColor: { value: new THREE.Color(0x8a5cff) },
      uBackShade: { value: o.backShade },
      uFlutterAmp: { value: o.flutterAmp ?? 0 },
      uRimTint: { value: new THREE.Color(o.rimTint) },
      uHemColor: { value: new THREE.Color(o.hemColor ?? 0x000000) },
      uHemGlow: { value: o.hemGlow ?? 0 },
      uHemStart: { value: o.hemStart ?? 2 },
      uRimUpCut: { value: o.rimUpCut ?? 0 },
    },
  });
}

export function makeOutline(px = 1.6, color: THREE.ColorRepresentation = 0x020208, flutterAmp = 0) {
  return new THREE.ShaderMaterial({
    vertexShader: outlineVert,
    fragmentShader: outlineFrag,
    side: THREE.BackSide,
    uniforms: {
      ...light,
      ...outlineShared,
      uOutlinePx: { value: px },
      uRefDist: { value: 3.0 },
      uOutlineColor: { value: new THREE.Color(color) },
      uClipY: { value: -100 },
      uFlutterAmp: { value: flutterAmp },
    },
  });
}
