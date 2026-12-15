// マルチボス「たたら場」：坑道の奥の鍛冶場で、たたら巨兵タタラギガスに挑む（2〜4人。足りない分はAIの魔獣使い）
// 熱ゲージが満タンになると「大たたら」。背中の2つのふいごを5秒以内に両方こわすと止まる。正面は金床の盾で9割防ぐ。
// HP30%を切ると焼き入れの水たまりが出る。巨人をおびき寄せると冷えてもろくなる。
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
import { pick, rand, wait } from '../core/util.js';
import { go } from '../main.js';
import { coopRoleIndex, coopCrew, seatCrew, coopMonster, coopLook, aiNames, crewLine } from '../game/coop.js';

const BOSS_AT = { x: 0, z: -7.5 };
const ENTRY = { x: 0, z: 7.0 };
const PUDDLES = [[-8.5, -1.5], [8.5, 1.0], [0, 7.5]];
const ROLE_NAMES = { tank: '受け止め役', breaker: 'ふいご壊し', healer: '回復役' };
const AI_PICKS = { tank: ['kazangame', 'hashiraiwa'], breaker: ['meradora', 'hibanagitsune', 'gakeyagi'], healer: ['yugezaru', 'homuhina'] };
const AI_NAMES = ['リク', 'ミナ', 'ゴウ', 'ハルカ', 'ソラ', 'カエデ', 'トワ', 'ナギ'];
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8'];

export class ForgeScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    await this.baseEnter({ bounds: 16.0, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 16.8, weather: 'sunny', fogNear: 60, fogFar: 160, palette: 'volcano', rain: false, leaves: false, ash: false, embers: true, fireflies: false });
    const g = await loadGLB('assets/models/env/forge.glb');
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.camBlockers = [];
    this.root.traverse((o) => { if (o.isMesh && o.name === 'fh_hall') this.camBlockers.push(o); });
    this.ground = new FlatGround();
    this.player.setPos(ENTRY.x, ENTRY.z, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.62; this.rig.maxDist = 11; this.rig.dist = 9; this.rig.snap(this.player.pos);
    this.camRadius = 15.2;
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: ENTRY.x, z: ENTRY.z + 6.5, r: 2.6, label: '出る', action: () => this.leave() });
    audio.bgm('volcano_night');
    this.team = [];
    await this.spawnGiant();
    setTimeout(() => this.lobby(), 700);
  }

  async spawnGiant() {
    const mon = createMonster('tataragigas', { level: 26, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.tataragigas.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(BOSS_AT.x, BOSS_AT.z, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.giant = { actor: a, mon };
    this.giantCol = this.colliders.addDyn(BOSS_AT.x, BOSS_AT.z, 2.0, 'boss');
  }

  // ---------------------------------------------------------------- 募集と役割
  async lobby() {
    if (this.battle || !this.giant) return;
    const intro = { who: '', text: '坑道の奥の「たたら場」。大きな炉の前で、鉄と土の巨人がひざをついて眠っている。' };
    let r = coopRoleIndex(this.params, ['breaker', 'tank', 'healer']);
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
    this.giantIntro();
  }

  async makeTeam(role) {
    const roles = role === 'breaker' ? ['tank', 'breaker', 'healer'] : role === 'tank' ? ['breaker', 'breaker', 'healer'] : ['tank', 'breaker', 'breaker'];
    const lv = Math.max(24, Math.min(DB.bal.levelCap, (partyMons()[0]?.stats.level || 24) + 1));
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

  async giantIntro() {
    const A = this.giant.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    const C = A.pos.clone();
    let t = 0;
    this.cineUpdate = (dt) => {
      t += dt;
      const a = Math.min(1, t / 3);
      this.camera.position.set(C.x + Math.sin(0.5 - a * 0.5) * 11, C.y + 2.2 + a * 1.5, C.z + Math.cos(0.5 - a * 0.5) * 11);
      this.camera.lookAt(C.x, C.y + 2.6, C.z);
    };
    audio.bgm(null);
    audio.sfx('rumble');
    await wait(900);
    A.model.play('wake', { loop: false, force: true });
    await wait(1400);
    audio.sfx('seal');
    await wait(900);
    audio.sfx('roar', { pitch: 0.7 }); engine.shake(0.4, 0.9);
    this.fx.rise(new THREE.Vector3(C.x, C.y + 4.3, C.z + 0.05), { color: 0xc8c0b8, count: 30, radius: 0.3, size: 1.2, life: 2, speed: 3 });
    banner('たたら巨兵', 'タタラギガス', 2.2);
    await wait(2000);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }

  // ---------------------------------------------------------------- 戦い
  newBel() { return { hp: this.belMax, max: this.belMax, broken: false, t: 0 }; }
  belPos(s) {
    const A = this.giant.actor, y = A.yaw, sg = s === 'L' ? 1 : -1;
    return new THREE.Vector3(A.pos.x + Math.cos(y) * 0.8 * sg - Math.sin(y) * 1.1, A.pos.y + 2.6, A.pos.z - Math.sin(y) * 0.8 * sg - Math.cos(y) * 1.1);
  }

  async startBattle() {
    const A = this.giant.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    // 版7.2〜：よける箱のマルチボス（src/game/duel_coop.js）。前の仕掛け（updateBattle など）は使わない
    const b = new CoopBattle(this, { boss: { actor: A, mon: this.giant.mon }, crew: this.team, bgm: 'multi', onEnd: (res) => this.onEnd(res, b) });
    this.battle = b;
    await b.start();
    this.hud.hint('みんなで同じ攻撃をよけよう！ よけきった人だけが<b>こうげき</b>できる', 4);
  }

  /** 巨人の考え：いちばん注目している相手をねらう。大槌・盾打ち・火の粉 */
  bossAIFor(b, f) {
    if (!this.giant || f.actor !== this.giant.actor) return null;
    return (dt) => this.giantAI(b, f, dt);
  }
  giantAI(b, f, dt) {
    if (!f.alive || this.tatara || this.stunT > 0) return;
    if (!f.canAct() || f.state !== 'free') return;
    let tgt = null, best = -1;
    for (const a of b.allies) if (a.targetable) { const v = (f.threat && f.threat.get(a)) || 0; if (v > best) { best = v; tgt = a; } }
    if (!tgt) return;
    const d = f.actor.dist(tgt.actor);
    f.ai.t -= dt;
    const dx = tgt.pos.x - f.pos.x, dz = tgt.pos.z - f.pos.z;
    if (d > 4.4) b.chase(f, dx, dz, f.speed() * 0.45, dt);
    else f.actor.faceTo(tgt.pos.x, tgt.pos.z);
    if (f.ai.t > 0) return;
    f.ai.t = rand(1.7, 2.6) * (f.hpRatio() < 0.5 ? 0.85 : 1);
    f.actor.faceTo(tgt.pos.x, tgt.pos.z, true);
    f.flags.rainN = (f.flags.rainN ?? 2) - 1;
    if (f.flags.rainN <= 0) { f.flags.rainN = 4; b.useSkill(f, 'hinokochirashi', tgt); return; }
    const r = Math.random();
    if (d < 4.8 && r < 0.5) b.useSkill(f, 'oozuchi', tgt);
    else if (d < 4.4 && r < 0.85) b.useSkill(f, 'kanatoko', tgt);
    else if (d < 5.2) b.useSkill(f, 'basic1', tgt);
  }

  /** 当たり方：正面は金床の盾で9割防ぐ／背中はふいごに当たる／止まっているあいだは1.5倍 */
  dmgHook(b, att, def, dmg) {
    if (!this.giant || def.actor !== this.giant.actor) return dmg;
    // 受け止め役の攻撃は、とくに注目を集める
    if (att.role === 'tank' || (att === b.ally && this.myRole === 'tank')) def.threat && def.threat.set(att, (def.threat.get(att) || 0) + dmg * 2.5);
    if (this.stunT > 0) return dmg * 1.5;
    const A = def.actor, y = A.yaw;
    const rx = att.pos.x - def.pos.x, rz = att.pos.z - def.pos.z;
    const fwd = rx * Math.sin(y) + rz * Math.cos(y), l = Math.hypot(rx, rz) || 1;
    const c = fwd / l;
    if (c > 0.5) {
      if (Math.random() < 0.45) this.fx.number(A.headPos(), 'ガード', 'miss');
      this.fx.burst(new THREE.Vector3(def.pos.x + Math.sin(y) * 1.4 + Math.cos(y) * 1.4, 1.6, def.pos.z + Math.cos(y) * 1.4 - Math.sin(y) * 1.4), { color: 0xfff0c0, count: 8, speed: 4, up: 2, size: 0.3, life: 0.3 });
      if (att === b.ally && this.myRole !== 'tank' && !this._shieldHint) { this._shieldHint = true; this.hud.hint('正面は<b>金床の盾</b>でふせがれる！ 横か背中に回ろう', 3); }
      return dmg * 0.1;
    }
    if (c < -0.45) {
      const left = rx * Math.cos(y) - rz * Math.sin(y);
      this.hitBel(left > 0 ? 'L' : 'R', dmg);
      return dmg * 0.5;
    }
    return dmg;
  }
  hitBel(s, dmg) {
    const B = this.bel[s];
    if (!B || B.broken) return;
    B.hp -= dmg;
    const p = this.belPos(s);
    this.fx.burst(p, { color: 0xc9a46a, count: 6, speed: 2.5, up: 1.5, size: 0.3, life: 0.4 });
    if (B.hp > 0) return;
    B.broken = true; B.hp = 0; B.t = 5;
    this.fx.burst(p, { color: 0x8a6a40, color2: 0xffb24a, count: 30, speed: 5, up: 3, size: 0.45, life: 0.8 });
    audio.sfx('crit');
    this.fx.number(p, (s === 'L' ? '左' : '右') + 'のふいごをこわした！', 'word');
    const o = this.bel[s === 'L' ? 'R' : 'L'];
    if (o.broken) this.bothBroken();
    else this.hud.hint('<b>5秒以内</b>にもう片方のふいごもこわせ！', 2.5);
  }
  bothBroken() {
    const b = this.battle, f = b.enemies[0];
    this.heat = 0; this.stunT = 6;
    if (this.tatara) { this.tatara = null; this.hud.hint('<b>大たたらを止めた！</b> いまのうちに攻撃！', 3); }
    f.status.stun = 6; f.state = 'stun'; f.act = null;
    if (f.actor.model.has('stun')) f.actor.model.play('stun', { loop: true, fade: 0.2, force: true });
    f.actor.lockT = 6;
    engine.hitStop(0.12); engine.shake(0.4, 0.6);
    bigWord('ふいごを止めた！');
    this.flinch++;
    for (const s of ['L', 'R']) this.bel[s].t = 0;
  }
  startTatara(f) {
    this.tatara = { t: 0, done: false };
    f.state = 'act'; f.act = { kind: 'wait', t: 0, dur: 3.2 };
    f.actor.once(f.actor.model.has('tatara') ? 'tatara' : 'skill', { speed: 1 });
    audio.sfx('charge'); audio.sfx('rumble');
    this.hud.hint('<b>大たたら</b>が来る！ 背中の<b>ふいごを2つとも</b>こわして止めろ！', 3);
    this.fx.telegraph(new THREE.Vector3(0, 0, 0), { shape: 'circle', radius: 14.2, dur: 2.6, color: 0xff4a3a });
  }
  makePuddles() {
    this.puddles = PUDDLES.map(([x, z]) => {
      const geo = new THREE.CircleGeometry(2.2, 28); geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x7fd8f0, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
      m.position.set(x, 0.04, z); this.scene.add(m);
      return { x, z, m, used: false };
    });
    this.hud.hint('床に<b>焼き入れの水たまり</b>ができた！ 巨人をおびき寄せると冷えてもろくなる', 4.5);
  }
  quench(P, f) {
    P.used = true; this.scene.remove(P.m); P.m.geometry.dispose(); P.m.material.dispose();
    this.battle.applyDebuff(f, { def: -0.9 }, 10);
    this.fx.rise(f.pos, { color: 0xffffff, count: 40, radius: 2, size: 1.0, life: 1.6, speed: 2 });
    audio.sfx('splash'); audio.sfx('fire');
    this.fx.number(f.actor.headPos(), '焼き入れ！ もろくなった', 'word');
  }
  /** 受け止め役は、水たまりの向こう側に立って巨人を誘う */
  lurePoint(b) {
    if (!this.puddles || !this.giant) return null;
    const P = this.puddles.find((p) => !p.used);
    if (!P) return null;
    const g = this.giant.actor.pos;
    const dx = P.x - g.x, dz = P.z - g.z, l = Math.hypot(dx, dz) || 1;
    return [P.x + dx / l * 3.0, P.z + dz / l * 3.0];
  }

  updateBattle(dt) {
    const b = this.battle, f = b.enemies[0];
    if (!f || !f.alive || !this.bel) return;
    if (this.stunT > 0) { this.stunT -= dt; if (this.stunT <= 0) this.bel = { L: this.newBel(), R: this.newBel() }; }
    else if (!this.tatara) {
      this.heat = Math.min(100, this.heat + dt * (f.hpRatio() < 0.5 ? 2.2 : 1.6));
      if (this.heat >= 100 && f.state === 'free') this.startTatara(f);
    }
    for (const s of ['L', 'R']) {
      const B = this.bel[s];
      if (B.broken && this.stunT <= 0) {
        B.t -= dt;
        if (B.t <= 0 && !this.bel[s === 'L' ? 'R' : 'L'].broken) { Object.assign(B, this.newBel()); this.fx.number(this.belPos(s), 'ふいごがふくらんで直った…', 'miss'); audio.sfx('debuff'); }
      }
    }
    if (this.tatara) {
      this.tatara.t += dt;
      if (Math.random() < 0.5) this.fx.rise(f.actor.centerPos(), { color: 0xff8a3d, count: 2, radius: 1.2, size: 0.5, life: 0.8, speed: 3 });
      if (this.tatara.t >= 2.6 && !this.tatara.done) {
        this.tatara.done = true;
        b.blast(f, new THREE.Vector3(0, 0, 0), 30, 110, 'fire', { status: { type: 'burn', chance: 1, dur: 5 }, knock: 1.2, color: 0xff7a2b, shake: 0.5 });
        this.heat = 0; this.tatara = null;
      }
    }
    if (!this.puddles && f.hpRatio() < 0.3) this.makePuddles();
    if (this.puddles) for (const P of this.puddles) if (!P.used && Math.hypot(f.pos.x - P.x, f.pos.z - P.z) < 2.4) this.quench(P, f);
    if (f.threat) for (const [k, v] of f.threat) f.threat.set(k, v * Math.exp(-dt * 0.08));
    // 仲間の魔獣使いは、自分の魔獣の後ろで指示を出す
    for (const T of this.team) {
      const P = T.tamer, A = T.actor;
      if (!T.f || !T.f.alive) continue;
      const g = this.giant.actor.pos;
      const dx0 = A.pos.x - g.x, dz0 = A.pos.z - g.z, l0 = Math.hypot(dx0, dz0) || 1;
      const tx = A.pos.x + dx0 / l0 * 2.4, tz = A.pos.z + dz0 / l0 * 2.4;
      const dx = tx - P.pos.x, dz = tz - P.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.7 && P.lockT <= 0) P.move(dx, dz, Math.min(P.runSpeed, d * 3), dt, this); else { P.speedNow = 0; P.faceTo(g.x, g.z); }
    }
    this.updateHeatBar();
  }

  buildHeatBar() {
    this.heatEl = document.createElement('div');
    this.heatEl.className = 'heatbar';
    this.heatEl.innerHTML = '<span>炉の熱</span><b><i></i></b><em></em>';
    document.getElementById('ui').appendChild(this.heatEl);
  }
  updateHeatBar() {
    if (!this.heatEl) return;
    this.heatEl.querySelector('i').style.width = this.heat.toFixed(1) + '%';
    this.heatEl.classList.toggle('hot', this.heat > 75 || !!this.tatara);
    const B = this.bel || {};
    this.heatEl.querySelector('em').textContent = this.stunT > 0 ? 'ふいご停止中！' : this.tatara ? '大たたら！' : `ふいご 左${B.L?.broken ? '×' : '○'} 右${B.R?.broken ? '×' : '○'}`;
  }
  clearBattleUi() {
    if (this.heatEl) { this.heatEl.remove(); this.heatEl = null; }
    for (const m of this.belMarks || []) m.remove();
    this.belMarks = [];
    for (const P of this.puddles || []) if (!P.used) { this.scene.remove(P.m); P.m.geometry.dispose(); P.m.material.dispose(); }
    this.puddles = null;
  }
  onAiAllyDown(b, f) {
    const T = this.team.find((t) => t.f === f);
    if (T) { this.hud.toast(`${T.name}の${monName(T.mon)}がたおれた…`, 1.6); T.tamer.once('fist'); }
  }

  async onBossDefeated(battle, f) {
    this.clearBattleUi();
    const A = this.giant.actor;
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.6 });
    await wait(900);
    bigWord('たたら巨兵をしずめた！');
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    battle.giveRewards();
    for (const [id, n] of [['forge_ember', 2], ['lava_orb', 2], ['obsidian_shard', 2]]) addItem(id, n);
    const first = !S.flags.multi2Win;
    S.flags.multi2Win = (S.flags.multi2Win || 0) + 1;
    const titles = [];
    if (first && addTitle('たたらの鍛え手')) titles.push('たたらの鍛え手');
    if (battle.stat.clean >= 2 && addTitle('ふいご止めの名人')) titles.push('ふいご止めの名人');
    save();
    await wait(1600);
    this.hud.setMode('none');
    await this.hud.talk([
      `${this.team.map((t) => t.name).join('・')}「やったー！」 仲間の魔獣使いたちが歓声をあげた！`,
      '炉の火種×2・溶岩の玉×2・黒曜のかけら×2を手に入れた！',
      ...(titles.length ? [`称号「${titles.join('」「')}」を手に入れた！`] : []),
    ]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '巨兵の目の火が、小さくゆれている。捕獲に挑戦する？（参加した全員が1回ずつ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.multi2Caught = true; res.mon.appearance.scale = 0.35; save(); }
    } else if (r === 0) await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    if (!caught) {
      await this.hud.talk(['タタラギガスはゆっくりと立ち上がり、炉の奥の暗がりへと去っていった……。', '（街の掲示板から、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0xffb24a, count: 40, radius: 2.4 });
    }
    A.removeFrom(this.scene);
    this.actors = this.actors.filter((x) => x !== A);
    this.giant = null;
    battle.over = false;
    battle.end('boss');
  }

  async onEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.clearBattleUi();
    this.hud.setMode('explore');
    audio.bgm('volcano_night');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    if (res === 'lose') {
      await wait(400);
      const r = await this.hud.talk([{ who: '', text: '巨兵に押しかえされてしまった…。仲間の魔獣使いたちが、魔獣を元気にしてくれた。どうする？', choices: ['もう一度挑む', 'たたら場を出る'] }]);
      if (r === 0) { await this.resetFight(); return; }
    } else if (res === 'boss') {
      await this.hud.talk(['たたら場に、静かな炉の音だけが残った。']);
    }
    this.leave();
  }
  async resetFight() {
    await engine.fade(true);
    const A = this.giant.actor;
    A.setPos(BOSS_AT.x, BOSS_AT.z, this); A.face(0, true);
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
    // カメラは柱の内側から
    if (this.battle) {
      const f = this.rig.focus, hd = this.rig.dist * Math.cos(this.rig.pitch);
      const cx = f.x + Math.sin(this.rig.yaw) * hd, cz = f.z + Math.cos(this.rig.yaw) * hd;
      if (Math.hypot(cx, cz) > this.camRadius - 0.6 && Math.hypot(f.x, f.z) > 2.5) this.rig.autoYaw = Math.atan2(-f.x, -f.z);
      else if (Math.hypot(cx, cz) < this.camRadius - 3) this.rig.autoYaw = null;
    } else this.rig.autoYaw = null;
    this.sky.update(dt, engine.time, this.player.pos);
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.1;
    // 煙突の煙
    if (this.giant && Math.random() < rdt * 4) { const A = this.giant.actor; this.fx.rise(new THREE.Vector3(A.pos.x - Math.sin(A.yaw) * 0.05, A.pos.y + 4.35, A.pos.z - Math.cos(A.yaw) * 0.05), { color: 0xb8b0a8, count: 1, radius: 0.15, size: 0.9, life: 1.6, speed: 1.8 }); }
  }

  async exit() { this.clearBattleUi(); document.body.classList.remove('letterbox'); this.baseExit(); }
}
