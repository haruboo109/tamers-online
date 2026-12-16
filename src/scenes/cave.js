// 世界6「ジオードの地底洞」：地底の昇降場・光苔の回廊・きのこの森・地底湖・結晶の大空洞・蟲の巣穴・鉱脈の心臓
// 暗闇とランタンの灯りの輪（右の「灯り」ボタンで消せる）。灯りに寄る・きらう・灯りで正体がばれる魔獣がいる。
// 結晶の灯り台3つ（灯り台の結晶を入れると、まわりがずっと明るい）。採掘（光る鉱石と、にせ鉱脈のバケイシ）。
// 天気：静寂・胞子の季節・地脈の脈動（ときどき洞窟じゅうが光る）・落盤（印のあとに岩が落ちる）。
// 世界6の魔獣5種＋灯り台3つで鉱脈の心臓の扉が開く。
// ボス：晶脈の竜蟲グロウヴァーム（背中の3つの大水晶の弱点・第2段階で洞窟の灯りが消える）
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { CAVE } from '../core/toon.js';
import { FieldScene } from './field.js';
import { Sky, periodOf } from '../world/sky.js';
import { setupStatic, PropField } from '../world/props.js';
import { Heightfield, Water } from '../world/terrain.js';
import { MonsterActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB, WORLDS, worldSpecies } from '../game/data.js';
import { S, partyMons, save, itemCount, addItem, useItem, restList, worldCleared, totalLanterns, setActive, addTitle, bossBeaten, currentLantern } from '../game/state.js';
import { createMonster, healFull } from '../game/monster.js';
import { refreshQuest, KANJI_NUM } from '../game/story.js';
import { bigWord, banner, flashScreen } from '../ui/hud.js';
import { rand, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world6/layout.json', { cache: 'no-cache' }).then((r) => r.json()));
const LAMP_R = 7.5;          // ランタンの灯りの輪（晶光ランタンは2倍）
const LAMP_OFF_R = 2.2;      // 灯りを消したとき（足もとだけ）
const TOWER_R = 22;          // 結晶の灯り台の明かり
const REST_R = 9;            // 鉱夫のランプの明かり
const ORE_REGROW = 300;      // 掘った鉱脈がまた光るまで（遊んだ秒数）
const MOSS_REGROW = 180;

/** 光る足あと（スイショウマイの通ったあと）。小さな光の丸をゆっくり消す */
class GlowTrail {
  constructor(scene, n = 90) {
    const geo = new THREE.CircleGeometry(0.16, 10); geo.rotateX(-Math.PI / 2);
    this.mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, n);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3;
    this.items = Array.from({ length: n }, () => ({ t: 1e9, life: 1, x: 0, y: 0, z: 0, s: 1 }));
    this.i = 0; this.n = n;
    this.col = new THREE.Color('#9cf5c8');
    this._m = new THREE.Matrix4(); this._c = new THREE.Color();
    for (let k = 0; k < n; k++) { this._m.makeScale(0, 0, 0); this.mesh.setMatrixAt(k, this._m); this.mesh.setColorAt(k, this._c.setRGB(0, 0, 0)); }
    scene.add(this.mesh);
  }
  add(x, y, z, s = 1, life = 14) { const it = this.items[this.i]; this.i = (this.i + 1) % this.n; Object.assign(it, { t: 0, life, x, y: y + 0.03, z, s }); }
  update(dt) {
    let any = false;
    for (let k = 0; k < this.n; k++) {
      const it = this.items[k];
      if (it.t > it.life + 1) continue;
      it.t += dt; any = true;
      const a = it.t >= it.life ? 0 : (1 - it.t / it.life) * (it.t < 0.3 ? it.t / 0.3 : 1);
      if (a > 0) this._m.makeScale(it.s, 1, it.s).setPosition(it.x, it.y, it.z); else this._m.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(k, this._m);
      this.mesh.setColorAt(k, this._c.copy(this.col).multiplyScalar(a * 0.85));
    }
    if (any) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; }
  }
  dispose() { if (this.mesh.parent) this.mesh.parent.remove(this.mesh); this.mesh.geometry.dispose(); this.mat.dispose(); }
}

export class CaveScene extends FieldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 6;
    this.W = WORLDS[6];
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 14;
    this.camTerrain = true;          // 洞窟の壁がカメラと主人公の間に入ったら、カメラを寄せる
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 22, fogFar: 100, palette: 'cave', rain: false, leaves: false, fireflies: false, spores: true });
    const [wg, pg6, pg1] = await Promise.all([loadGLB('assets/models/env/world6.glb'), loadGLB('assets/models/env/props6.glb'), loadGLB('assets/models/env/props.glb')]);
    this.pg6 = pg6;
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.lakeMat = this.makeLakeMaterial();
    this.doorMeshes = []; this.socketMeshes = []; this.towerGlows = []; this.pickGlows = []; this.camBlockers = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      let m;
      if (n === 'w6_lake_nol') { o.material = this.lakeMat; o.renderOrder = 1; }
      if (n === 'w6_door' || n === 'w6_door_ol') this.doorMeshes.push(o);   // 輪郭（_ol）もいっしょに動かす
      if ((m = /^w6_socket(\d)_glow/.exec(n))) this.socketMeshes[+m[1] - 1] = o;
      if ((m = /^w6_tower(\d)_glow/.exec(n))) this.towerGlows[+m[1] - 1] = o;
      if ((m = /^w6_pick(\d)_glow/.exec(n))) this.pickGlows[+m[1] - 1] = o;
      if (['w6_castle', 'w6_doorframe', 'w6_door', 'w6_lift', 'w6_shack'].includes(n)) this.camBlockers.push(o);
    });
    this.ground = new Heightfield(L);
    this.water = new Water({ pond: { center: L.lake.center, r: L.lake.r, level: L.lake.level } });
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.ground.height(r.pos[0], r.pos[2]) }));
    const all = { scene: { traverse: (fn) => { pg6.scene.traverse(fn); pg1.scene.traverse(fn); } } };
    this.props = new PropField(all, L.instances, { chunk: 26, nearSmall: 42, far: 130, outlineDist: 50 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    this.pts = L.points;
    const P3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P3(L.points.warp);
    this.bossPos = P3(L.points.boss);
    const F = S.flags;
    F.w6towers ||= [0, 0, 0]; F.w6picks ||= [0, 0, 0]; F.w6ore ||= {}; F.w6moss ||= {};
    if (F.w6lamp == null) F.w6lamp = true;
    this.lampOn = !!F.w6lamp;
    this.setupOres();
    this.webs = new Set();
    this.trail = new GlowTrail(this.scene);
    this.rocks = [];
    // 心臓の扉・灯り台・結晶
    this.doorLine = [];
    if (!F.w6door) this.doorLine = this.colliders.addLine(L.doorLine[0], L.doorLine[1], 0.7, 'door');
    this.setDoorOpen(!!F.w6door);
    this.refreshTowers();
    this.refreshPicks();
    this.buildLights();
    this.makeLampButton();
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
    this.stillT = 0; this.ambT = 0; this.dripT = 2; this.uiT = 0;
    this.usedMush = new Set(); this.usedCeil = new Set(); this.usedFake = new Set();
    this.pulseT = rand(10, 18); this.pulseK = 0; this.pulseUp = 0; this.rockT = rand(5, 9);
    this.ambNow = 0.3; this.lampNow = LAMP_R; this.lightT = 0;
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    this.bgmNow = null;
    audio.bgm(this.pickBgm());
    this.onWeather = (w) => this.weatherHint(w);
    this.bossState = 'none';
    if (!F.boss6Caught) this.spawnBoss();
    refreshQuest(this);
    CAVE.uCaveDark.value = 1;
    this.updateLights(0, true);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0x9fe8ff, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xa8f5c8, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => this.areaBanner(), 900);
    if (!F.w6intro) setTimeout(() => this.introTalk(), 2600);
  }

  areaBanner() { banner('世界6', 'ジオードの地底洞', 2.6); }
  fieldBgm() { return this.pickBgm(); }
  pickBgm() { return periodOf(S.world.hour) === 'night' ? 'cave_night' : 'cave_day'; }
  weatherTable() { return [{ w: 5, v: 'calm' }, { w: 2, v: 'spores' }, { w: 2, v: 'pulse' }, { w: 1.3, v: 'rockfall' }]; }
  hintOnce(k) { if (S.flags.hints['w6_' + k]) return false; S.flags.hints['w6_' + k] = true; return true; }
  busyNow() { return !!(this.cinema || this.menuOpen || this.hud.talking); }

  async introTalk() {
    if (this.battle || this.cinema || S.flags.w6intro) return;
    S.flags.w6intro = true; save();
    await this.hud.talk([
      'ひんやりした空気。水のしずくの音が、遠くまで響いている。',
      'ここは世界6「ジオードの地底洞」。空のない、光の届かない地底の世界だ。',
      '暗闇の中では、ランタンの灯りの輪の中しかよく見えない。右の「灯り」ボタンで、灯りを消すこともできる。',
      '灯りに寄ってくる魔獣、灯りをきらう魔獣、灯りで正体がばれる魔獣がいるらしい。',
      `鉱脈の心臓への扉を開くには、世界6の魔獣を${this.W.doorSpecies || 5}種類倒して、3つの「結晶の灯り台」に結晶を入れてともすこと。`,
    ]);
    this.nextGoal();
    refreshQuest(this);
  }

  // ---------------------------------------------------------------- 材質・光
  makeLakeMaterial() {
    const C = this.L.lake;
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uC: { value: new THREE.Vector2(C.center[0], C.center[1]) }, uR: { value: C.r + 1.2 } },
      vertexShader: /* glsl */`varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uT, uR; uniform vec2 uC; varying vec3 vW;
        #include <fog_pars_fragment>
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){
          // 星空のように光る湖：天井の光る虫が映る点と、ゆっくり広がる波の輪
          vec2 q = vW.xz * 1.7;
          vec2 cell = floor(q);
          float r = hash(cell);
          float star = step(0.93, r) * smoothstep(0.32, 0.0, length(fract(q) - 0.5)) * (0.45 + 0.55 * sin(uT * (1.2 + r * 2.0) + r * 40.0));
          float d = length(vW.xz - uC);
          float rip = sin(d * 2.2 - uT * 1.4) * 0.5 + 0.5;
          float edge = smoothstep(uR - 2.2, uR, d);
          vec3 c = mix(vec3(0.006, 0.016, 0.042), vec3(0.02, 0.05, 0.1), rip * 0.35 + edge * 0.5);
          c += vec3(0.5, 1.0, 0.92) * max(star, 0.0) * 1.1;
          gl_FragColor = vec4(c, 0.93);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }
  /** 地上の明かり（休み場のランプ・灯り台・結晶・昇降場・心臓の光る床）。毎フレーム近いものを8つシェーダーに渡す */
  buildLights() {
    const P = this.pts;
    this.lights = [];
    this.lights.push({ x: this.warpPos.x, y: this.warpPos.y + 2.5, z: this.warpPos.z, r: 11, on: () => true });
    for (const r of this.rests) this.lights.push({ x: r.pos[0], y: r.y + 2.2, z: r.pos[2], r: REST_R, on: () => true });
    P.towers.forEach((t, i) => this.lights.push({ x: t[0], y: t[1] + 6, z: t[2], r: TOWER_R, on: () => !!S.flags.w6towers[i] }));
    P.picks.forEach((t, i) => this.lights.push({ x: t[0], y: t[1] + 1.4, z: t[2], r: 4.5, on: () => !S.flags.w6picks[i] }));
    this.lights.push({ x: P.boss[0], y: P.boss[1] + 1.5, z: P.boss[2], r: 13, on: () => !this.bossDark && this.bossState !== 'intro' });
  }
  lampR() {
    if (!this.lampOn) return LAMP_OFF_R;
    return currentLantern()?.bright ? LAMP_R * 2 : LAMP_R;
  }
  updateLights(dt, instant = false) {
    const P = this.player.pos;
    const per = periodOf(S.world.hour);
    let amb = per === 'night' ? 0.24 : per === 'day' ? 0.32 : 0.28;
    if (S.world.weather === 'spores') amb += 0.05;
    amb += this.pulseK * 0.42;
    let lx = P.x, ly = P.y + 1.4, lz = P.z, lr = this.lampR();
    const B = this.battle, extra = [];
    if (this.bossState === 'intro') {
      amb = 0.1; lx = this.bossPos.x; lz = this.bossPos.z; ly = this.bossPos.y + 1.5; lr = 12;
    } else if (B) {
      if (this.bossState === 'battle' && this.bossDark) {
        amb = 0.05 + this.pulseK * 0.08;
        if (this.partner) extra.push({ x: this.partner.pos.x, y: this.partner.pos.y + 1.2, z: this.partner.pos.z, r: 4.6 });
      } else {
        amb = Math.max(amb, this.bossState === 'battle' ? 0.42 : 0.55);
        lx = B.center.x; lz = B.center.z; ly = this.groundAt(lx, lz) + 1.4; lr = B.radius + 3.5;
      }
    }
    const k = instant ? 1 : Math.min(1, dt * 2.5);
    this.ambNow += (amb - this.ambNow) * k;
    this.lampNow += (lr - this.lampNow) * (instant ? 1 : Math.min(1, dt * 4));
    CAVE.uCaveAmb.value = this.ambNow;
    CAVE.uCaveLamp.value.set(lx, ly, lz, this.lampNow);
    this.lightT -= dt;
    if (this.lightT > 0 && !instant && !extra.length) return;
    this.lightT = 0.2;
    const cand = [];
    for (const L of this.lights) if (L.on()) cand.push({ L, d: Math.hypot(L.x - P.x, L.z - P.z) - L.r });
    cand.sort((a, b) => a.d - b.d);
    const list = extra.concat(cand.map((c) => c.L)).slice(0, 8);
    const U = CAVE.uCaveLights.value;
    for (let i = 0; i < 8; i++) { const L = list[i]; if (L) U[i].set(L.x, L.y, L.z, L.r); else U[i].set(0, 0, 0, 0); }
  }

  // ---------------------------------------------------------------- 灯りのボタン
  makeLampButton() {
    const el = document.createElement('button');
    el.className = 'gem trapbtn lampbtn';
    el.innerHTML = '<span class="lb">灯り</span><small></small>';
    el.style.cssText = 'position:absolute;right:calc(1.6em + var(--sar));bottom:calc(13.4em + var(--sab));z-index:30;--c:#C8962E';
    el.addEventListener('pointerdown', (e) => { e.stopPropagation(); audio.unlock(); });
    el.addEventListener('click', (e) => { e.stopPropagation(); this.toggleLamp(); });
    document.getElementById('ui').appendChild(el);
    this.lampBtn = el;
    this.refreshLampButton();
  }
  refreshLampButton() {
    if (!this.lampBtn) return;
    this.lampBtn.classList.toggle('off', !this.lampOn);
    this.lampBtn.querySelector('small').textContent = this.lampOn ? 'ON' : 'OFF';
  }
  toggleLamp() {
    if (this.battle || this.cinema) return;
    this.lampOn = !this.lampOn;
    S.flags.w6lamp = this.lampOn;
    audio.sfx(this.lampOn ? 'flash' : 'click', { pitch: this.lampOn ? 1.5 : 0.8 });
    this.refreshLampButton();
    if (!this.lampOn && this.hintOnce('lampoff')) this.hud.hint('灯りを消した。<b>暗がりを好む魔獣</b>が近づいてくるかもしれない（もう一度押すとつく）', 4.5);
  }

  // ---------------------------------------------------------------- 地面・湖・当たり
  extraCollide(p, r, who) {
    if (!who) return;
    // 洞窟の壁：急な坂は登れない（壁ぞいにすべる）
    const ox = who.pos.x, oz = who.pos.z;
    const g0 = this.groundAt(ox, oz);
    const steep = (x, z) => {
      const d = Math.max(Math.hypot(x - ox, z - oz), 0.005);
      return this.groundAt(x, z) - g0 > d * 1.1;
    };
    if (steep(p.x, p.z)) {
      if (!steep(p.x, oz)) p.z = oz;
      else if (!steep(ox, p.z)) p.x = ox;
      else { p.x = ox; p.z = oz; }
    }
    // 地底湖：深い所には入れない（飛ぶ魔獣はのぞく）
    if (who.sp?.flying) return;
    const g1 = this.groundAt(p.x, p.z), w = this.water.at(p.x, p.z, g1);
    if (w && w.depth > 0.7) {
      const w0 = this.water.at(ox, oz, g0);
      if (!w0 || w.depth > w0.depth) {
        p.x = ox; p.z = oz;
        if (who === this.player) {
          const now = performance.now();
          if (!this._deepWarnT || now - this._deepWarnT > 4000) { this._deepWarnT = now; this.hud.hint('地底湖は深くて入れない。<b>飛び石</b>をわたろう', 2.6); }
        }
      }
    }
  }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.4, label: '街へ', action: () => this.useWarp() });
    for (const r of this.rests) this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    p.towers.forEach((t, i) => this.addInteract({ x: t[0], z: t[2], r: 3.6, label: '結晶を入れる', show: () => !S.flags.w6towers[i], action: () => this.lightTower(i) }));
    p.picks.forEach((t, i) => this.addInteract({ x: t[0], z: t[2], r: i === 2 ? 3.2 : 2.6, label: i === 2 ? '結晶を掘り出す' : '結晶をとる', show: () => !S.flags.w6picks[i], action: () => this.takeCrystal(i) }));
    for (const o of this.ores) this.addInteract({ x: o.x, z: o.z, r: 2.5, label: '掘る', action: () => this.mine(o) });
    (this.L.zones.corridor || []).slice(0, 2).forEach((z, i) => this.addInteract({ x: z[0], z: z[1], r: 3.2, label: '光苔をつむ', action: () => this.gatherMoss(i) }));
    this.addInteract({ x: p.doorFront[0], z: p.doorFront[2], r: 3.8, label: '調べる', show: () => !S.flags.w6door, action: () => this.checkDoor(true) });
    // ヤイバカマへのおじぎ（近くにいるときだけ出る）
    this.bowIt = this.addInteract({ x: 0, z: 0, r: 1, label: 'おじぎ', show: () => !!this.bowTarget(), action: () => this.doBow() });
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  mapTitle() { return `世界6　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w6:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#9fe8ff', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。地底の昇降場。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = r.always || regs.includes(r.id);
      out.push({ key: 'w6:' + r.id, name: ok ? r.name : '？？？（休み場）', short: ok ? r.name : '？', icon: '🏮', color: '#ffd98a', x: r.spawn[0], z: r.spawn[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? '鉱夫のランプの休み場。休むと魔獣たちが元気になり、時間が進む。' : '' });
    }
    const f = L.points.doorFront, g = L.points.door;
    out.push({ key: 'w6:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#E8A040', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.w6door, lockText: '心臓の扉が開くと来られる', desc: S.flags.boss6Caught ? '鉱脈の心臓の扉の前。' : '鉱脈の心臓の扉の前。この奥に、晶脈の竜蟲がひそんでいる。' });
    return out;
  }
  onTravel() {
    for (const wl of [...this.wilds]) if (wl.actor.dist(this.player) < 16) this.despawn(wl);
    this.spawnT = 3;
  }
  canReturnTown() { return !this.battle; }
  returnLabel() { return '街のワープ装置6の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 6, fadeColor: 'white' }); }
  async useWarp() {
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0x9fe8ff, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xd8f6ff, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', gate: 6, fadeColor: 'white' }), 700);
  }

  // ---------------------------------------------------------------- 灯り台・結晶・鉱脈・光苔
  towersN() { return (S.flags.w6towers || []).filter(Boolean).length; }
  w6Caught() { return this.beatenIn(6); }   // 倒した種類（捕まえた種もふくむ）
  doorReady() { return this.w6Caught() >= (this.W.doorSpecies || 5) && this.towersN() >= 3; }
  refreshTowers() {
    this.towerGlows.forEach((g, i) => { if (g) g.visible = !!S.flags.w6towers[i]; });
    this.socketMeshes.forEach((m, i) => { if (m) m.visible = !!S.flags.w6towers[i] && !S.flags.w6door; });
  }
  refreshPicks() { this.pickGlows.forEach((g, i) => { if (g) g.visible = !S.flags.w6picks[i]; }); }
  /** 次の目印：持っている結晶があれば近い灯り台、なければ近い結晶、そろえば扉 */
  nextGoal() {
    const P = this.player.pos, F = S.flags;
    const near = (list, ok) => { let best = null, bd = 1e9; list.forEach((t, i) => { if (!ok(i)) return; const d = Math.hypot(t[0] - P.x, t[2] - P.z); if (d < bd) { bd = d; best = t; } }); return best; };
    let t;
    if (itemCount('tower_crystal') > 0 && (t = near(this.pts.towers, (i) => !F.w6towers[i]))) { this.setGoal(new THREE.Vector3(t[0], 0, t[2]), '結晶の灯り台'); return; }
    if ((t = near(this.pts.picks, (i) => !F.w6picks[i]))) { this.setGoal(new THREE.Vector3(t[0], 0, t[2]), '灯り台の結晶'); return; }
    if (!F.w6door && this.doorReady()) { this.setGoal(new THREE.Vector3(this.pts.doorFront[0], 0, this.pts.doorFront[2]), '鉱脈の心臓の扉'); return; }
    this.setGoal(null);
  }
  async lightTower(i) {
    if (S.flags.w6towers[i] || this.lighting) return;
    if (itemCount('tower_crystal') <= 0) {
      await this.hud.talk(['大きな石の台。てっぺんの受け皿は空っぽで、ひんやりしている……。',
        '（灯り台の結晶を入れると、まわりをずっと照らしてくれる。結晶は光苔の回廊・地底湖の小島・結晶の大空洞の採掘場にあるらしい）']);
      return;
    }
    this.lighting = true;
    useItem('tower_crystal');
    S.flags.w6towers[i] = 1;
    const t = this.pts.towers[i];
    const base = new THREE.Vector3(t[0], t[1], t[2]);
    audio.sfx('flash'); setTimeout(() => audio.sfx('unlock'), 420);
    this.refreshTowers();
    this.lightT = 0;
    this.fx.pillar(base, { color: 0x9fe8ff, height: 12, radius: 2.4, life: 1.6 });
    this.fx.burst(base.clone().setY(t[1] + 6.6), { color: 0xcff8ff, color2: 0xffffff, count: 50, speed: 6, up: 3, size: 0.5, life: 1.2, shape: 2 });
    this.fx.ring(base, { color: 0x9fe8ff, radius: 16, life: 1.6, width: 0.5 });
    engine.shake(0.12, 0.8);
    const n = this.towersN();
    this.hud.hint(`結晶の灯り台がともった！（${n}/3）　まわりがずっと明るくなった` + (n >= 3 ? '。<b>鉱脈の心臓の扉</b>に、3つの光がともった！' : ''), 5);
    save();
    refreshQuest(this);
    this.nextGoal();
    await wait(1200);
    this.lighting = false;
  }
  async takeCrystal(i) {
    if (S.flags.w6picks[i] || this.mining) return;
    const t = this.pts.picks[i];
    const pos = new THREE.Vector3(t[0], t[1] + 1.3, t[2]);
    if (i === 2) {
      // 採掘場の結晶は、鉱脈から掘り出す
      this.mining = true;
      this.player.faceTo(t[0], t[2]);
      this.player.once('throw');
      for (let k = 0; k < 3; k++) setTimeout(() => { audio.sfx('mine', { pitch: 0.85 + k * 0.1 }); this.fx.burst(pos, { color: 0x9fe8ff, color2: 0xffffff, count: 12, speed: 4, up: 2.5, size: 0.3, life: 0.6, shape: 2 }); }, 250 + k * 380);
      await wait(1400);
      this.mining = false;
    }
    S.flags.w6picks[i] = 1;
    addItem('tower_crystal', 1);
    this.refreshPicks();
    this.lightT = 0;
    audio.sfx('flash', { pitch: 1.7 });
    this.fx.burst(pos, { color: 0xcff8ff, color2: 0xffffff, count: 30, speed: 4, up: 2.5, size: 0.4, life: 0.9, shape: 2 });
    const have = S.flags.w6picks.filter(Boolean).length;
    this.hud.hint(`<b>灯り台の結晶</b>を手に入れた！（見つけた結晶 ${have}/3）　<b>結晶の灯り台</b>に入れよう`, 4.5);
    save();
    refreshQuest(this);
    this.nextGoal();
  }
  setupOres() {
    const base = this.pg6.scene.getObjectByName('p_ore'), glow = this.pg6.scene.getObjectByName('p_ore_glow');
    this.ores = [];
    if (!base) return;
    this.pts.ores.forEach((pt, i) => {
      const g = new THREE.Group();
      const b = base.clone(true); b.position.set(0, 0, 0); b.rotation.set(0, 0, 0); b.scale.set(1, 1, 1); g.add(b);
      let gl = null;
      if (glow) { gl = glow.clone(true); gl.position.set(0, 0, 0); gl.rotation.set(0, 0, 0); gl.scale.set(1, 1, 1); g.add(gl); }
      setupStatic(g, { outline: 0.025 });
      g.position.set(pt[0], pt[1] - 0.05, pt[2]); g.rotation.y = pt[3] ?? 0;
      this.scene.add(g);
      this.ores.push({ g, glow: gl, i, x: pt[0], y: pt[1], z: pt[2] });
    });
    this.refreshOres();
  }
  oreMined(i) { const t = S.flags.w6ore[i]; return t != null && S.playSec - t < ORE_REGROW; }
  refreshOres() { for (const o of this.ores) if (o.glow) o.glow.visible = !this.oreMined(o.i); }
  async mine(o) {
    if (this.mining) return;
    if (this.oreMined(o.i)) { this.hud.hint('もう掘りつくした……。しばらくすると、また光る石が育つ', 2.6); return; }
    this.mining = true;
    this.player.faceTo(o.x, o.z);
    this.player.once('throw');
    const pos = new THREE.Vector3(o.x, o.y + 0.8, o.z);
    for (let k = 0; k < 3; k++) setTimeout(() => { audio.sfx('mine', { pitch: 0.9 + k * 0.1 }); this.fx.burst(pos, { color: 0x7fd8ff, color2: 0xffffff, count: 10, speed: 4, up: 2.5, size: 0.3, life: 0.6, shape: 2 }); }, 250 + k * 380);
    await wait(1400);
    const n = 1 + (Math.random() < 0.35 ? 1 : 0);
    addItem('glow_ore', n);
    let extra = '';
    if (Math.random() < 0.25) { addItem('geode_shard', 1); extra = '・晶洞のかけら'; }
    S.flags.w6ore[o.i] = S.playSec;
    this.refreshOres();
    this.hud.toast(`光る鉱石を${n}つ${extra ? 'と晶洞のかけら' : ''}手に入れた`, 2);
    if (this.hintOnce('mine')) setTimeout(() => this.hud.hint('<b>光る鉱石</b>はランタン工房のランタンの材料。掘りつくした鉱脈も、しばらくするとまた光る', 4.5), 2000);
    save();
    this.mining = false;
  }
  gatherMoss(i) {
    const t = S.flags.w6moss[i];
    if (t != null && S.playSec - t < MOSS_REGROW) { this.hud.hint('このあたりの光苔は、もうつんでしまった', 2.4); return; }
    S.flags.w6moss[i] = S.playSec;
    const n = 1 + (Math.random() < 0.4 ? 1 : 0);
    addItem('glowmoss', n);
    audio.sfx('heal', { pitch: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xb8ff8a, count: 16, radius: 0.8, size: 0.25, life: 1.2, speed: 1.4 });
    this.hud.toast(`光苔を${n}つつんだ`, 1.8);
    save();
  }

  // ---------------------------------------------------------------- 心臓の扉
  checkDoor(byTalk = false) {
    if (S.flags.w6door) return;
    if (this.doorReady()) { this.openDoor(); return; }
    if (byTalk) this.hud.talk(['紫水晶と琥珀の筋が走る、大きな岩の扉。三つのくぼみが、灯りを待つように暗く口を開けている。',
      `「${KANJI_NUM[this.W.doorSpecies || 5]}の地の魂と、三つの灯りをともせし者に、心臓の扉は開かれん」……倒した世界6の魔獣 ${this.w6Caught()}/${this.W.doorSpecies || 5}、ともした灯り台 ${this.towersN()}/3`]);
  }
  async openDoor() {
    if (S.flags.w6door || this.opening) return;
    this.opening = true;
    S.flags.w6door = true; save();
    this.cinema = true; this.hud.setMode('cinema');
    const d = this.pts.door, f = this.pts.doorFront;
    const c = new THREE.Vector3(d[0], d[1], d[2]);
    this.cineUpdate = () => {
      this.camera.position.set(f[0] + (f[0] - d[0]) * 1.6, f[1] + 3.0, f[2] + (f[2] - d[2]) * 1.6 + 2.0);
      this.camera.lookAt(c.x, c.y + 3.5, c.z);
    };
    await wait(700);
    for (let i = 0; i < 3; i++) {
      const s = this.pts.sockets[i];
      if (this.socketMeshes[i]) this.socketMeshes[i].visible = true;
      audio.sfx('flash', { pitch: 1.2 + i * 0.25 });
      this.fx.burst(new THREE.Vector3(s[0], s[1], s[2]), { color: 0xcff8ff, color2: 0xffffff, count: 22, speed: 3, up: 1.5, size: 0.35, life: 0.6, shape: 2 });
      await wait(600);
    }
    audio.sfx('unlock');
    flashScreen();
    audio.sfx('rumble'); engine.shake(0.3, 2.0);
    const t0 = performance.now();
    await new Promise((res) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 2000);
        for (const m of [...this.doorMeshes, ...this.socketMeshes]) if (m) m.position.y = -7.6 * k * k;
        if (Math.random() < 0.5) this.fx.burst(new THREE.Vector3(d[0] + rand(-0.5, 0.5), d[1] + 0.3, d[2] + rand(-3, 3)), { color: 0x8a8098, count: 3, speed: 2, up: 2, size: 0.4, life: 0.8 });
        if (k < 1) setTimeout(step, 16); else res();
      };
      step();
    });
    for (const col of this.doorLine) col.on = false;
    this.setDoorOpen(true);
    bigWord('鉱脈の心臓の扉が開いた！');
    await wait(1600);
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore'); this.opening = false;
    refreshQuest(this);
    this.setGoal(this.bossPos.clone(), '鉱脈の心臓');
  }
  setDoorOpen(open) {
    for (const m of this.doorMeshes) { m.position.y = open ? -7.6 : 0; m.visible = !open; }
    this.socketMeshes.forEach((m) => { if (m && open) { m.visible = false; m.position.y = -7.6; } });
  }

  // ---------------------------------------------------------------- おじぎ（ヤイバカマ）
  bowTarget() {
    if (this.battle || this.bowing) return null;
    const P = this.player.pos;
    let best = null, bd = 7.5;
    for (const wl of this.wilds) {
      if (wl.gone || wl.sp.behavior !== 'bow' || ['battle', 'bowed', 'flee'].includes(wl.state)) continue;
      const d = wl.actor.dist(this.player);
      if (d < bd) { bd = d; best = wl; }
    }
    if (best && this.bowIt) { this.bowIt.x = P.x; this.bowIt.z = P.z; }   // ボタンはプレイヤーについてくる
    return best;
  }
  async doBow() {
    const wl = this.bowTarget();
    if (!wl || this.bowing) return;
    this.bowing = true;
    const P = this.player;
    P.faceTo(wl.actor.pos.x, wl.actor.pos.z);
    if (P.model.has('bow')) P.once('bow');
    this.lockMove = true;
    await wait(750);
    if (!wl.gone && wl.state !== 'battle') {
      wl.state = 'bowed'; wl.st = 10; wl.noEngage = false;
      const a = wl.actor;
      a.speedNow = 0;
      a.faceTo(P.pos.x, P.pos.z);
      if (a.model.has('bow')) a.once('bow', { hold: 0.4 });
      this.alertMark(wl, '…！');
      if (this.hintOnce('bowed')) this.hud.hint('ヤイバカマがおじぎを返してくれた！ いまなら<b>落ち着いたまま</b>戦いを始められる', 4.5);
    }
    await wait(800);
    this.lockMove = false; this.bowing = false;
  }

  // ---------------------------------------------------------------- 野生の出現
  noSpawnAt(x, z, id) {
    if (this.groundAt(x, z) > this.L.wallH) return true;            // 岩の中
    if (this.ground.normalY(x, z) < 0.8) return true;                 // 壁ぎわ
    const H = this.L.heart;
    if (Math.hypot(x - H.center[0], z - H.center[1]) < H.r + 3) return true;
    if (Math.hypot(x - this.warpPos.x, z - this.warpPos.z) < 12) return true;
    const s = DB.species[id];
    const g = this.groundAt(x, z), w = this.water.at(x, z, g);
    if (w && w.depth > 0.3 && !s.flying) return true;
    const same = this.wilds.filter((wl) => !wl.gone && wl.sp.id === id).length;
    if (id === 'kishiari') {
      if (this._follower) return same >= 3;
      return same > 0;                                                // 巡回はひと組まで
    }
    return same >= 2;
  }
  onWildSpawn(wl) {
    const a = wl.actor;
    a._wl = wl;
    wl.ph = Math.random() * 6.28;
    switch (wl.sp.behavior) {
      case 'mushroom_mimic': this.mushSetup(wl); break;
      case 'lights_out': this.ceilSetup(wl); break;
      case 'web': this.webSetup(wl); break;
      case 'ore_mimic': this.fakeSetup(wl); break;
      case 'patrol': this.patrolSetup(wl); break;
      case 'light_shy': a.yOffset = 1.4; wl.noEngage = true; break;
      default: break;
    }
  }
  nearestFree(list, used, p, maxD) {
    let best = -1, bd = maxD;
    list.forEach((m, i) => { if (used.has(i)) return; const d = Math.hypot(m[0] - p.x, m[2] - p.z); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  // ホワタケ：きのこのかたまりにまぎれる
  mushSetup(wl) {
    const i = this.nearestFree(this.pts.mush, this.usedMush, wl.actor.pos, 40);
    if (i >= 0) {
      this.usedMush.add(i); wl.mush = i;
      const m = this.pts.mush[i], an = Math.random() * 6.28;
      wl.actor.setPos(m[0] + Math.cos(an) * 0.9, m[2] + Math.sin(an) * 0.9, this);
      wl.home.set(m[0], 0, m[2]);
    }
    this.mimicAgain(wl);
  }
  mimicAgain(wl) {
    wl.state = 'mimic'; wl.noEngage = true;
    const a = wl.actor;
    a.speedNow = 0;
    if (a.model.has('curl')) a.model.play('curl', { loop: true, fade: 0.3, force: true });
    a.lockT = 1e9;
  }
  // イトボタル：天井から糸でぶら下がる（届かない）
  ceilSetup(wl) {
    const i = this.nearestFree(this.pts.ceil, this.usedCeil, wl.actor.pos, 45);
    if (i >= 0) {
      this.usedCeil.add(i); wl.ceil = i;
      const c = this.pts.ceil[i];
      wl.actor.setPos(c[0], c[2], this);
      wl.home.set(c[0], 0, c[2]);
    }
    wl.state = 'ceil'; wl.noEngage = true; wl.actor.yOffset = 5.6;
  }
  // ツヅリグモ：前に光る網を張る
  webSetup(wl) {
    const src = this.pg6.scene.getObjectByName('p_web_glow');
    if (!src) return;
    const a = wl.actor, yaw = a.yaw;
    const x = a.pos.x + Math.sin(yaw) * 2.6, z = a.pos.z + Math.cos(yaw) * 2.6;
    if (this.groundAt(x, z) > this.L.wallH) return;
    const m = new THREE.Mesh(src.geometry, this.props.mats.glow);
    m.position.set(x, this.groundAt(x, z) + 0.02, z); m.rotation.y = Math.random() * 6.28; m.scale.setScalar(1.1);
    this.scene.add(m);
    wl.web = { x, z, m };
    this.webs.add(wl.web);
    wl.state = 'web';
  }
  // バケイシ：採掘場のにせ鉱脈にまぎれる（「掘る」と、かみつく）
  fakeSetup(wl) {
    const i = this.nearestFree(this.pts.fakes, this.usedFake, wl.actor.pos, 50);
    wl.actor.model.root.traverse((o) => { if (o.isMesh && o.name === 'bakeishi_eyes_glow') wl.eyes = o; });
    if (i < 0) return;
    this.usedFake.add(i); wl.fake = i;
    const f = this.pts.fakes[i];
    wl.actor.setPos(f[0], f[2], this);
    wl.actor.face(Math.random() * 6.28, true);
    wl.home.set(f[0], 0, f[2]);
    this.mimicAgain(wl);
    wl.mineIt = this.addInteract({ x: f[0], z: f[2], r: 2.5, label: '掘る', show: () => !wl.gone && wl.state === 'mimic', action: () => this.biteFake(wl) });
  }
  mimicOre(wl) {
    const f = wl.fake != null ? this.pts.fakes[wl.fake] : null;
    if (f) wl.actor.setPos(f[0], f[2], this);
    this.mimicAgain(wl);
  }
  biteFake(wl) {
    if (wl.gone || wl.state !== 'mimic' || this.battle) return;
    this.player.faceTo(wl.actor.pos.x, wl.actor.pos.z);
    audio.sfx('mine');
    wl.state = 'wander'; wl.noEngage = false;
    this.alertMark(wl, '！');
    if (wl.eyes) wl.eyes.visible = true;
    this.startBattle([wl], { ambush: true, surprise: 'にせ鉱脈だった！ バケイシがかみついてきた！（<b>晶光ランタン</b>で照らすと、目が光って見分けられる）' });
  }
  // キシアリ：2〜3匹で巡回する
  patrolSetup(wl) {
    if (this._follower) { wl.leader = this._follower.leader; wl.rank = this._follower.rank; wl.state = 'patrol'; return; }
    const Pt = this.L.patrols, p = wl.actor.pos;
    let bestK = null, bd = 1e9, bi = 0;
    for (const [k, path] of Object.entries(Pt)) path.forEach((q, i) => { const d = Math.hypot(q[0] - p.x, q[1] - p.z); if (d < bd) { bd = d; bestK = k; bi = i; } });
    if (!bestK || bd > 50) return;
    wl.path = Pt[bestK]; wl.loop = bestK === 'forest'; wl.pi = bi; wl.dir = 1;
    wl.state = 'patrol'; wl.rank = 0; wl.group = [wl]; wl.leader = null;
    const q = wl.path[bi];
    wl.actor.setPos(q[0], q[1], this);
    const n = Math.random() < 0.5 ? 1 : 2;
    (async () => {
      for (let k = 1; k <= n; k++) {
        this._follower = { leader: wl, rank: k };
        const f = await this.spawnWild('kishiari');
        this._follower = null;
        if (!f) break;
        if (wl.gone || wl.state !== 'patrol') { this.despawn(f); break; }
        f.state = 'patrol'; f.leader = wl; f.rank = k; f.group = wl.group; wl.group.push(f);
        const back = wl.group[k - 1].actor;
        f.actor.setPos(back.pos.x - Math.sin(back.yaw) * 1.9, back.pos.z - Math.cos(back.yaw) * 1.9, this);
        f.actor.face(back.yaw, true);
      }
    })();
  }
  patrolGroup(wl) {
    const G = wl.group || [wl];
    return G.filter((g) => !g.gone && g.state === 'patrol' && g.actor.dist(wl.actor) < 16);
  }
  /** 列の前の仲間（いなければ、自分が先頭になる） */
  aheadOf(wl) {
    const G = wl.group || [wl];
    const idx = G.indexOf(wl);
    for (let k = idx - 1; k >= 0; k--) if (!G[k].gone && G[k].state === 'patrol') return G[k];
    if (wl.leader) {
      const lead = wl.leader;
      wl.leader = null;
      wl.path = lead.path; wl.loop = lead.loop; wl.dir = lead.dir || 1;
      let bi = 0, bd = 1e9;
      (wl.path || []).forEach((q, i) => { const d = Math.hypot(q[0] - wl.actor.pos.x, q[1] - wl.actor.pos.z); if (d < bd) { bd = d; bi = i; } });
      wl.pi = bi;
    }
    return null;
  }
  despawn(wl) { this.freeSpots(wl); super.despawn(wl); }
  freeSpots(wl) {
    if (wl.mush != null) { this.usedMush.delete(wl.mush); wl.mush = null; }
    if (wl.ceil != null) { this.usedCeil.delete(wl.ceil); wl.ceil = null; }
    if (wl.fake != null) { this.usedFake.delete(wl.fake); wl.fake = null; }
    if (wl.web) { if (wl.web.m.parent) wl.web.m.parent.remove(wl.web.m); this.webs.delete(wl.web); wl.web = null; }
    if (wl.mineIt) { this.interactables = this.interactables.filter((it) => it !== wl.mineIt); wl.mineIt = null; }
  }

  async startBattle(wls, opt = {}) {
    if (this.battle || this.cinema) return;
    // キシアリ：1匹を攻撃すると巡回の仲間が駆けつける（列の最後尾にうしろから近づいたときだけ1匹）
    if (!opt.group && wls.length === 1 && wls[0].sp.behavior === 'patrol' && wls[0].state === 'patrol') {
      const wl = wls[0], G = this.patrolGroup(wl);
      if (G.length > 1) {
        const a = wl.actor, P = this.player;
        const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
        const behind = Math.abs(angleDiff(a.yaw, toP)) > 1.9;
        if (G[G.length - 1] === wl && behind && !this.playerRunning) {
          if (this.hintOnce('kishiari_solo')) setTimeout(() => this.hud.hint('うまく<b>最後尾</b>の1匹だけに近づけた！', 3), 2400);
        } else {
          wls = G;
          for (const g of G) this.alertMark(g, '！');
          if (this.hintOnce('kishiari_call')) setTimeout(() => this.hud.hint('仲間のキシアリが駆けつけた！ 列の<b>最後尾</b>に<b>うしろから</b>そっと近づくと、1匹だけと戦える', 5), 2600);
        }
      }
    }
    for (const wl of wls) {
      const a = wl.actor;
      a.yOffset = 0; a.obj.visible = true;
      if (['curl', 'mimic', 'hide', 'dazzle', 'bowed', 'ceil', 'down', 'descend'].includes(wl.state) || a.lockT > 100) { a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true }); }
      if (wl.eyes) wl.eyes.visible = true;
      this.setRim(a, 0.32, '#ffffff');
    }
    return super.startBattle(wls, opt);
  }
  trapStartFor(wl) {
    if (wl.window > 0) return { enemyStart: { status: 'stun', dur: 2.2, label: '体をのばしたばかりで動けない！' } };
    switch (wl.state) {
      case 'dazzle': return { enemyStart: { status: 'stun', dur: 2.4, label: 'まぶしくて目がくらんでいる！' } };
      case 'bowed': return { enemyStart: { calm: true, label: '礼をつくして向き合っている' } };
      case 'down': return { enemyStart: { calm: true, label: '暗がりで安心している' } };
      case 'near': return { enemyStart: { calm: true, label: '暗がりで落ち着いている' } };
      case 'eat': return { enemyStart: { calm: true, label: '苔を食べるのに夢中！' } };
      case 'out': return { enemyStart: { calm: true, label: 'キャンディに夢中！' } };
      default: return super.trapStartFor(wl);
    }
  }
  setRim(a, k, col) {
    for (const m of a.model.mats) { const u = m.userData.u; if (!u || !u.uRim) continue; u.uRim.value = k; u.uRimColor.value.set(col); }
  }

  // ---------------------------------------------------------------- 野生の動き
  wildBehavior(wl, dt, { d, running, wary }) {
    const a = wl.actor, s = wl.sp, P = this.player;
    if (wl.window > 0) wl.window -= dt;
    switch (s.behavior) {
      case 'mushroom_mimic': {
        // ホワタケ：きのこにまぎれている。灯りを近づけると、本物だけかさが光り返す
        if (wl.state === 'mimic') {
          a.speedNow = 0;
          if (this.lampOn && d < Math.max(4.5, this.lampNow * 0.7)) {
            wl.state = 'revealed'; wl.noEngage = false; a.lockT = 0;
            a.model.play('idle', { fade: 0.3, force: true });
            this.alertMark(wl, '！');
            a.model.flash(0xc8ff9a, 0.9, 2.5);
            audio.sfx('cry', { pitch: s.cry });
            this.fx.burst(a.headPos(), { color: 0x9cf57a, color2: 0xffffff, count: 18, speed: 2, up: 1.5, size: 0.3, life: 0.8, shape: 2 });
            if (this.hintOnce('howa_reveal')) this.hud.hint('灯りを近づけたら、きのこのかさが光り返した！ <b>ホワタケ</b>だ', 4);
          } else if (d < 9 && this.hintOnce('howa_dark')) this.hud.hint('きのこの中に、ゆらゆら揺れているものがある……。<b>灯りを近づけて</b>みよう', 4);
          return true;
        }
        if (running && d < 6 && wl.state !== 'flee') { wl.state = 'flee'; wl.t = 2.4; this.alertMark(wl); }
        return false;
      }
      case 'lights_out': {
        // イトボタル：天井にいて届かない。灯りを消してじっと待つと、糸をつたって降りてくる
        if (wl.state === 'ceil') {
          a.speedNow = 0;
          a.yOffset += (5.6 + Math.sin(engine.time * 0.8 + wl.ph) * 0.25 - a.yOffset) * Math.min(1, dt * 2);
          if (!this.lampOn && this.stillT > 2.2 && d < 13) { wl.state = 'descend'; this.alertMark(wl, '…'); }
          else if (d < 12 && this.lampOn && this.hintOnce('ito_ceil')) this.hud.hint('天井から光る糸が垂れている。とても届かない……。<b>灯りを消して</b>、しばらく<b>じっと</b>待ってみよう', 5);
          return true;
        }
        if (wl.state === 'descend') {
          a.speedNow = 0;
          a.yOffset = Math.max(0.5, a.yOffset - dt * 1.4);
          if (this.lampOn || this.stillT < 0.3) { wl.state = 'ceil'; wl.noEngage = true; return true; }
          if (a.yOffset <= 0.55) {
            wl.state = 'down'; wl.st = 14; wl.noEngage = false;
            audio.sfx('cry', { pitch: s.cry });
            if (this.hintOnce('ito_down')) this.hud.hint('暗がりに安心して、イトボタルが糸をつたって降りてきた！ いまなら戦える', 4);
          }
          return true;
        }
        if (wl.state === 'down') {
          a.speedNow = 0;
          wl.st -= dt;
          if ((this.lampOn && d < this.lampNow) || wl.st <= 0) { wl.state = 'ceil'; wl.noEngage = true; this.alertMark(wl, '！'); }
          return true;
        }
        return false;
      }
      case 'wall_run': {
        // キラヤモリ：近づくと走って逃げる。灯りで正面から照らすと、まぶしさで一瞬止まる
        if (wl.state === 'dazzle') {
          a.speedNow = 0; wl.st -= dt;
          if (wl.st <= 0) { wl.state = 'flee'; wl.t = 3; wl.noEngage = true; a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true }); }
          return true;
        }
        if (wl.state === 'flee') { wl.noEngage = true; return false; }
        const toA = Math.atan2(a.pos.x - P.pos.x, a.pos.z - P.pos.z);
        const facing = Math.abs(angleDiff(P.yaw, toA)) < 0.55;
        if (this.lampOn && facing && d < Math.max(9, this.lampNow + 1.5) && d > 1.2 && !wary) {
          wl.state = 'dazzle'; wl.st = 3.2; wl.noEngage = false;
          if (a.model.has('dazzle')) { a.model.play('dazzle', { loop: true, fade: 0.15, force: true }); a.lockT = 3.2; }
          this.alertMark(wl, '！');
          this.fx.burst(a.centerPos(), { color: 0x9fe8ff, color2: 0xffffff, count: 14, speed: 3, up: 1, size: 0.35, life: 0.5, shape: 2 });
          audio.sfx('flash', { pitch: 1.6 });
          if (this.hintOnce('kira_dazzle')) this.hud.hint('灯りに照らされて、キラヤモリの宝石がまぶしく光った！ <b>目がくらんでいるうちに</b>近づこう', 4.5);
          return true;
        }
        if ((running && d < 13) || d < 8) {
          wl.state = 'flee'; wl.t = 3.2; wl.noEngage = true; this.alertMark(wl);
          if (this.hintOnce('kira_flee')) this.hud.hint('キラヤモリは近づくと走って逃げる。<b>灯りで正面から照らす</b>と、まぶしさで一瞬止まる', 4.5);
          return false;
        }
        wl.noEngage = false;
        return false;
      }
      case 'light_shy': {
        // ヤミトンボ：灯りの近くには来ない。灯りを消してじっと待つと、すぐそばを飛ぶ
        a.yOffset += ((wl.state === 'near' ? 0.9 : 1.4) + Math.sin(engine.time * 3 + wl.ph) * 0.15 - a.yOffset) * Math.min(1, dt * 3);
        if (this.lampOn) {
          if (d < this.lampNow + 6) {
            a.move(a.pos.x - P.pos.x, a.pos.z - P.pos.z, a.walkSpeed * 1.4, dt, this);
            if (wl.state !== 'avoid') { wl.state = 'avoid'; this.alertMark(wl); }
            wl.noEngage = true;
            if (Math.random() < dt * 0.4 && a.lockT <= 0 && a.model.has('dart')) a.once('dart');
            if (d < 16 && this.hintOnce('yami_avoid')) this.hud.hint('ヤミトンボは灯りの近くには来ない。<b>灯りを消して</b>、暗い所でじっと待とう', 4.5);
            return true;
          }
          wl.state = 'wander'; wl.noEngage = true;
          return false;
        }
        if (d < 18 && this.stillT > 1.2) {
          wl.ang = (wl.ang ?? Math.random() * 6.28) + dt * 0.9;
          const tx = P.pos.x + Math.cos(wl.ang) * 2.6, tz = P.pos.z + Math.sin(wl.ang) * 2.6;
          a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed, dt, this);
          if (d < 4.5 && wl.state !== 'near') {
            wl.state = 'near'; wl.noEngage = false; this.alertMark(wl, '♪');
            if (this.hintOnce('yami_near')) this.hud.hint('暗がりの中、ヤミトンボがすぐそばを飛んでいる！ いまなら戦える', 4);
          }
          return true;
        }
        if (wl.state === 'near' && d < 8) { a.speedNow = 0; return true; }
        wl.noEngage = wl.state !== 'near';
        return false;
      }
      case 'curl': {
        // ジオマル：丸まると戦えない。体をのばした直後がねらい目
        if (wl.state === 'curl') {
          a.speedNow = 0; wl.st -= dt;
          if (wl.st <= 0) {
            wl.state = 'wander'; wl.noEngage = false; a.lockT = 0; a.model.play('idle', { fade: 0.3, force: true });
            this.setRim(a, 0.32, '#ffffff');
            wl.window = 4; this.alertMark(wl, 'のびた！');
            if (this.hintOnce('geo_win')) this.hud.hint('ジオマルが体をのばした！ <b>いまのうちに</b>戦いを始めると、しばらく動けない', 3.5);
          }
          return true;
        }
        if ((running && d < 7) || (d < 2.4 && wl.window <= 0)) {
          wl.state = 'curl'; wl.st = 6; wl.noEngage = true; a.speedNow = 0;
          if (a.model.has('curl')) a.model.play('curl', { loop: true, fade: 0.15, force: true });
          a.lockT = 1e9;
          audio.sfx('shake');
          this.alertMark(wl);
          this.setRim(a, 1.0, '#c8a8ff');
          if (this.hintOnce('geo_curl')) this.hud.hint('ジオマルが丸まってしまった！ 割れ目の水晶が光っているあいだは戦えない。<b>光が消えるまで待とう</b>', 4.5);
          return true;
        }
        return false;
      }
      case 'shell_hide': {
        // スイショウマイ：通ったあとが光る。正面から近づくと殻にこもる。食事中がねらい目
        if (a.speedNow > 0.1) { wl.trT = (wl.trT || 0) - dt; if (wl.trT <= 0) { wl.trT = 0.5; this.trail.add(a.pos.x, a.pos.y, a.pos.z, 1 + Math.random() * 0.4); } }
        if (wl.state === 'hide') {
          a.speedNow = 0; wl.st -= dt;
          if (wl.st <= 0) { wl.state = 'wander'; wl.noEngage = false; a.lockT = 0; a.model.play('idle', { fade: 0.3, force: true }); wl.eatT = rand(4, 8); }
          return true;
        }
        if (wl.state === 'eat') {
          a.speedNow = 0; wl.st -= dt;
          if (a.lockT <= 0 && Math.random() < dt * 0.6) a.once('eat');
          if (running && d < 6) { this.shellHide(wl); return true; }
          if (wl.st <= 0) { wl.state = 'wander'; wl.eatT = rand(10, 15); }
          if (d < 10 && this.hintOnce('shell_eat')) this.hud.hint('スイショウマイが苔を食べるのに夢中になっている。いまなら<b>そっと近づける</b>', 4);
          return true;
        }
        wl.eatT = (wl.eatT ?? rand(6, 10)) - dt;
        if (wl.eatT <= 0 && wl.state !== 'flee') { wl.state = 'eat'; wl.st = 8; return true; }
        const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
        const front = Math.abs(angleDiff(a.yaw, toP)) < 1.7;
        if ((running && d < 8) || (front && d < 5.5)) { this.shellHide(wl); return true; }
        if (d < 12 && this.hintOnce('shell')) this.hud.hint('スイショウマイの通ったあとが光っている。正面から近づくと殻にこもる。<b>うしろから</b>か、<b>食事中</b>をねらおう', 5);
        return false;
      }
      case 'bow': {
        // ヤイバカマ：正面に立つと鎌が飛んでくる。おじぎをすると、おじぎを返して止まる
        if (wl.state === 'bowed') {
          a.speedNow = 0; wl.st -= dt;
          if (d < 12) a.faceTo(P.pos.x, P.pos.z);
          if (wl.st <= 0) wl.state = 'wander';
          return true;
        }
        if (this.bowing || wary) return false;
        const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
        const front = Math.abs(angleDiff(a.yaw, toP)) < 0.9;
        if (front && d < 5.2 && wl.state !== 'flee' && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 6) && !this.busyNow()) {
          this.alertMark(wl, '！'); this.startBattle([wl], { ambush: true });
          if (this.hintOnce('kama')) setTimeout(() => this.hud.hint('ヤイバカマは<b>正面</b>から近づくと鎌が飛んでくる。礼儀正しいので、近くで<b>「おじぎ」</b>をすると、おじぎを返して止まる', 5.5), 3000);
          return true;
        }
        if (d < 11 && this.hintOnce('kama_near')) this.hud.hint('ヤイバカマが鎌をとぎながら、こちらを見ている……。近くで<b>「おじぎ」</b>ボタンを押してみよう', 4.5);
        if (wl.state === 'wander' && Math.random() < dt * 0.12 && a.lockT <= 0) a.once('idle2');
        return false;
      }
      case 'patrol': return this.patrolBehavior(wl, dt, d, running, wary);
      case 'web': {
        // ツヅリグモ：光る網をふむと気づかれて、糸が飛んでくる
        a.speedNow = 0;
        const Wb = wl.web;
        if (Wb && !wary && Math.hypot(P.pos.x - Wb.x, P.pos.z - Wb.z) < 1.8 && this.partnerOk() && !this.busyNow() && !this.nearRest(P.pos.x, P.pos.z, 6)) {
          this.alertMark(wl, '！');
          this.startBattle([wl], { ambush: true });
          if (this.hintOnce('web')) setTimeout(() => this.hud.hint('光る網をふんでしまった！ 網にふれると気づかれる。<b>網をよけて、うしろに回りこもう</b>', 5), 3000);
          return true;
        }
        if (d < 10 && this.hintOnce('web_near')) this.hud.hint('床に光る網が広がっている……。ツヅリグモは<b>網にふれると</b>気づく', 4);
        if (Math.random() < dt * 0.1 && a.lockT <= 0) a.once('idle2');
        return wl.state === 'web';
      }
      case 'ore_mimic': {
        // バケイシ：鉱脈のふり。晶光ランタンで照らすと目が光る。岩塩キャンディで出てくる
        if (wl.eyes) wl.eyes.visible = wl.state !== 'mimic' || (this.lampOn && !!currentLantern()?.bright && d < this.lampNow);
        if (wl.state === 'mimic') {
          a.speedNow = 0;
          if (wl.eyes?.visible && this.hintOnce('bake_eyes')) this.hud.hint('晶光ランタンの光で、岩の中に<b>光る目</b>が見えた……！ にせ鉱脈だ', 4);
          if (itemCount('ganencandy') > 0 && d < 6.5 && this.stillT > 1.8) {
            wl.state = 'out'; wl.st = 12; wl.noEngage = false; a.lockT = 0; a.model.play('idle', { fade: 0.3, force: true });
            this.alertMark(wl, '♪'); audio.sfx('cry', { pitch: s.cry });
            if (this.hintOnce('bake_out')) this.hud.hint('岩塩キャンディのにおいに、岩がぱかっと口を開けて出てきた！ <b>バケイシ</b>だ', 4.5);
          }
          return true;
        }
        if (wl.state === 'out') {
          wl.st -= dt;
          if (d > 2.2 && d < 10) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 0.5, dt, this); else a.speedNow = 0;
          if (wl.st <= 0 || (running && d < 4)) this.mimicOre(wl);
          return true;
        }
        return false;
      }
      default: return false;
    }
  }
  shellHide(wl) {
    const a = wl.actor;
    wl.state = 'hide'; wl.st = 5; wl.noEngage = true; a.speedNow = 0;
    if (a.model.has('curl')) a.model.play('curl', { loop: true, fade: 0.15, force: true });
    a.lockT = 1e9;
    audio.sfx('shake', { pitch: 1.3 });
    this.alertMark(wl);
    if (this.hintOnce('shell_hide')) this.hud.hint('スイショウマイが殻にこもってしまった……。しばらく<b>そっと待とう</b>', 3.5);
  }
  patrolBehavior(wl, dt, d, running, wary) {
    const a = wl.actor, P = this.player;
    if (wl.state !== 'patrol') return false;
    // 走って近づく・列の正面に立つと見つかる（巡回の全員と戦う）
    if (!wary && !this.busyNow() && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 6)) {
      const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
      const front = Math.abs(angleDiff(a.yaw, toP)) < 0.8;
      if ((running && d < 8) || (front && d < 4.6)) {
        const grp = this.patrolGroup(wl);
        for (const g of grp) this.alertMark(g, '！');
        this.startBattle(grp, { ambush: true, group: true });
        if (this.hintOnce('kishiari')) setTimeout(() => this.hud.hint('キシアリの巡回に見つかった！ 列の<b>いちばんうしろ</b>の1匹に、うしろからそっと近づこう', 5), 2600);
        return true;
      }
    }
    const ahead = wl.leader ? this.aheadOf(wl) : null;
    if (!ahead) {
      if (!wl.path) return false;
      const q = wl.path[wl.pi];
      const dx = q[0] - a.pos.x, dz = q[1] - a.pos.z;
      if (Math.hypot(dx, dz) < 0.9) {
        if (wl.loop) wl.pi = (wl.pi + 1) % wl.path.length;
        else { if (wl.pi + wl.dir >= wl.path.length || wl.pi + wl.dir < 0) wl.dir *= -1; wl.pi += wl.dir; }
      } else a.move(dx, dz, a.walkSpeed * 0.6, dt, this);
    } else {
      const dx = ahead.actor.pos.x - a.pos.x, dz = ahead.actor.pos.z - a.pos.z;
      const dd = Math.hypot(dx, dz);
      if (dd > 1.9) a.move(dx, dz, a.walkSpeed * (dd > 4 ? 1.0 : 0.62), dt, this); else a.speedNow = 0;
    }
    if (d < 14 && this.hintOnce('patrol')) this.hud.hint('キシアリが列を作って巡回している。1匹を攻撃すると仲間が駆けつける。<b>最後尾</b>に<b>うしろから</b>そっと近づこう', 5);
    return true;
  }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { this.freeSpots(wl); wl.gone = true; this.wilds = this.wilds.filter((x) => x !== wl); this.actors = this.actors.filter((a) => a !== wl.actor); }
    refreshQuest(this);
    if (!S.flags.w6clear && worldCleared(6)) {
      S.flags.w6clear = true;
      addItem('lantern_w6', 5);
      addTitle('灯りを継ぐ者');
      save();
      setTimeout(() => this.hud.hint('ジオードの地底洞の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>晶光ランタン</b>を5つもらった（称号「灯りを継ぐ者」）', 6), 3200);
    }
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    const need = this.W.doorSpecies || 5;
    if (this.w6Caught() >= need && !S.flags.hints.w6gate) {
      S.flags.hints.w6gate = true;
      setTimeout(() => { this.hud.hint(this.towersN() >= 3 ? `${need}種類そろった！ <b>鉱脈の心臓の扉</b>が開くはず…` : `世界6の魔獣を${need}種類倒した！ あとは<b>結晶の灯り台</b>（${this.towersN()}/3）`, 5); this.nextGoal(); }, 2500);
    }
  }

  // ---------------------------------------------------------------- 戦闘まわり・天気
  elemBoost(elem) {
    const w = S.world.weather;
    if (w === 'spores') return elem === 'leaf' ? 1.1 : 1;
    if (w === 'pulse') return elem === 'earth' ? 1.1 : elem === 'light' ? 1.05 : 1;
    return 1;
  }
  nearSpring() { return false; }
  weatherHint(w) {
    const msgs = { calm: 'しずくの音だけが響く、静かな地底。', spores: '胞子の季節だ。きのこの胞子が舞い、森がほんのり光っている。ホワタケが増える日。',
      pulse: '地脈が脈打っている……。ときどき洞窟じゅうの鉱石がいっせいに光る。キラヤモリが元気になる日。', rockfall: '天井がみしみし鳴っている……。<b>落盤</b>に注意！ 地面に印が出たら離れよう。' };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4);
  }
  updatePulse(dt) {
    if (S.world.weather === 'pulse') {
      this.pulseT -= dt;
      if (this.pulseT <= 0) {
        this.pulseT = rand(15, 24); this.pulseUp = 0.5;
        audio.sfx('flash', { pitch: 0.6 }); audio.sfx('rumble', { vol: 0.4 });
        if (!this.battle && this.hintOnce('pulse')) this.hud.hint('地脈が脈打った！ 洞窟じゅうの鉱石がいっせいに光って、遠くまで見える', 4);
      }
    }
    if (this.pulseUp > 0) { this.pulseUp -= dt; this.pulseK = Math.min(1, this.pulseK + dt * 3); }
    else this.pulseK = Math.max(0, this.pulseK - dt * 0.45);
    this.sky.pulse = this.pulseK;
  }
  // 落盤：印のあとに天井から岩が落ちる（探索中だけ）
  updateRockfall(dt) {
    for (const R of [...this.rocks]) {
      R.t += dt;
      if (!R.hit) {
        const k = Math.min(1, R.t / R.dur);
        R.g.position.set(R.x, R.y + 15 * (1 - k * k), R.z);
        R.g.rotation.x += dt * 2; R.g.rotation.z += dt * 1.3;
        if (k >= 1) { R.hit = true; R.t2 = 0; R.g.position.y = R.y; this.rockImpact(R); }
      } else {
        R.t2 += dt;
        R.g.scale.setScalar(R.s * Math.max(0, 1 - Math.max(0, R.t2 - 1.6) / 0.6));
        if (R.t2 > 2.2) { this.scene.remove(R.g); this.rocks.splice(this.rocks.indexOf(R), 1); }
      }
    }
    if (S.world.weather !== 'rockfall' || this.battle || this.cinema || this.bossState === 'battle' || this.bossState === 'intro') return;
    this.rockT -= dt;
    if (this.rockT > 0) return;
    this.rockT = rand(6, 11);
    this.dropRock();
  }
  dropRock() {
    const P = this.player.pos;
    if (this.nearRest(P.x, P.z, 8)) return;
    const near = Math.random() < 0.4;
    const a = Math.random() * 6.28, r = near ? rand(0, 1.5) : rand(3, 9);
    const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
    if (this.groundAt(x, z) > this.L.wallH) return;
    const y = this.groundAt(x, z);
    const dur = 1.6;
    this.fx.telegraph(new THREE.Vector3(x, y, z), { shape: 'circle', radius: 1.9, dur, color: 0xff8a4a });
    if (!this._rockTpl) {
      const src = this.pg6.scene.getObjectByName('p_cavrock');
      const g0 = new THREE.Group();
      const b = src.clone(true); b.position.set(0, -0.5, 0); b.rotation.set(0, 0, 0); b.scale.set(1, 1, 1); g0.add(b);
      setupStatic(g0, { outline: 0.02 });
      this._rockTpl = g0;
    }
    const g = this._rockTpl.clone(true);
    const s = rand(0.45, 0.65);
    g.scale.setScalar(s);
    g.position.set(x, y + 15, z);
    this.scene.add(g);
    this.rocks.push({ g, x, y, z, t: 0, dur, s, hit: false });
    audio.sfx('rumble', { vol: 0.5 });
    this.fx.burst(new THREE.Vector3(x, y + 11, z), { color: 0x8a8098, count: 6, speed: 1, up: -2, size: 0.18, life: 1.2, gravity: -9 });
  }
  rockImpact(R) {
    const p = new THREE.Vector3(R.x, R.y, R.z);
    audio.sfx('stomp', { pitch: 0.7 }); engine.shake(0.22, 0.4);
    this.fx.burst(p.clone().setY(R.y + 0.4), { color: 0x9a90a8, color2: 0x6a6078, count: 26, speed: 5, up: 3, size: 0.4, life: 0.8 });
    this.fx.ring(p, { color: 0xc8b8d8, radius: 2.6, life: 0.6, width: 0.3, opacity: 0.6 });
    const P = this.player;
    if (!this.battle && !this.cinema && Math.hypot(P.pos.x - R.x, P.pos.z - R.z) < 2.0) {
      this.knock = { dx: (P.pos.x - R.x) || 0.01, dz: (P.pos.z - R.z) || 0.01, t: 0.35 };
      P.once('surprise');
      this.hud.hint(this.hintOnce('rock_hit') ? '落石だ！ 天井がゆれたら、<b>地面の印</b>から離れよう' : 'あぶない！', 3);
    }
    for (const wl of this.wilds) if (!wl.gone && wl.state === 'wander' && Math.hypot(wl.actor.pos.x - R.x, wl.actor.pos.z - R.z) < 3.5) { wl.state = 'flee'; wl.t = 2; }
  }
  updateAmbient(rdt) {
    this.dripT -= rdt;
    if (this.dripT <= 0) { this.dripT = rand(2.2, 5.5); audio.sfx('drip', { pitch: rand(0.8, 1.3), vol: rand(0.35, 0.7) }); }
    this.ambT -= rdt;
    if (this.ambT > 0) return;
    this.ambT = 0.25;
    const P = this.player.pos;
    // ともした灯り台と、まだ取っていない結晶のまわりに光の粒
    this.pts.towers.forEach((t, i) => {
      if (!S.flags.w6towers[i] || Math.hypot(P.x - t[0], P.z - t[2]) > 45 || Math.random() > 0.5) return;
      this.fx.rise(new THREE.Vector3(t[0] + rand(-1, 1), t[1] + 5.6, t[2] + rand(-1, 1)), { color: 0xcff8ff, count: 1, radius: 0.4, size: 0.3, life: 1.6, speed: 1.0 });
    });
    this.pts.picks.forEach((t, i) => {
      if (S.flags.w6picks[i] || Math.hypot(P.x - t[0], P.z - t[2]) > 30 || Math.random() > 0.4) return;
      this.fx.rise(new THREE.Vector3(t[0] + rand(-0.6, 0.6), t[1] + 0.9, t[2] + rand(-0.6, 0.6)), { color: 0xcff8ff, count: 1, radius: 0.2, size: 0.22, life: 1.2, speed: 0.9 });
    });
  }

  // ---------------------------------------------------------------- ボス：晶脈の竜蟲グロウヴァーム
  async spawnBoss() {
    const lv = this.W.bossLv || 42;
    const mon = createMonster('glowvarm', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.glowvarm.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    a.model.play('idle', { fade: 0 });
    a.lockT = 1e9;
    a.obj.visible = false;             // 地面の下にひそんでいる
    this.actors.push(a);
    this.boss = { actor: a, mon };
    this.crys = [];
    a.model.root.traverse((o) => { const m = /^glowvarm_crys(\d)_glow/.exec(o.name || ''); if (o.isMesh && m) this.crys[+m[1] - 1] = o; });
    this.showCrystals(false);
    this.bossState = 'hidden';
  }
  showCrystals(on, scale = 1) { for (const c of this.crys || []) if (c) { c.visible = on; c.scale.setScalar(scale); } }
  async bossIntro() {
    if (this.bossState !== 'hidden') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'hidden';
      this.hud.hint('魔獣たちがみんなたおれている。鉱夫のランプの休み場で休んでから来よう', 3.5);
      const e = this.pts.doorFront;
      this.player.setPos(e[0], e[2], this);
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
        // 真っ暗な大空洞。床の鉱脈がかすかに光る
        const k = Math.min(1, t / 2.6);
        cam.position.set(C.x + fwd.x * 15 + side.x * (6 - k * 10), C.y + 5.5, C.z + fwd.z * 15 + side.z * (6 - k * 10));
        cam.lookAt(C.x, C.y + 0.5, C.z);
      } else if (cut === 2) {
        cam.position.set(C.x + fwd.x * 9 + side.x * 2, C.y + 2.2, C.z + fwd.z * 9 + side.z * 2);
        cam.lookAt(C.x, C.y + 0.8, C.z);
      } else if (cut === 3) {
        cam.position.set(C.x + fwd.x * 13 - side.x * 4, C.y + 1.5, C.z + fwd.z * 13 - side.z * 4);
        cam.lookAt(C.x, C.y + 3.2, C.z);
      } else {
        const ang = Math.atan2(fwd.x, fwd.z) + t * 0.35;
        cam.position.set(C.x + Math.sin(ang) * 16, C.y + 5, C.z + Math.cos(ang) * 16);
        cam.lookAt(C.x, C.y + 2.4, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('drip');
    await W(2600);
    if (!skip.on) {
      // 地面がゆれ、割れ目から紫の光がもれる
      cut = 2; t = 0;
      audio.sfx('rumble'); engine.shake(0.25, 1.6);
      for (let i = 0; i < 6; i++) setTimeout(() => this.fx.burst(C.clone().setY(C.y + 0.2), { color: 0x8a7a9a, color2: 0xb07cff, count: 10, speed: 3, up: 3, size: 0.35, life: 0.8 }), i * 250);
      await W(1700);
    }
    if (!skip.on) {
      // 地面を砕いてとび出し、背中の大水晶が一斉に光る
      cut = 3; t = 0;
      A.obj.visible = true;
      if (A.model.has('emerge')) A.model.play('emerge', { loop: false, force: true });
      this.fx.burst(C.clone().setY(C.y + 0.5), { color: 0x8a7a9a, color2: 0x9fe8f0, count: 60, speed: 8, up: 6, size: 0.6, life: 1.3, gravity: 3 });
      engine.shake(0.5, 1.0); audio.sfx('boom');
      this.showCrystals(true, 1.2);
      await W(1300);
      audio.sfx('roar', { pitch: 0.8 }); engine.shake(0.5, 1.2);
      await W(1100);
    }
    cut = 4; t = 0;
    A.obj.visible = true;
    this.showCrystals(false);
    audio.bgm('boss6');
    banner('晶脈の竜蟲', 'グロウヴァーム', 2.4);
    await W(2200);
    window.removeEventListener('pointerdown', onTap);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.bossState = 'battle';
    this.startBossBattle();
  }
  async startBossBattle() {
    const A = this.boss.actor;
    A.obj.visible = true;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    const H = this.L.heart;
    const center = new THREE.Vector3(H.center[0], 0, H.center[1]);
    this.bossDark = false; this.darkKO = false; this.darkSeen = false;
    const b = new Battle(this, { kind: 'boss', center, radius: H.arenaR, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, bgm: 'boss6', onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    const e = this.pts.doorIn;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos((e[0] * 2 + A.pos.x) / 3, (e[2] * 2 + A.pos.z) / 3, this);
    await b.start();
    this.hud.hint('体の叩きつけ（長い帯）と水晶のつぶて（円）に注意！ <b>背中の大水晶が光ったら3回攻撃</b>して閃光を止めよう', 5);
  }
  onBossPhase2() {
    // 洞窟の灯りが消える（ランタンの輪と、竜蟲の水晶の光だけ）
    this.bossDark = true; this.darkSeen = true;
    this.lightT = 0;
    this.showCrystals(true, 0.85);
    audio.sfx('rumble');
  }
  onWeakPoint(b, f, on) {
    if (on) { this.weakT0 = engine.time; this.weakHits = 0; }
    else this.showCrystals(!!this.bossDark, 0.85);
    for (const m of f.actor.model.mats) { m.userData.u.uRim.value = on ? 0.9 : 0.32; m.userData.u.uRimColor.value.set(on ? '#cff8ff' : '#ffffff'); }
  }
  onWeakStop() { this.bossStops = (this.bossStops || 0) + 1; S.flags.w6stops = (S.flags.w6stops || 0) + 1; }
  /** 大技の前：3つの大水晶が順に強く光る。当てるたびに1つずつ砕ける */
  updateBossFx() {
    const f = this.battle?.enemies?.[0];
    if (!f) return;
    for (const a of this.battle.allies) if (this.bossDark && !a.alive) this.darkKO = true;
    const W = f.flags.weak;
    if (!W) return;
    const el = engine.time - (this.weakT0 || engine.time);
    if (W.hits > (this.weakHits || 0)) {
      const c = this.crys[this.weakHits];
      if (c) { const p = c.getWorldPosition(new THREE.Vector3()); this.fx.burst(p, { color: 0xcff8ff, color2: 0xffffff, count: 22, speed: 5, up: 2, size: 0.45, life: 0.7, shape: 2 }); audio.sfx('mine', { pitch: 1.4 }); }
      this.weakHits = W.hits;
    }
    this.crys.forEach((c, i) => {
      if (!c) return;
      const broken = i < W.hits;
      const lit = el > i * 0.7;
      c.visible = !broken && (lit || this.bossDark);
      c.scale.setScalar(lit ? 1.25 + Math.sin(engine.time * 10 + i) * 0.08 : 0.85);
    });
  }
  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onWeakPoint(battle, f, false);
    this.hud.setMode('cinema');
    if (A.model.has('flip')) A.model.play('flip', { loop: true, force: true }); else A.model.play('down', { loop: false, force: true });
    A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.7 });
    this.bossDark = false; this.lightT = 0;
    await wait(900);
    bigWord('晶脈の竜蟲がしずまった！');
    const firstWin = !bossBeaten(6);
    (S.flags.bossWorld ||= {})[6] = true;
    S.flags.multiBoard6 = true;
    battle.giveRewards();
    const titles = [];
    if (addTitle('鉱脈の心臓に触れた者')) titles.push('鉱脈の心臓に触れた者');
    if (this.darkSeen && !this.darkKO && addTitle('闇を恐れぬ者')) titles.push('闇を恐れぬ者');
    if ((S.flags.w6stops || 0) >= 1 && addTitle('晶光を砕く者')) titles.push('晶光を砕く者');
    save();
    await wait(1800);
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk(['鉱脈の心臓が、ゆっくりと脈打ちはじめた。洞窟じゅうの鉱石が、やさしい光をとりもどしていく。', '──街の世界7のワープ装置の封印がとけた！（世界7「ゼフィラの空島」へ行けるようになった）', '──街の掲示板に「水晶城の女王蟻」のうわさが張り出された！（2〜4人で挑むマルチボス）']);
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '弱った竜蟲が、じっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.boss6Caught = true; res.mon.appearance.scale = 0.36; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['グロウヴァームは水晶の光とともに、鉱脈の奥深くへもぐっていった……。', '（また鉱脈の心臓に来れば、何度でも挑戦できます）']);
      if (A.model.has('dig')) A.once('dig');
      this.fx.burst(A.pos.clone().setY(A.pos.y + 0.5), { color: 0x8a7a9a, color2: 0x9fe8f0, count: 40, speed: 6, up: 4, size: 0.5, life: 1.1 });
      await wait(700);
      A.removeFrom(this.scene);
      this.actors = this.actors.filter((x) => x !== A);
    }
    this.boss = null;
    battle.over = false;
    battle.end('boss');
  }
  hideBoss() {
    const A = this.boss.actor;
    A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
    A.model.play('idle', { fade: 0.3, force: true }); A.lockT = 1e9;
    A.obj.visible = false;
    for (const m of A.model.mats) { m.userData.u.uRim.value = 0.32; m.userData.u.uRimColor.value.set('#ffffff'); }
    this.showCrystals(false);
    this.bossState = 'hidden';
  }
  onBossBattleEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.hud.setMode('explore');
    this.bossDark = false; this.lightT = 0;
    audio.bgm(this.pickBgm());
    if (res === 'flee' && this.boss) {
      this.hideBoss();
      const e = this.pts.doorFront;
      this.player.setPos(e[0], e[2], this);
      this.partner && this.partner.setPos(e[0] + 1, e[2], this);
    }
    if (res === 'lose') {
      if (this.boss) this.hideBoss(); else this.bossState = 'none';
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
    const r = await this.hud.talk([{ who: '', text: '晶脈の竜蟲に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して心臓の中から）', '休み場へもどる'] }]);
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
    A.obj.visible = true;
    if (A.model.has('emerge')) A.model.play('emerge', { loop: false, force: true });
    audio.bgm('boss6');
    audio.sfx('roar', { pitch: 0.8 });
    banner('もう一度', '晶脈の竜蟲グロウヴァーム', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- 地図
  renderTopMap(o) {
    const dk = CAVE.uCaveDark.value;
    CAVE.uCaveDark.value = 0;         // 地図の絵は明るく
    const r = super.renderTopMap(o);
    CAVE.uCaveDark.value = dk;
    return r;
  }
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#16121e' });
    this.makeMinimap((g, P, s, hasTop) => {
      const ring = (p, col, r) => { g.strokeStyle = col; g.beginPath(); g.arc(...P(p[0], p[2]), r * s, 0, Math.PI * 2); g.stroke(); };
      if (hasTop) {
        g.lineWidth = 0.9 * s;
        ring(L.points.warp, '#9fe8ff', 3.4);
        ring(L.points.door, '#e8a040', 3.0);
        return;
      }
      g.fillStyle = '#16121e'; g.fillRect(0, 0, 512, 512);
      g.fillStyle = '#4a4458';
      for (const c of L.chambers) { g.beginPath(); g.arc(...P(c[0], c[1]), c[2] * s, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = '#4a4458'; g.lineWidth = 11 * s; g.lineJoin = 'round'; g.beginPath();
      L.route.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.fillStyle = '#1e3a66'; g.beginPath(); g.arc(...P(L.lake.center[0], L.lake.center[1]), L.lake.r * s, 0, Math.PI * 2); g.fill();
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: r.always || regs.includes(r.id) ? '#ffd98a' : '#8a8a80', r: 2.6 }));
      this.pts.towers.forEach((t, i) => d.push({ x: t[0], z: t[2], c: S.flags.w6towers[i] ? '#cff8ff' : '#7a7090', r: 2.6 }));
      this.pts.picks.forEach((t, i) => { if (!S.flags.w6picks[i]) d.push({ x: t[0], z: t[2], c: '#9fe8ff', r: 2.0 }); });
      for (const w of this.wilds) if (!w.gone && !w.hidden && !['mimic', 'ceil'].includes(w.state) && w.actor.dist(this.player) < 40) d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      return d;
    };
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle && !this.busyNow()) this.stillT += rdt; else this.stillT = 0;
    // 落石にはじかれる
    if (this.knock) {
      const K = this.knock;
      K.t -= dt;
      P.move(K.dx, K.dz, 7, dt, this, { face: false });
      if (K.t <= 0) this.knock = null;
    }
    if (!this.battle && !this.cinema) {
      for (const wl of [...this.wilds]) {
        if (wl.gone) continue;
        this.updateWild(wl, dt);
        if (!wl.gone && wl.actor.dist(P) > 95) this.despawn(wl);
      }
      this.spawnT -= rdt;
      if (this.spawnT <= 0) {
        this.spawnT = this.wilds.length < 6 ? 0.6 : 2.5;
        if (this.wilds.length < DB.bal.wildMax) this.spawnWild();
      }
      this.checkRests();
      if (!S.flags.w6door && this.doorReady()) {
        const f = this.pts.doorFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 12) this.openDoor();
      }
      if (this.boss && this.bossState === 'hidden' && S.flags.w6door && Math.hypot(P.pos.x - this.bossPos.x, P.pos.z - this.bossPos.z) < 15) this.bossIntro();
    }
    if (this.battle && this.bossState === 'battle') this.updateBossFx();
    this.fieldTick(dt);
    this.updatePulse(rdt);
    this.updateRockfall(dt);
    this.updateAmbient(rdt);
    this.trail.update(dt);
    const per = periodOf(S.world.hour);
    const want = this.pickBgm();
    if ((per !== this.lastPeriod || want !== this.bgmNow) && !this.battle && this.bossState !== 'battle' && this.bossState !== 'intro') {
      this.lastPeriod = per; this.bgmNow = want;
      audio.bgm(want);
    }
    this.sky.setTime(S.world.hour);
    this.sky.setWeather(S.world.weather);
    this.sky.sporeAmt = S.world.weather === 'spores' ? 1.0 : 0.3;
    this.sky.update(dt, engine.time, P.pos);
    this.props.update(this.camera.position, P.pos);
    // 鉱石やきのこの光：地上の夜は少し強く、地脈の脈動でいっせいに強く
    const dim = 0.95 + this.sky.night * 0.25 + this.pulseK * 0.7;
    if (this.props.mats.glow.userData.u.uDim) this.props.mats.glow.userData.u.uDim.value = dim;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = dim;
    this.lakeMat.uniforms.uT.value = engine.time;
    this.wind = 0.35;
    this.updateLights(rdt);
    this.uiT -= rdt;
    if (this.uiT <= 0) {
      this.uiT = 0.25;
      if (this.lampBtn) this.lampBtn.style.display = !this.battle && !this.cinema && !this.menuOpen && this.hud.mode === 'explore' ? '' : 'none';
      this._oreT = (this._oreT || 0) - 0.25;
      if (this._oreT <= 0) { this._oreT = 2; this.refreshOres(); }
    }
  }

  async exit() {
    CAVE.uCaveDark.value = 0;
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); }
    for (const Wb of this.webs) if (Wb.m.parent) Wb.m.parent.remove(Wb.m);
    this.clearTraps();
    if (this.lampBtn) this.lampBtn.remove();
    if (this.trail) this.trail.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
