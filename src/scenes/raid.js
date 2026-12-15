// レイド「天の大祭壇」（段階G・版7.2でよける箱の戦いに）：週ごとに入れかわる伝説の魔獣に、20人で挑む
//   ・戦いは CoopBattle（src/game/duel_coop.js）：みんなで同じ攻撃をよけ、HPが残った人だけが攻撃。HP0は1ラウンド休んで HP30% でもどる。
//     全員が同時にたおれる、または duel.coopRounds（15）ラウンドでしずめられなければ負け
//   ・ボスの体力（RAID[boss].pool）は部屋の全員で共有する。それぞれの画面で与えたダメージの合計を、1秒ごとに bus 'raid.<部屋>' で知らせ合う。
//     共有の体力＝最大 −（自分の魔獣のダメージ ＋ AIの仲間と観客席のダメージ×k ＋ ほかの人の合計）。
//     k＝(20−本物の人数)÷(19×本物の人数)：ひとりなら1、20人ならAIの分は0（AIの仲間を人数ぶん重ねて数えないため）
//   ・自分のまわりの4人（部屋の人が先・この画面ではAIが動かす）と、舞台のふちの15人（ラウンドごとにまとめて攻撃。見た目は8人）
//   ・評価（S/A/B/C）は20人の中の貢献の順位（balance.js の raidGrade）。報酬は週に3回まで（4回目からは練習）。
//   ・ボス本体（図鑑 No.99〜102・レイド限定のレア魔獣）は1人だけ：与えたダメージの多い順に、その人の割合÷残りの割合で抽選
//     （当たる確率＝ダメージの割合。AIもふくむ）。当たった人はランタンなしで必ず仲間にできる。bossLottery／bossCatch
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { WorldScene } from '../game/world.js';
import { Sky } from '../world/sky.js';
import { setupStatic } from '../world/props.js';
import { FlatGround } from '../world/terrain.js';
import { HumanActor, MonsterActor } from '../game/actors.js';
import { CoopBattle } from '../game/duel_coop.js';
import { DB } from '../game/data.js';
import { raidGrade } from '../game/balance.js';
import { S, partyMons, save, addItem, addMoney, addTitle } from '../game/state.js';
import { createMonster, healFull, monName } from '../game/monster.js';
import { banner, bigWord } from '../ui/hud.js';
import { pick, rand, wait, clamp, rng } from '../core/util.js';
import { go } from '../main.js';
import { coopCrew, seatCrew, coopMonster, coopLook, aiNames, crewLine, RAID, raidBossOf } from '../game/coop.js';
import { bus, meId } from '../net/pvp.js';
import { weekIndex, AI_NAMES, hashStr } from '../game/online.js';
import { notify } from '../game/notice.js';

const N = 20;               // 参加する人数（足りない分はAIの魔獣使い）
const CLOSE = 4;            // 自分のまわりで魔獣を出して戦う仲間
const BOSS_LV = 100;        // 世界8のあと（レベル上限）
const RIM_R = 19.6;         // 舞台のふち（残りの参加者が立つ）
const SHOW = 8;             // ふちに見える人の数（1人が2人ぶん）
const BOSS_AT = { x: 0, z: -4 };
const TRIES = 3;
const TITLE_S = { ignasiel: '焦天をしずめし者', atoragame: '大海嘯をしずめし者', voltex: '天雷をしずめし者', eclipse: '蝕をしずめし者' };
/** AIの仲間の魔獣（ボスに強い属性） */
const PICKS = {
  ignasiel: { tank: ['pukutoge'], breaker: ['bokushako'], healer: ['pokerika'] },
  atoragame: { tank: ['pomuru'], breaker: ['yarikabu'], healer: ['howatake'] },
  voltex: { tank: ['karayoroi'], breaker: ['jaryu', 'yamikiba'], healer: ['yakuma'] },
  eclipse: { tank: ['koganedama', 'karayoroi'], breaker: ['raiwashi', 'jaryu'], healer: ['yumekui', 'nijisui'] },
};
const SKY = {
  ignasiel: { hour: 17.9, weather: 'sunny', fogNear: 80, fogFar: 300, palette: 'skyisle', embers: true, rain: false, leaves: false, fireflies: false },
  atoragame: { hour: 10.5, weather: 'rain', fogNear: 70, fogFar: 260, palette: 'sea', rain: true, leaves: false, fireflies: false },
  voltex: { hour: 15.6, weather: 'storm', fogNear: 70, fogFar: 280, palette: 'skyisle', rain: true, leaves: false, fireflies: false, feathers: true },
  eclipse: { hour: 20.6, weather: 'calm', fogNear: 70, fogFar: 260, palette: 'skyisle', rain: false, leaves: false, fireflies: true },
};
const CLOUD = { ignasiel: ['#ffe6c4', '#c0705e'], atoragame: ['#e6eef4', '#7d93a4'], voltex: ['#c4ccdc', '#4a5568'], eclipse: ['#b8acd8', '#3a3052'] };
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8', '#F2EBDD', '#7FB46A'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8', '#8A5A3A', '#4A4A58'];
const ELS = ['fire', 'water', 'leaf', 'wind', 'earth', 'ice', 'light', 'dark'];
let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/raid/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

export class RaidScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    const L = await getLayout();
    this.L = L;
    const C = params.coop || {};
    this.bossId = RAID[params.boss] ? params.boss : RAID[C.boss] ? C.boss : raidBossOf();
    this.info = RAID[this.bossId];
    this.room = C.room || null;
    this.realN = clamp((C.members || []).length || 1, 1, N);
    await this.baseEnter({ bounds: L.r - 0.8, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, SKY[this.bossId]);
    if (this.bossId === 'eclipse') this.sky.auroraTarget = 0.8;
    const g = await loadGLB('assets/models/env/raid.glb');
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.cloudMat = this.makeCloudMaterial(...CLOUD[this.bossId]);
    this.rodRing = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.name === 'raid_cloud_trans') { o.material = this.cloudMat; o.renderOrder = 0; o.frustumCulled = false; }
      const m = /^raid_rodring(\d)_glow/.exec(o.name);
      if (m) { (this.rodRing[+m[1]] ||= []).push(o); o.visible = false; }
    });
    this.rods = L.rods.map(([x, z], i) => ({ i, x, z, charge: 0 }));
    for (const r of this.rods) this.colliders.add(r.x, r.z, 1.15);
    this.ground = new FlatGround((x, z) => (Math.hypot(x, z) < L.r + 0.3 ? 0 : -7));
    this.player.setPos(L.pad[0], L.pad[1] - 1.6, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.62; this.rig.maxDist = 13; this.rig.dist = 10.5; this.rig.snap(this.player.pos);
    this.camRadius = 30;          // 壁のない空の舞台：カメラは外へ出てよい
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: L.pad[0], z: L.pad[1] + 0.6, r: 2.2, label: '出る', action: () => this.leave() });
    audio.bgm('sky_day');
    this.team = []; this.crowd = []; this.figs = []; this.shots = [];
    this.remote = new Map();      // ほかの人：id → { tot, pts, name }
    this.me = meId();
    if (this.room) { this.bus = bus('raid.' + this.room); this.busOff = this.bus.on((m) => this.recv(m)); }
    await this.spawnBoss();
    setTimeout(() => this.lobby(), 700);
  }

  makeCloudMaterial(lit, shade) {
    return new THREE.ShaderMaterial({
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uLit: { value: new THREE.Color(lit) }, uShade: { value: new THREE.Color(shade) } },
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
          // 雲海：ゆっくり流れる、やわらかいうねり
          vec2 p = vW.xz * 0.022 + vec2(uT * 0.006, uT * 0.0025);
          float n = fbm(p) * 0.7 + fbm(p * 2.4 + 5.1 - vec2(uT * 0.01, 0.0)) * 0.38;
          float c = smoothstep(0.3, 0.84, n);
          gl_FragColor = vec4(mix(uShade, uLit, c), 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }

  async spawnBoss() {
    const id = this.bossId;
    const mon = createMonster(id, { level: BOSS_LV, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species[id].skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(BOSS_AT.x, BOSS_AT.z, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.model.play('idle', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.boss = { actor: a, mon };
    this.findParts(a);
    a.obj.visible = false; a.visible = false;          // 登場の演出まで隠す
  }

  /** 翼・封印のメッシュ（輪郭もいっしょ）と、骨から見たその中心 */
  findParts(a) {
    const id = this.bossId;
    this.partMesh = []; this.coreMesh = [];
    const re = id === 'ignasiel' ? /^ignasiel_wing(\d)_glow/ : id === 'atoragame' ? /^atoragame_seal(\d)_glow/ : null;
    a.model.root.traverse((o) => {
      if (!o.isMesh || !o.name) return;
      const m = re && re.exec(o.name);
      if (m) (this.partMesh[+m[1]] ||= []).push(o);
      if (/^atoragame_core_glow/.test(o.name)) { this.coreMesh.push(o); o.visible = false; }
    });
    a.obj.updateMatrixWorld(true);
    this.partOff = [];
    const v = new THREE.Vector3();
    this.partMesh.forEach((list, i) => {
      const mesh = list && list[0];
      if (!mesh) return;
      const bone = id === 'ignasiel' ? a.model.root.getObjectByName('wing_' + (i < 3 ? 'L' : 'R') + 'ABC'[i % 3] + '2') : null;
      if (mesh.skeleton) mesh.skeleton.update();
      const c = new THREE.Vector3(), pos = mesh.geometry.attributes.position;
      let n = 0;
      for (let k = 0; k < pos.count; k += 3) { mesh.getVertexPosition(k, v); c.add(v); n++; }
      c.divideScalar(Math.max(1, n));
      mesh.localToWorld(c);
      const anchor = bone || a.obj;
      this.partOff[i] = { anchor, off: anchor.worldToLocal(c.clone()) };
    });
  }
  partPos(i) { const o = this.partOff && this.partOff[i]; return o ? o.anchor.localToWorld(o.off.clone()) : this.boss.actor.centerPos(); }
  showPart(i, v) { for (const o of (this.partMesh && this.partMesh[i]) || []) o.visible = v; }
  showRod(i, v) { for (const o of this.rodRing[i] || []) o.visible = v; }

  // ---------------------------------------------------------------- 週の回数
  raidRec() {
    const O = S.online.raid, wk = weekIndex();
    if (O.week !== wk) { O.week = wk; O.tries = 0; }
    O.best ||= {};
    return O;
  }

  // ---------------------------------------------------------------- 集合と役割
  async lobby() {
    if (this.battle || !this.boss || this.team.length) return;
    const I = this.info, sp = DB.species[this.bossId];
    const O = this.raidRec();
    const left = Math.max(0, TRIES - O.tries);
    this.practice = left <= 0;
    const intro = { who: '', text: `天の大祭壇。雲の上の白い舞台に、魔獣使いたちが集まってきた。今週の空には「${sp.title} ${sp.name}」がいるという。` };
    const tryTxt = left > 0 ? `今週の報酬は、あと${left}回もらえる。しずめたら、20人の中の1人だけが${sp.name}をゲットできる。` : '今週の報酬はもう3回もらった。今回は練習として挑もう（報酬もゲットもなし）。';
    const role = 'breaker';       // 版7.2〜：役割はえらばない（自分の手持ちの役割で戦う）
    if (this.params.coop && this.params.coop.role) await this.hud.talk([intro, { who: '', text: tryTxt }]);
    else {
      const r = await this.hud.talk([intro, { who: '', text: tryTxt + ' 挑戦する？', choices: ['挑戦する', 'やめる'] }]);
      if (!this.scene || this.battle) return;          // 会話のあいだに場面が変わった・戦いが始まった
      if (r !== 0) { this.leave(); return; }
    }
    if (!this.scene || this.battle) return;
    await this.makeTeam(role);
    if (!this.scene || this.battle) return;
    await this.hud.talk([
      crewLine(this.team),
      `舞台のふちには、ほかに${N - 1 - CLOSE}人の魔獣使い${this.crowd.some((c) => c.real) ? '（部屋の仲間をふくむ）' : ''}。みんなで同じ攻撃をよけて、1体のボスの体力をけずる。${DB.bal.duel.coopRounds}ラウンドのうちにしずめよう。`,
      I.tip,
      'HPがなくなったら1ラウンド休んで、HP30%でもどる。評価は20人の中の貢献の順位。ボス本体は、与えたダメージの多い順に、その割合の確率で1人だけがゲットできる。',
    ]);
    this.bossIntro();
  }

  async makeTeam(role) {
    if (this.team.length) return;
    this.myRole = role;
    const roles = role === 'breaker' ? ['tank', 'breaker', 'breaker', 'healer'] : role === 'tank' ? ['breaker', 'breaker', 'breaker', 'healer'] : ['tank', 'breaker', 'breaker', 'breaker'];
    const lv = clamp((partyMons()[0]?.stats.level || 90) + 1, 90, DB.bal.levelCap);
    const crew = coopCrew(this.params);
    const seats = seatCrew(roles, crew);
    const seated = new Set(seats.filter(Boolean));
    const rest = crew.filter((M) => !seated.has(M));
    const names = aiNames(AI_NAMES, crew);
    const P = PICKS[this.bossId];
    let side = 1, ni = 0;
    for (let i = 0; i < roles.length; i++) {
      const rl = roles[i], M = seats[i];
      const sp = pick(P[rl] || P.breaker);
      const mon = M ? coopMonster(M, lv) : createMonster(sp, { level: lv, grade: 'A', kind: 'wild' });
      if (!M) mon.stats.learned = DB.species[sp].skills.slice(1);
      const a = await MonsterActor.create(mon);
      if (!this.scene) return;
      const x = -6 + i * 4, z = 12.6;
      a.setPos(x, z, this); a.face(Math.PI, true); a.addTo(this.scene); this.actors.push(a);
      const t = await HumanActor.create('player', coopLook(M, { hair: Math.floor(Math.random() * 6), colors: { cloth: pick(CLOTHC), hair: pick(HAIRC) } }));
      if (!this.scene) return;
      t.setPos(x + 0.6, z + 1.9, this); t.face(Math.PI, true); t.addTo(this.scene); this.actors.push(t);
      t.once('wave');
      if (rl === 'breaker') side = -side;
      const name = M ? M.name : names[ni++ % names.length];
      const T = { name, real: !!M, id: M ? M.id : null, role: rl, mon, actor: a, tamer: t, side: rl === 'breaker' ? side : 1, rate: rand(0.8, 1.2) };
      T.tag = this.fx.mark(() => (this.scene ? t.headPos() : null), (M ? '★' : '') + name, 'name');
      this.team.push(T);
    }
    await this.makeCrowd(rest, names.slice(ni));
  }

  /** 舞台のふちの参加者（部屋の人が先・あとはAI）。見た目は8人 */
  async makeCrowd(rest, names) {
    const n = N - 1 - CLOSE;
    this.crowd = [];
    for (let i = 0; i < n; i++) {
      const M = rest[i];
      this.crowd.push({ name: M ? M.name : names[i % Math.max(1, names.length)] || `旅人${i + 1}`, real: !!M, id: M ? M.id : null, M, rate: rand(0.7, 1.3), el: pick(ELS) });
    }
    this.figs = [];
    for (let k = 0; k < SHOW; k++) {
      const th = 0.5 + (k / (SHOW - 1)) * (Math.PI * 2 - 1.0);       // 南の入口（+Z）はあける
      const x = Math.sin(th) * RIM_R, z = Math.cos(th) * RIM_R;
      const c = this.crowd[k];
      const t = await HumanActor.create('player', coopLook(c && c.M, { hair: k % 6, colors: { cloth: CLOTHC[k % CLOTHC.length], hair: HAIRC[(k * 3 + 1) % HAIRC.length] } }));
      if (!this.scene) return;
      t.setPos(x, z, this); t.faceTo(0, 0, true); t.addTo(this.scene); this.actors.push(t);
      this.figs.push(t);
    }
    this.crowd.forEach((c, i) => { c.fig = this.figs[i % this.figs.length]; });
  }

  async bossIntro() {
    const A = this.boss.actor, sp = DB.species[this.bossId];
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    const C = new THREE.Vector3(BOSS_AT.x, 0, BOSS_AT.z);
    A.obj.visible = true; A.visible = true;
    A.yOffset = 24; A.lockT = 0;
    A.model.play('idle', { force: true });
    let t = 0;
    this.cineUpdate = (dt) => {
      t += dt;
      const k = Math.min(1, t / 3.2);
      A.yOffset = 24 * Math.pow(1 - k, 2);
      this.camera.position.set(C.x + Math.sin(0.65 - k * 0.65) * 16, 2.4 + k * 1.4, C.z + Math.cos(0.65 - k * 0.65) * 16);
      this.camera.lookAt(C.x, A.yOffset + sp.height * 0.55, C.z);
    };
    audio.bgm(null);
    audio.sfx('rumble');
    if (this.bossId === 'voltex') { this.sky.lightning && this.sky.lightning(); audio.sfx('thunder'); }
    await wait(3300);
    if (!this.scene) return;
    A.yOffset = 0;
    engine.shake(0.4, 0.8); audio.sfx('stomp', { pitch: 0.6 });
    this.fx.ring(C, { color: 0xffffff, radius: 6.5, life: 0.7 });
    if (A.model.has('roar')) A.once('roar');
    audio.sfx('roar', { pitch: 0.75 });
    banner(sp.title, sp.name, 2.4);
    await wait(2300);
    if (!this.scene) return;
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }

  // ---------------------------------------------------------------- 戦い（版7.2〜：よける箱。src/game/duel_coop.js）
  async startBattle() {
    if (this.battle || !this.boss) return;
    const A = this.boss.actor;
    A.obj.visible = true; A.visible = true; A.yOffset = 0; A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    this.initPool();
    const b = new CoopBattle(this, { boss: { actor: A, mon: this.boss.mon }, crew: this.team, pool: this.poolMax, bgm: 'raid', onEnd: (res) => this.onEnd(res, b) });
    this.battle = b;
    this.F = b.cur;
    b.onDealt = (dmg) => { this.mine.a += dmg; this.syncHp(); };
    b.onAiDealt = (dmg) => { this.sim.a += dmg; this.syncHp(); };
    this.crowdDealt = 0; this.sendT = 0.3; this.barT = 0;
    if (!this.practice) { this.raidRec().tries++; save(); }
    await b.start();
    if (!this.battle) return;
    this.updateBar();
    this.hud.hint(this.info.hint, 5);
    if (this.bus) this.bus.send({ t: 'hi', room: this.room, from: this.me, name: S.player.name });
    notify('raid', `${S.player.name}さんがレイド「${this.info.name}」に挑んでいる！`, { banner: false });
  }

  // ---------------------------------------------------------------- 共有の体力
  initPool() {
    this.poolMax = this.info.pool;
    this.partMax = { a: this.poolMax }; this.mine = { a: 0 }; this.sim = { a: 0 };
    this.k = (N - this.realN) / ((N - 1) * this.realN);
    this.killed = false;
  }
  myTot() { return { a: this.mine.a + this.sim.a * this.k }; }
  partLeft(p) {
    let v = this.partMax[p] - this.mine[p] - this.sim[p] * this.k;
    for (const r of this.remote.values()) v -= (r.tot && r.tot[p]) || 0;
    return v;
  }
  sharedHp() { return Math.max(0, this.partLeft('a')); }
  recv(m) {
    if (!m || m.room !== this.room || m.from === this.me) return;
    if (m.t === 'dmg' && m.tot) this.remote.set(m.from, { tot: m.tot, pts: m.pts || 0, name: m.name || '', own: m.own || 0, final: !!m.final });
    else if (m.t === 'hi' && !this.remote.has(m.from)) this.remote.set(m.from, { tot: {}, pts: 0, name: m.name || '', own: 0 });
  }
  sendTot(final = false) {
    if (!this.bus || !this.partMax) return;
    const tot = this.myTot();
    for (const p in tot) tot[p] = Math.round(tot[p]);
    this.bus.send({ t: 'dmg', room: this.room, from: this.me, tot, own: Math.round(this.mine.a), pts: this.myScore(), name: S.player.name, final });
  }
  /** 共有の体力をボスの棒に出す（自分・仲間・観客席・ほかの人のダメージの合計から） */
  syncHp() {
    const F = this.F, b = this.battle;
    if (!F || this.killed || !b) return;
    F.hp = Math.min(this.poolMax, this.sharedHp());
    if (b.view) b.view.setEnemyHp(F.hp, F.maxHp);
  }
  /** 毎フレーム：ほかの人のダメージで体力がなくなったら、たおれる */
  syncPool(dt) {
    const F = this.F, b = this.battle;
    if (!F || this.killed || !b) return;
    if (!F.alive) { this.killed = true; this.sendTot(true); return; }
    this.syncHp();
    if (F.hp <= 0 && !b.over && ['dodge', 'player', 'announce', 'rest', 'downed', 'intro'].includes(b.phase.name)) this.killShared();
    this.sendT -= dt;
    if (this.sendT <= 0) { this.sendT = 1; this.sendTot(false); }
  }
  killShared() {
    const F = this.F, b = this.battle;
    if (!F || !F.alive || !b || b.over) return;
    F.hp = 0;
    b.foeDown(F);
    this.sendTot(true);
  }
  /** 舞台のふちの参加者：ラウンドごとに、まとめて攻撃（CoopBattle から） */
  coopCrowd(b, f) {
    if (!this.crowd.length || !f.alive) return;
    const per = this.crowdPerRound();
    let dmg = 0;
    for (const c of this.crowd) dmg += per * c.rate * rand(0.8, 1.2);
    dmg = Math.round(dmg);
    this.crowdDealt += dmg;
    this.sim.a += dmg;
    f.hp = Math.max(0, f.hp - dmg);
    this.syncHp();
    const V = b.view;
    V.burst(V.centerOf('enemy'), 0xfff3dd, 16, 2.6);
    V.flash('enemy', 0xffffff, 0.6);
    V.num('enemy', `観客席の${this.crowd.length}人 ${Math.round(dmg * this.k).toLocaleString()}`, 'dmg');
    audio.sfx('hit');
  }
  /** ふちの1人ぶんの、1ラウンドの攻撃（まわりのAIの仲間（回復役をのぞく）の平均の7割） */
  crowdPerRound() {
    const ds = this.team.filter((T) => T.f && T.role !== 'healer').map((T) => T.f.dmg);
    return (ds.length ? ds.reduce((a, x) => a + x, 0) / ds.length : 300) * 0.7;
  }
  onAiAllyDown(b, f) {
    const T = this.team.find((t) => t.f === f);
    if (T) { this.hud.toast(`${T.name}の${monName(T.mon)}がたおれた…（1ラウンド休んでもどる）`, 2); T.tamer.once('fist'); }
  }

  // ---------------------------------------------------------------- 順位と表示
  /** レイドの順位に使う自分の点：与えたダメージ＋回復×1.2（版7.2〜：よける戦いなので、受けたダメージは点にしない） */
  myScore() {
    const s = this.battle && this.battle.stat;
    if (!s) return this.lastPts || 0;
    return Math.round(s.dmg + s.heal * 1.2);
  }
  /** 20人の貢献：自分は評価点、部屋の人は届いた評価点、AIは働きから */
  scores() {
    const R = (id) => (id && this.remote.get(id)) || null;
    const rows = [{ id: this.me, name: S.player.name, me: true, real: true, score: this.myScore() }];
    for (const T of this.team) {
      const r = R(T.id), dealt = T.f ? T.f.dealt : 0;
      rows.push({ id: T.id, name: T.name, real: T.real, score: r ? r.pts : Math.round(dealt * (T.role === 'healer' ? 1.6 : 1)) });
    }
    const per = this.crowd.length ? (this.crowdDealt || 0) / this.crowd.length : 0;
    for (const c of this.crowd) { const r = R(c.id); rows.push({ id: c.id, name: c.name, real: c.real, score: r ? r.pts : Math.round(per * c.rate) }); }
    rows.sort((a, b2) => b2.score - a.score);
    rows.forEach((r, i) => { r.rank = i + 1; });
    return rows;
  }
  /** 右の表：まわりの仲間＋観客席、見出しに自分の順位 */
  updateBar() {
    const b = this.battle;
    if (!b || !b.view) return;
    const me = this.scores().find((r) => r.me);
    b.sideTitle = `${N}人・あなたの貢献 ${me.rank}位`;
    b.sideExtra = [{ name: `観客席の${this.crowd.length}人${this.realN > 1 ? `（部屋の仲間${this.realN - 1}人）` : ''}`, hp: 1, tag: '', nobar: true }];
    b.refreshSide();
  }
  clearUi() {
    if (this.barEl) { this.barEl.remove(); this.barEl = null; }
    for (const m of this.marks || []) m.remove();
    this.marks = [];
    for (const T of this.team) if (T.revMark) { T.revMark.remove(); T.revMark = null; }
    for (const s of this.shots) this.scene && this.scene.remove(s.mesh);
    this.shots = [];
  }
  updateBattle(dt) {
    const b = this.battle;
    if (!b || b.over || !this.F) return;
    this.syncPool(dt);
    this.barT -= dt;
    if (this.barT <= 0) { this.barT = 1; this.updateBar(); }
  }

  // ---------------------------------------------------------------- ボス本体の抽選
  /**
   * 与えたダメージの多い順に、その人の割合で抽選。当たらなければ次の人へ（かならずちょうど1人が当たる。その人の当たる確率＝ダメージの割合）。
   * 部屋に人がいるときは、人は自分の魔獣のダメージ（own）、AIはまとめて1つ（残り全部）にして、みんなの画面で同じ順と同じ乱数（部屋の合言葉から）で決める
   */
  async bossLottery() {
    if (this.bus) {
      // 部屋のみんなの「最後の数」がそろうまで待つ（6秒まで）
      this.sendTot(true);
      for (let t = 0; t < 60 && [...this.remote.values()].some((r) => !r.final); t++) { await wait(100); if (!this.scene) return null; }
    }
    const rows = [{ id: String(this.me), name: S.player.name, me: true, real: true, w: Math.round(this.mine.a) }];
    for (const [id, r] of this.remote) rows.push({ id: String(id), name: r.name || '部屋の仲間', real: true, w: Math.round(r.own || 0) });
    const realSum = rows.reduce((a, r) => a + r.w, 0);
    const aiTotal = Math.max(0, this.poolMax - realSum);
    const ais = [];
    for (const T of this.team) if (!T.real) ais.push({ name: T.name, est: T.f ? T.f.dealt : 0 });
    const per = this.crowd.length ? (this.crowdDealt || 0) / this.crowd.length : 0;
    for (const c of this.crowd) if (!c.real) ais.push({ name: c.name, est: per * c.rate });
    if (this.bus) { if (aiTotal > 0) rows.push({ id: 'ai', name: 'AIの魔獣使い', real: false, w: aiTotal, ais }); }
    else {
      const estSum = ais.reduce((a, x) => a + x.est, 0) || 1;
      for (const a of ais) rows.push({ id: 'ai:' + a.name, name: a.name, real: false, w: Math.round(aiTotal * a.est / estSum) });
    }
    rows.sort((a, b2) => b2.w - a.w || (a.id < b2.id ? -1 : 1));
    const total = rows.reduce((a, r) => a + r.w, 0);
    if (total <= 0) return null;
    const rnd = this.room ? rng(hashStr(`raid:${this.room}:${this.bossId}`)) : Math.random;     // 部屋では、みんなの画面で同じ乱数
    let left = 1, win = rows[rows.length - 1];
    for (const r of rows) {
      const share = r.w / total;
      const q = left > 1e-9 ? Math.min(1, share / left) : 1;
      if (rnd() < q) { win = r; break; }
      left -= share;
    }
    if (win.ais && win.ais.length) { const a = win.ais.reduce((x, y) => (y.est > x.est ? y : x)); win = { ...win, name: a.name }; }
    const mine = rows.find((r) => r.me);
    return { win, myChance: mine ? mine.w / total : 0 };
  }
  // ---------------------------------------------------------------- 終わり
  onTimeUp() {
    const b = this.battle;
    if (!b || b.over) return;
    this.hud.toast('時間切れ！', 2);
    this.sendTot(true);
    b.end('timeup');
  }

  async onBossDefeated(battle, f) {
    this.killed = true;
    this.sendTot(true);
    this.lastPts = this.myScore();
    const rows = this.scores();
    this.clearUi();
    const A = this.boss.actor, sp = DB.species[this.bossId];
    const rounds = battle.round;
    this.hud.setMode('cinema');
    A.yOffset = 0;
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.6 });
    await wait(900);
    if (!this.scene) return;
    bigWord(`${sp.name}をしずめた！`);
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    for (const fg of this.figs) fg.once('cheer');
    const me = rows.find((r) => r.me);
    const grade = raidGrade(me.rank, rows.length);
    battle.giveRewards();
    const O = this.raidRec();
    const lines = [`${rounds}ラウンドでしずめた！ あなたの貢献は ${rows.length}人中 ${me.rank}位、評価は「${grade}」！`];
    lines.push(`貢献の上位：${rows.slice(0, 3).map((r) => `${r.rank}位 ${r.name}${r.me ? '（あなた）' : r.real ? '（部屋の仲間）' : ''}`).join('・')}`);
    if (!this.practice) {
      const matN = { S: 4, A: 3, B: 2, C: 1 }[grade];
      const money = { S: 8000, A: 6000, B: 4000, C: 3000 }[grade];
      addItem(this.info.mat, matN); addMoney(money);
      if (grade === 'S') addItem('charm', 1);
      O.clears = (O.clears || 0) + 1;
      lines.push(`${DB.items[this.info.mat].name}×${matN}・${money.toLocaleString()}G${grade === 'S' ? '・守りの護符×1' : ''}を手に入れた！（今週の報酬 あと${Math.max(0, TRIES - O.tries)}回）`);
    } else lines.push('練習なので、報酬はありません（今週の報酬は3回もらった）。');
    // 記録は「何ラウンドでしずめたか」（版7.1までの記録は秒の t。少ないラウンドで更新する）
    const best = O.best[this.bossId];
    const first = !best;
    const faster = !first && rounds < (best.r || 99);
    if (first || faster) O.best[this.bossId] = { r: rounds, grade, at: Date.now() };
    S.online.wk.raidBest = Math.max(S.online.wk.raidBest || 0, this.lastPts);
    const titles = [];
    if (first && addTitle('天の祭壇の勇者')) titles.push('天の祭壇の勇者');
    if (grade === 'S' && addTitle(TITLE_S[this.bossId])) titles.push(TITLE_S[this.bossId]);
    if (Object.keys(O.best).length >= 4 && addTitle('四天をしずめし者')) titles.push('四天をしずめし者');
    if (first) lines.push(`${sp.name}をはじめてしずめた！（${rounds}ラウンド）`);
    else if (faster) lines.push(`いちばん少ないラウンドの記録を更新した！（${rounds}ラウンド）`);
    if (titles.length) lines.push(`称号「${titles.join('」「')}」を手に入れた！`);
    save();
    notify('raid', `${S.player.name}さんたちが、レイド「${this.info.name}」をしずめた！（${rounds}ラウンド）`);
    await wait(1500);
    if (!this.scene) return;
    this.hud.setMode('none');
    await this.hud.talk(lines);
    if (!this.scene) return;
    // ボス本体は1人だけ（練習のときはなし）
    if (!this.practice) await this.bossCatch(battle, f);
    if (!this.scene) return;
    // ボスは空へ帰る
    this.hud.setMode('cinema');
    if (this.boss) {
      A.model.play('idle', { force: true });
      this.ascend = A;
      audio.sfx('wind');
      await wait(2200);
      this.ascend = null;
      if (!this.scene) return;
      A.removeFrom(this.scene);
      this.actors = this.actors.filter((x) => x !== A);
      this.boss = null;
    }
    battle.over = false;
    battle.end('boss');
  }

  /** ボス本体：与えたダメージの多い順の抽選で、当たった1人だけがゲット（ランタンはいらない） */
  async bossCatch(battle, f) {
    const sp = DB.species[this.bossId];
    const res = await this.bossLottery();
    if (!this.scene || !res) return;
    const { win, myChance } = res;
    const pct = `${(myChance * 100).toFixed(myChance < 0.1 ? 1 : 0)}%`;
    await this.hud.talk([`${sp.name}をゲットできるのは、20人の中の1人だけ。与えたダメージの多い順に、その割合の確率で抽選する……（あなたの確率 ${pct}）`]);
    if (!this.scene) return;
    if (!win.me) {
      audio.sfx('select');
      await this.hud.talk([`抽選の結果……${win.name}${win.real ? 'さん' : ''}が、${sp.name}をゲットした！`]);
      return;
    }
    audio.sfx('rainbow');
    bigWord('抽選に当たった！');
    await wait(900);
    if (!this.scene) return;
    await this.hud.talk([`抽選の結果……あなたが当たった！ ${sp.name}が、しずかにこちらを見ている。`]);
    if (!this.scene) return;
    f.defeated = false; f.hp = 1; f.state = 'down';
    battle.canCapture = true;
    const { runCapture } = await import('../game/capture.js');
    const r = await runCapture(this, battle, f, { free: true, sure: true, label: '天のランタンを 投げた！' });
    if (!this.scene) return;
    if (r && r.success) {
      r.mon.appearance.scale = clamp(1.5 / (sp.height || 3), 0.3, 0.6);
      S.flags.raidBossCaught = { ...(S.flags.raidBossCaught || {}), [this.bossId]: true };
      save();
      // 仲間にしたので、空へは帰らない
      const A = this.boss && this.boss.actor;
      if (A) { A.removeFrom(this.scene); this.actors = this.actors.filter((x) => x !== A); this.boss = null; }
    }
  }

  async onEnd(res, b) {
    this.battle = null;
    if (!this.killed) this.sendTot(true);
    b.destroy();
    this.clearUi();
    this.hud.setMode('explore');
    audio.bgm('sky_day');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    const sp = DB.species[this.bossId];
    if (res === 'boss') await this.hud.talk(['天の大祭壇に、静かな風だけが残った。（レイドのボスは、毎週月曜の朝に入れかわります）']);
    else if (res === 'lose' || res === 'flee') {
      if (this.boss) { this.ascend = this.boss.actor; await wait(1600); this.ascend = null; }
      if (!this.scene) return;
      await this.hud.talk([b.timedOut ? `${b.maxRounds}ラウンドのうちに しずめられなかった… ${sp.name}は雲の向こうへ去っていった。` : `力つきてしまった… ${sp.name}は雲の向こうへ去っていった。`, '（与えた分の評価点は、週のランキング「ボス貢献」に入ります）']);
    }
    this.leave();
  }
  leave() {
    if (this.battle || !this.scene || this.leaving) return;     // 場面を出たあとの会話の続きからは動かない
    this.leaving = true;
    audio.sfx('close');
    save();
    go('town', { from: 'board' });
  }

  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    if (this.battle) this.updateBattle(dt);
    if (this.ascend) { this.ascend.yOffset += dt * (4 + this.ascend.yOffset * 1.2); if (Math.random() < rdt * 20) this.fx.rise(this.ascend.pos, { color: this.info.col, count: 2, radius: 2, size: 0.6, life: 1, speed: 3 }); }
    this.sky.update(dt, engine.time, this.player.pos);
    if (this.cloudMat) this.cloudMat.uniforms.uT.value += dt;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.1;
  }

  async exit() {
    this.clearUi();
    for (const T of this.team) if (T.tag) T.tag.remove();
    if (this.busOff) this.busOff();
    if (this.bus) { const bb = this.bus; setTimeout(() => bb.close(), 800); }
    if (this.orbGeo) this.orbGeo.dispose();
    for (const m of Object.values(this.orbMats || {})) m.dispose();
    if (this.cloudMat) this.cloudMat.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
