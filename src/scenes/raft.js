// マルチボス「外海の大いかだ」：三つ首の海の暴君トリプルシャチーン（2〜4人。仲間が足りないときはAIの魔獣使いが入る）
// 3つの首（左・まんなか・右）はそれぞれ体力があり、0になると20秒気絶する。2つ以上気絶していると体の守りが下がる。
// ときどき海にもぐって、いかだに跳び上がる（着地の直後は首がむき出し）。
// 音波のしるし：しるしをつけられた魔獣が「共鳴の貝」の上に立つと、音波がはね返る。
// HP30%から「三重奏の大波」：3方向から大波（まんなかの三角だけが安全）。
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
import { S, partyMons, save, addItem, addTitle, totalLanterns, setActive } from '../game/state.js';
import { createMonster, healFull, monName } from '../game/monster.js';
import { banner, bigWord } from '../ui/hud.js';
import { pick, rand, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';
import { coopRoleIndex, coopCrew, seatCrew, coopMonster, coopLook, aiNames, crewLine } from '../game/coop.js';

const ENTRY = { x: 0, z: 9.5 };
const BOSS_AT = { x: 0, z: -4 };
const HEADS = ['L', 'M', 'R'];
const HEAD_NAME = { L: '左の首', M: 'まんなかの首', R: '右の首' };
const AI_PICKS = { tank: ['yadoshiro', 'pukutoge'], breaker: ['tsurugikajiki', 'bokushako', 'naminoriruka'], healer: ['yurumana', 'pokerika'] };
const AI_NAMES = ['リク', 'ミナ', 'ゴウ', 'ハルカ', 'ソラ', 'カエデ', 'トワ', 'ナギ'];
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8'];
let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/raft/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

export class RaftScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.r - 0.7, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 16.6, weather: 'wind', fogNear: 70, fogFar: 230, palette: 'sea', leaves: false, fireflies: false });
    const g = await loadGLB('assets/models/env/raft.glb');
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.seaMat = this.makeSea();
    this.shellGlows = [];
    this.root.traverse((o) => {
      let m;
      if (!o.isMesh) return;
      if (o.name === 'raft_sea_trans') { o.material = this.seaMat; o.renderOrder = 1; }
      if ((m = /^raft_shell(\d)_glow/.exec(o.name))) this.shellGlows[+m[1] - 1] = o;
    });
    this.shells = L.shells.map((s) => ({ x: s[0], z: s[1] }));
    for (const g of this.shellGlows) if (g) g.visible = false;     // しるしがついたときだけ光る
    this.ground = new FlatGround((x, z) => (Math.hypot(x, z) < L.r + 0.3 ? L.deck : -0.6));
    this.player.setPos(ENTRY.x, ENTRY.z, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.62; this.rig.maxDist = 12; this.rig.dist = 10; this.rig.snap(this.player.pos);
    this.camRadius = 17;
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: ENTRY.x, z: ENTRY.z + 3.0, r: 2.4, label: '出る', action: () => this.leave() });
    audio.bgm('sea_day');
    this.team = [];
    await this.spawnBeast();
    setTimeout(() => this.lobby(), 700);
  }

  makeSea() {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 } },
      vertexShader: /* glsl */`uniform float uT; varying vec3 vW; varying vec2 vUv;
        #include <fog_pars_vertex>
        void main(){
          vUv = uv;
          vec4 w = modelMatrix * vec4(position, 1.0);
          w.y += (sin(w.x * 0.3 + uT * 1.2) * cos(w.z * 0.27 - uT) + sin((w.x - w.z) * 0.5 + uT * 1.8) * 0.35) * 0.2;
          vW = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uT; varying vec3 vW; varying vec2 vUv;
        #include <fog_pars_fragment>
        void main(){
          float d = clamp(vUv.y, 0.0, 1.0);
          vec3 c = mix(vec3(0.16, 0.6, 0.82), vec3(0.04, 0.22, 0.5), smoothstep(0.2, 1.0, d));
          float w = sin(vW.x * 1.9 + uT * 1.6) * sin(vW.z * 1.7 - uT * 1.2) + sin((vW.x + vW.z) * 4.1 + uT * 2.6) * 0.4;
          c += vec3(1.0) * smoothstep(1.15, 1.4, w) * 0.28;
          float foam = 1.0 - smoothstep(15.0, 16.8, length(vW.xz));
          c = mix(c, vec3(0.95, 1.0, 1.0), foam * (0.45 + 0.4 * sin(uT * 2.0 + atan(vW.z, vW.x) * 9.0)));
          gl_FragColor = vec4(c, 0.92);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }

  async spawnBeast() {
    const mon = createMonster('tripleshachin', { level: 58, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.tripleshachin.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(BOSS_AT.x, -24, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.lockT = 1e9;
    a.obj.visible = false;                 // 海の中にいる
    this.actors.push(a);
    this.beast = { actor: a, mon };
  }

  // ---------------------------------------------------------------- 募集と役割
  async lobby() {
    if (this.battle || !this.beast) return;
    const intro = { who: '', text: '群島の外の、深い青の海。大きないかだの上で、魔獣使いたちが波の向こうをじっと見つめている。' };
    let r = coopRoleIndex(this.params, ['breaker', 'tank', 'healer']);
    if (r != null) await this.hud.talk([intro]);
    else r = (await this.hud.talk([intro, { who: '', text: '掲示板の募集を見て、魔獣使いたちが集まってきた。いっしょに挑戦する？', choices: ['挑戦する', 'やめる'] }])) === 0 ? 0 : null;
    if (r == null) { this.leave(); return; }
    const role = 'breaker';
    this.myRole = role;
    await this.makeTeam(role);
    await this.hud.talk([
      crewLine(this.team),
      'みんなで同じ攻撃（白い箱の弾）をよけて、よけきった人だけが攻撃できる。HPが一度でもなくなったら、もうもどれない（あとは観戦）。' + DB.bal.duel.coopRounds + 'ラウンドのうちに倒そう！',
    ]);
    this.beastIntro();
  }
  async makeTeam(role) {
    const roles = role === 'breaker' ? ['tank', 'breaker', 'healer'] : role === 'tank' ? ['breaker', 'breaker', 'healer'] : ['tank', 'breaker', 'breaker'];
    const lv = Math.max(56, Math.min(DB.bal.levelCap, (partyMons()[0]?.stats.level || 56) + 1));
    const crew = coopCrew(this.params), seats = seatCrew(roles, crew);
    const names = aiNames(AI_NAMES, crew);
    let side = 1;
    for (let i = 0; i < roles.length; i++) {
      const rl = roles[i], M = seats[i];
      const sp = pick(AI_PICKS[rl]);
      const mon = M ? coopMonster(M, lv) : createMonster(sp, { level: lv, grade: 'A', kind: 'wild' });
      if (!M) mon.stats.learned = DB.species[sp].skills.slice(1);
      const a = await MonsterActor.create(mon);
      if (!this.scene) return;
      const x = -4.2 + i * 4.2, z = ENTRY.z - 2.6;
      a.setPos(x, z, this); a.face(Math.PI, true); a.addTo(this.scene); this.actors.push(a);
      const t = await HumanActor.create('player', coopLook(M, { hair: Math.floor(Math.random() * 6), colors: { cloth: pick(CLOTHC), hair: pick(HAIRC) } }));
      t.setPos(x + 0.6, z + 1.9, this); t.face(Math.PI, true); t.addTo(this.scene); this.actors.push(t);
      t.once('wave');
      if (rl === 'breaker') side = -side;
      this.team.push({ name: M ? M.name : names[i], real: !!M, role: rl, mon, actor: a, tamer: t, side: rl === 'breaker' ? side : 1 });
    }
  }
  async beastIntro() {
    const A = this.beast.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    let t = 0;
    const C = new THREE.Vector3(BOSS_AT.x, this.L.deck, BOSS_AT.z);
    // 版7.5：いかだのまん中の帆（x ±2.4・z≒0 の板）が前に来ないように、ななめ横の低い所から写す。
    //   はじめは大シャチが跳び出す沖（z −12 あたり）を見て、跳び上がったら大シャチの顔へ
    this.cineUpdate = (dt) => {
      t += dt;
      const a = Math.min(1, t / 4), e = a * a * (3 - 2 * a);
      this.camera.position.set(C.x + 10 - e * 3.8, C.y + 2.2 - e * 0.2, C.z + 5 + e * 1.2);
      this.camera.lookAt(C.x, C.y + 1.2 - e * 0.7, C.z - 10 + e * 10);
    };
    audio.bgm(null);
    audio.sfx('wave');
    for (let i = 0; i < 3; i++) setTimeout(() => this.splash(new THREE.Vector3(rand(-6, 6), 0, -19 + rand(-2, 2)), 1.6), 300 + i * 400);
    await wait(1500);
    // 海からいかだへ跳び上がる
    A.setPos(BOSS_AT.x, BOSS_AT.z, this);
    A.obj.visible = true;
    if (A.model.has('leap')) A.model.play('leap', { loop: false, force: true });
    this.splash(new THREE.Vector3(BOSS_AT.x, this.L.deck, BOSS_AT.z - 3), 2.6);
    audio.sfx('splash'); audio.sfx('stomp'); engine.shake(0.5, 1.0);
    await wait(1400);
    if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
    audio.sfx('roar', { pitch: 0.55 }); engine.shake(0.4, 1.0);
    banner('三つ首の海の暴君', 'トリプルシャチーン', 2.2);
    await wait(2200);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }
  splash(p, k = 1) {
    this.fx.burst(p.clone().setY(Math.max(p.y, 0) + 0.3), { color: 0xeaf8ff, color2: 0x9ad6f2, count: Math.round(24 * k), speed: 4 * k, up: 4 * k, size: 0.45, life: 0.9 });
    this.fx.ring(p, { color: 0xffffff, radius: 2.5 * k, life: 0.8, width: 0.25, opacity: 0.7 });
  }

  // ---------------------------------------------------------------- 戦い
  newHead() { return { hp: this.headMax, stun: 0 }; }
  async startBattle() {
    const A = this.beast.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    // 版7.2〜：よける箱のマルチボス（src/game/duel_coop.js）。前の仕掛け（updateBattle など）は使わない
    const b = new CoopBattle(this, { boss: { actor: A, mon: this.beast.mon }, crew: this.team, bgm: 'multi', onEnd: (res) => this.onEnd(res, b) });
    this.battle = b;
    await b.start();
    this.hud.hint('みんなで同じ攻撃をよけよう！ よけきった人だけが<b>こうげき</b>できる', 4);
  }

  /** 大シャチの考え：注目している相手をねらう。かみつき・ブレス・もぐって跳び上がる・音波のしるし・三重奏の大波 */
  bossAIFor(b, f) {
    if (!this.beast || f.actor !== this.beast.actor) return null;
    return (dt) => this.beastAI(b, f, dt);
  }
  beastAI(b, f, dt) {
    if (!f.alive || this.dive || this.waves) return;
    if (!f.canAct() || f.state !== 'free') return;
    let tgt = null, best = -1;
    for (const a of b.allies) if (a.targetable) { const v = (f.threat && f.threat.get(a)) || 0; if (v > best) { best = v; tgt = a; } }
    if (!tgt) return;
    const d = f.actor.dist(tgt.actor);
    f.ai.t -= dt;
    const dx = tgt.pos.x - f.pos.x, dz = tgt.pos.z - f.pos.z;
    if (d > 5.2 && d < 11) b.chase(f, dx, dz, f.speed() * 0.45, dt);
    else f.actor.faceTo(tgt.pos.x, tgt.pos.z);
    if (f.ai.t > 0) return;
    const p2 = f.hpRatio() < 0.3;
    f.ai.t = rand(1.7, 2.5) * (p2 ? 0.85 : 1);
    f.actor.faceTo(tgt.pos.x, tgt.pos.z, true);
    if (p2 && !this.waveOn) { this.waveOn = true; this.waveT = 0; }
    if (this.waveOn && this.waveT <= 0) { this.startWaves(b, f); return; }
    f.flags.diveN = (f.flags.diveN ?? 5) - 1;
    if (f.flags.diveN <= 0) { f.flags.diveN = 6; this.startDive(b, f); return; }
    if (this.markT <= 0 && !this.mark) { this.startMark(b, f); return; }
    if (d < 5.2 && Math.random() < 0.65) b.useSkill(f, 'shachikamitsuki', tgt);
    else if (d < 8.5) b.useSkill(f, 'shachiburesu', tgt);
    else b.useSkill(f, 'basic1', tgt);
  }
  /** 当たった向きの首が受けとめる（本体には25%）。首が気絶していれば本体へ。2つ以上気絶で1.35倍、むき出しのあいだは首2倍・本体1.5倍 */
  dmgHook(b, att, def, dmg) {
    if (!this.beast || def.actor !== this.beast.actor || !this.heads) return dmg;
    if (att.role === 'tank' || (att === b.ally && this.myRole === 'tank')) def.threat && def.threat.set(att, (def.threat.get(att) || 0) + dmg * 2.5);
    const k = this.headFor(att, def);
    const stunned = HEADS.filter((h) => this.heads[h].stun > 0).length;
    const mult = (stunned >= 2 ? 1.35 : 1) * (this.exposedT > 0 ? 1.5 : 1);
    if (!k) return dmg * 0.5 * mult;                         // うしろからは、かたい背中
    const H = this.heads[k];
    if (H.stun > 0) return dmg * mult;
    H.hp -= dmg * (this.exposedT > 0 ? 2 : 1);
    this.fx.burst(this.headPos(k), { color: 0xdff6ff, color2: 0x9ad6f2, count: 5, speed: 3, up: 1.2, size: 0.28, life: 0.3, shape: 2 });
    if (H.hp <= 0) { this.stunHead(k); if (att === b.ally) b.credit('breaks'); }
    else if (att === b.ally && !this._headHint) { this._headHint = true; this.hud.hint(`${HEAD_NAME[k]}に当たった！ 首の体力を0にすると気絶する`, 3); }
    return dmg * 0.25 * mult;
  }
  headFor(att, def) {
    const A = def.actor, y = A.yaw;
    const rx = att.pos.x - def.pos.x, rz = att.pos.z - def.pos.z;
    const a = angleDiff(y, Math.atan2(rx, rz));                // 大シャチから見た相手の向き（正は右手側）
    if (Math.abs(a) > 1.75) return null;
    if (Math.abs(a) < 0.42) return 'M';
    return a > 0 ? 'R' : 'L';
  }
  headPos(k) {
    const A = this.beast.actor, y = A.yaw;
    const s = k === 'L' ? -1 : k === 'R' ? 1 : 0;
    const p = A.centerPos();
    p.x += Math.sin(y) * 1.6 + Math.cos(y) * s * 1.4; p.z += Math.cos(y) * 1.6 - Math.sin(y) * s * 1.4; p.y += 0.9;
    return p;
  }
  stunHead(k) {
    const H = this.heads[k];
    H.hp = 0; H.stun = 20;
    const f = this.battle.enemies[0];
    audio.sfx('crit');
    this.fx.burst(this.headPos(k), { color: 0xffe27a, color2: 0xffffff, count: 26, speed: 5, up: 2, size: 0.45, life: 0.8, shape: 2 });
    this.fx.number(this.headPos(k), `${HEAD_NAME[k]}が気絶した！`, 'word');
    if (f.state === 'free' && f.actor.model.has('stun' + k)) f.actor.once('stun' + k);
    const n = HEADS.filter((h) => this.heads[h].stun > 0).length;
    if (n === 2) this.hud.hint('首が<b>2つ気絶</b>した！ 体の守りが下がっている', 3);
    if (n === 3) {
      this.allStuns++;
      f.status.stun = 5; f.state = 'stun'; f.act = null; f.flags.exposed = 5;
      if (f.actor.model.has('stunM')) { f.actor.model.play('stunM', { loop: true, fade: 0.2, force: true }); f.actor.lockT = 5; }
      engine.hitStop(0.12); engine.shake(0.45, 0.7);
      bigWord('3つの首がぜんぶ気絶した！');
    }
  }
  // もぐって、いかだに跳び上がる
  startDive(b, f) {
    this.dive = { t: 0, phase: 'down', ang: Math.atan2(f.pos.x, f.pos.z) };
    if (f.actor.model.has('dive')) f.actor.model.play('dive', { loop: false, fade: 0.2, force: true });
    f.actor.lockT = 99; f.state = 'channel'; f.act = null;
    audio.sfx('wave');
    this.fx.number(f.actor.headPos(), '海にもぐった！', 'word');
  }
  updateDive(b, f, dt) {
    const D = this.dive;
    D.t += dt;
    if (D.phase === 'down' && D.t > 0.9) {
      D.phase = 'swim'; D.t = 0;
      f.flags.dive = true; f.actor.obj.visible = false;
      this.splash(f.actor.pos.clone(), 1.6);
    } else if (D.phase === 'swim') {
      // 背びれの波が、いかだのまわりを回る
      D.ang += dt * 0.9;
      const x = Math.sin(D.ang) * (this.L.r + 4), z = Math.cos(D.ang) * (this.L.r + 4);
      if (Math.random() < dt * 5) this.fx.ring(new THREE.Vector3(x, 0.05, z), { color: 0xffffff, radius: 2.2, life: 0.7, width: 0.25, opacity: 0.6 });
      if (D.t > 3.2) {
        const live = b.allies.filter((a) => a.alive);
        const tg = live.length ? pick(live) : null;
        const p = tg ? tg.pos.clone() : new THREE.Vector3();
        const l = Math.hypot(p.x, p.z), lim = this.L.r - 4.5;
        if (l > lim) { p.x *= lim / l; p.z *= lim / l; }
        D.phase = 'warn'; D.t = 0; D.at = p;
        this.fx.telegraph(new THREE.Vector3(p.x, this.L.deck, p.z), { shape: 'circle', radius: 4.2, dur: 1.6, color: 0xff4a3a });
        audio.sfx('windup', { pitch: 0.6 });
        if (!this._diveHint) { this._diveHint = true; this.hud.hint('大シャチが跳び上がってくる！ <b>赤い円</b>から離れよう。着地のあとは首がむき出し！', 4); }
      }
    } else if (D.phase === 'warn' && D.t > 1.6) {
      const p = D.at;
      f.actor.setPos(p.x, p.z, this);
      f.actor.faceTo(0, 0, true);
      f.actor.obj.visible = true; f.flags.dive = false;
      if (f.actor.model.has('leap')) f.actor.model.play('leap', { loop: false, force: true });
      this.splash(new THREE.Vector3(p.x, this.L.deck, p.z), 2.4);
      audio.sfx('stomp'); audio.sfx('splash'); engine.shake(0.55, 0.8);
      for (const a of b.allies) {
        if (!a.alive) continue;
        const dx = a.pos.x - p.x, dz = a.pos.z - p.z, d = Math.hypot(dx, dz);
        if (d < 4.2 + a.radius) b.deal(f, a, 70, 'water', { knock: 3.5, dir: new THREE.Vector3(dx / (d || 1), 0, dz / (d || 1)) });
      }
      this.exposedT = 6;
      this.fx.number(f.actor.headPos(), '首がむき出し！', 'word');
      D.phase = 'land'; D.t = 0;
    } else if (D.phase === 'land' && D.t > 1.2) {
      this.dive = null;
      f.actor.lockT = 0; b.setFree(f);
      f.actor.model.play('idle', { fade: 0.2, force: true });
    }
  }
  // 音波のしるし
  startMark(b, f) {
    const live = b.allies.filter((a) => a.alive);
    if (!live.length) return;
    const tg = pick(live);
    b.useSkill(f, 'onpanoshirushi', tg);
    this.mark = { tg, t: 5.5 };
    this.markT = rand(15, 19);
    this.markEl = this.fx.mark(() => (this.mark && this.mark.tg.alive ? this.mark.tg.actor.headPos().setY(this.mark.tg.actor.headPos().y + 0.4) : null), '♪しるし', 'weak');
    for (const g of this.shellGlows) if (g) g.visible = true;
    if (tg === b.ally) this.hud.hint('あなたの魔獣に<b>音波のしるし</b>がついた！ 光る<b>共鳴の貝</b>の上へ急ごう', 4);
    else this.hud.hint('仲間に<b>音波のしるし</b>がついた！ 共鳴の貝の上に立つと、音波がはね返る', 3.5);
  }
  onShell(p) { return this.shells.some((s) => Math.hypot(p.x - s.x, p.z - s.z) < 1.9); }
  updateMark(b, f, dt) {
    const M = this.mark;
    M.t -= dt;
    // AIの仲間は、しるしがついたら近い貝へ走る
    const T = this.team.find((t) => t.f === M.tg);
    if (T && M.tg.alive && M.tg.state === 'free' && !this.onShell(M.tg.pos)) {
      let best = this.shells[0], bd = 1e9;
      for (const s of this.shells) { const d = Math.hypot(s.x - M.tg.pos.x, s.z - M.tg.pos.z); if (d < bd) { bd = d; best = s; } }
      M.tg.actor.move(best.x - M.tg.pos.x, best.z - M.tg.pos.z, M.tg.actor.runSpeed, dt, this);
    }
    if (Math.random() < dt * 4 && M.tg.alive) this.fx.ring(M.tg.pos.clone(), { color: 0xb07cff, radius: 1.6, life: 0.5, width: 0.18, opacity: 0.7 });
    if (M.t > 0) return;
    const p = M.tg.pos.clone();
    if (M.tg.alive && this.onShell(p)) {
      this.reflects++;
      audio.sfx('bell', { pitch: 1.3 });
      this.fx.burst(p.clone().setY(p.y + 1), { color: 0x9fe8ff, color2: 0xffffff, count: 40, speed: 6, up: 2, size: 0.5, life: 0.9, shape: 2 });
      b.deal(M.tg, f, 90, 'water', {});
      if (f.alive && f.state !== 'stun') {
        f.status.stun = 3.5; f.state = 'stun'; f.act = null; f.flags.exposed = 3.5;
        if (f.actor.model.has('stunM')) { f.actor.model.play('stunM', { loop: true, fade: 0.2, force: true }); f.actor.lockT = 3.5; }
      }
      this.fx.number(f.actor.headPos(), '音波がはね返った！', 'word');
    } else {
      audio.sfx('boom', { pitch: 1.4 });
      this.fx.ring(p, { color: 0xb07cff, radius: 4.6, life: 0.7, width: 0.5, opacity: 0.8 });
      for (const a of b.allies) {
        if (!a.alive) continue;
        if (Math.hypot(a.pos.x - p.x, a.pos.z - p.z) < 4.6 + a.radius) { b.deal(f, a, 60, 'dark', {}); b.addStatus(a, 'confuse', 3); }
      }
      if (!this._markMiss) { this._markMiss = true; this.hud.hint('音波がはじけた！ しるしの魔獣は<b>共鳴の貝</b>の上に立とう', 3.5); }
    }
    if (this.markEl) { this.markEl.remove(); this.markEl = null; }
    for (const g of this.shellGlows) if (g) g.visible = false;
    this.mark = null;
  }
  // 三重奏の大波：3方向の帯（まんなかの三角だけ安全）
  startWaves(b, f) {
    this.waveT = rand(24, 30);
    const base = Math.random() * Math.PI * 2, d = 3.6, w = 8, L = 34;
    this.waves = { t: 0, bands: [] };
    b.useSkill(f, 'sanjuusounoonami', f);
    if (f.actor.model.has('roar')) f.actor.model.play('roar', { loop: false, force: true });
    f.actor.lockT = 3; f.state = 'channel'; f.act = null;
    for (let k = 0; k < 3; k++) {
      const th = base + k * Math.PI * 2 / 3;
      const nx = Math.cos(th), nz = Math.sin(th), tx = -nz, tz = nx;
      const cx = nx * (d + w / 2), cz = nz * (d + w / 2);
      const sx = cx - tx * L / 2, sz = cz - tz * L / 2;
      this.fx.telegraph(new THREE.Vector3(sx, this.L.deck, sz), { shape: 'line', length: L, width: w, dir: Math.atan2(tx, tz), dur: 2.6, color: 0x4fc8ff });
      this.waves.bands.push({ nx, nz, d, w, tx, tz, cx, cz });
    }
    audio.sfx('wave');
    this.hud.hint('三重奏の大波が来る！ 3つの波が重ならない<b>まんなかの三角</b>へ！', 3.5);
  }
  updateWaves(b, f, dt) {
    const W = this.waves;
    W.t += dt;
    // AIの仲間はまんなかへ
    for (const T of this.team) if (T.f && T.f.alive && T.f.state === 'free') T.f.actor.move(-T.f.pos.x, -T.f.pos.z, T.f.actor.runSpeed, dt, this);
    if (W.t < 2.6 || W.hit) { if (W.t > 3.4) { this.waves = null; b.setFree(f); f.actor.lockT = 0; } return; }
    W.hit = true;
    for (const B of W.bands) {
      for (let s = -14; s <= 14; s += 3) this.splash(new THREE.Vector3(B.cx + B.tx * s, this.L.deck, B.cz + B.tz * s), 0.9);
      for (const a of b.allies) {
        if (!a.alive) continue;
        const along = a.pos.x * B.nx + a.pos.z * B.nz;
        if (along > B.d - a.radius && along < B.d + B.w + a.radius) b.deal(f, a, 72, 'water', { knock: 3, dir: new THREE.Vector3(B.nx, 0, B.nz) });
      }
    }
    audio.sfx('wave'); audio.sfx('splash'); engine.shake(0.45, 0.8);
  }
  /** 受け止め役は、大シャチの正面の、いかだのまんなか寄りに立つ */
  lurePoint(b) {
    if (!this.beast) return null;
    const g = this.beast.actor.pos, l = Math.hypot(g.x, g.z);
    if (l < 2) return [g.x + Math.sin(this.beast.actor.yaw) * 4.5, g.z + Math.cos(this.beast.actor.yaw) * 4.5];
    return [g.x - g.x / l * 5.0, g.z - g.z / l * 5.0];
  }

  updateBattle(dt) {
    const b = this.battle, f = b.enemies[0];
    if (!f || !f.alive || !this.heads) return;
    for (const k of HEADS) { const H = this.heads[k]; if (H.stun > 0) { H.stun -= dt; if (H.stun <= 0) { Object.assign(H, this.newHead()); this.fx.number(this.headPos(k), `${HEAD_NAME[k]}が目をさました…`, 'miss'); } } }
    if (this.exposedT > 0) this.exposedT -= dt;
    if (this.dive) this.updateDive(b, f, dt);
    if (this.mark) this.updateMark(b, f, dt); else this.markT -= dt;
    if (this.waves) this.updateWaves(b, f, dt); else if (this.waveOn) this.waveT -= dt;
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
    this.updateBar();
  }
  buildBar() {
    this.barEl = document.createElement('div');
    this.barEl.className = 'heatbar glacier';
    this.barEl.innerHTML = '<span>3つの首</span><b><i></i></b><em></em>';
    document.getElementById('ui').appendChild(this.barEl);
  }
  updateBar() {
    if (!this.barEl || !this.heads) return;
    const hp = HEADS.reduce((s, k) => s + Math.max(0, this.heads[k].hp), 0) / (this.headMax * 3);
    this.barEl.querySelector('i').style.width = (hp * 100).toFixed(1) + '%';
    this.barEl.classList.toggle('hot', this.exposedT > 0 || !!this.mark || !!this.waves);
    const mark = (k) => `${HEAD_NAME[k].replace('の首', '')}${this.heads[k].stun > 0 ? '💫' + Math.ceil(this.heads[k].stun) : '○'}`;
    this.barEl.querySelector('em').textContent = this.waves ? '大波が来る！ まんなかの三角へ' : this.mark ? '音波のしるし！ 共鳴の貝へ' : this.exposedT > 0 ? '首がむき出し！' : HEADS.map(mark).join(' ');
  }
  clearBattleUi() {
    if (this.barEl) { this.barEl.remove(); this.barEl = null; }
    if (this.markEl) { this.markEl.remove(); this.markEl = null; }
    this.mark = null; this.waves = null; this.dive = null;
    for (const g of this.shellGlows) if (g) g.visible = false;
  }
  onAiAllyDown(b, f) {
    const T = this.team.find((t) => t.f === f);
    if (T) { this.hud.toast(`${T.name}の${monName(T.mon)}がたおれた…`, 1.6); T.tamer.once('fist'); }
  }

  async onBossDefeated(battle, f) {
    this.clearBattleUi();
    const A = this.beast.actor;
    A.obj.visible = true;
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.5 });
    await wait(900);
    bigWord('三つ首の大シャチをしずめた！');
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    battle.giveRewards();
    for (const [id, n] of [['coral_shard', 2], ['pearl', 2], ['seaweed', 2]]) addItem(id, n);
    const first = !S.flags.multi5Win;
    S.flags.multi5Win = (S.flags.multi5Win || 0) + 1;
    const titles = [];
    if (first && addTitle('三つ首をしずめた者')) titles.push('三つ首をしずめた者');
    if (battle.stat.clean >= 3 && addTitle('首落としの名手')) titles.push('首落としの名手');
    save();
    await wait(1600);
    this.hud.setMode('none');
    await this.hud.talk([
      `${this.team.map((t) => t.name).join('・')}「やったー！」 いかだの上に歓声がひびいた！`,
      '珊瑚のかけら×2・真珠×2・海藻×2を手に入れた！',
      ...(titles.length ? [`称号「${titles.join('」「')}」を手に入れた！`] : []),
    ]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '大シャチの3つの首が、そろってこちらを見ている。捕獲に挑戦する？（参加した全員が1回ずつ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.multi5Caught = true; res.mon.appearance.scale = 0.34; save(); }
    } else if (r === 0) await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    if (!caught) {
      await this.hud.talk(['トリプルシャチーンは大きな水しぶきをあげて、外海の深い青へ帰っていった……。', '（街の掲示板から、何度でも挑戦できます）']);
      this.splash(A.pos.clone(), 2.2);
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
    audio.bgm('sea_day');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    if (res === 'lose') {
      await wait(400);
      const r = await this.hud.talk([{ who: '', text: '大シャチに押しかえされてしまった…。仲間の魔獣使いたちが、魔獣を元気にしてくれた。どうする？', choices: ['もう一度挑む', 'いかだを降りる'] }]);
      if (r === 0) { await this.resetFight(); return; }
    } else if (res === 'boss') {
      await this.hud.talk(['外海に、おだやかな波の音がもどった。']);
    }
    this.leave();
  }
  async resetFight() {
    await engine.fade(true);
    const A = this.beast.actor;
    A.setPos(BOSS_AT.x, BOSS_AT.z, this); A.face(0, true); A.obj.visible = true;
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
    this.seaMat.uniforms.uT.value = engine.time;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.1;
    this.wind = this.sky.windK;
  }
  async exit() { this.clearBattleUi(); document.body.classList.remove('letterbox'); this.baseExit(); }
}
