// 世界8「ネザリアの魔界」：境界の門・鎖の吊り橋・紫炎の荒野と毒の沼・古竜の墓場・逆さの城下町・嘆きの尖塔・鎖の大橋・魔竜王の玉座
// 大地を裂く谷へは落ちない（谷のふちで止まる。橋の上だけ渡れる）。急な岩山やがけは登れない・下りられない。
// 「穢れ」：黒い霧のたまりの中・毒の沼・天気「黒い霧」の日に少しずつたまる。たまるほど魔獣たちの体力の上限がけずられ、
//   半分をこえると戦いの始めが「のろい」。浄火台（休み場）にふれるか、右の「浄火」ボタンで清める（浄火ランタンを選んでいると強い）。
//   浄火は近くの黒い霧も晴らし、霧にひそむユメクイが姿を現す。
// 天気：静寂・黒い霧（穢れ）・紫炎の雨（火の技が強い）・赤い月（夜だけ。魔獣が強く、色ちがいが出やすい）。
// 3つの「鎖の封印」を守る番人を倒すか捕まえて「封印の鍵」を手に入れ、封印を解く。世界8の魔獣5種＋封印3つで、鎖の大橋の門が開く。
// ボス：鎖の魔竜王ネザリオン（3段階：鎖がはじけて空へ・7体のボスの影・終焉の黒炎）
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
import { DB, WORLDS, worldSpecies, modelUrl } from '../game/data.js';
import { S, partyMons, save, itemCount, addItem, useItem, restList, worldCleared, totalLanterns, setActive, addTitle, bossBeaten, activeMon, currentLantern } from '../game/state.js';
import { createMonster, healFull, curHp, maxHp } from '../game/monster.js';
import { refreshQuest, KANJI_NUM } from '../game/story.js';
import { bigWord, banner, flashScreen } from '../ui/hud.js';
import { rand, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';

// 版7.6：ラスボスの「蝕の門」（嘆きの尖塔の台・高さ6。鎖の大橋への道の南。正面は北東＝道と浄火台から見える向き）
const FGATE = { x: -1.5, z: -53.5, yaw: 2.36 };

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world8/layout.json', { cache: 'no-cache' }).then((r) => r.json()));
const STEEP = 1.3;            // これより急な上り坂は登れない（岩山・尖塔のがけ）
const DROP = 2.4;             // これより急な下り（がけ）は下りられない
const PROBE = 0.6;            // 坂の急さを調べる長さ（1歩ぶん先の地面と比べる）
const CHASM_W = 10.5;         // 谷の中心からこの距離までは谷（橋の上だけ歩ける）
const KEG_FOG = 1 / 36;       // 黒い霧のたまりの中：36秒でいっぱい
const KEG_AIR = 1 / 150;      // 天気「黒い霧」：外にいるだけで少しずつ
const PURE = { cd: 30, r: 9, reveal: 16 };           // 浄火（ふつう）
const PURE_W8 = { cd: 12, r: 15, reveal: 24 };       // 浄火ランタンを選んでいるとき
const SHADOW_IDS = ['verdarion', 'calderos', 'scorlex', 'silvarou', 'marenadia', 'glowvarm', 'stratos'];
const GUARDS = [
  { sp: 'gougyu', name: 'ゴウギュウの長', lv: -2, place: '紫炎の荒野' },
  { sp: 'ayatsuri', name: 'アヤツリの座長', lv: -1, place: '逆さの城下町' },
  { sp: 'yamikiba', name: 'ヤミキバの騎士団長', lv: 0, place: '嘆きの尖塔' },
];
const FOODS = ['kuromitsupie', 'honetsukiniku', 'ganencandy'];
const SPOT_KINDS = ['pot_watch', 'sentinel', 'gaze', 'stage_dance'];
const bridgeH = (B, t) => B.h0 + (B.h1 - B.h0) * t - B.sag * Math.sin(Math.PI * t);
function prepBridge(B) {
  const dx = B.b[0] - B.a[0], dz = B.b[1] - B.a[1], len = Math.hypot(dx, dz) || 1;
  return { ...B, ux: dx / len, uz: dz / len, len };
}
function segD(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / L2));
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}
const NOISE_GLSL = /* glsl */`
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.07 + 3.1; a *= 0.5; } return v; }`;

export class AbyssScene extends FieldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 8;
    this.W = WORLDS[8];
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 15;
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 70, fogFar: 260, palette: 'abyss', rain: false, leaves: false, fireflies: false, violet: true });
    const [wg, pg8, pg1] = await Promise.all([loadGLB('assets/models/env/world8.glb'), loadGLB('assets/models/env/props8.glb'), loadGLB('assets/models/env/props.glb')]);
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.fogU = { uT: { value: 0 }, uHole: { value: new THREE.Vector3(0, 0, 0) }, uA: { value: 1 }, uCol: { value: new THREE.Color('#1c0a28') }, uCol2: { value: new THREE.Color('#6e34a8') } };
    this.fogMats = []; this.sealParts = [[], [], []]; this.lockGlows = []; this.doorMeshes = [];
    const fogMeshes = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      let m;
      if ((m = /^w8_fog(\d)_nol$/.exec(n))) fogMeshes.push([+m[1] - 1, o]);
      else if (n === 'w8_swamp_nol') { o.material = this.makeSwampMaterial(); this.swampMesh = o; }
      else if ((m = /^w8_seal(\d)_(glow|chain)/.exec(n))) this.sealParts[+m[1] - 1].push(o);
      else if ((m = /^w8_lock(\d)_glow$/.exec(n))) this.lockGlows[+m[1] - 1] = o;
      else if (/^w8_gatedoor/.test(n)) this.doorMeshes.push(o);
    });
    for (const [i, o] of fogMeshes) this.makeFog(i, o);
    this.ground = new Heightfield(L);
    this.water = new Water({});
    // 予告の円・輪は、橋の上なら橋の高さに出す
    this.fx.surfaceAt = (x, z) => this.groundAt(x, z);
    this.bridges = L.bridges.map(prepBridge);
    this.stage = this.prepStage(L.stage);
    this.swamp = { t: rand(6, 12), dry: false, k: 0 };
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.groundAt(r.pos[0], r.pos[2]) }));
    const all = { scene: { traverse: (fn) => { pg8.scene.traverse(fn); pg1.scene.traverse(fn); } } };
    this.props = new PropField(all, L.instances, { chunk: 26, nearSmall: 46, far: 250, outlineDist: 62 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    this.pts = L.points;
    const P3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P3(L.points.warp);
    this.bossPos = P3(L.points.boss);
    const F = S.flags;
    F.w8seals ||= [0, 0, 0];
    F.w8keys ||= [0, 0, 0];
    F.kegare ||= 0;
    if (!F.w8door) this.doorLine = this.colliders.addLine(L.doorLine[0], L.doorLine[1], 0.7, 'door');
    this.setDoorOpen(!!F.w8door);
    this.refreshSeals();
    // 「穢れ」の札と、画面のふちの紫のもや
    this.kegBadge = document.createElement('div');
    this.kegBadge.className = 'kegarebadge';
    this.kegBadge.innerHTML = '<span>穢れ</span><i><b></b></i>';
    this.hud.plate.appendChild(this.kegBadge);
    const ui = document.getElementById('ui');
    this.kegVig = document.createElement('div');
    this.kegVig.className = 'kegarevig pass';   // 画面いっぱいなので指を通す（pass。ui.css の #ui > .kegarevig も）
    ui.insertBefore(this.kegVig, ui.firstChild);
    this.makePureButton();
    this.miniBg = '#2a1e34';
    // 出る場所（休み場から始めることもできる）
    let sp = L.points.spawn, rot = L.points.spawnRot;
    const startRest = params.from === 'rest' && this.rests.find((r) => r.id === params.rest);
    if (startRest) { sp = startRest.spawn; rot = startRest.rot || 0; }
    // 版7.6：ラスボスの「蝕の神殿」からもどったときは、蝕の門の前に出る
    const fromFinale = params.from === 'finale';
    if (fromFinale) { const fx = Math.sin(FGATE.yaw), fz = Math.cos(FGATE.yaw); sp = [FGATE.x + fx * 3.4, 0, FGATE.z + fz * 3.4]; rot = FGATE.yaw; }
    this.player.setPos(sp[0], sp[2], this);
    this.player.face(rot, true);
    this.placePartner();
    this.rig.yaw = rot + Math.PI; this.rig.snap(this.player.pos);
    // 野生の魔獣
    this.wilds = [];
    this.spawnT = 0.5;
    this.wary = new Map();
    this.usedPots = new Set(); this.usedPosts = new Set(); this.usedPerches = new Set(); this.usedSpots = new Set();
    this.guards = [null, null, null];
    this.shades = [];
    this.trail = [];
    this.stillT = 0; this.ambT = 0; this.uiT = 0; this.capT = 0; this.guardT = 2;
    this.pureCd = 0; this.pureCdMax = 0; this.hole = null;
    this.burnT = 0; this.poisonT = 0; this.stoneT = 0;
    this.knock = null;
    this.netherDark = false;
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    if (S.world.weather === 'bloodmoon' && this.lastPeriod !== 'night') this.rollWeather();
    this.bgmNow = this.pickBgm();
    audio.bgm(this.bgmNow);
    this.onWeather = (w) => this.weatherHint(w);
    this.bossState = 'none';
    this.spawnBoss();   // 版7.6：捕まえたあとも、また出てくる（再挑戦できる）
    this.spawnGuardians();
    this.setupFinaleGate();
    refreshQuest(this);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0xc8a0ff, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (fromFinale) { this.fx.pillar(this.player.pos.clone(), { color: 0xc8a0ff, height: 7, radius: 1.6, life: 1.4 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xffe0a0, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => this.areaBanner(), 900);
    if (!F.w8intro) setTimeout(() => this.introTalk(), 2600);
    // 版7.6：前の版で魔竜王をたおした人にも、蝕の門が開いたことを1回だけ知らせる
    else if (bossBeaten(8) && !F.finaleNotice && !fromFinale) setTimeout(() => {
      if (!this.scene || this.battle || this.cinema) return;
      F.finaleNotice = true; save();
      this.hud.talk(['──嘆きの尖塔の台に、黒い太陽の形をした「蝕の門」が開いている……！', '（ラスボスとの戦い。地図の「蝕の門」から、ひとっとびで行ける）']);
    }, 3400);
  }

  areaBanner() { banner('世界8', 'ネザリアの魔界', 2.6); }
  fieldBgm() { return this.pickBgm(); }
  pickBgm() { return S.world.weather === 'bloodmoon' ? 'abyss_blood' : periodOf(S.world.hour) === 'night' ? 'abyss_night' : 'abyss_day'; }
  /** 赤い月は夜だけ */
  weatherTable(per) { return [{ w: 5, v: 'calm' }, { w: 2.4, v: 'miasma' }, { w: 1.5, v: 'ember' }, { w: per === 'night' ? 1.1 : 0, v: 'bloodmoon' }]; }
  hintOnce(k) { if (S.flags.hints['w8_' + k]) return false; S.flags.hints['w8_' + k] = true; return true; }
  busyNow() { return !!(this.cinema || this.menuOpen || this.hud.talking); }

  async introTalk() {
    if (this.battle || this.cinema || S.flags.w8intro) return;
    S.flags.w8intro = true; save();
    await this.hud.talk([
      '紫の空に、大きな月がかかっている。足もとの大地は、底の見えない谷で引き裂かれていた。',
      'ここは世界8「ネザリアの魔界」。はるか昔、魔竜王が封じられた地。谷の向こうへは、鎖の吊り橋で渡れる。',
      '黒い霧のたまりに入ると「穢れ」がたまり、魔獣たちの体力がけずられていく。浄火台にふれるか、右の「浄火」ボタンで清めよう。',
      `魔竜王の玉座へは、嘆きの尖塔の西の「鎖の大橋」から。世界8の魔獣を${this.W.doorSpecies || 5}種類倒して、3つの「鎖の封印」を解こう。封印の鍵は、番人の魔獣が持っている。`,
    ]);
    this.nextGoal();
    refreshQuest(this);
  }

  // ---------------------------------------------------------------- 黒い霧のたまり・毒の沼の材質
  makeFog(i, o) {
    const f = this.L.fogs[i];
    if (!f) return;
    // 同じ円盤を少しずつ高くして3枚かさね、霧の厚みを出す
    for (const [dy, lay] of [[0, 0], [0.6, 1], [1.35, 2]]) {
      const mat = this.fogMaterial(f, lay);
      let m = o;
      if (lay === 0) o.material = mat;
      else {
        m = new THREE.Mesh(o.geometry, mat);
        m.position.copy(o.position); m.position.y += dy; m.quaternion.copy(o.quaternion); m.scale.copy(o.scale);
        o.parent.add(m);
      }
      m.renderOrder = 4; m.frustumCulled = false;
      this.fogMats.push(mat);
    }
  }
  fogMaterial(f, lay) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.fogU, uC: { value: new THREE.Vector3(f[0], f[1], f[2]) }, uLay: { value: lay } },
      vertexShader: /* glsl */`varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uT, uA, uLay; uniform vec3 uC, uHole, uCol, uCol2; varying vec3 vW;
        #include <fog_pars_fragment>
        ${NOISE_GLSL}
        void main(){
          // ふちはやわらかく、中はゆっくり流れるもやもや。浄火の光の輪の中は晴れる
          float d = length(vW.xz - uC.xy) / uC.z;
          float edge = 1.0 - smoothstep(0.42, 1.0, d);
          vec2 p = vW.xz * 0.12 + vec2(uT * 0.045, -uT * 0.03) * (1.0 + uLay * 0.5) + uLay * 5.3;
          float n = fbm(p) * 0.7 + fbm(p * 2.2 - vec2(uT * 0.07, uT * 0.02)) * 0.42;
          float a = edge * smoothstep(0.3, 0.82, n);
          float hd = length(vW.xz - uHole.xy);
          a *= smoothstep(uHole.z * 0.55, uHole.z + 0.01, hd);
          a *= uA * (0.66 - uLay * 0.17);
          vec3 col = mix(uCol, uCol2, smoothstep(0.5, 0.95, n) * 0.7);
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }
  makeSwampMaterial() {
    this.swampU = { uT: { value: 0 }, uDry: { value: 0 }, uLight: { value: new THREE.Color(1, 1, 1) } };
    return new THREE.ShaderMaterial({
      fog: true, vertexColors: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.swampU },
      vertexShader: /* glsl */`varying vec3 vW; varying vec3 vCol;
        #include <fog_pars_vertex>
        void main(){
          vCol = color.rgb;
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uT, uDry; uniform vec3 uLight; varying vec3 vW; varying vec3 vCol;
        #include <fog_pars_fragment>
        ${NOISE_GLSL}
        void main(){
          // ぬれた沼：紫の照りと、ぷくぷく浮かぶ泡。乾いた沼：ひび割れた茶色の泥
          vec2 p = vW.xz * 0.32;
          float n = fbm(p + vec2(uT * 0.06, uT * 0.04));
          float bub = smoothstep(0.86, 0.93, noise(vW.xz * 1.7 + vec2(0.0, uT * 0.5))) * (0.6 + 0.4 * sin(uT * 3.0 + vW.x * 2.1));
          vec3 wet = vCol * vec3(0.62, 0.8, 0.6) * (0.6 + 0.55 * n) + vec3(0.42, 0.14, 0.62) * pow(n, 3.0) * 0.8 + vec3(0.5, 0.9, 0.3) * bub * 0.16;
          float cr = 1.0 - smoothstep(0.0, 0.05, abs(noise(vW.xz * 0.85) - 0.5));
          vec3 dry = mix(vec3(0.15, 0.12, 0.10), vec3(0.26, 0.21, 0.16), n) * (1.0 - cr * 0.55);
          gl_FragColor = vec4(mix(wet, dry, uDry) * uLight, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }
  updateMats(rdt) {
    this.fogU.uT.value = engine.time;
    const w = S.world.weather;
    const wantA = this.netherDark ? 0.4 : w === 'miasma' ? 1.35 : w === 'bloodmoon' ? 1.1 : 1;
    this.fogU.uA.value += (wantA - this.fogU.uA.value) * Math.min(1, rdt * 0.8);
    const H = this.hole;
    this.fogU.uHole.value.set(H ? H.x : 0, H ? H.z : 0, H ? H.r : 0);
    if (this.swampU) {
      const sk = this.sky;
      this.swampU.uT.value = engine.time;
      const k = Math.max(0.22, Math.min(1.05, sk.hemi.intensity * 0.82 + sk.sun.intensity * 0.12));
      this.swampU.uLight.value.copy(sk.hemi.color).lerp(sk.sun.color, 0.35).multiplyScalar(k);
    }
  }

  // ---------------------------------------------------------------- 谷・橋・舞台・沼・地面
  chasmD(x, z) {
    if (x > -14 || x < -62) return 99;
    const C = this.L.chasm;
    let best = 1e9;
    for (let i = 0; i < C.length - 1; i++) {
      const a = C[i], b = C[i + 1];
      if (Math.min(a[1], b[1]) > z + 14 || Math.max(a[1], b[1]) < z - 14) continue;
      const d = segD(x, z, a[0], a[1], b[0], b[1]);
      if (d < best) best = d;
    }
    return best;
  }
  bridgeAt(x, z, inset = 0) {
    for (const B of this.bridges || []) {
      const dx = x - B.a[0], dz = z - B.a[1];
      const t = (dx * B.ux + dz * B.uz) / B.len;
      if (t < -0.02 || t > 1.02) continue;
      if (Math.abs(-dx * B.uz + dz * B.ux) < B.w / 2 - inset) return B;
    }
    return null;
  }
  prepStage(st) {
    if (!st) return null;
    const a = st.spots[0], b = st.spots[st.spots.length - 1];
    let ux = b[0] - a[0], uz = b[2] - a[2];
    const l = Math.hypot(ux, uz) || 1; ux /= l; uz /= l;
    let vx = -uz, vz = ux;
    if ((st.front[0] - st.center[0]) * vx + (st.front[2] - st.center[2]) * vz < 0) { vx = -vx; vz = -vz; }
    return { ...st, ux, uz, vx, vz, top: st.center[1] };
  }
  onStage(x, z, pad = 0) {
    const s = this.stage;
    if (!s) return false;
    const dx = x - s.center[0], dz = z - s.center[2];
    return Math.abs(dx * s.ux + dz * s.uz) < s.w / 2 + pad && Math.abs(dx * s.vx + dz * s.vz) < s.d / 2 + pad;
  }
  inSwamp(x, z, k = 1) {
    const s = this.L.swamp;
    const ex = (x - s.center[0]) / (s.rx * k), ez = (z - s.center[1]) / (s.rz * k);
    return ex * ex + ez * ez < 1;
  }
  groundAt(x, z) {
    let y = this.ground ? this.ground.ground(x, z) : 0;
    if (!this.bridges) return y;
    for (const B of this.bridges) {
      const dx = x - B.a[0], dz = z - B.a[1];
      const t = (dx * B.ux + dz * B.uz) / B.len;
      if (t < -0.03 || t > 1.03) continue;
      if (Math.abs(-dx * B.uz + dz * B.ux) > B.w / 2 + 0.25) continue;
      y = Math.max(y, bridgeH(B, Math.max(0, Math.min(1, t))));
    }
    if (this.stage && this.onStage(x, z)) y = Math.max(y, this.stage.top);
    // 乾いた沼の上は、ひび割れた泥の上を歩ける
    if (this.swamp && this.swamp.k > 0.5 && this.inSwamp(x, z)) y = Math.max(y, this.L.swamp.level);
    return y;
  }
  /** ぬれた毒の沼の中なら { level, depth, swamp }（歩きがおそくなる） */
  waterAt(x, z, ground) {
    if (!this.swamp || this.swamp.k > 0.5 || !this.inSwamp(x, z)) return null;
    const lv = this.L.swamp.level;
    return lv > ground ? { level: lv, depth: lv - ground, swamp: true } : null;
  }
  slopeAt(x, z) {
    const g = (a, b) => this.ground.ground(a, b), e = 0.8;
    return Math.hypot(g(x + e, z) - g(x - e, z), g(x, z + e) - g(x, z - e)) / (2 * e);
  }
  walkable(x, z) {
    if (this.chasmD(x, z) > CHASM_W) return true;
    return !!this.bridgeAt(x, z, 0.3);
  }
  /** 1歩ぶん先の地面と比べて、登れない上り坂・下りられないがけなら false */
  slopeOk(ox, oz, x, z) {
    const dx = x - ox, dz = z - oz, d = Math.hypot(dx, dz);
    if (d < 1e-6) return true;
    const L = Math.max(PROBE, d);
    const rise = this.groundAt(ox + dx / d * L, oz + dz / d * L) - this.groundAt(ox, oz);
    return rise <= L * STEEP && rise >= -L * DROP;
  }
  extraCollide(p, r, who) {
    if (!who) return;
    const ox = who.pos.x, oz = who.pos.z;
    const ok = (x, z) => this.walkable(x, z) && this.slopeOk(ox, oz, x, z);
    if (ok(p.x, p.z)) return;
    if (ok(p.x, oz)) { p.z = oz; return; }
    if (ok(ox, p.z)) { p.x = ox; return; }
    // もともと歩けない所にいる（台本で置いた・急な坂に出た）ときは、谷でなければ動ける
    if (!this.walkable(ox, oz) || (this.slopeAt(ox, oz) > STEEP * 1.15 && this.walkable(p.x, p.z))) return;
    p.x = ox; p.z = oz;
    if (who === this.player && !this.battle) {
      const now = performance.now();
      if (!this._edgeT || now - this._edgeT > 6000) {
        this._edgeT = now;
        if (this.chasmD(ox, oz) < CHASM_W + 3 && this.hintOnce('chasm')) this.hud.hint('底の見えない谷だ……。谷の向こうへは、<b>鎖の吊り橋</b>か<b>鎖の大橋</b>で渡ろう', 4);
        else if (this.hintOnce('cliff')) this.hud.hint('ここは急すぎて進めない。まわり道をさがそう', 3);
      }
    }
  }
  placePartner() { super.placePartner(); this.fixPartner(); }
  /** 相棒が谷の中にいたら、主人公のそばの歩ける所へ */
  fixPartner() {
    const A = this.partner;
    if (!A || this.walkable(A.pos.x, A.pos.z)) return;
    const P = this.player.pos;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, x = P.x + Math.cos(a) * 1.3, z = P.z + Math.sin(a) * 1.3;
      if (this.walkable(x, z)) { A.setPos(x, z, this); return; }
    }
    A.setPos(P.x, P.z, this);
  }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.4, label: '街へ', action: () => this.useWarp() });
    for (const r of this.rests) this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    p.seals.forEach((s, i) => {
      // 封印の石は大きいので、まわりのどこからでも届くように広めにとる
      this.addInteract({ x: s[0], z: s[2], r: 5.6, label: '封印を解く', show: () => !!S.flags.w8keys[i] && !S.flags.w8seals[i], action: () => this.unseal(i) });
      this.addInteract({ x: s[0], z: s[2], r: 5.6, label: '調べる', show: () => !S.flags.w8keys[i] && !S.flags.w8seals[i] && !this.guards[i], action: () => this.sealTalk(i) });
    });
    this.addInteract({ x: p.doorFront[0], z: p.doorFront[2], r: 3.6, label: '調べる', show: () => !S.flags.w8door, action: () => this.checkDoor(true) });
    p.pots.forEach((q, i) => this.addInteract({ x: q[0], z: q[2], r: 2.9, label: '材料を入れる', show: () => !!this.potWild(i), action: () => this.feedPot(i) }));
    this.addInteract({ x: p.grave[0], z: p.grave[2], r: 7, label: '調べる', action: () => this.hud.talk(['大きな竜の骨が、半分土にうもれている。あばら骨のすきまから、紫の光がもれている……。', '（はるか昔、魔竜王と戦った竜たちの墓場だといわれている）']) });
    // 主人公についてくる：踊っているアヤツリのそばで「拍手する」
    this.clapIt = this.addInteract({ x: 0, z: 0, r: 2, label: '拍手する', show: () => !!this.danceTarget(), action: () => this.clap() });
  }

  // ---------------------------------------------------------------- 版7.6 ラスボス：嘆きの尖塔の台の「蝕の門」（世界8のボスをたおすと開く）
  async setupFinaleGate() {
    let g;
    try { g = await loadGLB('assets/models/env/finale_gate.glb'); } catch (e) { console.warn('[finale gate]', e); return; }
    if (!this.scene) return;
    const root = g.scene.clone(true);
    setupStatic(root, { outline: 0.03 });
    root.position.set(FGATE.x, this.groundAt(FGATE.x, FGATE.z) - 0.04, FGATE.z);
    root.rotation.y = FGATE.yaw;
    this.scene.add(root);
    this.fgate = root;
    root.traverse((o) => { if (o.isMesh && /^fgate_swirl_glow/.test(o.name)) this.fgateSwirl = o; });
    // 2本の柱の当たり（門が開くまでは消しておく）
    const rx = Math.cos(FGATE.yaw), rz = -Math.sin(FGATE.yaw);
    this.fgateCols = [-1, 1].map((s) => this.colliders.add(FGATE.x + rx * 2.6 * s, FGATE.z + rz * 2.6 * s, 0.85));
    const fx = Math.sin(FGATE.yaw), fz = Math.cos(FGATE.yaw);
    this.addInteract({ x: FGATE.x + fx * 1.4, z: FGATE.z + fz * 1.4, r: 3.0, label: '蝕の門', show: () => bossBeaten(8), action: () => this.enterFinale() });
    this.refreshFinaleGate();
  }
  refreshFinaleGate() {
    const on = bossBeaten(8);
    if (this.fgate) this.fgate.visible = on;
    for (const c of this.fgateCols || []) c.on = on;
  }
  async enterFinale() {
    if (this.battle || this.cinema) return;
    const r = await this.hud.talk([{ who: '', text: S.flags.finalWin
      ? '黒い太陽の門。中の神殿では、蝕の魔皇がまた眠っている。入る？'
      : '黒い太陽の形をした門が、紫のうずを巻いている。この先に、すべての黒幕がいる気がする……。入る？（ラスボスとの戦い・Lv100）', choices: ['入る', 'やめておく'] }]);
    if (r !== 0 || !this.scene) return;
    audio.sfx('warp');
    save();
    this.cinema = true;
    this.fx.pillar(this.player.pos.clone(), { color: 0xc8a0ff, height: 8, radius: 1.8, life: 1.2 });
    setTimeout(() => go('finale', {}), 600);
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  mapTitle() { return `世界8　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w8:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#c8a0ff', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。境界の門。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = r.always || regs.includes(r.id);
      out.push({ key: 'w8:' + r.id, name: ok ? r.name : '？？？（浄火台）', short: ok ? r.name : '？', icon: '🔥', color: '#ffd890', x: r.spawn[0], z: r.spawn[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? '浄火台の休み場。ふれると穢れが清められ、休むと魔獣たちが元気になる。' : '' });
    }
    const f = L.points.doorFront, g = L.points.door;
    out.push({ key: 'w8:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#E8A040', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.w8door, lockText: '鎖の大橋の門が開くと来られる', desc: '鎖の大橋の門の前。橋の先の玉座で、魔竜王が眠っている。' });
    if (bossBeaten(8)) {
      const fx = Math.sin(FGATE.yaw), fz = Math.cos(FGATE.yaw), x = FGATE.x + fx * 3.4, z = FGATE.z + fz * 3.4;
      out.push({ key: 'w8:finale', name: '蝕の門', short: '蝕の門', icon: '◉', color: '#FF6A4A', x, z, pinX: x + 4, pinZ: z + 3, yaw: FGATE.yaw + Math.PI, here: here(x, z), desc: '嘆きの尖塔の台に開いた、黒い太陽の門。この先の神殿で、ラスボス「蝕の魔皇」が待っている。' });
    }
    return out;
  }
  onTravel() {
    for (const wl of [...this.wilds]) if (wl.guard == null && wl.actor.dist(this.player) < 16) this.despawn(wl);
    this.spawnT = 3;
  }
  canReturnTown() { return !this.battle; }
  returnLabel() { return '街のワープ装置8の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 8, fadeColor: 'white' }); }
  async useWarp() {
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0xc8a0ff, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xe8d8ff, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', gate: 8, fadeColor: 'white' }), 700);
  }
  async rest(spot = null) {
    // 浄火台のそばなので、穢れはもう清められている（回復のあとに体力の上限がかからないよう先に消す）
    S.flags.kegare = 0; this.poisonT = 0; this.burnT = 0;
    await super.rest(spot);
    this.guards = this.guards.map((g) => (g && !g.gone ? g : null));
    this.spawnGuardians();
  }
  async wakeAtRest(origActive) {
    S.flags.kegare = 0; this.poisonT = 0; this.burnT = 0;
    await super.wakeAtRest(origActive);
    this.guards = this.guards.map((g) => (g && !g.gone ? g : null));
    this.spawnGuardians();
  }

  // ---------------------------------------------------------------- 浄火のボタンと「穢れ」
  makePureButton() {
    const el = document.createElement('button');
    el.className = 'gem trapbtn lampbtn purebtn';
    el.innerHTML = '<span class="lb">浄火</span><span class="cd"></span>';
    el.style.cssText = 'position:absolute;right:calc(1.6em + var(--sar));bottom:calc(13.4em + var(--sab));z-index:30;--c:#D8A040';
    el.addEventListener('pointerdown', (e) => { e.stopPropagation(); audio.unlock(); });
    el.addEventListener('click', (e) => { e.stopPropagation(); this.purify(); });
    document.getElementById('ui').appendChild(el);
    this.pureBtn = el;
  }
  pureStrong() { const L = currentLantern(); return !!(L && L.purify && itemCount(L.id) > 0); }
  refreshButtons() {
    const ex = !this.battle && !this.cinema && !this.menuOpen && this.hud.mode === 'explore';
    if (!this.pureBtn) return;
    this.pureBtn.style.display = ex ? '' : 'none';
    this.pureBtn.classList.toggle('strong', this.pureStrong());
    this.pureBtn.classList.toggle('off', this.pureCd > 0);
    const k = this.pureCdMax ? this.pureCd / this.pureCdMax : 0;
    this.pureBtn.querySelector('.cd').style.setProperty('--p', (k * 100).toFixed(1) + '%');
  }
  purify() {
    if (this.battle || this.busyNow() || this.stoneT > 0) return;
    if (this.pureCd > 0) { audio.sfx('error'); this.hud.toast(`浄火の光をためている……（あと${Math.ceil(this.pureCd)}秒）`, 1.6); return; }
    const strong = this.pureStrong(), C = strong ? PURE_W8 : PURE;
    this.pureCd = C.cd; this.pureCdMax = C.cd;
    const P = this.player;
    if (P.model.has('wave')) P.once('wave', { speed: 1.3 });
    audio.sfx('flash', { pitch: 1.3 }); audio.sfx('heal');
    const c = P.pos.clone();
    this.fx.ring(c, { color: 0xffe0a0, radius: C.r, life: 1.2, width: 0.35, opacity: 0.8 });
    this.fx.pillar(c, { color: 0xffe9b0, height: 6, radius: 1.0, life: 1.0 });
    this.fx.rise(c.clone().setY(c.y + 0.3), { color: 0xffd890, count: 36, radius: C.r * 0.5, size: 0.32, life: 1.6, speed: 2.2 });
    const k0 = S.flags.kegare || 0;
    S.flags.kegare = 0;
    this.hole = { x: c.x, z: c.z, r: 0, R: C.r, t: strong ? 26 : 18 };
    let n = 0;
    for (const wl of this.wilds) {
      if (wl.gone || wl.guard != null || wl.sp.behavior !== 'dream_eater' || wl.state !== 'veil') continue;
      if (wl.actor.dist(P) < C.reveal) { this.reveal(wl); n++; }
    }
    if (k0 > 0.05) this.hud.toast(`浄火の光で、穢れが清められた${strong ? '（浄火ランタンの光は強い！）' : ''}`, 2.4);
    else if (this.hintOnce('pure')) this.hud.hint('浄火の光で、まわりの黒い霧が晴れた。<b>穢れ</b>を清めたり、霧にひそむ魔獣を照らし出したりできる', 4.5);
    if (n && this.hintOnce('pure_reveal')) setTimeout(() => this.hud.hint('光にさそわれて、<b>ユメクイ</b>が姿を現した！ いまなら落ち着いたまま戦える', 4), 900);
    this.refreshButtons();
  }
  updateHole(dt) {
    const H = this.hole;
    if (!H) return;
    H.t -= dt;
    if (H.t > 0) H.r += (H.R - H.r) * Math.min(1, dt * 2.5);
    else { H.r -= dt * H.R / 3; if (H.r <= 0) this.hole = null; }
  }
  inFog(x, z) {
    for (const f of this.L.fogs) {
      if (Math.hypot(x - f[0], z - f[1]) > f[2] * 0.8) continue;
      const H = this.hole;
      if (H && Math.hypot(x - H.x, z - H.z) < H.r * 0.75) return false;
      return true;
    }
    return false;
  }
  lightMate() { return partyMons().some((m) => DB.species[m.species].element === 'light'); }
  updateKegare(rdt) {
    const F = S.flags;
    let k = F.kegare || 0;
    if (!this.battle && !this.cinema) {
      const P = this.player.pos;
      const R = DB.bal.restTouchR * 1.6;
      if (this.rests.some((r) => Math.hypot(P.x - r.pos[0], P.z - r.pos[2]) < R)) {
        if (k > 0.02) {
          audio.sfx('heal');
          this.fx.rise(this.player.pos, { color: 0xffe0a0, count: 16, radius: 0.8, speed: 2 });
          this.hud.toast('浄火台の炎で、穢れが清められた', 2.2);
        }
        k = 0;
      } else {
        let rate = 0;
        if (this.inFog(P.x, P.z)) rate += KEG_FOG;
        const wt = this.waterAt(P.x, P.z, this.ground.ground(P.x, P.z));
        if (wt && wt.swamp) {
          rate += KEG_FOG * 0.5;
          if (this.poisonT <= 0 && this.hintOnce('swamp')) this.hud.hint('毒の沼に入ってしまった！ 歩きがおそくなり、しばらく戦いの始めに魔獣が<b>「どく」</b>になる', 4.5);
          this.poisonT = 10;
        }
        const w = S.world.weather;
        if (w === 'miasma') rate += KEG_AIR;
        else if (w === 'bloodmoon') rate += KEG_AIR * 0.5;
        if (rate > 0 && this.lightMate()) rate *= 0.5;
        const k0 = k;
        k = Math.min(1, k + rate * rdt);
        if (k0 < 0.3 && k >= 0.3 && this.hintOnce('keg30')) this.hud.hint('<b>穢れ</b>がたまってきた……。魔獣たちの体力の上限が少しずつけずられる。浄火台にふれるか、右の<b>「浄火」</b>で清めよう' + (this.lightMate() ? '' : '（光の魔獣が仲間にいると、たまりにくい）'), 5.5);
        if (k0 < 0.5 && k >= 0.5) { audio.sfx('debuff'); if (this.hintOnce('keg50')) this.hud.hint('穢れが半分をこえた！ 戦いの始めに魔獣が<b>「のろい」</b>（動きがにぶる）になる', 4.5); }
        if (k0 < 1 && k >= 1) this.hud.hint('穢れがいっぱいだ！ 早く<b>浄火</b>で清めよう', 3.5);
      }
    }
    F.kegare = k;
    this.capT -= rdt;
    if (this.capT > 0) return;
    this.capT = 0.5;
    // 体力の上限：穢れ100%で7割まで
    if (k > 0.01 && !this.battle) {
      let ch = false;
      for (const m of partyMons()) {
        const cap = Math.max(1, Math.floor(maxHp(m) * (1 - 0.3 * k)));
        if (curHp(m) > cap) { m.hp = cap; ch = true; }
      }
      if (ch) this.refreshPartnerHud();
    }
    this.kegBadge.classList.toggle('on', k > 0.005);
    this.kegBadge.classList.toggle('full', k >= 0.999);
    this.kegBadge.style.setProperty('--p', Math.round(k * 100) + '%');
    this.kegBadge.querySelector('span').textContent = `穢れ ${Math.round(k * 100)}%`;
    this.kegVig.style.opacity = this.battle || this.cinema ? '0' : Math.max(0, (k - 0.15) * 0.95).toFixed(2);
  }
  allyStartFor() {
    if (this.poisonT > 0) return { status: 'poison', dur: 10, resist: ['dark'] };
    if (this.burnT > 0) return { status: 'burn', dur: 8, resist: ['fire'] };
    const k = S.flags.kegare || 0;
    if (k >= 0.5) return { status: 'curse', dur: Math.round(6 + 8 * k), resist: ['light'] };
    return null;
  }

  // ---------------------------------------------------------------- 毒の沼（ときどき乾く）
  updateSwamp(dt) {
    const W = this.swamp;
    W.t -= dt;
    if (W.t <= 0) {
      W.dry = !W.dry;
      W.t = W.dry ? 6.5 : rand(15, 20);
      const P = this.player.pos, c = this.L.swamp.center;
      if (!this.battle && Math.hypot(P.x - c[0], P.z - c[1]) < 30) {
        if (W.dry) { audio.sfx('absorb', { pitch: 0.6 }); if (this.hintOnce('dry')) this.hud.hint('毒の沼の水が、すうっと引いた！ <b>いまのうち</b>に近づこう（すぐにまた満ちる）', 4); }
        else audio.sfx('bubble', { pitch: 0.6 });
      }
    }
    W.k += ((W.dry ? 1 : 0) - W.k) * Math.min(1, dt * 1.6);
    if (this.swampU) this.swampU.uDry.value = W.k;
  }

  // ---------------------------------------------------------------- 鎖の封印・番人・門
  sealsN() { return (S.flags.w8seals || []).filter(Boolean).length; }
  w8Caught() { return this.beatenIn(8); }   // 倒した種類（捕まえた種もふくむ）
  doorReady() { return this.w8Caught() >= (this.W.doorSpecies || 5) && this.sealsN() >= 3; }
  refreshSeals() {
    const F = S.flags;
    this.sealParts.forEach((arr, i) => { for (const m of arr) m.visible = !F.w8seals[i]; });
    this.lockGlows.forEach((g, i) => { if (g) g.visible = !!F.w8seals[i]; });
  }
  nextGoal() {
    const P = this.player.pos, F = S.flags;
    let best = null, bd = 1e9, label = '';
    this.pts.seals.forEach((s, i) => {
      if (F.w8seals[i]) return;
      const d = Math.hypot(s[0] - P.x, s[2] - P.z);
      if (d < bd) { bd = d; best = s; label = F.w8keys[i] ? '鎖の封印' : '封印の番人'; }
    });
    if (best) { this.setGoal(new THREE.Vector3(best[0], best[1], best[2]), label); return; }
    if (!F.w8door && this.doorReady()) { const f = this.pts.doorFront; this.setGoal(new THREE.Vector3(f[0], f[1], f[2]), '鎖の大橋の門'); return; }
    if (F.w8door && this.boss) { this.setGoal(this.bossPos.clone(), '魔竜王の玉座'); return; }
    this.setGoal(null);
  }
  sealTalk(i) {
    this.hud.talk(['黒い石の封印に、太い鎖がぐるぐると巻きついている。鎖の真ん中に、鍵穴がひとつ……。', `封印の鍵は、この封印を守る「${GUARDS[i].name}」が持っているらしい。`]);
  }
  spawnGuardians() { for (let i = 0; i < 3; i++) this.spawnGuardian(i); }
  async spawnGuardian(i) {
    const F = S.flags;
    this._gLoad ||= [];
    if (F.w8keys[i] || F.w8seals[i] || this.guards[i] || this._gLoad[i] || !this.scene) return;
    this._gLoad[i] = true;
    const G = GUARDS[i];
    const lv = Math.min(DB.bal.levelCap, (this.W.rec?.[1] || 92) + G.lv);   // 番人はおすすめレベル（ふつうの野生より強い）
    const mon = createMonster(G.sp, { level: lv, grade: 'A', kind: 'wild', shiny: false, mutation: false });
    mon.nickname = G.name;
    mon.appearance.scale = 1.22;
    const a = await MonsterActor.create(mon);
    this._gLoad[i] = false;
    if (!this.scene || this.guards[i] || F.w8keys[i]) { a.dispose(); return; }
    const q = this.pts.sealFront[i], s = this.pts.seals[i];
    a.setPos(q[0], q[2], this);
    a.face(Math.atan2(q[0] - s[0], q[2] - s[2]), true);
    a.addTo(this.scene);
    this.actors.push(a);
    const wl = { actor: a, mon, sp: DB.species[G.sp], state: 'guard', t: 1, home: new THREE.Vector3(q[0], 0, q[2]), target: null, alertT: 0, guard: i, ph: 0, st: 0 };
    a._wl = wl;
    this.wilds.push(wl);
    this.guards[i] = wl;
  }
  guardBehavior(wl, dt, d, wary) {
    const a = wl.actor, P = this.player, i = wl.guard;
    const q = this.pts.sealFront[i], s = this.pts.seals[i];
    if (wl.state === 'flee' || wl.after) { wl.after = false; wl.state = 'return'; }
    const dp = Math.hypot(a.pos.x - q[0], a.pos.z - q[2]);
    if (wl.state === 'return') {
      if (dp < 0.5) { wl.state = 'guard'; a.face(Math.atan2(q[0] - s[0], q[2] - s[2])); }
      else a.move(q[0] - a.pos.x, q[2] - a.pos.z, a.walkSpeed, dt, this);
      return true;
    }
    a.speedNow = 0;
    if (Math.random() < dt * 2.5) this.fx.rise(a.pos.clone().setY(a.pos.y + 0.1), { color: 0x8a4ad8, count: 1, radius: a.radius * 1.4, size: 0.4, life: 1.2, speed: 1.2 });
    if (a.lockT <= 0 && Math.random() < dt * 0.15) a.once('idle2');
    if (d < 14 && !wl.warned) { wl.warned = true; this.alertMark(wl, '！'); this.hud.hint(`<b>${GUARDS[i].name}</b>が鎖の封印を守っている。封印の鍵を持っているらしい……`, 4); }
    if (d > 22) wl.warned = false;
    if (d < 6.5 && !wary && this.partnerOk() && !this.busyNow() && !this.stoneT) {
      a.faceTo(P.pos.x, P.pos.z, true);
      this.startBattle([wl], { surprise: `${GUARDS[i].name}が立ちはだかった！「封印には、指一本ふれさせん……！」` });
    }
    return true;
  }
  guardBeaten(i, caught) {
    const F = S.flags;
    if (F.w8keys[i] || F.w8seals[i]) return;
    F.w8keys[i] = 1;
    addItem('seal_key', 1);
    save();
    const G = GUARDS[i];
    setTimeout(() => {
      if (!this.scene) return;
      this.hud.hint(`${G.name}${caught ? 'を捕まえた' : 'をたおした'}！ <b>封印の鍵</b>を手に入れた。${G.place}の<b>鎖の封印</b>を解こう`, 5);
      const s = this.pts.seals[i];
      this.setGoal(new THREE.Vector3(s[0], s[1], s[2]), '鎖の封印');
    }, caught ? 3400 : 1600);
    refreshQuest(this);
  }
  async unseal(i) {
    const F = S.flags;
    if (F.w8seals[i] || !F.w8keys[i] || this.unsealing) return;
    this.unsealing = true;
    if (itemCount('seal_key') > 0) addItem('seal_key', -1);
    F.w8seals[i] = 1;
    save();
    const s = this.pts.seals[i];
    const c = new THREE.Vector3(s[0], s[1], s[2]);
    this.player.faceTo(s[0], s[2]);
    if (this.player.model.has('wave')) this.player.once('wave');
    audio.sfx('unlock');
    this.fx.burst(c.clone().setY(c.y + 3), { color: 0xc9a25a, color2: 0xa774ff, count: 50, speed: 7, up: 4, size: 0.45, life: 1.2, shape: 2 });
    for (const m of this.sealParts[i]) m.visible = false;
    await wait(260);
    audio.sfx('seal');
    this.fx.pillar(c, { color: 0xffe0a0, height: 16, radius: 1.6, life: 2.0 });
    this.fx.ring(c, { color: 0xffe0a0, radius: 8, life: 1.2, width: 0.4 });
    engine.shake(0.15, 0.6);
    // 門の錠前へ光が飛んで、ひとつ灯る
    const lk = this.pts.locks[i];
    this.fx.suck(c.clone().setY(c.y + 6), new THREE.Vector3(lk[0], lk[1], lk[2]), { color: 0xffe0a0, count: 40, life: 1.6 });
    if (this.lockGlows[i]) this.lockGlows[i].visible = true;
    const n = this.sealsN();
    this.hud.hint(`鎖の封印を解いた！（${n}/3）` + (n >= 3 ? '　3つそろった！ <b>嘆きの尖塔</b>の西、鎖の大橋の門へ' : ''), 4.5);
    refreshQuest(this);
    this.nextGoal();
    this.unsealing = false;
  }
  checkDoor(byTalk = false) {
    if (S.flags.w8door) return;
    if (this.doorReady()) { this.openDoor(); return; }
    if (byTalk) this.hud.talk(['黒い扉が、鎖の大橋をふさいでいる。門の上の3つの錠前は、どれも冷たく沈黙している。',
      `「${KANJI_NUM[this.W.doorSpecies || 5]}の魔の魂と、三つの封印を解きし者に、玉座の門は開かれん」……倒した世界8の魔獣 ${this.w8Caught()}/${this.W.doorSpecies || 5}、解いた封印 ${this.sealsN()}/3`]);
  }
  async openDoor() {
    if (S.flags.w8door || this.opening) return;
    this.opening = true;
    S.flags.w8door = true; save();
    this.cinema = true; this.hud.setMode('cinema');
    const d = this.pts.door, f = this.pts.doorFront;
    const c = new THREE.Vector3(d[0], d[1], d[2]);
    this.cineUpdate = () => {
      this.camera.position.set(f[0] + (f[0] - d[0]) * 2.0, f[1] + 3.0, f[2] + (f[2] - d[2]) * 2.0);
      this.camera.lookAt(c.x, c.y + 4.0, c.z);
    };
    await wait(700);
    for (let i = 0; i < 3; i++) {
      const lk = this.pts.locks[i];
      if (this.lockGlows[i]) { this.lockGlows[i].visible = true; this.lockGlows[i].scale.setScalar(1.6); }
      audio.sfx('seal');
      this.fx.burst(new THREE.Vector3(lk[0], lk[1], lk[2]), { color: 0xffe0a0, color2: 0xffffff, count: 22, speed: 3, up: 1.5, size: 0.35, life: 0.6, shape: 2 });
      await wait(520);
      if (this.lockGlows[i]) this.lockGlows[i].scale.setScalar(1);
    }
    audio.sfx('unlock');
    flashScreen();
    audio.sfx('rumble'); engine.shake(0.3, 2.0);
    const t0 = performance.now();
    await new Promise((res) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 2200);
        for (const m of this.doorMeshes) m.position.y = 8.5 * k * k;
        if (Math.random() < 0.5) this.fx.burst(new THREE.Vector3(d[0] + rand(-1, 1), d[1] + rand(0.5, 6), d[2] + rand(-2.4, 2.4)), { color: 0xa774ff, color2: 0x2a1838, count: 3, speed: 2, up: 1, size: 0.5, life: 0.8 });
        if (k < 1) setTimeout(step, 16); else res();
      };
      step();
    });
    for (const col of this.doorLine || []) col.on = false;
    this.setDoorOpen(true);
    bigWord('玉座の門が開いた！');
    await wait(1600);
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore'); this.opening = false;
    refreshQuest(this);
    this.setGoal(this.bossPos.clone(), '魔竜王の玉座');
    if (this.hintOnce('door')) this.hud.hint('鎖の大橋の先は<b>魔竜王の玉座</b>。準備をととのえてから進もう', 4.5);
  }
  setDoorOpen(open) {
    for (const m of this.doorMeshes) { m.position.y = open ? 8.5 : 0; m.visible = !open; }
  }

  // ---------------------------------------------------------------- 野生の出現
  /** 赤い月の夜は、色ちがいが2倍出やすい（色ちがいは作るときに決まるので、出す間だけ確率を上げる） */
  spawnWild(force = null) {
    const B = DB.bal, r0 = B.shinyRate;
    if (S.world.weather === 'bloodmoon') B.shinyRate = r0 / 2;
    const p = super.spawnWild(force);
    B.shinyRate = r0;
    return p;
  }
  noSpawnAt(x, z, id) {
    if (this.chasmD(x, z) < CHASM_W + 2.5) return true;
    if (this.ground.ground(x, z) > 10.5) return true;               // 岩山の上
    if (this.slopeAt(x, z) > 0.9) return true;
    const th = this.L.throne;
    if (Math.hypot(x - th.center[0], z - th.center[1]) < th.r + 3) return true;   // 玉座の闘技場
    if (!S.flags.w8door && this.behindDoor(x, z)) return true;     // 門の向こう（まだ行けない）
    if (Math.hypot(x - this.warpPos.x, z - this.warpPos.z) < 14) return true;
    for (const q of this.pts.sealFront) if (Math.hypot(x - q[0], z - q[2]) < 9) return true;   // 番人のまわり
    const same = this.wilds.filter((wl) => !wl.gone && wl.sp.id === id).length;
    return same >= (id === 'yakuma' ? 3 : 2);
  }
  onWildSpawn(wl) {
    const a = wl.actor;
    a._wl = wl;
    wl.ph = Math.random() * 6.28;
    wl.st = 0;
    if (S.world.weather === 'bloodmoon') { wl.mon.stats.level = Math.min(DB.bal.levelCap, wl.mon.stats.level + 2); wl.blood = true; }
    switch (wl.sp.behavior) {
      case 'pot_watch': this.potSetup(wl); break;
      case 'dream_eater': this.veilSetup(wl); break;
      case 'flame_trail': wl.state = 'run'; wl.noEngage = true; wl.st = rand(5, 8); wl.ang = Math.random() * 6.28; wl.dir = Math.random() < 0.5 ? 1 : -1; wl.r = rand(6, 10); wl.trailT = 0; break;
      case 'charger': case 'aggressive': case 'flail': wl.state = 'wander'; wl.cd = rand(1, 3); break;
      case 'sentinel': this.postSetup(wl); break;
      case 'swamp_sit': this.swampSetup(wl); break;
      case 'stage_dance': this.stageSetup(wl); break;
      case 'gaze': this.perchSetup(wl); break;
      default: break;
    }
  }
  /** 持ち場（鍋・見張り台・舞台）を選ぶ。主人公の目の前に急に現れないよう、近すぎる持ち場は選ばない */
  nearestFree(list, used, p, maxD, ok = null) {
    let best = -1, bd = maxD;
    const P = this.player.pos;
    list.forEach((m, i) => {
      if (used.has(i) || (ok && !ok(m))) return;
      if (Math.hypot(m[0] - P.x, m[2] - P.z) < 16) return;
      const d = Math.hypot(m[0] - p.x, m[2] - p.z);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }
  /** まだ封印を守っている番人のそば */
  nearGuard(x, z, r = 7) {
    const F = S.flags;
    return this.pts.sealFront.some((q, i) => !F.w8keys[i] && !F.w8seals[i] && Math.hypot(x - q[0], z - q[2]) < r);
  }
  routeDir(x, z) {
    let best = null, bd = 1e9;
    for (const r of this.L.route) { const d = Math.hypot(r[0] - x, r[1] - z); if (d < bd) { bd = d; best = r; } }
    return best ? Math.atan2(best[0] - x, best[1] - z) : 0;
  }
  // ヤクマ：家のそばで鍋の番
  potSetup(wl) {
    const i = this.nearestFree(this.pts.pots, this.usedPots, wl.actor.pos, 60);
    if (i < 0) { wl.state = 'wander'; return; }
    this.usedPots.add(i); wl.pot = i;
    const q = this.pts.pots[i];
    wl.actor.setPos(q[0], q[2], this);
    wl.home.set(q[0], 0, q[2]);
    wl.actor.face(this.routeDir(q[0], q[2]), true);
    this.potStir(wl);
  }
  potStir(wl) {
    const a = wl.actor;
    wl.state = 'pot'; wl.noEngage = true;
    if (a.model.has('stir')) { a.model.play('stir', { loop: true, fade: 0.2, force: true }); a.lockT = 1e9; }
  }
  // ユメクイ：姿をうすくしてただよう
  veilSetup(wl) {
    const a = wl.actor;
    for (const m of a.model.mats) { m.userData.op0 ??= m.opacity; m.transparent = true; }
    wl.state = 'veil'; wl.noEngage = true;
    this.setVeil(wl, 0.18);
  }
  setVeil(wl, v) {
    wl.vis = v;
    for (const m of wl.actor.model.mats) { m.opacity = (m.userData.op0 ?? 1) * v; m.depthWrite = v > 0.95; }
    wl.actor.model.setOutlineVisible(v > 0.95);
    wl.actor.visible = v > 0.5;
  }
  /** 鎖の大橋の門の向こう（玉座がわ）か。門が開くまでは、そこに野生を置かない */
  behindDoor(x, z) { return x < -14.5 && z < -40; }
  // カラヨロイ：持ち場（見張りの場所）に立つ
  postSetup(wl) {
    const ok = (q) => (S.flags.w8door || !this.behindDoor(q[0], q[2])) && !this.nearGuard(q[0], q[2]);
    const i = this.nearestFree(this.pts.posts, this.usedPosts, wl.actor.pos, 60, ok);
    if (i < 0) { wl.state = 'wander'; return; }
    this.usedPosts.add(i); wl.post = i;
    const q = this.pts.posts[i];
    wl.actor.setPos(q[0], q[2], this);
    wl.home.set(q[0], 0, q[2]);
    wl.actor.face(q[3], true);
    this.postStand(wl);
  }
  postStand(wl) {
    const a = wl.actor;
    wl.state = 'post'; a.speedNow = 0;
    if (a.model.has('guard')) { a.model.play('guard', { loop: true, fade: 0.25, force: true }); a.lockT = 1e9; }
  }
  // マガエル：毒の沼の真ん中に座る
  swampSetup(wl) {
    const s = this.L.swamp, a = wl.actor;
    if (this.inSwamp(a.pos.x, a.pos.z, 1.3)) {
      for (let k = 0; k < 10; k++) {
        const an = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 0.55;
        const x = s.center[0] + Math.cos(an) * s.rx * r, z = s.center[1] + Math.sin(an) * s.rz * r;
        if (!this.colliders.resolve({ x, z }, 0.6)) { a.setPos(x, z, this); break; }
      }
    }
    wl.home.set(a.pos.x, 0, a.pos.z);
    wl.state = 'sit';
    a.face(Math.random() * 6.28, true);
  }
  // アヤツリ：劇場の舞台で踊る
  stageSetup(wl) {
    const st = this.stage, a = wl.actor;
    const i = st ? this.nearestFree(st.spots, this.usedSpots, a.pos, 40) : -1;
    if (i >= 0) {
      this.usedSpots.add(i); wl.spot = i;
      const q = st.spots[i];
      a.setPos(q[0], q[2], this);
      wl.home.set(q[0], 0, q[2]);
      a.face(Math.atan2(st.vx, st.vz), true);
    }
    wl.state = 'dance';
  }
  // ギョロメ：橋の柱や尖塔の上で見張る
  perchSetup(wl) {
    const a = wl.actor;
    const ok = (q) => (S.flags.w8door || !this.behindDoor(q[0], q[2])) && !this.nearGuard(q[0], q[2]);
    const i = this.nearestFree(this.pts.perches, this.usedPerches, a.pos, 60, ok);
    wl.state = 'watch'; wl.wt = rand(8, 12); wl.cd = 1;
    if (i < 0) { wl.base = this.routeDir(a.pos.x, a.pos.z); a.yOffset = 1.6; return; }
    this.usedPerches.add(i); wl.perch = i;
    const q = this.pts.perches[i];
    a.setPos(q[0], q[2], this);
    wl.home.set(q[0], 0, q[2]);
    a.yOffset = Math.max(0, q[1] + 0.25 - this.groundAt(q[0], q[2]));
    wl.base = this.routeDir(q[0], q[2]);
    a.face(wl.base, true);
  }
  despawn(wl) {
    this.freeSpots(wl);
    if (wl.guard != null && this.guards[wl.guard] === wl) this.guards[wl.guard] = null;
    super.despawn(wl);
  }
  freeSpots(wl) {
    if (wl.pot != null) { this.usedPots.delete(wl.pot); wl.pot = null; }
    if (wl.post != null) { this.usedPosts.delete(wl.post); wl.post = null; }
    if (wl.perch != null) { this.usedPerches.delete(wl.perch); wl.perch = null; }
    if (wl.spot != null) { this.usedSpots.delete(wl.spot); wl.spot = null; }
    this.clearTele(wl);
  }
  clearTele(wl) { if (wl.tele) { wl.tele.remove(); wl.tele = null; } }

  async startBattle(wls, opt = {}) {
    if (this.battle || this.cinema || this._starting || this.stoneT > 0) return;
    const P = this.player.pos;
    for (const wl of wls) {
      const a = wl.actor;
      this.clearTele(wl);
      if (a.lockT > 0) { a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true }); }
      if (wl.sp.behavior === 'dream_eater') this.setVeil(wl, 1);
      // 柱の上・空にいたら、主人公の前へ降りてくる
      if (a.yOffset > 0.05) {
        const dx = a.pos.x - P.x, dz = a.pos.z - P.z, l = Math.hypot(dx, dz) || 1, nd = Math.min(l, 2.6);
        const x = P.x + dx / l * nd, z = P.z + dz / l * nd;
        if (this.walkable(x, z) && !this.colliders.resolve({ x, z }, 0.5)) a.setPos(x, z, this);
        a.yOffset = 0;
      }
      if (!this.walkable(a.pos.x, a.pos.z)) a.setPos(P.x + (a.pos.x - P.x) * 0.4, P.z + (a.pos.z - P.z) * 0.4, this);
      if (wl.zz) { wl.zz.remove(); wl.zz = null; }
      this.freeSpots(wl);
    }
    return super.startBattle(wls, opt);
  }
  trapStartFor(wl) {
    if (wl.trapped > 0 || wl.state === 'eating') return super.trapStartFor(wl);
    const a = wl.actor, P = this.player.pos;
    switch (wl.sp.behavior) {
      case 'pot_watch':
        if (wl.state === 'happy') return { enemyStart: { calm: true, label: '秘薬ができて、ごきげん！' } };
        if (wl.state === 'angry') return { enemyStart: { buff: { atk: 0.25 }, buffDur: 10, label: '鍋をじゃまされて、ぷんぷん！' } };
        break;
      case 'dream_eater':
        if (wl.state === 'revealed') return { enemyStart: { calm: true, label: '光る夢を食べて、うっとりしている' } };
        break;
      case 'flame_trail':
        if (wl.state === 'pant') return { enemyStart: { status: 'stun', dur: 2.2, label: '走りつかれて、はあはあ……' } };
        if (wl.state === 'sniff') return { enemyStart: { calm: true, label: 'お肉のにおいに夢中！' } };
        break;
      case 'charger':
        if (wl.state === 'stumble') return { enemyStart: { status: 'stun', dur: 2.8, label: '馬がつまずいて、騎士が落ちた！' } };
        break;
      case 'sentinel': {
        if (wl.post == null) break;
        const q = this.pts.posts[wl.post], dp = Math.hypot(a.pos.x - q[0], a.pos.z - q[2]);
        if (dp > 6) return { enemyStart: { status: 'stun', dur: 1.8, dmg: 0.1, label: '持ち場から離れて、鎧がぐらついている！' } };
        if (dp < 2.5) return { enemyStart: { buff: { def: 0.35 }, buffDur: 12, label: '持ち場を守る構え！ 守りがかたい' } };
        break;
      }
      case 'swamp_sit':
        if (this.swamp.dry) return { enemyStart: { calm: true, label: '沼が乾いて、ぼんやりしている' } };
        if (this.inSwamp(a.pos.x, a.pos.z)) return { enemyStart: { buff: { def: 0.3 }, buffDur: 12, label: '毒の沼の上で、どっしり構えている' } };
        break;
      case 'aggressive':
        if (wl.state === 'crouch') return { enemyStart: { status: 'stun', dur: 2.6, label: '息を整えて、うずくまっている！' } };
        break;
      case 'flail':
        if (wl.state === 'stuck') return { enemyStart: { status: 'stun', dur: 3.0, label: '鉄球が地面にめりこんで、抜けない！' } };
        break;
      case 'stage_dance':
        if (wl.state === 'bow') return { enemyStart: { calm: true, status: 'stun', dur: 1.6, label: 'お辞儀のとちゅう！' } };
        if (wl.state === 'dance') return { enemyStart: { buff: { spd: 0.3 }, buffDur: 10, label: '踊りながら、ひらりひらり' } };
        break;
      case 'gaze': {
        if (wl.state === 'doze') return { enemyStart: { calm: true, label: '居眠り中……' } };
        if (Math.abs(angleDiff(a.yaw, Math.atan2(P.x - a.pos.x, P.z - a.pos.z))) > 1.9) return { enemyStart: { status: 'stun', dur: 2.4, label: 'うしろから近づいた！ 見張りがおどろいている' } };
        break;
      }
      default: break;
    }
    return super.trapStartFor(wl);
  }
  canAmbush() { const P = this.player.pos; return this.partnerOk() && !this.busyNow() && !this.stoneT && !this.nearRest(P.x, P.z, 6); }

  // ---------------------------------------------------------------- 野生の動き
  async onBattleEnd(res, b, wls) {
    for (const wl of wls) {
      if (wl.guard == null) { wl.after = true; continue; }
      const f = b.enemies.find((e) => e.actor === wl.actor);
      if (f && f.defeated) this.guardBeaten(wl.guard, false);
    }
    return super.onBattleEnd(res, b, wls);
  }
  /** ふだんの「うろうろ」と、戦いのあとに逃げる動き（field.js と同じ） */
  wander(wl, dt) {
    const a = wl.actor, P = this.player;
    if (wl.state === 'flee') {
      a.move(a.pos.x - P.pos.x, a.pos.z - P.pos.z, a.runSpeed, dt, this);
      if (wl.t <= 0) { wl.state = 'wander'; wl.t = rand(2, 4); if (a.dist(P) > 30) this.despawn(wl); }
      return;
    }
    if (!wl.target || wl.t <= 0) {
      wl.t = rand(2.5, 6);
      if (Math.random() < 0.45) wl.target = null;
      else { const r = 6, an = Math.random() * Math.PI * 2; wl.target = new THREE.Vector3(wl.home.x + Math.cos(an) * r * Math.random(), 0, wl.home.z + Math.sin(an) * r * Math.random()); }
      if (!wl.target && Math.random() < 0.4 && a.lockT <= 0) a.once(Math.random() < 0.5 ? 'idle2' : 'eat');
    }
    if (wl.target) {
      const dx = wl.target.x - a.pos.x, dz = wl.target.z - a.pos.z;
      if (Math.hypot(dx, dz) > 0.5) a.move(dx, dz, a.walkSpeed * 0.55, dt, this); else wl.target = null;
    }
  }
  wildBehavior(wl, dt, { d, running, wary }) {
    if (wl.guard != null) return this.guardBehavior(wl, dt, d, wary);
    if (wl.after) {
      if (wl.state === 'flee') { this.wander(wl, dt); return true; }
      wl.after = false;
      // 持ち場のある魔獣は、逃げたあと霧の中へ消える
      if (SPOT_KINDS.includes(wl.sp.behavior)) { this.fx.rise(wl.actor.pos, { color: 0xc8a0ff, count: 14 }); this.despawn(wl); return true; }
      this.resumeRoutine(wl);
    }
    switch (wl.sp.behavior) {
      case 'pot_watch': return this.potBehavior(wl, dt, d);
      case 'dream_eater': return this.veilBehavior(wl, dt, d);
      case 'flame_trail': return this.houndBehavior(wl, dt, d, running);
      case 'charger': return this.chargerBehavior(wl, dt, d, wary);
      case 'sentinel': return this.sentinelBehavior(wl, dt, d);
      case 'swamp_sit': return this.frogBehavior(wl, dt, d);
      case 'aggressive': return this.jaryuBehavior(wl, dt, d, wary);
      case 'flail': return this.flailBehavior(wl, dt, d, wary);
      case 'stage_dance': return this.danceBehavior(wl, dt, d);
      case 'gaze': return this.gazeBehavior(wl, dt, d);
      default: return false;
    }
  }
  resumeRoutine(wl) {
    switch (wl.sp.behavior) {
      case 'swamp_sit': wl.state = 'sit'; break;
      case 'flame_trail': wl.state = 'run'; wl.st = rand(6, 9); wl.home.set(wl.actor.pos.x, 0, wl.actor.pos.z); break;
      case 'dream_eater': wl.state = 'veil'; wl.noEngage = true; break;
      default: wl.state = 'wander'; wl.cd = rand(5, 8); break;
    }
  }
  // ヤクマ：鍋の番。えさを入れてあげると大喜び。じゃまをすると怒る
  potWild(i) { return this.wilds.find((w) => !w.gone && w.pot === i && w.state === 'pot'); }
  foodFor(sp) {
    if (itemCount(sp.food) > 0) return sp.food;
    return FOODS.find((id) => itemCount(id) > 0) || Object.keys(S.items).find((id) => DB.items[id]?.kind === 'food' && itemCount(id) > 0) || null;
  }
  feedPot(i) {
    const wl = this.potWild(i);
    if (!wl) return;
    const food = this.foodFor(wl.sp);
    if (!food) { audio.sfx('error'); this.hud.hint('ヤクマが鍋で秘薬を煮ている。<b>えさ</b>を持っていると、材料として入れてあげられる（黒蜜パイが大好物）', 4); return; }
    useItem(food);
    const a = wl.actor, fav = food === wl.sp.food;
    a.lockT = 0;
    a.faceTo(this.player.pos.x, this.player.pos.z);
    a.once(a.model.has('joy') ? 'joy' : 'idle2');
    audio.sfx('eat'); setTimeout(() => audio.sfx('happy'), 500);
    this.fx.burst(a.pos.clone().setY(a.pos.y + 0.55), { color: 0xd890ff, color2: 0x9af08a, count: 26, speed: 2.5, up: 2.5, size: 0.35, life: 0.9, gravity: 1 });
    this.alertMark(wl, '♪');
    wl.state = 'happy'; wl.st = fav ? 16 : 10; wl.noEngage = false;
    // 秘薬のおすそわけ：相棒が少し元気になる
    const m = activeMon();
    let healed = false;
    if (m && curHp(m) > 0 && curHp(m) < maxHp(m)) {
      const cap = Math.floor(maxHp(m) * (1 - 0.3 * (S.flags.kegare || 0)));
      const v = Math.min(cap, Math.round(curHp(m) + maxHp(m) * 0.3));
      if (v > curHp(m)) { m.hp = v; healed = true; this.refreshPartnerHud(); if (this.partner) this.fx.rise(this.partner.pos, { color: 0x9af08a, count: 12, radius: 0.6 }); }
    }
    this.hud.hint(`${DB.items[food].name}を鍋に入れた！ ヤクマは${fav ? '大喜び' : 'うれしそう'}だ` + (healed ? '。できたての秘薬を、相棒に分けてくれた' : '') + '。いまなら<b>落ち着いたまま</b>戦える', 4.5);
    save();
  }
  potBehavior(wl, dt, d) {
    const a = wl.actor, P = this.player;
    switch (wl.state) {
      case 'pot':
        a.speedNow = 0;
        if (Math.random() < dt * 1.2) this.fx.rise(a.pos.clone().setY(a.pos.y + 0.45), { color: Math.random() < 0.5 ? 0xd890ff : 0x9af08a, count: 1, radius: 0.18, size: 0.22, life: 1.0, speed: 0.8 });
        if (d < 8 && this.hintOnce('pot')) this.hud.hint('ヤクマが鍋で秘薬を煮ている。<b>えさ</b>を持って近づくと「材料を入れる」ができる。じゃまをすると怒る', 4.5);
        if (d < 1.9 && !this.foodFor(wl.sp)) {
          wl.state = 'angry'; wl.st = 10; wl.noEngage = false;
          a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true });
          this.alertMark(wl, 'ぷん！'); audio.sfx('cry', { pitch: wl.sp.cry * 1.3 });
        }
        return true;
      case 'happy':
        wl.st -= dt;
        if (d > 1.8 && d < 20) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed, dt, this); else { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); }
        if (wl.st <= 0) wl.state = 'back';
        return true;
      case 'angry':
        wl.st -= dt;
        a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z);
        if (wl.st <= 0 || d > 9) wl.state = 'back';
        return true;
      case 'back': {
        if (wl.pot == null) { wl.state = 'wander'; return false; }
        const q = this.pts.pots[wl.pot];
        if (Math.hypot(q[0] - a.pos.x, q[2] - a.pos.z) < 0.4) { a.face(this.routeDir(q[0], q[2])); this.potStir(wl); }
        else {
          const ox = a.pos.x, oz = a.pos.z;
          a.move(q[0] - a.pos.x, q[2] - a.pos.z, a.walkSpeed * 0.8, dt, this);
          // 家や岩にひっかかって進めないときは、あきらめてうろうろにもどる
          wl.stuckT = Math.hypot(a.pos.x - ox, a.pos.z - oz) < a.walkSpeed * 0.2 * dt ? (wl.stuckT || 0) + dt : 0;
          if (wl.stuckT > 2.5) { this.usedPots.delete(wl.pot); wl.pot = null; wl.state = 'wander'; wl.stuckT = 0; wl.potT = 8; }
        }
        return true;
      }
      default: {
        // 鍋を持っていない（出たときに空いた鍋がなかった）：ときどき近くの空いた鍋をさがして、歩いていく
        if (wl.pot == null && wl.state === 'wander') {
          wl.potT = (wl.potT ?? 2) - dt;
          if (wl.potT <= 0) {
            wl.potT = 4;
            let best = -1, bd = 40;
            this.pts.pots.forEach((q, i) => { if (this.usedPots.has(i)) return; const dd = Math.hypot(q[0] - a.pos.x, q[2] - a.pos.z); if (dd < bd) { bd = dd; best = i; } });
            if (best >= 0) { this.usedPots.add(best); wl.pot = best; wl.home.set(this.pts.pots[best][0], 0, this.pts.pots[best][2]); wl.state = 'back'; return true; }
          }
        }
        return false;
      }
    }
  }
  // ユメクイ：ふだんは姿がうすい。浄火の光か、浄火台のそばでじっと待つと現れる
  reveal(wl) {
    const a = wl.actor;
    wl.state = 'revealed'; wl.st = 22;
    this.alertMark(wl, '♪');
    if (a.model.has('idle2')) a.once('idle2');
    this.fx.burst(a.centerPos(), { color: 0xffe27a, color2: 0xf2eaf8, count: 24, speed: 2.5, up: 1.5, size: 0.35, life: 0.9, gravity: 0, shape: 2 });
    audio.sfx('chime', { pitch: 1.1 });
  }
  veilBehavior(wl, dt, d) {
    const a = wl.actor, P = this.player;
    if (wl.state === 'veil') {
      wl.noEngage = true;
      const want = 0.16 + Math.sin(engine.time * 1.3 + wl.ph) * 0.06;
      this.setVeil(wl, wl.vis + (want - wl.vis) * Math.min(1, dt * 2));
      a.yOffset = 0.3 + Math.sin(engine.time * 1.7 + wl.ph) * 0.12;
      if (this.stillT > 2.5 && this.nearRest(P.pos.x, P.pos.z, 9) && d < 26) {
        this.reveal(wl);
        if (this.hintOnce('veil_rest')) this.hud.hint('浄火台の炎にひかれて、うすい影が近づいてくる……！', 3.5);
        return true;
      }
      if (d < 3.2) {
        a.move(a.pos.x - P.pos.x, a.pos.z - P.pos.z, a.runSpeed * 0.8, dt, this);
        if (this.hintOnce('veil_near')) this.hud.hint('うすい影がすっと遠のいた……。<b>浄火</b>で霧を晴らすか、浄火台のそばでじっと待ってみよう', 4.5);
        return true;
      }
      if (d < 12 && this.hintOnce('veil')) this.hud.hint('霧の中に、うすい影がただよっている……。右の<b>「浄火」</b>で照らすと、姿を現すかもしれない', 4.5);
      this.wander(wl, dt);
      return true;
    }
    if (wl.state === 'revealed') {
      wl.st -= dt;
      this.setVeil(wl, Math.min(1, wl.vis + dt * 1.5));
      a.yOffset += (0 - a.yOffset) * Math.min(1, dt * 3);
      if (d > 2.2 && d < 30) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 0.8, dt, this); else { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); }
      wl.noEngage = wl.vis < 0.9;
      if (wl.st <= 0) { wl.state = 'veil'; wl.noEngage = true; }
      return true;
    }
    return false;
  }
  // クロホムラ：炎の足あとを残して走り回る。走りつかれると止まる。骨付き肉のにおいで立ち止まる
  houndBehavior(wl, dt, d, running) {
    const a = wl.actor, P = this.player;
    const meat = itemCount(wl.sp.food) > 0;
    switch (wl.state) {
      case 'run': {
        wl.noEngage = true;
        if (meat && d < 14) {
          wl.state = 'sniff'; wl.st = 14; wl.noEngage = false; a.speedNow = 0;
          this.alertMark(wl, '♪');
          if (a.model.has('idle2')) a.once('idle2');
          if (this.hintOnce('meat')) this.hud.hint('骨付き肉のにおいに気づいて、クロホムラが立ち止まった！ いまなら<b>落ち着いたまま</b>戦える', 4);
          return true;
        }
        wl.ang += dt * wl.dir * (a.runSpeed * 0.85) / wl.r;
        const tx = wl.home.x + Math.cos(wl.ang) * wl.r, tz = wl.home.z + Math.sin(wl.ang) * wl.r;
        a.move(tx - a.pos.x, tz - a.pos.z, a.runSpeed * 0.85, dt, this);
        if (a.speedNow < 0.4) { wl.dir = -wl.dir; wl.home.set(a.pos.x - Math.cos(wl.ang) * wl.r, 0, a.pos.z - Math.sin(wl.ang) * wl.r); }
        wl.trailT -= dt;
        if (wl.trailT <= 0) { wl.trailT = 0.18; this.dropFlame(a.pos.x, a.pos.z); }
        wl.st -= dt;
        if (wl.st <= 0) { wl.state = 'pant'; wl.st = 3.8; wl.noEngage = false; a.speedNow = 0; this.alertMark(wl, '…'); }
        if (d < 18 && this.hintOnce('hound')) this.hud.hint('クロホムラが炎の足あとを残して走り回っている！ 速すぎて追いつけない……。<b>走りつかれて止まる</b>のを待とう', 4.5);
        return true;
      }
      case 'pant':
        a.speedNow = 0; wl.st -= dt;
        if (Math.random() < dt * 3) this.fx.rise(a.headPos(), { color: 0x9a90a8, count: 1, radius: 0.15, size: 0.3, life: 0.7, speed: 0.8 });
        if (wl.st <= 0) { wl.state = 'run'; wl.st = rand(6, 9); if (a.model.has('howl')) a.once('howl'); audio.sfx('cry', { pitch: wl.sp.cry }); }
        return true;
      case 'sniff':
        wl.st -= dt;
        if (!meat || wl.st <= 0) { wl.state = 'run'; wl.st = rand(5, 8); return true; }
        if (d > 2.0 && d < 20) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed, dt, this); else { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); }
        return true;
      default: return false;
    }
  }
  dropFlame(x, z) {
    const y = this.groundAt(x, z);
    this.fx.burst(new THREE.Vector3(x, y + 0.1, z), { color: Math.random() < 0.5 ? 0xff6a4a : 0xb070ff, color2: 0xffd27a, count: 2, speed: 0.4, up: 1.4, size: 0.42, life: 0.9, gravity: 1.5 });
    this.trail.push({ x, z, t: 2.6 });
    if (this.trail.length > 40) this.trail.shift();
  }
  updateTrail(dt) {
    if (!this.trail.length) return;
    const P = this.player.pos;
    this._trT = (this._trT || 0) - dt;
    const emit = this._trT <= 0;
    if (emit) this._trT = 0.12;
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const q = this.trail[i];
      q.t -= dt;
      if (q.t <= 0) { this.trail.splice(i, 1); continue; }
      if (emit && Math.random() < 0.35) this.fx.burst(new THREE.Vector3(q.x + rand(-0.2, 0.2), this.groundAt(q.x, q.z) + 0.05, q.z + rand(-0.2, 0.2)), { color: Math.random() < 0.5 ? 0xff6a4a : 0xb070ff, color2: 0xffd27a, count: 1, speed: 0.3, up: 1.2, size: 0.4 * Math.min(1, q.t), life: 0.6, gravity: 1.2 });
      if (!this.battle && !this.cinema && Math.hypot(P.x - q.x, P.z - q.z) < 0.75) {
        if (this.burnT <= 0) {
          this.fx.number(this.player.headPos(), 'あちっ！', 'word');
          audio.sfx('fire', { pitch: 1.4 });
          if (this.hintOnce('trail')) this.hud.hint('炎の足あとをふんでしまった！ しばらく戦いの始めに魔獣が<b>「やけど」</b>になる', 4);
        }
        this.burnT = 8;
      }
    }
  }
  // ヤミキバ：見つけると赤い線の上を一直線に突撃。よけると馬がつまずいて騎士が落ちる
  chargerBehavior(wl, dt, d, wary) {
    const a = wl.actor;
    switch (wl.state) {
      case 'aim':
        a.speedNow = 0; wl.st -= dt; a.face(wl.ch.yaw);
        if (wl.st <= 0) { wl.state = 'charge'; wl.st = 0; wl.hitDone = false; a.lockT = 0; audio.sfx('charge'); }
        return true;
      case 'charge': {
        const C = wl.ch;
        wl.st += dt;
        const ox = a.pos.x, oz = a.pos.z;
        a.move(C.dx, C.dz, 15, dt, this);
        const moved = Math.hypot(a.pos.x - ox, a.pos.z - oz);
        C.done += moved;
        if (Math.random() < 0.7) this.fx.burst(a.pos.clone().setY(a.pos.y + 0.2), { color: 0x6a5a7a, count: 2, speed: 1.5, up: 0.8, size: 0.4, life: 0.4 });
        if (!wl.hitDone && d < 1.6 && this.canAmbush()) {
          wl.hitDone = true; this.clearTele(wl);
          this.startBattle([wl], { ambush: true });
          if (this.hintOnce('charge_hit')) setTimeout(() => this.hud.hint('突撃をよけきれなかった！ ヤミキバの突撃は<b>横へよける</b>と、馬がつまずいて騎士が落ちる', 5), 2600);
          return true;
        }
        if (C.done >= C.len || (wl.st > 0.15 && moved < 15 * dt * 0.3) || wl.st > 2.0) {
          this.clearTele(wl);
          wl.state = 'stumble'; wl.st = 3.6; wl.noEngage = false;
          a.speedNow = 0;
          if (a.model.has('stumble')) a.once('stumble', { hold: 2.6 });
          this.alertMark(wl, '！？');
          this.fx.burst(a.pos.clone().setY(a.pos.y + 0.3), { color: 0x8a7a8a, count: 16, speed: 3, up: 1.2, size: 0.45, life: 0.6 });
          audio.sfx('stomp');
          if (this.hintOnce('charge_dodge')) this.hud.hint('よけた！ 馬がつまずいて、騎士が落ちている。<b>いまのうちに</b>戦いを始めよう', 4);
        }
        return true;
      }
      case 'stumble':
        a.speedNow = 0; wl.st -= dt;
        if (wl.st <= 0) { wl.state = 'wander'; wl.cd = rand(5, 8); a.lockT = 0; }
        return true;
      default:
        wl.cd -= dt;
        wl.noEngage = false;
        if (!wary && d < 12 && wl.cd <= 0 && wl.state !== 'flee' && this.canAmbush()) { this.chargeAim(wl); return true; }
        if (d < 16 && this.hintOnce('kiba')) this.hud.hint('ヤミキバが見回りをしている……。見つかると一直線に突撃してくる。<b>赤い線</b>が出たら横へよけよう', 4.5);
        this.wander(wl, dt);
        return true;
    }
  }
  chargeAim(wl) {
    const a = wl.actor, P = this.player;
    const dx = P.pos.x - a.pos.x, dz = P.pos.z - a.pos.z, l = Math.hypot(dx, dz) || 1;
    const len = Math.min(18, l + 6);
    wl.ch = { dx: dx / l, dz: dz / l, len, done: 0, yaw: Math.atan2(dx, dz) };
    wl.state = 'aim'; wl.st = 1.1; wl.noEngage = true;
    a.face(wl.ch.yaw, true);
    if (a.model.has('neigh')) a.once('neigh');
    wl.tele = this.fx.telegraph(a.pos.clone(), { shape: 'line', dir: wl.ch.yaw, length: len, width: 2.2, dur: 1.1 });
    this.alertMark(wl, '！');
    audio.sfx('cry', { pitch: wl.sp.cry });
  }
  // カラヨロイ：持ち場に近づくと向かってくる。持ち場から離れると戻る（離れるほど弱い）
  sentinelBehavior(wl, dt, d) {
    const a = wl.actor, P = this.player;
    if (wl.post == null) { this.wander(wl, dt); return true; }
    const q = this.pts.posts[wl.post];
    const dp = Math.hypot(a.pos.x - q[0], a.pos.z - q[2]);
    const pd = Math.hypot(P.pos.x - q[0], P.pos.z - q[2]);
    switch (wl.state) {
      case 'post':
        a.speedNow = 0; a.face(q[3]);
        if (pd < 7.5 && this.partnerOk() && !this.busyNow()) {
          wl.state = 'chase'; a.lockT = 0; a.model.play('idle', { fade: 0.2, force: true });
          this.alertMark(wl, '！'); audio.sfx('shake', { pitch: 0.7 });
          if (this.hintOnce('post')) this.hud.hint('カラヨロイが持ち場から動きだした！ 持ち場から<b>はなれるほど</b>、鎧がぐらついて弱くなる', 4.5);
        }
        return true;
      case 'chase':
        if (dp > 10 || pd > 13) { wl.state = 'return'; return true; }
        if (d > 1.6) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 1.25, dt, this); else { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); }
        if (dp > 6 && Math.random() < dt * 4) this.fx.burst(a.centerPos(), { color: 0xa774ff, count: 1, speed: 1, up: 0.5, size: 0.3, life: 0.5, gravity: 0 });
        return true;
      case 'return':
        if (dp < 0.4) { a.face(q[3]); this.postStand(wl); return true; }
        a.move(q[0] - a.pos.x, q[2] - a.pos.z, a.walkSpeed * 1.1, dt, this);
        if (pd < 4 && dp < 8) wl.state = 'chase';
        return true;
      default:
        wl.state = 'return';
        return true;
    }
  }
  // マガエル：毒の沼の真ん中に座って動かない。沼が乾いた一瞬がねらい目
  frogBehavior(wl, dt, d) {
    const a = wl.actor;
    if (wl.state !== 'sit') return false;
    a.speedNow = 0;
    const dry = this.swamp.dry;
    if (a.lockT <= 0 && Math.random() < dt * (dry ? 0.12 : 0.3)) {
      const an = dry ? 'idle2' : (Math.random() < 0.5 ? 'croak' : 'puff');
      if (a.model.has(an)) a.once(an);
    }
    if (!dry && Math.random() < dt * 1.5) this.fx.rise(a.pos.clone().setY(a.pos.y + 0.2), { color: 0xa774ff, count: 1, radius: 1.2, size: 0.3, life: 0.9, speed: 0.7 });
    if (d < 14 && this.hintOnce('frog')) this.hud.hint('マガエルが毒の沼の真ん中に座っている。沼に入ると<b>「どく」</b>になる……。ときどき沼が<b>乾く</b>らしい', 4.5);
    return true;
  }
  // ジャリュウ：目が合うとほえて、邪炎（扇）を吐く。よけるとうずくまる
  jaryuBehavior(wl, dt, d, wary) {
    const a = wl.actor, P = this.player;
    switch (wl.state) {
      case 'threat':
        a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); wl.st -= dt;
        if (wl.st <= 0) {
          wl.state = 'breath'; wl.st = 1.0;
          wl.br = { yaw: a.yaw, x: a.pos.x, z: a.pos.z };
          wl.tele = this.fx.telegraph(a.pos.clone(), { shape: 'cone', radius: 7.5, angle: 64, dir: a.yaw, dur: 1.0 });
          audio.sfx('windup', { pitch: 0.8 });
        }
        return true;
      case 'breath':
        a.speedNow = 0; wl.st -= dt;
        if (wl.st <= 0) {
          this.clearTele(wl);
          const B = wl.br;
          const dir = new THREE.Vector3(Math.sin(B.yaw), 0.05, Math.cos(B.yaw));
          for (let k = 0; k < 5; k++) setTimeout(() => { if (this.scene) this.fx.jet(a.headPos(), dir, { color: 0xa774ff, color2: 0xff5a7a, count: 6, speed: 11, spread: 0.45, size: 0.6, life: 0.55 }); }, k * 70);
          audio.sfx('fire', { pitch: 0.8 });
          const dx = P.pos.x - B.x, dz = P.pos.z - B.z, dd = Math.hypot(dx, dz);
          const inCone = dd < 7.8 && Math.abs(angleDiff(B.yaw, Math.atan2(dx, dz))) < 0.6;
          if (inCone && this.canAmbush()) {
            this.startBattle([wl], { ambush: true });
            if (this.hintOnce('ja_hit')) setTimeout(() => this.hud.hint('邪炎をよけきれなかった！ ジャリュウは<b>邪炎を吐き終わると</b>、数秒うずくまる', 5), 2600);
            return true;
          }
          wl.state = 'crouch'; wl.st = 3.6; wl.noEngage = false;
          this.alertMark(wl, '…');
          if (this.hintOnce('ja_dodge')) this.hud.hint('よけた！ ジャリュウが息を整えてうずくまっている。<b>いまのうちに</b>戦いを始めよう', 4);
        }
        return true;
      case 'crouch':
        a.speedNow = 0; wl.st -= dt;
        if (Math.random() < dt * 3) this.fx.rise(a.headPos(), { color: 0x6a4a7a, count: 1, radius: 0.2, size: 0.32, life: 0.8, speed: 0.8 });
        if (wl.st <= 0) { wl.state = 'wander'; wl.cd = rand(6, 9); }
        return true;
      default:
        wl.cd -= dt;
        wl.noEngage = false;
        if (!wary && d < 11 && wl.cd <= 0 && wl.state !== 'flee' && this.canAmbush()) {
          wl.state = 'threat'; wl.st = 0.9; wl.noEngage = true;
          if (a.model.has('threat')) a.once('threat');
          this.alertMark(wl, '！'); audio.sfx('growl', { pitch: wl.sp.cry });
          return true;
        }
        if (d < 15 && this.hintOnce('jaryu')) this.hud.hint('ジャリュウがこちらをにらんでいる……。近づくと<b>邪炎</b>を吐いてくる。赤い扇の外へよけよう', 4.5);
        this.wander(wl, dt);
        return true;
    }
  }
  // ゴウギュウ：鉄球を3回振り回す（近づくとはじかれる）。そのあと鉄球が地面にめりこんで抜けない
  flailBehavior(wl, dt, d, wary) {
    const a = wl.actor, P = this.player;
    switch (wl.state) {
      case 'spin':
        a.speedNow = 0; wl.st -= dt;
        a.faceTo(P.pos.x, P.pos.z);
        if (!wl.teleOn) {
          wl.teleOn = true; wl.hitT = 0.6; wl.hitDone = false;
          wl.tele = this.fx.telegraph(a.pos.clone(), { shape: 'circle', radius: 3.8, dur: 0.6 });
          if (a.model.has('whirl')) a.once('whirl', { speed: 1.1 });
        }
        wl.hitT -= dt;
        if (wl.hitT <= 0 && !wl.hitDone) {
          wl.hitDone = true; wl.tele = null;
          audio.sfx('swing', { pitch: 0.7 });
          this.fx.ring(a.pos, { color: 0xd9953f, radius: 3.8, life: 0.4, width: 0.3 });
          if (d < 3.9 && !this.battle) this.knockPlayer(a.pos, 'ぶんっ！');
        }
        if (wl.st <= 0) {
          wl.spinN++; wl.teleOn = false; wl.st = 1.15;
          if (wl.spinN >= 3) {
            wl.state = 'stuck'; wl.st = 4.2; wl.noEngage = false;
            if (a.model.has('attack2')) a.once('attack2', { hold: 3.4 });
            setTimeout(() => {
              if (!this.scene || wl.gone) return;
              audio.sfx('stomp'); engine.shake(0.12, 0.3);
              this.fx.burst(a.pos.clone().setY(a.pos.y + 0.2), { color: 0x8a6a4a, count: 18, speed: 3, up: 1.5, size: 0.45, life: 0.6 });
            }, 380);
            this.alertMark(wl, '！？');
            if (this.hintOnce('flail_stuck')) setTimeout(() => this.hud.hint('鉄球が地面にめりこんで抜けなくなった！ <b>いまのうちに</b>戦いを始めよう', 4), 500);
          }
        }
        return true;
      case 'stuck':
        a.speedNow = 0; wl.st -= dt;
        if (wl.st <= 0) { wl.state = 'wander'; wl.cd = rand(6, 9); a.lockT = 0; }
        return true;
      default:
        wl.cd -= dt;
        wl.noEngage = false;
        if (!wary && d < 8 && wl.cd <= 0 && wl.state !== 'flee' && this.canAmbush()) {
          wl.state = 'spin'; wl.st = 1.15; wl.spinN = 0; wl.teleOn = false; wl.noEngage = true;
          this.alertMark(wl, '！'); audio.sfx('growl', { pitch: wl.sp.cry });
          if (this.hintOnce('flail')) this.hud.hint('ゴウギュウが鉄球を振り回しはじめた！ <b>赤い円</b>の中にいると、はじき飛ばされる', 4.5);
          return true;
        }
        this.wander(wl, dt);
        return true;
    }
  }
  knockPlayer(from, msg) {
    const P = this.player;
    const dx = P.pos.x - from.x, dz = P.pos.z - from.z, l = Math.hypot(dx, dz) || 1;
    this.knock = { dx: dx / l, dz: dz / l, t: 0.35 };
    P.model.flash(0xffffff, 0.6);
    engine.shake(0.2, 0.3);
    audio.sfx('hit');
    if (msg) this.fx.number(P.headPos(), msg, 'word');
    if (this.hintOnce('flail_hit')) this.hud.hint('鉄球にはじき飛ばされた！ ゴウギュウは<b>3回まわすと</b>、鉄球が地面にめりこんで抜けなくなる', 4.5);
  }
  // アヤツリ：舞台で踊っている。拍手をするとお辞儀をして止まる
  danceTarget() {
    let best = null, bd = 9;
    for (const wl of this.wilds) {
      if (wl.gone || wl.guard != null || wl.sp.behavior !== 'stage_dance' || wl.state !== 'dance') continue;
      const d = wl.actor.dist(this.player);
      if (d < bd) { bd = d; best = wl; }
    }
    return best;
  }
  clap() {
    if (!this.danceTarget()) return;
    const P = this.player;
    if (P.model.has('wave')) P.once('wave', { speed: 1.5 });
    audio.sfx('cheer');
    for (let k = 0; k < 4; k++) setTimeout(() => audio.sfx('click', { pitch: 1.6 }), k * 140);
    let n = 0;
    for (const wl of this.wilds) {
      if (wl.gone || wl.guard != null || wl.sp.behavior !== 'stage_dance' || wl.state !== 'dance' || wl.actor.dist(P) > 12) continue;
      const a = wl.actor;
      wl.state = 'bow'; wl.st = 12; n++;
      a.lockT = 0; a.faceTo(P.pos.x, P.pos.z);
      if (a.model.has('idle2')) a.once('idle2');
      this.alertMark(wl, '♪');
      this.fx.burst(a.headPos(), { color: 0xffc8f0, color2: 0xffffff, count: 16, speed: 2, up: 1.5, size: 0.3, life: 0.8, gravity: 0, shape: 2 });
    }
    if (n && this.hintOnce('clap')) this.hud.hint('パチパチパチ！ アヤツリがうれしそうにお辞儀をした。いまなら<b>落ち着いたまま</b>戦える', 4);
  }
  danceBehavior(wl, dt, d) {
    const a = wl.actor;
    if (wl.state === 'dance') {
      a.speedNow = 0;
      // 人形の舞（skill の動き：糸に引かれて、かくかく1回転）をくり返す。ときどき鈴を鳴らす
      if (a.lockT <= 0) a.once(Math.random() < 0.8 ? 'skill' : 'attack1', { speed: rand(0.85, 1.1), hold: rand(0.2, 0.7) });
      if (Math.random() < dt * 2) this.fx.burst(a.headPos(), { color: 0xffc8f0, color2: 0xa774ff, count: 1, speed: 1, up: 1, size: 0.25, life: 0.6, gravity: 0, shape: 2 });
      if (d < 12 && this.hintOnce('dance')) this.hud.hint('アヤツリが舞台で踊っている！ 近くで<b>「拍手する」</b>と、お辞儀をして止まるらしい', 4.5);
      return true;
    }
    if (wl.state === 'bow') {
      a.speedNow = 0; wl.st -= dt;
      if (wl.st <= 0) wl.state = 'dance';
      return true;
    }
    return false;
  }
  // ギョロメ：高い所で見張る。正面にいるとにらまれて石化（少し動けない）。居眠り中とうしろからは平気
  gazeBehavior(wl, dt, d) {
    const a = wl.actor;
    let hy = 1.6;
    if (wl.perch != null) { const q = this.pts.perches[wl.perch]; hy = Math.max(0, q[1] + 0.25 - this.groundAt(q[0], q[2])); }
    a.yOffset += (hy + Math.sin(engine.time * 2 + wl.ph) * 0.12 - a.yOffset) * Math.min(1, dt * 3);
    a.speedNow = 0;
    wl.cd -= dt;
    switch (wl.state) {
      case 'watch':
        wl.wt -= dt;
        a.face(wl.base + Math.sin(engine.time * 0.7 + wl.ph) * 0.95);
        if (wl.wt <= 0) {
          wl.state = 'doze'; wl.st = rand(5, 7);
          if (a.model.has('idle2')) a.once('idle2');
          if (!wl.zz) wl.zz = this.fx.mark(() => a.headPos(), 'Zz', 'zz');
          return true;
        }
        if (wl.cd <= 0 && d < 11 && this.inGaze(wl) && !this.stoneT && !this.busyNow() && !this._chant && !this.nearRest(this.player.pos.x, this.player.pos.z, 6)) {
          wl.state = 'glare'; wl.st = 0.75;
          wl.glareYaw = a.yaw;
          if (a.model.has('stare')) a.once('stare');
          wl.tele = this.fx.telegraph(new THREE.Vector3(a.pos.x, this.groundAt(a.pos.x, a.pos.z), a.pos.z), { shape: 'cone', radius: 11, angle: 70, dir: a.yaw, dur: 0.75, color: 0xb070ff });
          this.alertMark(wl, '！'); audio.sfx('aim', { pitch: 0.7 });
        }
        if (d < 16 && this.hintOnce('gaze')) this.hud.hint('ギョロメが見張っている……。<b>正面</b>に立つとにらまれて、石のように固まってしまう。うしろから近づくか、居眠りを待とう', 5);
        return true;
      case 'glare':
        // にらむ向きは、予告の扇と同じ向きに止める
        a.face(wl.glareYaw, true);
        wl.st -= dt;
        if (wl.st <= 0) {
          this.clearTele(wl);
          if (d < 11.5 && this.inGaze(wl, 0.66, wl.glareYaw) && !this.battle && !this._chant && !this.busyNow()) this.petrify();
          wl.state = 'watch'; wl.cd = 3.5;
        }
        return true;
      case 'doze':
        wl.st -= dt;
        if (wl.st <= 0) { wl.state = 'watch'; wl.wt = rand(8, 12); if (wl.zz) { wl.zz.remove(); wl.zz = null; } }
        return true;
      default:
        wl.state = 'watch'; wl.wt = rand(6, 9);
        return true;
    }
  }
  inGaze(wl, half = 0.61, yaw = wl.actor.yaw) {
    const a = wl.actor, P = this.player.pos;
    return Math.abs(angleDiff(yaw, Math.atan2(P.x - a.pos.x, P.z - a.pos.z))) < half;
  }
  petrify() {
    const P = this.player;
    this.stoneT = 2.6; this.lockMove = true;
    P.model.flash(0x9a98a8, 1.0, 0.5);
    this.fx.number(P.headPos(), '石化！', 'word');
    this.fx.burst(P.centerPos(), { color: 0xb8b4c8, color2: 0xa774ff, count: 18, speed: 2.5, up: 1.2, size: 0.35, life: 0.6 });
    audio.sfx('debuff'); audio.sfx('shake', { pitch: 0.6 });
    if (this.hintOnce('stone')) this.hud.hint('にらまれて、体が石のように固まった！（少しのあいだ動けない）', 3.5);
  }
  updateStone(rdt) {
    if (!(this.stoneT > 0)) return;
    const P = this.player;
    this.stoneT -= rdt;
    P.model.flash(0x9a98a8, 0.72, 0.01);
    P.model.mixer.timeScale = 0;
    if (this.stoneT <= 0 || this.battle) {
      this.stoneT = 0; this.lockMove = false;
      P.model.mixer.timeScale = 1;
      P.model.flash(0x9a98a8, 0.72, 4);
      this.fx.burst(P.centerPos(), { color: 0xb8b4c8, count: 14, speed: 3, up: 1.5, size: 0.3, life: 0.5 });
      audio.sfx('shake');
    }
  }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) {
      this.freeSpots(wl);
      wl.gone = true;
      this.wilds = this.wilds.filter((x) => x !== wl);
      this.actors = this.actors.filter((a) => a !== wl.actor);
      if (wl.guard != null) { if (this.guards[wl.guard] === wl) this.guards[wl.guard] = null; this.guardBeaten(wl.guard, true); }
    }
    refreshQuest(this);
    if (!S.flags.w8clear && worldCleared(8)) {
      S.flags.w8clear = true;
      addItem('lantern_w8', 5);
      addTitle('魔界を歩む者');
      save();
      setTimeout(() => this.hud.hint('ネザリアの魔界の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>浄火ランタン</b>を5つもらった（称号「魔界を歩む者」）', 6), 3200);
    }
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    const need = this.W.doorSpecies || 5;
    if (this.w8Caught() >= need && !S.flags.hints.w8gate) {
      S.flags.hints.w8gate = true;
      setTimeout(() => { this.hud.hint(this.sealsN() >= 3 ? `${need}種類そろった！ <b>鎖の大橋の門</b>が開くはず…` : `世界8の魔獣を${need}種類倒した！ あとは<b>鎖の封印</b>（${this.sealsN()}/3）`, 5); this.nextGoal(); }, 2500);
    }
  }

  // ---------------------------------------------------------------- 戦闘まわり・天気
  elemBoost(elem) {
    if (this.netherDark) return elem === 'dark' || elem === 'light' ? 1.1 : 1;
    const w = S.world.weather;
    if (w === 'miasma') return elem === 'dark' ? 1.1 : 1;
    if (w === 'ember') return elem === 'fire' ? 1.15 : elem === 'water' ? 0.95 : 1;
    if (w === 'bloodmoon') return elem === 'dark' ? 1.15 : 1;
    return 1;
  }
  nearSpring() { return false; }
  weatherHint(w) {
    const msgs = {
      calm: '静かな魔界の空。遠くで、鎖のきしむ音がする……。',
      miasma: '<b>黒い霧</b>がたちこめた！ 外にいるだけで<b>穢れ</b>が少しずつたまる。右の「浄火」で清めよう。闇の技が強くなる日。',
      ember: '<b>紫炎の雨</b>が降りはじめた。火の技が強くなる日。クロホムラやマガエルが元気になる。',
      bloodmoon: '<b>赤い月</b>がのぼった……！ 魔獣たちが強くなり、<b>色ちがい</b>も出やすい。ジャリュウやユメクイが現れやすい夜。',
    };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4.5);
  }
  updateAmbient(rdt) {
    this.ambT -= rdt;
    if (this.ambT > 0) return;
    this.ambT = 0.25;
    const P = this.player.pos;
    // 地面の裂け目：紫の炎
    for (const v of this.pts.vents) {
      if (Math.hypot(P.x - v[0], P.z - v[2]) > 45 || Math.random() > 0.55) continue;
      this.fx.rise(new THREE.Vector3(v[0], v[1] + 0.2, v[2]), { color: Math.random() < 0.6 ? 0xb070ff : 0xff6ad0, count: 2, radius: 0.4, size: 0.34, life: 1.4, speed: 2.2 });
    }
    // 浄火台：金の火の粉
    for (const r of this.rests) {
      if (Math.hypot(P.x - r.pos[0], P.z - r.pos[2]) > 40 || Math.random() > 0.6) continue;
      this.fx.rise(new THREE.Vector3(r.pos[0], r.y + 1.0, r.pos[2]), { color: 0xffd890, count: 2, radius: 0.35, size: 0.3, life: 1.2, speed: 1.4 });
    }
    // 鎖の封印：紫の光の粒（解けたら金の光）
    this.pts.seals.forEach((s, i) => {
      if (Math.hypot(P.x - s[0], P.z - s[2]) > 45 || Math.random() > 0.6) return;
      const done = S.flags.w8seals[i];
      this.fx.rise(new THREE.Vector3(s[0] + rand(-1, 1), s[1] + rand(0.5, 3), s[2] + rand(-1, 1)), { color: done ? 0xffe0a0 : 0xa774ff, count: 1, radius: 0.4, size: 0.28, life: 1.4, speed: done ? 1.6 : 0.9 });
    });
    // 黒い霧のたまり：ときどき紫のもやが立ちのぼる
    for (const f of this.L.fogs) {
      if (Math.hypot(P.x - f[0], P.z - f[1]) > 50 || Math.random() > 0.5) continue;
      const an = Math.random() * 6.28, rr = Math.sqrt(Math.random()) * f[2] * 0.8;
      const x = f[0] + Math.cos(an) * rr, z = f[1] + Math.sin(an) * rr;
      if (this.hole && Math.hypot(x - this.hole.x, z - this.hole.z) < this.hole.r) continue;
      this.fx.rise(new THREE.Vector3(x, this.groundAt(x, z) + 0.6, z), { color: 0x4a2a6a, count: 1, radius: 0.8, size: 0.9, life: 2.2, speed: 0.5 });
    }
    // 毒の沼の泡
    const c = this.L.swamp.center;
    if (!this.swamp.dry && Math.hypot(P.x - c[0], P.z - c[1]) < 40) {
      const an = Math.random() * 6.28, rr = Math.sqrt(Math.random()) * 0.85;
      const x = c[0] + Math.cos(an) * this.L.swamp.rx * rr, z = c[1] + Math.sin(an) * this.L.swamp.rz * rr;
      this.fx.burst(new THREE.Vector3(x, this.L.swamp.level + 0.05, z), { color: 0x9af08a, color2: 0xa774ff, count: 2, speed: 0.6, up: 1.0, size: 0.25, life: 0.5, gravity: 0.5 });
    }
  }

  // ---------------------------------------------------------------- ボス：鎖の魔竜王ネザリオン
  async spawnBoss() {
    const lv = this.W.bossLv || 56;
    const mon = createMonster('netherion', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.netherion.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    this.actors.push(a);
    this.boss = { actor: a, mon };
    this.bossChains = []; this.bossSeal = null;
    a.model.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.userData.outlineOf ? o.userData.outlineOf.name : o.name;
      if (/^netherion_chain_\d/.test(n)) this.bossChains.push(o);
      if (/^netherion_seal_glow/.test(o.name)) this.bossSeal = o.material;
    });
    this.bossSleep();
  }
  /** 胸の封印の炎を光らせる（材質の「光」の値を直接変える） */
  sealGlow(k, col = '#ffd890') {
    const m = this.bossSeal;
    if (!m) return;
    m.userData.u.uFlashColor.value.set(col);
    m.userData.u.uFlash.value = Math.max(0, k);
  }
  bossSleep() {
    const A = this.boss.actor;
    A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
    A.yOffset = 0; A.baseAnim = 'idle';
    for (const m of this.bossChains || []) m.visible = true;
    if (A.model.has('sleep')) A.model.play('sleep', { loop: true, fade: 0.3, force: true }); else A.model.play('down', { loop: false, force: true });
    A.lockT = 1e9;
    for (const m of A.model.mats) { m.userData.u.uRim.value = 0.32; m.userData.u.uRimColor.value.set('#ffffff'); }
    this.sealGlow(0);
    if (this.bossZz) this.bossZz.remove();
    this.bossZz = this.fx.mark(() => A.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
  }
  async bossIntro() {
    if (this.bossState !== 'sleep') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。浄火台で休んでから来よう', 3.5);
      return;
    }
    // 闘技場のまわりの野生は、いったん離れてもらう
    const ar = this.pts.arena;
    for (const wl of [...this.wilds]) if (wl.guard == null && Math.hypot(wl.actor.pos.x - ar[0], wl.actor.pos.z - ar[1]) < 26) this.despawn(wl);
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
        // 紫の炎の柱にかこまれた玉座。鎖につながれて眠る魔竜王を遠くから
        const k = Math.min(1, t / 2.8);
        cam.position.set(C.x + fwd.x * 24 + side.x * (11 - k * 18), C.y + 9 - k * 3, C.z + fwd.z * 24 + side.z * (11 - k * 18));
        cam.lookAt(C.x, C.y + 1.8, C.z);
      } else if (cut === 2) {
        cam.position.set(C.x + fwd.x * 9 + side.x * 3.5, C.y + 2.8, C.z + fwd.z * 9 + side.z * 3.5);
        cam.lookAt(C.x, C.y + 2.4, C.z);
      } else if (cut === 3) {
        cam.position.set(C.x + fwd.x * 12 - side.x * 4, C.y + 1.2, C.z + fwd.z * 12 - side.z * 4);
        cam.lookAt(C.x, C.y + 4.6, C.z);
      } else {
        const ang = Math.atan2(fwd.x, fwd.z) + t * 0.32;
        cam.position.set(C.x + Math.sin(ang) * 18, C.y + 5.8, C.z + Math.cos(ang) * 18);
        cam.lookAt(C.x, C.y + 3, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('rumble');
    await W(2800);
    if (!skip.on) {
      // 鎖がきしみ、魔竜王が目をさます
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      if (A.model.has('wake')) A.model.play('wake', { loop: false, force: true });
      audio.sfx('shake', { pitch: 0.5 }); setTimeout(() => audio.sfx('shake', { pitch: 0.45 }), 300);
      this.sealGlow(0.55, '#c080ff');
      await W(1800);
    }
    if (!skip.on) {
      // 翼を広げて、王の咆哮。紫の炎が吹きあがる
      cut = 3; t = 0;
      if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
      audio.sfx('roar', { pitch: 0.55 }); engine.shake(0.5, 1.3);
      this.fx.burst(C.clone().setY(C.y + 3), { color: 0xa774ff, color2: 0x2a1438, count: 80, speed: 10, up: 3, size: 0.6, life: 1.6, gravity: -1 });
      this.fx.ring(C, { color: 0xc080ff, radius: 14, life: 1.0, width: 0.45 });
      await W(2200);
    }
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    this.sealGlow(0);
    audio.bgm('boss8');
    banner('鎖の魔竜王', 'ネザリオン', 2.4);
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
    A.lockT = 0; A.yOffset = 0; A.baseAnim = 'idle';
    A.model.play('idle', { fade: 0.3, force: true });
    for (const m of this.bossChains || []) m.visible = true;
    const ar = this.pts.arena;
    const center = new THREE.Vector3(ar[0], 0, ar[1]);
    this.netherDark = false; this.weakOn = false;
    const b = new Battle(this, { kind: 'boss', center, radius: this.pts.arenaR, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, bgm: 'boss8', onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    const e = this.pts.doorIn;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos((e[0] * 2 + A.pos.x) / 3, (e[2] * 2 + A.pos.z) / 3, this);
    await b.start();
    this.hud.hint('爪の振りおろし（円）・しっぽ（扇）・紫炎の息（扇）に注意！ 鎖につながれているうちは、玉座から遠くへは来られない', 5);
    // 第3段階の「ボスの影」の形を、先に読みこんでおく
    for (const id of SHADOW_IDS) loadGLB(modelUrl(id)).catch(() => {});
  }
  onNetherPhase(b, f, ph) {
    const A = f.actor;
    if (ph === 2) {
      for (const m of this.bossChains || []) m.visible = false;
      this.fx.burst(A.centerPos(), { color: 0x8a8098, color2: 0xc9a25a, count: 40, speed: 9, up: 3, size: 0.4, life: 1.2, shape: 2 });
      if (A.model.has('fly')) A.baseAnim = 'fly';
      audio.sfx('shake', { pitch: 0.5 }); audio.sfx('boom', { pitch: 1.3 });
      this.sky.lightning();
    } else if (ph === 3) {
      A.baseAnim = 'idle';
      this.netherDark = true;
      this.fx.ring(A.pos, { color: 0x6a2a9a, radius: this.pts.arenaR, life: 1.4, width: 0.6 });
      audio.sfx('rumble');
    }
  }
  /** 第3段階：これまでのボスの影が、闇の中から現れる（技は魔竜王が出す。影は見た目だけ） */
  onShadowKing(b, f, id) { this.spawnShade(id); }
  async spawnShade(id) {
    const sp = DB.species[id];
    if (!sp) return;
    const mon = createMonster(id, { level: 1, grade: 'B', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 0.9, pattern: 0, parts: {}, shiny: false, mutation: false } });
    let a;
    try { a = await MonsterActor.create(mon); } catch (e) { return; }
    if (!this.scene || !this.battle) { a.dispose(); return; }
    const B = this.boss?.actor, P = this.player.pos, ar = this.pts.arena, R = this.pts.arenaR;
    const bx = B ? B.pos.x : ar[0], bz = B ? B.pos.z : ar[1];
    let dx = bx - P.x, dz = bz - P.z;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    // 魔竜王のうしろ・画面の中ほどに見える所をさがす（魔竜王と重ならないよう、少し横へずらす）
    const v = new THREE.Vector3();
    const ndcX = (x, z) => { v.set(x, this.groundAt(x, z) + 2, z).project(this.camera); return v.z < 1 ? v.x : 9; };
    const bX = ndcX(bx, bz);
    let x = bx + dx * 4, z = bz + dz * 4, best = 1e9;
    for (const sd of [-6, -4.5, -3, 3, 4.5, 6]) {
      let cx = bx + dx * 4 - dz * sd, cz = bz + dz * 4 + dx * sd;
      const ox = cx - ar[0], oz = cz - ar[1], ol = Math.hypot(ox, oz);
      if (ol > R - 2) { cx = ar[0] + ox / ol * (R - 2); cz = ar[1] + oz / ol * (R - 2); }
      const nx = ndcX(cx, cz);
      const score = Math.abs(nx) + (Math.abs(nx - bX) < 0.22 ? 2 : 0) + (this._shadeSide === Math.sign(sd) ? 0.15 : 0);
      if (score < best) { best = score; x = cx; z = cz; this._shadeSideNext = Math.sign(sd); }
    }
    this._shadeSide = this._shadeSideNext;
    a.setPos(x, z, this);
    a.yOffset = 0.6;
    a.faceTo(P.x, P.z, true);
    a.visible = false;
    a.model.setOutlineVisible(false);
    for (const m of a.model.mats) {
      const u = m.userData.u;
      u.uTint.value.set('#3a2050'); u.uRim.value = 1.4; u.uRimColor.value.set('#d8a0ff');
      m.transparent = true; m.depthWrite = false; m.opacity = 0;
    }
    a.addTo(this.scene);
    const anim = ['roar', 'attack2', 'attack1', 'skill'].find((n) => a.model.has(n));
    if (anim) a.once(anim);
    this.shades.push({ a, t: 0, life: 3.4 });
    this.fx.rise(a.pos, { color: 0x6a3a9a, count: 30, radius: a.radius * 1.2, size: 0.5, life: 1.4, speed: 2 });
    audio.sfx('growl', { pitch: (sp.cry || 0.6) * 0.8 });
  }
  updateShades(dt) {
    for (const s of this.shades.slice()) {
      s.t += dt;
      s.a.update(dt, this);
      const k = s.t < 0.5 ? s.t / 0.5 : s.t > s.life - 0.8 ? Math.max(0, (s.life - s.t) / 0.8) : 1;
      for (const m of s.a.model.mats) m.opacity = 0.62 * k;
      if (s.t >= s.life) { s.a.removeFrom(this.scene); s.a.dispose(); this.shades = this.shades.filter((x) => x !== s); }
    }
  }
  onWeakPoint(b, f, on) {
    this.weakOn = on;
    this.sealGlow(on ? 0.6 : 0);
    for (const m of f.actor.model.mats) { m.userData.u.uRim.value = on ? 0.9 : 0.32; m.userData.u.uRimColor.value.set(on ? '#ffb070' : '#ffffff'); }
  }
  onWeakStop() { this.bossStops = (this.bossStops || 0) + 1; }
  updateBossFx(dt) {
    const f = this.battle?.enemies?.[0];
    if (!f) return;
    // 弱点の窓：胸の封印の炎が金色に明滅する（当たりの白い光より後に毎フレーム上書き）
    if (this.weakOn) this.sealGlow(0.5 + Math.sin(engine.time * 12) * 0.3);
    this._bfxT = (this._bfxT || 0) - dt;
    if (this._bfxT > 0) return;
    this._bfxT = 0.25;
    if (this.netherDark) {
      // 闇の戦場：足もとから黒いもやが立ちのぼり、ときどき紫の稲光
      const ar = this.pts.arena;
      for (let k = 0; k < 3; k++) {
        const an = Math.random() * 6.28, r = Math.sqrt(Math.random()) * this.pts.arenaR;
        const x = ar[0] + Math.cos(an) * r, z = ar[1] + Math.sin(an) * r;
        this.fx.rise(new THREE.Vector3(x, this.groundAt(x, z) + 0.1, z), { color: 0x3a1a52, count: 1, radius: 0.5, size: 0.8, life: 1.8, speed: 0.8 });
      }
      if (Math.random() < 0.05) { this.sky.lightning(); audio.sfx('thunder', { pitch: 0.7 }); }
    }
  }
  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onWeakPoint(battle, f, false);
    this.hud.setMode('cinema');
    A.yOffset = 0; A.baseAnim = 'idle';
    if (A.model.has('stun')) A.model.play('stun', { loop: true, force: true }); else A.model.play('down', { loop: false, force: true });
    A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.7 });
    this.netherDark = false;
    for (const s of this.shades) s.life = Math.min(s.life, s.t + 0.6);
    await wait(900);
    bigWord('魔竜王がしずまった！');
    const firstWin = !bossBeaten(8);
    (S.flags.bossWorld ||= {})[8] = true;
    S.flags.multiBoard8 = true;
    battle.giveRewards();
    const all8 = [1, 2, 3, 4, 5, 6, 7, 8].every((n) => bossBeaten(n));
    if (all8) S.flags.allBoss = true;
    const titles = [];
    if (addTitle('魔竜王を鎮めた者')) titles.push('魔竜王を鎮めた者');
    if (all8 && addTitle('八門の魔獣使い')) titles.push('八門の魔獣使い');
    const p3 = f.flags.p3Downs;
    if (p3 != null && (battle.allyDowns || 0) === p3 && addTitle('影を越えた者')) titles.push('影を越えた者');
    save();
    await wait(1800);
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk([
      '魔竜王の胸の封印の炎が、やさしい金色に変わっていく。玉座の鎖が、ひとつ、またひとつとほどけて消えた。',
      '紫の空に、千年ぶりの朝の光がさしこむ。魔界の黒い霧が、少しずつ晴れていく……。',
      all8 ? '──八つの世界のボスを、すべて鎮めた！ あなたの名は「八門の魔獣使い」として語りつがれるだろう。' : '──世界8のボスを鎮めた！ まだ鎮めていない世界のボスにも挑んでみよう。',
      '──街の掲示板に「四腕の魔将」のうわさが張り出された！（2〜4人で挑むマルチボス）',
      { who: 'ネザリオン', text: '……魔獣使いよ。わたしを闇へさそったのは、黒い太陽「蝕」の魔皇だ。' },
      { who: 'ネザリオン', text: '嘆きの尖塔の台に、魔皇の門が開いたはずだ。すべての黒幕は、その先にいる……。' },
      '──嘆きの尖塔の台に「蝕の門」が開いた！（ラスボスとの戦い）',
    ]);
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '静かになった魔竜王が、金色の目でじっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.boss8Caught = true; res.mon.appearance.scale = 0.36; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['魔竜王は大きな翼を広げると、玉座の上の空高くへ舞い上がっていった……。', '（また魔竜王の玉座に来れば、何度でも挑戦できます）']);
      this.fx.burst(A.pos.clone().setY(A.pos.y + 2), { color: 0xa774ff, color2: 0xffe0a0, count: 50, speed: 8, up: 6, size: 0.6, life: 1.3, gravity: -1 });
      audio.sfx('gust');
      const t0 = performance.now();
      await new Promise((res) => { const step = () => { const k = (performance.now() - t0) / 900; A.yOffset = k * k * 16; if (k < 1) requestAnimationFrame(step); else res(); }; step(); });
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
    this.netherDark = false; this.weakOn = false;
    for (const s of this.shades) { s.a.removeFrom(this.scene); s.a.dispose(); }
    this.shades = [];
    audio.bgm(this.pickBgm());
    this.bgmNow = this.pickBgm();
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
    if (res === 'boss' && this.fgate && !this.fgate.visible) {
      this.refreshFinaleGate();
      this.fx.pillar(this.fgate.position.clone(), { color: 0xff6a4a, height: 14, radius: 3, life: 2.2 });
    }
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
    const r = await this.hud.talk([{ who: '', text: '魔竜王に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して玉座の前から）', '浄火台へもどる'] }]);
    await engine.fade(true);
    if (!this.scene) return;
    if (r !== 0 || !this.boss) { await this.wakeAtRest(origActive); return; }
    for (const m of partyMons()) healFull(m);
    S.flags.kegare = 0;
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
    audio.bgm('boss8');
    audio.sfx('roar', { pitch: 0.55 });
    banner('もう一度', '鎖の魔竜王ネザリオン', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- 地図
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#1e1426' });
    this.makeMinimap((g, P, s, hasTop) => {
      const ring = (p, col, r) => { g.strokeStyle = col; g.beginPath(); g.arc(...P(p[0], p[2]), r * s, 0, Math.PI * 2); g.stroke(); };
      if (hasTop) {
        g.lineWidth = 0.9 * s;
        ring(L.points.warp, '#c8a0ff', 3.4);
        ring(L.points.door, '#e8a040', 3.2);
        return;
      }
      g.fillStyle = '#3a2e46'; g.fillRect(0, 0, 1024, 1024);
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.strokeStyle = '#120818'; g.lineWidth = 20 * s;
      g.beginPath(); L.chasm.forEach((c, k) => (k ? g.lineTo(...P(c[0], c[1])) : g.moveTo(...P(c[0], c[1])))); g.stroke();
      const sw = L.swamp;
      g.fillStyle = '#3e5a3a'; g.beginPath(); g.ellipse(...P(sw.center[0], sw.center[1]), sw.rx * s, sw.rz * s, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(30,10,40,.55)';
      for (const f of L.fogs) { g.beginPath(); g.arc(...P(f[0], f[1]), f[2] * s, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = '#6e5e7a'; g.lineWidth = 2.6 * s;
      g.beginPath(); L.route.forEach((c, k) => (k ? g.lineTo(...P(c[0], c[1])) : g.moveTo(...P(c[0], c[1])))); g.stroke();
      g.strokeStyle = '#a08060'; g.lineWidth = 3.4 * s;
      for (const [a, b] of L.mapLines) { g.beginPath(); g.moveTo(...P(a[0], a[1])); g.lineTo(...P(b[0], b[1])); g.stroke(); }
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: r.always || regs.includes(r.id) ? '#ffd890' : '#6a5a72', r: 2.6 }));
      this.pts.seals.forEach((s, i) => { if (!S.flags.w8seals[i]) d.push({ x: s[0], z: s[2], c: S.flags.w8keys[i] ? '#ffe070' : '#a774ff', r: 2.6 }); });
      for (const w of this.wilds) {
        if (w.gone || w.actor.dist(this.player) > 40) continue;
        if (w.guard != null) { d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff3a6a', r: 3.0 }); continue; }
        if (w.state === 'veil' || w.hidden) continue;
        d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      }
      return d;
    };
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle && !this.busyNow()) this.stillT += rdt; else this.stillT = 0;
    this.updateStone(rdt);
    // 鉄球ではじかれる
    if (this.knock) {
      const K = this.knock;
      K.t -= dt;
      if (!this.battle) P.move(K.dx, K.dz, 9, dt, this, { face: false });
      if (K.t <= 0 || this.battle) this.knock = null;
    }
    if (this.pureCd > 0) this.pureCd = Math.max(0, this.pureCd - rdt);
    if (this.burnT > 0) this.burnT -= rdt;
    if (this.poisonT > 0) this.poisonT -= rdt;
    this.updateHole(rdt);
    this.updateSwamp(dt);
    this.updateTrail(dt);
    if (!this.battle && !this.cinema) {
      for (const wl of [...this.wilds]) {
        if (wl.gone) continue;
        this.updateWild(wl, dt);
        if (!wl.gone && wl.guard == null && wl.actor.dist(P) > 100) this.despawn(wl);
      }
      this.spawnT -= rdt;
      if (this.spawnT <= 0) {
        this.spawnT = this.wilds.length < 6 ? 0.6 : 2.5;
        if (this.wilds.filter((w) => w.guard == null).length < DB.bal.wildMax) this.spawnWild();
      }
      this.checkRests();
      if (this.partner) this.fixPartner();
      if (!S.flags.w8door && this.doorReady()) {
        const f = this.pts.doorFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 12) this.openDoor();
      }
      if (this.boss) {
        const db = Math.hypot(P.pos.x - this.bossPos.x, P.pos.z - this.bossPos.z);
        if (this.bossState === 'calm' && db > 20) this.bossState = 'sleep';
        if (this.bossState === 'sleep' && db < 18 && !this.stoneT) this.bossIntro();
      }
      // 番人：離れているあいだに持ち場へもどす（休んだ・移動したあと）
      this.guardT -= rdt;
      if (this.guardT <= 0) {
        this.guardT = 2;
        for (let i = 0; i < 3; i++) {
          if (this.guards[i]) continue;
          const q = this.pts.sealFront[i];
          if (Math.hypot(P.pos.x - q[0], P.pos.z - q[2]) > 30) this.spawnGuardian(i);
        }
      }
    }
    if (this.battle && this.bossState === 'battle') this.updateBossFx(dt);
    if (this.fgateSwirl && this.fgate.visible) this.fgateSwirl.rotation.z -= dt * 1.1;
    this.updateShades(dt);
    this.updateKegare(rdt);
    this.fieldTick(dt);
    this.updateAmbient(rdt);
    const per = periodOf(S.world.hour);
    if (S.world.weather === 'bloodmoon' && per !== 'night' && !this.battle) this.rollWeather();
    const want = this.pickBgm();
    if ((per !== this.lastPeriod || want !== this.bgmNow) && !this.battle && this.bossState !== 'battle' && this.bossState !== 'intro') {
      this.lastPeriod = per; this.bgmNow = want;
      audio.bgm(want);
    }
    this.sky.setTime(S.world.hour);
    this.sky.setWeather(S.world.weather);
    this.sky.bloodTarget = S.world.weather === 'bloodmoon' ? 1 : 0;
    this.sky.doomTarget = this.netherDark ? 1 : 0;
    this.sky.violetBoost = this.netherDark ? 0.5 : 0;
    this.sky.update(dt, engine.time, P.pos);
    this.props.update(this.camera.position, P.pos);
    this.updateMats(rdt);
    if (this.clapIt) { this.clapIt.x = P.pos.x; this.clapIt.z = P.pos.z; }
    this.uiT -= rdt;
    if (this.uiT <= 0) { this.uiT = 0.2; this.refreshButtons(); }
  }

  async exit() {
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); if (wl.tele) wl.tele.remove(); }
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    for (const s of this.shades || []) { s.a.removeFrom(this.scene); s.a.dispose(); }
    this.shades = [];
    this.clearTraps();
    if (this.pureBtn) this.pureBtn.remove();
    if (this.kegBadge) this.kegBadge.remove();
    if (this.kegVig) this.kegVig.remove();
    if (this.player?.model?.mixer) this.player.model.mixer.timeScale = 1;
    this.lockMove = false;
    for (const m of this.fogMats || []) m.dispose();
    if (this.swampMesh) this.swampMesh.material.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
