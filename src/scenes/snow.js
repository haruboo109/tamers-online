// 世界4「ニヴェの雪原」：氷の駅・新雪の原・凍った湖・針葉樹の森・氷晶の洞・吹雪の尾根・白銀の神殿
// 足あと（新雪に残る。オーロラランタンで光る）、吹雪と「ひえ」（篝火で温まる・焼きいもで治る・火の魔獣がいると冷えにくい）、
// 凍った湖（すべる）、オーロラの夜（オーロジカ・回復が少し強い）、尾根の篝火3つ＋世界4の魔獣5種で神殿の扉が開く。
// ボス：白銀の狼王シルヴァロウ（のどの結晶の弱点・第2段階の吹雪とオーロラの柱）
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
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
import { clamp, rand, pick, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world4/layout.json', { cache: 'no-cache' }).then((r) => r.json()));
// 風の向き（雪の粒が流れる向きと同じ：東、すこし南）
const WIND = new THREE.Vector2(0.94, 0.34).normalize();
// 足あとの形と大きさ
const PRINT_OF = { aurojika: ['hoof', 1.0], mofumosu: ['hoof', 1.7], fubukikojo: ['paw', 0.75], hyoumaru: ['paw', 1.6], tsurarakiba: ['paw', 1.2], suberin: ['bird', 1.3], fubukurou: ['bird', 1.0], yukidaru: ['blob', 1.1] };
const PRINT_VIS = 1.8;   // 足あとの見た目の大きさ（遊びやすさのため実物より大きめ）
const _up = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const dpolyXZ = (x, z, pts) => {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
};

/** 雪の上の足あと（形ごとにまとめて描く。古いものから小さくなって消える） */
class Prints {
  constructor(scene, geos) {
    const base = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    this.mat = new THREE.MeshBasicMaterial({ color: 0x93abc6, opacity: 0.78, ...base });
    this.glowMat = new THREE.MeshBasicMaterial({ color: 0x8ff0c0, opacity: 0.95, fog: false, ...base });
    this.kinds = {};
    for (const [k, g] of Object.entries(geos)) {
      if (!g) continue;
      const N = 180;
      const im = new THREE.InstancedMesh(g, this.mat, N);
      im.count = 0; im.frustumCulled = false; im.renderOrder = 1;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(im);
      this.kinds[k] = { im, list: [], N, head: 0 };
    }
    this.glow = false; this.t = 0;
  }
  add(kind, x, y, z, yaw, s = 1) {
    const K = this.kinds[kind];
    if (!K) return;
    const it = { x, y, z, yaw, s, born: engine.time };
    if (K.list.length < K.N) K.list.push(it); else { K.list[K.head] = it; K.head = (K.head + 1) % K.N; }
  }
  setGlow(on) {
    if (on === this.glow) return;
    this.glow = on;
    for (const K of Object.values(this.kinds)) K.im.material = on ? this.glowMat : this.mat;
  }
  update(dt) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.2;
    const now = engine.time, LIFE = 34;
    for (const K of Object.values(this.kinds)) {
      let n = 0;
      for (const it of K.list) {
        const age = now - it.born;
        if (age > LIFE) continue;
        const k = age > LIFE - 5 ? (LIFE - age) / 5 : 1;
        _p.set(it.x, it.y + 0.03, it.z); _q.setFromAxisAngle(_up, it.yaw); _s.setScalar(it.s * k);
        _m.compose(_p, _q, _s); K.im.setMatrixAt(n++, _m);
      }
      K.im.count = n; K.im.instanceMatrix.needsUpdate = true;
    }
  }
  dispose() { for (const K of Object.values(this.kinds)) K.im.parent && K.im.parent.remove(K.im); this.mat.dispose(); this.glowMat.dispose(); }
}

export class SnowScene extends FieldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 4;
    this.W = WORLDS[4];
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 16;
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 58, fogFar: 180, palette: 'snow', rain: false, leaves: false, snow: true, fireflies: false });
    const [wg, pg4, pg1] = await Promise.all([loadGLB('assets/models/env/world4.glb'), loadGLB('assets/models/env/props4.glb'), loadGLB('assets/models/env/props.glb')]);
    this.pg4 = pg4;
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.iceMat = this.makeIceMaterial();
    this.pillarMat = new THREE.MeshBasicMaterial({ color: 0x7fe8c0, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
    this.doorMeshes = []; this.socketMeshes = []; this.fireGlows = []; this.woodMeshes = []; this.pillarMeshes = []; this.pillarBases = []; this.camBlockers = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      let m;
      if (n === 'w4_lake_nol') { o.material = this.iceMat; this.lakeMesh = o; }
      if (n === 'w4_door' || n === 'w4_door_ol') this.doorMeshes.push(o);   // 輪郭（_ol）もいっしょに動かす
      if ((m = /^w4_socket(\d)_glow/.exec(n))) this.socketMeshes[+m[1] - 1] = o;
      if ((m = /^w4_fire(\d)_glow/.exec(n))) this.fireGlows[+m[1] - 1] = o;
      if ((m = /^w4_wood(\d)/.exec(n))) (this.woodMeshes[+m[1] - 1] ||= []).push(o);
      if ((m = /^w4_pillar(\d)_glow/.exec(n))) { this.pillarMeshes[+m[1] - 1] = o; o.material = this.pillarMat; o.visible = false; o.renderOrder = 4; }
      if (/^w4_pillarbase\d/.test(n)) this.pillarBases.push(o);
      if (['w4_temple', 'w4_doorframe', 'w4_door'].includes(n)) this.camBlockers.push(o);
    });
    // オーロラの柱は神殿の中心のまわりを回る（第2段階）
    const T = L.temple;
    this.pillarPivot = new THREE.Group();
    this.pillarPivot.position.set(T.center[0], T.floor, T.center[1]);
    this.scene.add(this.pillarPivot);
    this.scene.updateMatrixWorld(true);
    for (const m of [...this.pillarMeshes, ...this.pillarBases]) if (m) this.pillarPivot.attach(m);
    this.ground = new Heightfield(L);
    this.water = new Water({ pools: [] });
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.ground.height(r.pos[0], r.pos[2]) }));
    const all = { scene: { traverse: (fn) => { pg4.scene.traverse(fn); pg1.scene.traverse(fn); } } };
    this.props = new PropField(all, L.instances, { chunk: 26, nearSmall: 46, far: 170, outlineDist: 60 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    for (const h of L.iceholes) this.colliders.add(h.center[0], h.center[1], h.r * 0.9);
    this.pts = L.points;
    const P3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P3(L.points.warp);
    this.bossPos = P3(L.points.boss);
    // 雪だるま（ユキダルが1体まぎれる。マフラーのたれは風下になびく）
    this.snowDecoys = [];
    const body = pg4.scene.getObjectByName('p_snowman'), tail = pg4.scene.getObjectByName('p_snowman_tail_nol');
    if (body) for (const s of L.snowmen) {
      const g = new THREE.Group();
      const b = body.clone(true); b.position.set(0, 0, 0); b.rotation.set(0, 0, 0); b.scale.set(1, 1, 1); g.add(b);
      let t = null;
      if (tail) { t = tail.clone(true); t.position.set(0.12, 0.74, 0.27); t.rotation.set(0, 0, 0); t.scale.set(1, 1, 1); g.add(t); }
      setupStatic(g, { outline: 0.025 });
      g.position.set(s[0], s[1], s[2]); g.rotation.y = s[3];
      g.scale.setScalar(0.54 * rand(0.92, 1.08));   // ユキダル（本物）と同じくらいの大きさに
      this.scene.add(g);
      this.snowDecoys.push({ g, tail: t, x: s[0], z: s[2], yaw: s[3], used: false, ph: Math.random() * 6.28 });
    }
    // 足あと
    const pg = (n) => { const o = pg4.scene.getObjectByName(n); return o && o.geometry; };
    this.prints = new Prints(this.scene, { paw: pg('p_print_paw_nol'), hoof: pg('p_print_hoof_nol'), bird: pg('p_print_bird_nol'), blob: pg('p_print_blob_nol') });
    // 神殿の扉・篝火・薪
    this.doorLine = [];
    if (!S.flags.w4door) this.doorLine = this.colliders.addLine(L.doorLine[0], L.doorLine[1], 0.7, 'door');
    S.flags.w4fires ||= [0, 0, 0];
    S.flags.w4woods ||= [0, 0, 0];
    this.setDoorOpen(!!S.flags.w4door);
    this.refreshFires();
    this.woodMeshes.forEach((arr, i) => { for (const m of arr || []) m.visible = !S.flags.w4woods[i]; });
    // 「ひえ」の札
    this.chillBadge = document.createElement('div');
    this.chillBadge.className = 'chillbadge';
    this.chillBadge.textContent = '❆ ひえ';
    this.hud.plate.appendChild(this.chillBadge);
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
    this.stillT = 0; this.coldT = S.flags.chilled ? 30 : 0; this.ambT = 0; this.yawRate = 0; this.lastYaw = this.player.yaw;
    this.herdN = 0;
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    if (this.lastPeriod === 'night' && S.world.aurora == null) S.world.aurora = Math.random() < 0.4;
    this.lastEff = this.effWeather();
    audio.bgm(this.fieldBgm());
    this.onWeather = (w) => this.weatherHint(w);
    this.bossState = 'none';
    if (!S.flags.boss4Caught) this.spawnBoss();
    refreshQuest(this);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0x9fe8ff, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xa8f5c8, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => this.areaBanner(), 900);
    if (!S.flags.w4intro) setTimeout(() => this.introTalk(), 2600);
  }

  areaBanner() { banner('世界4', 'ニヴェの雪原', 2.6); }
  fieldBgm() { return periodOf(S.world.hour) === 'night' ? 'snow_night' : 'snow_day'; }
  weatherTable() { return [{ w: 5, v: 'sunny' }, { w: 3, v: 'snow' }, { w: 2, v: 'blizzard' }]; }
  hintOnce(k) { if (S.flags.hints['w4_' + k]) return false; S.flags.hints['w4_' + k] = true; return true; }
  busyNow() { return !!(this.cinema || this.menuOpen || this.hud.talking); }
  /** 尾根の上（雪の日でも尾根は吹雪になる） */
  onRidge(x, z) { return dpolyXZ(x, z, this.L.ridge) < 16; }
  effWeather() {
    const w = S.world.weather, P = this.player.pos;
    return w === 'snow' && this.onRidge(P.x, P.z) ? 'blizzard' : w;
  }
  auroraOn() { return periodOf(S.world.hour) === 'night' && !!S.world.aurora && S.world.weather === 'sunny'; }
  /** 凍った湖の上か（穴はのぞく） */
  onIce(x, z) {
    const K = this.L.lake;
    return ((x - K.center[0]) / K.rx) ** 2 + ((z - K.center[1]) / K.rz) ** 2 < 0.94;
  }
  /** 篝火（休み場・ともした尾根の篝火）や山小屋のそばは暖かい */
  warmAt(x, z) {
    if (this.rests.some((r) => Math.hypot(x - r.pos[0], z - r.pos[2]) < 6.5)) return true;
    if (this.pts.fires.some((f, i) => S.flags.w4fires[i] && Math.hypot(x - f[0], z - f[2]) < 7)) return true;
    return Math.hypot(x - this.warpPos.x, z - this.warpPos.z) < 5;
  }
  dispelOn() { return false; }

  async introTalk() {
    if (this.battle || this.cinema || S.flags.w4intro) return;
    S.flags.w4intro = true; save();
    await this.hud.talk([
      'しんと静まりかえった、青白い雪の原。息をすると、胸の奥までひんやりする。',
      'ここは世界4「ニヴェの雪原」。北西の白銀の神殿に、白い狼の王が眠っているという。',
      `神殿の扉を開けるには、世界4の魔獣を${this.W.doorSpecies || 5}種類倒して、吹雪の尾根の篝火を3つともすこと。`,
      '篝火の薪は、駅・森・洞にあるらしい。まずは駅の山小屋のそばの薪を持っていこう。',
    ]);
    const w = this.pts.woods[0];
    if (!S.flags.w4woods[0]) this.setGoal(new THREE.Vector3(w[0], 0, w[2]), '篝火の薪');
    refreshQuest(this);
  }

  // ---------------------------------------------------------------- 材質
  makeIceMaterial() {
    return new THREE.ShaderMaterial({
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uSky: { value: new THREE.Color('#bcd8ee') }, uNight: { value: 0 } },
      vertexShader: ['varying vec3 vW;', '#include <fog_pars_vertex>',
        'void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;', '#include <fog_vertex>', '}'].join('\n'),
      fragmentShader: /* glsl */`uniform float uT, uNight; uniform vec3 uSky; varying vec3 vW;
        #include <fog_pars_fragment>
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vor(vec2 p){ vec2 i = floor(p), f = fract(p); float m = 8.0, m2 = 8.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(h(i + g), h(i + g + 17.0)); float d = length(g + o - f); if (d < m) { m2 = m; m = d; } else if (d < m2) m2 = d; }
          return m2 - m; }
        void main(){
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
          vec3 base = mix(vec3(0.70, 0.86, 0.94), vec3(0.56, 0.75, 0.88), 0.5 + 0.5 * sin(vW.x * 0.15 + vW.z * 0.11));
          vec3 col = mix(base, uSky, 0.3 + 0.5 * fres);
          float c = vor(vW.xz * 0.32);
          col = mix(col, vec3(0.95, 0.99, 1.0), (1.0 - smoothstep(0.0, 0.05, c)) * 0.55);
          float c2 = vor(vW.xz * 1.1 + 7.0);
          col = mix(col, vec3(0.88, 0.96, 1.0), (1.0 - smoothstep(0.0, 0.03, c2)) * 0.25);
          vec2 cell = floor(vW.xz * 6.0);
          float sp = step(0.995, h(cell)) * (0.5 + 0.5 * sin(uT * 4.0 + h(cell) * 30.0));
          col += vec3(1.0) * sp * 0.6 * (1.0 - uNight * 0.5);
          col *= 1.0 - uNight * 0.55;
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }

  // ---------------------------------------------------------------- 地面と当たり
  groundAt(x, z) {
    if (!this.ground) return 0;
    const h = this.ground.height(x, z);
    return this.L && this.onIce(x, z) ? Math.max(h, this.L.lake.level) : h;
  }
  extraCollide(p, r) {
    // 白銀の神殿：扉が開くまで中には入れない
    const T = this.L.temple;
    const d = Math.hypot(p.x - T.center[0], p.z - T.center[1]);
    if (!S.flags.w4door && d < T.r - 1.2) {
      const k = (T.r + 0.8) / Math.max(d, 0.01);
      p.x = T.center[0] + (p.x - T.center[0]) * k; p.z = T.center[1] + (p.z - T.center[1]) * k;
    }
  }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.2, label: '街へ', action: () => this.useWarp() });
    for (const r of this.rests) this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    p.woods.forEach((w, i) => this.addInteract({ x: w[0], z: w[2], r: 2.4, label: '薪をとる', show: () => !S.flags.w4woods[i], action: () => this.takeWood(i) }));
    p.fires.forEach((f, i) => this.addInteract({ x: f[0], z: f[2], r: 2.9, label: '火をつける', show: () => !S.flags.w4fires[i], action: () => this.lightFire(i) }));
    this.addInteract({ x: p.doorFront[0], z: p.doorFront[2], r: 3.8, label: '調べる', show: () => !S.flags.w4door, action: () => this.checkDoor(true) });
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  mapTitle() { return `世界4　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w4:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#9fe8ff', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。氷の駅。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = r.always || regs.includes(r.id);
      out.push({ key: 'w4:' + r.id, name: ok ? r.name : '？？？（休み場）', short: ok ? r.name : '？', icon: '✺', color: '#FFB86A', x: r.spawn[0], z: r.spawn[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? '篝火の休み場。休むと魔獣たちが元気になり、「ひえ」も治る。' : '' });
    }
    const f = L.points.doorFront, g = L.points.door;
    out.push({ key: 'w4:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#7FD3F2', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.w4door, lockText: '神殿の扉が開くと来られる', desc: S.flags.boss4Caught ? '白銀の神殿の扉の前。' : '白銀の神殿の扉の前。この奥で、白銀の狼王が眠っている。' });
    return out;
  }
  canReturnTown() { return !this.battle; }
  returnLabel() { return '街のワープ装置4の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 4, fadeColor: 'white' }); }
  async useWarp() {
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0x9fe8ff, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xd8f6ff, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', gate: 4, fadeColor: 'white' }), 700);
  }
  async rest(spot = null) {
    await super.rest(spot);
    if (S.flags.chilled) { S.flags.chilled = false; this.coldT = 0; save(); }
    if (periodOf(S.world.hour) === 'night') S.world.aurora = Math.random() < 0.4; else S.world.aurora = null;
  }

  // ---------------------------------------------------------------- 薪・篝火・神殿の扉
  w4Caught() { return this.beatenIn(4); }   // 倒した種類（捕まえた種もふくむ）
  firesN() { return (S.flags.w4fires || []).filter(Boolean).length; }
  doorReady() { return this.w4Caught() >= (this.W.doorSpecies || 5) && this.firesN() >= 3; }
  refreshFires() {
    this.fireGlows.forEach((g, i) => { if (g) g.visible = !!S.flags.w4fires[i]; });
    this.socketMeshes.forEach((m, i) => { if (m) m.visible = !!S.flags.w4fires[i] && !S.flags.w4door; });
  }
  takeWood(i) {
    if (S.flags.w4woods[i]) return;
    S.flags.w4woods[i] = 1;
    addItem('firewood', 1);
    for (const m of this.woodMeshes[i] || []) m.visible = false;
    const w = this.pts.woods[i];
    const pos = new THREE.Vector3(w[0], w[1] + 0.5, w[2]);
    audio.sfx('coin');
    this.fx.burst(pos, { color: 0xffc070, color2: 0xffffff, count: 20, speed: 3, up: 2, size: 0.35, life: 0.6, shape: 2 });
    this.hud.hint(`篝火の薪を手に入れた！（持っている薪 ${itemCount('firewood')}）　吹雪の尾根の篝火に火をつけよう`, 4);
    save();
    refreshQuest(this);
    const next = this.pts.fires.findIndex((_, k) => !S.flags.w4fires[k]);
    if (next >= 0) { const f = this.pts.fires[next]; this.setGoal(new THREE.Vector3(f[0], 0, f[2]), '尾根の篝火'); }
  }
  lightFire(i) {
    if (S.flags.w4fires[i]) return;
    if (!useItem('firewood')) {
      this.hud.hint('篝火の台だ。<b>篝火の薪</b>がないと火をつけられない（駅・森・洞にある）', 3.5);
      audio.sfx('error');
      return;
    }
    S.flags.w4fires[i] = 1;
    this.refreshFires();
    const f = this.pts.fires[i];
    const pos = new THREE.Vector3(f[0], f[1] + 1.0, f[2]);
    audio.sfx('fire'); audio.sfx('unlock');
    this.fx.burst(pos, { color: 0xffb040, color2: 0xfff0b0, count: 40, speed: 5, up: 4, size: 0.45, life: 0.9, shape: 2 });
    this.fx.pillar(pos.clone().setY(f[1]), { color: 0xffb040, height: 6, radius: 1.2, life: 1.2 });
    const n = this.firesN();
    if (S.flags.chilled) { S.flags.chilled = false; this.coldT = 0; }
    this.hud.hint(`篝火をともした！（${n}/3）　炎のそばは暖かい` + (n >= 3 ? '。神殿の扉の<b>くぼみ</b>に炎が灯った' : ''), 4.2);
    save();
    refreshQuest(this);
    if (n >= 3 && this.doorReady()) this.setGoal(new THREE.Vector3(this.pts.doorFront[0], 0, this.pts.doorFront[2]), '白銀の神殿の扉');
    else this.setGoal(null);
  }
  checkDoor(byTalk = false) {
    if (S.flags.w4door) return;
    if (this.doorReady()) { this.openDoor(); return; }
    if (byTalk) this.hud.talk(['青白い氷の石でできた大きな扉。三つの丸いくぼみが、炎を待つように口を開けている。',
      `「${KANJI_NUM[this.W.doorSpecies || 5]}の雪の魂と、三つの炎をそろえし者に、白銀の扉は開かれん」……倒した世界4の魔獣 ${this.w4Caught()}/${this.W.doorSpecies || 5}、ともした篝火 ${this.firesN()}/3`]);
  }
  async openDoor() {
    if (S.flags.w4door || this.opening) return;
    this.opening = true;
    S.flags.w4door = true; save();
    this.cinema = true; this.hud.setMode('cinema');
    const d = this.pts.door, f = this.pts.doorFront;
    const c = new THREE.Vector3(d[0], d[1], d[2]);
    this.cineUpdate = () => {
      this.camera.position.set(f[0] + (f[0] - d[0]) * 2.2, f[1] + 3.2, f[2] + (f[2] - d[2]) * 2.2);
      this.camera.lookAt(c.x, c.y + 3.5, c.z);
    };
    await wait(700);
    for (let i = 0; i < 3; i++) {
      const s = this.pts.sockets[i];
      if (this.socketMeshes[i]) this.socketMeshes[i].visible = true;
      audio.sfx('seal');
      this.fx.burst(new THREE.Vector3(s[0], s[1], s[2]), { color: 0xffb040, color2: 0xffffff, count: 22, speed: 3, up: 1.5, size: 0.35, life: 0.6, shape: 2 });
      await wait(550);
    }
    audio.sfx('unlock');
    flashScreen();
    audio.sfx('rumble'); engine.shake(0.3, 2.0);
    const t0 = performance.now();
    await new Promise((res) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 2000);
        for (const m of [...this.doorMeshes, ...this.socketMeshes]) if (m) m.position.y = -7.2 * k * k;
        if (Math.random() < 0.5) this.fx.burst(new THREE.Vector3(d[0] + rand(-2.5, 2.5), d[1], d[2] + rand(-2.5, 2.5)), { color: 0xeaf6ff, count: 3, speed: 2, up: 1.5, size: 0.6, life: 0.8 });
        if (k < 1) setTimeout(step, 16); else res();
      };
      step();
    });
    for (const col of this.doorLine) col.on = false;
    this.setDoorOpen(true);
    bigWord('白銀の神殿の扉が開いた！');
    await wait(1600);
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore'); this.opening = false;
    refreshQuest(this);
    this.setGoal(this.bossPos.clone(), '白銀の神殿');
  }
  setDoorOpen(open) {
    for (const m of this.doorMeshes) { m.position.y = open ? -7.2 : 0; m.visible = !open; }
    this.socketMeshes.forEach((m) => { if (m && open) { m.visible = false; m.position.y = -7.2; } });
  }

  // ---------------------------------------------------------------- 野生の出現
  noSpawnAt(x, z, id) {
    const T = this.L.temple;
    if (Math.hypot(x - T.center[0], z - T.center[1]) < T.r + 3) return true;
    if (Math.hypot(x - this.warpPos.x, z - this.warpPos.z) < 14) return true;
    const s = DB.species[id];
    // 湖の上はスベリンとユキワタとオーロジカだけ
    if (this.onIce(x, z) && !['suberin', 'yukiwata', 'aurojika'].includes(id)) return true;
    if (s.behavior === 'back_pounce' && Math.hypot(x - this.pts.station[0], z - this.pts.station[2]) < 30) return true;
    return false;
  }
  spawnMult(s) {
    if (s.id === 'aurojika') return this.auroraOn() ? 3 : 0;
    if (s.id === 'shimorei') return this.effWeather() === 'blizzard' ? 1 : 0;
    return 1;
  }
  onWildSpawn(wl) {
    const a = wl.actor, b = wl.sp.behavior;
    wl.lastP = { x: a.pos.x, z: a.pos.z }; wl.stepSide = 1;
    if (b === 'hole_hop') this.holeSetup(wl);
    else if (b === 'perch') this.perchSetup(wl);
    else if (b === 'snowman') this.snowmanSetup(wl);
    else if (b === 'vanish') { wl.state = 'follow'; wl.noEngage = true; }
    else if (b === 'sleeper') {
      const c = this.L.cave;
      if (periodOf(S.world.hour) === 'night' || Math.hypot(a.pos.x - c.center[0], a.pos.z - c.center[1]) < c.r + 2) {
        this.sleepWild(wl);
        if (a.model.has('sleep')) a.model.play('sleep', { loop: true, fade: 0.3, force: true });
      }
    }
    else if (b === 'herd' && !this.spawningFollower) this.groupSetup(wl, 'herd', 2 + (Math.random() < 0.5 ? 1 : 0));
    else if (b === 'follower' && !this.spawningFollower) this.groupSetup(wl, 'flock', 1 + (Math.random() < 0.5 ? 1 : 0));
    else if (b === 'back_pounce') wl.state = 'wander';
    // 来た道の足あと（たどると見つかる）
    if (PRINT_OF[wl.sp.id] && wl.state !== 'fly' && b !== 'snowman') {
      const ang = Math.random() * Math.PI * 2, L = rand(12, 18);
      this.trail(wl, a.pos.x + Math.cos(ang) * L, a.pos.z + Math.sin(ang) * L, a.pos.x, a.pos.z);
    }
  }
  /** 群れ（モフモス）・列（スベリン）：同じ印の仲間を近くに出す */
  async groupSetup(wl, key, n) {
    const id = ++this.herdN;
    wl[key] = id;
    for (let i = 0; i < n; i++) {
      this.spawningFollower = (this.spawningFollower || 0) + 1;
      const f = await this.spawnWild(wl.sp.id).finally(() => { this.spawningFollower--; });
      if (!f || wl.gone) { if (f) this.despawn(f); continue; }
      f[key] = id;
      f.actor.setPos(wl.actor.pos.x + rand(-3.5, 3.5), wl.actor.pos.z + rand(-3.5, 3.5), this);
      f.home.copy(wl.home);
      f.lastP = { x: f.actor.pos.x, z: f.actor.pos.z };
    }
  }
  // フブキコジョ：雪の穴の前
  holeSetup(wl) {
    const H = this.L.snowholes;
    let best = 0, bd = 1e9;
    H.forEach((h, i) => { const d = Math.hypot(h[0] - wl.actor.pos.x, h[2] - wl.actor.pos.z); if (d < bd) { bd = d; best = i; } });
    wl.hole = best;
    const h = H[best];
    wl.actor.setPos(h[0] + 0.9, h[2] + 0.4, this);
    wl.home.set(h[0], 0, h[2]);
    wl.state = 'out'; wl.t = rand(4, 8);
  }
  // フブクロウ：空を飛ぶ（枝にとまるまで届かない）
  perchSetup(wl) {
    const Pp = this.L.perches;
    let best = 0, bd = 1e9;
    Pp.forEach((p, i) => { const d = Math.hypot(p[0] - wl.actor.pos.x, p[2] - wl.actor.pos.z); if (d < bd) { bd = d; best = i; } });
    wl.perch = best; wl.state = 'fly'; wl.noEngage = true; wl.ang = Math.random() * 6.28; wl.t = rand(6, 12);
    wl.actor.yOffset = 7;
  }
  // ユキダル：雪だるまの中にまぎれる
  snowmanSetup(wl) {
    const free = this.snowDecoys.filter((d) => !d.used);
    if (!free.length) return;
    let best = free[0], bd = 1e9;
    for (const d of free) { const dd = Math.hypot(d.x - wl.actor.pos.x, d.z - wl.actor.pos.z); if (dd < bd) { bd = dd; best = d; } }
    this.disguise(wl, best);
  }
  disguise(wl, spot) {
    spot.used = true; spot.g.visible = false;
    wl.spot = spot; wl.state = 'disguise';
    wl.actor.setPos(spot.x, spot.z, this);
    wl.actor.face(spot.yaw, true);
    wl.home.set(spot.x, 0, spot.z);
    wl.actor.speedNow = 0;
  }
  undisguise(wl) {
    if (wl.spot) { wl.spot.used = false; wl.spot.g.visible = true; wl.spot = null; }
  }
  /** 足あとの列をつける（from から to へ） */
  trail(wl, fx, fz, tx, tz) {
    const pr = PRINT_OF[wl.sp.id];
    if (!pr) return;
    const dx = tx - fx, dz = tz - fz, L = Math.hypot(dx, dz) || 1;
    const yaw = Math.atan2(dx, dz), stride = 0.5 * pr[1] + 0.25;
    const sx = dz / L, sz = -dx / L;
    let side = 1;
    for (let s = 0; s < L; s += stride) {
      const x = fx + dx / L * s + sx * 0.12 * pr[1] * side, z = fz + dz / L * s + sz * 0.12 * pr[1] * side;
      if (!this.onIce(x, z)) this.prints.add(pr[0], x, this.groundAt(x, z), z, yaw, pr[1] * PRINT_VIS);
      side = -side;
    }
  }
  /** 歩いた魔獣の足あと */
  stepPrints(wl) {
    const pr = PRINT_OF[wl.sp.id];
    const a = wl.actor;
    if (!pr || wl.hidden || !a.obj.visible || a.yOffset > 0.35) { wl.lastP = { x: a.pos.x, z: a.pos.z }; return; }
    const dx = a.pos.x - wl.lastP.x, dz = a.pos.z - wl.lastP.z, d = Math.hypot(dx, dz);
    const stride = 0.5 * pr[1] + 0.25;
    if (d < stride) return;
    if (d > stride * 4) { wl.lastP = { x: a.pos.x, z: a.pos.z }; return; }
    const yaw = Math.atan2(dx, dz);
    const sx = dz / d, sz = -dx / d;
    wl.stepSide = -(wl.stepSide || 1);
    const x = a.pos.x + sx * 0.12 * pr[1] * wl.stepSide, z = a.pos.z + sz * 0.12 * pr[1] * wl.stepSide;
    if (!this.onIce(x, z)) this.prints.add(pr[0], x, this.groundAt(x, z), z, yaw, pr[1] * PRINT_VIS);
    wl.lastP = { x: a.pos.x, z: a.pos.z };
  }

  /** 戦いが始まるとき：群れの仲間は突進してくる。隠れていた子は姿を見せる */
  async startBattle(wls, opt = {}) {
    let list = wls;
    const w0 = wls[0];
    if (w0 && w0.herd && wls.length === 1 && !this.battle) {
      const mates = this.wilds.filter((o) => o !== w0 && !o.gone && o.herd === w0.herd && o.state !== 'battle' && o.actor.dist(w0.actor) < 15).slice(0, 2);
      if (mates.length) {
        list = [w0, ...mates];
        for (const m of mates) m.actor.setPos(w0.actor.pos.x + rand(-2.8, 2.8), w0.actor.pos.z + rand(-2.8, 2.8), this);
        opt = { ...opt, surprise: '群れの仲間が<b>いっせいに突進</b>してきた！' };
        if (this.hintOnce('herd')) setTimeout(() => this.hud.hint('モフモスは群れを守る。<b>群れから離れた1頭</b>をさがすと戦いやすい', 4.5), 3800);
      }
    }
    for (const wl of list) {
      wl.actor.yOffset = 0; wl.hidden = false; wl.actor.obj.visible = true;
      if (wl.actor.model.current) wl.actor.model.current.paused = false;
      if (wl.sp.behavior === 'snowman') this.undisguise(wl);
    }
    return super.startBattle(list, opt);
  }
  trapStartFor(wl) {
    if (wl.calm) { useItem('yakiimo'); return { enemyStart: { calm: true, label: '焼きいもに夢中！' } }; }
    if (wl.angry) return { enemyStart: { buff: { def: 0.6, atk: 0.25 }, buffDur: 12, label: '怒って氷の鎧をまとった！' } };
    if (wl.surprised > 0) return { enemyStart: { status: 'stun', dur: 2.2, label: 'びっくりしている！' } };
    return super.trapStartFor(wl);
  }
  despawn(wl) {
    if (wl.spot) this.undisguise(wl);
    super.despawn(wl);
  }

  // ---------------------------------------------------------------- 野生の動き
  wildBehavior(wl, dt, { d, running }) {
    const a = wl.actor, s = wl.sp, P = this.player;
    const per = periodOf(S.world.hour);
    switch (s.behavior) {
      case 'downwind': {
        // ユキワタ：風上から近づくと、においで気づいて風に乗って流れていく
        a.yOffset = 0.35 + Math.sin(engine.time * 1.6 + a.pos.x) * 0.15;
        if (wl.state === 'drift') {
          a.move(WIND.x, WIND.y, a.runSpeed * 0.9, dt, this);
          if (Math.random() < dt * 6) this.fx.burst(a.centerPos(), { color: 0xffffff, count: 1, speed: 0.5, up: 0.2, size: 0.25, life: 0.6 });
          if (wl.t <= 0) { wl.state = 'wander'; wl.t = rand(2, 4); wl.home.set(a.pos.x, 0, a.pos.z); }
          return true;
        }
        const along = d > 0.1 ? ((a.pos.x - P.pos.x) * WIND.x + (a.pos.z - P.pos.z) * WIND.y) / d : 0;
        if (d < 11 && along > 0.45 && wl.state !== 'flee') {
          wl.state = 'drift'; wl.t = 3.5; this.alertMark(wl);
          if (this.hintOnce('downwind')) this.hud.hint('ユキワタが風に乗って流されていった！ <b>風下</b>から近づこう（地図の「風」の矢印の先が風下）', 5);
          return true;
        }
        return false;
      }
      case 'aurora': {
        // オーロジカ：とても臆病。じっと立ち止まっていると、灯りに引かれて近づいてくる
        if (running && d < 13 && wl.state !== 'flee') {
          wl.state = 'flee'; wl.t = 3.2; this.alertMark(wl);
          if (this.hintOnce('aurojika')) this.hud.hint('オーロジカはとても臆病。<b>立ち止まって待つ</b>と、灯りに引かれて近づいてくる', 4.5);
          return false;
        }
        if (wl.state !== 'flee' && this.stillT > 2.0 && d < 20 && d > 2.8) {
          a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 0.6, dt, this);
          if (Math.random() < dt * 2) this.fx.rise(a.headPos(), { color: Math.random() < 0.5 ? 0x9ff0d8 : 0xd0b0ff, count: 1, radius: 0.4, size: 0.3, life: 1, speed: 0.6 });
          if (this.hintOnce('aurojika_come')) this.hud.hint('灯りの光に引かれて、オーロジカが近づいてくる……', 3.5);
          return true;
        }
        return false;
      }
      case 'hole_hop': return this.kojoBehavior(wl, dt, d, running);
      case 'follower': return this.suberinBehavior(wl, dt, d, running);
      case 'sleeper': {
        // ヒョウマル：寝ているあいだは捕まえやすい。起こすと怒る。焼きいもを持っていると機嫌よく起きる
        if (wl.state === 'sleep') {
          const food = itemCount('yakiimo') > 0;
          if (food && d < 7 && !this.busyNow()) {
            wl.state = 'calm'; wl.calm = true; a.lockT = 0; if (wl.zz) { wl.zz.remove(); wl.zz = null; }
            a.model.play(a.model.has('wake') ? 'wake' : 'idle', { loop: false, force: true });
            this.alertMark(wl, '♪');
            if (this.hintOnce('hyoumaru_food')) this.hud.hint('焼きいものにおいで、ヒョウマルが起きてきた。<b>機嫌がよさそうだ</b>', 4);
            return true;
          }
          if (running && d < 7) {
            wl.state = 'angry'; wl.angry = true; a.lockT = 0; if (wl.zz) { wl.zz.remove(); wl.zz = null; }
            a.model.play(a.model.has('wake') ? 'wake' : 'idle', { loop: false, force: true });
            this.alertMark(wl, '！！'); audio.sfx('cry', { pitch: s.cry * 0.8 });
            if (this.hintOnce('hyoumaru_angry')) this.hud.hint('ヒョウマルを起こしてしまった！ 怒って氷の鎧をまとっている…（眠っている子には<b>そっと歩いて</b>近づこう）', 4.5);
            return true;
          }
          if (d < 9 && this.hintOnce('hyoumaru_sleep')) this.hud.hint('ヒョウマルが眠っている。眠ったまま戦いを始めると捕まえやすい', 4);
          return true;
        }
        if (wl.state === 'calm') { a.speedNow = 0; if (d < 12) a.faceTo(P.pos.x, P.pos.z); return true; }
        if (wl.state === 'angry') {
          if (d > 2.6) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 1.1, dt, this);
          if (d < 3.2 && this.partnerOk() && !this.busyNow() && !this.nearRest(P.pos.x, P.pos.z, 6)) this.startBattle([wl], this.trapStartFor(wl));
          return true;
        }
        return false;
      }
      case 'herd': {
        // モフモス：群れでゆっくり歩く（仲間はリーダーのそばへ）
        if (wl.herd) {
          const mates = this.wilds.filter((o) => o !== wl && !o.gone && o.herd === wl.herd && o.state !== 'battle');
          if (mates.length) {
            const cx = mates.reduce((t, o) => t + o.actor.pos.x, 0) / mates.length, cz = mates.reduce((t, o) => t + o.actor.pos.z, 0) / mates.length;
            const dc = Math.hypot(cx - a.pos.x, cz - a.pos.z);
            if (dc > 6 && wl.state !== 'flee') { a.move(cx - a.pos.x, cz - a.pos.z, a.walkSpeed * 0.7, dt, this); return true; }
          }
        }
        if (d < 10 && this.hintOnce('mofu')) this.hud.hint('モフモスの群れだ。おだやかだが、<b>1頭を攻撃すると全員で突進してくる</b>', 4.5);
        return false;
      }
      case 'back_pounce': {
        // ツララキバ：背後に回りこみ、背中を向けて立ち止まると跳びかかってくる
        const dusk = per === 'evening' || per === 'night';
        const toM = Math.atan2(a.pos.x - P.pos.x, a.pos.z - P.pos.z);
        const behind = Math.abs(angleDiff(P.yaw, toM)) > 2.1;
        if (wl.state === 'stalk') {
          const tx = P.pos.x - Math.sin(P.yaw) * 7, tz = P.pos.z - Math.cos(P.yaw) * 7;
          if (Math.hypot(tx - a.pos.x, tz - a.pos.z) > 0.8) a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed * (behind ? 0.9 : 1.4), dt, this);
          else { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); }
          if (behind && this.stillT > 1.4 && d < 9.5 && this.partnerOk() && !this.busyNow() && !this.nearRest(P.pos.x, P.pos.z, 6)) {
            this.alertMark(wl, '！');
            this.startBattle([wl], { ambush: true, pounce: true });
            return true;
          }
          if (d > 30 || !dusk) wl.state = 'wander';
          return true;
        }
        if (dusk && d < 22 && wl.state !== 'flee') {
          wl.state = 'stalk';
          if (this.hintOnce('pounce')) this.hud.hint('背後に気配……。<b>わざと背中を向けて立ち止まり</b>、跳びかかってきた瞬間に<b>回避</b>すると大きなすきができる', 5.5);
          return true;
        }
        return false;
      }
      case 'perch': return this.owlBehavior(wl, dt, d, running);
      case 'vanish': return this.shimoreiBehavior(wl, dt, d, running);
      case 'snowman': {
        if (wl.state === 'disguise') {
          a.speedNow = 0;
          if (running && d < 6) {
            this.undisguise(wl);
            wl.state = 'flee'; wl.t = 2.6; this.alertMark(wl);
            if (this.hintOnce('snowman_run')) this.hud.hint('雪だるまが逃げた！ 本物は<b>マフラーが風と逆に</b>揺れている。走らずに近づこう', 4.5);
            return false;
          }
          if (d < 10 && this.hintOnce('snowman')) this.hud.hint('雪だるまがたくさん……。<b>マフラーが風と逆に揺れている</b>1体が本物らしい', 4.5);
          return true;
        }
        // 逃げおわったら、近くの雪だるまにまた化ける
        if (wl.state === 'wander' && !wl.spot) {
          const free = this.snowDecoys.filter((sd) => !sd.used && Math.hypot(sd.x - a.pos.x, sd.z - a.pos.z) < 30);
          if (free.length && Math.random() < dt * 0.5) {
            const sd = pick(free);
            const dx = sd.x - a.pos.x, dz = sd.z - a.pos.z;
            if (Math.hypot(dx, dz) > 0.5) { a.move(dx, dz, a.walkSpeed, dt, this); return true; }
            this.disguise(wl, sd);
            return true;
          }
        }
        return false;
      }
      default: return false;
    }
  }
  // フブキコジョ：穴から穴へ。足あとをたどって、次の穴の前で待ち伏せ
  kojoBehavior(wl, dt, d, running) {
    const a = wl.actor, P = this.player, H = this.L.snowholes;
    if (wl.state === 'under') {
      a.obj.visible = false; wl.hidden = true; wl.noEngage = true;
      if (wl.t <= 0) {
        const h = H[wl.hole];
        a.obj.visible = true; wl.hidden = false; wl.noEngage = false;
        a.setPos(h[0] + 0.7, h[2] + 0.3, this);
        a.faceTo(P.pos.x, P.pos.z, true);
        this.fx.burst(new THREE.Vector3(h[0], h[1] + 0.2, h[2]), { color: 0xffffff, color2: 0xdfeefa, count: 14, speed: 2.4, up: 2.4, size: 0.35, life: 0.6 });
        wl.state = 'out'; wl.t = rand(4, 7);
        if (Math.hypot(P.pos.x - h[0], P.pos.z - h[2]) < 4.5) {
          wl.surprised = 2.6; this.alertMark(wl, '！？');
          if (this.hintOnce('kojo_got')) this.hud.hint('フブキコジョが目の前の穴から顔を出した！ <b>いまだ！</b>', 3.5);
        } else if (a.model.has('joy')) a.once('joy');
      }
      return true;
    }
    if (wl.state === 'run') {
      const h = H[wl.hole];
      const dx = h[0] - a.pos.x, dz = h[2] - a.pos.z, dd = Math.hypot(dx, dz);
      a.move(dx, dz, a.runSpeed * 1.5, dt, this);
      if (Math.random() < dt * 8) this.fx.burst(a.pos.clone().setY(a.pos.y + 0.1), { color: 0xffffff, count: 1, speed: 1, up: 0.8, size: 0.26, life: 0.4 });
      if (dd < 0.7) {
        wl.state = 'under'; wl.t = rand(8, 13);
        if (a.model.has('dig')) a.once('dig');
        this.fx.burst(new THREE.Vector3(h[0], h[1] + 0.2, h[2]), { color: 0xffffff, count: 12, speed: 2, up: 2, size: 0.32, life: 0.5 });
      }
      return true;
    }
    if (wl.surprised > 0) { wl.surprised -= dt; a.speedNow = 0; return true; }
    if ((running && d < 12) || d < 6) {
      const cand = H.map((h, i) => ({ i, d: Math.hypot(h[0] - a.pos.x, h[2] - a.pos.z), dp: Math.hypot(h[0] - P.pos.x, h[2] - P.pos.z) })).filter((c) => c.i !== wl.hole && c.d > 7 && c.d < 28 && c.dp > 8);
      this.alertMark(wl);
      if (cand.length) {
        wl.hole = pick(cand).i; wl.state = 'run';
        if (this.hintOnce('kojo')) this.hud.hint('フブキコジョは穴から穴へ逃げる。<b>足あとをたどって</b>、次の穴の前で待ち伏せしよう', 5);
      } else { wl.state = 'under'; wl.t = rand(10, 14); if (a.model.has('dig')) a.once('dig'); }
      return true;
    }
    a.speedNow = 0;
    if (Math.random() < dt * 0.4 && a.lockT <= 0) a.once('idle2');
    return true;
  }
  // スベリン：うしろをついてくる。群れから連れ出して捕まえる。急にふり返ると逃げる
  suberinBehavior(wl, dt, d, running) {
    const a = wl.actor, P = this.player;
    const mates = this.wilds.filter((o) => o !== wl && !o.gone && o.flock && o.flock === wl.flock && o.state !== 'battle');
    const lonely = !wl.flock || mates.every((o) => o.actor.dist(a) > 13);
    wl.noEngage = !lonely;
    if (wl.state === 'follow') {
      const idx = this.wilds.filter((o) => o.state === 'follow' && o.sp.id === wl.sp.id).indexOf(wl);
      const back = 2.3 + Math.max(0, idx) * 1.6;
      const tx = P.pos.x - Math.sin(P.yaw) * back, tz = P.pos.z - Math.cos(P.yaw) * back;
      const dx = tx - a.pos.x, dz = tz - a.pos.z, dd = Math.hypot(dx, dz);
      if (dd > 0.4) a.move(dx, dz, clamp(dd * 1.6, a.walkSpeed * 0.5, a.runSpeed), dt, this); else { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); }
      if (this.yawRate > 5.5 && d < 7) {
        wl.state = 'flee'; wl.t = 3; this.alertMark(wl);
        if (this.hintOnce('suberin_turn')) this.hud.hint('急にふり返ったので、スベリンがおどろいて逃げてしまった！ <b>ゆっくり</b>向きを変えよう', 4.5);
        return false;
      }
      if (running || d > 15) { wl.state = 'wander'; wl.t = rand(2, 4); return false; }
      if (lonely && wl.flock && this.hintOnce('suberin_lone')) this.hud.hint('スベリンが群れから離れた。<b>いまなら戦える！</b>', 3.5);
      return true;
    }
    if (!running && d < 7 && P.speedNow > 0.2 && wl.state !== 'flee') {
      wl.state = 'follow';
      if (this.hintOnce('suberin')) this.hud.hint('スベリンがうしろをついてくる！ ゆっくり歩いて、<b>群れから離れた所</b>まで連れていこう', 5);
      return true;
    }
    if (running && d < 9 && wl.state !== 'flee') { wl.state = 'flee'; wl.t = 2.6; this.alertMark(wl); return false; }
    return false;
  }
  // フブクロウ：ふだんは高い空。枝にとまっているときだけ届く（木の下の羽が目印）
  owlBehavior(wl, dt, d, running) {
    const a = wl.actor, P = this.player, Pp = this.L.perches;
    const p = Pp[wl.perch] || Pp[0];
    if (!p) return false;
    if (wl.state === 'fly') {
      wl.ang += dt * 0.35;
      const tx = p[0] + Math.cos(wl.ang) * 10, tz = p[2] + Math.sin(wl.ang) * 10;
      a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed * 1.3, dt, this);
      a.yOffset += (7 + Math.sin(engine.time + a.pos.x) * 0.5 - a.yOffset) * Math.min(1, dt * 1.5);
      if (d < 22 && this.hintOnce('owl')) this.hud.hint('雪の空をフクロウが飛んでいる。<b>枝にとまっている時</b>しか届かない。木の下の<b>羽</b>が目印', 5);
      if (wl.t <= 0) wl.state = 'land';
      return true;
    }
    if (wl.state === 'land') {
      const dx = p[0] - a.pos.x, dz = p[2] - a.pos.z, dd = Math.hypot(dx, dz);
      if (dd > 0.25) a.move(dx, dz, Math.min(a.walkSpeed * 1.5, dd / Math.max(dt, 0.001)), dt, this);
      const gy = this.groundAt(p[0], p[2]);
      a.yOffset += (p[1] - gy - a.yOffset) * Math.min(1, dt * 2.5);
      if (dd < 0.4 && Math.abs(a.yOffset - (p[1] - gy)) < 0.3) {
        wl.state = 'perched'; wl.t = rand(14, 22); wl.noEngage = false;
        a.setPos(p[0], p[2], this); a.face(p[3], true); a.speedNow = 0;
        if (a.model.has('perch')) a.model.play('perch', { loop: true, fade: 0.3, force: true });
        a.lockT = 1e9;
      }
      return true;
    }
    if (wl.state === 'perched') {
      a.speedNow = 0;
      const gy = this.groundAt(p[0], p[2]);
      a.yOffset = p[1] - gy;
      if ((running && d < 8) || wl.t <= 0) {
        a.lockT = 0; wl.state = 'fly'; wl.noEngage = true; wl.t = rand(10, 16);
        if (running && d < 8) this.alertMark(wl);
        const near = Pp.map((q, i) => ({ i, d: Math.hypot(q[0] - p[0], q[2] - p[2]) })).filter((c) => c.i !== wl.perch && c.d < 40);
        if (near.length) wl.perch = pick(near).i;
      }
      return true;
    }
    return false;
  }
  // シモレイ：見ると消える。背中を向けて歩くとついてくる。近くまで来たら振り向く
  shimoreiBehavior(wl, dt, d, running) {
    const a = wl.actor, P = this.player;
    a.yOffset = 0.35 + Math.sin(engine.time * 1.3 + a.pos.z) * 0.18;
    if (this.effWeather() !== 'blizzard' && d > 14) { this.despawn(wl); return true; }
    const cf = new THREE.Vector3(); this.camera.getWorldDirection(cf);
    const vx = a.pos.x - this.camera.position.x, vz = a.pos.z - this.camera.position.z, vl = Math.hypot(vx, vz) || 1;
    const look = (vx * cf.x + vz * cf.z) / vl;
    if (d < 4.6) {
      wl.noEngage = false; a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z);
      if (look > 0.9 && !wl.caughtT) { wl.caughtT = 3.0; this.alertMark(wl, '！？'); if (this.hintOnce('shimorei_got')) this.hud.hint('ふり向いたら、シモレイがすぐそこに！ <b>いまだ！</b>', 3.5); }
      if (wl.caughtT) { wl.caughtT -= dt; if (wl.caughtT <= 0) wl.caughtT = 0; }
      return true;
    }
    wl.noEngage = true;
    if (look > 0.94 && d < 20) {
      // 見つめられると消えて、うしろへまわる
      this.fx.burst(a.centerPos(), { color: 0xdff6ff, color2: 0xffffff, count: 16, speed: 2.5, up: 1.5, size: 0.35, life: 0.6, shape: 2 });
      const back = new THREE.Vector3(-cf.x, 0, -cf.z).normalize();
      const ang = rand(-0.8, 0.8);
      const bx = back.x * Math.cos(ang) - back.z * Math.sin(ang), bz = back.x * Math.sin(ang) + back.z * Math.cos(ang);
      a.setPos(P.pos.x + bx * rand(11, 15), P.pos.z + bz * rand(11, 15), this);
      if (this.hintOnce('shimorei')) this.hud.hint('シモレイは<b>見ると消えてしまう</b>。背中を向けて歩くとついてくる。立ち止まって横目で確かめ、近くに来たら振り向こう', 6);
      return true;
    }
    if (d < 28) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * (look < 0 ? 0.9 : 0.5), dt, this);
    return true;
  }

  // ---------------------------------------------------------------- 雪だるまのマフラー
  updateScarves() {
    const t = engine.time;
    const axisW = new THREE.Vector3(WIND.y, 0, -WIND.x);          // 風に直角な水平の軸（＋で風上へ、－で風下へ揺れる）
    const windK = S.world.weather === 'blizzard' ? 1.4 : S.world.weather === 'snow' ? 1.1 : 0.85;
    const P = this.player.pos;
    for (const sd of this.snowDecoys) {
      if (!sd.tail || !sd.g.visible || Math.hypot(sd.x - P.x, sd.z - P.z) > 45) continue;
      const ax = axisW.clone().applyAxisAngle(_up, -sd.g.rotation.y);
      sd.tail.quaternion.setFromAxisAngle(ax, (-0.5 + Math.sin(t * 3.1 + sd.ph) * 0.14) * windK);
    }
    // 本物（ユキダル）のマフラーは風と逆に揺れる
    for (const wl of this.wilds) {
      if (wl.gone || wl.sp.behavior !== 'snowman') continue;
      const bone = wl.scarfBone || (wl.scarfBone = wl.actor.model.root.getObjectByName('scarf'));
      if (!bone || !bone.parent) continue;
      const q = bone.quaternion;
      if (bone.userData.mine && q.equals(bone.userData.mine)) q.copy(bone.userData.base); else bone.userData.base = q.clone();
      const qp = new THREE.Quaternion(); bone.parent.getWorldQuaternion(qp);
      const ax = axisW.clone().applyQuaternion(qp.invert()).normalize();
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, (0.55 + Math.sin(t * 3.1) * 0.14) * windK));
      bone.userData.mine = q.clone();
    }
  }

  // ---------------------------------------------------------------- 吹雪と「ひえ」
  updateCold(rdt) {
    const P = this.player.pos;
    const w = this.effWeather();
    if (this.battle) return;
    if (this.warmAt(P.x, P.z)) {
      this.coldT = Math.max(0, this.coldT - rdt * 12);
      if (S.flags.chilled && this.coldT <= 0) {
        S.flags.chilled = false; save();
        audio.sfx('heal');
        this.hud.hint('篝火で温まって、魔獣たちの「ひえ」が治った！', 3.5);
        if (this.partner) this.fx.rise(this.partner.pos, { color: 0xffb040, count: 10, radius: 0.7 });
      }
    } else if (w === 'blizzard') {
      const fireMate = partyMons().some((m) => DB.species[m.species].element === 'fire');
      this.coldT += rdt * (fireMate ? 0.5 : 1);
      if (!S.flags.chilled && this.coldT > 32) {
        S.flags.chilled = true; save();
        audio.sfx('debuff');
        this.hud.hint('吹雪で魔獣たちが冷えてしまった（「ひえ」：戦いの始めにすばやさダウン）。<b>篝火</b>で温まるか、<b>焼きいも</b>を食べさせよう' + (fireMate ? '' : '。火の魔獣が仲間にいると冷えにくい'), 6);
      } else if (this.coldT > 12 && this.hintOnce('cold')) this.hud.hint('吹雪の中にいると、魔獣たちが少しずつ冷えていく……', 3.5);
    } else this.coldT = Math.max(0, this.coldT - rdt * 0.6);
    this.chillBadge.classList.toggle('on', !!S.flags.chilled);
  }
  allyStartFor() { return S.flags.chilled ? { status: 'chill', dur: 14, resist: ['fire'] } : null; }
  onFed(mon, r, id) {
    if (DB.items[id]?.warm && S.flags.chilled) {
      S.flags.chilled = false; this.coldT = 0; save();
      this.chillBadge.classList.remove('on');
      setTimeout(() => this.hud.toast('ほかほか！ 魔獣たちの「ひえ」が治った', 2.4), 1000);
    }
  }

  // ---------------------------------------------------------------- 凍った湖：すべる
  explore(dt, mv) {
    const P = this.player;
    if (this.battle || !this.onIce(P.pos.x, P.pos.z)) { this.slideV = null; return super.explore(dt, mv); }
    const V = (this.slideV ||= new THREE.Vector2(Math.sin(P.yaw) * P.speedNow, Math.cos(P.yaw) * P.speedNow));
    if (mv.mag > 0.01) {
      const dd = this.rig.toWorld(mv.x, mv.y);
      const acc = 5.0 * Math.min(1, mv.mag / 0.72);
      V.x += dd.x * acc * dt; V.y += dd.z * acc * dt;
      this._idleT = 0;
    } else this._idleT += dt;
    V.multiplyScalar(Math.exp(-dt * 0.55));
    const sp = V.length(), maxS = P.runSpeed * 1.15;
    if (sp > maxS) V.multiplyScalar(maxS / sp);
    if (sp > 0.08) {
      const bx = P.pos.x, bz = P.pos.z;
      P.move(V.x, V.y, Math.min(sp, maxS), dt, this);
      const moved = Math.hypot(P.pos.x - bx, P.pos.z - bz);
      if (moved < sp * dt * 0.4) V.multiplyScalar(0.3);
      this._slideFx = (this._slideFx || 0) - dt;
      if (this._slideFx <= 0 && sp > 1.6) { this._slideFx = 0.12; this.fx.burst(P.pos.clone().setY(P.pos.y + 0.05), { color: 0xeaf6ff, count: 2, speed: 1.2, up: 0.6, size: 0.22, life: 0.4 }); }
    } else P.speedNow = 0;
    this.playerRunning = false;
    if (this.hintOnce('ice')) this.hud.hint('凍った湖の上は<b>つるつるすべる</b>！ 止まるまで少しかかる', 4);
  }

  // ---------------------------------------------------------------- 戦闘まわり
  /** 吹雪は氷の技が強く火の技が弱い。雪の日も氷が少し強い */
  elemBoost(elem) {
    const w = this.effWeather();
    if (w === 'blizzard') return elem === 'ice' ? 1.15 : elem === 'fire' ? 0.9 : 1;
    if (w === 'snow') return elem === 'ice' ? 1.05 : 1;
    return 1;
  }
  /** オーロラの夜は回復技が少し強い */
  healBoost(f) {
    if (!this.auroraOn()) return 1;
    const now = performance.now();
    if (!this._auroraWordT || now - this._auroraWordT > 1500) { this._auroraWordT = now; this.fx.number(f.actor.headPos().setY(f.actor.headPos().y + 0.4), 'オーロラの力！', 'word'); }
    return 1.2;
  }
  /** ツララキバの跳びかかりをよけたら、大きなすき */
  onAllyDodge(b, f) {
    if (!b.pounceUntil || performance.now() > b.pounceUntil) return;
    const e = b.enemies.find((x) => x.alive && x.sp.id === 'tsurarakiba');
    if (!e) return;
    b.pounceUntil = 0;
    e.status.stun = 3.2; e.state = 'stun'; e.act = null; e.flags.exposed = 3.2;
    e.actor.once('hit', { hold: 2.8 });
    this.fx.number(e.actor.headPos().setY(e.actor.headPos().y + 0.5), '大きなすき！', 'word');
    audio.sfx('crit');
    if (this.hintOnce('pounce_ok')) this.hud.hint('跳びかかりをよけた！ <b>いまはダメージが1.5倍</b>', 3.5);
  }
  nearSpring() { return false; }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { if (wl.spot) this.undisguise(wl); wl.gone = true; this.wilds = this.wilds.filter((x) => x !== wl); this.actors = this.actors.filter((a) => a !== wl.actor); }
    refreshQuest(this);
    if (!S.flags.w4clear && worldCleared(4)) {
      S.flags.w4clear = true;
      addItem('lantern_w4', 5);
      addTitle('雪原の追跡者');
      save();
      setTimeout(() => this.hud.hint('ニヴェの雪原の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>オーロラランタン</b>を5つもらった（称号「雪原の追跡者」）', 6), 3200);
    }
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    const need = this.W.doorSpecies || 5;
    if (this.w4Caught() >= need && !S.flags.hints.w4gate) {
      S.flags.hints.w4gate = true;
      setTimeout(() => this.hud.hint(this.firesN() >= 3 ? `${need}種類そろった！ <b>白銀の神殿の扉</b>が開くはず…` : `世界4の魔獣を${need}種類倒した！ あとは<b>尾根の篝火</b>（${this.firesN()}/3）`, 5), 2500);
    }
  }

  weatherHint(w) {
    const msgs = { sunny: '空気がきらきら光る（ダイヤモンドダスト）。新雪の足あとがよく見える。', snow: 'しんしんと雪が降ってきた。雪だるまの中に、何かがまぎれているかも…', blizzard: '吹雪だ！ 前がよく見えない。長くいると魔獣たちが冷えてしまう。<b>篝火</b>で温まろう' };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4);
  }
  updateAmbient(rdt) {
    this.ambT -= rdt;
    if (this.ambT > 0) return;
    this.ambT = 0.18;
    const P = this.player.pos;
    // ダイヤモンドダスト（晴れた朝と昼）
    const per = periodOf(S.world.hour);
    if (S.world.weather === 'sunny' && (per === 'morning' || per === 'day') && Math.random() < 0.7) {
      const a = Math.random() * 6.28, r = rand(2, 12);
      this.fx.rise(new THREE.Vector3(P.x + Math.cos(a) * r, P.y + rand(0.5, 3), P.z + Math.sin(a) * r), { color: 0xffffff, count: 1, radius: 0.2, size: 0.18, life: 1.6, speed: 0.3 });
    }
    // 篝火の火の粉
    this.pts.fires.forEach((f, i) => {
      if (!S.flags.w4fires[i] || Math.hypot(P.x - f[0], P.z - f[2]) > 40) return;
      this.fx.rise(new THREE.Vector3(f[0] + rand(-0.3, 0.3), f[1] + 1.2, f[2] + rand(-0.3, 0.3)), { color: Math.random() < 0.5 ? 0xffb040 : 0xffe080, count: 1, radius: 0.2, size: 0.25, life: 1.0, speed: 1.6 });
    });
  }

  // ---------------------------------------------------------------- ボス：白銀の狼王シルヴァロウ
  async spawnBoss() {
    const lv = this.W.bossLv || 30;
    const mon = createMonster('silvarou', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.silvarou.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.boss = { actor: a, mon };
    a.model.root.traverse((o) => { if (o.isMesh && o.name === 'silvarou_throat_glow') this.throatMesh = o; });
    this.bossCol = this.colliders.addDyn(this.bossPos.x, this.bossPos.z, 2.6, 'boss');
    this.bossZz = this.fx.mark(() => a.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
  }
  async bossIntro() {
    if (this.bossState !== 'sleep') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。篝火で休んでから来よう', 3.5);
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
    const fwd = new THREE.Vector3(Math.sin(A.yaw), 0, Math.cos(A.yaw));
    const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let t = 0, cut = 1;
    this.cineUpdate = (dt) => {
      t += dt;
      const cam = this.camera;
      if (cut === 1) {
        // 静かな神殿：雪がひらひらと舞いおりる
        const k = Math.min(1, t / 2.6);
        cam.position.set(C.x + fwd.x * (15 - k * 4) + side.x * 3, C.y + 3.6 - k * 1.2, C.z + fwd.z * (15 - k * 4) + side.z * 3);
        cam.lookAt(C.x, C.y + 0.8, C.z);
        if (Math.random() < 0.35) this.fx.burst(new THREE.Vector3(C.x + rand(-7, 7), C.y + 8, C.z + rand(-7, 7)), { color: 0xffffff, count: 3, speed: 0.3, up: -1.2, size: 0.25, life: 2.2, gravity: 0.6 });
      } else if (cut === 2) {
        cam.position.set(C.x + fwd.x * 4.4 + side.x * 0.5, C.y + 1.5, C.z + fwd.z * 4.4 + side.z * 0.5);
        cam.lookAt(C.x + fwd.x * 1.4, C.y + 1.0, C.z + fwd.z * 1.4);
      } else if (cut === 3) {
        cam.position.set(C.x + fwd.x * 11 - side.x * 4, C.y + 1.4, C.z + fwd.z * 11 - side.z * 4);
        cam.lookAt(C.x, C.y + 2.0, C.z);
      } else {
        const a = A.yaw + t * 0.4;
        cam.position.set(C.x + Math.sin(a) * 14, C.y + 4.2, C.z + Math.cos(a) * 14);
        cam.lookAt(C.x, C.y + 1.6, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('wind');
    await W(2600);
    if (!skip.on) {
      // のどの結晶がかすかに光る
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      if (this.throatMesh) this.throatMesh.scale.setScalar(1.3);
      for (let i = 0; i < 3; i++) setTimeout(() => { audio.sfx('weak', { pitch: 0.8 + i * 0.15 }); this.fx.burst(A.headPos(), { color: 0x9ff0d8, count: 8, speed: 1.2, up: 0.6, size: 0.3, life: 0.6 }); }, 250 + i * 420);
      await W(1800);
    }
    if (!skip.on) {
      // 起きあがって、天に遠吠え
      cut = 3; t = 0;
      if (this.throatMesh) this.throatMesh.scale.setScalar(1);
      A.model.play('wake', { loop: false, force: true });
      this.fx.burst(A.pos.clone().setY(A.pos.y + 0.5), { color: 0xffffff, color2: 0xdfeefa, count: 50, speed: 7, up: 5, size: 0.6, life: 1.2 });
      await W(900);
      if (A.model.has('howl')) A.model.play('howl', { loop: false, force: true });
      audio.sfx('roar', { pitch: 1.15 }); engine.shake(0.5, 1.2);
      this.fx.burst(A.headPos(), { color: 0x9ff0d8, color2: 0xd0b0ff, count: 60, speed: 6, up: 6, size: 0.5, life: 1.4, gravity: -1, shape: 2 });
      await W(1500);
    }
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    audio.bgm('boss4');
    banner('白銀の狼王', 'シルヴァロウ', 2.4);
    await W(2200);
    window.removeEventListener('pointerdown', onTap);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.bossState = 'battle';
    this.startBossBattle();
  }
  async startBossBattle() {
    const A = this.boss.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    this.bossCol.on = false;
    const T = this.L.temple;
    const center = new THREE.Vector3(T.center[0], 0, T.center[1]);
    const b = new Battle(this, { kind: 'boss', center, radius: T.arenaR, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, bgm: 'boss4', allyStart: this.allyStartFor(), onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    const e = this.pts.doorIn;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos((e[0] * 2 + A.pos.x) / 3, (e[2] * 2 + A.pos.z) / 3, this);
    this.bossFrozen = false; this.bossStops = 0; this.pillarsOn = false;
    this.prevWeather = null;
    await b.start();
    this.hud.hint('爪と氷のとげに注意！ <b>のどの結晶が光ったら、3回攻撃</b>して遠吠えを止めよう。<b>火の技</b>がよく効く', 4.8);
  }
  onBossPhase2() {
    // 吹雪とオーロラの柱
    this.prevWeather = S.world.weather;
    this.sky.setWeather('blizzard');
    this.pillarsOn = true;
    for (const m of this.pillarMeshes) if (m) { m.visible = true; m.scale.set(1, 0.01, 1); }
    const t0 = performance.now();
    const grow = () => { const k = Math.min(1, (performance.now() - t0) / 900); for (const m of this.pillarMeshes) if (m) m.scale.set(1, Math.max(0.01, k), 1); if (k < 1 && this.pillarsOn) requestAnimationFrame(grow); };
    grow();
    audio.sfx('weak', { pitch: 0.7 });
  }
  /** いまのオーロラの柱の中心（神殿の中心のまわりを回る） */
  pillarCenters() {
    const T = this.L.temple, th = this.pillarPivot.rotation.y;
    return this.pts.pillars.map((p) => new THREE.Vector3(p[0] - T.center[0], 0, p[2] - T.center[1]).applyAxisAngle(_up, th).add(new THREE.Vector3(T.center[0], 0, T.center[1])));
  }
  inPillar(pos) { return this.pillarsOn && this.pillarCenters().some((c) => Math.hypot(pos.x - c.x, pos.z - c.z) < 1.55); }
  /** 遠吠えは、オーロラの柱の中にいれば防げる */
  dmgHook(b, att, def, dmg, elem, act) {
    if (act && act.id === 'kyokkounotooboe' && def.side === 'ally' && this.inPillar(def.pos)) return -1;
    return dmg;
  }
  onWeakPoint(b, f, on) {
    if (this.throatMesh) this.throatMesh.scale.setScalar(on ? 1.5 : 1);
    for (const m of f.actor.model.mats) { m.userData.u.uRim.value = on ? 0.9 : 0.32; m.userData.u.uRimColor.value.set(on ? '#9ff0d8' : '#ffffff'); }
  }
  onWeakStop() { this.bossStops = (this.bossStops || 0) + 1; S.flags.w4stops = (S.flags.w4stops || 0) + 1; }

  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onWeakPoint(battle, f, false);
    this.pillarsOn = false;
    for (const m of this.pillarMeshes) if (m) m.visible = false;
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.8 });
    await wait(900);
    bigWord('白銀の狼王が雪に伏した！');
    const firstWin = !bossBeaten(4);
    (S.flags.bossWorld ||= {})[4] = true;
    S.flags.multiBoard4 = true;
    battle.giveRewards();
    const titles = [];
    if (addTitle('白銀を越えた者')) titles.push('白銀を越えた者');
    if (!this.bossFrozen && addTitle('凍らぬ心')) titles.push('凍らぬ心');
    if ((S.flags.w4stops || 0) >= 3 && addTitle('遠吠えを止めた者')) titles.push('遠吠えを止めた者');
    save();
    await wait(1800);
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk(['神殿の奥で、凍っていた鐘が鳴りひびいた。', '──街の世界5のワープ装置の封印がとけた！（世界5「マーレの群島」へ行けるようになった）', '──街の掲示板に「氷河の谷」のうわさが張り出された！（2〜4人で挑むマルチボス）']);
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '弱った狼王が、じっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.boss4Caught = true; res.mon.appearance.scale = 0.5; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['シルヴァロウは吹雪の中へかけ去り、神殿の奥へと姿を消した……。', '（また神殿に来れば、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0x9ff0d8, count: 40, radius: 2.4 });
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
    audio.bgm(this.fieldBgm());
    this.pillarsOn = false;
    for (const m of this.pillarMeshes) if (m) m.visible = false;
    this.pillarPivot.rotation.y = 0;
    if (this.prevWeather) { this.sky.setWeather(this.effWeather()); this.prevWeather = null; }
    const sleepAgain = () => {
      const A = this.boss.actor;
      A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
      A.model.play('sleep', { fade: 0.3, force: true }); A.lockT = 1e9;
      for (const m of A.model.mats) { m.userData.u.uRim.value = 0.32; m.userData.u.uRimColor.value.set('#ffffff'); }
      if (this.throatMesh) this.throatMesh.scale.setScalar(1);
      this.bossCol.on = true; this.bossState = 'sleep';
      if (this.bossZz) this.bossZz.remove();
      this.bossZz = this.fx.mark(() => A.headPos(), 'Zz', 'zz');
    };
    if (res === 'flee' && this.boss) {
      sleepAgain();
      const e = this.pts.doorFront;
      this.player.setPos(e[0], e[2], this);
      this.partner && this.partner.setPos(e[0] + 1, e[2], this);
    }
    if (res === 'lose') {
      if (this.boss) sleepAgain(); else this.bossState = 'none';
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
    const r = await this.hud.talk([{ who: '', text: '白銀の狼王に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して神殿の中から）', '休み場へもどる'] }]);
    await engine.fade(true);
    if (!this.scene) return;
    if (r !== 0 || !this.boss) { await this.wakeAtRest(origActive); return; }
    for (const m of partyMons()) healFull(m);
    if (S.flags.chilled) { S.flags.chilled = false; this.coldT = 0; }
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
    A.model.play('wake', { loop: false, force: true });
    audio.bgm('boss4');
    audio.sfx('roar', { pitch: 1.1 });
    banner('もう一度', '白銀の狼王シルヴァロウ', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- 地図
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#e4eef6' });
    this.makeMinimap((g, P, s, hasTop) => {
      const ring = (p, col, r) => { g.strokeStyle = col; g.beginPath(); g.arc(...P(p[0], p[2]), r * s, 0, Math.PI * 2); g.stroke(); };
      if (hasTop) {
        g.lineWidth = 0.9 * s;
        ring(L.points.warp, '#7fd3f2', 3.4);
        ring(L.points.door, '#7fd3f2', 3.0);
        return;
      }
      g.fillStyle = '#eef4fa'; g.fillRect(0, 0, 512, 512);
      g.strokeStyle = '#c4d0dc'; g.lineWidth = 4 * s; g.lineJoin = 'round'; g.beginPath();
      L.route.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.fillStyle = '#bfe0f2'; g.beginPath(); g.ellipse(...P(L.lake.center[0], L.lake.center[1]), L.lake.rx * s, L.lake.rz * s, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#d6e2ee'; g.beginPath(); g.arc(...P(L.temple.center[0], L.temple.center[1]), L.temple.r * s, 0, Math.PI * 2); g.fill();
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      if (this.effWeather() === 'blizzard') return [];          // 吹雪で地図が見えない
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: r.always || regs.includes(r.id) ? '#ffb86a' : '#8a8a80', r: 2.6 }));
      this.pts.fires.forEach((f, i) => d.push({ x: f[0], z: f[2], c: S.flags.w4fires[i] ? '#ff8a3a' : '#9aa8b8', r: 2.4 }));
      this.pts.woods.forEach((w, i) => { if (!S.flags.w4woods[i]) d.push({ x: w[0], z: w[2], c: '#c08a50', r: 2.2 }); });
      for (const w of this.wilds) if (!w.gone && !w.hidden && w.state !== 'disguise' && w.actor.dist(this.player) < 40) d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      return d;
    };
  }
  /** 小さな地図に風の矢印（風下を指す） */
  updateMinimap() {
    super.updateMinimap();
    if (!this.miniView) return;
    const g = this.miniView.getContext('2d');
    const th = this.miniRot || 0;   // 地図と同じだけ回す
    const wx = WIND.x * Math.cos(th) - WIND.y * Math.sin(th), wz = WIND.x * Math.sin(th) + WIND.y * Math.cos(th);
    // 右下（東と南のあいだ）に出す。方位の文字（半径64）と重ならないように
    g.save(); g.translate(116, 110); g.rotate(Math.atan2(wz, wx));
    g.fillStyle = 'rgba(255,255,255,.95)'; g.strokeStyle = '#24506e'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(-11, -3); g.lineTo(3, -3); g.lineTo(3, -8); g.lineTo(13, 0); g.lineTo(3, 8); g.lineTo(3, 3); g.lineTo(-11, 3); g.closePath(); g.fill(); g.stroke();
    g.restore();
    g.font = 'bold 15px sans-serif'; g.textAlign = 'center'; g.lineWidth = 3; g.strokeStyle = 'rgba(20,40,60,.85)'; g.fillStyle = '#fff';
    g.strokeText('風', 116, 134); g.fillText('風', 116, 134);
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle && !this.busyNow()) this.stillT += rdt; else this.stillT = 0;
    // 向きの変わる速さ（スベリンは急にふり返ると逃げる）
    const dy = Math.abs(angleDiff(P.yaw, this.lastYaw)) / Math.max(rdt, 0.001);
    this.yawRate += (dy - this.yawRate) * Math.min(1, rdt * 10);
    this.lastYaw = P.yaw;
    if (!this.battle && !this.cinema) {
      for (const wl of [...this.wilds]) {
        if (wl.gone) continue;
        this.updateWild(wl, dt);
        if (!wl.gone) this.stepPrints(wl);
        if (!wl.gone && wl.actor.dist(P) > 95) this.despawn(wl);
      }
      this.spawnT -= rdt;
      if (this.spawnT <= 0) {
        this.spawnT = this.wilds.length < 6 ? 0.6 : 2.5;
        if (this.wilds.length < DB.bal.wildMax) this.spawnWild();
      }
      this.checkRests();
      if (!S.flags.w4door && this.doorReady()) {
        const f = this.pts.doorFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 12) this.openDoor();
      }
      if (this.boss && this.bossState === 'sleep' && S.flags.w4door && P.dist(this.boss.actor) < 15) this.bossIntro();
    }
    // ボス戦：一度でも「こおり」になったか（称号「凍らぬ心」）・オーロラの柱が回る
    if (this.battle && this.bossState === 'battle') {
      for (const a of this.battle.allies) if (a.hasStatus('freeze')) this.bossFrozen = true;
      if (this.pillarsOn) this.pillarPivot.rotation.y += dt * 0.16;
    }
    this.updateCold(rdt);
    this.updateScarves();
    this.prints.setGlow(currentLantern().id === 'lantern_w4' && itemCount('lantern_w4') > 0);
    this.prints.update(rdt);
    this.fieldTick(dt);
    this.updateAmbient(rdt);
    const per = periodOf(S.world.hour);
    if (per !== this.lastPeriod) {
      this.lastPeriod = per;
      if (per === 'night') S.world.aurora = Math.random() < 0.4; else S.world.aurora = null;
      if (!this.battle && this.bossState !== 'battle' && this.bossState !== 'intro') audio.bgm(this.fieldBgm());
      if (per === 'night' && this.auroraOn() && this.hintOnce('aurora')) this.hud.hint('空いっぱいに<b>オーロラ</b>が広がった！ 氷の角の子鹿が姿を見せるかも…', 5);
    }
    const eff = this.effWeather();
    if (eff !== this.lastEff) {
      if (eff === 'blizzard' && S.world.weather === 'snow' && this.hintOnce('ridge')) this.hud.hint('尾根の上は<b>吹雪</b>だ！ 篝火から篝火へ、温まりながら進もう', 4.5);
      this.lastEff = eff;
    }
    this.hud.mini.classList.toggle('blizzard', eff === 'blizzard');
    this.sky.setTime(S.world.hour);
    if (!this.prevWeather) this.sky.setWeather(eff);
    this.sky.auroraTarget = this.auroraOn() ? 1 : 0;
    this.sky.update(dt, engine.time, this.player.pos);
    this.props.update(this.camera.position, this.player.pos);
    const dim = 0.8 + this.sky.night * 0.45;
    if (this.props.mats.glow.userData.u.uDim) this.props.mats.glow.userData.u.uDim.value = dim;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = dim;
    this.iceMat.uniforms.uT.value = engine.time;
    this.iceMat.uniforms.uNight.value = this.sky.night;
    this.iceMat.uniforms.uSky.value.copy(this.sky.u.uHor.value);
    this.wind = this.sky.windK;
  }

  async exit() {
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); }
    this.clearTraps();
    if (this.bossZz) this.bossZz.remove();
    this.hud.mini.classList.remove('blizzard');
    if (this.prints) this.prints.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
