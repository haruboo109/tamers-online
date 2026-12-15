// 動くもの：人物・魔獣（歩く・走る・向きを変える・動きの再生・足元の影・凸の光）
import * as THREE from 'three';
import { spawnCharacter, loadGLB } from '../core/assets.js';
import { makeToon } from '../core/toon.js';
import { blobShadow } from '../world/fx.js';
import { DB, modelUrl, charUrl } from './data.js';
import { applyHumanColors } from '../ui/portrait.js';
import { dampAngle, clamp } from '../core/util.js';

const UP = new THREE.Vector3(0, 1, 0);

export class Actor {
  constructor(model, opt = {}) {
    this.model = model;
    this.obj = model.group;
    this.pos = new THREE.Vector3();
    this.yaw = 0; this.targetYaw = 0;
    this.radius = opt.radius ?? 0.4;
    this.walkSpeed = opt.speed ?? 3;
    this.runSpeed = opt.run ?? 6;
    this.height = opt.height ?? 1;
    this.shadow = blobShadow(opt.shadowR ?? this.radius * 1.25, opt.shadowA ?? 0.3);
    this.speedNow = 0;
    this.lockT = 0;          // 動きの再生中（移動のアニメに戻さない）
    this.yOffset = 0;
    this.visible = true;
    this.inWater = null;
    this.turnRate = opt.turn ?? 12;
    this.baseAnim = 'idle';
  }
  addTo(scene) { scene.add(this.obj); scene.add(this.shadow); return this; }
  removeFrom(scene) { if (!scene) return; scene.remove(this.obj); scene.remove(this.shadow); }   // 場面を出たあと（演出の途中）でも止まらない
  setPos(x, z, world) { this.pos.x = x; this.pos.z = z; if (world) this.pos.y = world.groundAt(x, z); this.obj.position.copy(this.pos); }
  face(yaw, instant = false) { this.targetYaw = yaw; if (instant) this.yaw = yaw; }
  faceTo(x, z, instant = false) { this.face(Math.atan2(x - this.pos.x, z - this.pos.z), instant); }
  dist(o) { return Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z); }

  /** 方向 (dx,dz) に速さ v で動く（当たり判定つき） */
  move(dx, dz, v, dt, world, { face = true } = {}) {
    const l = Math.hypot(dx, dz);
    if (l < 1e-4 || v <= 0) { this.speedNow = 0; return; }
    dx /= l; dz /= l;
    let vv = v;
    if (this.inWater && this.inWater.depth > 0.25 && !this.swimmer) vv *= 0.55;
    if (this.slowT > 0) vv *= 0.5;
    const nx = this.pos.x + dx * vv * dt, nz = this.pos.z + dz * vv * dt;
    const p = { x: nx, z: nz };
    if (world) world.collide(p, this.radius, this);
    const realV = Math.hypot(p.x - this.pos.x, p.z - this.pos.z) / Math.max(dt, 1e-4);
    this.pos.x = p.x; this.pos.z = p.z;
    this.speedNow = Math.min(vv, realV);
    if (face) this.targetYaw = Math.atan2(dx, dz);
  }

  anim(name, opt) { return this.model.play(name, opt); }
  /** 1回だけ再生して、終わったら移動のアニメに戻す */
  once(name, { speed = 1, fade = 0.12, onEnd = null, hold = 0 } = {}) {
    const len = this.model.clipLength(name) / speed;
    if (!len) { onEnd && onEnd(); return 0; }
    this.lockT = len + hold;
    this.model.play(name, { loop: false, speed, fade, force: true, onEnd });
    return len;
  }
  locoAnim() {
    if (this.lockT > 0) return;
    let name = this.baseAnim, speed = 1;
    if (this.speedNow > 0.15) {
      if (this.speedNow > this.walkSpeed * 1.35 && this.model.has('run')) { name = 'run'; speed = clamp(this.speedNow / this.runSpeed, 0.6, 1.5); }
      else { name = 'walk'; speed = clamp(this.speedNow / this.walkSpeed, 0.45, 1.6); }
    }
    if (this.model.currentName !== name) this.model.play(name, { fade: 0.2 });
    if (this.model.current) this.model.current.setEffectiveTimeScale(speed);
  }

  update(dt, world) {
    if (this.lockT > 0) this.lockT -= dt;
    if (this.slowT > 0) this.slowT -= dt;
    this.yaw = dampAngle(this.yaw, this.targetYaw, this.turnRate, dt);
    let gy = world ? world.groundAt(this.pos.x, this.pos.z) : this.pos.y;
    this.inWater = world && world.waterAt ? world.waterAt(this.pos.x, this.pos.z, gy) : null;
    let y = gy;
    if (this.inWater && this.swimmer) y = Math.max(gy, this.inWater.level - this.height * 0.35);
    this.pos.y = y;
    this.obj.position.set(this.pos.x, y + this.yOffset, this.pos.z);
    this.obj.rotation.y = this.yaw;
    this.shadow.position.set(this.pos.x, (this.inWater ? this.inWater.level : gy) + 0.04, this.pos.z);
    this.shadow.visible = this.visible && this.obj.visible;
    this.locoAnim();
    this.model.update(dt);
  }
  dispose() { this.model.dispose(); this.shadow.geometry.dispose(); this.shadow.material.dispose(); }
}

// ---------------------------------------------------------------- 魔獣
let fxGltf = null;
export async function loadFxModels() { if (!fxGltf) fxGltf = await loadGLB('assets/models/fx.glb'); return fxGltf; }
function fxMesh(name) {
  let found = null;
  fxGltf.scene.traverse((o) => { if (o.isMesh && o.name === name) found = o; });
  return found;
}

export class MonsterActor extends Actor {
  static async create(mon, opt = {}) {
    const s = DB.species[mon.species];
    const model = await spawnCharacter(modelUrl(mon.species), { outline: s.kind === 'boss' || s.kind === 'gacha' ? 0.016 : 0.012 });
    const a = new MonsterActor(model, mon, s, opt);
    return a;
  }
  constructor(model, mon, s, opt) {
    const sc = mon.appearance.scale || 1;
    super(model, { radius: s.radius * sc, speed: s.speed, run: s.run, height: s.height * sc, shadowR: s.radius * 1.3 * sc, turn: s.kind === 'boss' ? 5 : s.kind === 'gacha' ? 8 : 12 });
    this.mon = mon; this.sp = s;
    this.swimmer = mon.species === 'sesera' || !!s.aquatic;
    model.setAppearance(mon.appearance, s);
    model.play('idle', { fade: 0 });
    if (model.current) model.current.time = Math.random() * 2;
    this.sparkT = Math.random() * 2;
    this.totsuFx = null;
    this.setTotsu(mon.stats.totsu || 0);
  }
  /** 凸の節目の見た目：100 足元の紋章、500 オーラ、1000 光輪と光の羽 */
  setTotsu(n) {
    if (this.totsuFx) { this.obj.remove(this.totsuFx); this.totsuFx = null; }
    if (n < 100 || !fxGltf) return;
    const fx = this.mon.appearance.fx || {};     // 魔獣工房で「出さない」にした飾り
    const g = new THREE.Group();
    const H = this.height;
    const gold = makeToon({ glow: 1, rim: 0 });
    gold.userData.u.uTint.value.set('#ffe9a0');
    gold.transparent = true; gold.opacity = 0.9; gold.depthWrite = false;
    const em = fxMesh('emblem_glow');
    if (em && fx.emblem !== false) { const m = new THREE.Mesh(em.geometry, gold); const s = Math.max(1, this.radius * 2.4); m.scale.setScalar(s); m.position.y = 0.03; m.name = 'emblem'; g.add(m); }
    if (n >= 500 && fx.aura !== false) {
      const aura = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.ShaderMaterial({
        uniforms: { uC: { value: new THREE.Color('#ffc864') }, uT: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
        vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vY; void main(){ vN = normalize(normalMatrix * normal); vY = position.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform vec3 uC; varying vec3 vN; varying vec3 vV; varying float vY; void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 3.0); f *= smoothstep(-1.0, 0.2, vY) * (1.0 - smoothstep(0.6, 1.0, vY)); gl_FragColor = vec4(uC, f * 0.3); }',
      }));
      aura.scale.set(this.radius * 2.2, H * 0.85, this.radius * 2.2);
      aura.position.y = H * 0.5;
      aura.name = 'aura';
      g.add(aura);
    }
    if (n >= 1000 && fx.halo !== false) {
      const hm = fxMesh('halo_glow');
      if (hm) { const m = new THREE.Mesh(hm.geometry, gold); m.position.y = H * 1.15 + 0.12; m.scale.setScalar(Math.max(0.8, this.radius * 2)); m.name = 'halo'; g.add(m); }
      const wm = fxMesh('wing_glow');
      if (wm) {
        for (const sx of [1, -1]) {
          const m = new THREE.Mesh(wm.geometry, gold);
          m.scale.set(sx * Math.max(0.9, H * 1.1), Math.max(0.9, H * 1.1), Math.max(0.9, H * 1.1));
          m.position.set(sx * this.radius * 0.3, H * 0.62, -this.radius * 0.5);
          m.name = 'wing'; g.add(m);
        }
      }
    }
    this.totsuFx = g;
    this.obj.add(g);
  }
  update(dt, world) {
    super.update(dt, world);
    if (this.totsuFx) {
      const t = performance.now() / 1000;
      for (const c of this.totsuFx.children) {
        if (c.name === 'emblem') c.rotation.y += dt * 0.5;
        if (c.name === 'halo') { c.rotation.y += dt * 0.8; c.position.y = this.height * 1.15 + 0.12 + Math.sin(t * 2) * 0.03; }
        if (c.name === 'wing') c.rotation.y = Math.sin(t * 2.2) * 0.18 * Math.sign(c.scale.x);
      }
    }
  }
  headPos(out = new THREE.Vector3()) { return out.set(this.pos.x, this.pos.y + this.height + 0.25, this.pos.z); }
  centerPos(out = new THREE.Vector3()) { return out.set(this.pos.x, this.pos.y + this.height * 0.5, this.pos.z); }
}

// ---------------------------------------------------------------- 人物
export class HumanActor extends Actor {
  static async create(id, opt = {}) {
    const model = await spawnCharacter(charUrl(id), { outline: 0.012 });
    const a = new HumanActor(model, id, opt);
    return a;
  }
  constructor(model, id, opt) {
    super(model, { radius: 0.32, speed: 2.6, run: 6.2, height: 1.6, shadowR: 0.42, ...opt });
    this.id = id;
    if (opt.hair != null) model.setAppearance({ parts: { hair: opt.hair } });
    if (opt.colors) applyHumanColors(model, opt.colors);
    model.play('idle', { fade: 0 });
    if (model.current) model.current.time = Math.random() * 2;
  }
  setLook(hair, colors) { this.model.setAppearance({ parts: { hair } }); applyHumanColors(this.model, colors); }
  headPos(out = new THREE.Vector3()) { return out.set(this.pos.x, this.pos.y + this.height + 0.3, this.pos.z); }
  centerPos(out = new THREE.Vector3()) { return out.set(this.pos.x, this.pos.y + 0.9, this.pos.z); }
}

/** 捕獲のランタン（投げる・揺れる）。color でランタンの種類の色にそめる */
export function makeLantern(color = null) {
  const g = new THREE.Group();
  for (const n of ['lantern', 'lantern_trans', 'lantern_glow']) {
    const src = fxMesh(n);
    if (!src) continue;
    const mat = makeToon({ glow: /glow/.test(n) ? 1 : 0 });
    if (/trans/.test(n)) { mat.transparent = true; mat.opacity = 0.6; mat.depthWrite = false; }
    if (color && /glow|trans/.test(n)) mat.userData.u.uTint.value.set(color);
    const m = new THREE.Mesh(src.geometry, mat);
    m.name = n;
    g.add(m);
  }
  g.scale.setScalar(1.6);
  return g;
}
export { UP };
