// 小さな道具：数値・乱数・角度・イージング・待ち時間
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, x) => clamp((x - a) / (b - a));
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randi = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const chance = (p) => Math.random() < p;
export const TAU = Math.PI * 2;
export const angleDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
export const lerpAngle = (a, b, t) => a + angleDiff(a, b) * t;
export const dampAngle = (a, b, lambda, dt) => a + angleDiff(a, b) * (1 - Math.exp(-lambda * dt));
export const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
export const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
export const easeInOut = (x) => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const dist2 = (ax, az, bx, bz) => { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; };
export const dist = (ax, az, bx, bz) => Math.sqrt(dist2(ax, az, bx, bz));

/** 重み付きで1つ選ぶ：[{w, v}] */
export function weighted(list) {
  let tot = 0;
  for (const it of list) tot += Math.max(0, it.w);
  if (tot <= 0) return null;
  let r = Math.random() * tot;
  for (const it of list) { r -= Math.max(0, it.w); if (r <= 0) return it.v; }
  return list[list.length - 1].v;
}

/** 種つき乱数（同じ種なら同じ結果） */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export function uid(prefix = 'm') {
  return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
}

/** 画面のDOMを手早く作る */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
  }
  return el;
}

/** ボタンを押したとき（タッチでもマウスでも）すぐ反応させる */
export function onTap(el, fn) {
  let down = false;
  el.addEventListener('pointerdown', (e) => { down = true; e.stopPropagation(); });
  el.addEventListener('pointerup', (e) => { if (down) { down = false; e.stopPropagation(); fn(e); } });
  el.addEventListener('pointerleave', () => { down = false; });
  return el;
}

export class Emitter {
  constructor() { this._h = {}; }
  on(n, f) { (this._h[n] ||= []).push(f); return () => this.off(n, f); }
  off(n, f) { const a = this._h[n]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } }
  emit(n, ...args) { const a = this._h[n]; if (a) for (const f of [...a]) f(...args); }
}
