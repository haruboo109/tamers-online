// トゥーン描画：領域ごとの色差し替え（個体差・色違い）、リムライト、模様、突然変異の光、ヒット時のフラッシュ、輪郭線
import * as THREE from 'three';

export const SHARED = { uTime: { value: 0 }, uWind: { value: 1 } };
export function tickShared(t, wind = 1) { SHARED.uTime.value = t; SHARED.uWind.value = wind; }

// 地底洞（世界6）の暗さと灯りの輪。uCaveDark=0 のあいだは何もしない（ほかの世界）。
// 本物のライトは増やさず、プレイヤーのランタンの輪（uCaveLamp）と、灯り台・休み場の明かり（uCaveLights）の中だけ明るくする。
export const CAVE = {
  uCaveDark: { value: 0 },                                   // 暗さの強さ 0..1
  uCaveAmb: { value: 0.35 },                                 // 灯りの外の明るさ
  uCaveLamp: { value: new THREE.Vector4(0, 0, 0, 0) },       // ランタン：xyz と半径
  uCaveLampCol: { value: new THREE.Color(1.0, 0.9, 0.74) },  // ランタンの光の色（あたたかい）
  uCaveLightCol: { value: new THREE.Color(0.86, 1.0, 1.04) }, // 灯り台などの光の色（水晶の青白）
  uCaveLights: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0)) },
};
const CAVE_VS = /* glsl */`
  { vec4 caveP = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    caveP = instanceMatrix * caveP;
  #endif
    vCaveW = (modelMatrix * caveP).xyz; }`;
const CAVE_FS = /* glsl */`
uniform float uCaveDark, uCaveAmb; uniform vec4 uCaveLamp; uniform vec3 uCaveLampCol, uCaveLightCol; uniform vec4 uCaveLights[8];
varying vec3 vCaveW;
vec3 caveLight(){
  if (uCaveDark < 0.001) return vec3(1.0);
  // ランタン：横の距離で輪にする（高い所は少し早く暗くなる）
  float rr = length(vec2(length(vCaveW.xz - uCaveLamp.xz), max(0.0, abs(vCaveW.y - uCaveLamp.y) - 2.2) * 1.4));
  float lamp = uCaveLamp.w > 0.01 ? 1.0 - smoothstep(uCaveLamp.w * 0.55, uCaveLamp.w, rr) : 0.0;
  float other = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 L = uCaveLights[i];
    if (L.w <= 0.0) continue;
    float d = length(vCaveW - L.xyz);
    other = max(other, (1.0 - smoothstep(L.w * 0.35, L.w, d)) * 0.9);
  }
  float a = max(lamp, other);
  vec3 tint = lamp >= other ? mix(vec3(1.0), uCaveLampCol, 0.55 * lamp) : mix(vec3(1.0), uCaveLightCol, 0.6 * other);
  return mix(vec3(1.0), mix(vec3(uCaveAmb), tint, a), uCaveDark);
}`;

let _grad = null;
export function gradientMap() {
  if (_grad) return _grad;
  // 影・中間・光の3段（ゲーム全体のトゥーンの段階）
  const d = new Uint8Array([140, 140, 140, 255, 206, 206, 206, 255, 255, 255, 255, 255]);
  _grad = new THREE.DataTexture(d, 3, 1, THREE.RGBAFormat);
  _grad.minFilter = _grad.magFilter = THREE.NearestFilter;
  _grad.generateMipmaps = false;
  _grad.needsUpdate = true;
  return _grad;
}

const HEAD = /* glsl */`
varying vec3 vObjPos;
uniform float uHue, uShiny, uPattern, uPatScale, uMut, uFlash, uRim, uTime, uDim, uGrad, uGlow, uNearFade;
uniform vec3 uShinyMain, uShinySub, uShinyAcc, uDefMain, uDefSub, uDefAcc, uMutColor, uFlashColor, uRimColor, uTint;
vec3 hueShift(vec3 c, float a){ const vec3 k = vec3(0.57735); float ca = cos(a); return c*ca + cross(k,c)*sin(a) + k*dot(k,c)*(1.0-ca); }
float luma(vec3 c){ return dot(c, vec3(0.299,0.587,0.114)); }
float hash31(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
`;

const COLOR = /* glsl */`
// カメラのすぐ前の大きな小物（光る水晶など）は点々に透かす（uNearFade=0 なら何もしない）
float camDf = length(vViewPosition);
if (camDf < uNearFade) { float nzf = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453); if (nzf > (camDf - 0.8) / (uNearFade - 0.8)) discard; }
vec3 baseCol = vColor.rgb;
float region = floor(vUv.x * 4.0);
if (region < 2.5) {
  if (uShiny > 0.5) {
    vec3 tgt = region < 0.5 ? uShinyMain : (region < 1.5 ? uShinySub : uShinyAcc);
    vec3 ref = region < 0.5 ? uDefMain : (region < 1.5 ? uDefSub : uDefAcc);
    if (distance(tgt, ref) > 0.002) {
      float k = clamp(luma(baseCol) / max(luma(ref), 0.03), 0.35, 1.7);
      baseCol = clamp(tgt * k, 0.0, 1.0);
    }
  } else if (abs(uHue) > 0.0005) {
    baseCol = max(hueShift(baseCol, uHue), 0.0);
  }
  if (region < 0.5 && uPattern > 0.5) {
    float m = 0.0;
    vec3 p = vObjPos * uPatScale;
    if (uPattern < 1.5) {           // 斑点・そばかす
      vec3 c = floor(p); vec3 f = fract(p) - 0.5;
      m = (hash31(c) > 0.55 && length(f) < 0.27) ? 1.0 : 0.0;
    } else if (uPattern < 2.5) {    // しま
      m = step(0.62, sin(vObjPos.x * uPatScale * 1.3 + sin(vObjPos.z * uPatScale * 0.5) * 1.4));
    } else {                        // まだら
      m = step(0.66, hash31(floor(p * 0.55)));
    }
    baseCol *= mix(1.0, 0.76, m);
  }
}
float gradv = mix(1.0 - uGrad, 1.0 + uGrad * 0.4, vUv.y);
diffuseColor.rgb *= baseCol * gradv * uTint * uDim;
`;

const FINAL = /* glsl */`
outgoingLight *= caveLight();
float rimF = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
outgoingLight += uRimColor * smoothstep(0.55, 0.96, rimF) * uRim * uDim;
if (uMut > 0.5 && region < 2.5) {
  float l = abs(sin(dot(vObjPos, vec3(17.0, 23.0, 13.0)) + uTime * 1.6));
  outgoingLight += uMutColor * smoothstep(0.90, 1.0, 1.0 - l) * 1.1;
}
outgoingLight = mix(outgoingLight, diffuseColor.rgb * (1.15 + 0.15 * sin(uTime * 3.0)), uGlow);
outgoingLight = mix(outgoingLight, uFlashColor, uFlash);
#include <opaque_fragment>
`;

/** 魔獣・人物・小物用のトゥーンマテリアル（インスタンスごとに1つ作る） */
export function makeToon(opts = {}) {
  const mat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: gradientMap() });
  mat.defines = { ...(mat.defines || {}), USE_UV: '' };
  const c = (h) => new THREE.Color(h ?? 0xffffff);
  const u = {
    uHue: { value: 0 }, uShiny: { value: 0 },
    uShinyMain: { value: c() }, uShinySub: { value: c() }, uShinyAcc: { value: c() },
    uDefMain: { value: c() }, uDefSub: { value: c() }, uDefAcc: { value: c() },
    uPattern: { value: 0 }, uPatScale: { value: 24 },
    uMut: { value: 0 }, uMutColor: { value: c(0xb6ff7a) },
    uFlash: { value: 0 }, uFlashColor: { value: c(0xffffff) },
    uRim: { value: opts.rim ?? 0.32 }, uRimColor: { value: c(0xfff3dd) },
    uTint: { value: c(0xffffff) }, uDim: { value: 1 }, uGrad: { value: opts.grad ?? 0.12 },
    uGlow: { value: opts.glow ?? 0 }, uNearFade: { value: opts.nearFade ?? 0 },
    uTime: SHARED.uTime,
  };
  mat.userData.u = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, CAVE);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos; varying vec3 vCaveW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>' + CAVE_VS);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + HEAD + CAVE_FS)
      .replace('#include <color_fragment>', COLOR)
      .replace('#include <opaque_fragment>', FINAL);
  };
  mat.customProgramCacheKey = () => 'tamers-toon-3';
  return mat;
}

/** 背面を少し太らせて描く輪郭線（距離で太さを補正） */
export function makeOutline(width = 0.012, color = 0x2b1d14) {
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  const u = { uOutline: { value: width }, uNearFade: { value: 0 } };
  mat.userData.u = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNearFade; varying float vFadeD;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if (vFadeD < uNearFade) discard;');
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uOutline; varying float vFadeD;')
      .replace('#include <project_vertex>', /* glsl */`
        #ifdef USE_SKINNING
          vec3 oN = normalize(objectNormal);
        #else
          vec3 oN = normalize(normal);
        #endif
        #ifdef USE_INSTANCING
          vec4 mvTmp = modelViewMatrix * instanceMatrix * vec4(transformed, 1.0);
        #else
          vec4 mvTmp = modelViewMatrix * vec4(transformed, 1.0);
        #endif
        transformed += oN * uOutline * clamp(-mvTmp.z / 7.0, 0.7, 2.6);
        vFadeD = -mvTmp.z;
        #include <project_vertex>`);
  };
  mat.customProgramCacheKey = () => 'tamers-outline-2';
  return mat;
}

/** 草木用：頂点カラー＋トゥーン＋風で揺れる（上ほど揺れる、領域UVのvを高さに使う） */
export function makeFoliage(opts = {}) {
  const mat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: gradientMap() });
  mat.defines = { ...(mat.defines || {}), USE_UV: '' };
  const u = { uTime: SHARED.uTime, uWind: SHARED.uWind, uSway: { value: opts.sway ?? 0.08 }, uTint: { value: new THREE.Color(0xffffff) }, uUpN: { value: opts.upNormal ?? (opts.sway > 0.09 ? 0.8 : 0.3) }, uNearFade: { value: opts.nearFade ?? 0 } };
  mat.userData.u = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, CAVE);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime, uWind, uSway, uUpN; varying vec3 vCaveW;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>' + CAVE_VS)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n objectNormal = normalize(mix(objectNormal, vec3(0.0, 1.0, 0.0), uUpN));')
      .replace('#include <begin_vertex>', /* glsl */`
        #include <begin_vertex>
        float hgt = uv.y;
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #endif
        float ph = wp.x * 0.35 + wp.z * 0.27;
        float sw = (sin(uTime * 1.7 + ph) * 0.6 + sin(uTime * 3.1 + ph * 1.7) * 0.25) * uSway * uWind * hgt * hgt;
        transformed.x += sw;
        transformed.z += sw * 0.5;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTint; uniform float uNearFade;' + CAVE_FS)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        diffuseColor.rgb *= mix(0.84, 1.06, vUv.y) * uTint;
        float camD = length(vViewPosition);
        if (camD < uNearFade) { float nz = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453); if (nz > (camD - 0.8) / (uNearFade - 0.8)) discard; }`)
      .replace('#include <opaque_fragment>', 'outgoingLight *= caveLight();\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'tamers-foliage-3';
  return mat;
}

/** 建物・地面用（揺れない・グラデあり） */
export function makeStatic(opts = {}) {
  const mat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: gradientMap() });
  mat.defines = { ...(mat.defines || {}), USE_UV: '' };
  const u = { uTint: { value: new THREE.Color(0xffffff) }, uGrad: { value: opts.grad ?? 0.1 }, uNearFade: { value: opts.nearFade ?? 0 } };
  mat.userData.u = u;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, CAVE);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCaveW;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>' + CAVE_VS);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTint; uniform float uGrad, uNearFade;' + CAVE_FS)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        diffuseColor.rgb *= mix(1.0 - uGrad, 1.0 + uGrad * 0.4, vUv.y) * uTint;
        // カメラのすぐ前にある建物や大樹は、点々に透かして向こうが見えるようにする
        float camD = length(vViewPosition);
        if (camD < uNearFade) { float nz = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453); if (nz > (camD - 0.8) / (uNearFade - 0.8)) discard; }`)
      .replace('#include <opaque_fragment>', 'outgoingLight *= caveLight();\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'tamers-static-3';
  return mat;
}
