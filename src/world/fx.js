// 演出：火花・光の粒・輪・光の柱・攻撃の予告・ダメージの数字・頭の上の印
import * as THREE from 'three';
import { engine } from '../core/engine.js';

const MAXP = 900;
const tmpV = new THREE.Vector3();

export class FX {
  constructor(scene, camera) {
    this.scene = scene; this.camera = camera;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAXP * 3); this.col = new Float32Array(MAXP * 3); this.sz = new Float32Array(MAXP); this.al = new Float32Array(MAXP); this.shape = new Float32Array(MAXP);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.sz, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.al, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aShape', new THREE.BufferAttribute(this.shape, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
      vertexShader: /* glsl */`attribute float aSize, aAlpha, aShape; varying vec3 vC; varying float vA, vS;
        void main(){ vC = color; vA = aAlpha; vS = aShape; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aSize * 300.0 / -mv.z; }`,
      fragmentShader: /* glsl */`varying vec3 vC; varying float vA, vS;
        void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q); float a;
          if (vS > 1.5) { float s = abs(q.x) * abs(q.y) * 40.0 + d * 1.6; a = smoothstep(0.75, 0.0, s); }
          else if (vS > 0.5) { a = smoothstep(0.5, 0.15, d); }
          else { a = smoothstep(0.5, 0.0, d); a *= a; }
          if (a < 0.01) discard;
          gl_FragColor = vec4(vC * (1.0 + a), a * vA); }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);
    this.ps = [];   // 生きている粒
    this.items = []; // 輪・柱・予告
    this.floatEl = document.createElement('div');
    this.floatEl.className = 'floats';
    document.body.appendChild(this.floatEl);
    this.marks = [];
  }

  // ---------------------------------------------------------------- 粒
  burst(p, { color = 0xffe9a0, color2 = null, count = 14, speed = 4, size = 0.35, life = 0.6, gravity = -6, up = 2, spread = 1, shape = 0, radius = 0 } = {}) {
    const c1 = new THREE.Color(color), c2 = new THREE.Color(color2 ?? color);
    for (let i = 0; i < count; i++) {
      if (this.ps.length >= MAXP) this.ps.shift();
      const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * spread;
      const v = speed * (0.4 + Math.random() * 0.6);
      const c = c1.clone().lerp(c2, Math.random());
      this.ps.push({
        x: p.x + Math.cos(a) * radius * Math.random(), y: p.y, z: p.z + Math.sin(a) * radius * Math.random(),
        vx: Math.cos(a) * v * Math.cos(e), vy: up + Math.sin(e) * v + Math.random() * up, vz: Math.sin(a) * v * Math.cos(e),
        g: gravity, life: life * (0.6 + Math.random() * 0.6), t: 0, size: size * (0.6 + Math.random() * 0.7), c, shape, drag: 2.2,
      });
    }
  }
  /** 向きのある噴き出し（火の息・溶岩のしぶき）。dir は正規化した方向（y で上下の向き） */
  jet(p, dir, { color = 0xff7a3a, color2 = 0xffd27a, count = 4, speed = 8, spread = 0.35, size = 0.5, life = 0.5, gravity = 1.5 } = {}) {
    const c1 = new THREE.Color(color), c2 = new THREE.Color(color2);
    const base = Math.atan2(dir.x, dir.z);
    for (let i = 0; i < count; i++) {
      if (this.ps.length >= MAXP) this.ps.shift();
      const a = base + (Math.random() - 0.5) * 2 * spread;
      const v = speed * (0.6 + Math.random() * 0.5);
      this.ps.push({ x: p.x, y: p.y, z: p.z, vx: Math.sin(a) * v, vy: (Math.random() - 0.3) * v * 0.15 + (dir.y || 0) * v, vz: Math.cos(a) * v,
        g: gravity, life: life * (0.7 + Math.random() * 0.5), t: 0, size: size * (0.6 + Math.random() * 0.8), c: c1.clone().lerp(c2, Math.random()), shape: 0, drag: 1.2 });
    }
  }
  /** 上に昇る光の粒（回復・凸など） */
  rise(p, { color = 0xb6ff7a, count = 20, radius = 0.6, size = 0.3, life = 1.2, speed = 1.6, shape = 1 } = {}) {
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      if (this.ps.length >= MAXP) this.ps.shift();
      const a = Math.random() * Math.PI * 2, r = radius * Math.sqrt(Math.random());
      this.ps.push({ x: p.x + Math.cos(a) * r, y: p.y + Math.random() * 0.4, z: p.z + Math.sin(a) * r, vx: 0, vy: speed * (0.5 + Math.random()), vz: 0, g: 0, life: life * (0.6 + Math.random() * 0.6), t: -Math.random() * 0.3, size: size * (0.6 + Math.random() * 0.6), c, shape, drag: 0.5 });
    }
  }
  /** 吸い込まれる光（捕獲） */
  suck(from, to, { color = 0x9dffc8, count = 30, life = 0.6 } = {}) {
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, r = 0.3 + Math.random() * 0.6;
      const sx = from.x + Math.cos(a) * r, sy = from.y + (Math.random() - 0.3) * 0.8, sz = from.z + Math.sin(a) * r;
      const L = life * (0.7 + Math.random() * 0.5);
      this.ps.push({ x: sx, y: sy, z: sz, vx: (to.x - sx) / L, vy: (to.y - sy) / L, vz: (to.z - sz) / L, g: 0, life: L, t: -Math.random() * 0.25, size: 0.25 + Math.random() * 0.2, c, shape: 1, drag: 0 });
    }
  }

  // ---------------------------------------------------------------- 輪・柱
  ring(p, { color = 0xfff3b0, radius = 2, life = 0.5, width = 0.25, y = 0.06, opacity = 0.9, flat = true } = {}) {
    const geo = new THREE.RingGeometry(0.85, 1, 48);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const m = new THREE.Mesh(geo, mat);
    if (flat) m.rotation.x = -Math.PI / 2;
    m.position.set(p.x, (flat && this.surfaceAt ? Math.max(p.y, this.surfaceAt(p.x, p.z)) : p.y) + y, p.z);
    m.renderOrder = 4;
    this.scene.add(m);
    this.items.push({ m, t: 0, life, kind: 'ring', radius, width, opacity, flat });
    return m;
  }
  pillar(p, { color = 0xfff3b0, height = 6, radius = 0.8, life = 0.9 } = {}) {
    const geo = new THREE.CylinderGeometry(radius, radius * 1.15, height, 20, 1, true);
    geo.translate(0, height / 2, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uC: { value: new THREE.Color(color) }, uA: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uC; uniform float uA; varying float vY; void main(){ gl_FragColor = vec4(uC, (1.0 - vY) * uA * 0.8); }',
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(p);
    m.renderOrder = 4;
    this.scene.add(m);
    this.items.push({ m, t: 0, life, kind: 'pillar' });
    return m;
  }

  /** 雷（空から地面までのぎざぎざの光の帯。カメラのほうを向く）。p は落ちる地面の点 */
  bolt(p, { height = 16, color = 0xdff0ff, width = 0.32, life = 0.38, branches = 2 } = {}) {
    const cam = this.camera.position;
    const pathOf = (x0, y0, z0, x1, y1, z1, n, jit) => {
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, j = i === 0 || i === n ? 0 : jit * (1 - Math.abs(t - 0.5) * 0.8);
        pts.push(new THREE.Vector3(x0 + (x1 - x0) * t + (Math.random() - 0.5) * j, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t + (Math.random() - 0.5) * j));
      }
      return pts;
    };
    const ribbons = [pathOf(p.x + (Math.random() - 0.5) * 3, p.y + height, p.z + (Math.random() - 0.5) * 3, p.x, p.y, p.z, 9, 2.2)];
    for (let b = 0; b < branches; b++) {
      const main = ribbons[0], k = 2 + Math.floor(Math.random() * 5), s = main[k];
      ribbons.push(pathOf(s.x, s.y, s.z, s.x + (Math.random() - 0.5) * 5, s.y - height * 0.25, s.z + (Math.random() - 0.5) * 5, 4, 1.4));
    }
    const pos = [], idx = [];
    const side = new THREE.Vector3(), seg = new THREE.Vector3(), toC = new THREE.Vector3();
    ribbons.forEach((pts, ri) => {
      const w = ri === 0 ? width : width * 0.55;
      const base = pos.length / 3;
      pts.forEach((q, i) => {
        const nb = pts[Math.min(pts.length - 1, i + 1)], pb = pts[Math.max(0, i - 1)];
        seg.subVectors(nb, pb).normalize();
        toC.subVectors(cam, q).normalize();
        side.crossVectors(seg, toC).normalize().multiplyScalar(w * (i === pts.length - 1 && ri ? 0.2 : 1));
        pos.push(q.x - side.x, q.y - side.y, q.z - side.z, q.x + side.x, q.y + side.y, q.z + side.z);
        if (i < pts.length - 1) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      });
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false; m.renderOrder = 7;
    this.scene.add(m);
    this.items.push({ m, t: 0, life, kind: 'bolt' });
    this.burst(p.clone().setY(p.y + 0.2), { color, color2: 0xffffff, count: 22, speed: 6, up: 2.5, size: 0.4, life: 0.5, gravity: -4, shape: 2 });
    this.ring(p, { color, radius: 2.8, life: 0.45, width: 0.3 });
    return m;
  }

  /** 攻撃の予告（地面の赤い印）。shape: circle / cone / line */
  telegraph(p, { shape = 'circle', radius = 2, angle = 90, dir = 0, length = 6, width = 1.6, dur = 0.7, color = 0xff4a3a } = {}) {
    let geo;
    if (shape === 'circle') geo = new THREE.CircleGeometry(radius, 40);
    else if (shape === 'cone') geo = new THREE.CircleGeometry(radius, 32, Math.PI / 2 - THREE.MathUtils.degToRad(angle) / 2, THREE.MathUtils.degToRad(angle));
    else { geo = new THREE.PlaneGeometry(width, length); geo.translate(0, length / 2, 0); }
    geo.rotateX(-Math.PI / 2);
    // 扇形・線の先を +Z（モデルの正面）へ向ける。rotation.y = 向き で、攻撃する方向にぴったり重なる
    geo.rotateY(Math.PI);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uC: { value: new THREE.Color(color) }, uP: { value: 0 }, uR: { value: shape === 'line' ? length : radius }, uLine: { value: shape === 'line' ? 1 : 0 } },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`uniform vec3 uC; uniform float uP, uR, uLine; varying vec3 vP;
        void main(){ float d = uLine > 0.5 ? vP.z / uR : length(vP.xz) / uR;
          float edge = smoothstep(0.88, 1.0, d) * 0.9;
          float fill = step(d, uP) * 0.38;
          float a = max(edge, fill) + 0.12;
          gl_FragColor = vec4(uC, a); }`,
    });
    const m = new THREE.Mesh(geo, mat);
    // 水の上（世界5）では、予告は水面に出す（場面が surfaceAt を用意する）
    const sy = this.surfaceAt ? Math.max(p.y, this.surfaceAt(p.x, p.z)) : p.y;
    m.position.set(p.x, sy + 0.07, p.z);
    m.rotation.y = dir;
    m.renderOrder = 3;
    this.scene.add(m);
    const it = { m, t: 0, life: dur, kind: 'tele', done: false };
    this.items.push(it);
    return { remove: () => { it.life = 0; } };
  }

  update(dt) {
    // 粒
    const P = this.ps;
    let n = 0;
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i];
      p.t += dt;
      if (p.t >= p.life) { P.splice(i, 1); continue; }
    }
    for (const p of P) {
      if (p.t < 0) continue;
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr; p.vz *= dr; p.vy = p.vy * dr + p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const k = p.t / p.life;
      this.pos[n * 3] = p.x; this.pos[n * 3 + 1] = p.y; this.pos[n * 3 + 2] = p.z;
      this.col[n * 3] = p.c.r; this.col[n * 3 + 1] = p.c.g; this.col[n * 3 + 2] = p.c.b;
      this.sz[n] = p.size * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) * 0.6);
      this.al[n] = 1 - k * k;
      this.shape[n] = p.shape;
      n++;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    for (const k of ['position', 'color', 'aSize', 'aAlpha', 'aShape']) g.attributes[k].needsUpdate = true;
    // 輪・柱・予告
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      const k = Math.min(1, it.t / Math.max(it.life, 1e-3));
      if (it.kind === 'ring') {
        const r = it.radius * (0.2 + 0.8 * (1 - Math.pow(1 - k, 3)));
        it.m.scale.set(r, r, r);
        it.m.material.opacity = it.opacity * (1 - k);
      } else if (it.kind === 'pillar') {
        it.m.material.uniforms.uA.value = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8;
        it.m.scale.set(1 + k * 0.3, 1, 1 + k * 0.3);
      } else if (it.kind === 'tele') {
        it.m.material.uniforms.uP.value = k;
      } else if (it.kind === 'bolt') {
        it.m.material.opacity = (1 - k) * (0.55 + 0.45 * Math.round(Math.random()));
      }
      if (it.t >= it.life) {
        this.scene.remove(it.m); it.m.geometry.dispose(); it.m.material.dispose();
        this.items.splice(i, 1);
      }
    }
    // 頭の上の印
    for (const mk of this.marks) this._placeMark(mk);
  }

  // ---------------------------------------------------------------- 画面の文字
  toScreen(p) {
    tmpV.copy(p).project(this.camera);
    return { x: (tmpV.x * 0.5 + 0.5) * engine.width, y: (-tmpV.y * 0.5 + 0.5) * engine.height, vis: tmpV.z < 1 && tmpV.z > -1 };
  }
  number(p, text, cls = '') {
    const s = this.toScreen(p);
    if (!s.vis) return;
    const el = document.createElement('div');
    el.className = 'dmg ' + cls;
    el.textContent = text;
    el.style.left = (s.x + (Math.random() - 0.5) * 30) + 'px';
    el.style.top = s.y + 'px';
    this.floatEl.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }
  /** 物体の頭の上についてくる印 */
  mark(getPos, text = '', cls = 'name') {
    const el = document.createElement('div');
    el.className = 'mark ' + cls;
    el.textContent = text;
    this.floatEl.appendChild(el);
    const mk = { el, getPos, on: true };
    this.marks.push(mk);
    this._placeMark(mk);
    return {
      el,
      set: (t, c) => { if (t != null) el.textContent = t; if (c != null) el.className = 'mark ' + c; },
      show: (v) => { mk.on = v; el.style.display = v ? '' : 'none'; },
      remove: () => { el.remove(); const i = this.marks.indexOf(mk); if (i >= 0) this.marks.splice(i, 1); },
    };
  }
  _placeMark(mk) {
    if (!mk.on) return;
    const p = mk.getPos();
    if (!p) { mk.el.style.display = 'none'; return; }
    const s = this.toScreen(p);
    mk.el.style.display = s.vis ? '' : 'none';
    mk.el.style.left = s.x + 'px'; mk.el.style.top = s.y + 'px';
  }

  dispose() {
    this.scene.remove(this.points);
    this.points.geometry.dispose(); this.points.material.dispose();
    for (const it of this.items) { this.scene.remove(it.m); it.m.geometry.dispose(); it.m.material.dispose(); }
    this.items = [];
    this.floatEl.remove();
    this.marks = [];
  }
}

/** 足元の丸い影（軽い） */
let _shadowTex = null;
export function blobShadow(radius = 0.5, opacity = 0.32) {
  if (!_shadowTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    _shadowTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), new THREE.MeshBasicMaterial({ map: _shadowTex, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: false }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 1;
  return m;
}
