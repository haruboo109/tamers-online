// 世界5「マーレの群島」：白砂の桟橋・珊瑚の浅瀬・椰子の島・潮だまりの磯・沈んだ都の入口（泡のトンネル）・泡のドームの都・深淵の大聖堂
// 潮の満ち引き（約6分。画面右の潮時計）：干潮で磯と石の道が現れ、満潮で泳ぐ所がふえる。深い所は泳いで進み、泳いでいるあいだは戦えない。
// 潮の鐘3つ（干潮のときだけ鳴る）で大聖堂への足場が浮かび、世界5の魔獣5種＋鐘3つで大聖堂の扉が開く。
// ボス：潮冠の海竜マーレディア（胸の大真珠の弱点・第2段階で大聖堂が水に沈む・うずしおと泡の牢）
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { FieldScene } from './field.js';
import { Sky, periodOf } from '../world/sky.js';
import { setupStatic, PropField } from '../world/props.js';
import { Heightfield } from '../world/terrain.js';
import { MonsterActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB, WORLDS, worldSpecies } from '../game/data.js';
import { S, partyMons, save, itemCount, addItem, restList, worldCleared, totalLanterns, setActive, addTitle, bossBeaten } from '../game/state.js';
import { createMonster, healFull } from '../game/monster.js';
import { refreshQuest, KANJI_NUM } from '../game/story.js';
import { bigWord, banner, flashScreen } from '../ui/hud.js';
import { clamp, rand, wait, angleDiff, smoothstep, lerp, h } from '../core/util.js';
import { go } from '../main.js';

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world5/layout.json', { cache: 'no-cache' }).then((r) => r.json()));
const TIDE = 360;                              // 潮の1周（秒）：満潮150・引き30・干潮150・満ち30
const UWC = new THREE.Color('#1a5a7a'), UWH = new THREE.Color('#7ad8f0'), UWTOP = new THREE.Color('#0a2a48');
const segT = (x, z, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
  const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / L2, 0, 1);
  return [Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)), t];
};
const dpolyXZ = (x, z, pts) => {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, segT(x, z, pts[i], pts[i + 1])[0]);
  return best;
};

/** 水の底の光のすじ（ドームと大聖堂の中。カメラのほうを向く板） */
class LightRays {
  constructor(scene, spots) {
    this.group = new THREE.Group();
    scene.add(this.group);
    const geo = new THREE.PlaneGeometry(1, 1); geo.translate(0, 0.5, 0);
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uC: { value: new THREE.Color('#cff6ff') }, uA: { value: 0 }, uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uC; uniform float uA, uT; varying vec2 vUv; void main(){ float e = 1.0 - abs(vUv.x - 0.5) * 2.0; float a = pow(max(e, 0.0), 1.6) * vUv.y * (0.65 + 0.35 * sin(uT * 0.8 + vUv.y * 3.0)); gl_FragColor = vec4(uC, a * uA * 0.55); }',
    });
    this.items = spots.map((s, i) => {
      const m = new THREE.Mesh(geo, this.mat);
      m.position.set(s[0], s[1], s[2]); m.scale.set(s[3], 13, 1); m.userData.ph = i * 1.7; m.renderOrder = 7;
      this.group.add(m);
      return m;
    });
  }
  update(t, cam, a) {
    this.mat.uniforms.uT.value = t; this.mat.uniforms.uA.value = a;
    this.group.visible = a > 0.01;
    if (!this.group.visible) return;
    for (const m of this.items) {
      m.rotation.set(0, Math.atan2(cam.position.x - m.position.x, cam.position.z - m.position.z), Math.sin(t * 0.2 + m.userData.ph) * 0.06);
    }
  }
  dispose() { this.group.parent && this.group.parent.remove(this.group); this.geo.dispose(); this.mat.dispose(); }
}

export class SeaScene extends FieldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 5;
    this.W = WORLDS[5];
    this.decks = [];
    this.seaLevel = 0;
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 16;
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 62, fogFar: 195, palette: 'sea', leaves: false, fireflies: false });
    const [wg, pg5, pg1] = await Promise.all([loadGLB('assets/models/env/world5.glb'), loadGLB('assets/models/env/props5.glb'), loadGLB('assets/models/env/props.glb')]);
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.seaMat = this.makeSeaMaterial();
    this.glassMat = this.makeGlassMaterial('#bff0ff');
    this.glassMat2 = this.makeGlassMaterial('#a8e4f8');
    this.doorMeshes = []; this.socketMeshes = []; this.bellGlows = []; this.stepMeshes = []; this.camBlockers = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      let m;
      if (n === 'w5_sea_trans') { o.material = this.seaMat; this.seaMesh = o; o.renderOrder = 1; }
      if (['w5_dome_trans', 'w5_tunnel_trans', 'w5_corridor_trans'].includes(n)) { o.material = this.glassMat; o.renderOrder = 6; }
      if (n === 'w5_cathedral_trans') { o.material = this.glassMat2; o.renderOrder = 6; }
      if (n === 'w5_door' || n === 'w5_door_ol') this.doorMeshes.push(o);   // 輪郭（_ol）もいっしょに動かす
      if ((m = /^w5_socket(\d)_glow/.exec(n))) this.socketMeshes[+m[1] - 1] = o;
      if ((m = /^w5_bell(\d)_glow/.exec(n))) this.bellGlows[+m[1] - 1] = o;
      if ((m = /^w5_step(\d)/.exec(n))) (this.stepMeshes[+m[1] - 1] ||= []).push(o);
      if (['w5_cathedral', 'w5_doorframe', 'w5_door', 'w5_city', 'w5_arch'].includes(n)) this.camBlockers.push(o);
    });
    this.ground = new Heightfield(L);
    this.water = { at: (x, z, g) => this.seaAt(x, z, g) };
    this.fx.surfaceAt = (x, z) => this.surfaceAt(x, z);
    // 桟橋の休み場の板（その上は乾いている）
    for (const it of L.instances.p_pierpost || []) this.decks.push({ x: it[0], z: it[2], top: it[1] + 0.44 });
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.groundAt(r.pos[0], r.pos[2]) }));
    const all = { scene: { traverse: (fn) => { pg5.scene.traverse(fn); pg1.scene.traverse(fn); } } };
    this.props = new PropField(all, L.instances, { chunk: 26, nearSmall: 46, far: 175, outlineDist: 60 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    this.pts = L.points;
    const P3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P3(L.points.warp);
    this.bossPos = P3(L.points.boss);
    // 大聖堂の中の水（第2段階で満ちる）
    const C = L.cathedral;
    const ag = new THREE.CircleGeometry(C.arenaR + 3.2, 48); ag.rotateX(-Math.PI / 2);
    this.arenaWater = new THREE.Mesh(ag, new THREE.MeshBasicMaterial({ color: 0x3aa8d8, transparent: true, opacity: 0.5, depthWrite: false }));
    this.arenaWater.position.set(C.center[0], C.floor - 0.8, C.center[1]);
    this.arenaWater.visible = false; this.arenaWater.renderOrder = 2;
    this.scene.add(this.arenaWater);
    this.arenaFlood = null;
    // 光のすじ（ドーム・大聖堂の中）
    this.rays = new LightRays(this.scene, L.rays || []);
    this.uw = 0;
    // 潮の鐘・足場・扉
    S.flags.w5bells ||= [0, 0, 0];
    if (S.world.tideT == null) S.world.tideT = 20;
    this.seaLevel = lerp(L.sea.hi, L.sea.lo, this.tideK());
    if (this.seaMesh) this.seaMesh.position.y = this.seaLevel;
    this.lastTide = this.tideState()[0];
    this.doorLine = [];
    if (!S.flags.w5door) this.doorLine = this.colliders.addLine(L.doorLine[0], L.doorLine[1], 0.7, 'door');
    this.stepsUp = this.bellsN() >= 3;
    this.gapLine = this.stepsUp ? [] : this.colliders.addLine(L.gapLine[0], L.gapLine[1], 0.7, 'gap');
    S.flags.w5bells.forEach((b, i) => this.setStep(i, !!b));
    this.setDoorOpen(!!S.flags.w5door);
    this.refreshBells();
    // 潮時計（小さな地図の下）
    this.tideEl = h('div', { class: 'tidebadge' }, h('span', { class: 't' }, ''), h('div', { class: 'bar' }, h('i')), h('span', { class: 'sw' }, ''));
    this.hud.mini.parentElement.appendChild(this.tideEl);
    // 出る場所（休み場から始めることもできる）
    let sp = L.points.spawn, rot = L.points.spawnRot;
    const startRest = params.from === 'rest' && this.rests.find((r) => r.id === params.rest);
    if (startRest) { sp = startRest.spawn; rot = startRest.rot || 0; }
    this.player.swimmer = true;
    if (this.partner) this.partner.swimmer = true;
    this.player.setPos(sp[0], sp[2], this);
    this.player.face(rot, true);
    this.placePartner();
    this.rig.yaw = rot + Math.PI; this.rig.snap(this.player.pos);
    // 野生の魔獣
    this.wilds = [];
    this.spawnT = 0.5;
    this.wary = new Map();
    this.stillT = 0; this.ambT = 0; this.swimming = false; this.potsUsed = new Set();
    this.lightningT = rand(5, 10);
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    this.bgmNow = null;
    audio.bgm(this.pickBgm());
    this.onWeather = (w) => this.weatherHint(w);
    this.bossState = 'none';
    if (!S.flags.boss5Caught) this.spawnBoss();
    refreshQuest(this);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0x9fe8ff, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xa8f5c8, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => this.areaBanner(), 900);
    if (!S.flags.w5intro) setTimeout(() => this.introTalk(), 2600);
  }

  areaBanner() { banner('世界5', 'マーレの群島', 2.6); }
  fieldBgm() { return this.pickBgm(); }
  pickBgm() {
    if (this.uw > 0.5) return 'undersea';
    if (S.world.weather === 'storm') return 'sea_storm';
    return periodOf(S.world.hour) === 'night' ? 'sea_night' : 'sea_day';
  }
  weatherTable() { return [{ w: 5, v: 'sunny' }, { w: 2, v: 'wind' }, { w: 2, v: 'rain' }, { w: 1.2, v: 'storm' }]; }
  hintOnce(k) { if (S.flags.hints['w5_' + k]) return false; S.flags.hints['w5_' + k] = true; return true; }
  busyNow() { return !!(this.cinema || this.menuOpen || this.hud.talking); }
  spawnPartner() { return super.spawnPartner().then(() => { if (this.partner) this.partner.swimmer = true; }); }

  async introTalk() {
    if (this.battle || this.cinema || S.flags.w5intro) return;
    S.flags.w5intro = true; save();
    await this.hud.talk([
      'まぶしいエメラルドの海と、白い砂の島々。波の音と、遠くで鳴くウミネコの声。',
      'ここは世界5「マーレの群島」。海の底の大聖堂に、潮の女王と呼ばれる海竜が眠っているという。',
      'この海は「潮の満ち引き」で姿を変える。右上の潮時計が「干潮」のときだけ、潮だまりの磯と石の道が現れる。',
      `大聖堂の扉を開けるには、世界5の魔獣を${this.W.doorSpecies || 5}種類倒して、干潮のときに「潮の鐘」を3つ鳴らすこと。`,
      '深い所は泳いで進めるけれど、泳いでいるあいだは戦えない。足のつく浅瀬で魔獣をさがそう。',
    ]);
    const i = S.flags.w5bells.findIndex((b) => !b);
    if (i >= 0) { const b = this.pts.bells[i]; this.setGoal(new THREE.Vector3(b[0], 0, b[2]), '潮の鐘'); }
    refreshQuest(this);
  }

  // ---------------------------------------------------------------- 材質
  makeSeaMaterial() {
    const C = this.L.dry.circles;
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uNight: { value: 0 }, uStorm: { value: 0 }, uSky: { value: new THREE.Color('#bfe8f0') },
        uDome: { value: new THREE.Vector4(C[0][0], C[0][1], C[0][2] + 0.25, 0) }, uCath: { value: new THREE.Vector4(C[1][0], C[1][1], C[1][2] + 0.25, 0) },
      },
      vertexShader: /* glsl */`uniform float uT, uStorm; varying vec2 vUv; varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vUv = uv;
          vec4 w = modelMatrix * vec4(position, 1.0);
          float a = 0.05 + uStorm * 0.22;
          w.y += (sin(w.x * 0.35 + uT * 1.1) * cos(w.z * 0.3 - uT * 0.9) + sin((w.x - w.z) * 0.6 + uT * 1.7) * 0.4) * a;
          vW = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uT, uNight, uStorm; uniform vec3 uSky; uniform vec4 uDome, uCath; varying vec2 vUv; varying vec3 vW;
        #include <fog_pars_fragment>
        void main(){
          if (distance(vW.xz, uDome.xy) < uDome.z || distance(vW.xz, uCath.xy) < uCath.z) discard;
          float dep = clamp(vUv.y, 0.0, 1.0);
          vec3 shal = vec3(0.50, 0.90, 0.86), mid = vec3(0.16, 0.64, 0.86), deep = vec3(0.06, 0.32, 0.62);
          vec3 c = mix(shal, mid, smoothstep(0.0, 0.35, dep));
          c = mix(c, deep, smoothstep(0.35, 1.0, dep));
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - clamp(abs(V.y), 0.0, 1.0), 3.0);
          c = mix(c, uSky, fres * 0.45);
          float w = sin(vW.x * 2.3 + uT * 1.7) * sin(vW.z * 2.1 - uT * 1.3) + sin((vW.x + vW.z) * 4.7 + uT * 2.9) * 0.4;
          c += vec3(1.0) * smoothstep(1.12, 1.38, w) * 0.32 * (1.0 - uNight * 0.7) * (1.0 - uStorm * 0.6);
          float foam = (1.0 - smoothstep(0.02, 0.09, dep)) * (0.55 + 0.45 * sin(uT * 2.0 + vW.x * 0.8 + vW.z * 0.6));
          c = mix(c, vec3(0.97, 1.0, 1.0), foam * 0.6);
          c = mix(c, c * vec3(0.55, 0.62, 0.7), uStorm * 0.55);
          c *= 1.0 - uNight * 0.55;
          float a = mix(0.5, 0.88, smoothstep(0.0, 0.6, dep)) + foam * 0.2;
          gl_FragColor = vec4(c, clamp(a, 0.0, 0.95));
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }
  makeGlassMaterial(tint) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uC: { value: new THREE.Color(tint) }, uT: { value: 0 } },
      vertexShader: /* glsl */`varying vec3 vN; varying vec3 vV; varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){ vN = normalize(normalMatrix * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; vV = -mvPosition.xyz; gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform vec3 uC; uniform float uT; varying vec3 vN; varying vec3 vV; varying vec3 vW;
        #include <fog_pars_fragment>
        void main(){
          float r = 1.0 - abs(dot(normalize(vN), normalize(vV)));
          float rim = pow(r, 2.2);
          float band = smoothstep(0.92, 1.0, sin(vW.x * 0.12 + vW.y * 0.2 - uT * 0.6) * 0.5 + 0.5);
          vec3 c = mix(uC, vec3(1.0), rim * 0.6 + band * 0.3);
          gl_FragColor = vec4(c, 0.06 + rim * 0.42 + band * 0.08);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }

  // ---------------------------------------------------------------- 潮
  tideT() { return (((S.world.tideT || 0) % TIDE) + TIDE) % TIDE; }
  /** 0＝満潮、1＝干潮 */
  tideK() {
    const t = this.tideT();
    if (t < 150) return 0;
    if (t < 180) return smoothstep(150, 180, t);
    if (t < 330) return 1;
    return 1 - smoothstep(330, 360, t);
  }
  tideState() {
    const t = this.tideT();
    if (t < 150) return ['high', 150 - t, t / 150];
    if (t < 180) return ['falling', 180 - t, (t - 150) / 30];
    if (t < 330) return ['low', 330 - t, (t - 180) / 150];
    return ['rising', 360 - t, (t - 330) / 30];
  }
  lowTide() { return this.tideK() > 0.95; }
  updateTideBadge() {
    const [st, left, prog] = this.tideState();
    const name = { high: '🌊 満潮', falling: '↘ 潮が引いていく', low: '🐚 干潮', rising: '↗ 潮が満ちてくる' }[st];
    const mm = Math.floor(left / 60), ss = Math.floor(left % 60);
    this.tideEl.querySelector('.t').textContent = `${name}　${mm}:${String(ss).padStart(2, '0')}`;
    this.tideEl.querySelector('.bar i').style.setProperty('--p', (prog * 100).toFixed(1) + '%');
    this.tideEl.querySelector('.sw').textContent = this.swimming ? '🏊 泳いでいる（戦えない）' : '';
    this.tideEl.classList.toggle('low', st === 'low' || st === 'falling');
    this.tideEl.classList.toggle('on', !this.battle && !this.cinema && this.hud.mode === 'explore');
  }

  // ---------------------------------------------------------------- 地面・海・当たり
  inDry(x, z) {
    const D = this.L.dry;
    for (const c of D.circles) if (Math.hypot(x - c[0], z - c[1]) < c[2]) return true;
    for (const [a, b, w] of D.lines) if (segT(x, z, a, b)[0] < w) return true;
    return false;
  }
  inMainDome(x, z) { const d = this.L.dome; return Math.hypot(x - d.center[0], z - d.center[1]) < d.r; }
  inGap(x, z) {
    const G = this.L.gap;
    const [d, t] = segT(x, z, G.a, G.b);
    return d < G.w && t > G.t[0] - 0.02 && t < G.t[1] + 0.02;
  }
  groundAt(x, z) {
    if (!this.ground) return 0;
    let y = this.ground.height(x, z);
    const L = this.L;
    if (!L) return y;
    const pr = L.pier;
    if (pr && segT(x, z, pr.a, pr.b)[0] < pr.w) y = Math.max(y, pr.top);
    for (const d of this.decks) if (Math.hypot(x - d.x, z - d.z) < 1.2) y = Math.max(y, d.top);
    if (this.stepsUp && this.inGap(x, z)) y = Math.max(y, L.gap.z);
    return y;
  }
  seaAt(x, z, ground) {
    const L = this.L;
    if (!L) return null;
    const C = L.cathedral;
    if (this.arenaFlood != null && Math.hypot(x - C.center[0], z - C.center[1]) < C.wallR) {
      return this.arenaFlood > ground ? { level: this.arenaFlood, depth: this.arenaFlood - ground } : null;
    }
    if (this.inDry(x, z)) return null;
    const lv = this.seaLevel;
    return lv > ground + 0.01 ? { level: lv, depth: lv - ground } : null;
  }
  waterAt(x, z, ground) { return this.seaAt(x, z, ground); }
  onDeck(x, z) {
    const pr = this.L.pier;
    if (pr && segT(x, z, pr.a, pr.b)[0] < pr.w + 0.3) return true;
    return this.decks.some((d) => Math.hypot(x - d.x, z - d.z) < 1.4);
  }
  surfaceAt(x, z) { const g = this.groundAt(x, z); const w = this.seaAt(x, z, g); return w ? w.level : g; }
  depthAt(x, z) { const g = this.groundAt(x, z); const w = this.seaAt(x, z, g); return w ? w.depth : 0; }
  extraCollide(p, r, who) {
    const L = this.L;
    // 深淵の大聖堂：扉が開くまで中には入れない
    const C = L.cathedral;
    const dc = Math.hypot(p.x - C.center[0], p.z - C.center[1]);
    if (!S.flags.w5door && dc < C.wallR - 1.2) {
      const k = (C.wallR + 0.6) / Math.max(dc, 0.01);
      p.x = C.center[0] + (p.x - C.center[0]) * k; p.z = C.center[1] + (p.z - C.center[1]) * k;
    }
    // 水の魔獣は桟橋の上にはあがらない（戦闘中も）
    if (who && who._wl && who._wl.sp.aquatic && this.onDeck(p.x, p.z) && !this.onDeck(who.pos.x, who.pos.z)) { p.x = who.pos.x; p.z = who.pos.z; return; }
    if (!who || this.battle) return;
    const dep = this.depthAt(p.x, p.z), dep0 = this.depthAt(who.pos.x, who.pos.z);
    if (who === this.player) {
      // 沖は深すぎて泳いで行けない
      if (dep > L.sea.deep && dep > dep0) {
        p.x = who.pos.x; p.z = who.pos.z;
        const now = performance.now();
        if (!this._deepWarnT || now - this._deepWarnT > 4000) { this._deepWarnT = now; this.hud.hint('ここから先は深くて、泳いで行けない', 2.4); }
      }
      return;
    }
    const wl = who._wl;
    if (!wl || wl.gone || wl.wadeBack) return;        // 浅い所へもどる途中は、深さで止めない
    if (!wl.sp.aquatic) { if (!wl.sp.flying && dep > L.sea.swim - 0.05 && dep > dep0) { p.x = who.pos.x; p.z = who.pos.z; } }
    else if (dep < 0.3 && dep < dep0 && !this.inDry(p.x, p.z)) { p.x = who.pos.x; p.z = who.pos.z; }
    // 水の魔獣も、主人公が足のつく深さ（泳がずに戦える所）より先へは行かない（沖のナミノリルカは別）
    else if (wl.sp.id !== 'naminoriruka' && dep > L.sea.swim - 0.05 && dep > dep0) { p.x = who.pos.x; p.z = who.pos.z; }
  }

  // ---------------------------------------------------------------- 泳ぐ・浅瀬を歩く
  explore(dt, mv) {
    const P = this.player;
    const g = this.groundAt(P.pos.x, P.pos.z), w = this.seaAt(P.pos.x, P.pos.z, g);
    const dep = w ? w.depth : 0;
    const swim = dep > this.L.sea.swim;
    if (swim !== this.swimming) {
      this.swimming = swim;
      if (swim && this.hintOnce('swim')) this.hud.hint('深い所は<b>泳いで</b>進む。泳いでいるあいだは<b>戦えない</b>（足のつく所まで行こう）', 4.5);
    }
    if (mv.mag > 0.01) {
      const d = this.rig.toWorld(mv.x, mv.y);
      const run = mv.mag > 0.72 && !swim;
      let v = run ? P.runSpeed * Math.min(1, mv.mag) : P.walkSpeed * Math.max(0.45, mv.mag / 0.72);
      if (swim) v *= 0.62; else if (dep > 0.25) v *= 0.8;
      P.move(d.x, d.z, v, dt, this);
      this.playerRunning = run;
      this._idleT = 0;
      this._stepT = (this._stepT || 0) - dt;
      if (this._stepT <= 0) {
        this._stepT = swim ? 0.55 : run ? 0.3 : 0.45;
        if (w && dep > 0.12) {
          audio.sfx('splash', { pitch: swim ? 0.8 : 1.25 });
          this.fx.ring(new THREE.Vector3(P.pos.x, w.level, P.pos.z), { color: 0xeaf8ff, radius: swim ? 1.3 : 0.8, life: 0.6, width: 0.15, opacity: 0.6, y: 0.03 });
        } else audio.sfx('step', { vol: run ? 1 : 0.6 });
      }
    } else { P.speedNow = 0; this.playerRunning = false; this._idleT += dt; }
  }
  engageTarget() { return this.swimming ? null : super.engageTarget(); }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.2, label: '街へ', action: () => this.useWarp() });
    for (const r of this.rests) this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    p.bells.forEach((b, i) => this.addInteract({ x: b[0], z: b[2], r: 3.0, label: '鐘を鳴らす', show: () => !S.flags.w5bells[i], action: () => this.ringBell(i) }));
    this.addInteract({ x: p.whistle[0], z: p.whistle[2], r: 2.6, label: '口笛を吹く', action: () => this.whistle() });
    this.addInteract({ x: p.doorFront[0], z: p.doorFront[2], r: 3.8, label: '調べる', show: () => !S.flags.w5door, action: () => this.checkDoor(true) });
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  mapTitle() { return `世界5　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w5:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#9fe8ff', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。白砂の桟橋。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = r.always || regs.includes(r.id);
      out.push({ key: 'w5:' + r.id, name: ok ? r.name : '？？？（休み場）', short: ok ? r.name : '？', icon: '⚓', color: '#9fd8ff', x: r.spawn[0], z: r.spawn[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? '桟橋の休み場。休むと魔獣たちが元気になり、時間が進む。' : '' });
    }
    const f = L.points.doorFront, g = L.points.door;
    out.push({ key: 'w5:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#4FA6E8', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.w5door, lockText: '大聖堂の扉が開くと来られる', desc: S.flags.boss5Caught ? '深淵の大聖堂の扉の前。' : '深淵の大聖堂の扉の前。この奥で、潮の女王が眠っている。' });
    return out;
  }
  canReturnTown() { return !this.battle; }
  returnLabel() { return '街のワープ装置5の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 5, fadeColor: 'white' }); }
  async useWarp() {
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0x9fe8ff, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xd8f6ff, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', gate: 5, fadeColor: 'white' }), 700);
  }

  // ---------------------------------------------------------------- 潮の鐘・足場・大聖堂の扉
  bellsN() { return (S.flags.w5bells || []).filter(Boolean).length; }
  w5Caught() { return this.beatenIn(5); }   // 倒した種類（捕まえた種もふくむ）
  doorReady() { return this.w5Caught() >= (this.W.doorSpecies || 5) && this.bellsN() >= 3; }
  refreshBells() {
    this.bellGlows.forEach((g, i) => { if (g) g.visible = !!S.flags.w5bells[i]; });
    this.socketMeshes.forEach((m, i) => { if (m) m.visible = !!S.flags.w5bells[i] && !S.flags.w5door; });
  }
  setStep(i, up) { for (const m of this.stepMeshes[i] || []) m.position.y = up ? 0 : -8; }
  raiseStep(i) {
    const t0 = performance.now();
    audio.sfx('rumble');
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 2200), e = k * k * (3 - 2 * k);
      for (const m of this.stepMeshes[i] || []) m.position.y = -8 * (1 - e);
      if (k < 1 && this.scene) requestAnimationFrame(step);
    };
    step();
    if (this.bellsN() >= 3 && !this.stepsUp) { this.stepsUp = true; for (const c of this.gapLine) c.on = false; }
  }
  async ringBell(i) {
    if (S.flags.w5bells[i] || this.ringing) return;
    if (this.swimming) { this.hud.hint('泳ぎながらでは鐘を鳴らせない', 2.5); return; }
    if (!this.lowTide()) {
      await this.hud.talk(['貝がらと珊瑚でかざられた、古い潮の鐘。鐘の舌が潮にぬれて重い……。',
        '「潮の引くとき、鐘は歌う」と刻まれている。（潮時計が「干潮」のときに鳴らそう）']);
      return;
    }
    this.ringing = true;
    S.flags.w5bells[i] = 1;
    addItem('tide_bell', 1);
    const b = this.pts.bells[i];
    const pos = new THREE.Vector3(b[0], b[1] + 2.7, b[2]);
    audio.sfx('bell'); setTimeout(() => audio.sfx('bell', { pitch: 1.5 }), 700); setTimeout(() => audio.sfx('bell', { pitch: 1.26 }), 1300);
    this.refreshBells();
    this.fx.burst(pos, { color: 0xffe9a0, color2: 0x9fe8ff, count: 40, speed: 5, up: 3, size: 0.45, life: 1.0, shape: 2 });
    this.fx.ring(new THREE.Vector3(b[0], b[1], b[2]), { color: 0x9fe8ff, radius: 9, life: 1.4, width: 0.4 });
    engine.shake(0.15, 1.2);
    this.raiseStep(i);
    const n = this.bellsN();
    this.hud.hint(`潮の鐘を鳴らした！（${n}/3）　<b>潮の鈴</b>をもらった。海の底で、大聖堂への足場がひとつ浮かび上がった` + (n >= 3 ? '。<b>沈んだ回廊</b>が渡れるようになった！' : ''), 5);
    save();
    refreshQuest(this);
    const next = S.flags.w5bells.findIndex((x) => !x);
    if (next >= 0) { const nb = this.pts.bells[next]; this.setGoal(new THREE.Vector3(nb[0], 0, nb[2]), '潮の鐘'); }
    else if (this.doorReady()) this.setGoal(new THREE.Vector3(this.pts.doorFront[0], 0, this.pts.doorFront[2]), '深淵の大聖堂の扉');
    else this.setGoal(null);
    await wait(1200);
    this.ringing = false;
  }
  checkDoor(byTalk = false) {
    if (S.flags.w5door) return;
    if (this.doorReady()) { this.openDoor(); return; }
    if (byTalk) this.hud.talk(['青白い珊瑚石でできた大きな扉。三つの丸いくぼみが、鐘の音を待つように口を開けている。',
      `「${KANJI_NUM[this.W.doorSpecies || 5]}の海の魂と、三つの潮の鐘をそろえし者に、深淵の扉は開かれん」……倒した世界5の魔獣 ${this.w5Caught()}/${this.W.doorSpecies || 5}、鳴らした潮の鐘 ${this.bellsN()}/3`]);
  }
  async openDoor() {
    if (S.flags.w5door || this.opening) return;
    this.opening = true;
    S.flags.w5door = true; save();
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
      audio.sfx('bell', { pitch: 1.2 + i * 0.25 });
      this.fx.burst(new THREE.Vector3(s[0], s[1], s[2]), { color: 0xffe9a0, color2: 0xffffff, count: 22, speed: 3, up: 1.5, size: 0.35, life: 0.6, shape: 2 });
      await wait(600);
    }
    audio.sfx('unlock');
    flashScreen();
    audio.sfx('rumble'); engine.shake(0.3, 2.0);
    const t0 = performance.now();
    await new Promise((res) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 2000);
        for (const m of [...this.doorMeshes, ...this.socketMeshes]) if (m) m.position.y = -7.2 * k * k;
        if (Math.random() < 0.5) this.fx.rise(new THREE.Vector3(d[0] + rand(-2.5, 2.5), d[1], d[2] + rand(-2.5, 2.5)), { color: 0xeaf8ff, count: 3, radius: 0.4, size: 0.4, life: 1.2, speed: 2 });
        if (k < 1) setTimeout(step, 16); else res();
      };
      step();
    });
    for (const col of this.doorLine) col.on = false;
    this.setDoorOpen(true);
    bigWord('深淵の大聖堂の扉が開いた！');
    await wait(1600);
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore'); this.opening = false;
    refreshQuest(this);
    this.setGoal(this.bossPos.clone(), '深淵の大聖堂');
  }
  setDoorOpen(open) {
    for (const m of this.doorMeshes) { m.position.y = open ? -7.2 : 0; m.visible = !open; }
    this.socketMeshes.forEach((m) => { if (m && open) { m.visible = false; m.position.y = -7.2; } });
  }

  // ---------------------------------------------------------------- 口笛（ナミノリルカを呼ぶ）
  whistleSpot() {
    // 桟橋の先の、なるべく近い水の中（口笛を吹いた所から戦える距離に来るように）
    const pr = this.L.pier;
    const dx = pr.b[0] - pr.a[0], dz = pr.b[1] - pr.a[1], l = Math.hypot(dx, dz);
    for (let s = 2.4; s < 14; s += 0.25) {          // 桟橋のふち（水の魔獣が入れない所）より先
      const x = pr.b[0] + dx / l * s, z = pr.b[1] + dz / l * s;
      if (this.depthAt(x, z) > 0.45) return new THREE.Vector3(x, 0, z);
    }
    return null;
  }
  async whistle() {
    if (this.swimming || this.battle) return;
    audio.sfx('whistle');
    this.player.faceTo(this.pts.whistle[0] + 5, this.pts.whistle[2]);
    this.fx.burst(this.player.headPos(), { color: 0xffffff, color2: 0x9fe8ff, count: 8, speed: 1.5, up: 1.2, size: 0.3, life: 0.7, shape: 2 });
    const spot = this.whistleSpot();
    if (!spot) { this.hud.hint('潮が引いていて、桟橋のまわりが浅すぎる……。<b>満潮</b>のときに吹いてみよう', 3.5); return; }
    let ds = this.wilds.filter((w) => !w.gone && w.sp.id === 'naminoriruka' && w.state !== 'battle');
    if (!ds.length) {
      // 出す場所えらびは運しだいで失敗するので、何回かためす（晴れた昼に「返事がない」とならないように）
      for (let k = 0; k < 8 && !ds.length; k++) {
        const wl = await this.spawnWild('naminoriruka');
        if (wl) ds = [wl];
      }
    }
    if (!ds.length) { this.hud.hint('……返事がない。<b>晴れた昼</b>に、また口笛を吹いてみよう', 3.5); return; }
    for (const wl of ds) { wl.state = 'come'; wl.t = 20; wl.target = spot.clone(); this.alertMark(wl, '♪'); }
    if (this.hintOnce('whistle_ok')) this.hud.hint('口笛にこたえて、ナミノリルカが跳ねながら寄ってくる！', 3.5);
  }

  // ---------------------------------------------------------------- 野生の出現
  noSpawnAt(x, z, id) {
    const C = this.L.cathedral;
    if (Math.hypot(x - C.center[0], z - C.center[1]) < C.r + 2) return true;
    if (Math.hypot(x - this.warpPos.x, z - this.warpPos.z) < 14) return true;
    const dry = this.inDry(x, z);
    if (dry && !this.inMainDome(x, z)) return true;          // トンネルと回廊には出さない
    const s = DB.species[id];
    const dep = this.depthAt(x, z);
    // 同じ種がたくさん出すぎないように（沖のナミノリルカ・空のウミネコは2匹まで）
    if ((id === 'naminoriruka' || id === 'umineko') && this.wilds.filter((w) => !w.gone && w.sp.id === id).length >= 2) return true;
    if (s.aquatic) {
      if (id === 'naminoriruka') return false;              // 沖へ移す
      if (dry) return id !== 'yurumana';
      // 足のつく深さだけ（深すぎると、泳がないと近づけず戦えない）
      return dep < 0.4 || dep > this.L.sea.swim - 0.1;
    }
    if (s.flying) return false;
    return dep > 0.7;
  }
  spawnMult(s) {
    const low = this.tideK() > 0.5;
    if (s.id === 'yadoshiro') return low ? 2 : 0.4;
    if (s.id === 'sumidako') return low ? 1.5 : 0.8;
    if (s.id === 'pukutoge') return low ? 0.8 : 1.5;
    return 1;
  }
  onWildSpawn(wl) {
    const a = wl.actor, b = wl.sp.behavior;
    a._wl = wl;
    if (!wl.sp.flying) a.swimmer = true;
    if (b === 'pot_hide') this.potSetup(wl);
    else if (b === 'whistle') this.offshoreSetup(wl);
    else if (b === 'shiny_lure') { wl.state = 'sky'; wl.noEngage = true; a.yOffset = 6.5; wl.ang = Math.random() * 6.28; }
    else if (b === 'splash_shy' && periodOf(S.world.hour) === 'night') {
      wl.state = 'sleep';
      if (a.model.has('sleep')) a.model.play('sleep', { loop: true, fade: 0.3, force: true });
      a.lockT = 1e9;
      wl.zz = this.fx.mark(() => a.headPos(), 'Zz', 'zz');
    }
  }
  // スミダコ：壺の中にかくれる（光る物で出てくる）
  potSetup(wl) {
    const Pots = this.L.pots;
    let best = -1, bd = 1e9;
    // 満潮で沈んで、泳がないと届かない壺には入らない
    Pots.forEach((p, i) => { if (this.potsUsed.has(i) || this.depthAt(p[0], p[2]) > this.L.sea.swim - 0.15) return; const d = Math.hypot(p[0] - wl.actor.pos.x, p[2] - wl.actor.pos.z); if (d < bd) { bd = d; best = i; } });
    if (best < 0 || bd > 40) return;
    this.potsUsed.add(best);
    wl.pot = best;
    const p = Pots[best];
    wl.actor.setPos(p[0], p[2], this);
    wl.home.set(p[0], 0, p[2]);
    wl.state = 'pot'; wl.noEngage = true;
    if (wl.actor.model.has('peek')) wl.actor.model.play('peek', { loop: true, fade: 0, force: true });
    wl.actor.lockT = 1e9;
  }
  freePot(wl) { if (wl.pot != null) { this.potsUsed.delete(wl.pot); wl.pot = null; } }
  // ナミノリルカ：沖を跳ねている（届かない）
  offshoreSetup(wl) {
    const O = this.L.offshore;
    let best = O[0], bd = 1e9;
    for (const o of O) { const d = Math.hypot(o[0] - wl.actor.pos.x, o[2] - wl.actor.pos.z); if (d < bd) { bd = d; best = o; } }
    wl.actor.setPos(best[0] + rand(-3, 3), best[2] + rand(-3, 3), this);
    wl.home.set(best[0], 0, best[2]);
    wl.state = 'offshore'; wl.noEngage = true; wl.ang = Math.random() * 6.28; wl.leapT = rand(2, 5);
  }

  async startBattle(wls, opt = {}) {
    if (this.swimming) { this.hud.hint('泳いでいるあいだは戦えない……。<b>足のつく所</b>まで行こう', 2.6); return; }
    for (const wl of wls) {
      wl.actor.yOffset = 0; wl.hidden = false; wl.actor.obj.visible = true;
      if (wl.pot != null) this.freePot(wl);
      if (wl.state === 'curl' || wl.state === 'pot') { wl.actor.lockT = 0; wl.actor.model.play('idle', { fade: 0.2, force: true }); }
    }
    return super.startBattle(wls, opt);
  }
  trapStartFor(wl) {
    if (wl.window > 0) return { enemyStart: { status: 'stun', dur: 2.2, label: wl.sp.behavior === 'puff' ? 'しぼんだばかりで動けない！' : '城から出たばかり！' } };
    if (wl.state === 'near') return { enemyStart: { calm: true, label: '口笛にごきげん！', skipLabel: '口笛に聞きほれている' } };
    if (wl.state === 'out' && wl.sp.behavior === 'pot_hide') return { enemyStart: { calm: true, label: 'ガラス玉にごきげん！', skipLabel: 'ガラス玉に見とれている' } };
    return super.trapStartFor(wl);
  }
  despawn(wl) { this.freePot(wl); super.despawn(wl); }

  // ---------------------------------------------------------------- 野生の動き
  wildBehavior(wl, dt, { d, running, wary }) {
    const a = wl.actor, s = wl.sp, P = this.player;
    if (wl.window > 0) wl.window -= dt;
    // 潮が満ちて足のつかない深さになったら、浅い方へ寄る（泳がないと戦えない所に居つかないように）
    if (!s.flying && s.id !== 'naminoriruka') this.keepWadeable(wl, dt);
    switch (s.behavior) {
      case 'splash_shy': {
        // ユルマナ：水しぶきを立てて近づくと、しずんで逃げる。夜は浮いて眠る
        if (wl.state === 'sleep') {
          if (running && d < 6) { this.splashAway(wl, 'ユルマナが目をさまして、しずんでしまった！ 眠っている子には<b>そっと歩いて</b>近づこう'); return true; }
          if (d < 9 && this.hintOnce('yuru_sleep')) this.hud.hint('ユルマナがあおむけで浮かんで眠っている。眠ったまま戦いを始めると捕まえやすい', 4);
          return true;
        }
        if (running && d < 8 && wl.state !== 'flee') { this.splashAway(wl, 'ユルマナがしずんで逃げた！ 水しぶきを立てないように<b>歩いて</b>近づこう'); return true; }
        if (wl.state === 'wander' && Math.random() < dt * 0.08 && a.lockT <= 0) a.once('idle2');
        return false;
      }
      case 'fish_lure': {
        // ポケリカ：魚を持っていると寄ってくる。持っていないと飛び立つ
        if (itemCount('fish') > 0) {
          if (d < 16 && d > 2.2) {
            a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed, dt, this); wl.state = 'approach';
            if (this.hintOnce('pokerika_fish')) this.hud.hint('魚のにおいで、ポケリカがのしのし寄ってきた！', 3);
            return true;
          }
          return false;
        }
        if (d < 7 && !wl.leaving && !this.busyNow()) {
          wl.leaving = true; this.alertMark(wl); audio.sfx('wind', { pitch: 1.3 });
          this.fx.burst(a.centerPos(), { color: 0xffffff, color2: 0xf2b84a, count: 16, speed: 3, up: 3, size: 0.3, life: 0.8 });
          if (this.hintOnce('pokerika_fly')) this.hud.hint('ポケリカが飛び立ってしまった……。<b>魚（小魚の干物）</b>を持っていると、自分から寄ってくる', 4.5);
          setTimeout(() => { if (!wl.gone && wl.state !== 'battle') this.despawn(wl); }, 500);
        }
        return !!wl.leaving;
      }
      case 'whistle': return this.dolphinBehavior(wl, dt, d);
      case 'shiny_lure': return this.uminekoBehavior(wl, dt, d);
      case 'castle': case 'puff': {
        // ヤドシロは城に、プクトゲはトゲの玉に。もどった直後の数秒がねらい目
        const puff = s.behavior === 'puff';
        if (wl.state === 'curl') {
          a.speedNow = 0;
          if (wl.t <= 0) {
            wl.state = 'wander'; wl.noEngage = false; a.lockT = 0; a.model.play('idle', { fade: 0.3, force: true });
            wl.window = 4; this.alertMark(wl, puff ? 'しぼんだ！' : '出てきた！');
            if (this.hintOnce(puff ? 'puff_win' : 'castle_win')) this.hud.hint(puff ? 'しぼんだ！ <b>いまのうちに</b>戦いを始めると、しばらく動けない' : '城から出てきた！ <b>いまのうちに</b>戦いを始めると、しばらく動けない', 3.5);
          }
          return true;
        }
        if ((running && d < (puff ? 6 : 7)) || (puff && d < 2.0 && wl.window <= 0)) {
          wl.state = 'curl'; wl.t = puff ? 5 : 6; wl.noEngage = true; a.speedNow = 0;
          if (a.model.has('curl')) a.model.play('curl', { loop: true, fade: 0.15, force: true });
          a.lockT = 1e9;
          audio.sfx(puff ? 'bubble' : 'shake');
          this.alertMark(wl);
          if (this.hintOnce(puff ? 'puff' : 'castle')) this.hud.hint(puff ? 'プクトゲがぷくっとふくらんだ！ ふくらんでいるあいだは戦えない。<b>しぼむのを待とう</b>' : 'ヤドシロが城にこもってしまった……。<b>そっと待つ</b>と出てくる', 4);
          return true;
        }
        return false;
      }
      case 'charger': {
        // ツルギカジキ：泳いでいるあいだは突っこんでこない（足のつく所で突進してくる）
        if (this.swimming) return d < 14;
        if (d < 14 && this.hintOnce('kajiki')) this.hud.hint('ツルギカジキだ！ 一直線に突進してくる。<b>よけると剣が刺さって</b>動けなくなる', 4.5);
        return false;
      }
      case 'front_punch': {
        // ボクシャコ：正面から近づくと、いきなりパンチ
        if (this.swimming || wary) return false;
        const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
        const front = Math.abs(angleDiff(a.yaw, toP)) < 0.9;
        if (front && d < 6 && wl.state !== 'flee' && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 6) && !this.busyNow()) {
          this.alertMark(wl, '！'); this.startBattle([wl], { ambush: true });
          if (this.hintOnce('boku')) setTimeout(() => this.hud.hint('ボクシャコは<b>正面</b>から近づくとパンチしてくる。<b>横かうしろ</b>から近づこう', 4.5), 3000);
          return true;
        }
        if (wl.state === 'wander' && Math.random() < dt * 0.15 && a.lockT <= 0) a.once('idle2');
        return false;
      }
      case 'pot_hide': return this.potBehavior(wl, dt, d, running);
      case 'poison_near': {
        if (d < 8 && this.hintOnce('hirami')) this.hud.hint('ヒラミウシのあざやかな色は「さわると危ない」の合図。近くで攻撃すると<b>毒の粉</b>が飛ぶ', 4.5);
        return false;
      }
      default: return false;
    }
  }
  /**
   * 野生が、主人公の足のつく深さ（泳がずに戦える所）にいるようにする。
   * 潮が満ちると、干潮のときに出た魔獣の足もとが深くなり、泳がないと近づけない（＝戦えない）ことがあった
   */
  keepWadeable(wl, dt) {
    const a = wl.actor, s = wl.sp, sw = this.L.sea.swim;
    // 眠っている・こもっている子は、波にゆっくり流されて浅い方へ
    if (wl.drift) {
      const dx = wl.drift.x - a.pos.x, dz = wl.drift.z - a.pos.z, l = Math.hypot(dx, dz);
      if (l < 0.3 || this.depthAt(a.pos.x, a.pos.z) <= sw - 0.15) wl.drift = null;
      else { const st = Math.min(l, dt * 1.2); a.setPos(a.pos.x + dx / l * st, a.pos.z + dz / l * st, this); }
    }
    if (this.depthAt(a.pos.x, a.pos.z) <= sw - 0.05) { wl.wadeBack = false; wl.deepT = 0; return; }
    wl.deepT = (wl.deepT || 0) + dt;
    wl.wadeT = (wl.wadeT || 0) - dt;
    if (wl.wadeT > 0) return;
    wl.wadeT = 1.0;
    const st = wl.state;
    if (!['wander', 'sleep', 'curl', 'still'].includes(st)) return;
    const lo = s.aquatic ? 0.35 : 0;
    let best = null;
    for (const r of [2, 4, 7, 11, 16, 22, 30]) {
      for (let k = 0; k < 16; k++) {
        const an = (k / 16) * Math.PI * 2;
        const x = a.pos.x + Math.cos(an) * r, z = a.pos.z + Math.sin(an) * r;
        const dep = this.depthAt(x, z);
        if (dep >= lo && dep <= sw - 0.15 && (!this.inDry(x, z) || this.inMainDome(x, z))) { best = new THREE.Vector3(x, 0, z); break; }
      }
      if (best) break;
    }
    if (!best) return;
    wl.home.set(best.x, 0, best.z);
    // 岩などにはばまれて、しばらくたっても深い所から出られないときは、もぐって浅い所へ
    if (wl.deepT > 9) {
      this.splashFx(a.pos);
      a.setPos(best.x, best.z, this);
      this.splashFx(a.pos);
      wl.deepT = 0; wl.drift = null; wl.target = null; wl.wadeBack = false;
      return;
    }
    if (st === 'wander') { wl.target = best; wl.t = 5; wl.wadeBack = true; }
    else wl.drift = best;
  }
  splashAway(wl, hint) {
    audio.sfx('splash');
    this.fx.burst(wl.actor.pos.clone().setY(this.surfaceAt(wl.actor.pos.x, wl.actor.pos.z)), { color: 0x9ad6f2, color2: 0xffffff, count: 22, speed: 3, up: 3, size: 0.32, life: 0.7 });
    this.alertMark(wl);
    if (this.hintOnce('splash_' + wl.sp.id)) this.hud.hint(hint, 4.5);
    this.despawn(wl);
  }
  dolphinBehavior(wl, dt, d) {
    const a = wl.actor;
    a.yOffset = 0;
    if (wl.state === 'come') {
      const tg = wl.target;
      const dd = Math.hypot(tg.x - a.pos.x, tg.z - a.pos.z);
      // 浅瀬や島にはばまれて近づけないときは、大きく跳ねて桟橋の先へ
      if (dd > 3 && wl.t < 15) {
        a.setPos(tg.x + rand(-0.3, 0.3), tg.z + rand(-0.3, 0.3), this);
        if (a.model.has('leap')) a.once('leap');
        this.splashFx(a.pos); audio.sfx('splash');
      } else if (dd > 1.1 && wl.t > 0) { a.move(tg.x - a.pos.x, tg.z - a.pos.z, a.runSpeed * 0.8, dt, this); }
      else {
        wl.state = 'near'; wl.t = 14; wl.noEngage = false;
        wl.engageBonus = 1.8;             // 桟橋の上から届く（水に入らなくても「戦う」が出る）
        a.faceTo(this.player.pos.x, this.player.pos.z);
        if (a.model.has('whistle')) a.once('whistle');
        audio.sfx('cry', { pitch: wl.sp.cry });
      }
      wl.leapT -= dt;
      if (wl.leapT <= 0) { wl.leapT = rand(2.5, 4); if (a.model.has('leap')) a.once('leap'); this.splashFx(a.pos); }
      return true;
    }
    if (wl.state === 'near') {
      a.speedNow = 0;
      // 押されて流されたら、桟橋の先へもどる
      const tg = wl.target;
      if (tg && Math.hypot(tg.x - a.pos.x, tg.z - a.pos.z) > 1.0 && a.lockT <= 0) a.move(tg.x - a.pos.x, tg.z - a.pos.z, a.walkSpeed, dt, this);
      if (d < 14) a.faceTo(this.player.pos.x, this.player.pos.z);
      if (Math.random() < dt * 0.3 && a.lockT <= 0 && a.model.has('whistle')) a.once('whistle');
      if (wl.t <= 0) { wl.state = 'offshore'; wl.noEngage = true; wl.engageBonus = 0; }
      return true;
    }
    // 沖：家のまわりをぐるぐる泳いで、ときどき跳ねる
    wl.noEngage = true; wl.engageBonus = 0;
    wl.ang = (wl.ang || 0) + dt * 0.35;
    const tx = wl.home.x + Math.cos(wl.ang) * 6, tz = wl.home.z + Math.sin(wl.ang) * 6;
    a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed, dt, this);
    wl.leapT -= dt;
    if (wl.leapT <= 0) { wl.leapT = rand(4, 8); if (a.model.has('leap')) a.once('leap'); this.splashFx(a.pos); }
    if (d < 26 && this.hintOnce('dolphin')) this.hud.hint('沖でナミノリルカが跳ねている。とても届かない……。<b>桟橋の先で口笛</b>を吹くと寄ってくるらしい', 5);
    return true;
  }
  splashFx(p) {
    const y = this.surfaceAt(p.x, p.z);
    this.fx.burst(new THREE.Vector3(p.x, y, p.z), { color: 0xeaf8ff, color2: 0x9ad6f2, count: 14, speed: 3, up: 3.5, size: 0.32, life: 0.8 });
    this.fx.ring(new THREE.Vector3(p.x, y, p.z), { color: 0xffffff, radius: 2.2, life: 0.8, width: 0.2, opacity: 0.6, y: 0.03 });
  }
  uminekoBehavior(wl, dt, d) {
    const a = wl.actor, P = this.player;
    if (wl.state === 'landed') {
      a.yOffset = Math.max(0, a.yOffset - dt * 4);
      a.speedNow = 0;
      if (d < 12) a.faceTo(P.pos.x, P.pos.z);
      if (wl.t <= 0 && !this.busyNow()) { wl.state = 'sky'; wl.noEngage = true; }
      return true;
    }
    if (wl.state === 'descend') {
      const tx = P.pos.x + Math.sin(P.yaw) * 2.6, tz = P.pos.z + Math.cos(P.yaw) * 2.6;
      const dd = Math.hypot(tx - a.pos.x, tz - a.pos.z);
      if (dd > 0.8) a.move(tx - a.pos.x, tz - a.pos.z, a.runSpeed, dt, this);
      a.yOffset = Math.max(0, a.yOffset - dt * 2.6);
      if (a.yOffset < 0.2 && dd < 1.6) {
        wl.state = 'landed'; wl.t = 12; wl.noEngage = false; a.yOffset = 0;
        if (this.hintOnce('umineko_land')) this.hud.hint('ガラス玉の光をねらって、ウミネコが降りてきた！ いまなら戦える', 3.5);
      }
      if (itemCount('glassball') <= 0 || this.stillT < 0.5) { wl.state = 'sky'; }
      return true;
    }
    // 空：高く飛んで、家のまわりを回る（届かない）
    wl.noEngage = true;
    a.yOffset += (6.5 - a.yOffset) * Math.min(1, dt * 1.2);
    wl.ang = (wl.ang || 0) + dt * 0.4;
    const tx = wl.home.x + Math.cos(wl.ang) * 7, tz = wl.home.z + Math.sin(wl.ang) * 7;
    a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed * 1.2, dt, this);
    if (Math.random() < dt * 0.15) audio.sfx('cry', { pitch: wl.sp.cry });
    if (itemCount('glassball') > 0 && this.stillT > 2.0 && d < 20 && !this.swimming) { wl.state = 'descend'; this.alertMark(wl, '！？'); }
    else if (d < 20 && this.hintOnce('umineko')) this.hud.hint('ウミネコが空高く飛んでいる。光る物が好きらしい……（<b>ガラス玉</b>を持って立ち止まってみよう）', 5);
    return true;
  }
  potBehavior(wl, dt, d, running) {
    const a = wl.actor, P = this.player;
    if (wl.state === 'pot') {
      a.speedNow = 0;
      // 潮が満ちて壺が深く沈んだら、壺から出て浅い方へ（泳がないと届かない所で戦えなくならないように）
      if (this.depthAt(a.pos.x, a.pos.z) > this.L.sea.swim - 0.05) {
        this.freePot(wl);
        wl.state = 'wander'; wl.noEngage = false; a.lockT = 0; wl.t = 0;
        a.model.play('idle', { fade: 0.3, force: true });
        if (d < 20 && this.hintOnce('pot_tide')) this.hud.hint('潮が満ちて、スミダコが壺から出てきた！', 3);
        return false;
      }
      // 版7.5：壺のすぐそばまで来たら「戦う」で引っぱり出せる（ガラス玉がなくても戦える）
      wl.noEngage = !(d < 3.4 && !this.swimming);
      if (!wl.noEngage && this.hintOnce('pot_pull')) this.hud.hint('壺のそばで<b>「戦う」</b>を押すと、スミダコを引っぱり出して戦える！（<b>ガラス玉</b>を持って立ち止まると、ごきげんで出てくる）', 4.5);
      if (running && d < 6) { if (this.hintOnce('pot_run')) this.hud.hint('壺の中で何かがびくっと動いた……。<b>そっと</b>近づこう', 3); return true; }
      if (itemCount('glassball') > 0 && d < 7 && this.stillT > 1.6) {
        wl.state = 'out'; wl.t = 12; wl.noEngage = false; a.lockT = 0;
        a.model.play('idle', { fade: 0.3, force: true });
        a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, 1.5, 1.0, this);
        this.alertMark(wl, '♪');
        if (this.hintOnce('pot_out')) this.hud.hint('ガラス玉の光に、スミダコが足をのばして出てきた！ いまなら戦える', 3.5);
        return true;
      }
      if (d < 8 && this.hintOnce('pot')) this.hud.hint('壺から足が1本のぞいている……。光る物が好きらしい（<b>ガラス玉</b>を持って、壺のそばで立ち止まろう。すぐそばで「戦う」を押せば引っぱり出せる）', 5);
      return true;
    }
    if (wl.state === 'out') {
      if (d > 2.2 && d < 10) a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 0.5, dt, this); else a.speedNow = 0;
      if (wl.t <= 0 || (running && d < 4)) {
        wl.state = 'pot'; wl.noEngage = true;
        const p = this.L.pots[wl.pot] || [wl.home.x, 0, wl.home.z];
        a.setPos(p[0], p[2], this);
        if (a.model.has('peek')) a.model.play('peek', { loop: true, fade: 0.2, force: true });
        a.lockT = 1e9;
        audio.sfx('splash', { pitch: 1.4 });
      }
      return true;
    }
    return false;
  }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { this.freePot(wl); wl.gone = true; this.wilds = this.wilds.filter((x) => x !== wl); this.actors = this.actors.filter((a) => a !== wl.actor); }
    refreshQuest(this);
    if (!S.flags.w5clear && worldCleared(5)) {
      S.flags.w5clear = true;
      addItem('lantern_w5', 5);
      addTitle('群島の友');
      save();
      setTimeout(() => this.hud.hint('マーレの群島の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>潮騒ランタン</b>を5つもらった（称号「群島の友」）', 6), 3200);
    }
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    const need = this.W.doorSpecies || 5;
    if (this.w5Caught() >= need && !S.flags.hints.w5gate) {
      S.flags.hints.w5gate = true;
      setTimeout(() => this.hud.hint(this.bellsN() >= 3 ? `${need}種類そろった！ <b>深淵の大聖堂の扉</b>が開くはず…` : `世界5の魔獣を${need}種類倒した！ あとは<b>潮の鐘</b>（${this.bellsN()}/3）`, 5), 2500);
    }
  }

  // ---------------------------------------------------------------- 戦闘まわり
  /** 嵐は水の技が強い。雨も少し強い */
  elemBoost(elem) {
    const w = S.world.weather;
    if (w === 'storm') return elem === 'water' ? 1.15 : elem === 'fire' ? 0.9 : 1;
    if (w === 'rain') return elem === 'water' ? 1.05 : 1;
    return 1;
  }
  nearSpring() { return false; }
  weatherHint(w) {
    const msgs = { sunny: '海がエメラルド色に光る。沖でナミノリルカが跳ねているかも。', wind: '海風が強い。ウミネコの群れが飛びまわっている。', rain: '海面に雨の輪がひろがる。磯の壺から、何かが出てきそうだ。',
      storm: '嵐だ！ 大波が立ち、雷が鳴る。ツルギカジキが元気になる日。' };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4);
  }
  updateAmbient(rdt) {
    // 嵐の稲光
    if (S.world.weather === 'storm' && this.uw < 0.5) {
      this.lightningT -= rdt;
      if (this.lightningT <= 0) {
        this.lightningT = rand(6, 14);
        this.sky.lightning();
        setTimeout(() => audio.sfx('thunder'), 300 + Math.random() * 500);
      }
    }
    this.ambT -= rdt;
    if (this.ambT > 0) return;
    this.ambT = 0.2;
    const P = this.player.pos;
    // ドームの中：泡がのぼっていく
    if (this.uw > 0.5 && Math.random() < 0.8) {
      const a = Math.random() * 6.28, r = rand(2, 14);
      this.fx.rise(new THREE.Vector3(P.x + Math.cos(a) * r, P.y + rand(0, 1), P.z + Math.sin(a) * r), { color: 0xeaf8ff, count: 1, radius: 0.2, size: 0.22, life: 2.4, speed: 1.4 });
    }
    // 鳴らした鐘のまわりに、光の粒
    this.pts.bells.forEach((b, i) => {
      if (!S.flags.w5bells[i] || Math.hypot(P.x - b[0], P.z - b[2]) > 40 || Math.random() > 0.4) return;
      this.fx.rise(new THREE.Vector3(b[0] + rand(-1, 1), b[1] + 0.5, b[2] + rand(-1, 1)), { color: 0x9fe8ff, count: 1, radius: 0.3, size: 0.25, life: 1.4, speed: 1.2 });
    });
  }

  // ---------------------------------------------------------------- ボス：潮冠の海竜マーレディア
  async spawnBoss() {
    const lv = this.W.bossLv || 36;
    const mon = createMonster('marenadia', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.marenadia.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.boss = { actor: a, mon };
    a.model.root.traverse((o) => { if (o.isMesh && o.name === 'marenadia_pearl_glow') this.pearlMesh = o; });
    this.bossCol = this.colliders.addDyn(this.bossPos.x, this.bossPos.z, 3.0, 'boss');
    this.bossZz = this.fx.mark(() => a.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
  }
  async bossIntro() {
    if (this.bossState !== 'sleep') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。桟橋の休み場で休んでから来よう', 3.5);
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
        // 青い光の差す大聖堂。泡がひとつ、ふたつとのぼっていく
        const k = Math.min(1, t / 2.6);
        cam.position.set(C.x + fwd.x * (16 - k * 4) + side.x * 3, C.y + 3.8 - k * 1.2, C.z + fwd.z * (16 - k * 4) + side.z * 3);
        cam.lookAt(C.x, C.y + 1.4, C.z);
        if (Math.random() < 0.3) this.fx.rise(new THREE.Vector3(C.x + rand(-6, 6), C.y + 0.5, C.z + rand(-6, 6)), { color: 0xeaf8ff, count: 1, radius: 0.3, size: 0.3, life: 2.6, speed: 1.6 });
      } else if (cut === 2) {
        cam.position.set(C.x + fwd.x * 5.2 + side.x * 0.6, C.y + 2.6, C.z + fwd.z * 5.2 + side.z * 0.6);
        cam.lookAt(C.x + fwd.x * 0.5, C.y + 1.6, C.z + fwd.z * 0.5);
      } else if (cut === 3) {
        cam.position.set(C.x + fwd.x * 12 - side.x * 4, C.y + 1.6, C.z + fwd.z * 12 - side.z * 4);
        cam.lookAt(C.x, C.y + 2.6, C.z);
      } else {
        const ang = A.yaw + t * 0.4;
        cam.position.set(C.x + Math.sin(ang) * 15, C.y + 4.6, C.z + Math.cos(ang) * 15);
        cam.lookAt(C.x, C.y + 2.2, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('bubble');
    await W(2600);
    if (!skip.on) {
      // 金の目が開き、胸の真珠がゆっくり光る
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      if (this.pearlMesh) this.pearlMesh.scale.setScalar(1.3);
      for (let i = 0; i < 3; i++) setTimeout(() => { audio.sfx('weak', { pitch: 0.7 + i * 0.15 }); this.fx.burst(A.centerPos(), { color: 0xdff6ff, count: 8, speed: 1.2, up: 0.6, size: 0.3, life: 0.6 }); }, 250 + i * 420);
      await W(1800);
    }
    if (!skip.on) {
      // 水柱とともに身を起こし、冠のひれを広げる
      cut = 3; t = 0;
      if (this.pearlMesh) this.pearlMesh.scale.setScalar(1);
      A.model.play('wake', { loop: false, force: true });
      this.fx.pillar(A.pos.clone(), { color: 0x9fe8ff, height: 10, radius: 3.2, life: 1.6 });
      this.fx.burst(A.pos.clone().setY(A.pos.y + 0.5), { color: 0xeaf8ff, color2: 0x6ac8f0, count: 60, speed: 8, up: 6, size: 0.6, life: 1.3, gravity: 3 });
      audio.sfx('wave');
      await W(1400);
      audio.sfx('roar', { pitch: 1.05 }); engine.shake(0.5, 1.2);
      await W(1200);
    }
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    audio.bgm('boss5');
    banner('潮冠の海竜', 'マーレディア', 2.4);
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
    const C = this.L.cathedral;
    const center = new THREE.Vector3(C.center[0], 0, C.center[1]);
    const b = new Battle(this, { kind: 'boss', center, radius: C.arenaR, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, bgm: 'boss5', onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    const e = this.pts.doorIn;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos((e[0] * 2 + A.pos.x) / 3, (e[2] * 2 + A.pos.z) / 3, this);
    this.bossBubbled = false;
    await b.start();
    this.hud.hint('大波の帯と水の光線に注意！ <b>胸の大真珠が光ったら、3回攻撃</b>して大潮を止めよう', 4.8);
  }
  onBossPhase2() {
    // 大聖堂が水に沈む
    const C = this.L.cathedral;
    this.arenaFlood = C.floor - 0.6;
    this.arenaWater.visible = true;
    audio.sfx('wave'); audio.sfx('rumble');
    const t0 = performance.now();
    const rise = () => {
      if (this.arenaFlood == null) return;
      const k = Math.min(1, (performance.now() - t0) / 1800);
      this.arenaFlood = C.floor - 0.6 + 1.25 * k;
      this.arenaWater.position.y = this.arenaFlood;
      if (k < 1) requestAnimationFrame(rise);
    };
    rise();
  }
  onWeakPoint(b, f, on) {
    if (this.pearlMesh) this.pearlMesh.scale.setScalar(on ? 1.5 : 1);
    for (const m of f.actor.model.mats) { m.userData.u.uRim.value = on ? 0.9 : 0.32; m.userData.u.uRimColor.value.set(on ? '#9fe8ff' : '#ffffff'); }
  }
  onWeakStop() { this.bossStops = (this.bossStops || 0) + 1; S.flags.w5stops = (S.flags.w5stops || 0) + 1; }
  endFlood() {
    this.arenaFlood = null;
    this.arenaWater.visible = false;
  }
  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onWeakPoint(battle, f, false);
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.8 });
    await wait(900);
    bigWord('潮の女王が水面に伏した！');
    const firstWin = !bossBeaten(5);
    (S.flags.bossWorld ||= {})[5] = true;
    S.flags.multiBoard5 = true;
    battle.giveRewards();
    const titles = [];
    if (addTitle('深淵に届いた者')) titles.push('深淵に届いた者');
    if (!this.bossBubbled && addTitle('泡に囚われぬ者')) titles.push('泡に囚われぬ者');
    if ((S.flags.w5stops || 0) >= 3 && addTitle('潮を止めた者')) titles.push('潮を止めた者');
    save();
    await wait(1800);
    this.endFlood();
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk(['大聖堂の奥で、沈んでいた鐘がひとりでに鳴りひびいた。', '──街の世界6のワープ装置の封印がとけた！', '──街の掲示板に「外海の大いかだ」のうわさが張り出された！（2〜4人で挑むマルチボス）']);
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '弱った海竜が、じっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.boss5Caught = true; res.mon.appearance.scale = 0.42; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['マーレディアは真珠の光とともに、大聖堂の深い水の底へ沈んでいった……。', '（また大聖堂に来れば、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0x9fe8ff, count: 40, radius: 2.6 });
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
    this.endFlood();
    audio.bgm(this.pickBgm());
    const sleepAgain = () => {
      const A = this.boss.actor;
      A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
      A.model.play('sleep', { fade: 0.3, force: true }); A.lockT = 1e9;
      for (const m of A.model.mats) { m.userData.u.uRim.value = 0.32; m.userData.u.uRimColor.value.set('#ffffff'); }
      if (this.pearlMesh) this.pearlMesh.scale.setScalar(1);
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
    const r = await this.hud.talk([{ who: '', text: '潮冠の海竜に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して大聖堂の中から）', '休み場へもどる'] }]);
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
    A.model.play('wake', { loop: false, force: true });
    audio.bgm('boss5');
    audio.sfx('roar', { pitch: 1.05 });
    banner('もう一度', '潮冠の海竜マーレディア', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- 地図
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#4fa6d8' });
    this.makeMinimap((g, P, s, hasTop) => {
      const ring = (p, col, r) => { g.strokeStyle = col; g.beginPath(); g.arc(...P(p[0], p[2]), r * s, 0, Math.PI * 2); g.stroke(); };
      if (hasTop) {
        g.lineWidth = 0.9 * s;
        ring(L.points.warp, '#9fe8ff', 3.4);
        ring(L.points.door, '#9fe8ff', 3.0);
        return;
      }
      g.fillStyle = '#4fa6d8'; g.fillRect(0, 0, 512, 512);
      g.strokeStyle = '#f6e6c0'; g.lineWidth = 4 * s; g.lineJoin = 'round'; g.beginPath();
      L.route.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.fillStyle = '#9fe8ff'; g.beginPath(); g.arc(...P(L.dome.center[0], L.dome.center[1]), L.dome.r * s, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(...P(L.cathedral.center[0], L.cathedral.center[1]), L.cathedral.r * s, 0, Math.PI * 2); g.fill();
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: r.always || regs.includes(r.id) ? '#9fd8ff' : '#8a8a80', r: 2.6 }));
      this.pts.bells.forEach((b, i) => d.push({ x: b[0], z: b[2], c: S.flags.w5bells[i] ? '#ffe27a' : '#a89870', r: 2.4 }));
      for (const w of this.wilds) if (!w.gone && !w.hidden && w.state !== 'pot' && w.actor.dist(this.player) < 40) d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      return d;
    };
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    const L = this.L;
    // 潮（メニューや会話のあいだは止まる）
    if (!this.menuOpen && !this.hud.talking) S.world.tideT = ((S.world.tideT || 0) + rdt) % TIDE;
    this.seaLevel = lerp(L.sea.hi, L.sea.lo, this.tideK());
    if (this.seaMesh) this.seaMesh.position.y = this.seaLevel;
    const st = this.tideState()[0];
    if (st !== this.lastTide) {
      this.lastTide = st;
      if (!this.battle && !this.cinema) {
        if (st === 'falling') this.hud.hint('潮が引いてきた！ まもなく<b>干潮</b>。潮だまりの磯と石の道が姿を見せる', 4);
        else if (st === 'rising') this.hud.hint('潮が満ちてきた……。まもなく<b>満潮</b>。磯の石の道は泳がないと渡れなくなる', 4);
      }
    }
    this.baseUpdate(dt, rdt);
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle && !this.busyNow()) this.stillT += rdt; else this.stillT = 0;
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
      if (!S.flags.w5door && this.doorReady()) {
        const f = this.pts.doorFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 12) this.openDoor();
      }
      if (this.boss && this.bossState === 'sleep' && S.flags.w5door && P.dist(this.boss.actor) < 15) this.bossIntro();
      // 満潮の石の道は潮の流れが速い：泳いでいると押しもどされる
      if (this.swimming && this.tideK() < 0.5 && dpolyXZ(P.pos.x, P.pos.z, L.causeway) < 4.5) {
        const a = L.causeway[0], b = L.causeway[L.causeway.length - 1];
        const ta = Math.hypot(P.pos.x - a[0], P.pos.z - a[1]) < Math.hypot(P.pos.x - b[0], P.pos.z - b[1]) ? a : b;
        P.move(ta[0] - P.pos.x, ta[1] - P.pos.z, 3.2, dt, this, { face: false });
        if (this.hintOnce('current')) this.hud.hint('潮の流れが速くて、押しもどされる！ 石の道は<b>干潮</b>のときに渡ろう', 4.5);
      }
    }
    if (this.battle && this.bossState === 'battle') {
      for (const a of this.battle.allies) if (a.hasStatus('bubble')) this.bossBubbled = true;
    }
    this.fieldTick(dt);
    this.updateAmbient(rdt);
    // 水の底の都の中（ドーム・トンネル・回廊・大聖堂）
    const under = this.inDry(P.pos.x, P.pos.z) && P.pos.y < this.seaLevel - 1.2;
    this.uw += ((under ? 1 : 0) - this.uw) * Math.min(1, rdt * 1.5);
    const per = periodOf(S.world.hour);
    const want = this.pickBgm();
    if ((per !== this.lastPeriod || want !== this.bgmNow) && !this.battle && this.bossState !== 'battle' && this.bossState !== 'intro') {
      this.lastPeriod = per; this.bgmNow = want;
      audio.bgm(want);
    }
    this.sky.setTime(S.world.hour);
    this.sky.setWeather(S.world.weather);
    this.sky.update(dt, engine.time, P.pos);
    if (this.uw > 0.01) {
      // 水の底：空のかわりに、上の海の深い青が見える
      const k = this.uw, F = this.sky.fog, u = this.sky.u;
      F.color.lerp(UWC, k * 0.75);
      F.near = lerp(F.near, 12, k); F.far = lerp(F.far, 56, k);
      this.sky.hemi.color.lerp(UWH, k * 0.5);
      this.sky.sun.intensity *= 1 - 0.35 * k;
      u.uTop.value.lerp(UWTOP, k); u.uHor.value.lerp(UWC, k); u.uCloudCol.value.lerp(UWC, k);
      u.uSunVis.value *= 1 - k; u.uMoonVis.value *= 1 - k; u.uStars.value *= 1 - k;
    }
    this.props.update(this.camera.position, P.pos);
    const dim = 0.8 + this.sky.night * 0.45;
    if (this.props.mats.glow.userData.u.uDim) this.props.mats.glow.userData.u.uDim.value = dim;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = dim;
    const U = this.seaMat.uniforms;
    U.uT.value = engine.time;
    U.uNight.value = this.sky.night;
    U.uStorm.value += ((S.world.weather === 'storm' ? 1 : 0) - U.uStorm.value) * Math.min(1, rdt * 0.5);
    U.uSky.value.copy(this.sky.u.uHor.value);
    this.glassMat.uniforms.uT.value = engine.time; this.glassMat2.uniforms.uT.value = engine.time;
    this.rays.update(engine.time, this.camera, this.uw);
    this.wind = this.sky.windK;
    this._tideT = (this._tideT || 0) - rdt;
    if (this._tideT <= 0) { this._tideT = 0.25; this.updateTideBadge(); }
  }

  async exit() {
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); }
    this.clearTraps();
    if (this.bossZz) this.bossZz.remove();
    if (this.tideEl) this.tideEl.remove();
    if (this.rays) this.rays.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
