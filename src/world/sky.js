// 空・光・霧・昼夜・天気・ただようもの（雨・花びら・ホタル・木の葉）
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/util.js';

const C = (h) => new THREE.Color(h);
// 時刻ごとの色（時, 天頂, 地平, 太陽光, 太陽の強さ, 空の光, 地面の光, 光の強さ, 霧）
const KEYS = [
  [0, '#0a1430', '#24325c', '#8fa4ff', 0.35, '#3a4a80', '#1a2030', 0.62, '#1c2846'],
  [4.6, '#0e1a3a', '#2c3a68', '#8fa4ff', 0.35, '#3a4a80', '#1a2030', 0.62, '#22305a'],
  [5.6, '#4a5f9c', '#f2a98a', '#ffb88a', 1.1, '#9aa8d8', '#5a4a40', 0.9, '#d8a890'],
  [7.0, '#5b9ad8', '#f6dcb8', '#ffe2b8', 1.9, '#bcd8f0', '#6a7050', 1.05, '#e4dcc8'],
  [9.0, '#4f9be0', '#cfe8f4', '#fff4e0', 2.3, '#cfe6ff', '#78804a', 1.15, '#cfe2ec'],
  [15.5, '#4b96dc', '#d4ecf4', '#fff0d8', 2.25, '#cfe6ff', '#78804a', 1.15, '#d0e4ec'],
  [17.4, '#4a6aaa', '#f6b88a', '#ffc890', 1.7, '#d8c0c8', '#6a5a48', 1.0, '#ecc8a8'],
  [18.6, '#3a3f80', '#f08a62', '#ff9a6a', 1.0, '#a090b8', '#4a3a40', 0.85, '#c8907a'],
  [19.6, '#1c2452', '#5a4a78', '#9aa0ff', 0.45, '#5a5a90', '#20202a', 0.68, '#3a3a5e'],
  [21, '#0c1634', '#26345e', '#8fa4ff', 0.35, '#3a4a80', '#1a2030', 0.62, '#1e2a4a'],
  [24, '#0a1430', '#24325c', '#8fa4ff', 0.35, '#3a4a80', '#1a2030', 0.62, '#1c2846'],
];
const PRE = KEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
// 火山（世界2）：赤い逆光。夜は溶岩の照り返しで地面の光が赤い
const VKEYS = [
  [0, '#120a12', '#2a141c', '#ff9a6a', 0.3, '#5a3040', '#3a1410', 0.64, '#2a1418'],
  [4.6, '#160c16', '#341a22', '#ff9a6a', 0.3, '#5a3040', '#3a1410', 0.64, '#301a20'],
  [5.6, '#4a2a3a', '#e88a5a', '#ffb07a', 1.0, '#a07070', '#4a2a20', 0.9, '#c87a5a'],
  [7.0, '#7a4a48', '#f0a878', '#ffd0a0', 1.7, '#d0a090', '#5a3a2a', 1.0, '#d8a080'],
  [9.0, '#8c4a3e', '#e89a5e', '#ffe0b8', 2.05, '#e0b098', '#6a4030', 1.1, '#d89a70'],
  [15.5, '#8a4a40', '#eaa060', '#ffd8b0', 2.05, '#e0b098', '#6a4030', 1.1, '#d89a72'],
  [17.4, '#6a2e30', '#f08850', '#ffb880', 1.6, '#d08878', '#5a3028', 1.0, '#d07850'],
  [18.6, '#4a1e28', '#d86a40', '#ff9060', 1.0, '#a06060', '#4a2420', 0.85, '#a85a40'],
  [19.6, '#26101a', '#5a2a30', '#ff8a5a', 0.45, '#704050', '#3a1612', 0.68, '#4a2228'],
  [21, '#140a12', '#2c141c', '#ff9a6a', 0.35, '#5a3040', '#3a1410', 0.64, '#2a1418'],
  [24, '#120a12', '#2a141c', '#ff9a6a', 0.3, '#5a3040', '#3a1410', 0.64, '#2a1418'],
];
const VPRE = VKEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
// 砂漠（世界3）：金色の地平と強い日ざし。夜は深い藍
const DKEYS = [
  [0, '#0e1430', '#22305a', '#9aa8ff', 0.42, '#5a6aa0', '#3e3a4a', 0.8, '#22305a'],
  [4.6, '#121a3a', '#2c3a68', '#9aa8ff', 0.36, '#3a4a78', '#2a2a3a', 0.64, '#2a3864'],
  [5.6, '#5a5a98', '#f2a878', '#ffb880', 1.1, '#b0a0c8', '#6a5040', 0.92, '#e8b090'],
  [7.0, '#6aa0d8', '#f8d8a0', '#ffe2b0', 1.9, '#d8d0e0', '#8a7050', 1.06, '#f0d8b0'],
  [9.0, '#4f98dc', '#f6dca0', '#fff2d0', 2.35, '#e0e4f0', '#9a8058', 1.16, '#f2dcb0'],
  [15.5, '#4a94da', '#f6d898', '#fff0c8', 2.35, '#e0e4f0', '#9a8058', 1.16, '#f2d8a8'],
  [17.4, '#5a70b0', '#f8b878', '#ffc888', 1.75, '#e0c0b8', '#8a6448', 1.02, '#f0c090'],
  [18.6, '#3e3f86', '#f08a5a', '#ff9a62', 1.05, '#a890b8', '#5a4038', 0.86, '#d09070'],
  [19.6, '#1c2452', '#5a4a78', '#a0a0ff', 0.46, '#5a5a90', '#2a2430', 0.68, '#3a3a5e'],
  [21, '#0e1634', '#24325e', '#9aa8ff', 0.42, '#5a6aa0', '#3e3a4a', 0.8, '#22305a'],
  [24, '#0e1430', '#22305a', '#9aa8ff', 0.42, '#5a6aa0', '#3e3a4a', 0.8, '#22305a'],
];
const DPRE = DKEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
// 雪原（世界4）：うすい水色の空と白い地平。夜は静かな紺（オーロラが出る）
const SKEYS = [
  [0, '#081428', '#1a2c50', '#a0c0ff', 0.42, '#5a72a8', '#56627c', 0.82, '#1a2c50'],
  [4.6, '#0c1a32', '#22365e', '#a0c0ff', 0.34, '#4a6090', '#3a4660', 0.66, '#22365e'],
  [5.6, '#5a6aa8', '#f0b8b0', '#ffc8b0', 1.0, '#b8c0e0', '#8a8aa0', 0.92, '#e8c0c0'],
  [7.0, '#6ab0e8', '#e8f0f8', '#fff0e0', 1.8, '#d8e8ff', '#b0b8c8', 1.08, '#e8f0f8'],
  [9.0, '#58a8e8', '#e4f2fc', '#fffaf0', 2.15, '#e0f0ff', '#b8c4d4', 1.18, '#e6f2fa'],
  [15.5, '#56a4e4', '#e6f2fc', '#fff8ec', 2.1, '#e0f0ff', '#b8c4d4', 1.18, '#e6f2fa'],
  [17.4, '#5a78b8', '#f6c8b8', '#ffd0b0', 1.6, '#d8d0e0', '#a0a0b4', 1.04, '#f0d0c8'],
  [18.6, '#3a4888', '#e89a8a', '#ffa890', 1.0, '#a8a0c8', '#7a7a94', 0.88, '#c8a0a8'],
  [19.6, '#18264e', '#4a5a88', '#a0b0ff', 0.44, '#5a6a9a', '#4a5068', 0.7, '#3a4a70'],
  [21, '#0a162e', '#1e3058', '#a0c0ff', 0.42, '#5a72a8', '#56627c', 0.82, '#1e3058'],
  [24, '#081428', '#1a2c50', '#a0c0ff', 0.42, '#5a72a8', '#56627c', 0.82, '#1a2c50'],
];
const SPRE = SKEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
// 群島（世界5）：濃い青の空と、エメラルドがかった水色の地平。夕方は桃色、夜は深い藍
const MKEYS = [
  [0, '#081838', '#1a3a64', '#9ab8ff', 0.4, '#4a6aa0', '#2a3a50', 0.72, '#16325a'],
  [4.6, '#0c1e40', '#22426e', '#9ab8ff', 0.34, '#3a5a90', '#24324a', 0.64, '#1e3a64'],
  [5.6, '#4a62a8', '#f6b0a0', '#ffc0a0', 1.1, '#a8b8e0', '#6a6a70', 0.92, '#e8b8b0'],
  [7.0, '#3a98e8', '#bff0f2', '#fff0d8', 1.95, '#c8ecff', '#7a9a8a', 1.08, '#cdeef0'],
  [9.0, '#2a8ee8', '#aeeaf2', '#fff8e8', 2.35, '#d0f0ff', '#88a890', 1.18, '#bde8f0'],
  [15.5, '#2a8ae4', '#b4ecf2', '#fff4e0', 2.3, '#d0f0ff', '#88a890', 1.18, '#c0e8f0'],
  [17.4, '#4a70b8', '#f8b898', '#ffc898', 1.7, '#e0c8d0', '#7a7a70', 1.02, '#f0c8b0'],
  [18.6, '#34408a', '#f08a7a', '#ff9a7a', 1.0, '#a898c0', '#5a5060', 0.86, '#c89090'],
  [19.6, '#16285a', '#4a5a8a', '#a0b0ff', 0.46, '#5a6a9a', '#2a3448', 0.7, '#2e4270'],
  [21, '#0a1a3a', '#1e3a66', '#9ab8ff', 0.4, '#4a6aa0', '#2a3a50', 0.72, '#1a3660'],
  [24, '#081838', '#1a3a64', '#9ab8ff', 0.4, '#4a6aa0', '#2a3a50', 0.72, '#16325a'],
];
const MPRE = MKEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
// 地底洞（世界6）：空はなく闇の藍。光の強さは灯りの輪の中で見やすいように一定（暗さはシェーダーの uCaveDark で作る）。
// 地上の昼はほんの少し明るく、夜はほんの少し暗い
const CKEYS = [
  [0, '#04050a', '#090c18', '#ffe8c8', 1.25, '#b8c4e8', '#4a4058', 0.92, '#080b16'],
  [6, '#05060c', '#0b0f1c', '#ffeacc', 1.35, '#c0cae8', '#4c425a', 0.96, '#0a0d1a'],
  [12, '#06080e', '#0d1220', '#fff0d8', 1.45, '#c8d0ec', '#50465e', 1.0, '#0b101e'],
  [18, '#05060c', '#0b0f1c', '#ffeacc', 1.35, '#c0cae8', '#4c425a', 0.96, '#0a0d1a'],
  [24, '#04050a', '#090c18', '#ffe8c8', 1.25, '#b8c4e8', '#4a4058', 0.92, '#080b16'],
];
const CPRE = CKEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
// 空島（世界7）：雲の上の澄んだ濃い青と、白くかすむ地平（下は雲海）。地面の光は雲の照り返しで明るい。夕方は金と桃色、夜は星の多い藍
const ZKEYS = [
  [0, '#08163a', '#26386c', '#a0b8ff', 0.42, '#4a5e98', '#3a4460', 0.74, '#22356a'],
  [4.6, '#0c1a40', '#2e4478', '#a0b8ff', 0.36, '#43588e', '#343e58', 0.68, '#283e72'],
  [5.6, '#4c66b4', '#f8bcae', '#ffc6a2', 1.15, '#bcc4ea', '#9a90a4', 0.96, '#f2c4bc'],
  [7.0, '#3c96f2', '#eaeef8', '#fff0dc', 2.0, '#d4eaff', '#c8ccd8', 1.12, '#e6eef8'],
  [9.0, '#2e8cf0', '#d6eefc', '#fffaf0', 2.35, '#dcf0ff', '#d0d6e2', 1.2, '#d8eefa'],
  [15.5, '#2c88ec', '#daf0fc', '#fff6e8', 2.3, '#dcf0ff', '#d0d6e2', 1.2, '#daeffa'],
  [17.4, '#4472c2', '#fcc8a2', '#ffcc94', 1.75, '#ead2d2', '#b8a8a8', 1.04, '#f8d2b4'],
  [18.6, '#36469a', '#f89a7c', '#ffa27a', 1.05, '#b4a2ca', '#887e96', 0.88, '#e2a29a'],
  [19.6, '#182a62', '#585c9a', '#a8b0ff', 0.46, '#5a6aa2', '#3c4260', 0.7, '#384a80'],
  [21, '#0a1a3e', '#283c72', '#a0b8ff', 0.42, '#4a5e98', '#3a4460', 0.74, '#24376e'],
  [24, '#08163a', '#26386c', '#a0b8ff', 0.42, '#4a5e98', '#3a4460', 0.74, '#22356a'],
];
const ZPRE = ZKEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
// 魔界（世界8）：昼も深い紫の空と、北西の空にかかる大きな月。夕方は紅、夜はさらに深い紫（光は月から）
const AKEYS = [
  [0, '#0e0618', '#2c143c', '#c8a8ff', 0.62, '#5a4088', '#2e1c36', 0.8, '#1e1028'],
  [4.6, '#100720', '#301644', '#c8a8ff', 0.6, '#5a4088', '#2e1c36', 0.78, '#221230'],
  [5.6, '#2a1648', '#9a4a7a', '#ff9ab8', 0.9, '#7a5a9a', '#3a2438', 0.88, '#5a3060'],
  [7.0, '#3a2060', '#b07ab0', '#ffd0e8', 1.25, '#9a80c0', '#4a3448', 0.98, '#7a5a8a'],
  [9.0, '#3e2468', '#a880c0', '#f4e0ff', 1.45, '#a890d0', '#504058', 1.04, '#806898'],
  [15.5, '#3c2266', '#a87ec0', '#f4e0ff', 1.45, '#a890d0', '#504058', 1.04, '#806898'],
  [17.4, '#3a1a50', '#d06a8a', '#ffb0a0', 1.2, '#a07898', '#4a2e40', 0.96, '#9a5070'],
  [18.6, '#28103e', '#9a3a6a', '#ff8a9a', 0.85, '#7a5080', '#3a2034', 0.86, '#6a2e54'],
  [19.6, '#160a26', '#4a2058', '#c8a0ff', 0.66, '#5e4084', '#2e1c36', 0.8, '#2e1640'],
  [21, '#0e0618', '#2c143c', '#c8a8ff', 0.62, '#5a4088', '#2e1c36', 0.8, '#1e1028'],
  [24, '#0e0618', '#2c143c', '#c8a8ff', 0.62, '#5a4088', '#2e1c36', 0.8, '#1e1028'],
];
const APRE = AKEYS.map((k) => ({ h: k[0], top: C(k[1]), hor: C(k[2]), sun: C(k[3]), si: k[4], sky: C(k[5]), gnd: C(k[6]), hi: k[7], fog: C(k[8]) }));
const ABYSS_MOON = new THREE.Vector3(-0.42, 0.42, -0.8).normalize();       // 玉座（北西）の上の空
const ABYSS_LIGHT = new THREE.Vector3(-0.38, 0.8, -0.46).normalize();
const BLOOD = { top: C('#2a0608'), hor: C('#7a1e28'), fog: C('#4a1018'), sky: C('#a04050'), sun: C('#ff7a6a'), moon: C('#ff5a4a') };
const CAVE_LIGHT = new THREE.Vector3(0.35, 1.0, 0.45).normalize();
const ERUPT = { top: C('#3a0e0e'), hor: C('#f06a2a'), fog: C('#a8402a'), sky: C('#ff8a5a') };
const DOOM = { top: C('#06020a'), hor: C('#2a0e3c'), fog: C('#140820'), sky: C('#3a2050') };
const SANDC = C('#c8a070'), SNOWC = C('#dfe8f2');

/** 調整：nightLift＝夜の明るさの上乗せ（0 で前と同じ暗さ・1 がいま） */
export const SKYTUNE = { nightLift: 1 };

export function periodOf(hour) {
  if (hour >= 5 && hour < 9) return 'morning';
  if (hour >= 9 && hour < 16) return 'day';
  if (hour >= 16 && hour < 19) return 'evening';
  return 'night';
}

const DOME_VS = /* glsl */`
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const DOME_FS = /* glsl */`
uniform vec3 uTop, uHor, uSunCol, uSunDir, uMoonDir, uCloudCol, uStarCol, uRbDir, uMoonCol;
uniform float uStars, uTime, uCloud, uSunVis, uMoonVis, uFogMix, uAurora, uCloudA, uRainbow, uMoonBig;
varying vec3 vDir;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for(int i=0;i<4;i++){ v += a*noise(p); p *= 2.03; a *= 0.5; } return v; }
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  float t = pow(clamp(h, 0.0, 1.0), 0.55);
  vec3 col = mix(uHor, uTop, t);
  col = mix(col, uHor * 0.92, smoothstep(0.0, -0.25, h));
  // 太陽
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunCol * (pow(sd, 900.0) * 3.0 + pow(sd, 18.0) * 0.35 + pow(sd, 4.0) * 0.12) * uSunVis;
  // 月（魔界の月は大きく、色を変えられる）
  float md = max(dot(d, uMoonDir), 0.0);
  float mdisk = smoothstep(mix(0.9993, 0.9955, uMoonBig), mix(0.9996, 0.9962, uMoonBig), md);
  float mshade = mix(1.0, 0.82 + 0.18 * smoothstep(0.35, 0.75, noise(d.xy * 260.0 + d.z * 90.0)), uMoonBig);
  col += uMoonCol * (mdisk * mix(1.2, 1.05, uMoonBig) * mshade + pow(md, mix(60.0, 10.0, uMoonBig)) * mix(0.12, 0.3, uMoonBig)) * uMoonVis;
  // 星
  if (uStars > 0.01 && h > 0.0) {
    vec2 sp = d.xz / (d.y + 0.3) * 60.0;
    vec2 cell = floor(sp);
    float r = hash(cell);
    float tw = 0.6 + 0.4 * sin(uTime * 2.0 + r * 40.0);
    float star = step(0.985, r) * smoothstep(0.35, 0.0, length(fract(sp) - 0.5)) * tw;
    col += uStarCol * star * uStars * smoothstep(0.0, 0.25, h);
  }
  // 雲（ふんわりした手描き風）。オーロラの夜は雲がうすい
  if (h > -0.05) {
    vec2 cp = d.xz / (d.y + 0.18) * 1.4 + vec2(uTime * 0.008, uTime * 0.003);
    float n = fbm(cp * 1.3);
    float c = smoothstep(0.52 - uCloud * 0.22, 0.78 - uCloud * 0.2, n) * smoothstep(-0.05, 0.25, h);
    vec3 cc = mix(uCloudCol, uCloudCol * 0.78 + uHor * 0.2, smoothstep(0.6, 0.95, n));
    col = mix(col, cc, c * 0.85 * (1.0 - uAurora * 0.8) * uCloudA);
  }
  // オーロラ（世界4の夜）：ゆれる光のカーテン
  if (uAurora > 0.01 && h > 0.02) {
    float band = sin(d.x * 2.6 + uTime * 0.07 + sin(d.z * 1.7 + uTime * 0.05) * 1.6);
    float band2 = sin(d.z * 2.2 - uTime * 0.05 + sin(d.x * 1.3 + uTime * 0.04) * 1.4);
    float yk = smoothstep(0.03, 0.26, h) * (1.0 - smoothstep(0.55, 0.92, h));
    float curtain = 0.55 + 0.45 * sin(d.x * 38.0 + d.z * 22.0 + uTime * 0.5);
    float a = max(smoothstep(0.05, 1.0, band), smoothstep(0.35, 1.0, band2) * 0.7) * yk * curtain;
    vec3 ac = mix(vec3(0.35, 1.0, 0.68), vec3(0.78, 0.52, 1.0), smoothstep(0.18, 0.6, h));
    col += ac * a * uAurora * 1.35;
  }
  // 虹（世界7の虹の天気）：太陽と反対がわの空に、7色の弧
  if (uRainbow > 0.01 && h > -0.08) {
    float ra = acos(clamp(dot(d, uRbDir), -1.0, 1.0));
    float k = (ra - 0.66) / 0.1;
    if (k > 0.0 && k < 1.0) {
      vec3 rc = clamp(abs(mod(k * 0.82 * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      rc = mix(vec3(1.0), rc, 0.8);
      float e = smoothstep(0.0, 0.14, k) * smoothstep(1.0, 0.86, k) * smoothstep(-0.08, 0.12, h);
      col = mix(col, col + rc * 0.55, e * uRainbow);
    }
  }
  col = mix(col, uHor, uFogMix * (1.0 - smoothstep(0.0, 0.5, h)));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export class Sky {
  constructor(scene, opt = {}) {
    this.scene = scene;
    this.opt = opt;
    this.hour = opt.hour ?? 10;
    this.weather = opt.weather || 'sunny';
    this.wx = { rain: 0, fog: 0, wind: 0, sand: 0, snow: 0, miasma: 0, ember: 0 };
    this.aurora = 0; this.auroraTarget = 0; this.flash = 0;
    this.blood = 0; this.bloodTarget = 0;          // 赤い月（世界8）：場面が bloodTarget を決める
    this.doom = 0; this.doomTarget = 0;            // 魔竜王の第3段階：昼でも空が闇にのまれる
    const geo = new THREE.SphereGeometry(500, 32, 16);
    this.u = {
      uTop: { value: C('#4f9be0') }, uHor: { value: C('#cfe8f4') }, uSunCol: { value: C('#fff4e0') },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uCloudCol: { value: C('#ffffff') }, uStars: { value: 0 }, uTime: { value: 0 }, uCloud: { value: 0.3 },
      uSunVis: { value: 1 }, uMoonVis: { value: 0 }, uFogMix: { value: 0 }, uAurora: { value: 0 },
      uStarCol: { value: C('#fff5e6') }, uCloudA: { value: 1 },
      uRainbow: { value: 0 }, uRbDir: { value: new THREE.Vector3(0, 0.3, 1).normalize() },
      uMoonCol: { value: new THREE.Color(1.0, 0.97, 0.88) }, uMoonBig: { value: 0 },
    };
    this.abyss = opt.palette === 'abyss';
    this.rainbow = 0; this.rainbowTarget = 0;     // 虹（世界7）：場面が rainbowTarget を決める
    this.cave = opt.palette === 'cave';
    this.pulse = 0;          // 地脈の脈動（世界6）：洞窟じゅうが一瞬明るくなる
    this.dome = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: DOME_VS, fragmentShader: DOME_FS, side: THREE.BackSide, depthWrite: false, fog: false }));
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);
    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x78804a, 1.1);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sunTarget = new THREE.Object3D();
    this.sun.target = this.sunTarget;
    scene.add(this.hemi, this.sun, this.sunTarget);
    this.fog = new THREE.Fog(0xcfe2ec, opt.fogNear ?? 60, opt.fogFar ?? 210);
    scene.fog = this.fog;
    this.baseFog = [opt.fogNear ?? 60, opt.fogFar ?? 210];
    this.tint = new THREE.Color(1, 1, 1);
    this.particles = [];
    this.pre = opt.palette === 'volcano' ? VPRE : opt.palette === 'desert' ? DPRE : opt.palette === 'snow' ? SPRE : opt.palette === 'sea' ? MPRE : opt.palette === 'cave' ? CPRE : opt.palette === 'skyisle' ? ZPRE : opt.palette === 'abyss' ? APRE : PRE;
    // 紫の火の粉（世界8）：いつも少し立ちのぼり、「紫炎の雨」の日は空から降りそそぐ
    if (opt.violet) {
      this.violet = new Drift({ count: 150, color1: '#C080FF', color2: '#FF6AD0', size: 0.22, fall: -0.55, box: 44 }); this.violet.obj.material.blending = THREE.AdditiveBlending; scene.add(this.violet.obj);
      this.violetRain = new Drift({ count: 520, color1: '#D8A0FF', color2: '#FF7AE0', size: 0.24, fall: 1.25, box: 42 }); this.violetRain.obj.material.blending = THREE.AdditiveBlending; scene.add(this.violetRain.obj);
    }
    // 白い羽根（世界7）：風に乗ってゆっくり舞う（風の日・突風のときに増える）
    if (opt.feathers) { this.feathers = new Drift({ count: 130, color1: '#FFFFFF', color2: '#DDF2FF', size: 0.42, fall: 0.32, box: 48 }); scene.add(this.feathers.obj); }
    // 胞子（世界6）：光る粒がゆっくり立ちのぼる（いつも少し、胞子の季節はたくさん）
    if (opt.spores) { this.spores = new Drift({ count: 360, color1: '#C8FFB0', color2: '#D2B4FF', size: 0.2, fall: -0.22, box: 38 }); this.spores.obj.material.blending = THREE.AdditiveBlending; scene.add(this.spores.obj); }
    this.eruptK = 0;
    // 砂嵐の砂（世界3）・雪（世界4）
    if (opt.sand) { this.sandP = new Drift({ count: 760, color1: '#D8B880', color2: '#B88C5C', size: 0.3, fall: 0.25, box: 40 }); scene.add(this.sandP.obj); }
    if (opt.snow) { this.snowP = new Drift({ count: 640, color1: '#FFFFFF', color2: '#DCEAF6', size: 0.3, fall: 1.1, box: 46 }); scene.add(this.snowP.obj); }
    if (opt.rain !== false) { this.rain = new Rain(); scene.add(this.rain.obj); }
    if (opt.petals) { this.petals = new Drift({ count: 160, color1: '#F7A8C2', color2: '#FFFFFF', size: 0.32, fall: 0.5, box: 46 }); scene.add(this.petals.obj); }
    if (opt.leaves !== false) { this.leaves = new Drift({ count: 120, color1: '#9CCB6E', color2: '#E8D07A', size: 0.36, fall: 0.8, box: 50 }); scene.add(this.leaves.obj); }
    // 灰（灰降りの天気）と火の粉（いつも少し舞う・噴火で増える）
    if (opt.ash) { this.ash = new Drift({ count: 420, color1: '#C8C0BA', color2: '#9A908C', size: 0.26, fall: 0.9, box: 48 }); scene.add(this.ash.obj); }
    if (opt.embers) { this.embers = new Drift({ count: 110, color1: '#FFB24A', color2: '#FF6A2B', size: 0.22, fall: -0.7, box: 44 }); this.embers.obj.material.blending = THREE.AdditiveBlending; scene.add(this.embers.obj); }
    if (opt.fireflies !== false) { this.flies = new Fireflies(); scene.add(this.flies.obj); }
    this.night = 0;
    this.apply(true);
  }

  setTime(hour) { this.hour = ((hour % 24) + 24) % 24; }
  setWeather(w) { this.weather = w; }
  /** 稲光（嵐の日に場面から呼ぶ） */
  lightning() { this.flash = 1; }
  period() { return periodOf(this.hour); }

  apply(instant = false, dt = 0) {
    const hr = this.hour;
    const PR = this.pre || PRE;
    let i = 0;
    while (i < PR.length - 2 && PR[i + 1].h <= hr) i++;
    const a = PR[i], b = PR[i + 1];
    const t = clamp((hr - a.h) / (b.h - a.h));
    const top = a.top.clone().lerp(b.top, t), hor = a.hor.clone().lerp(b.hor, t);
    const sunC = a.sun.clone().lerp(b.sun, t);
    let si = lerp(a.si, b.si, t), hi = lerp(a.hi, b.hi, t);
    const skyC = a.sky.clone().lerp(b.sky, t), gndC = a.gnd.clone().lerp(b.gnd, t);
    const fogC = a.fog.clone().lerp(b.fog, t);
    // 天気の度合いをゆっくり変える
    const k = instant ? 1 : 1 - Math.exp(-dt * 0.6);
    const W = this.weather;
    // 砂嵐（sand）は砂色のかすみ＋強い風、雪（snow）は白いかすみ、吹雪（blizzard）は濃い白いかすみ＋強い風、嵐（storm）は雨＋強い風＋暗い空
    // 魔界（世界8）：黒い霧（miasma）は暗い霧、紫炎の雨（ember）は火の粉が降る
    const tgt = {
      rain: W === 'rain' || W === 'storm' ? 1 : 0,
      fog: W === 'fog' ? 1 : W === 'miasma' ? 0.8 : W === 'sand' ? 0.8 : W === 'blizzard' ? 0.85 : W === 'snow' ? 0.3 : W === 'storm' ? 0.45 : W === 'ember' ? 0.15 : 0,
      wind: W === 'wind' || W === 'storm' ? 1 : W === 'sand' ? 0.9 : W === 'blizzard' ? 1 : 0,
      sand: W === 'sand' ? 1 : 0,
      snow: W === 'snow' ? 0.55 : W === 'blizzard' ? 1 : 0,
      miasma: W === 'miasma' ? 1 : 0,
      ember: W === 'ember' ? 1 : 0,
    };
    for (const key of ['rain', 'fog', 'wind', 'sand', 'snow', 'miasma', 'ember']) this.wx[key] = (this.wx[key] || 0) + (tgt[key] - (this.wx[key] || 0)) * k;
    const { rain, fog, wind, sand, snow } = this.wx;
    const day = 1 - this.nightness(hr);
    const gray = C(W === 'storm' ? '#4a5664' : '#8a96a4');
    const dull = rain * 0.55 + (this.abyss ? 0 : fog * 0.35 * (1 - sand) * (1 - snow)) + (W === 'storm' ? 0.25 : 0);
    // 赤い月（夜だけ）：空・霧・光が紅に染まる
    this.blood += (this.bloodTarget * this.nightness(hr) - this.blood) * (instant ? 1 : Math.min(1, dt * 0.3));
    if (this.blood > 0.001) {
      const bk = this.blood;
      top.lerp(BLOOD.top, bk * 0.8); hor.lerp(BLOOD.hor, bk * 0.75); fogC.lerp(BLOOD.fog, bk * 0.7); skyC.lerp(BLOOD.sky, bk * 0.5); sunC.lerp(BLOOD.sun, bk * 0.6);
    }
    if (this.flash > 0) { this.flash = Math.max(0, this.flash - dt * 3); }
    top.lerp(gray.clone().multiplyScalar(0.9 + 0.4 * day), dull * 0.7);
    hor.lerp(C('#b8c2cc').multiplyScalar(0.5 + 0.5 * day), dull * 0.6);
    if (sand > 0.01) { top.lerp(SANDC.clone().multiplyScalar(0.35 + 0.65 * day), sand * 0.6); hor.lerp(SANDC.clone().multiplyScalar(0.4 + 0.6 * day), sand * 0.75); }
    if (snow > 0.01) { top.lerp(SNOWC.clone().multiplyScalar(0.3 + 0.7 * day), snow * 0.5); hor.lerp(SNOWC.clone().multiplyScalar(0.35 + 0.65 * day), snow * 0.7); }
    fogC.lerp(hor, 0.5 + fog * 0.3);
    // オーロラ（晴れた夜にだけ。場面が auroraTarget を決める）
    this.aurora += (this.auroraTarget * this.nightness(hr) * (1 - fog) - this.aurora) * (instant ? 1 : Math.min(1, dt * 0.4));
    this.u.uAurora.value = this.aurora;
    // 虹（昼だけ。太陽と反対がわ、少し上に弧の中心）
    this.rainbow += (this.rainbowTarget * (1 - this.nightness(hr)) * (1 - rain) - this.rainbow) * (instant ? 1 : Math.min(1, dt * 0.35));
    this.u.uRainbow.value = this.rainbow;
    // 噴火：空が真っ赤に染まる
    if (this.eruptK > 0.001) {
      const e = this.eruptK;
      top.lerp(ERUPT.top, e * 0.85); hor.lerp(ERUPT.hor, e * 0.8); fogC.lerp(ERUPT.fog, e * 0.7); skyC.lerp(ERUPT.sky, e * 0.5);
    }
    si *= (1 - rain * 0.55 - fog * 0.35) * 0.8;    // 明るすぎて色が白くとばないように
    hi *= (1 - rain * 0.12) * 0.86;
    // 夜を少し明るく（版7.4）：月明かりと空の光を強め、地面の照り返しを空の色に寄せ、空と霧も少し明るく。地底洞は灯りの輪で遊ぶので変えない
    const nl = this.cave ? 0 : this.nightness(hr) * SKYTUNE.nightLift;
    if (nl > 0.001) {
      si *= 1 + 0.6 * nl; hi *= 1 + 0.55 * nl;
      gndC.lerp(skyC, 0.4 * nl); skyC.multiplyScalar(1 + 0.2 * nl);
      top.multiplyScalar(1 + 0.25 * nl); hor.multiplyScalar(1 + 0.35 * nl); fogC.multiplyScalar(1 + 0.45 * nl);
    }
    // 終焉の闇（魔竜王の第3段階）：空も霧も黒紫に沈み、光が弱くなる
    this.doom += (this.doomTarget - this.doom) * (instant ? 1 : Math.min(1, dt * 0.8));
    if (this.doom > 0.001) {
      const d = this.doom;
      top.lerp(DOOM.top, d * 0.9); hor.lerp(DOOM.hor, d * 0.85); fogC.lerp(DOOM.fog, d * 0.8); skyC.lerp(DOOM.sky, d * 0.6);
      si *= 1 - 0.55 * d; hi *= 1 - 0.4 * d;
    }
    // 稲光（嵐）：一瞬、空と光が白く明るくなる
    if (this.flash > 0) {
      const fl = this.flash;
      top.lerp(C('#e8eeff'), fl * 0.6); hor.lerp(C('#f4f6ff'), fl * 0.5); fogC.lerp(C('#c8d0e8'), fl * 0.4);
      hi += fl * 1.4;
    }
    this.u.uTop.value.copy(top); this.u.uHor.value.copy(hor);
    this.u.uSunCol.value.copy(sunC);
    this.u.uCloud.value = 0.25 + rain * 0.75 + fog * 0.3 + wind * 0.2;
    this.u.uCloudCol.value.copy(C('#ffffff').lerp(C('#8a94a2'), rain * 0.8).lerp(hor, 0.25).multiplyScalar(0.45 + 0.55 * (1 - this.nightness(hr) * 0.8)));
    this.u.uFogMix.value = fog * 0.8 + rain * 0.3;
    // 太陽と月の向き（6時に東、12時に真上、18時に西）
    const ang = (hr - 6) / 12 * Math.PI;
    const sd = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0.35).normalize();
    this.u.uSunDir.value.copy(sd);
    const md = new THREE.Vector3(-Math.cos(ang), -Math.sin(ang), -0.3).normalize();
    this.u.uMoonDir.value.copy(md);
    this.u.uRbDir.value.set(-sd.x, Math.max(0.08, -sd.y + 0.35), -sd.z).normalize();
    this.night = this.nightness(hr);
    this.u.uSunVis.value = clamp(sd.y * 6 + 0.2) * (1 - rain * 0.9 - fog * 0.6);
    this.u.uMoonVis.value = clamp(md.y * 5) * (1 - rain * 0.95 - fog * 0.7);
    this.u.uStars.value = this.night * (1 - rain - fog * 0.8);
    // 光：昼は太陽、夜は月明かり
    const lightDir = sd.y > 0.05 ? sd : md.clone().setY(Math.max(0.3, md.y));
    this.lightDir = lightDir;
    this.sun.color.copy(sunC);
    this.sun.intensity = si;
    this.hemi.color.copy(skyC); this.hemi.groundColor.copy(gndC); this.hemi.intensity = hi;
    this.fog.color.copy(fogC);
    // 砂嵐と吹雪は、見通しがぐっとせまくなる
    const storm = Math.max(sand || 0, clamp(((snow || 0) - 0.55) / 0.45));
    const fn = this.baseFog[0] * (1 - fog * 0.85) * (1 - rain * 0.35) * (1 - storm * 0.6);
    const ff = this.baseFog[1] * (1 - fog * 0.7) * (1 - rain * 0.3) * (1 - storm * 0.55);
    this.fog.near = fn; this.fog.far = Math.max(fn + 20, ff);
    // 地底洞：太陽・月・雲はない。天井の光る虫（星の代わり）と、地脈の脈動
    if (this.cave) {
      const p = this.pulse || 0;
      this.u.uSunVis.value = 0; this.u.uMoonVis.value = 0; this.u.uCloudA.value = 0; this.u.uFogMix.value = 0;
      this.u.uStars.value = 0.85; this.u.uStarCol.value.set('#a8fff0');
      this.lightDir = CAVE_LIGHT;
      this.hemi.intensity = hi + p * 0.45;
      if (p > 0.001) { this.fog.color.lerp(C('#1c3048'), p * 0.6); this.u.uHor.value.lerp(C('#1c3048'), p * 0.5); }
      this.fog.near = this.baseFog[0] * (1 + p * 0.8); this.fog.far = this.baseFog[1] * (1 + p * 0.6);
    } else this.u.uCloudA.value = 1;
    // 魔界：太陽は見えず、北西の空に大きな月がいつもかかる。光は月から。黒い霧は霧と地平を紫黒に
    if (this.abyss) {
      const m = this.wx.miasma || 0;
      this.u.uSunVis.value = 0;
      this.u.uMoonDir.value.copy(ABYSS_MOON);
      this.u.uMoonBig.value = 1;
      this.u.uMoonVis.value = (1 - fog * 0.55) * (0.75 + 0.25 * this.night);
      this.u.uMoonCol.value.set('#E8D8FF').lerp(BLOOD.moon, this.blood);
      this.u.uStars.value = (0.35 + 0.55 * this.night) * (1 - fog * 0.8);
      this.u.uStarCol.value.set('#E8D0FF');
      this.u.uCloudCol.value.copy(hor).multiplyScalar(0.55).lerp(C('#3a2050'), 0.4);
      this.lightDir = ABYSS_LIGHT;
      if (m > 0.001) {
        this.fog.color.lerp(C('#140a1c'), m * 0.7);
        this.u.uHor.value.lerp(C('#1e1028'), m * 0.55);
        this.u.uTop.value.lerp(C('#120818'), m * 0.35);
        this.hemi.intensity *= 1 - m * 0.12;
      }
    } else this.u.uMoonBig.value = 0;
    this.windK = 1 + wind * 1.8 + rain * 0.6;
  }

  nightness(hr) {
    if (hr >= 20 || hr < 4.5) return 1;
    if (hr < 6.5) return 1 - smoothstep(4.5, 6.5, hr);
    if (hr > 18) return smoothstep(18, 20, hr);
    return 0;
  }

  update(dt, t, center) {
    this.u.uTime.value = t;
    this.apply(false, dt);
    if (center) {
      this.dome.position.copy(center);
      this.sun.position.copy(center).addScaledVector(this.lightDir, 60);
      this.sunTarget.position.copy(center);
      if (this.rain) this.rain.update(t, center, this.wx.rain);
      if (this.petals) this.petals.update(t, center, 1, this.windK);
      if (this.leaves) this.leaves.update(t, center, this.wx.wind, this.windK);
      if (this.ash) this.ash.update(t, center, Math.min(1, this.wx.rain + this.wx.fog * 0.6 + this.eruptK * 0.5), 0.35 + this.wx.wind * 0.6);
      if (this.embers) this.embers.update(t, center, 0.35 + this.night * 0.35 + this.eruptK * 0.6, 0.25);
      if (this.flies) this.flies.update(t, center, this.night * (1 - this.wx.rain), this.flyZones);
      if (this.sandP) this.sandP.update(t, center, this.wx.sand * 0.9 + this.wx.wind * 0.1, 3 + this.wx.sand * 6);
      if (this.snowP) this.snowP.update(t, center, this.wx.snow, 0.6 + this.wx.wind * 5);
      if (this.spores) this.spores.update(t, center, this.sporeAmt ?? 0.3, 0.25);
      if (this.feathers) this.feathers.update(t, center, this.featherAmt ?? (0.25 + this.wx.wind * 0.75), 0.6 + this.wx.wind * 2.4 + (this.gust || 0) * 3);
      if (this.violet) this.violet.update(t, center, Math.min(1, 0.3 + this.night * 0.25 + this.blood * 0.4 + (this.violetBoost || 0)), 0.3);
      if (this.violetRain) this.violetRain.update(t, center, this.wx.ember || 0, 0.45);
    }
  }

  dispose() {
    this.scene.remove(this.dome, this.hemi, this.sun, this.sunTarget);
    for (const p of [this.rain, this.petals, this.leaves, this.flies, this.ash, this.embers, this.sandP, this.snowP, this.spores, this.feathers, this.violet, this.violetRain]) if (p) { this.scene.remove(p.obj); p.obj.geometry.dispose(); p.obj.material.dispose(); }
    this.dome.geometry.dispose(); this.dome.material.dispose();
  }
}

// ---------------------------------------------------------------- 雨（線をシェーダーで落とす）
class Rain {
  constructor(n = 1400) {
    const pos = new Float32Array(n * 6), seed = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) {
      const s = [Math.random(), Math.random(), Math.random(), Math.random()];
      for (let v = 0; v < 2; v++) { seed.set(s, (i * 2 + v) * 4); pos[(i * 2 + v) * 3 + 1] = v; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.u = { uTime: { value: 0 }, uC: { value: new THREE.Vector3() }, uA: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, fog: false,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uTime; uniform vec3 uC; varying float vA;
        void main(){ float B = 34.0, H = 22.0;
          vec3 p = vec3((aSeed.x - 0.5) * B, 0.0, (aSeed.y - 0.5) * B);
          p.x = mod(p.x - uC.x + B * 0.5, B) - B * 0.5 + uC.x;
          p.z = mod(p.z - uC.z + B * 0.5, B) - B * 0.5 + uC.z;
          float y = mod(aSeed.z * H - uTime * (16.0 + aSeed.w * 6.0), H);
          p.y = uC.y - 4.0 + y + position.y * 0.9;
          p.x += position.y * 0.18;
          vA = 0.35 + 0.4 * aSeed.w;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: /* glsl */`uniform float uA; varying float vA; void main(){ gl_FragColor = vec4(0.8, 0.86, 0.95, vA * uA); }`,
    });
    this.obj = new THREE.LineSegments(g, m);
    this.obj.frustumCulled = false;
    this.obj.renderOrder = 5;
  }
  update(t, c, amt) { this.u.uTime.value = t; this.u.uC.value.copy(c); this.u.uA.value = amt; this.obj.visible = amt > 0.02; }
}

// ---------------------------------------------------------------- 花びら・木の葉
class Drift {
  constructor({ count, color1, color2, size, fall, box }) {
    const n = count;
    const pos = new Float32Array(n * 3), seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.u = { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: { value: 0 }, uC: { value: new THREE.Vector3() }, uA: { value: 0 }, uW: { value: 1 }, uSize: { value: size * 260 }, uC1: { value: C(color1) }, uC2: { value: C(color2) }, uFall: { value: fall }, uBox: { value: box } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, fog: true,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uTime, uW, uSize, uFall, uBox; uniform vec3 uC; varying vec4 vS; varying float vRot;
        #include <fog_pars_vertex>
        void main(){ float B = uBox, H = 16.0; float t = uTime;
          vec3 p = vec3(aSeed.x * B, 0.0, aSeed.y * B);
          p.x += t * (0.8 + aSeed.w) * uW; p.z += t * 0.35 * uW;
          p.x += sin(t * (0.6 + aSeed.z) + aSeed.w * 30.0) * 1.2;
          p.x = mod(p.x - uC.x + B * 0.5, B) - B * 0.5 + uC.x;
          p.z = mod(p.z - uC.z + B * 0.5, B) - B * 0.5 + uC.z;
          p.y = uC.y - 2.0 + mod(aSeed.z * H - t * uFall * (0.6 + aSeed.w), H);
          vec4 mvPosition = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = uSize / -mvPosition.z;
          vS = aSeed; vRot = t * (1.0 + aSeed.w * 2.0) + aSeed.x * 20.0;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uA; uniform vec3 uC1, uC2; varying vec4 vS; varying float vRot;
        #include <fog_pars_fragment>
        void main(){ vec2 q = gl_PointCoord - 0.5; float c = cos(vRot), s = sin(vRot); q = mat2(c, -s, s, c) * q;
          q.y *= 1.0 + 0.8 * abs(sin(vRot * 0.7));
          float d = length(q * vec2(1.0, 2.0));
          if (d > 0.42) discard;
          vec3 col = mix(uC1, uC2, step(0.6, vS.z));
          gl_FragColor = vec4(col * (0.85 + 0.3 * (0.42 - d)), uA * smoothstep(0.42, 0.3, d));
          #include <fog_fragment>
        }`,
    });
    this.obj = new THREE.Points(g, m);
    this.obj.frustumCulled = false;
  }
  update(t, c, amt, wind) {
    this.u.uTime.value = t; this.u.uC.value.copy(c);
    if (!Number.isFinite(this.u.uA.value)) this.u.uA.value = 0;     // 数でない値が入っても、つぎのフレームで戻す
    if (Number.isFinite(amt)) this.u.uA.value += (amt - this.u.uA.value) * 0.03;
    this.u.uW.value = wind; this.obj.visible = this.u.uA.value > 0.02;
  }
}

// ---------------------------------------------------------------- ホタル（夜の森と水辺）
class Fireflies {
  constructor(n = 90) {
    const pos = new Float32Array(n * 3), seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.u = { uTime: { value: 0 }, uC: { value: new THREE.Vector3() }, uA: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uTime; uniform vec3 uC; varying float vB;
        void main(){ float B = 40.0; float t = uTime * 0.3;
          vec3 p = vec3(aSeed.x * B + sin(t * (1.0 + aSeed.z) + aSeed.w * 10.0) * 2.0, 0.0, aSeed.y * B + cos(t * (0.8 + aSeed.w) + aSeed.z * 10.0) * 2.0);
          p.x = mod(p.x - uC.x + B * 0.5, B) - B * 0.5 + uC.x;
          p.z = mod(p.z - uC.z + B * 0.5, B) - B * 0.5 + uC.z;
          p.y = uC.y - 0.5 + aSeed.z * 2.5 + sin(uTime * (0.7 + aSeed.x) + aSeed.y * 20.0) * 0.5;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          vB = pow(0.5 + 0.5 * sin(uTime * (1.5 + aSeed.w * 2.0) + aSeed.x * 40.0), 3.0);
          gl_PointSize = (40.0 + 30.0 * vB) / -mv.z * 6.0; }`,
      fragmentShader: /* glsl */`uniform float uA; varying float vB; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); a = a * a;
        gl_FragColor = vec4(vec3(0.75, 1.0, 0.45) * (0.4 + vB), a * uA * (0.25 + 0.75 * vB)); }`,
    });
    this.obj = new THREE.Points(g, m);
    this.obj.frustumCulled = false;
  }
  update(t, c, amt) { this.u.uTime.value = t; this.u.uC.value.copy(c); this.u.uA.value += (amt - this.u.uA.value) * 0.02; this.obj.visible = this.u.uA.value > 0.02; }
}
