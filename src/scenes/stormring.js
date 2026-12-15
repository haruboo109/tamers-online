// マルチボス「嵐の雲上闘技場」：双頭の嵐竜ツインヴェルム（2〜4人。仲間が足りないときはAIの魔獣使いが入る）
// 風の首（体の右）と雷の首（体の左）に、それぞれ体力がある。当たった向きの首が受けとめる（正面は体力の多いほう、うしろは固いしっぽ）。
// 片方を先に倒すと、15秒後に残った首の力で生き返る。15秒以内に両方を倒すと勝ち。
// 嵐の絆：両はしの「嵐の柱」のあいだに光の帯を結び、2つの首を回復する。帯の上に人が立つと、回復が半分ずつ弱まる（帯の上は少しずつダメージ）。
// 双嵐（HP30%から）：竜巻と雷が戦場をおおう。ゆっくり動く「嵐の目」（金の輪）の中だけが安全。
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { makeToon } from '../core/toon.js';
import { WorldScene } from '../game/world.js';
import { Sky } from '../world/sky.js';
import { setupStatic } from '../world/props.js';
import { FlatGround } from '../world/terrain.js';
import { HumanActor, MonsterActor } from '../game/actors.js';
import { CoopBattle } from '../game/duel_coop.js';
import { DB } from '../game/data.js';
import { elementMult } from '../game/balance.js';
import { S, partyMons, save, addItem, addTitle, totalLanterns, setActive } from '../game/state.js';
import { createMonster, healFull, monName } from '../game/monster.js';
import { banner, bigWord } from '../ui/hud.js';
import { pick, rand, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';
import { coopRoleIndex, coopCrew, seatCrew, coopMonster, coopLook, aiNames, crewLine } from '../game/coop.js';

const ENTRY = { x: 0, z: 9.6 };
const BOSS_AT = { x: 0, z: -3.5 };
const HEADS = ['W', 'T'];
const HEAD_NAME = { W: '風の首', T: '雷の首' };
const HEAD_COL = { W: 0x6af5cc, T: 0xffe27a };
const REVIVE = 15;
const BAND_W = 2.8;
const EYE_R = 3.4;
const AI_PICKS = { tank: ['ishigarasu', 'sorakujira', 'geomaru'], breaker: ['tsurarakiba', 'haneryu', 'yamitonbo', 'raiwashi'], healer: ['fuwamee', 'nijisui', 'yukiwata'] };
const AI_NAMES = ['リク', 'ミナ', 'ゴウ', 'ハルカ', 'ソラ', 'カエデ', 'トワ', 'ナギ'];
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8'];
const other = (k) => (k === 'W' ? 'T' : 'W');
let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/stormring/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

// 光の帯・光の柱・竜巻（演出の重ね絵）
const FLOW_VS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BAND_FS = /* glsl */`uniform float uT, uK; uniform vec3 uA, uB; varying vec2 vUv;
  void main(){
    float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float core = smoothstep(0.0, 0.55, edge);
    float flow = 0.55 + 0.45 * sin((vUv.x * 26.0 - uT * 5.0)) * sin((vUv.x * 9.0 + uT * 2.3));
    vec3 c = mix(uA, uB, smoothstep(0.3, 0.7, vUv.x));
    float a = core * (0.42 + 0.5 * flow) * uK;
    gl_FragColor = vec4(mix(c, vec3(1.0), 0.35 * flow * core), a);
  }`;
const TWIST_FS = /* glsl */`uniform float uT, uK; varying vec2 vUv;
  void main(){
    float s = sin(vUv.x * 6.2832 * 3.0 + vUv.y * 9.0 - uT * 9.0);
    float band = smoothstep(0.1, 0.9, s * 0.5 + 0.5);
    float fade = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
    vec3 c = mix(vec3(0.5, 0.58, 0.68), vec3(0.93, 0.96, 1.0), band);
    gl_FragColor = vec4(c, (0.3 + 0.5 * band) * fade * uK);
  }`;

export class StormRingScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.r - 0.7, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 15.6, weather: 'storm', fogNear: 70, fogFar: 280, palette: 'skyisle', rain: true, leaves: false, fireflies: false, feathers: true });
    const g = await loadGLB('assets/models/env/stormring.glb');
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.cloudMat = this.makeCloudMaterial();
    this.pylonMat = {};
    this.root.traverse((o) => {
      let m;
      if (!o.isMesh) return;
      if (o.name === 'ring_cloud_trans') { o.material = this.cloudMat; o.renderOrder = 0; o.frustumCulled = false; }
      if ((m = /^ring_pylon([WT])_glow/.exec(o.name))) { const mt = makeToon({ glow: 1, rim: 0 }); o.material = mt; this.pylonMat[m[1]] = mt; }
    });
    this.pyl = { W: new THREE.Vector3(L.pylonW[0], 0, L.pylonW[1]), T: new THREE.Vector3(L.pylonT[0], 0, L.pylonT[1]) };
    this.ground = new FlatGround((x, z) => (Math.hypot(x, z) < L.r + 0.3 ? L.deck : -7));
    this.player.setPos(ENTRY.x, ENTRY.z, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.6; this.rig.maxDist = 12.5; this.rig.dist = 10.5; this.rig.snap(this.player.pos);
    this.camRadius = 25;          // 壁のない空の闘技場：カメラは外へ出てよい（柱は近くで透ける）
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: L.pad[0], z: L.pad[1], r: 2.4, label: '出る', action: () => this.leave() });
    this.makeFx();
    audio.bgm('sky_storm');
    this.team = [];
    this.farT = 2;
    await this.spawnBeast();
    setTimeout(() => this.lobby(), 700);
  }

  makeCloudMaterial() {
    return new THREE.ShaderMaterial({
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uLit: { value: new THREE.Color('#e8eef8') }, uShade: { value: new THREE.Color('#7a889e') } },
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
          // 嵐の雲海：速く流れる、暗いうねり
          vec2 p = vW.xz * 0.024 + vec2(uT * 0.012, uT * 0.005);
          float n = fbm(p) * 0.72 + fbm(p * 2.6 + 7.3 - vec2(uT * 0.02, 0.0)) * 0.4;
          float c = smoothstep(0.34, 0.82, n);
          vec3 col = mix(uShade, uLit, c);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }

  /** 光の帯（嵐の柱のあいだ）・首から柱への光・嵐の目の輪・竜巻2本 */
  makeFx() {
    const L = this.L;
    // 白い大理石の上でも見えるように、ふつうの重ね方（加算しない）で描く
    const add = { transparent: true, depthWrite: false, side: THREE.DoubleSide };
    const a = this.pyl.W, b = this.pyl.T;
    const len = a.distanceTo(b);
    this.bandMat = new THREE.ShaderMaterial({ ...add, uniforms: { uT: { value: 0 }, uK: { value: 1 }, uA: { value: new THREE.Color(0x1fc79a) }, uB: { value: new THREE.Color(0xf2b01e) } }, vertexShader: FLOW_VS, fragmentShader: BAND_FS });
    this.band = new THREE.Mesh(new THREE.PlaneGeometry(len, BAND_W, 48, 1), this.bandMat);
    this.band.rotation.order = 'YXZ';
    this.band.rotation.set(-Math.PI / 2, Math.atan2(-(b.z - a.z), b.x - a.x), 0);
    this.band.position.set((a.x + b.x) / 2, L.deck + 0.09, (a.z + b.z) / 2);
    this.band.visible = false;
    this.band.renderOrder = 3;
    this.scene.add(this.band);
    this.beams = {};
    for (const k of HEADS) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.22, 1, 8, 1, true), new THREE.MeshBasicMaterial({ ...add, color: k === 'W' ? 0x1fc79a : 0xf2b01e, opacity: 0.8, fog: false }));
      m.visible = false; m.renderOrder = 3;
      this.scene.add(m);
      this.beams[k] = m;
    }
    const ringMat = new THREE.MeshBasicMaterial({ ...add, color: 0xf2b01e, opacity: 0.95, fog: false });
    this.eyeRing = new THREE.Group();
    const r1 = new THREE.Mesh(new THREE.RingGeometry(EYE_R - 0.36, EYE_R, 56), ringMat);
    const r2 = new THREE.Mesh(new THREE.CircleGeometry(EYE_R - 0.36, 40), new THREE.MeshBasicMaterial({ ...add, color: 0xffe38a, opacity: 0.28, fog: false }));
    for (const r of [r1, r2]) { r.rotation.x = -Math.PI / 2; this.eyeRing.add(r); }
    this.eyeRing.visible = false; this.eyeRing.renderOrder = 3;
    this.scene.add(this.eyeRing);
    this.twMat = new THREE.ShaderMaterial({ ...add, uniforms: { uT: { value: 0 }, uK: { value: 1 } }, vertexShader: FLOW_VS, fragmentShader: TWIST_FS });
    this.twMeshes = [];
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 0.45, 7.5, 18, 6, true), this.twMat);
      m.visible = false; m.renderOrder = 3;
      this.scene.add(m);
      this.twMeshes.push(m);
    }
  }

  async spawnBeast() {
    const mon = createMonster('twinvelm', { level: 83, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.twinvelm.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(BOSS_AT.x, BOSS_AT.z, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.lockT = 1e9;
    if (a.model.has('sleep')) a.model.play('sleep', { loop: true, fade: 0, force: true });
    this.actors.push(a);
    this.beast = { actor: a, mon };
    // 首ごとの骨・メッシュ（倒れた首を暗くする）と、首だけをたらす重ねの動き
    const M = a.model;
    this.headBone = { W: M.root.getObjectByName('head_W'), T: M.root.getObjectByName('head_T') };
    this.headMats = { W: [], T: [] };
    M.root.traverse((o) => { const m = /^twinvelm_head([WT])/.exec(o.name || ''); if (m && o.isMesh && !/_ol$/.test(o.name) && o.material.userData.u) this.headMats[m[1]].push(o.material); });
    this.limp = {};
    for (const k of HEADS) {
      const src = M.clips['limp' + k];
      if (!src) continue;
      const re = new RegExp(`^(neck_${k}\\d|head_${k}|jaw_${k}|eye${k}_[LR]|crest_${k})\\.`);
      const clip = new THREE.AnimationClip('limp' + k + '_layer', src.duration, src.tracks.filter((t) => re.test(t.name)));
      const act = M.mixer.clipAction(clip);
      act.setLoop(THREE.LoopRepeat, Infinity);
      act.setEffectiveWeight(0);
      act.play();
      this.limp[k] = { act, w: 0 };
    }
  }

  // ---------------------------------------------------------------- 募集と役割
  async lobby() {
    if (this.battle || !this.beast) return;
    const intro = { who: '', text: '黒い雲の上に浮かぶ、白い大理石の闘技場。稲光のたびに、まんなかで眠る大きな双頭の竜が照らし出される。' };
    let r = coopRoleIndex(this.params, ['breaker', 'tank', 'bond', 'healer']);
    if (r != null) await this.hud.talk([intro]);
    else r = (await this.hud.talk([intro, { who: '', text: '掲示板の募集を見て、魔獣使いたちが集まってきた。いっしょに挑戦する？', choices: ['挑戦する', 'やめる'] }])) === 0 ? 0 : null;
    if (r == null) { this.leave(); return; }
    const role = 'breaker';
    this.myRole = role;
    await this.makeTeam(role);
    await this.hud.talk([
      crewLine(this.team),
      'みんなで同じ攻撃（白い箱の弾）をよけて、よけきった人だけが攻撃できる。HPがなくなったら1ラウンド休んで、HP30%でもどるよ。' + DB.bal.duel.coopRounds + 'ラウンドのうちに倒そう！',
    ]);
    this.beastIntro();
  }
  async makeTeam(role) {
    const plan = {
      breaker: [['tank', null], ['breaker', 'T'], ['healer', null]],
      tank: [['breaker', 'W'], ['breaker', 'T'], ['healer', null]],
      bond: [['tank', null], ['breaker', 'W'], ['breaker', 'T']],
      healer: [['tank', null], ['breaker', 'W'], ['breaker', 'T']],
    }[role];
    const lv = Math.max(81, Math.min(DB.bal.levelCap, (partyMons()[0]?.stats.level || 81) + 1));
    // 部屋の人の席：同じ役割の席へ。首落としは、まだだれもいない首（風・雷）を受けもつ
    const crew = coopCrew(this.params);
    const seats = seatCrew(plan, crew, (s) => s[0], (i, r) => { plan[i] = [r, r === 'breaker' ? (plan.some((p) => p[1] === 'W') ? 'T' : 'W') : null]; });
    const names = aiNames(AI_NAMES, crew);
    const used = new Set();
    for (let i = 0; i < plan.length; i++) {
      const [rl, hk] = plan[i], M = seats[i];
      const sp = M ? M.mon.species : pick((AI_PICKS[rl] || AI_PICKS.breaker).filter((s) => !used.has(s)));
      used.add(sp);
      const mon = M ? coopMonster(M, lv) : createMonster(sp, { level: lv, grade: 'A', kind: 'wild' });
      if (!M) mon.stats.learned = DB.species[sp].skills.slice(1);
      const a = await MonsterActor.create(mon);
      if (!this.scene) return;
      const x = -4.6 + i * 4.6, z = ENTRY.z - 3.2;
      a.setPos(x, z, this); a.face(Math.PI, true); a.addTo(this.scene); this.actors.push(a);
      const t = await HumanActor.create('player', coopLook(M, { hair: Math.floor(Math.random() * 6), colors: { cloth: pick(CLOTHC), hair: pick(HAIRC) } }));
      t.setPos(x + (i === 1 ? 2.0 : i ? 0.8 : -0.8), z + 1.8, this); t.face(Math.PI, true); t.addTo(this.scene); this.actors.push(t);
      t.once('wave');
      this.team.push({ name: M ? M.name : names[i], real: !!M, role: rl, head: hk, mon, actor: a, tamer: t, side: hk === 'W' ? -1 : 1 });
    }
  }
  async beastIntro() {
    const A = this.beast.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    let t = 0;
    const C = new THREE.Vector3(BOSS_AT.x, this.L.deck, BOSS_AT.z);
    this.cineUpdate = (dt) => {
      t += dt;
      const a = Math.min(1, t / 5), ang = -0.75 + a * 0.75, r = 11.5 - a * 1.5;
      this.camera.position.set(C.x + Math.sin(ang) * r, C.y + 1.4 + a * 1.6, C.z + Math.cos(ang) * r);
      this.camera.lookAt(C.x, C.y + 3.0, C.z);
    };
    audio.bgm(null);
    await wait(900);
    this.sky.lightning(); audio.sfx('thunder', { pitch: 0.8 }); engine.shake(0.25, 0.4);
    await wait(700);
    if (A.model.has('wake')) A.model.play('wake', { loop: false, force: true });
    audio.sfx('growl', { pitch: 0.6 });
    await wait(1900);
    if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
    audio.sfx('roar', { pitch: 0.55 }); engine.shake(0.45, 1.0);
    this.sky.lightning(); setTimeout(() => audio.sfx('thunder'), 200);
    for (const k of HEADS) this.fx.burst(this.headPos(k), { color: HEAD_COL[k], color2: 0xffffff, count: 26, speed: 6, up: 2, size: 0.45, life: 0.8, shape: 2 });
    banner('双頭の嵐竜', 'ツインヴェルム', 2.2);
    await wait(2200);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }
  headPos(k) {
    const b = this.headBone && this.headBone[k];
    if (b) { const p = new THREE.Vector3(); b.getWorldPosition(p); p.y += 0.2; return p; }
    const A = this.beast.actor, s = k === 'W' ? -1 : 1, y = A.yaw;
    const p = A.headPos();
    p.x += Math.cos(y) * s * 1.2; p.z -= Math.sin(y) * s * 1.2;
    return p;
  }

  // ---------------------------------------------------------------- 戦い
  newHead() { return { hp: this.headMax, down: false, revT: 0 }; }
  async startBattle() {
    const A = this.beast.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    // 版7.2〜：よける箱のマルチボス（src/game/duel_coop.js）。前の仕掛け（updateBattle など）は使わない
    const b = new CoopBattle(this, { boss: { actor: A, mon: this.beast.mon }, crew: this.team, bgm: 'multi7', onEnd: (res) => this.onEnd(res, b) });
    this.battle = b;
    await b.start();
    this.hud.hint('みんなで同じ攻撃をよけよう！ よけきった人だけが<b>こうげき</b>できる', 4);
  }
  syncHp(f) {
    if (!this.heads) return;
    for (const k of HEADS) { const H = this.heads[k]; if (!H.down) H.hp = Math.max(1, Math.min(this.headMax, H.hp)); }
    f.hp = Math.min(f.maxHp, this.heads.W.hp + this.heads.T.hp);
  }

  /** 双頭竜の考え：注目している相手をねらう。相手のいる側の首でかみつく・息。嵐の絆・双嵐 */
  bossAIFor(b, f) {
    if (!this.beast || f.actor !== this.beast.actor) return null;
    return (dt) => this.beastAI(b, f, dt);
  }
  beastAI(b, f, dt) {
    if (!f.alive || this.storm || !this.heads) return;
    if (!f.canAct() || f.state !== 'free') return;
    let tgt = null, best = -1;
    for (const a of b.allies) if (a.targetable) { const v = (f.threat && f.threat.get(a)) || 0; if (v > best) { best = v; tgt = a; } }
    if (!tgt) return;
    const d = f.actor.dist(tgt.actor);
    f.ai.t -= dt;
    const dx = tgt.pos.x - f.pos.x, dz = tgt.pos.z - f.pos.z;
    if (d > 6.4 && d < 13) b.chase(f, dx, dz, f.speed() * 0.45, dt);
    else f.actor.faceTo(tgt.pos.x, tgt.pos.z);
    if (f.ai.t > 0) return;
    const oneDown = HEADS.some((k) => this.heads[k].down);
    const p2 = f.hpRatio() < 0.3;
    f.ai.t = rand(1.6, 2.4) * (p2 ? 0.85 : 1) * (oneDown ? 0.8 : 1);
    const side = angleDiff(f.actor.yaw, Math.atan2(dx, dz));
    f.actor.faceTo(tgt.pos.x, tgt.pos.z, true);
    if (p2 && !this.stormOn) { this.stormOn = true; this.stormT = 0; }
    if (this.stormOn && this.stormT <= 0 && !oneDown) { this.startStorm(b, f); return; }
    if (!oneDown && !this.bond && this.bondT <= 0) { this.startBond(b, f); return; }
    let k = Math.abs(side) < 0.3 ? (Math.random() < 0.5 ? 'W' : 'T') : side > 0 ? 'T' : 'W';
    if (this.heads[k].down) k = other(k);
    if (d < 6.4) b.useSkill(f, k === 'W' ? 'kazenokubikamitsuki' : 'kaminarinokubikamitsuki', tgt);
    else if (k === 'W' && d < 10) b.useSkill(f, 'toppuunoiki', tgt);
    else if (!this.heads.T.down) b.useSkill(f, 'inazumanoiki', tgt);
    else b.useSkill(f, 'toppuunoiki', tgt);
  }
  /** 当たった向きの首が受けとめる。正面は体力の多い首、うしろ（しっぽ）は6割。倒れた首に当てると、もう1つの首へ7割 */
  headFor(att, def) {
    const a = angleDiff(def.actor.yaw, Math.atan2(att.pos.x - def.pos.x, att.pos.z - def.pos.z));
    if (Math.abs(a) > 2.3) return { k: a > 0 ? 'T' : 'W', m: 0.6 };
    if (Math.abs(a) < 0.3) return { k: this.heads.W.hp >= this.heads.T.hp ? 'W' : 'T', m: 1 };
    return { k: a > 0 ? 'T' : 'W', m: 1 };
  }
  dmgHook(b, att, def, dmg, elem) {
    if (!this.beast || def.actor !== this.beast.actor || !this.heads) return dmg;
    if (att.role === 'tank' || (att === b.ally && this.myRole === 'tank')) def.threat && def.threat.set(att, (def.threat.get(att) || 0) + dmg * 2.5);
    let { k, m } = this.headFor(att, def);
    if (this.heads[k].down) {
      if (this.heads[other(k)].down) return def.hp;
      k = other(k); m *= 0.7;
    }
    // 雷の首は光の体（闇がよく効く）。風の首は種の属性（風）のまま
    if (k === 'T') {
      m *= elementMult(elem, 'light') / elementMult(elem, 'wind');
      if (elementMult(elem, 'light') > 1 && Math.random() < 0.5) this.fx.number(this.headPos('T'), 'こうかばつぐん！', 'word');
    }
    const H = this.heads[k];
    const d = Math.max(1, Math.round(dmg * m));
    H.hp = Math.max(0, H.hp - d);
    this.fx.burst(this.headPos(k), { color: HEAD_COL[k], color2: 0xffffff, count: 5, speed: 3, up: 1.2, size: 0.28, life: 0.3, shape: 2 });
    if (att === b.ally && !this._headHint) { this._headHint = true; this.hud.hint(`${HEAD_NAME[k]}に当たった！ 2つの首の体力を<b>そろえて</b>、ほぼ同時にたおそう`, 3.5); }
    if (H.hp <= 0) { this.headDown(k); if (att === b.ally) b.credit('breaks'); }
    if (this.heads.W.down && this.heads.T.down) {
      this.syncKill = this.firstDownT != null ? b.t - this.firstDownT : 0;
      return def.hp;
    }
    const sum = this.heads.W.hp + this.heads.T.hp;
    return Math.max(0, def.hp - sum);
  }
  headDown(k) {
    const H = this.heads[k];
    H.hp = 0; H.down = true; H.revT = REVIVE;
    audio.sfx('crit'); engine.hitStop(0.1); engine.shake(0.3, 0.5);
    this.fx.burst(this.headPos(k), { color: HEAD_COL[k], color2: 0xffffff, count: 30, speed: 6, up: 2, size: 0.5, life: 0.9, shape: 2 });
    if (this.heads[other(k)].down) return;
    this.firstDownT = this.battle.t;
    this.fx.number(this.headPos(k), `${HEAD_NAME[k]}をたおした！`, 'word');
    this.hud.hint(`${HEAD_NAME[k]}をたおした！ <b>${REVIVE}秒以内</b>に${HEAD_NAME[other(k)]}もたおそう！`, 3.5);
    if (this.bond) this.endBond();
  }
  revive(k) {
    const H = this.heads[k], O = this.heads[other(k)];
    H.down = false; H.revT = 0;
    H.hp = Math.round(this.headMax * 0.45);
    O.hp = Math.max(1, Math.round(O.hp * 0.85));          // 残った首が、自分の力を分けて生き返らせる
    this.revives++; this.firstDownT = null;
    const f = this.battle.enemies[0];
    this.syncHp(f);
    audio.sfx('heal', { pitch: 0.7 }); audio.sfx('roar', { pitch: 0.7 });
    this.fx.suck(this.headPos(other(k)), this.headPos(k), { color: HEAD_COL[other(k)], count: 30, life: 0.7 });
    this.fx.number(this.headPos(k), `${HEAD_NAME[k]}が生き返った…`, 'miss');
    this.hud.hint(`${HEAD_NAME[k]}が、${HEAD_NAME[other(k)]}の力で生き返った！ 体力を<b>そろえて</b>からたおそう`, 3.5);
  }

  // 嵐の絆：光の帯
  startBond(b, f) {
    this.bondT = rand(22, 28);
    b.useSkill(f, 'arashinokizuna', f);
    this.bond = { t: 8.5, tickT: 1, acc: 0, numT: 0.8 };
    this.band.visible = true;
    for (const k of HEADS) this.beams[k].visible = true;
    this.pickBondRunner(b);
    audio.sfx('bell', { pitch: 0.8 });
    for (const k of HEADS) this.fx.pillar(this.pyl[k].clone().setY(this.L.deck), { color: HEAD_COL[k], height: 10, radius: 1.0, life: 0.9 });
    this.hud.hint(this.myRole === 'bond' ? 'あなたの出番！ <b>光の帯の上</b>に立って、嵐の絆を弱めよう' : '嵐の絆！ <b>光の帯の上</b>に立つと、首の回復を弱められる', 4);
  }
  pickBondRunner(b) {
    this.bondRunner = null;
    if (this.myRole === 'bond') return;
    const ais = this.team.filter((t) => t.f && t.f.alive);
    const healer = ais.find((t) => t.role === 'healer');
    if (healer) { this.bondRunner = healer.f; return; }
    const brs = ais.filter((t) => t.role === 'breaker' && t.head);
    brs.sort((p, q) => this.heads[p.head].hp - this.heads[q.head].hp);
    if (brs[0]) this.bondRunner = brs[0].f;
  }
  segInfo(p) {
    const a = this.pyl.W, b = this.pyl.T;
    const ex = b.x - a.x, ez = b.z - a.z, l2 = ex * ex + ez * ez;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.z - a.z) * ez) / l2));
    const cx = a.x + ex * t, cz = a.z + ez * t;
    return { t, d: Math.hypot(p.x - cx, p.z - cz), cx, cz };
  }
  onBand(p, r = 0) { return this.segInfo(p).d < BAND_W / 2 + r * 0.3; }
  /** 帯の上で、魔竜から離れた、いちばん近い場所 */
  bandSpotFor(f) {
    const a = this.pyl.W, b = this.pyl.T, B = this.beast.actor.pos, lim = this.L.r - 2.2;
    let best = null, bd = 1e9;
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      if (Math.hypot(x, z) > lim || Math.hypot(x - B.x, z - B.z) < this.beast.actor.radius + 2.6) continue;
      const d = Math.hypot(x - f.pos.x, z - f.pos.z);
      if (d < bd) { bd = d; best = [x, z]; }
    }
    return best;
  }
  updateBond(b, f, dt) {
    const B = this.bond;
    B.t -= dt;
    const W = this.heads.W, T = this.heads.T;
    if (W.down || T.down || !f.alive) { this.endBond(); return; }
    const on = b.allies.filter((a) => a.alive && this.onBand(a.pos, a.radius));
    const k = Math.pow(0.5, on.length);
    const base = this.headMax * 0.034 * k * dt;
    const low = W.hp <= T.hp ? W : T, high = low === W ? T : W;
    const hl = Math.min(this.headMax - low.hp, base), hh = Math.min(this.headMax - high.hp, base * 0.35);
    low.hp += hl; high.hp += hh;
    this.syncHp(f);
    B.acc += hl + hh; B.numT -= dt;
    if (B.numT <= 0) { B.numT = 0.9; if (B.acc >= 1) { this.fx.number(this.headPos(low === W ? 'W' : 'T'), '+' + Math.round(B.acc), 'heal'); B.acc = 0; } }
    B.tickT -= dt;
    if (B.tickT <= 0) {
      B.tickT = 1.0;
      for (const a of on) b.deal(f, a, 13, 'light', { knock: 0, quiet: true });
      if (on.length && !B.told) { B.told = true; this.fx.number(this.band.position.clone().setY(1.5), on.length >= 2 ? '絆が大きく弱まった！' : '絆が弱まった！', 'word'); }
    }
    B.on = on.length;
    this.bandMat.uniforms.uK.value = 0.3 + 0.7 * k;
    if (B.t <= 0) this.endBond();
  }
  endBond() {
    if (this.bond && this.bond.on) this.bondBreaks++;
    this.bond = null; this.bondRunner = null;
    this.band.visible = false;
    for (const k of HEADS) this.beams[k].visible = false;
  }
  updateBeams() {
    if (!this.bond) return;
    for (const k of HEADS) {
      const m = this.beams[k];
      const p0 = this.headPos(k), p1 = this.pyl[k].clone().setY(this.L.deck + 9.4);
      const d = p1.clone().sub(p0), l = d.length();
      m.position.copy(p0).addScaledVector(d, 0.5);
      m.scale.set(1, l, 1);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    }
  }

  // 双嵐：竜巻と雷。動く嵐の目だけが安全
  startStorm(b, f) {
    this.stormT = rand(30, 36);
    f.state = 'act'; f.act = { kind: 'wait', t: 0, dur: 10.5 };
    f.actor.lockT = 10.5;
    if (f.actor.model.has('twin')) f.actor.model.play('twin', { loop: true, fade: 0.2, force: true });
    const a0 = Math.random() * Math.PI * 2;
    this.storm = { t: 0, dur: 10, a: a0, w: (Math.random() < 0.5 ? 1 : -1) * 0.3, r: 6.0, eye: new THREE.Vector3(), boltT: 1.4, bolts: [], tw: [] };
    for (let i = 0; i < 2; i++) {
      const ang = a0 + Math.PI + (i ? 0.9 : -0.9);
      const tw = { pos: new THREE.Vector3(Math.cos(ang) * 8, 0, Math.sin(ang) * 8), vel: new THREE.Vector3(-Math.sin(ang), 0, Math.cos(ang)).multiplyScalar(i ? 2.4 : -2.4), hit: new Map(), mesh: this.twMeshes[i] };
      tw.mesh.visible = true;
      this.storm.tw.push(tw);
    }
    this.eyeRing.visible = true;
    this.sky.lightning(); audio.sfx('thunder'); audio.sfx('roar', { pitch: 0.65 }); engine.shake(0.45, 0.8);
    this.fx.number(f.actor.headPos(), '双嵐！', 'word');
    this.hud.hint('双嵐！ ゆっくり動く<b>嵐の目</b>（金の輪）の中へ！ 竜巻と雷が戦場をおおう', 4);
  }
  inEye(p) { return this.storm && Math.hypot(p.x - this.storm.eye.x, p.z - this.storm.eye.z) < EYE_R - 0.2; }
  updateStorm(b, f, dt) {
    const St = this.storm, L = this.L;
    St.t += dt;
    St.a += St.w * dt;
    St.eye.set(Math.cos(St.a) * St.r, 0, Math.sin(St.a) * St.r);
    this.eyeRing.position.set(St.eye.x, L.deck + 0.08, St.eye.z);
    this.eyeRing.scale.setScalar(1 + Math.sin(engine.time * 5) * 0.03);
    // 雷：嵐の目の外に、予告の円のあとで落ちる
    if (St.t > 1.0 && St.t < St.dur - 0.9) {
      St.boltT -= dt;
      if (St.boltT <= 0) {
        St.boltT = 0.4;
        const out = b.allies.filter((a) => a.alive && !this.inEye(a.pos));
        let p = null;
        if (out.length && Math.random() < 0.55) { const a = pick(out); p = new THREE.Vector3(a.pos.x + rand(-1, 1), 0, a.pos.z + rand(-1, 1)); }
        for (let i = 0; i < 8 && !p; i++) {
          const ang = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * (L.r - 1.5);
          const q = new THREE.Vector3(Math.cos(ang) * rr, 0, Math.sin(ang) * rr);
          if (Math.hypot(q.x - St.eye.x, q.z - St.eye.z) > EYE_R + 1.4) p = q;
        }
        if (p && Math.hypot(p.x - St.eye.x, p.z - St.eye.z) > EYE_R + 1.0) {
          p.y = L.deck;
          St.bolts.push({ p, t: 0.9, tele: this.fx.telegraph(p, { shape: 'circle', radius: 2.2, dur: 0.9, color: 0xffe27a }) });
        }
      }
    }
    for (const B of St.bolts) {
      B.t -= dt;
      if (B.t > 0 || B.done) continue;
      B.done = true;
      this.fx.bolt(B.p, { height: 18, color: 0xfff2a0 });
      this.fx.ring(B.p, { color: 0xfff2a0, radius: 2.4, life: 0.4, width: 0.3, opacity: 0.8 });
      if (Math.random() < 0.35) this.sky.lightning();
      audio.sfx('thunder', { pitch: rand(0.9, 1.3), vol: 0.6 });
      for (const a of b.allies) if (a.alive && Math.hypot(a.pos.x - B.p.x, a.pos.z - B.p.z) < 2.2 + a.radius * 0.5 && !this.inEye(a.pos)) b.deal(f, a, 56, 'light', { status: { type: 'para', chance: 0.3, dur: 1.5 } });
    }
    St.bolts = St.bolts.filter((B) => !B.done);
    // 竜巻：戦場をめぐり、嵐の目からははじかれる。近くの魔獣をねらって少し寄っていく
    for (const T of St.tw) {
      const out = b.allies.filter((a) => a.alive && !this.inEye(a.pos));
      if (out.length) {
        let nb = null, nd = 1e9;
        for (const a of out) { const d = Math.hypot(a.pos.x - T.pos.x, a.pos.z - T.pos.z); if (d < nd) { nd = d; nb = a; } }
        T.vel.x += (nb.pos.x - T.pos.x) / (nd || 1) * 1.6 * dt; T.vel.z += (nb.pos.z - T.pos.z) / (nd || 1) * 1.6 * dt;
      }
      const ex = T.pos.x - St.eye.x, ez = T.pos.z - St.eye.z, el = Math.hypot(ex, ez) || 1;
      if (el < EYE_R + 2.2) { T.vel.x += ex / el * 9 * dt; T.vel.z += ez / el * 9 * dt; }
      const sp = Math.hypot(T.vel.x, T.vel.z);
      if (sp > 3.4) T.vel.multiplyScalar(3.4 / sp);
      T.pos.addScaledVector(T.vel, dt);
      const l = Math.hypot(T.pos.x, T.pos.z), lim = L.r - 1.6;
      if (l > lim) { const nx = T.pos.x / l, nz = T.pos.z / l; T.pos.x = nx * lim; T.pos.z = nz * lim; const vn = T.vel.x * nx + T.vel.z * nz; if (vn > 0) { T.vel.x -= 2 * vn * nx; T.vel.z -= 2 * vn * nz; } }
      T.mesh.position.set(T.pos.x, L.deck + 3.6, T.pos.z);
      T.mesh.rotation.y += dt * 6;
      if (Math.random() < dt * 8) this.fx.burst(T.pos.clone().setY(L.deck + 0.4), { color: 0xdfe8f0, color2: 0xa8b8c8, count: 2, speed: 3, up: 3, size: 0.32, life: 0.6, gravity: -2 });
      for (const a of b.allies) {
        if (!a.alive || this.inEye(a.pos)) continue;
        const dx = a.pos.x - T.pos.x, dz = a.pos.z - T.pos.z, d = Math.hypot(dx, dz);
        const ht = T.hit.get(a) || 0;
        if (ht > 0) { T.hit.set(a, ht - dt); continue; }
        if (d < 1.7 + a.radius) { T.hit.set(a, 0.8); b.deal(f, a, 44, 'wind', { knock: 4, dir: new THREE.Vector3(dx / (d || 1), 0, dz / (d || 1)) }); }
      }
    }
    this.twMat.uniforms.uK.value = Math.min(1, St.t / 0.8) * Math.min(1, (St.dur - St.t) / 0.8);
    if (St.t >= St.dur) this.endStorm(b, f);
  }
  endStorm(b, f) {
    if (!this.storm) return;
    for (const B of this.storm.bolts) if (B.tele) B.tele.remove();
    for (const T of this.storm.tw) T.mesh.visible = false;
    this.storm = null;
    this.eyeRing.visible = false;
    if (b && f && f.alive && f.act && f.act.kind === 'wait') { b.setFree(f); f.actor.lockT = 0; f.actor.model.play('idle', { fade: 0.2, force: true }); }
  }

  /** 受け止め役は、双頭竜の正面の、闘技場のまんなか寄りに立つ */
  lurePoint(b) {
    if (!this.beast) return null;
    const A = this.beast.actor, g = A.pos, l = Math.hypot(g.x, g.z);
    if (l < 2) return [g.x + Math.sin(A.yaw) * 5.4, g.z + Math.cos(A.yaw) * 5.4];
    return [g.x - g.x / l * 5.6, g.z - g.z / l * 5.6];
  }
  /** AIの仲間の立ち位置：双嵐は嵐の目・絆は帯の上・首落としは受け持ちの首の横 */
  aiWantFor(b, f, boss) {
    if (!this.beast || boss.actor !== this.beast.actor || !this.heads) return null;
    if (this.storm) {
      const i = this.team.findIndex((t) => t.f === f), a = i * 2.1 + engine.time * 0.2;
      return [this.storm.eye.x + Math.cos(a) * 1.3, this.storm.eye.z + Math.sin(a) * 1.3];
    }
    if (this.bond && f === this.bondRunner) { const s = this.bandSpotFor(f); if (s) return s; }
    if (f.role === 'breaker' && f.headK) {
      let k = f.headK;
      if (this.heads[k].down) k = other(k);
      const y = boss.actor.yaw, s = k === 'W' ? -1 : 1, R = boss.radius + 1.4;
      return [boss.pos.x + Math.cos(y) * s * R + Math.sin(y) * 1.0, boss.pos.z - Math.sin(y) * s * R + Math.cos(y) * 1.0];
    }
    return null;
  }
  /** 合図：受け持ちの首が、もう1つの首より15%以上少ないときは攻撃を待つ（同時にたおすため） */
  aiHoldFor(b, f, boss) {
    if (!this.heads || this.storm || f.role !== 'breaker' || boss.actor !== this.beast?.actor) return false;
    const { k } = this.headFor(f, boss);
    const H = this.heads[k], O = this.heads[other(k)];
    if (H.down || O.down) return false;
    return O.hp - H.hp > this.headMax * 0.15;
  }

  updateBattle(dt) {
    const b = this.battle, f = b.enemies[0];
    if (!f || !this.heads) return;
    if (f.alive) {
      // やけど・どくで減った分は、生きている首から引く（首は倒れない）
      const sum = this.heads.W.hp + this.heads.T.hp;
      if (f.hp < sum - 0.5) {
        const live = HEADS.filter((k) => !this.heads[k].down);
        const d = (sum - f.hp) / (live.length || 1);
        for (const k of live) this.heads[k].hp = Math.max(1, this.heads[k].hp - d);
        this.syncHp(f);
      }
      for (const k of HEADS) {
        const H = this.heads[k];
        if (H.down && !this.heads[other(k)].down) { H.revT -= dt; if (H.revT <= 0) this.revive(k); }
      }
      if (this.bond) this.updateBond(b, f, dt); else this.bondT -= dt;
      if (this.storm) this.updateStorm(b, f, dt); else if (this.stormOn) this.stormT -= dt;
    } else if (this.storm) this.endStorm(null, null);
    // 倒れた首：だらりとたれて、暗くなる
    for (const k of HEADS) {
      const down = this.heads[k].down;
      const lp = this.limp[k];
      if (lp) { lp.w += ((down ? 8 : 0) - lp.w) * Math.min(1, dt * 5); lp.act.setEffectiveWeight(lp.w); }
      const tk = down ? 0.42 : 1;
      for (const m of this.headMats[k]) { const c = m.userData.u.uTint.value; const v = c.r + (tk - c.r) * Math.min(1, dt * 4); c.setRGB(v, v, v * (down ? 1.12 : 1)); }
    }
    if (f.threat) for (const [k, v] of f.threat) f.threat.set(k, v * Math.exp(-dt * 0.08));
    for (const T of this.team) {
      const P = T.tamer, A = T.actor;
      if (!T.f || !T.f.alive) continue;
      const g = this.beast.actor.pos;
      const dx0 = A.pos.x - g.x, dz0 = A.pos.z - g.z, l0 = Math.hypot(dx0, dz0) || 1;
      let tx = A.pos.x + dx0 / l0 * 2.4, tz = A.pos.z + dz0 / l0 * 2.4;
      const lt = Math.hypot(tx, tz), lim = this.L.r - 1.2;
      if (lt > lim) { tx *= lim / lt; tz *= lim / lt; }
      const dx = tx - P.pos.x, dz = tz - P.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.7 && P.lockT <= 0) P.move(dx, dz, Math.min(P.runSpeed, d * 3), dt, this); else { P.speedNow = 0; P.faceTo(g.x, g.z); }
    }
    this.updateBeams();
    this.updateBar();
  }
  buildBar() {
    this.barEl = document.createElement('div');
    this.barEl.className = 'heatbar twin';
    this.barEl.innerHTML = '<span class="hw">風の首</span><b class="w"><i></i></b><b class="t"><i></i></b><span class="ht">雷の首</span><em></em>';
    document.getElementById('ui').appendChild(this.barEl);
  }
  updateBar() {
    if (!this.barEl || !this.heads) return;
    for (const k of HEADS) {
      const H = this.heads[k], el = this.barEl.querySelector(k === 'W' ? 'b.w' : 'b.t');
      el.querySelector('i').style.width = (Math.max(0, H.hp) / this.headMax * 100).toFixed(1) + '%';
      el.classList.toggle('down', H.down);
    }
    const dn = HEADS.find((k) => this.heads[k].down);
    this.barEl.classList.toggle('hot', !!this.storm || !!this.bond || !!dn);
    const diff = Math.abs(this.heads.W.hp - this.heads.T.hp) / this.headMax;
    this.barEl.querySelector('em').textContent = this.storm ? '双嵐！ 嵐の目へ' : dn ? `${HEAD_NAME[dn]} 復活まで ${Math.ceil(this.heads[dn].revT)}秒` : this.bond ? `嵐の絆！ 帯の上 ${this.bond.on || 0}人` : diff > 0.25 ? '体力をそろえよう' : '';
  }
  clearBattleUi() {
    if (this.barEl) { this.barEl.remove(); this.barEl = null; }
    if (this.storm) this.endStorm(null, null);
    this.bond = null;
    if (this.band) this.band.visible = false;
    if (this.beams) for (const k of HEADS) this.beams[k].visible = false;
  }
  onAiAllyDown(b, f) {
    const T = this.team.find((t) => t.f === f);
    if (T) { this.hud.toast(`${T.name}の${monName(T.mon)}がたおれた…`, 1.6); T.tamer.once('fist'); }
  }

  async onBossDefeated(battle, f) {
    this.clearBattleUi();
    this.hud.hint('', 0.01);
    const A = this.beast.actor;
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.5 });
    this.sky.lightning();
    await wait(900);
    bigWord('双頭の嵐竜をしずめた！');
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    battle.giveRewards();
    for (const [id, n] of [['thunder_crystal', 2], ['sky_feather', 2], ['nijinomitsu', 2]]) addItem(id, n);
    const first = !S.flags.multi7Win;
    S.flags.multi7Win = (S.flags.multi7Win || 0) + 1;
    const titles = [];
    if (first && addTitle('双頭をしずめた者')) titles.push('双頭をしずめた者');
    if (battle.round <= 8 && addTitle('息ぴったりの魔獣使い')) titles.push('息ぴったりの魔獣使い');
    save();
    await wait(1600);
    this.hud.setMode('none');
    await this.hud.talk([
      `${this.team.map((t) => t.name).join('・')}「やったー！」 雲の上の闘技場に歓声がひびいた！`,
      '雷の結晶×2・天空の羽×2・虹のみつ×2を手に入れた！',
      ...(titles.length ? [`称号「${titles.join('」「')}」を手に入れた！`] : []),
    ]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '2つの首が、けんかもせずにそろってこちらを見ている。捕獲に挑戦する？（参加した全員が1回ずつ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      for (const k of HEADS) { this.heads[k].down = false; }
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.multi7Caught = true; res.mon.appearance.scale = 0.36; save(); }
    } else if (r === 0) await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    if (!caught) {
      await this.hud.talk(['ツインヴェルムは2つの首で同時にひと声吠えると、嵐の雲の向こうへ飛び去っていった……。', '（街の掲示板から、何度でも挑戦できます）']);
      this.fx.burst(A.centerPos(), { color: 0xdfe8f0, color2: 0xffe27a, count: 40, speed: 7, up: 4, size: 0.5, life: 1.0 });
    }
    A.removeFrom(this.scene);
    this.actors = this.actors.filter((x) => x !== A);
    this.beast = null;
    battle.over = false;
    battle.end('boss');
  }
  async onEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.clearBattleUi();
    this.hud.setMode('explore');
    if (res === 'boss') { this.sky.setWeather('sunny'); this.calmSky = true; }
    audio.bgm(res === 'boss' ? 'sky_day' : 'sky_storm');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    if (res === 'lose') {
      await wait(400);
      const r = await this.hud.talk([{ who: '', text: '双頭竜の嵐に押しかえされてしまった…。仲間の魔獣使いたちが、魔獣を元気にしてくれた。どうする？', choices: ['もう一度挑む', '闘技場を出る'] }]);
      if (r === 0) { await this.resetFight(); return; }
    } else if (res === 'boss') {
      await this.hud.talk(['黒い雲が切れて、雲の上に青空がのぞいた。']);
    }
    this.leave();
  }
  async resetFight() {
    await engine.fade(true);
    const A = this.beast.actor;
    A.setPos(BOSS_AT.x, BOSS_AT.z, this); A.face(0, true); A.obj.visible = true;
    for (const k of HEADS) if (this.limp[k]) { this.limp[k].w = 0; this.limp[k].act.setEffectiveWeight(0); }
    for (const k of HEADS) for (const m of this.headMats[k]) m.userData.u.uTint.value.setRGB(1, 1, 1);
    for (const T of this.team) { T.mon.hp = null; T.actor.setPos(T.actor.pos.x * 0.3, ENTRY.z - 3.2, this); T.actor.visible = true; T.actor.obj.visible = true; T.actor.model.play('idle', { force: true }); }
    if (S.active && partyMons()[0]) setActive(S.active);
    await this.spawnPartner();
    this.player.setPos(ENTRY.x, ENTRY.z - 1, this);
    this.placePartner();
    await engine.fade(false);
    this.startBattle();
  }
  leave() {
    if (this.battle) return;
    audio.sfx('close');
    save();
    go('town', { from: 'board' });
  }

  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    // 版7.2〜：前の仕掛け（updateBattle）は使わない
    if (this.battle) {
      const f = this.rig.focus, hd = this.rig.dist * Math.cos(this.rig.pitch);
      const cx = f.x + Math.sin(this.rig.yaw) * hd, cz = f.z + Math.cos(this.rig.yaw) * hd;
      if (Math.hypot(cx, cz) > this.camRadius - 0.6 && Math.hypot(f.x, f.z) > 2.5) this.rig.autoYaw = Math.atan2(-f.x, -f.z);
      else if (Math.hypot(cx, cz) < this.camRadius - 3) this.rig.autoYaw = null;
    } else this.rig.autoYaw = null;
    this.sky.update(dt, engine.time, this.player.pos);
    // 遠くの稲光
    this.farT -= dt;
    if (this.farT <= 0 && !this.calmSky) { this.farT = rand(4, 9); this.sky.lightning(); setTimeout(() => audio.sfx('thunder', { pitch: 0.75, vol: 0.5 }), rand(250, 1400)); }
    const U = this.cloudMat.uniforms;
    U.uT.value = engine.time;
    this.bandMat.uniforms.uT.value = engine.time;
    this.twMat.uniforms.uT.value = engine.time;
    const on = !!this.bond;
    for (const k of HEADS) { const m = this.pylonMat[k]; if (m) m.userData.u.uDim.value = on ? 1.5 + Math.sin(engine.time * 6) * 0.35 : 1.0; }
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.1;
    this.wind = this.sky.windK;
  }
  async exit() { this.clearBattleUi(); document.body.classList.remove('letterbox'); this.baseExit(); }
}
