// 世界7「ゼフィラの空島」：風見の発着場・雲の小島・見晴らしの小島・風車の丘・虹の小島・羽根の森・雷の浮岩群・天の回廊・天空の玉座
// 雲の橋でつながる浮き島。島のふちから先は雲の海（ふちで止まる）。光る輪の「上昇気流の台」に乗ると、風に乗って決まった島へ跳ぶ。
// 天気：晴れ・風（突風で押し流される）・雷雨（黄色い円のあとに雷。光る岩＝雷を集める岩に落ちやすい）・虹（虹の橋で虹の小島へ渡れる）。
// 右の「鈴」ボタン：鳴らすと、驚いて浮いたフワメェの群れが降りてくる。
// 世界7の魔獣5種＋3つの小島の風紋で、回廊の西のはしの「大気流の台」が動き、天空の玉座へ跳べる。
// ボス：天空の王ストラトス（両翼の風紋の弱点・HP50%で嵐の目＝空へ。光る上昇気流の台に乗ると翼に届く）
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { makeToon } from '../core/toon.js';
import { FieldScene } from './field.js';
import { Sky, periodOf } from '../world/sky.js';
import { setupStatic, PropField } from '../world/props.js';
import { Heightfield, Water } from '../world/terrain.js';
import { MonsterActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB, WORLDS, worldSpecies, WEATHER_NAMES } from '../game/data.js';
import { S, partyMons, save, itemCount, addItem, restList, worldCleared, totalLanterns, setActive, addTitle, bossBeaten, activeMon } from '../game/state.js';
import { createMonster, healFull, curHp, maxHp } from '../game/monster.js';
import { refreshQuest, KANJI_NUM } from '../game/story.js';
import { bigWord, banner, flashScreen } from '../ui/hud.js';
import { rand, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world7/layout.json', { cache: 'no-cache' }).then((r) => r.json()));
const PAD_R = 1.25;          // 上昇気流の台に乗ったとみなす半径
const GREAT_R = 2.5;         // 大気流の台
const APAD_R = 1.9;          // 玉座の上昇気流の台（ボス戦）
const RIM_IN = 0.5;          // 島のふちから内側のこの距離までは歩ける
const FLY_OUT = -1.6;        // 飛ぶ魔獣は、ふちの外のこの距離まで出られる
const smooth01 = (t) => t * t * (3 - 2 * t);
/** 島のふちのゆらぎ（build_world7.py の rim_nz と同じ式） */
const rimNz = (a, k) => 0.055 * Math.sin(3 * a + k * 1.7) + 0.035 * Math.sin(5 * a + k * 2.9 + 1.3) + 0.022 * Math.sin(9 * a + k * 0.7 + 2.1) + 0.012 * Math.sin(17 * a + k * 4.1);
function segD(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / L2));
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}
const bridgeH = (B, t) => { const s = t * t * (3 - 2 * t); return B.h0 + (B.h1 - B.h0) * s + B.arch * Math.sin(Math.PI * t); };
function prepBridge(B) {
  const dx = B.b[0] - B.a[0], dz = B.b[1] - B.a[1], len = Math.hypot(dx, dz) || 1;
  return { ...B, ux: dx / len, uz: dz / len, len };
}

/** 突風の筋（白い線がカメラのまわりを風の向きに流れる） */
class WindStreaks {
  constructor(n = 80) {
    const pos = new Float32Array(n * 6), seed = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) {
      const s = [Math.random(), Math.random(), Math.random(), Math.random()];
      for (let v = 0; v < 2; v++) { seed.set(s, (i * 2 + v) * 4); pos[(i * 2 + v) * 3] = v; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.u = { uTime: { value: 0 }, uC: { value: new THREE.Vector3() }, uA: { value: 0 }, uDir: { value: new THREE.Vector2(1, 0) } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, fog: false,
      vertexShader: /* glsl */`attribute vec4 aSeed; uniform float uTime; uniform vec3 uC; uniform vec2 uDir; varying float vA;
        void main(){ float B = 44.0; vec2 d = normalize(uDir);
          float L = 2.4 + aSeed.w * 3.6, sp = 13.0 + aSeed.z * 9.0;
          vec3 p = vec3((aSeed.x - 0.5) * B, 0.0, (aSeed.y - 0.5) * B);
          p.xz += d * uTime * sp;
          p.x = mod(p.x - uC.x + B * 0.5, B) - B * 0.5 + uC.x;
          p.z = mod(p.z - uC.z + B * 0.5, B) - B * 0.5 + uC.z;
          p.y = uC.y - 0.6 + aSeed.z * 7.5 + sin(uTime * 1.3 + aSeed.x * 30.0) * 0.35;
          p.xz += d * position.x * L;
          p.y += position.x * sin(uTime * 2.0 + aSeed.y * 20.0) * 0.12;
          vA = position.x * (0.55 + 0.45 * sin(uTime * 3.0 + aSeed.w * 40.0));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: /* glsl */`uniform float uA; varying float vA; void main(){ gl_FragColor = vec4(0.94, 0.97, 1.0, uA * (0.08 + 0.42 * vA)); }`,
    });
    this.obj = new THREE.LineSegments(g, m);
    this.obj.frustumCulled = false;
    this.obj.renderOrder = 5;
  }
  update(t, c, amt, dx, dz) {
    this.u.uTime.value = t; this.u.uC.value.copy(c); this.u.uDir.value.set(dx, dz);
    this.u.uA.value += (amt - this.u.uA.value) * 0.05;
    this.obj.visible = this.u.uA.value > 0.02;
  }
  dispose() { if (this.obj.parent) this.obj.parent.remove(this.obj); this.obj.geometry.dispose(); this.obj.material.dispose(); }
}

export class SkyIsleScene extends FieldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 7;
    this.W = WORLDS[7];
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 16;
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 80, fogFar: 300, palette: 'skyisle', rain: true, leaves: false, fireflies: false, feathers: true });
    const [wg, pg7, pg1] = await Promise.all([loadGLB('assets/models/env/world7.glb'), loadGLB('assets/models/env/props7.glb'), loadGLB('assets/models/env/props.glb')]);
    this.pg7 = pg7;
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.cloudMat = this.makeCloudMaterial();
    this.rbMat = makeToon({ rim: 0.3 });
    this.rbMat.transparent = true; this.rbMat.opacity = 0; this.rbMat.depthWrite = false;
    this.blades = []; this.crestGlows = []; this.socketMeshes = []; this.camBlockers = [];
    const vortexMeshes = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      let m;
      if (n === 'w7_cloudsea_nol') { o.material = this.cloudMat; o.frustumCulled = false; }
      if (n === 'w7_rainbow_trans') { o.material = this.rbMat; o.renderOrder = 2; this.rbMesh = o; }
      if (/^w7_mill\d_blades(_ol)?$/.test(n)) this.blades.push(o);
      if ((m = /^w7_crest(\d)_glow$/.exec(n))) this.crestGlows[+m[1] - 1] = o;
      if ((m = /^w7_socket(\d)_glow$/.exec(n))) this.socketMeshes[+m[1] - 1] = o;
      if (n === 'w7_great_glow') this.greatGlow = o;
      if (n === 'w7_vortex_trans') vortexMeshes.push(o);
      if (['w7_corr', 'w7_throne', 'w7_mills'].includes(n)) this.camBlockers.push(o);
    });
    // 大気流の渦：台の中心のまわりで回せるように、台の中心に置いた入れ物へ入れる
    const dp = L.points.door;
    this.vortexG = new THREE.Group();
    this.vortexG.position.set(dp[0], dp[1], dp[2]);
    this.root.add(this.vortexG);
    for (const v of vortexMeshes) { v.position.x -= dp[0]; v.position.y -= dp[1]; v.position.z -= dp[2]; this.vortexG.add(v); }
    this.crestBase = this.crestGlows.map((g) => (g ? g.position.y : 0));
    this.ground = new Heightfield(L);
    this.water = new Water({});
    // 輪・予告の円は、島の高さ（雲の橋の上）に出す
    this.fx.surfaceAt = (x, z) => this.groundAt(x, z);
    this.isles = L.isles;
    this.bridges = L.bridges.map(prepBridge);
    this.rainbowB = prepBridge(L.rainbow);
    this.rbK = 0; this.rbActive = false; this.rbHold = false;
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.groundAt(r.pos[0], r.pos[2]) }));
    const all = { scene: { traverse: (fn) => { pg7.scene.traverse(fn); pg1.scene.traverse(fn); } } };
    this.props = new PropField(all, L.instances, { chunk: 26, nearSmall: 46, far: 250, outlineDist: 62 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    this.pts = L.points;
    const P3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P3(L.points.warp);
    this.bossPos = P3(L.points.boss);
    const F = S.flags;
    F.w7crests ||= [0, 0, 0];
    this.refreshCrests();
    this.setDoorOpen(!!F.w7door, true);
    this.streaks = new WindStreaks();
    this.scene.add(this.streaks.obj);
    this.gust = { on: false, t: rand(2, 4), k: 0 };
    this.windA = 0.9;
    this.makeBellButton();
    this.miniBg = '#cfe0f0';
    // 出る場所（休み場から始めることもできる）
    let sp = L.points.spawn, rot = L.points.spawnRot;
    const startRest = params.from === 'rest' && this.rests.find((r) => r.id === params.rest);
    if (startRest) { sp = startRest.spawn; rot = startRest.rot || 0; }
    this.player.setPos(sp[0], sp[2], this);
    this.player.face(rot, true);
    this.placePartner();
    this.rig.yaw = rot + Math.PI; this.rig.snap(this.player.pos);
    // 野生の魔獣
    this.wilds = [];
    this.spawnT = 0.5;
    this.wary = new Map();
    this.stillT = 0; this.ambT = 0; this.uiT = 0; this.bellCd = 0;
    this.usedTrees = new Set(); this.usedPeds = new Set(); this.usedVanes = new Set();
    this.strikes = []; this.stormT = rand(4, 7); this.farT = rand(2, 5); this.rodDrop = new Set();
    this.padT = 0; this.padLock = true; this.flight = null; this.lastLand = null;
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    this.bgmNow = null;
    audio.bgm(this.pickBgm());
    this.onWeather = (w) => { if (w === 'rainbow') S.flags.w7rbN = (S.flags.w7rbN || 0) + 1; this.weatherHint(w); };
    if (S.world.weather === 'rainbow' && !S.flags.w7rbN) S.flags.w7rbN = 1;
    this.bossState = 'none';
    if (!F.boss7Caught) this.spawnBoss();
    refreshQuest(this);
    this.updateRainbow(0, true);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0xbff4ff, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xa8f5c8, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => this.areaBanner(), 900);
    if (!F.w7intro) setTimeout(() => this.introTalk(), 2600);
  }

  areaBanner() { banner('世界7', 'ゼフィラの空島', 2.6); }
  fieldBgm() { return this.pickBgm(); }
  pickBgm() { return S.world.weather === 'storm' ? 'sky_storm' : periodOf(S.world.hour) === 'night' ? 'sky_night' : 'sky_day'; }
  weatherTable() { return [{ w: 5, v: 'sunny' }, { w: 2.4, v: 'wind' }, { w: 1.4, v: 'storm' }, { w: 0.8, v: 'rainbow' }]; }
  /** 雷雨のあとは、虹が出やすい */
  rollWeather(force) {
    if (!force && S.world.weather === 'storm' && this.sky && Math.random() < 0.55) force = 'rainbow';
    super.rollWeather(force);
    if (S.world.weather === 'rainbow') S.world.weatherLeft = rand(120, 160);
  }
  clockText() {
    const c = super.clockText();
    if (S.world.weather === 'storm') c.text = c.text.replace(WEATHER_NAMES.storm, '雷雨');
    return c;
  }
  hintOnce(k) { if (S.flags.hints['w7_' + k]) return false; S.flags.hints['w7_' + k] = true; return true; }
  busyNow() { return !!(this.cinema || this.menuOpen || this.hud.talking || this.flight); }

  async introTalk() {
    if (this.battle || this.cinema || S.flags.w7intro) return;
    S.flags.w7intro = true; save();
    await this.hud.talk([
      '足もとに、どこまでも続く雲の海。冷たい風が、頬をなでていく。',
      'ここは世界7「ゼフィラの空島」。雲の上に浮かぶ島々を、ふわふわの雲の橋がつないでいる。',
      '光る輪の台は「上昇気流の台」。乗ってしばらく立っていると、風に乗って遠くの島へ跳べる。',
      '右の「鈴」ボタンで鈴を鳴らせる。驚いて空へ浮いてしまった魔獣も、鈴の音で降りてくるらしい。',
      `天空の玉座へは、天の回廊の西のはしにある「大気流の台」から。世界7の魔獣を${this.W.doorSpecies || 5}種類倒して、3つの小島の「風紋」を集めよう。`,
    ]);
    this.nextGoal();
    refreshQuest(this);
  }

  // ---------------------------------------------------------------- 雲海の材質
  makeCloudMaterial() {
    return new THREE.ShaderMaterial({
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uLit: { value: new THREE.Color('#ffffff') }, uShade: { value: new THREE.Color('#b8c8de') } },
      vertexShader: /* glsl */`varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uT; uniform vec3 uLit, uShade; varying vec3 vW;
        #include <fog_pars_fragment>
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.07 + 3.1; a *= 0.5; } return v; }
        void main(){
          // もこもこの雲海：大きなうねりと小さなこぶを重ね、ゆっくり流す
          vec2 p = vW.xz * 0.02 + vec2(uT * 0.0045, uT * 0.0018);
          float n = fbm(p) * 0.72 + fbm(p * 2.6 + 7.3 - vec2(uT * 0.007, 0.0)) * 0.4;
          float c = smoothstep(0.34, 0.82, n);
          vec3 col = mix(uShade, uLit, c);
          col += uLit * pow(c, 4.0) * 0.12;
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }
  updateCloudMat() {
    const U = this.cloudMat.uniforms, sk = this.sky;
    U.uT.value = engine.time;
    const k = Math.max(0.22, Math.min(1.05, sk.hemi.intensity * 0.82 + sk.sun.intensity * 0.12));
    U.uLit.value.copy(sk.hemi.color).lerp(sk.sun.color, 0.35).multiplyScalar(k);
    U.uShade.value.copy(sk.u.uHor.value).lerp(sk.u.uTop.value, 0.18).multiplyScalar(0.8);
  }

  // ---------------------------------------------------------------- 島のふち・橋・地面
  /** いちばん内側に入っている島と、ふちからの距離（正＝島の中） */
  isleSd(x, z) {
    let best = -1e9, bi = null;
    for (const I of this.isles) {
      const d = I.a ? segD(x, z, I.a[0], I.a[1], I.b[0], I.b[1]) : Math.hypot(x - I.c[0], z - I.c[1]);
      if (I.r * 1.13 - d < best) continue;
      const s = I.r * (1 + rimNz(Math.atan2(-(z - I.c[1]), x - I.c[0]), I.k)) - d;
      if (s > best) { best = s; bi = I; }
    }
    this._isle = bi;
    return best;
  }
  sdOf(I, x, z) {
    const d = I.a ? segD(x, z, I.a[0], I.a[1], I.b[0], I.b[1]) : Math.hypot(x - I.c[0], z - I.c[1]);
    return I.r * (1 + rimNz(Math.atan2(-(z - I.c[1]), x - I.c[0]), I.k)) - d;
  }
  isleAt(x, z) { this.isleSd(x, z); return this._isle; }
  walkBridges() { return this.rbActive ? [...this.bridges, this.rainbowB] : this.bridges; }
  bridgeAt(x, z, inset = 0) {
    for (const B of this.walkBridges()) {
      const dx = x - B.a[0], dz = z - B.a[1];
      const t = (dx * B.ux + dz * B.uz) / B.len;
      if (t < -0.01 || t > 1.01) continue;
      if (Math.abs(-dx * B.uz + dz * B.ux) < B.w / 2 - inset) return B;
    }
    return null;
  }
  deckY(B, x, z, y) {
    const dx = x - B.a[0], dz = z - B.a[1];
    const t = (dx * B.ux + dz * B.uz) / B.len;
    if (t < -0.02 || t > 1.02) return y;
    if (Math.abs(-dx * B.uz + dz * B.ux) > B.w / 2 + 0.3) return y;
    return Math.max(y, bridgeH(B, Math.max(0, Math.min(1, t))));
  }
  groundAt(x, z) {
    let y = this.ground ? this.ground.ground(x, z) : 0;
    if (!this.bridges) return y;
    for (const B of this.bridges) y = this.deckY(B, x, z, y);
    if (this.rbActive) y = this.deckY(this.rainbowB, x, z, y);
    return y;
  }
  waterAt() { return null; }
  walkable(x, z, fly = false) {
    const s = this.isleSd(x, z);
    if (s > RIM_IN) return true;
    if (fly && s > FLY_OUT) return true;
    return !!this.bridgeAt(x, z, 0.35);
  }
  extraCollide(p, r, who) {
    if (!who) return;
    const fly = !!who.sp?.flying;
    if (this.walkable(p.x, p.z, fly)) return;
    const ox = who.pos.x, oz = who.pos.z;
    if (this.walkable(p.x, oz, fly)) { p.z = oz; return; }
    if (this.walkable(ox, p.z, fly)) { p.x = ox; return; }
    // もともと外にいる（台本で置いた）ときは、島へ近づく向きだけ動ける
    if (!this.walkable(ox, oz, fly) && this.isleSd(p.x, p.z) >= this.isleSd(ox, oz)) return;
    p.x = ox; p.z = oz;
    if (who === this.player && !this.battle) {
      const now = performance.now();
      if (!this._rimT || now - this._rimT > 6000) { this._rimT = now; if (this.hintOnce('rim')) this.hud.hint('島のふちだ。この先は雲の海……。島から島へは、<b>雲の橋</b>か<b>上昇気流の台</b>でわたろう', 4); }
    }
  }
  placePartner() { super.placePartner(); this.fixPartner(); }
  /** 相棒が島の外にいたら、主人公のそばの歩ける所へ */
  fixPartner() {
    const A = this.partner;
    if (!A) return;
    if (this.walkable(A.pos.x, A.pos.z, !!A.sp?.flying)) return;
    const P = this.player.pos;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, x = P.x + Math.cos(a) * 1.3, z = P.z + Math.sin(a) * 1.3;
      if (this.walkable(x, z)) { A.setPos(x, z, this); return; }
    }
    A.setPos(P.x, P.z, this);
  }
  /** 空に浮かぶもの：見た目の高さ y になるように yOffset を合わせる */
  setFlyY(a, y) { a.yOffset = y - this.groundAt(a.pos.x, a.pos.z); }
  /** 空を飛ぶ：見た目の高さを y へなめらかに近づける（下が雲の海になっても高さを保つ） */
  flyEase(a, y, k) { const cur = a.obj.position.y; this.setFlyY(a, cur + (y - cur) * Math.min(1, k)); }
  visY(a) { return this.groundAt(a.pos.x, a.pos.z) + a.yOffset; }
  /** 野生の「すみか」の地面の高さ（空を回る魔獣の高さの基準） */
  homeY(wl) { return (wl.homeY ??= this.groundAt(wl.home.x, wl.home.z)); }
  /** 島のふちに沿う向き（sd の傾きに直角）。sign で回る向き */
  rimTangent(I, x, z, sign = 1) {
    const e = 0.6;
    const gx = this.sdOf(I, x + e, z) - this.sdOf(I, x - e, z), gz = this.sdOf(I, x, z + e) - this.sdOf(I, x, z - e);
    const l = Math.hypot(gx, gz) || 1;
    return { tx: -gz / l * sign, tz: gx / l * sign, gx: gx / l, gz: gz / l };
  }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.4, label: '街へ', action: () => this.useWarp() });
    for (const r of this.rests) this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    p.crestBase.forEach((t, i) => this.addInteract({ x: t[0], z: t[2], r: 2.8, label: '風紋をとる', show: () => !S.flags.w7crests[i], action: () => this.takeCrest(i) }));
    this.addInteract({ x: p.doorFront[0], z: p.doorFront[2], r: 3.6, label: '調べる', show: () => !S.flags.w7door, action: () => this.checkDoor(true) });
    this.addInteract({ x: p.rainChest[0], z: p.rainChest[2], r: 3.0, label: '虹のみつをあつめる', show: () => this.rbActive && S.flags.w7chestN !== S.flags.w7rbN, action: () => this.gatherNectar() });
    p.rods.forEach((r, i) => this.addInteract({ x: r[0], z: r[2], r: 2.6, label: '雷の結晶をひろう', show: () => this.rodDrop.has(i), action: () => this.pickCrystal(i) }));
    this.addInteract({ x: p.boat[0], z: p.boat[2], r: 3.6, label: '調べる', action: () => this.hud.talk(['桟橋につながれた、気球つきの小さな空の舟。帆がぱたぱたと風を受けている。', '（いまは誰も乗っていない。雲の海の向こうには、まだ知らない島があるのかもしれない）']) });
    for (const it of (this.L.instances.p_birdstatue || [])) {
      this.addInteract({ x: it[0], z: it[2], r: 2.4, label: '調べる', show: () => !this.statueTarget(), action: () => this.hud.talk(['からすの形をした、古い石の像。宝石の目は、くすんだまま動かない……。', '（本物のイシガラスなら、夕方になると宝石の目が光りはじめるらしい）']) });
    }
    // イシガラスの像のそばでだけ出る（プレイヤーについてくる）
    this.waitIt = this.addInteract({ x: 0, z: 0, r: 1, label: '夕方まで待つ', show: () => !!this.statueTarget(), action: () => this.waitEvening() });
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  mapTitle() { return `世界7　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w7:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#bff4ff', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。風見の発着場。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = r.always || regs.includes(r.id);
      out.push({ key: 'w7:' + r.id, name: ok ? r.name : '？？？（休み場）', short: ok ? r.name : '？', icon: '🎐', color: '#ffe9a0', x: r.spawn[0], z: r.spawn[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? '風見台の休み場。休むと魔獣たちが元気になり、時間が進む。' : '' });
    }
    const f = L.points.doorFront, g = L.points.door;
    out.push({ key: 'w7:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#E8A040', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.w7door, lockText: '大気流の台が動くと来られる', desc: S.flags.boss7Caught ? '大気流の台の前。' : '大気流の台の前。この台から、天空の王の玉座へ跳べる。' });
    return out;
  }
  onTravel() {
    for (const wl of [...this.wilds]) if (wl.actor.dist(this.player) < 16) this.despawn(wl);
    this.spawnT = 3;
    this.padLock = true;
  }
  canReturnTown() { return !this.battle && !this.flight; }
  returnLabel() { return '街のワープ装置7の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 7, fadeColor: 'white' }); }
  async useWarp() {
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0xbff4ff, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xe8fbff, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', gate: 7, fadeColor: 'white' }), 700);
  }

  // ---------------------------------------------------------------- 鈴のボタン
  makeBellButton() {
    const el = document.createElement('button');
    el.className = 'gem trapbtn lampbtn';
    el.innerHTML = '<span class="lb">鈴</span>';
    el.style.cssText = 'position:absolute;right:calc(1.6em + var(--sar));bottom:calc(13.4em + var(--sab));z-index:30;--c:#5AAFC8';
    el.addEventListener('pointerdown', (e) => { e.stopPropagation(); audio.unlock(); });
    el.addEventListener('click', (e) => { e.stopPropagation(); this.ringBell(); });
    document.getElementById('ui').appendChild(el);
    this.bellBtn = el;
  }
  ringBell() {
    if (this.battle || this.busyNow() || this.bellCd > 0) return;
    this.bellCd = 2.2;
    const P = this.player;
    audio.sfx('chime');
    if (P.model.has('wave')) P.once('wave', { speed: 1.4 });
    this.fx.ring(P.pos, { color: 0xfff3b0, radius: 10, life: 1.3, width: 0.22, opacity: 0.7 });
    this.fx.rise(P.pos.clone().setY(P.pos.y + 1.2), { color: 0xfff3b0, count: 10, radius: 0.5, size: 0.25, life: 1.0, speed: 1.6 });
    let n = 0;
    for (const wl of this.wilds) {
      if (wl.gone || wl.sp.behavior !== 'float_herd') continue;
      const d = wl.actor.dist(P);
      if (wl.state === 'float' && d < 20) { wl.state = 'descend'; n++; }
      else if (wl.state === 'graze' && d < 14) { wl.state = 'calm'; wl.st = 12; wl.noEngage = false; this.alertMark(wl, '♪'); n++; }
    }
    if (n) { if (this.hintOnce('bell_ok')) this.hud.hint('鈴の音に耳をすまして、フワメェの群れがゆっくり降りてくる……。いまなら<b>落ち着いたまま</b>戦える', 4.5); }
    else if (this.hintOnce('bell')) this.hud.hint('ちりん……。すんだ鈴の音が、風に乗って遠くまで響いた。<b>空に浮いたフワメェ</b>のそばで鳴らしてみよう', 4);
  }

  // ---------------------------------------------------------------- 風紋・大気流の台
  crestsN() { return (S.flags.w7crests || []).filter(Boolean).length; }
  w7Caught() { return this.beatenIn(7); }   // 倒した種類（捕まえた種もふくむ）
  doorReady() { return this.w7Caught() >= (this.W.doorSpecies || 5) && this.crestsN() >= 3; }
  refreshCrests() { this.crestGlows.forEach((g, i) => { if (g) g.visible = !S.flags.w7crests[i]; }); }
  nextGoal() {
    const P = this.player.pos, F = S.flags;
    let best = null, bd = 1e9;
    this.pts.crestBase.forEach((t, i) => { if (F.w7crests[i]) return; const d = Math.hypot(t[0] - P.x, t[2] - P.z); if (d < bd) { bd = d; best = t; } });
    if (best) { this.setGoal(new THREE.Vector3(best[0], best[1], best[2]), '風紋'); return; }
    if (!F.w7door && this.doorReady()) { const f = this.pts.doorFront; this.setGoal(new THREE.Vector3(f[0], f[1], f[2]), '大気流の台'); return; }
    this.setGoal(null);
  }
  takeCrest(i) {
    if (S.flags.w7crests[i]) return;
    S.flags.w7crests[i] = 1;
    addItem('wind_crest', 1);
    const c = this.pts.crests[i];
    const pos = new THREE.Vector3(c[0], c[1], c[2]);
    audio.sfx('flash', { pitch: 1.5 }); setTimeout(() => audio.sfx('unlock'), 380);
    this.fx.burst(pos, { color: 0x9ff0d8, color2: 0xffffff, count: 40, speed: 5, up: 2.5, size: 0.42, life: 1.0, shape: 2 });
    this.fx.ring(new THREE.Vector3(c[0], this.groundAt(c[0], c[2]), c[2]), { color: 0x9ff0d8, radius: 7, life: 1.1, width: 0.4 });
    this.fx.suck(pos, this.player.centerPos(), { color: 0xc8fff0, count: 30, life: 0.7 });
    this.refreshCrests();
    const n = this.crestsN();
    this.hud.hint(`<b>風紋</b>を手に入れた！（${n}/3）` + (n >= 3 ? '　3つそろった！ <b>天の回廊の西のはし</b>の大気流の台へ' : ''), 4.5);
    save();
    refreshQuest(this);
    this.nextGoal();
  }
  checkDoor(byTalk = false) {
    if (S.flags.w7door) return;
    if (this.doorReady()) { this.openDoor(); return; }
    if (byTalk) this.hud.talk(['白い大理石の大きな台。中心の渦の紋は静まりかえり、まわりの3つのくぼみが風紋を待っている。',
      `「${KANJI_NUM[this.W.doorSpecies || 5]}の風の魂と、三つの風紋を携えし者を、大気は玉座へ運ばん」……倒した世界7の魔獣 ${this.w7Caught()}/${this.W.doorSpecies || 5}、風紋 ${this.crestsN()}/3`]);
  }
  async openDoor() {
    if (S.flags.w7door || this.opening) return;
    this.opening = true;
    S.flags.w7door = true; save();
    this.cinema = true; this.hud.setMode('cinema');
    const d = this.pts.door, f = this.pts.doorFront;
    const c = new THREE.Vector3(d[0], d[1], d[2]);
    const bx = f[0] - d[0], bz = f[2] - d[2], bl = Math.hypot(bx, bz) || 1;
    this.cineUpdate = () => {
      this.camera.position.set(d[0] + bx / bl * 10 + bz / bl * 3, d[1] + 6.5, d[2] + bz / bl * 10 - bx / bl * 3);
      this.camera.lookAt(c.x, c.y + 3.5, c.z);
    };
    await wait(700);
    for (let i = 0; i < 3; i++) {
      const s = this.pts.sockets[i];
      if (this.socketMeshes[i]) this.socketMeshes[i].visible = true;
      audio.sfx('flash', { pitch: 1.2 + i * 0.25 });
      this.fx.burst(new THREE.Vector3(s[0], s[1], s[2]), { color: 0xc8fff0, color2: 0xffffff, count: 22, speed: 3, up: 1.5, size: 0.35, life: 0.6, shape: 2 });
      await wait(600);
    }
    audio.sfx('unlock');
    flashScreen();
    audio.sfx('updraft', { pitch: 0.7 }); engine.shake(0.2, 1.4);
    if (this.greatGlow) this.greatGlow.visible = true;
    this.vortexG.visible = true;
    const t0 = performance.now();
    await new Promise((res) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 1600);
        this.vortexG.scale.set(0.3 + 0.7 * k, Math.max(0.01, k), 0.3 + 0.7 * k);
        if (Math.random() < 0.6) this.fx.rise(c, { color: 0xdffff4, count: 3, radius: 2.4, size: 0.35, life: 1.4, speed: 6 });
        if (k < 1) setTimeout(step, 16); else res();
      };
      step();
    });
    bigWord('大気流の台が動きだした！');
    await wait(1500);
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore'); this.opening = false;
    this.padLock = true;
    refreshQuest(this);
    this.setGoal(c.clone(), '大気流の台');
    if (this.hintOnce('great')) this.hud.hint('大気流の台に乗ると、<b>天空の玉座</b>へ跳べる。天空の王が待っている……', 4.5);
  }
  setDoorOpen(open) {
    this.socketMeshes.forEach((m) => { if (m) m.visible = open; });
    if (this.greatGlow) this.greatGlow.visible = open;
    this.vortexG.visible = open;
    this.vortexG.scale.setScalar(1);
  }

  // ---------------------------------------------------------------- 上昇気流で跳ぶ
  checkPads(dt) {
    if (this.busyNow() || this.battle) return;
    const P = this.player.pos;
    let pad = null;
    for (const pd of this.pts.pads) if (Math.hypot(P.x - pd.p[0], P.z - pd.p[2]) < PAD_R) { pad = pd; break; }
    const d = this.pts.door;
    const onGreat = !pad && Math.hypot(P.x - d[0], P.z - d[2]) < GREAT_R;
    if (!pad && !onGreat) { this.padT = 0; this.padLock = false; return; }
    if (this.padLock) return;
    if (onGreat && !S.flags.w7door) {
      this.padLock = true;
      this.hud.hint(`大きな台の渦の紋は静まりかえっている……（倒した世界7の魔獣 ${this.w7Caught()}/${this.W.doorSpecies || 5}・風紋 ${this.crestsN()}/3）`, 3.5);
      return;
    }
    if (this.padT === 0) { audio.sfx('wind', { pitch: 1.2 }); this.fx.ring(new THREE.Vector3(P.x, this.groundAt(P.x, P.z), P.z), { color: 0xdffff4, radius: 2.2, life: 0.4, width: 0.3 }); }
    this.padT += dt;
    if (Math.random() < dt * 30) this.fx.rise(P, { color: 0xeafff8, count: 2, radius: 1.0, size: 0.28, life: 0.8, speed: 5 });
    if (this.padT < 0.4) return;
    this.padT = 0; this.padLock = true;
    if (onGreat) { const e = this.pts.doorIn; this.launch(new THREE.Vector3(e[0], e[1], e[2]), true); }
    else this.launch(new THREE.Vector3(pad.land[0], pad.land[1], pad.land[2]), pad.to === -1);
  }
  launch(to, big = false) {
    const P = this.player;
    const a = new THREE.Vector3(P.pos.x, P.pos.y, P.pos.z);
    const b = new THREE.Vector3(to.x, this.groundAt(to.x, to.z), to.z);
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const dur = Math.max(1.8, Math.min(big ? 3.8 : 3.3, dist / 12.5));
    const peak = 4 + dist * 0.16 + Math.max(0, b.y - a.y) * 0.4 + (big ? 3 : 0);
    const side = new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize();
    this.flight = { a, b, dur, peak, t: 0, side, big, fxT: 0 };
    this.cinema = true;
    this.hud.setMode('cinema');
    P.face(Math.atan2(b.x - a.x, b.z - a.z), true);
    P.speedNow = 0;
    if (P.model.has('cheer')) P.once('cheer', { speed: 0.7, hold: dur });
    audio.sfx('updraft', { pitch: big ? 0.8 : 1 });
    this.fx.burst(a.clone().setY(a.y + 0.3), { color: 0xeafff8, color2: 0xffffff, count: 30, speed: 5, up: 6, size: 0.4, life: 0.8, gravity: -2 });
    this.fx.ring(a, { color: 0xdffff4, radius: 3.4, life: 0.6, width: 0.35 });
    this.cineUpdate = (rdt) => {
      const F = this.flight;
      if (!F) return;
      this.rig.goal.set(P.pos.x, P.pos.y + P.yOffset - 0.4, P.pos.z);
      this.rig.update(rdt, this, null);
    };
    if (this.hintOnce('fly')) setTimeout(() => this.hud.hint('上昇気流に乗った！ 風が島から島へ運んでくれる', 3), 300);
  }
  updateFlight(dt) {
    const F = this.flight, P = this.player, A = this.partner;
    F.t += dt;
    const arc = (k, off) => {
      const h = smooth01(Math.max(0, Math.min(1, k)));
      const x = F.a.x + (F.b.x - F.a.x) * h + F.side.x * off * Math.sin(Math.PI * k);
      const z = F.a.z + (F.b.z - F.a.z) * h + F.side.z * off * Math.sin(Math.PI * k);
      const y = F.a.y + (F.b.y - F.a.y) * h + F.peak * Math.sin(Math.PI * Math.max(0, Math.min(1, k)));
      return { x, y, z };
    };
    const k = Math.min(1, F.t / F.dur);
    const q = arc(k, 0);
    P.pos.x = q.x; P.pos.z = q.z;
    P.yOffset = q.y - this.groundAt(q.x, q.z);
    P.speedNow = 0;
    if (A) {
      const ka = Math.min(1, Math.max(0, (F.t - 0.25) / F.dur));
      const qa = arc(ka, 1.4);
      A.pos.x = qa.x - (F.b.x - F.a.x) / (Math.hypot(F.b.x - F.a.x, F.b.z - F.a.z) || 1) * 1.2 * Math.sin(Math.PI * ka);
      A.pos.z = qa.z - (F.b.z - F.a.z) / (Math.hypot(F.b.x - F.a.x, F.b.z - F.a.z) || 1) * 1.2 * Math.sin(Math.PI * ka);
      A.yOffset = qa.y - this.groundAt(A.pos.x, A.pos.z);
      A.face(P.yaw); A.speedNow = 0;
    }
    F.fxT -= dt;
    if (F.fxT <= 0) {
      F.fxT = 0.06;
      this.fx.burst(new THREE.Vector3(q.x, q.y + 0.6, q.z), { color: 0xffffff, color2: 0xdff6ff, count: 2, speed: 1.5, up: -1, size: 0.3, life: 0.6, gravity: 0 });
    }
    if (k < 1) return;
    // 着地
    this.flight = null;
    P.yOffset = 0; P.lockT = 0;
    P.setPos(F.b.x, F.b.z, this);
    if (A) { A.yOffset = 0; this.placePartner(); }
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore');
    this.rig.snap(P.pos);
    audio.sfx('stomp', { pitch: 1.6 });
    this.fx.burst(P.pos.clone().setY(P.pos.y + 0.2), { color: 0xeafff8, count: 18, speed: 4, up: 1.5, size: 0.35, life: 0.6 });
    this.fx.ring(P.pos, { color: 0xdffff4, radius: 2.6, life: 0.5, width: 0.3 });
    this.padLock = true;
    this.onLanded(F.b, F);
  }
  /** 着地したとき：雲海のソラクジラが上がってくる・空のハネリュウが勝負を挑む */
  onLanded(p, F) {
    this.lastLand = { x: p.x, z: p.z, t: engine.time };
    const mid = { x: (F.a.x + F.b.x) / 2, z: (F.a.z + F.b.z) / 2 };
    let challenged = false;
    for (const wl of this.wilds) {
      if (wl.gone) continue;
      const d = Math.hypot(wl.actor.pos.x - p.x, wl.actor.pos.z - p.z);
      const dm = Math.hypot(wl.actor.pos.x - mid.x, wl.actor.pos.z - mid.z);
      if (wl.sp.behavior === 'cloud_swim' && wl.state === 'swim' && Math.min(d, dm) < 32) this.whaleRise(wl, p);
      if (!challenged && wl.sp.behavior === 'high_sky' && wl.state === 'soar' && Math.min(d, dm) < 30 && this.partnerOk()) { challenged = true; this.haneryuChallenge(wl); }
    }
  }

  // ---------------------------------------------------------------- 突風
  windDir() { return { x: Math.sin(this.windA), z: Math.cos(this.windA) }; }
  updateGust(dt) {
    const G = this.gust, w = S.world.weather;
    G.t -= dt;
    if (G.t <= 0) {
      G.on = !G.on;
      G.t = G.on ? (w === 'wind' ? rand(5, 7) : rand(3, 5)) : (w === 'wind' ? rand(3.5, 5) : rand(5, 9));
      if (G.on) this.onGustStart(); else this.onGustStop();
    }
    const target = G.on ? (w === 'wind' ? 1 : w === 'storm' ? 0.7 : 0.4) : 0;
    G.k += (target - G.k) * Math.min(1, dt * 1.6);
    this.windA = 0.9 + Math.sin(engine.time * 0.013) * 0.35;
    // 風の日の突風：押し流される（歩く向きは変えない）
    if (w === 'wind' && G.k > 0.25 && !this.battle && !this.busyNow()) {
      const d = this.windDir(), v = 2.6 * G.k;
      for (const A of [this.player, this.partner]) {
        if (!A) continue;
        const p = { x: A.pos.x + d.x * v * dt, z: A.pos.z + d.z * v * dt };
        this.collide(p, A.radius, A);
        A.pos.x = p.x; A.pos.z = p.z;
      }
    }
  }
  onGustStart() {
    const w = S.world.weather;
    audio.sfx('gust', { vol: w === 'wind' ? 1 : 0.4 });
    if (w === 'wind' && !this.battle && this.hintOnce('gust')) this.hud.hint('強い<b>突風</b>だ！ 風に押し流される。風上へ歩くとおそく、風下へ歩くと速い', 4.5);
    for (const wl of this.wilds) if (!wl.gone && wl.sp.behavior === 'weathervane' && wl.state === 'down') this.vaneBack(wl);
  }
  onGustStop() {
    const P = this.player;
    for (const wl of this.wilds) {
      if (wl.gone || wl.sp.behavior !== 'weathervane' || wl.state !== 'vane') continue;
      if (wl.actor.dist(P) < 32) this.vaneDown(wl);
    }
  }

  // ---------------------------------------------------------------- 雷雨
  updateStorm(dt) {
    for (const s of [...this.strikes]) { s.t -= dt; if (s.t <= 0) { this.strikes.splice(this.strikes.indexOf(s), 1); this.strike(s); } }
    if (S.world.weather !== 'storm' && !this.bossStorm) return;
    this.farT -= dt;
    if (this.farT <= 0) { this.farT = rand(3, 8); this.sky.lightning(); setTimeout(() => audio.sfx('thunder', { pitch: 0.8 }), rand(250, 1400)); }
    if (S.world.weather !== 'storm' || this.battle || this.cinema || this.flight || this.bossState === 'battle' || this.bossState === 'intro') return;
    this.stormT -= dt;
    if (this.stormT > 0) return;
    this.stormT = rand(5, 9);
    this.planStrike();
  }
  planStrike() {
    const P = this.player.pos;
    if (this.nearRest(P.x, P.z, 8)) return;
    let rod = null, rd = 1e9;
    for (const r of this.pts.rods) { const d = Math.hypot(r[0] - P.x, r[2] - P.z); if (d < rd) { rd = d; rod = r; } }
    let T;
    if (rod && rd < 12 && Math.random() < 0.6) T = { x: rod[0], z: rod[2], rod: true, R: 3.5, ri: this.pts.rods.indexOf(rod) };
    else {
      const near = Math.random() < 0.4;
      const a = Math.random() * 6.28, r = near ? rand(0, 1.5) : rand(3, 10);
      const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
      if (!this.walkable(x, z)) return;
      T = { x, z, rod: false, R: 2.0 };
    }
    T.y = this.groundAt(T.x, T.z);
    T.t = 1.4;
    this.fx.telegraph(new THREE.Vector3(T.x, T.y, T.z), { shape: 'circle', radius: T.R, dur: 1.4, color: 0xffe27a });
    this.strikes.push(T);
    audio.sfx('zap', { pitch: 0.7 });
    if (T.rod && this.hintOnce('rod_strike')) this.hud.hint('<b>光る岩</b>のまわりに黄色い円！ 雷を集める岩だ。はなれよう', 3);
  }
  strike(s) {
    const p = new THREE.Vector3(s.x, s.y + (s.rod ? 2.4 : 0), s.z);
    this.fx.bolt(p, { height: 18 });
    this.sky.lightning(); audio.sfx('thunder'); engine.shake(0.2, 0.4);
    const P = this.player;
    if (!this.battle && !this.cinema && !this.flight && Math.hypot(P.pos.x - s.x, P.pos.z - s.z) < s.R) {
      this.zapPlayer(s.x, s.z, s.rod ? '光る岩に落ちた雷に打たれた！ 雷雨の日は、光る岩のそばで<b>じっと立たない</b>ように' : '雷に打たれた！ 地面に<b>黄色い円</b>が出たら、すぐに離れよう');
    }
    for (const wl of this.wilds) if (!wl.gone && wl.state === 'wander' && Math.hypot(wl.actor.pos.x - s.x, wl.actor.pos.z - s.z) < 4) { wl.state = 'flee'; wl.t = 2; }
    // 雷が落ちた光る岩のそばには、雷の結晶が落ちる（ひろえる）
    if (s.rod && s.ri >= 0 && !this.rodDrop.has(s.ri)) {
      this.rodDrop.add(s.ri);
      if (Math.hypot(P.pos.x - s.x, P.pos.z - s.z) < 24 && this.hintOnce('rod_drop')) setTimeout(() => this.hud.hint('雷が落ちた光る岩のそばに、<b>雷の結晶</b>が落ちている！ ランタンの材料になる', 4), 900);
    }
  }
  pickCrystal(i) {
    if (!this.rodDrop.has(i)) return;
    this.rodDrop.delete(i);
    addItem('thunder_crystal', 1);
    const r = this.pts.rods[i];
    audio.sfx('mine', { pitch: 1.4 });
    this.fx.burst(new THREE.Vector3(r[0], r[1] + 0.4, r[2]), { color: 0xfff27a, color2: 0xffffff, count: 16, speed: 3, up: 1.5, size: 0.3, life: 0.5, shape: 2 });
    this.hud.toast(`雷の結晶をひろった（持っている数 ${itemCount('thunder_crystal')}）`, 2);
    save();
  }
  zapPlayer(x, z, msg) {
    const P = this.player;
    this.knock = { dx: (P.pos.x - x) || 0.01, dz: (P.pos.z - z) || 0.01, t: 0.35 };
    P.once('surprise');
    const m = activeMon();
    if (m && curHp(m) > 1) { const mx = maxHp(m); m.hp = Math.max(1, curHp(m) - Math.max(1, Math.round(mx * 0.08))); }
    this.fx.burst(P.centerPos(), { color: 0xfff27a, color2: 0xffffff, count: 26, speed: 5, up: 2, size: 0.32, life: 0.5, gravity: 0 });
    audio.sfx('zap');
    this.hud.hint(this.hintOnce('zapped') ? msg : 'しびれた！ 相棒の体力が少しへった', 3);
  }

  // ---------------------------------------------------------------- 虹
  updateRainbow(dt, instant = false) {
    const on = S.world.weather === 'rainbow';
    const P = this.player.pos;
    const isle = this.isleAt(P.x, P.z);
    const inRain = (isle && isle.id === 'rain' && this.isleSd(P.x, P.z) > -1) || (this.rbK > 0.3 && !!this.deckOn(this.rainbowB, P.x, P.z));
    if (on) this.rbHold = false;
    else if (this.rbK > 0.4 && inRain) this.rbHold = true;
    else if (!inRain) this.rbHold = false;
    const want = on || this.rbHold ? 1 : 0;
    this.rbK += (want - this.rbK) * (instant ? 1 : Math.min(1, dt * 0.8));
    this.rbMat.opacity = this.rbK * 0.78;
    if (this.rbMesh) this.rbMesh.visible = this.rbK > 0.02;
    this.rbActive = this.rbK > 0.45;
    this.sky.rainbowTarget = on ? 1 : 0;
  }
  deckOn(B, x, z) {
    const dx = x - B.a[0], dz = z - B.a[1];
    const t = (dx * B.ux + dz * B.uz) / B.len;
    return t > -0.02 && t < 1.02 && Math.abs(-dx * B.uz + dz * B.ux) < B.w / 2 + 0.3;
  }
  gatherNectar() {
    if (!this.rbActive || S.flags.w7chestN === S.flags.w7rbN) return;
    S.flags.w7chestN = S.flags.w7rbN;
    addItem('nijinomitsu', 2);
    const extra = Math.random() < 0.5;
    if (extra) addItem('cloud_piece', 1);
    const c = this.pts.rainChest;
    audio.sfx('heal', { pitch: 1.3 });
    this.fx.rise(new THREE.Vector3(c[0], c[1], c[2]), { color: 0xffd0f0, count: 30, radius: 2.2, size: 0.32, life: 1.4, speed: 1.8 });
    this.hud.toast(`虹のみつを2つ${extra ? 'と雲のかけら' : ''}手に入れた`, 2.2);
    if (this.hintOnce('nectar')) setTimeout(() => this.hud.hint('<b>虹のみつ</b>は、ニジスイの好物。持っていると、目の前まで飛んできて止まる。虹が出るたびに、またあつめられる', 5), 2300);
    save();
  }

  // ---------------------------------------------------------------- イシガラスの像（夕方まで待つ）
  statueTarget() {
    if (this.battle || this.busyNow()) return null;
    const P = this.player.pos;
    let best = null, bd = 3.6;
    for (const wl of this.wilds) {
      if (wl.gone || wl.sp.behavior !== 'statue' || wl.state !== 'statue') continue;
      const d = wl.actor.dist(this.player);
      if (d < bd) { bd = d; best = wl; }
    }
    if (best && this.waitIt) { this.waitIt.x = P.x; this.waitIt.z = P.z; }
    return best;
  }
  async waitEvening() {
    const wl = this.statueTarget();
    if (!wl) return;
    const r = await this.hud.talk([{ who: '', text: '石のからすの像。宝石の目が、ほんの少しだけ光った気がする……。夕方まで、そばで待つ？', choices: ['待つ', 'やめる'] }]);
    if (r !== 0 || wl.gone) return;
    this.cinema = true;
    await engine.fade(true);
    S.world.hour = 16.15;
    this.sky.setTime(S.world.hour); this.sky.apply(true);
    for (const w of this.wilds) if (!w.gone && w.sp.behavior === 'statue' && w.state === 'statue') this.statueWake(w, w === wl || w.actor.dist(this.player) < 6);
    save();
    await wait(300);
    await engine.fade(false);
    this.cinema = false;
    if (!wl.gone && wl.state === 'woke' && this.hintOnce('statue_wait')) this.hud.hint('夕方になった。像の宝石の目が光り、イシガラスが目をさました！ そばで待っていたので<b>落ち着いている</b>', 4.5);
  }

  // ---------------------------------------------------------------- 野生の出現
  noSpawnAt(x, z, id) {
    const s = this.isleSd(x, z);
    const same = this.wilds.filter((wl) => !wl.gone && wl.sp.id === id).length;
    if (id === 'sorakujira') return s > -4 || s < -26 || same >= 2;
    if (s < 2.2) return true;
    if (this._isle && this._isle.id === 'throne') return true;
    if (Math.hypot(x - this.warpPos.x, z - this.warpPos.z) < 12) return true;
    if (id === 'fuwamee') return same >= 4;
    return same >= 2;
  }
  onWildSpawn(wl) {
    const a = wl.actor;
    a._wl = wl;
    wl.ph = Math.random() * 6.28;
    wl.st = 0;
    switch (wl.sp.behavior) {
      case 'float_herd': this.herdSetup(wl); break;
      case 'friendly': wl.state = 'wander'; a.yOffset = 1.0; break;
      case 'sky_dive': wl.state = 'circle'; wl.noEngage = true; a.yOffset = 6; wl.cd = rand(2, 4); wl.ang = Math.random() * 6.28; break;
      case 'glider': this.gliderSetup(wl); break;
      case 'cloud_swim': this.whaleSetup(wl); break;
      case 'statue': this.statueSetup(wl); break;
      case 'high_sky': wl.state = 'soar'; wl.noEngage = true; a.yOffset = 9; wl.ang = Math.random() * 6.28; break;
      case 'rod_lure': wl.state = 'cloud'; wl.noEngage = true; a.yOffset = 10; wl.ang = Math.random() * 6.28; break;
      case 'weathervane': this.vaneSetup(wl); break;
      case 'grumpy': wl.state = 'grumpy'; wl.noEngage = true; wl.st = rand(5, 9); a.yOffset = 1.2; a.model.root.traverse((o) => { if (o.isMesh && o.name === 'gorokumo_glow') wl.glow = o; }); break;
      default: break;
    }
  }
  // フワメェ：群れでいる（近くの群れに加わる）
  herdSetup(wl) {
    wl.state = 'graze';
    const p = wl.actor.pos;
    const lead = this.wilds.find((o) => !o.gone && o !== wl && o.sp.behavior === 'float_herd' && o.actor.dist(wl.actor) < 40 && ['graze', 'calm'].includes(o.state));
    if (lead) {
      for (let k = 0; k < 6; k++) {
        const x = lead.actor.pos.x + rand(-3, 3), z = lead.actor.pos.z + rand(-3, 3);
        if (this.walkable(x, z) && this.isleSd(x, z) > 1.5) { wl.actor.setPos(x, z, this); break; }
      }
      wl.home.copy(lead.home);
    } else wl.home.set(p.x, 0, p.z);
  }
  nearestFree(list, used, p, maxD, ok = null) {
    let best = -1, bd = maxD;
    list.forEach((m, i) => { if (used.has(i) || (ok && !ok(m))) return; const d = Math.hypot(m[0] - p.x, m[2] - p.z); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  // カゼモモ：木のてっぺんにいる
  gliderSetup(wl) {
    const T = this.pts.trees;
    const i = this.nearestFree(T, this.usedTrees, wl.actor.pos, 45);
    wl.noEngage = true;
    if (i < 0) { wl.state = 'wander'; wl.noEngage = false; return; }
    this.usedTrees.add(i); wl.tree = i;
    const t = T[i];
    wl.actor.setPos(t[0], t[2], this);
    wl.home.set(t[0], 0, t[2]);
    wl.state = 'perch'; wl.st = rand(6, 11);
    wl.actor.yOffset = t[3] * 0.82;
  }
  // ソラクジラ：雲海から背中だけ出して泳ぐ（島のまわりを回る）
  whaleSetup(wl) {
    const a = wl.actor, p = a.pos;
    wl.state = 'swim'; wl.noEngage = true;
    wl.cx = p.x; wl.cz = p.z; wl.r = rand(5, 9); wl.ang = Math.random() * 6.28; wl.dir = Math.random() < 0.5 ? 1 : -1;
    wl.wantY = this.L.cloudY - 0.45;
    a.lockT = 0;
  }
  // イシガラス：台座の上（昼は像のふり）
  statueSetup(wl) {
    a: {
      const i = this.nearestFree(this.pts.peds, this.usedPeds, wl.actor.pos, 50);
      if (i < 0) break a;
      this.usedPeds.add(i); wl.ped = i;
      const t = this.pts.peds[i];
      wl.actor.setPos(t[0], t[2], this);
      wl.home.set(t[0], 0, t[2]);
      wl.actor.yOffset = Math.max(0, t[1] - this.groundAt(t[0], t[2]));
      wl.actor.face(Math.random() * 6.28, true);
    }
    wl.actor.model.root.traverse((o) => { if (o.isMesh && o.name === 'ishigarasu_glow') wl.eyes = o; });
    const per = periodOf(S.world.hour);
    if (per === 'morning' || per === 'day') this.statueSleep(wl);
    else { wl.state = 'awake'; if (wl.eyes) wl.eyes.visible = true; }
  }
  statueSleep(wl) {
    const a = wl.actor;
    wl.state = 'statue'; wl.noEngage = true; a.speedNow = 0;
    if (wl.eyes) wl.eyes.visible = false;
    if (a.model.has('statue')) a.model.play('statue', { loop: true, fade: 0.3, force: true });
    a.lockT = 1e9;
  }
  statueWake(wl, calm) {
    const a = wl.actor;
    a.lockT = 0;
    a.model.play('idle', { fade: 0.3, force: true });
    if (wl.eyes) wl.eyes.visible = true;
    a.model.flash(0xffc070, 0.8, 1.6);
    this.fx.burst(a.headPos(), { color: 0xffc070, color2: 0xffffff, count: 14, speed: 2, up: 1.2, size: 0.3, life: 0.7, shape: 2 });
    if (calm) { wl.state = 'woke'; wl.st = 9; wl.noEngage = false; this.alertMark(wl, '…！'); }
    else { wl.noEngage = false; this.statueHop(wl, 'awake'); }
  }
  /** 台座から前へ飛びおりる（台座の上でなければ、そのまま次の状態へ） */
  statueHop(wl, then) {
    const a = wl.actor;
    if (wl.ped == null || a.yOffset < 0.05) { a.yOffset = 0; wl.state = then; return; }
    const t = this.pts.peds[wl.ped];
    let x = t[0] + Math.sin(a.yaw) * 1.8, z = t[2] + Math.cos(a.yaw) * 1.8;
    if (!this.walkable(x, z)) { x = t[0] - Math.sin(a.yaw) * 1.8; z = t[2] - Math.cos(a.yaw) * 1.8; }
    wl.hop = { x0: a.pos.x, z0: a.pos.z, y0: this.visY(a), x1: x, z1: z, y1: this.groundAt(x, z), then };
    wl.state = 'hopdown'; wl.st = 0;
  }
  // カザミドリ：風見の家の屋根の上
  vaneSetup(wl) {
    const V = this.pts.vanes;
    const i = this.nearestFree(V, this.usedVanes, wl.actor.pos, 50);
    if (i < 0) { wl.state = 'wander'; return; }
    this.usedVanes.add(i); wl.vane = i;
    const v = V[i];
    wl.actor.setPos(v[0], v[2], this);
    wl.home.set(v[0], 0, v[2]);
    wl.state = 'vane'; wl.noEngage = true;
    wl.actor.yOffset = Math.max(0, v[1] - this.groundAt(v[0], v[2]));
  }
  despawn(wl) { this.freeSpots(wl); super.despawn(wl); }
  freeSpots(wl) {
    if (wl.tree != null) { this.usedTrees.delete(wl.tree); wl.tree = null; }
    if (wl.ped != null) { this.usedPeds.delete(wl.ped); wl.ped = null; }
    if (wl.vane != null) { this.usedVanes.delete(wl.vane); wl.vane = null; }
    if (wl.tele) { wl.tele.remove(); wl.tele = null; }
  }

  async startBattle(wls, opt = {}) {
    if (this.battle || this.cinema || this.flight || this._starting) return;
    for (const wl of wls) {
      const a = wl.actor;
      a.yOffset = 0; a.obj.visible = true;
      if (wl.tele) { wl.tele.remove(); wl.tele = null; }
      if (a.lockT > 0) { a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true }); }
      if (wl.eyes) wl.eyes.visible = true;
      if (wl.glow) wl.glow.visible = true;
      if (wl.ped != null) {
        // 台座の上にいたら、主人公のほうへ飛びおりてから
        const t = this.pts.peds[wl.ped], P = this.player.pos;
        const dx = P.x - t[0], dz = P.z - t[2], l = Math.hypot(dx, dz) || 1;
        a.setPos(t[0] + dx / l * 1.8, t[2] + dz / l * 1.8, this);
        this.usedPeds.delete(wl.ped); wl.ped = null;
      }
      if (wl.vane != null) { this.usedVanes.delete(wl.vane); wl.vane = null; }
      if (wl.tree != null) { this.usedTrees.delete(wl.tree); wl.tree = null; }
      // 島の外（雲海のそば）にいたら、ふちの内がわへ
      if (!this.walkable(a.pos.x, a.pos.z, !!a.sp?.flying)) {
        const P = this.player.pos;
        a.setPos(P.x + (a.pos.x - P.x) * 0.5, P.z + (a.pos.z - P.z) * 0.5, this);
      }
    }
    return super.startBattle(wls, opt);
  }
  trapStartFor(wl) {
    if (wl.trapped > 0 || wl.state === 'eating') return super.trapStartFor(wl);
    switch (wl.state) {
      case 'calm': return { enemyStart: { calm: true, label: '鈴の音に、うっとりしている' } };
      case 'hover': return { enemyStart: { calm: true, label: '虹のみつのにおいに、うっとりしている' } };
      case 'ground': return { enemyStart: { status: 'stun', dur: 2.4, label: '急降下のあと、地面すれすれで止まっている！' } };
      case 'landed': return { enemyStart: { status: 'stun', dur: 2.0, label: '着地したばかりで、体勢をくずしている！' } };
      case 'rim': return { enemyStart: { calm: true, label: '雲の上を、のんびり泳いでいる' } };
      case 'woke': return { enemyStart: { calm: true, label: '目をさましたばかりで、ぼんやりしている' } };
      case 'rest': return { enemyStart: { status: 'para', dur: 3.0, calm: true, label: '雷を落としたばかりで、ひと休み中' } };
      case 'down': return { enemyStart: { calm: true, label: '突風がやんで、ひと息ついている' } };
      case 'clear': return { enemyStart: { calm: true, label: '雷を落として、すっきりしている' } };
      default: return super.trapStartFor(wl);
    }
  }
  canAmbush() { const P = this.player.pos; return this.partnerOk() && !this.busyNow() && !this.nearRest(P.x, P.z, 6); }

  // ---------------------------------------------------------------- 野生の動き
  /** 戦いのあと（逃げた・逃げられた）：空の魔獣は飛び去り、ほかはしばらく逃げてから、もとの暮らしにもどる */
  async onBattleEnd(res, b, wls) {
    for (const wl of wls) wl.after = true;
    return super.onBattleEnd(res, b, wls);
  }
  afterBattle(wl, dt) {
    const a = wl.actor, B = wl.sp.behavior, P = this.player.pos;
    if (['sky_dive', 'high_sky', 'rod_lure', 'cloud_swim', 'glider'].includes(B)) {
      wl.noEngage = true;
      wl.goneT = (wl.goneT || 0) + dt;
      const dx = a.pos.x - P.x, dz = a.pos.z - P.z, l = Math.hypot(dx, dz) || 1;
      a.pos.x += dx / l * dt * 5; a.pos.z += dz / l * dt * 5;
      a.face(Math.atan2(dx, dz)); a.speedNow = a.runSpeed;
      const sink = B === 'cloud_swim';
      this.flyEase(a, sink ? this.L.cloudY - 3 : this.visY(a) + 7, dt * (sink ? 1.2 : 0.8));
      if (wl.goneT > 2.4) {
        this.fx.burst(a.centerPos().setY(this.visY(a) + a.height * 0.5), { color: 0xffffff, color2: 0xdff6ff, count: 16, speed: 3, up: 1, size: 0.4, life: 0.8, gravity: 0 });
        this.despawn(wl);
      }
      return true;
    }
    if (wl.state === 'flee') return false;
    wl.after = false;
    switch (B) {
      case 'float_herd': wl.state = 'graze'; break;
      case 'grumpy': wl.state = 'grumpy'; wl.st = rand(5, 9); break;
      case 'weathervane': wl.state = 'wander'; break;
      default: break;
    }
    return false;
  }

  wildBehavior(wl, dt, { d, running, wary, per }) {
    const s = wl.sp;
    if (wl.window > 0) wl.window -= dt;
    if (wl.after) return this.afterBattle(wl, dt);
    switch (s.behavior) {
      case 'float_herd': return this.herdBehavior(wl, dt, d, running);
      case 'friendly': return this.nijiBehavior(wl, dt, d);
      case 'sky_dive': return this.hawkBehavior(wl, dt, d, wary);
      case 'glider': return this.gliderBehavior(wl, dt, d, running);
      case 'cloud_swim': return this.whaleBehavior(wl, dt, d);
      case 'statue': return this.statueBehavior(wl, dt, d, running, per);
      case 'high_sky': return this.dragonBehavior(wl, dt, d);
      case 'rod_lure': return this.raiwashiBehavior(wl, dt, d);
      case 'weathervane': return this.vaneBehavior(wl, dt, d, running);
      case 'grumpy': return this.grumpyBehavior(wl, dt, d, wary);
      default: return false;
    }
  }
  // フワメェ：驚くと空へ浮く。鈴で降りてくる
  herdBehavior(wl, dt, d, running) {
    const a = wl.actor, P = this.player;
    const bob = Math.sin(engine.time * 1.6 + wl.ph) * 0.25;
    if (wl.state === 'float') {
      a.yOffset += (5.2 + bob - a.yOffset) * Math.min(1, dt * 1.5);
      if (d < 9) a.move(a.pos.x - P.pos.x, a.pos.z - P.pos.z, a.walkSpeed * 0.5, dt, this);
      else a.speedNow = 0;
      wl.st -= dt;
      if (d > 22 && wl.st <= 0) wl.state = 'descend';
      if (d < 14 && this.hintOnce('fuwa_float')) this.hud.hint('フワメェの群れが空へ浮いてしまった！ とても届かない……。右の<b>「鈴」</b>を鳴らしてみよう', 4.5);
      return true;
    }
    if (wl.state === 'descend') {
      a.speedNow = 0;
      a.yOffset = Math.max(0, a.yOffset - dt * 2.2);
      if (a.yOffset <= 0.01) { a.yOffset = 0; wl.state = 'calm'; wl.st = 12; wl.noEngage = false; this.alertMark(wl, '♪'); audio.sfx('cry', { pitch: wl.sp.cry }); }
      return true;
    }
    if (wl.state === 'calm') {
      a.yOffset += (0 - a.yOffset) * Math.min(1, dt * 3);
      wl.st -= dt;
      if (running && d < 5) { this.herdFloat(wl); return true; }
      if (wl.st <= 0) { wl.state = 'graze'; wl.noEngage = false; }
      a.speedNow = 0;
      if (a.lockT <= 0 && Math.random() < dt * 0.3) a.once(Math.random() < 0.5 ? 'eat' : 'idle2');
      return true;
    }
    // 草をはんでいる（ふつうのうろうろ）。走って近づく・近づきすぎると浮く
    a.yOffset += (0 - a.yOffset) * Math.min(1, dt * 3);
    wl.noEngage = false;
    const night = periodOf(S.world.hour) === 'night';
    if ((running && d < 10) || (!night && d < 4.2)) { this.herdFloat(wl); return true; }
    if (d < 13 && this.hintOnce('fuwa')) this.hud.hint('フワメェの群れが草をはんでいる。驚かせると空へ浮いてしまう。<b>鈴</b>を鳴らすと、落ち着いてくれるらしい', 4.5);
    return false;
  }
  herdFloat(wl) {
    const G = this.wilds.filter((o) => !o.gone && o.sp.behavior === 'float_herd' && o.actor.dist(wl.actor) < 14 && ['graze', 'calm'].includes(o.state));
    for (const o of G) {
      o.state = 'float'; o.st = 8; o.noEngage = true;
      this.alertMark(o, '！');
      this.fx.burst(o.actor.pos.clone().setY(o.actor.pos.y + 0.3), { color: 0xffffff, color2: 0xeaf6ff, count: 10, speed: 2, up: 2, size: 0.45, life: 0.8, gravity: 0 });
    }
    audio.sfx('cry', { pitch: wl.sp.cry * 1.25 });
  }
  // ニジスイ：虹のみつを持っていると目の前で止まる。持っていないと速く逃げる
  nijiBehavior(wl, dt, d) {
    const a = wl.actor, P = this.player;
    a.yOffset += (1.0 + Math.sin(engine.time * 5 + wl.ph) * 0.18 - a.yOffset) * Math.min(1, dt * 4);
    const has = itemCount('nijinomitsu') > 0;
    if (has && d < 18) {
      const fx = P.pos.x + Math.sin(P.yaw) * 1.8, fz = P.pos.z + Math.cos(P.yaw) * 1.8;
      const dd = Math.hypot(fx - a.pos.x, fz - a.pos.z);
      if (dd > 0.4) a.move(fx - a.pos.x, fz - a.pos.z, Math.min(a.runSpeed, dd * 3), dt, this);
      else { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); }
      if (d < 3.2) {
        if (wl.state !== 'hover') { wl.state = 'hover'; this.alertMark(wl, '♪'); if (this.hintOnce('niji_hover')) this.hud.hint('虹のみつのにおいにつられて、ニジスイが目の前で止まった！ いまなら<b>落ち着いたまま</b>戦える', 4); }
      } else if (wl.state === 'hover') wl.state = 'approach';
      wl.noEngage = false;
      return true;
    }
    if (wl.state === 'hover' || wl.state === 'approach') wl.state = 'wander';
    if (d < 10 && wl.state !== 'flee') {
      wl.state = 'flee'; wl.t = 3; wl.noEngage = true; this.alertMark(wl);
      if (this.hintOnce('niji_flee')) this.hud.hint('ニジスイはとても速い……。<b>虹のみつ</b>を持っていると、目の前まで飛んできて止まるらしい（虹の小島で集められる）', 5);
    }
    if (wl.state !== 'flee') wl.noEngage = false;
    return false;
  }
  // ハヤテブサ：空を回り、ねらいを定めて急降下。よけると地面すれすれで止まる
  hawkBehavior(wl, dt, d, wary) {
    const a = wl.actor, P = this.player;
    switch (wl.state) {
      case 'circle': {
        wl.ang += dt * 0.7;
        const r = 5;
        const tx = wl.home.x + Math.cos(wl.ang) * r, tz = wl.home.z + Math.sin(wl.ang) * r;
        a.pos.x += (tx - a.pos.x) * Math.min(1, dt * 2); a.pos.z += (tz - a.pos.z) * Math.min(1, dt * 2);
        a.face(wl.ang + Math.PI / 2); a.speedNow = a.walkSpeed;
        this.flyEase(a, this.homeY(wl) + 6 + Math.sin(engine.time * 1.3 + wl.ph) * 0.4, dt * 2);
        wl.cd -= dt;
        if (d < 15 && wl.cd <= 0 && !wary && this.canAmbush()) this.hawkAim(wl);
        else if (d < 20 && this.hintOnce('hawk')) this.hud.hint('ハヤテブサが空を回りながら、こちらをねらっている……。<b>赤い線</b>が出たら横へよけよう', 4.5);
        return true;
      }
      case 'aim': {
        a.speedNow = 0; wl.st -= dt;
        a.faceTo(P.pos.x, P.pos.z);
        if (wl.st <= 0) {
          wl.state = 'dive'; wl.st = 0; wl.hitDone = false;
          if (a.model.has('dive')) { a.model.play('dive', { loop: true, fade: 0.1, force: true }); a.lockT = 1e9; }
          audio.sfx('dodge', { pitch: 0.8 });
        }
        return true;
      }
      case 'dive': {
        const D = wl.dive;
        wl.st += dt;
        const k = Math.min(1, wl.st / 0.7);
        a.pos.x = D.x0 + D.dx * D.len * k; a.pos.z = D.z0 + D.dz * D.len * k;
        // 空の高さから、線の先の地面すれすれへ
        this.setFlyY(a, D.y1 + (D.y0 - D.y1) * (1 - k) * (1 - k));
        a.speedNow = 0;
        if (Math.random() < 0.6) this.fx.burst(a.centerPos(), { color: 0xffffff, count: 2, speed: 1, up: 0, size: 0.3, life: 0.4, gravity: 0 });
        if (!wl.hitDone && a.yOffset < 2.6 && d < 1.6 && this.canAmbush()) {
          wl.hitDone = true; wl.tele && wl.tele.remove(); wl.tele = null;
          this.alertMark(wl, '！');
          this.startBattle([wl], { ambush: true });
          if (this.hintOnce('hawk_hit')) setTimeout(() => this.hud.hint('急降下をよけきれなかった！ ハヤテブサは<b>急降下をよける</b>と、地面すれすれで一瞬止まる', 5), 2600);
          return true;
        }
        if (k >= 1) {
          wl.state = 'ground'; wl.st = 3; wl.noEngage = false; wl.window = 3;
          a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true });
          a.yOffset = 0.35;
          this.alertMark(wl, '！？');
          this.fx.burst(a.pos.clone().setY(a.pos.y + 0.2), { color: 0xd8f0ff, count: 14, speed: 3, up: 1, size: 0.35, life: 0.5 });
          if (this.hintOnce('hawk_dodge')) this.hud.hint('よけた！ ハヤテブサが地面すれすれで止まっている。<b>いまのうちに</b>戦いを始めよう', 4);
        }
        return true;
      }
      case 'ground': {
        a.speedNow = 0; wl.st -= dt;
        a.yOffset += (0.3 - a.yOffset) * Math.min(1, dt * 4);
        if (wl.st <= 0) { wl.state = 'rise'; wl.noEngage = true; wl.cd = rand(4, 7); }
        return true;
      }
      case 'rise': {
        const dx = wl.home.x - a.pos.x, dz = wl.home.z - a.pos.z;
        a.pos.x += dx * Math.min(1, dt * 1.2); a.pos.z += dz * Math.min(1, dt * 1.2);
        const top = this.homeY(wl) + 6;
        this.flyEase(a, top, dt * 1.5);
        a.face(Math.atan2(dx, dz)); a.speedNow = a.walkSpeed;
        if (this.visY(a) > top - 0.4) { wl.state = 'circle'; wl.ang = Math.atan2(a.pos.z - wl.home.z, a.pos.x - wl.home.x); }
        return true;
      }
      default: return false;
    }
  }
  hawkAim(wl) {
    const a = wl.actor, P = this.player;
    const dx = P.pos.x - a.pos.x, dz = P.pos.z - a.pos.z, l = Math.hypot(dx, dz) || 1;
    const ux = dx / l, uz = dz / l;
    let len = Math.max(8, l + 5);
    while (len > 4 && !this.walkable(a.pos.x + ux * len, a.pos.z + uz * len, true)) len -= 1;
    const ex = a.pos.x + ux * len, ez = a.pos.z + uz * len;
    wl.dive = { x0: a.pos.x, z0: a.pos.z, dx: ux, dz: uz, len, y0: this.visY(a), y1: this.groundAt(ex, ez) + 0.35 };
    wl.state = 'aim'; wl.st = 1.0;
    const g = this.groundAt(P.pos.x, P.pos.z);
    wl.tele = this.fx.telegraph(new THREE.Vector3(a.pos.x, g, a.pos.z), { shape: 'line', dir: Math.atan2(ux, uz), length: len, width: 2.0, dur: 1.0 });
    this.alertMark(wl, '！');
    audio.sfx('cry', { pitch: wl.sp.cry * 1.3 });
  }
  // カゼモモ：木から木へ滑空。着地の瞬間がねらい目。走ると驚いてまた木へ
  gliderBehavior(wl, dt, d, running) {
    const a = wl.actor, T = this.pts.trees;
    switch (wl.state) {
      case 'perch': {
        a.speedNow = 0; wl.st -= dt;
        if (wl.tree != null) a.yOffset += (T[wl.tree][3] * 0.82 + Math.sin(engine.time * 2 + wl.ph) * 0.05 - a.yOffset) * Math.min(1, dt * 3);
        if (d < 14 && this.hintOnce('momo')) this.hud.hint('カゼモモが木のてっぺんにいる。木から木へ滑空するらしい。<b>緑の円</b>が出た木の下で待ってみよう', 4.5);
        if (wl.st <= 0) this.gliderPick(wl);
        return true;
      }
      case 'wait': {
        a.speedNow = 0; wl.st -= dt;
        if (wl.st <= 0) {
          wl.state = 'glide'; wl.st = 0;
          if (a.model.has('glide')) { a.model.play('glide', { loop: true, fade: 0.15, force: true }); a.lockT = 1e9; }
          audio.sfx('dodge', { pitch: 1.3 });
        }
        return true;
      }
      case 'glide': {
        const G = wl.glide;
        wl.st += dt;
        const k = Math.min(1, wl.st / G.dur);
        const h = smooth01(k);
        a.pos.x = G.x0 + (G.x1 - G.x0) * h; a.pos.z = G.z0 + (G.z1 - G.z0) * h;
        const y = G.y0 + (G.y1 - G.y0) * k + Math.sin(Math.PI * k) * 1.2;
        this.setFlyY(a, y);
        a.face(Math.atan2(G.x1 - G.x0, G.z1 - G.z0));
        if (k >= 1) {
          wl.state = 'landed'; wl.st = 3.2; wl.noEngage = false; wl.window = 3.2;
          a.yOffset = 0; a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true });
          this.fx.burst(a.pos.clone().setY(a.pos.y + 0.1), { color: 0xe8f6d8, count: 10, speed: 2, up: 1, size: 0.3, life: 0.5 });
          if (d < 12 && this.hintOnce('momo_land')) this.hud.hint('カゼモモが着地した！ <b>いまのうちに</b>戦いを始めると、体勢をくずしたまま始まる', 4);
        }
        return true;
      }
      case 'landed': {
        a.speedNow = 0; wl.st -= dt;
        if ((running && d < 7) || wl.st <= 0) {
          if (running && d < 7) { this.alertMark(wl); if (this.hintOnce('momo_run')) this.hud.hint('走ったので、カゼモモが驚いて木へもどってしまった。<b>そっと</b>待とう', 3.5); }
          wl.state = 'climb'; wl.noEngage = true; wl.st = 0;
        }
        return true;
      }
      case 'climb': {
        a.speedNow = 0;
        const top = wl.tree != null ? T[wl.tree][3] * 0.82 : 2;
        a.yOffset += (top - a.yOffset) * Math.min(1, dt * 2.5);
        if (Math.abs(top - a.yOffset) < 0.15) { wl.state = 'perch'; wl.st = rand(7, 11); }
        return true;
      }
      default: return false;
    }
  }
  gliderPick(wl) {
    const a = wl.actor, T = this.pts.trees;
    const cand = [];
    T.forEach((t, i) => {
      if (i === wl.tree || this.usedTrees.has(i)) return;
      const dd = Math.hypot(t[0] - a.pos.x, t[2] - a.pos.z);
      if (dd > 6 && dd < 22) cand.push(i);
    });
    if (!cand.length) { wl.st = rand(6, 10); return; }
    const j = cand[Math.floor(Math.random() * cand.length)];
    const t0 = wl.tree != null ? T[wl.tree] : null, t1 = T[j];
    // 着地は木の根もと（少し手前）
    const fx = t1[0] + (a.pos.x - t1[0]) * 0.12, fz = t1[2] + (a.pos.z - t1[2]) * 0.12;
    const y0 = (t0 ? t0[1] + t0[3] * 0.82 : a.pos.y + a.yOffset);
    wl.glide = { x0: a.pos.x, z0: a.pos.z, x1: fx, z1: fz, y0, y1: this.groundAt(fx, fz), dur: Math.max(1.2, Math.hypot(fx - a.pos.x, fz - a.pos.z) / 7) };
    if (wl.tree != null) this.usedTrees.delete(wl.tree);
    this.usedTrees.add(j); wl.tree = j;
    wl.home.set(t1[0], 0, t1[2]);
    wl.state = 'wait'; wl.st = 2.0;
    wl.tele = this.fx.telegraph(new THREE.Vector3(fx, this.groundAt(fx, fz), fz), { shape: 'circle', radius: 1.6, dur: 2.0 + wl.glide.dur, color: 0x7ae0a0 });
    setTimeout(() => { wl.tele = null; }, (2.0 + wl.glide.dur) * 1000);
  }
  // ソラクジラ：雲海を泳ぐ。上昇気流で跳ぶと、島のふちまで上がってくる
  whaleBehavior(wl, dt, d) {
    const a = wl.actor;
    const bob = Math.sin(engine.time * 0.9 + wl.ph) * 0.12;
    switch (wl.state) {
      case 'swim': {
        wl.ang += dt * 0.12 * wl.dir;
        let tx = wl.cx + Math.cos(wl.ang) * wl.r, tz = wl.cz + Math.sin(wl.ang) * wl.r;
        if (this.isleSd(tx, tz) > -3.5) { wl.dir *= -1; wl.ang += dt * 0.24 * wl.dir; tx = wl.cx + Math.cos(wl.ang) * wl.r; tz = wl.cz + Math.sin(wl.ang) * wl.r; }
        const dx = tx - a.pos.x, dz = tz - a.pos.z;
        a.pos.x += dx * Math.min(1, dt * 1.5); a.pos.z += dz * Math.min(1, dt * 1.5);
        if (Math.hypot(dx, dz) > 0.02) a.face(Math.atan2(dx, dz));
        a.speedNow = a.walkSpeed * 0.7;
        this.setFlyY(a, this.L.cloudY - 0.45 + bob);
        wl.puffT = (wl.puffT || rand(3, 6)) - dt;
        if (wl.puffT <= 0) { wl.puffT = rand(4, 8); this.fx.rise(a.headPos().setY(this.L.cloudY + 0.4), { color: 0xffffff, count: 8, radius: 0.3, size: 0.4, life: 1.2, speed: 3 }); }
        if (d < 30 && this.hintOnce('whale')) this.hud.hint('雲海から大きな背中が見える……ソラクジラだ。<b>上昇気流で高く跳ぶ</b>と、雲の上まで上がってくるらしい', 5);
        return true;
      }
      case 'rise': {
        const R = wl.rise;
        wl.st += dt;
        const k = Math.min(1, wl.st / 2.4);
        a.pos.x += (R.x - a.pos.x) * Math.min(1, dt * 2); a.pos.z += (R.z - a.pos.z) * Math.min(1, dt * 2);
        this.setFlyY(a, this.L.cloudY - 0.45 + (R.y - this.L.cloudY + 0.45) * smooth01(k));
        a.speedNow = a.walkSpeed * 0.5;
        if (k > 0.25 && !wl.splashed) { wl.splashed = true; this.fx.burst(new THREE.Vector3(a.pos.x, this.L.cloudY + 0.3, a.pos.z), { color: 0xffffff, color2: 0xeaf6ff, count: 30, speed: 4, up: 4, size: 0.7, life: 1.2, gravity: -2 }); audio.sfx('wave'); }
        if (k >= 1) {
          wl.state = 'rim'; wl.st = 11; wl.noEngage = false;
          audio.sfx('cry', { pitch: wl.sp.cry * 0.7 });
          if (this.hintOnce('whale_up')) this.hud.hint('ソラクジラが雲の上まで上がってきた！ 島のふちに沿って泳いでいる。<b>いまなら戦える</b>', 4.5);
        }
        return true;
      }
      case 'rim': {
        const I = wl.isle;
        wl.st -= dt;
        if (I) {
          const T = this.rimTangent(I, a.pos.x, a.pos.z, wl.dir);
          const sd = this.sdOf(I, a.pos.x, a.pos.z);
          const corr = (-1.3 - sd) * 1.5;
          a.pos.x += (T.tx * a.walkSpeed * 0.55 + T.gx * corr) * dt;
          a.pos.z += (T.tz * a.walkSpeed * 0.55 + T.gz * corr) * dt;
          a.face(Math.atan2(T.tx, T.tz));
        }
        a.speedNow = a.walkSpeed * 0.55;
        this.setFlyY(a, wl.rise.y + 0.2 + bob);
        if (wl.st <= 0) { wl.state = 'sink'; wl.st = 0; wl.noEngage = true; }
        return true;
      }
      case 'sink': {
        wl.st += dt;
        const k = Math.min(1, wl.st / 2.2);
        const I = wl.isle;
        if (I) {
          const T = this.rimTangent(I, a.pos.x, a.pos.z, wl.dir);
          a.pos.x -= T.gx * dt * 3; a.pos.z -= T.gz * dt * 3;
        }
        this.setFlyY(a, wl.rise.y + 0.2 + (this.L.cloudY - 0.45 - wl.rise.y - 0.2) * smooth01(k));
        if (k >= 1) { wl.state = 'swim'; wl.cx = a.pos.x - Math.cos(wl.ang) * wl.r; wl.cz = a.pos.z - Math.sin(wl.ang) * wl.r; wl.splashed = false; }
        return true;
      }
      default: return false;
    }
  }
  whaleRise(wl, p) {
    // 着地点にいちばん近い島のふち（ふちから1.3m外）へ
    const I = this.isleAt(p.x, p.z);
    if (!I) return;
    const a = wl.actor;
    let x = a.pos.x, z = a.pos.z;
    for (let k = 0; k < 40; k++) {
      const s = this.sdOf(I, x, z);
      if (Math.abs(s + 1.3) < 0.15) break;
      const T = this.rimTangent(I, x, z);
      x += T.gx * (-1.3 - s) * 0.8; z += T.gz * (-1.3 - s) * 0.8;
    }
    // ふちに沿って、着地点のほうへ少し寄せる
    const dx = p.x - x, dz = p.z - z, l = Math.hypot(dx, dz);
    if (l > 12) { x += dx / l * (l - 12) * 0.5; z += dz / l * (l - 12) * 0.5; }
    wl.isle = I;
    wl.rise = { x, z, y: this.groundAt(p.x, p.z) };
    wl.state = 'rise'; wl.st = 0; wl.splashed = false;
    wl.dir = Math.random() < 0.5 ? 1 : -1;
  }
  // イシガラス：昼は像。夕方、宝石の目が光ったら動き出す。そばで待っていれば落ち着いている
  statueBehavior(wl, dt, d, running, per) {
    const a = wl.actor;
    const dayish = per === 'morning' || per === 'day';
    if (wl.state === 'hopdown') {
      const H = wl.hop;
      wl.st += dt;
      const k = Math.min(1, wl.st / 0.55);
      a.pos.x = H.x0 + (H.x1 - H.x0) * k; a.pos.z = H.z0 + (H.z1 - H.z0) * k;
      this.setFlyY(a, H.y0 + (H.y1 - H.y0) * k + Math.sin(Math.PI * k) * 0.7);
      a.speedNow = 0;
      if (k >= 1) {
        a.yOffset = 0; wl.state = H.then; wl.t = rand(1, 2);
        if (wl.ped != null) { this.usedPeds.delete(wl.ped); wl.ped = null; }
        this.fx.burst(a.pos.clone().setY(a.pos.y + 0.1), { color: 0xd8d0c0, count: 8, speed: 2, up: 1, size: 0.25, life: 0.4 });
      }
      return true;
    }
    if (wl.state === 'statue') {
      a.speedNow = 0;
      if (!dayish) { this.statueWake(wl, d < 5); if (wl.state === 'woke' && this.hintOnce('statue_woke')) this.hud.hint('夕方になって、像の宝石の目が光った！ イシガラスが目をさました。そばで待っていたので<b>落ち着いている</b>', 4.5); return true; }
      if (d < 9 && this.hintOnce('statue')) this.hud.hint('からすの形の石の像……。ほかの像とどこかちがう。<b>夕方まで待って</b>みよう（像のそばで「夕方まで待つ」）', 5);
      return true;
    }
    if (wl.state === 'woke') {
      a.speedNow = 0; wl.st -= dt;
      if (d < 10) a.faceTo(this.player.pos.x, this.player.pos.z);
      if (wl.st <= 0 || (running && d < 5)) this.statueHop(wl, 'awake');
      return true;
    }
    // 起きている：台座から飛びおりて、あたりを歩く。近づくと逃げる
    if (wl.ped != null && a.yOffset > 0.05) { this.statueHop(wl, 'awake'); return true; }
    if (dayish && wl.state !== 'flee' && d > 12) { this.statueSleep(wl); return true; }
    if (wl.state !== 'flee' && ((running && d < 10) || d < 6.5)) {
      wl.state = 'flee'; wl.t = 3; wl.noEngage = true; this.alertMark(wl);
      if (this.hintOnce('statue_flee')) this.hud.hint('イシガラスは、起きているときは用心深い。昼のうちに<b>像のそばで待って</b>いれば、目覚めたときに落ち着いている', 5);
    }
    if (wl.state !== 'flee') wl.noEngage = false;
    return false;
  }
  // ハネリュウ：空の高いところ。上昇気流で跳ぶと勝負を挑んでくる
  dragonBehavior(wl, dt, d) {
    const a = wl.actor, P = this.player;
    if (wl.state === 'soar') {
      wl.ang += dt * 0.45;
      const r = 8;
      const tx = wl.home.x + Math.cos(wl.ang) * r, tz = wl.home.z + Math.sin(wl.ang) * r;
      a.pos.x += (tx - a.pos.x) * Math.min(1, dt * 1.5); a.pos.z += (tz - a.pos.z) * Math.min(1, dt * 1.5);
      a.face(wl.ang + Math.PI / 2); a.speedNow = a.walkSpeed;
      this.flyEase(a, this.homeY(wl) + 9 + Math.sin(engine.time * 0.8 + wl.ph) * 0.6, dt);
      if (d < 26 && this.hintOnce('dragon')) this.hud.hint('ハネリュウが空高くを飛んでいる。降りてこない……。<b>上昇気流で同じ高さまで跳ぶ</b>と、勝負を挑んでくるらしい', 5);
      return true;
    }
    if (wl.state === 'swoop') {
      wl.st -= dt;
      const dx = P.pos.x - a.pos.x, dz = P.pos.z - a.pos.z, l = Math.hypot(dx, dz);
      if (l > 3.2) { a.pos.x += dx / l * Math.min(l - 3.2, dt * 9); a.pos.z += dz / l * Math.min(l - 3.2, dt * 9); }
      a.faceTo(P.pos.x, P.pos.z); a.speedNow = 0;
      this.flyEase(a, this.groundAt(P.pos.x, P.pos.z) + 0.3, dt * 2.5);
      if (wl.st <= 0) {
        if (!this.canAmbush()) { wl.state = 'soar'; wl.noEngage = true; return true; }
        wl.noEngage = false;
        this.startBattle([wl], { surprise: '同じ高さまで跳んできた相手に、ハネリュウが勝負を挑んできた！' });
      }
      return true;
    }
    return false;
  }
  haneryuChallenge(wl) {
    wl.state = 'swoop'; wl.st = 1.6; wl.noEngage = true;
    this.alertMark(wl, '！');
    audio.sfx('roar', { pitch: 1.6 });
  }
  // ライワシ：雷雨の日だけ。光る岩のそばでじっと待つと、雷を落としに降りてくる
  raiwashiBehavior(wl, dt, d) {
    const a = wl.actor;
    switch (wl.state) {
      case 'cloud': {
        wl.ang += dt * 0.35;
        const tx = wl.home.x + Math.cos(wl.ang) * 7, tz = wl.home.z + Math.sin(wl.ang) * 7;
        a.pos.x += (tx - a.pos.x) * Math.min(1, dt * 1.5); a.pos.z += (tz - a.pos.z) * Math.min(1, dt * 1.5);
        a.face(wl.ang + Math.PI / 2); a.speedNow = a.walkSpeed;
        this.flyEase(a, this.homeY(wl) + 10 + Math.sin(engine.time + wl.ph) * 0.5, dt);
        if (Math.random() < dt * 0.4) this.fx.burst(a.centerPos(), { color: 0xfff27a, color2: 0xffffff, count: 3, speed: 2, up: 0, size: 0.25, life: 0.3, gravity: 0 });
        if (d < 26 && this.hintOnce('raiwashi')) this.hud.hint('雷雲の中をライワシが泳いでいる。<b>光る岩</b>のそばで（少し離れて）<b>じっと待つ</b>と、雷を落としに降りてくるらしい', 5);
        return true;
      }
      case 'come': {
        const R = wl.rod;
        const dx = R[0] - a.pos.x, dz = R[2] - a.pos.z, l = Math.hypot(dx, dz);
        if (l > 0.3) { a.pos.x += dx / l * Math.min(l, dt * 8); a.pos.z += dz / l * Math.min(l, dt * 8); a.face(Math.atan2(dx, dz)); }
        a.speedNow = a.walkSpeed;
        this.flyEase(a, R[1] + 5, dt * 1.5);
        if (l < 0.5 && this.visY(a) < R[1] + 5.6) {
          wl.state = 'strike'; wl.st = 0.6;
          this.fx.telegraph(new THREE.Vector3(R[0], R[1], R[2]), { shape: 'circle', radius: 3.5, dur: 0.6, color: 0xffe27a });
          audio.sfx('zap', { pitch: 1.2 });
        }
        return true;
      }
      case 'strike': {
        a.speedNow = 0; wl.st -= dt;
        if (wl.st <= 0) {
          const R = wl.rod;
          this.strike({ x: R[0], z: R[2], y: R[1], rod: true, R: 3.5, ri: this.pts.rods.indexOf(R) });
          wl.state = 'rest'; wl.st = 6.5; wl.noEngage = false;
          const P = this.player.pos;
          const dx = P.x - R[0], dz = P.z - R[2], l = Math.hypot(dx, dz) || 1;
          let x = R[0] + dx / l * 1.8, z = R[2] + dz / l * 1.8;
          if (!this.walkable(x, z, true)) { x = R[0]; z = R[2]; }
          a.setPos(x, z, this);
          this.alertMark(wl, '♪');
          if (this.hintOnce('raiwashi_rest')) this.hud.hint('ライワシが雷を落として、ひと休みしている！ <b>いまなら</b>しびれたまま戦える', 4);
        }
        return true;
      }
      case 'rest': {
        a.speedNow = 0; wl.st -= dt;
        a.yOffset += (0.6 + Math.sin(engine.time * 2 + wl.ph) * 0.1 - a.yOffset) * Math.min(1, dt * 3);
        if (wl.st <= 0) { wl.state = 'cloud'; wl.noEngage = true; }
        return true;
      }
      default: return false;
    }
  }
  /** 雷雨の日に光る岩のそばでじっとしていたら、ライワシを呼ぶ（update から） */
  checkRodLure() {
    if (S.world.weather !== 'storm') return;
    const P = this.player.pos;
    if (this.stillT < 2.5) { this.rodCalled = false; return; }
    if (this.rodCalled) return;
    let rod = null, rd = 1e9;
    for (const r of this.pts.rods) { const d = Math.hypot(r[0] - P.x, r[2] - P.z); if (d < rd) { rd = d; rod = r; } }
    if (!rod || rd > 7.5) return;
    this.rodCalled = true;
    let best = null, bd = 60;
    for (const wl of this.wilds) if (!wl.gone && wl.sp.behavior === 'rod_lure' && wl.state === 'cloud') { const d = Math.hypot(wl.actor.pos.x - rod[0], wl.actor.pos.z - rod[2]); if (d < bd) { bd = d; best = wl; } }
    if (!best) return;
    best.state = 'come'; best.rod = rod;
    this.alertMark(best, '！');
    if (rd < 3.6 && this.hintOnce('rod_close')) this.hud.hint('ライワシが降りてくる！ 光る岩の<b>すぐそばにいると、雷に巻きこまれる</b>。少し離れよう', 4);
  }
  // カザミドリ：屋根の上で風にくるくる回る。突風がやむと、地面に降りてくる
  vaneBehavior(wl, dt, d, running) {
    const a = wl.actor, G = this.gust;
    if (wl.state === 'vane') {
      a.speedNow = 0;
      const spin = G.k > 0.15;
      if (spin && a.model.currentName !== 'spin' && a.model.has('spin')) { a.model.play('spin', { loop: true, fade: 0.2, force: true }); a.lockT = 1e9; }
      if (!spin && a.model.currentName === 'spin') { a.lockT = 0; a.model.play('idle', { fade: 0.3, force: true }); }
      if (spin && Math.random() < dt * 3) this.fx.burst(a.centerPos(), { color: 0xffffff, count: 1, speed: 2, up: 0.5, size: 0.25, life: 0.4, gravity: 0 });
      if (d < 16 && this.hintOnce('vane')) this.hud.hint('屋根の上でカザミドリがくるくる回っている。<b>突風がやんだ一瞬</b>、地面に降りてくるらしい', 4.5);
      return true;
    }
    if (wl.state === 'hop') {
      const H = wl.hop;
      wl.st += dt;
      const k = Math.min(1, wl.st / 0.6);
      a.pos.x = H.x0 + (H.x1 - H.x0) * k; a.pos.z = H.z0 + (H.z1 - H.z0) * k;
      this.setFlyY(a, H.y0 + (H.y1 - H.y0) * k + Math.sin(Math.PI * k) * 0.8);
      a.speedNow = 0;
      if (k >= 1) {
        if (H.up) { wl.state = 'vane'; a.yOffset = Math.max(0, H.y1 - this.groundAt(a.pos.x, a.pos.z)); wl.noEngage = true; }
        else { wl.state = 'down'; wl.st = 4.5; wl.noEngage = false; a.yOffset = 0; this.alertMark(wl, '…'); if (this.hintOnce('vane_down')) this.hud.hint('突風がやんで、カザミドリが降りてきた！ 回転が止まっている<b>いまのうちに</b>', 4); }
      }
      return true;
    }
    if (wl.state === 'down') {
      a.speedNow = 0; wl.st -= dt;
      if (a.lockT <= 0 && Math.random() < dt * 0.4) a.once('idle2');
      if (wl.st <= 0 || (running && d < 5)) this.vaneBack(wl);
      return true;
    }
    // 屋根がないとき：地面で、突風のあいだだけ回る
    if (G.k > 0.15) {
      a.speedNow = 0; wl.noEngage = true;
      if (a.model.currentName !== 'spin' && a.model.has('spin')) { a.model.play('spin', { loop: true, fade: 0.2, force: true }); a.lockT = 1e9; }
      return true;
    }
    if (a.model.currentName === 'spin') { a.lockT = 0; a.model.play('idle', { fade: 0.3, force: true }); }
    wl.noEngage = false;
    return false;
  }
  vaneDown(wl) {
    const a = wl.actor, v = this.pts.vanes[wl.vane];
    if (!v) return;
    a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true });
    let x = v[0] + Math.sin(v[3]) * 3.3, z = v[2] + Math.cos(v[3]) * 3.3;
    if (!this.walkable(x, z)) { x = v[0] - Math.sin(v[3]) * 3.3; z = v[2] - Math.cos(v[3]) * 3.3; }
    if (!this.walkable(x, z)) return;
    wl.hop = { x0: a.pos.x, z0: a.pos.z, y0: a.pos.y + a.yOffset, x1: x, z1: z, y1: this.groundAt(x, z), up: false };
    wl.state = 'hop'; wl.st = 0;
  }
  vaneBack(wl) {
    const a = wl.actor, v = wl.vane != null ? this.pts.vanes[wl.vane] : null;
    if (!v) { wl.state = 'wander'; return; }
    wl.hop = { x0: a.pos.x, z0: a.pos.z, y0: a.pos.y + a.yOffset, x1: v[0], z1: v[2], y1: v[1], up: true };
    wl.state = 'hop'; wl.st = 0; wl.noEngage = true;
  }
  // ゴロクモ：ふきげん（ぴかっと光る）なときに近づくと雷。雷を落とした直後はすっきりしている
  grumpyBehavior(wl, dt, d, wary) {
    const a = wl.actor, P = this.player;
    a.yOffset += (1.2 + Math.sin(engine.time * 1.4 + wl.ph) * 0.2 - a.yOffset) * Math.min(1, dt * 3);
    if (wl.state === 'grumpy') {
      wl.st -= dt;
      if (wl.glow) wl.glow.visible = Math.sin(engine.time * 9 + wl.ph) > -0.2;
      wl.noEngage = true;
      if (Math.random() < dt * 1.2) this.fx.burst(a.centerPos(), { color: 0xfff27a, color2: 0xffffff, count: 2, speed: 2, up: 0, size: 0.2, life: 0.25, gravity: 0 });
      if ((d < 4.5 && !wary && !this.busyNow()) || wl.st <= 0) { this.grumpyZap(wl, d < 7); return true; }
      if (d < 12 && this.hintOnce('goro')) this.hud.hint('ゴロクモがぴかぴか光って、ふきげんそう……。近づくと雷を落とされる。<b>雷を一度落として、すっきりした直後</b>がねらい目', 5);
      return false;
    }
    if (wl.state === 'zap') { a.speedNow = 0; return true; }
    if (wl.state === 'clear') {
      wl.st -= dt;
      if (wl.glow) wl.glow.visible = false;
      wl.noEngage = false;
      if (wl.st <= 0) { wl.state = 'grumpy'; wl.st = rand(6, 10); }
      return false;
    }
    return false;
  }
  grumpyZap(wl, atPlayer) {
    const a = wl.actor, P = this.player;
    wl.state = 'zap';
    const tx = atPlayer ? P.pos.x : a.pos.x + rand(-2.5, 2.5), tz = atPlayer ? P.pos.z : a.pos.z + rand(-2.5, 2.5);
    const ty = this.groundAt(tx, tz);
    this.fx.telegraph(new THREE.Vector3(tx, ty, tz), { shape: 'circle', radius: 1.8, dur: 1.0, color: 0xffe27a });
    audio.sfx('zap', { pitch: 0.9 });
    if (a.model.has('skill')) a.once('skill');
    setTimeout(() => {
      if (wl.gone || !this.scene) return;
      this.fx.bolt(new THREE.Vector3(tx, ty, tz), { height: Math.max(3, a.yOffset + a.height + 0.4), branches: 1, width: 0.22 });
      audio.sfx('thunder', { pitch: 1.4 }); engine.shake(0.1, 0.25);
      if (!this.battle && !this.busyNow() && Math.hypot(P.pos.x - tx, P.pos.z - tz) < 1.8) this.zapPlayer(tx, tz, 'ゴロクモに雷を落とされた！ ふきげんなときは近づかないように');
      if (wl.state === 'zap') { wl.state = 'clear'; wl.st = 7; this.alertMark(wl, '♪'); if (this.hintOnce('goro_clear')) setTimeout(() => this.hud.hint('雷を落として、ゴロクモがすっきりした顔をしている。<b>いまのうちに</b>', 3.5), 600); }
    }, 1000);
  }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { this.freeSpots(wl); wl.gone = true; this.wilds = this.wilds.filter((x) => x !== wl); this.actors = this.actors.filter((a) => a !== wl.actor); }
    refreshQuest(this);
    if (!S.flags.w7clear && worldCleared(7)) {
      S.flags.w7clear = true;
      addItem('lantern_w7', 5);
      addTitle('風を読む者');
      save();
      setTimeout(() => this.hud.hint('ゼフィラの空島の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>風見ランタン</b>を5つもらった（称号「風を読む者」）', 6), 3200);
    }
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    const need = this.W.doorSpecies || 5;
    if (this.w7Caught() >= need && !S.flags.hints.w7gate) {
      S.flags.hints.w7gate = true;
      setTimeout(() => { this.hud.hint(this.crestsN() >= 3 ? `${need}種類そろった！ <b>大気流の台</b>が動くはず…` : `世界7の魔獣を${need}種類倒した！ あとは<b>風紋</b>（${this.crestsN()}/3）`, 5); this.nextGoal(); }, 2500);
    }
  }

  // ---------------------------------------------------------------- 戦闘まわり・天気
  elemBoost(elem) {
    const w = S.world.weather;
    if (w === 'wind') return elem === 'wind' ? 1.1 : 1;
    if (w === 'storm') return elem === 'light' ? 1.1 : elem === 'water' ? 1.05 : 1;
    if (w === 'rainbow') return elem === 'light' ? 1.1 : 1;
    return 1;
  }
  nearSpring() { return false; }
  weatherHint(w) {
    const msgs = { sunny: '雲ひとつない空。風車がのんびり回っている。', wind: '風の強い日だ。<b>突風</b>が吹くと押し流される。カザミドリやハヤテブサが元気になる日。',
      storm: '雷雨だ！ 地面に<b>黄色い円</b>が出たら雷が落ちる。<b>光る岩</b>のまわりは特に落ちやすい。ライワシが現れる日。',
      rainbow: '雨あがりの空に<b>虹</b>がかかった！ 風車の丘から<b>虹の橋</b>がのびている。ニジスイが現れる日。' };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4.5);
  }
  updateAmbient(rdt) {
    this.ambT -= rdt;
    if (this.ambT > 0) return;
    this.ambT = 0.25;
    const P = this.player.pos;
    // 上昇気流の台：白い風の粒が立ちのぼる
    for (const pd of this.pts.pads) {
      if (Math.hypot(P.x - pd.p[0], P.z - pd.p[2]) > 40 || Math.random() > 0.6) continue;
      this.fx.rise(new THREE.Vector3(pd.p[0], pd.p[1] + 0.1, pd.p[2]), { color: 0xeafff8, count: 2, radius: 1.0, size: 0.26, life: 1.5, speed: 3.2 });
    }
    const d = this.pts.door;
    if (S.flags.w7door && Math.hypot(P.x - d[0], P.z - d[2]) < 50) this.fx.rise(new THREE.Vector3(d[0], d[1] + 0.2, d[2]), { color: 0xdffff4, count: 4, radius: 2.2, size: 0.34, life: 2.0, speed: 6 });
    // 風紋：光の粒
    this.pts.crests.forEach((c, i) => {
      if (S.flags.w7crests[i] || Math.hypot(P.x - c[0], P.z - c[2]) > 40 || Math.random() > 0.5) return;
      this.fx.rise(new THREE.Vector3(c[0] + rand(-0.4, 0.4), c[1] - 0.6, c[2] + rand(-0.4, 0.4)), { color: 0xc8fff0, count: 1, radius: 0.3, size: 0.25, life: 1.4, speed: 0.9 });
    });
    // 雷の結晶が落ちている光る岩
    for (const i of this.rodDrop) {
      const r = this.pts.rods[i];
      if (Math.hypot(P.x - r[0], P.z - r[2]) > 40 || Math.random() > 0.7) continue;
      this.fx.burst(new THREE.Vector3(r[0] + rand(-0.8, 0.8), r[1] + 0.3, r[2] + rand(-0.8, 0.8)), { color: 0xfff27a, color2: 0xffffff, count: 1, speed: 0.6, up: 1, size: 0.3, life: 0.6, gravity: 0, shape: 2 });
    }
    // 虹の小島の花：虹のみつがとれるとき
    const r = this.pts.rainChest;
    if (this.rbActive && S.flags.w7chestN !== S.flags.w7rbN && Math.hypot(P.x - r[0], P.z - r[2]) < 45) {
      const cols = [0xff8a8a, 0xffc87a, 0xfff08a, 0x9af09a, 0x8ad8ff, 0xc8a8ff];
      this.fx.rise(new THREE.Vector3(r[0], r[1] + 0.2, r[2]), { color: cols[Math.floor(Math.random() * cols.length)], count: 2, radius: 2.4, size: 0.3, life: 1.6, speed: 1.2 });
    }
  }

  // ---------------------------------------------------------------- ボス：天空の王ストラトス
  async spawnBoss() {
    const lv = this.W.bossLv || 48;
    const mon = createMonster('stratos', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.stratos.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    this.actors.push(a);
    this.boss = { actor: a, mon };
    this.bossCrests = [];
    a.model.root.traverse((o) => { if (o.isMesh && /^stratos_crest[LR]_glow/.test(o.name || '')) this.bossCrests.push(o); });
    this.bossSleep();
  }
  bossSleep() {
    const A = this.boss.actor;
    A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
    A.yOffset = 0;
    if (A.model.has('sleep')) A.model.play('sleep', { loop: true, fade: 0.3, force: true }); else A.model.play('down', { loop: false, force: true });
    A.lockT = 1e9;
    for (const m of A.model.mats) { m.userData.u.uRim.value = 0.32; m.userData.u.uRimColor.value.set('#ffffff'); }
    this.showBossCrests(1);
    if (this.bossZz) this.bossZz.remove();
    this.bossZz = this.fx.mark(() => A.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
  }
  showBossCrests(scale = 1, vis = true) { for (const c of this.bossCrests || []) { c.visible = vis; c.scale.setScalar(scale); } }
  async bossIntro() {
    if (this.bossState !== 'sleep') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。風見台の休み場で休んでから来よう', 3.5);
      return;
    }
    const A = this.boss.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    const skip = { on: false };
    const onTap = () => { skip.on = true; };
    window.addEventListener('pointerdown', onTap);
    const C = A.pos.clone();
    const D = new THREE.Vector3(this.pts.doorIn[0], C.y, this.pts.doorIn[2]);
    const fwd = D.clone().sub(C).setY(0).normalize();
    const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let t = 0, cut = 1;
    this.cineUpdate = (dt) => {
      t += dt;
      const cam = this.camera;
      if (cut === 1) {
        // 雲の上の大理石の玉座。眠る天空の王を遠くから
        const k = Math.min(1, t / 2.6);
        cam.position.set(C.x + fwd.x * 22 + side.x * (10 - k * 16), C.y + 9 - k * 3, C.z + fwd.z * 22 + side.z * (10 - k * 16));
        cam.lookAt(C.x, C.y + 1.5, C.z);
      } else if (cut === 2) {
        cam.position.set(C.x + fwd.x * 9 + side.x * 3, C.y + 2.6, C.z + fwd.z * 9 + side.z * 3);
        cam.lookAt(C.x, C.y + 2.2, C.z);
      } else if (cut === 3) {
        cam.position.set(C.x + fwd.x * 12 - side.x * 4, C.y + 1.2, C.z + fwd.z * 12 - side.z * 4);
        cam.lookAt(C.x, C.y + 4.2, C.z);
      } else {
        const ang = Math.atan2(fwd.x, fwd.z) + t * 0.35;
        cam.position.set(C.x + Math.sin(ang) * 17, C.y + 5.5, C.z + Math.cos(ang) * 17);
        cam.lookAt(C.x, C.y + 3, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('gust', { vol: 0.6 });
    await W(2600);
    if (!skip.on) {
      // 風がやみ、王が目をさます
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      if (A.model.has('wake')) A.model.play('wake', { loop: false, force: true });
      this.showBossCrests(1.3);
      audio.sfx('flash', { pitch: 0.8 });
      await W(1700);
    }
    if (!skip.on) {
      // 翼を広げて、ひと声。羽根の嵐
      cut = 3; t = 0;
      if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
      audio.sfx('roar', { pitch: 1.1 }); engine.shake(0.45, 1.2);
      this.fx.burst(C.clone().setY(C.y + 3), { color: 0xffffff, color2: 0xd8f6ff, count: 70, speed: 10, up: 3, size: 0.6, life: 1.6, gravity: -1 });
      this.fx.ring(C, { color: 0xeafff8, radius: 14, life: 1.0, width: 0.4 });
      audio.sfx('gust');
      await W(2100);
    }
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    this.showBossCrests(1);
    audio.bgm('boss7');
    banner('天空の王', 'ストラトス', 2.4);
    await W(2200);
    window.removeEventListener('pointerdown', onTap);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.bossState = 'battle';
    this.startBossBattle();
  }
  async startBossBattle() {
    const A = this.boss.actor;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    A.lockT = 0; A.yOffset = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    const ar = this.pts.arena;
    const center = new THREE.Vector3(ar[0], 0, ar[1]);
    this.bossStorm = false; this.stormKO = false; this.stormSeen = false; this.aloftWarnT = 0;
    const b = new Battle(this, { kind: 'boss', center, radius: this.pts.arenaR, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, bgm: 'boss7', onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    const e = this.pts.doorIn;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos((e[0] * 2 + A.pos.x) / 3, (e[2] * 2 + A.pos.z) / 3, this);
    await b.start();
    this.hud.hint('羽刃（扇）・翼の突風（帯）・急降下（線）に注意！ <b>両翼の風紋が光ったら3回攻撃</b>して大旋風を止めよう', 5);
  }
  /** 空にいる王には、上昇気流の台に乗らないと攻撃が届きにくい */
  dmgHook(battle, att, def, dmg) {
    if (!def.isBoss || def.sp.id !== 'stratos' || att.side !== 'ally') return dmg;
    if (!def.flags.aloft || def.hasStatus('stun') || def.flags.weak) return dmg;
    const onPad = this.pts.apads.some((q) => Math.hypot(att.pos.x - q[0], att.pos.z - q[2]) < APAD_R);
    if (onPad) {
      if (Math.random() < 0.3) this.fx.rise(att.pos, { color: 0xdffff4, count: 6, radius: 0.8, size: 0.3, life: 0.8, speed: 5 });
      return dmg * 1.15;
    }
    const now = engine.time;
    if (now - (this.aloftWarnT || 0) > 2.2) {
      this.aloftWarnT = now;
      this.fx.number(def.actor.headPos(), '届きにくい！', 'miss');
      if (this.hintOnce('aloft')) this.hud.hint('天空の王は空の上……攻撃が届きにくい！ <b>光る上昇気流の台</b>に乗って攻撃しよう', 4.5);
    }
    return dmg * 0.25;
  }
  onBossPhase2() {
    this.bossStorm = true; this.stormSeen = true;
    this.sky.lightning();
    audio.sfx('thunder');
    for (const q of this.pts.apads) this.fx.pillar(new THREE.Vector3(q[0], q[1], q[2]), { color: 0xdffff4, height: 8, radius: 1.5, life: 1.6 });
  }
  onWeakPoint(b, f, on) {
    this.weakOn = on;
    this.showBossCrests(on ? 1.35 : 1);
    for (const m of f.actor.model.mats) { m.userData.u.uRim.value = on ? 0.9 : 0.32; m.userData.u.uRimColor.value.set(on ? '#c8fff0' : '#ffffff'); }
  }
  onWeakStop() { this.bossStops = (this.bossStops || 0) + 1; S.flags.w7stops = (S.flags.w7stops || 0) + 1; }
  updateBossFx(dt) {
    const f = this.battle?.enemies?.[0];
    if (!f) return;
    if (this.bossStorm) for (const a of this.battle.allies) if (!a.alive) this.stormKO = true;
    if (this.weakOn) { const s = 1.35 + Math.sin(engine.time * 12) * 0.1; for (const c of this.bossCrests || []) c.scale.setScalar(s); }
    this._bfxT = (this._bfxT || 0) - dt;
    if (this._bfxT > 0) return;
    this._bfxT = 0.22;
    // 嵐の目：上昇気流の台から風が立ちのぼる・ときどき稲光
    if (f.flags.aloft) {
      for (const q of this.pts.apads) this.fx.rise(new THREE.Vector3(q[0], q[1] + 0.1, q[2]), { color: 0xeafff8, count: 4, radius: 1.3, size: 0.34, life: 1.2, speed: 6 });
      if (Math.random() < 0.08) { this.sky.lightning(); audio.sfx('thunder', { pitch: 0.9 }); }
    }
  }
  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onWeakPoint(battle, f, false);
    this.hud.setMode('cinema');
    A.yOffset = 0;
    if (A.model.has('stun')) A.model.play('stun', { loop: true, force: true }); else A.model.play('down', { loop: false, force: true });
    A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.9 });
    this.bossStorm = false;
    await wait(900);
    bigWord('天空の王がしずまった！');
    const firstWin = !bossBeaten(7);
    (S.flags.bossWorld ||= {})[7] = true;
    S.flags.multiBoard7 = true;
    battle.giveRewards();
    const titles = [];
    if (addTitle('天空を制した者')) titles.push('天空を制した者');
    if (this.stormSeen && !this.stormKO && addTitle('嵐に動じぬ者')) titles.push('嵐に動じぬ者');
    if ((S.flags.w7stops || 0) >= 3 && addTitle('風紋を読む者')) titles.push('風紋を読む者');
    save();
    await wait(1800);
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk(['嵐がほどけ、雲のすきまから光の柱がさしこんだ。空島じゅうの風車が、いっせいに回りはじめる。', '──街の世界8のワープ装置の封印がとけた！（世界8「ネザリアの魔界」へ行けるようになった）', '──街の掲示板に「嵐の双頭竜」のうわさが張り出された！（2〜4人で挑むマルチボス）']);
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '翼をたたんだ天空の王が、じっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.boss7Caught = true; res.mon.appearance.scale = 0.4; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['ストラトスは大きく羽ばたくと、雲の上の高い空へ舞い上がっていった……。', '（また天空の玉座に来れば、何度でも挑戦できます）']);
      this.fx.burst(A.pos.clone().setY(A.pos.y + 2), { color: 0xffffff, color2: 0xd8f6ff, count: 50, speed: 8, up: 6, size: 0.6, life: 1.3, gravity: -1 });
      audio.sfx('gust');
      const t0 = performance.now();
      await new Promise((res) => { const step = () => { const k = (performance.now() - t0) / 900; A.yOffset = k * k * 14; if (k < 1) requestAnimationFrame(step); else res(); }; step(); });
      A.removeFrom(this.scene);
      this.actors = this.actors.filter((x) => x !== A);
    }
    this.boss = null;
    battle.over = false;
    battle.end('boss');
  }
  onBossBattleEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.hud.setMode('explore');
    this.bossStorm = false; this.weakOn = false;
    audio.bgm(this.pickBgm());
    if (res === 'flee' && this.boss) {
      this.bossSleep();
      const e = this.pts.doorIn;
      this.player.setPos(e[0], e[2], this);
      this.placePartner();
      this.bossState = 'calm';           // いったん離れるまで起こさない
    }
    if (res === 'lose') {
      if (this.boss) this.bossSleep(); else this.bossState = 'none';
      this.onBossDefeat(b.origActive);
    }
    if (res === 'boss' || (!this.boss && res !== 'lose')) this.bossState = 'none';
    this.refreshPartnerHud();
    refreshQuest(this);
    this.setGoal(null);
  }
  async onBossDefeat(origActive) {
    this.cinema = true;
    this.hud.setMode('cinema');
    await wait(600);
    bigWord('目の前が真っ暗になった…');
    await wait(1400);
    const r = await this.hud.talk([{ who: '', text: '天空の王に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して玉座の前から）', '休み場へもどる'] }]);
    await engine.fade(true);
    if (!this.scene) return;
    if (r !== 0 || !this.boss) { await this.wakeAtRest(origActive); return; }
    for (const m of partyMons()) healFull(m);
    if (origActive && S.monsters[origActive] && S.active !== origActive) { setActive(origActive); await this.spawnPartner(); }
    if (!this.scene) return;
    const e = this.pts.doorIn, A = this.boss.actor;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.placePartner();
    this.rig.yaw = this.player.yaw + Math.PI;
    this.rig.snap(this.player.pos);
    await wait(200);
    await engine.fade(false);
    this.cinema = false;
    this.refreshPartnerHud();
    this.bossState = 'intro';
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
    audio.bgm('boss7');
    audio.sfx('roar', { pitch: 1.1 });
    banner('もう一度', '天空の王ストラトス', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- 地図
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#cfe0f0' });
    this.makeMinimap((g, P, s, hasTop) => {
      const ring = (p, col, r) => { g.strokeStyle = col; g.beginPath(); g.arc(...P(p[0], p[2]), r * s, 0, Math.PI * 2); g.stroke(); };
      if (hasTop) {
        g.lineWidth = 0.9 * s;
        ring(L.points.warp, '#7ad8ff', 3.4);
        ring(L.points.door, '#e8a040', 3.2);
        return;
      }
      g.fillStyle = '#cfe0f0'; g.fillRect(0, 0, 1024, 1024);
      g.fillStyle = '#9cc882';
      for (const I of L.isles) {
        if (I.a) { g.strokeStyle = '#e8e0d0'; g.lineWidth = I.r * 2 * s; g.lineCap = 'round'; g.beginPath(); g.moveTo(...P(I.a[0], I.a[1])); g.lineTo(...P(I.b[0], I.b[1])); g.stroke(); }
        else { g.beginPath(); g.arc(...P(I.c[0], I.c[1]), I.r * s, 0, Math.PI * 2); g.fill(); }
      }
      g.strokeStyle = '#ffffff'; g.lineWidth = 4 * s; g.lineCap = 'round';
      for (const [a, b] of L.mapLines) { g.beginPath(); g.moveTo(...P(a[0], a[1])); g.lineTo(...P(b[0], b[1])); g.stroke(); }
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: r.always || regs.includes(r.id) ? '#ffe9a0' : '#8a8a80', r: 2.6 }));
      for (const pd of this.pts.pads) d.push({ x: pd.p[0], z: pd.p[2], c: '#ffffff', r: 1.7 });
      this.pts.crestBase.forEach((t, i) => { if (!S.flags.w7crests[i]) d.push({ x: t[0], z: t[2], c: '#5ae0b8', r: 2.4 }); });
      for (const w of this.wilds) if (!w.gone && !w.hidden && !['statue', 'swim', 'soar', 'cloud'].includes(w.state) && w.actor.dist(this.player) < 40) d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      return d;
    };
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle && !this.busyNow()) this.stillT += rdt; else this.stillT = 0;
    if (this.flight) this.updateFlight(dt);
    // 雷にはじかれる
    if (this.knock) {
      const K = this.knock;
      K.t -= dt;
      P.move(K.dx, K.dz, 7, dt, this, { face: false });
      if (K.t <= 0) this.knock = null;
    }
    if (this.bellCd > 0) this.bellCd -= rdt;
    this.updateGust(dt);
    if (!this.battle && !this.cinema) {
      for (const wl of [...this.wilds]) {
        if (wl.gone) continue;
        this.updateWild(wl, dt);
        if (!wl.gone && wl.actor.dist(P) > 100) this.despawn(wl);
      }
      this.spawnT -= rdt;
      if (this.spawnT <= 0) {
        this.spawnT = this.wilds.length < 6 ? 0.6 : 2.5;
        if (this.wilds.length < DB.bal.wildMax) this.spawnWild();
      }
      this.checkRests();
      this.checkPads(dt);
      this.checkRodLure();
      if (this.partner && !this.flight) this.fixPartner();
      if (!S.flags.w7door && this.doorReady()) {
        const f = this.pts.doorFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 12) this.openDoor();
      }
      if (this.boss) {
        const db = Math.hypot(P.pos.x - this.bossPos.x, P.pos.z - this.bossPos.z);
        if (this.bossState === 'calm' && db > 18) this.bossState = 'sleep';
        if (this.bossState === 'sleep' && db < 16 && !this.flight) this.bossIntro();
      }
    }
    if (this.battle && this.bossState === 'battle') this.updateBossFx(dt);
    this.fieldTick(dt);
    this.updateStorm(dt);
    this.updateRainbow(rdt);
    this.updateAmbient(rdt);
    const per = periodOf(S.world.hour);
    const want = this.pickBgm();
    if ((per !== this.lastPeriod || want !== this.bgmNow) && !this.battle && this.bossState !== 'battle' && this.bossState !== 'intro') {
      this.lastPeriod = per; this.bgmNow = want;
      audio.bgm(want);
    }
    this.sky.setTime(S.world.hour);
    this.sky.setWeather(this.bossStorm ? 'storm' : S.world.weather);
    this.sky.gust = this.gust.k;
    this.sky.update(dt, engine.time, P.pos);
    this.props.update(this.camera.position, P.pos);
    this.updateCloudMat();
    // 風車・風紋・大気流の渦
    const wk = (S.world.weather === 'wind' ? 1.6 : S.world.weather === 'storm' ? 1.2 : 0.7) + this.gust.k * 1.4;
    for (const b of this.blades) b.rotation.x += dt * wk;
    this.crestGlows.forEach((g, i) => { if (g && g.visible) { g.rotation.y += dt * 1.4; g.position.y = this.crestBase[i] + Math.sin(engine.time * 1.6 + i) * 0.12; } });
    if (this.vortexG.visible) this.vortexG.rotation.y += dt * 1.6;
    const wd = this.windDir();
    this.streaks.update(engine.time, this.camera.position, this.gust.k * (S.world.weather === 'wind' ? 1 : 0.55) + (S.world.weather === 'wind' ? 0.12 : 0), wd.x, wd.z);
    this.wind = 0.8 + this.gust.k * 1.6 + (S.world.weather === 'wind' ? 0.6 : 0);
    this.uiT -= rdt;
    if (this.uiT <= 0) {
      this.uiT = 0.25;
      if (this.bellBtn) this.bellBtn.style.display = !this.battle && !this.cinema && !this.menuOpen && this.hud.mode === 'explore' ? '' : 'none';
    }
  }

  async exit() {
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); if (wl.tele) wl.tele.remove(); }
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    this.clearTraps();
    if (this.bellBtn) this.bellBtn.remove();
    if (this.streaks) this.streaks.dispose();
    if (this.rbMat) this.rbMat.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
