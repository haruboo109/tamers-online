// マルチボス「水晶城の玉座」：水晶城の女王蟻ジェマリア（2〜4人。仲間が足りないときはAIの魔獣使いが入る）
// 4つの通路から働きありが鉱石を運んでくる。女王に届くと、女王の鎧が10%回復する（運び手を止めよう）。
// ときどき卵を産む。10秒でかえって小ありが出る（かえる前に、魔獣で近づいて割ろう）。
// HP30%から「女王の歌」：歌っている10秒のあいだ運び手が倍の速さで来る。冠の水晶（女王）に4回当てると歌が止まる。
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

const ENTRY = { x: 0, z: 11 };
const QUEEN_AT = { x: 0, z: -1 };
const AI_PICKS = { tank: ['geomaru', 'suishoumai'], breaker: ['yaibakama', 'kirayamori', 'kishiari'], healer: ['howatake', 'itobotaru'] };
const AI_NAMES = ['リク', 'ミナ', 'ゴウ', 'ハルカ', 'ソラ', 'カエデ', 'トワ', 'ナギ'];
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8'];
let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/castle/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

export class ThroneScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.r - 0.6, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 12, weather: 'calm', fogNear: 30, fogFar: 110, palette: 'cave', rain: false, leaves: false, fireflies: false, spores: true });
    this.sky.sporeAmt = 0.45;
    const g = await loadGLB('assets/models/env/castle.glb');
    this.pg = g;
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    // 卵と鉱石は複製して使う（もとの形は隠す）
    for (const n of ['castle_egg', 'castle_egg_glow', 'castle_ore', 'castle_ore_glow', 'castle_egg_ol', 'castle_ore_ol']) { const o = this.root.getObjectByName(n); if (o) o.visible = false; }
    this.eggTpl = this.makeTpl('castle_egg'); this.oreTpl = this.makeTpl('castle_ore');
    this.ground = new FlatGround(() => 0);
    this.player.setPos(ENTRY.x, ENTRY.z, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.66; this.rig.maxDist = 12; this.rig.dist = 10; this.rig.snap(this.player.pos);
    this.camRadius = 17.5;
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: ENTRY.x, z: ENTRY.z + 3.0, r: 2.4, label: '出る', action: () => this.leave() });
    audio.bgm('cave_day');
    this.team = [];
    this.eggs = []; this.carriers = [];
    await this.spawnQueen();
    setTimeout(() => this.lobby(), 700);
  }
  makeTpl(name) {
    const src = this.pg.scene.getObjectByName(name), glow = this.pg.scene.getObjectByName(name + '_glow');
    const grp = new THREE.Group();
    for (const s of [src, glow]) if (s) { const c = s.clone(true); c.position.set(0, 0, 0); c.rotation.set(0, 0, 0); c.scale.set(1, 1, 1); c.visible = true; grp.add(c); }
    setupStatic(grp, { outline: 0.02 });
    return grp;
  }

  async spawnQueen() {
    const mon = createMonster('gemaria', { level: 68, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.gemaria.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(QUEEN_AT.x, QUEEN_AT.z, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.model.play(a.model.has('sing') ? 'idle' : 'idle', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.queen = { actor: a, mon };
    this.queenCol = this.colliders.addDyn(QUEEN_AT.x, QUEEN_AT.z, 2.6, 'boss');
    a.model.root.traverse((o) => { if (o.isMesh && o.name === 'gemaria_crown_glow') this.crown = o; });
  }

  // ---------------------------------------------------------------- 募集と役割
  async lobby() {
    if (this.battle || !this.queen) return;
    const intro = { who: '', text: '蟲の巣穴のいちばん奥。紫水晶の柱が立ちならぶ丸い広間の玉座に、大きな女王蟻がしずかに座っている。' };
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
    this.queenIntro();
  }
  async makeTeam(role) {
    const roles = role === 'breaker' ? ['tank', 'breaker', 'healer'] : role === 'tank' ? ['breaker', 'breaker', 'healer'] : ['tank', 'breaker', 'breaker'];
    const lv = Math.max(66, Math.min(DB.bal.levelCap, (partyMons()[0]?.stats.level || 66) + 1));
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
  async queenIntro() {
    const A = this.queen.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    const C = A.pos.clone();
    let t = 0;
    this.cineUpdate = (dt) => {
      t += dt;
      const a = Math.min(1, t / 3.5);
      this.camera.position.set(C.x + Math.sin(-0.5 + a * 0.5) * 13, C.y + 2.0 + a * 2.2, C.z + Math.cos(-0.5 + a * 0.5) * 13);
      this.camera.lookAt(C.x, C.y + 2.6, C.z);
    };
    audio.bgm(null);
    audio.sfx('drip');
    await wait(1000);
    if (A.model.has('sing')) A.model.play('sing', { loop: false, force: true });
    audio.sfx('bell', { pitch: 0.7 });
    for (const m of this.L.mouths) this.fx.burst(new THREE.Vector3(m[0], 1.5, m[1]), { color: 0xb07cff, color2: 0xffffff, count: 14, speed: 2, up: 2, size: 0.35, life: 1.0, shape: 2 });
    await wait(1600);
    if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
    audio.sfx('roar', { pitch: 0.75 }); engine.shake(0.35, 0.9);
    banner('水晶城の女王蟻', 'ジェマリア', 2.2);
    await wait(2100);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }

  // ---------------------------------------------------------------- 戦い
  async startBattle() {
    const A = this.queen.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    // 版7.2〜：よける箱のマルチボス（src/game/duel_coop.js）。前の仕掛け（updateBattle など）は使わない
    const b = new CoopBattle(this, { boss: { actor: A, mon: this.queen.mon }, crew: this.team, bgm: 'multi', onEnd: (res) => this.onEnd(res, b) });
    this.battle = b;
    await b.start();
    this.hud.hint('みんなで同じ攻撃をよけよう！ よけきった人だけが<b>こうげき</b>できる', 4);
  }

  bossAIFor(b, f) {
    if (!this.queen || f.actor !== this.queen.actor) return null;
    return (dt) => this.queenAI(b, f, dt);
  }
  /** 運び手のあり：鉱石を持って女王へまっすぐ歩く（攻撃しない）。小ありは、ふつうに戦う */
  enemyAIFor(b, f) {
    const C = this.carriers.find((c) => c.f === f);
    if (!C) return null;
    return (dt) => this.carrierAI(b, C, dt);
  }
  queenAI(b, f, dt) {
    if (!f.alive) return;
    if (b.tickWeak(f, dt)) return;
    if (!f.canAct() || f.state !== 'free') return;
    let tgt = null, best = -1;
    for (const a of b.allies) if (a.targetable) { const v = (f.threat && f.threat.get(a)) || 0; if (v > best) { best = v; tgt = a; } }
    if (!tgt) return;
    const d = f.actor.dist(tgt.actor);
    f.actor.faceTo(tgt.pos.x, tgt.pos.z);
    f.ai.t -= dt;
    if (f.ai.t > 0) return;
    f.ai.t = rand(1.8, 2.6);
    f.actor.faceTo(tgt.pos.x, tgt.pos.z, true);
    // HP30%から、ときどき歌う（冠の水晶に4回当てると止まる）
    if (f.hpRatio() < 0.3 && b.t >= this.songNext) {
      this.songNext = b.t + 34; this.songs++;
      b.openWeak(f, { dur: 10, need: 4, skill: 'dokunokiri', target: tgt, anim: 'sing', stunAnim: 'stun', stun: 4,
        label: '女王が歌いはじめた！', hint: '<b>冠の水晶</b>（女王）に<b>4回</b>当てると歌が止まる！ 歌のあいだは運び手が倍の速さで来る',
        stopText: '歌が止まった！', stopHint: '歌を止めた！ 女王がよろめいている' });
      audio.sfx('bell', { pitch: 0.8 });
      return;
    }
    if (this.eggs.length < 3 && b.t >= this.eggT) { this.eggT = b.t + rand(13, 18); this.layEgg(b, f); return; }
    if (d < 5.2 && Math.random() < 0.7) b.useSkill(f, 'maeashifuriorosi', tgt);
    else b.useSkill(f, 'dokunokiri', tgt);
  }
  /** 当たり方：鎧があるうちは鎧が受けとめる（本体には20%）。鎧が割れると、運び手が直すまで本体に1.2倍 */
  dmgHook(b, att, def, dmg) {
    if (!this.queen || def.actor !== this.queen.actor) return dmg;
    if (att.role === 'tank' || (att === b.ally && this.myRole === 'tank')) def.threat && def.threat.set(att, (def.threat.get(att) || 0) + dmg * 2.5);
    if (this.armor <= 0) return dmg * 1.2;
    this.armor -= dmg;
    this.fx.burst(def.actor.centerPos(), { color: 0xe2ccff, color2: 0xffffff, count: 5, speed: 3, up: 1.4, size: 0.3, life: 0.35, shape: 2 });
    if (this.armor <= 0) { this.breakArmor(def); if (att === b.ally) b.credit('breaks'); }
    return dmg * 0.2;
  }
  breakArmor(f) {
    this.armor = 0;
    audio.sfx('crit'); engine.hitStop(0.12); engine.shake(0.4, 0.6);
    this.fx.burst(f.actor.centerPos(), { color: 0xd6bcff, color2: 0xffffff, count: 40, speed: 6, up: 3, size: 0.5, life: 0.9, shape: 2 });
    if (f.state !== 'stun' && !f.flags.weak) {
      f.status.stun = 3; f.state = 'stun'; f.act = null;
      if (f.actor.model.has('stun')) { f.actor.model.play('stun', { loop: true, fade: 0.2, force: true }); f.actor.lockT = 3; }
    }
    bigWord('水晶の鎧が割れた！');
    this.hud.hint('鎧が割れた！ <b>本体に大きなダメージ</b>が入る。運び手を止めて、直させないようにしよう', 4);
  }
  // ---------------------------------------------------------------- 運び手のあり
  async spawnCarrier(b) {
    const M = this.L.mouths;
    const m = M[Math.floor(Math.random() * M.length)];
    const mon = createMonster('kishiari', { level: 64, grade: 'C', kind: 'wild', app: { hue: 20, scale: 0.62, pattern: 0, parts: {}, shiny: false, mutation: false } });
    const a = await MonsterActor.create(mon);
    if (!this.scene || !this.battle || this.battle !== b || b.over) { a.dispose(); return; }
    const l = Math.hypot(m[0], m[1]);
    const x = m[0] / l * (this.L.r - 1.4), z = m[1] / l * (this.L.r - 1.4);
    a.setPos(x, z, this); a.faceTo(0, 0, true); a.addTo(this.scene); this.actors.push(a);
    const f = b.addEnemy(a, mon);
    f.maxHp = Math.max(30, Math.round(f.maxHp * 0.32)); f.hp = f.maxHp;
    const ore = this.oreTpl.clone(true);
    ore.position.set(0, a.height + 0.25, 0); ore.scale.setScalar(1.3);
    a.obj.add(ore);
    this.fx.burst(new THREE.Vector3(x, 0.6, z), { color: 0x8a6a5a, count: 12, speed: 3, up: 2, size: 0.35, life: 0.7 });
    this.carriers.push({ f, a, ore });
    if (!this._carryHint) { this._carryHint = true; this.hud.hint('通路から<b>運び手のあり</b>が出てきた！ 女王に鉱石が届く前に止めよう', 4); }
  }
  carrierAI(b, C, dt) {
    const f = C.f;
    if (!f.alive || !f.canAct() || f.state !== 'free') return;
    const q = this.queenF;
    if (!q || !q.alive) return;
    const dx = q.pos.x - f.pos.x, dz = q.pos.z - f.pos.z, d = Math.hypot(dx, dz);
    const fast = this.queenF.flags.weak ? 2 : 1;
    if (d > q.radius + 1.3) { f.actor.move(dx, dz, f.actor.walkSpeed * 0.75 * fast, dt, this); return; }
    // 女王に鉱石を届ける
    this.armor = Math.min(this.armorMax, this.armor + this.armorMax * 0.1);
    this.delivered++;
    this.fx.burst(q.actor.centerPos(), { color: 0x7fd8ff, color2: 0xffffff, count: 18, speed: 3, up: 2, size: 0.4, life: 0.7, shape: 2 });
    this.fx.number(q.actor.headPos(), '鎧が直った…', 'miss');
    audio.sfx('heal', { pitch: 0.7 });
    this.removeCarrier(C, true);
  }
  removeCarrier(C, delivered = false) {
    const f = C.f;
    if (delivered) { f.fled = true; f.hp = 0; }
    this.carriers = this.carriers.filter((x) => x !== C);
    C.a.obj.remove(C.ore);
    setTimeout(() => { C.a.removeFrom(this.scene); this.actors = this.actors.filter((x) => x !== C.a); }, delivered ? 60 : 1200);
    if (!delivered) { this.stopped++; this.fx.number(C.a.headPos(), '運び手を止めた！', 'word'); }
  }
  // ---------------------------------------------------------------- 卵
  layEgg(b, f) {
    if (f.actor.model.has('lay')) f.actor.once('lay');
    b.useSkill(f, 'tamagoumi', f);
    const yaw = f.actor.yaw + Math.PI + rand(-0.9, 0.9);
    const r = f.radius + 2.2;
    const x = f.pos.x + Math.sin(yaw) * r, z = f.pos.z + Math.cos(yaw) * r;
    const m = this.eggTpl.clone(true);
    m.position.set(x, 0, z); m.rotation.y = Math.random() * 6.28; m.scale.setScalar(1.2);
    this.scene.add(m);
    const E = { x, z, m, t: 10, alive: true, ring: null, crack: 0 };
    E.ring = this.fx.mark(() => (E.alive ? new THREE.Vector3(x, 1.7, z) : null), '🥚10', 'weak');
    this.eggs.push(E);
    audio.sfx('bubble', { pitch: 0.7 });
    if (!this._eggHint) { this._eggHint = true; this.hud.hint('女王が<b>卵</b>を産んだ！ 10秒でかえる。魔獣で<b>近づいて</b>割ろう', 4); }
  }
  updateEggs(b, dt) {
    for (const E of [...this.eggs]) {
      E.t -= dt;
      if (E.ring) E.ring.set(`🥚${Math.max(0, Math.ceil(E.t))}`);
      E.m.rotation.z = Math.sin(engine.time * (E.t < 3 ? 18 : 6)) * (E.t < 3 ? 0.12 : 0.04);
      // 魔獣（自分の魔獣・AIの仲間）が近づくと割れる
      const near = b.allies.some((a) => a.alive && Math.hypot(a.pos.x - E.x, a.pos.z - E.z) < 1.9);
      E.crack = near ? E.crack + dt : Math.max(0, E.crack - dt);
      if (E.crack > 0.45) { this.breakEgg(E); continue; }
      if (E.t <= 0) this.hatchEgg(b, E);
    }
    // AIの運び手止め役は、近い卵を割りにいく
    if (this.eggs.length) {
      for (const T of this.team) {
        if (T.role !== 'breaker' || !T.f || !T.f.alive || T.f.state !== 'free') continue;
        let best = null, bd = 1e9;
        for (const E of this.eggs) { const d = Math.hypot(E.x - T.f.pos.x, E.z - T.f.pos.z); if (d < bd) { bd = d; best = E; } }
        if (best && bd < 12) T.f.actor.move(best.x - T.f.pos.x, best.z - T.f.pos.z, T.f.actor.runSpeed, dt, this);
      }
    }
  }
  removeEgg(E) {
    E.alive = false;
    if (E.ring) E.ring.remove();
    this.scene.remove(E.m);
    this.eggs = this.eggs.filter((x) => x !== E);
  }
  breakEgg(E) {
    this.removeEgg(E);
    this.brokeEggs++;
    audio.sfx('crit', { pitch: 1.4 });
    this.fx.burst(new THREE.Vector3(E.x, 0.5, E.z), { color: 0xf2e2ee, color2: 0xe2b8ff, count: 22, speed: 4, up: 2.5, size: 0.35, life: 0.7, shape: 2 });
    this.fx.number(new THREE.Vector3(E.x, 1.6, E.z), '卵を割った！', 'word');
  }
  async hatchEgg(b, E) {
    this.removeEgg(E);
    audio.sfx('cry', { pitch: 1.6 });
    this.fx.burst(new THREE.Vector3(E.x, 0.6, E.z), { color: 0xe2b8ff, color2: 0xffffff, count: 20, speed: 3, up: 2, size: 0.35, life: 0.8, shape: 2 });
    for (let k = 0; k < 2; k++) {
      const mon = createMonster('kishiari', { level: 32, grade: 'C', kind: 'wild', app: { hue: -25, scale: 0.46, pattern: 0, parts: {}, shiny: false, mutation: false } });
      const a = await MonsterActor.create(mon);
      if (!this.scene || !this.battle || this.battle !== b || b.over) { a.dispose(); return; }
      a.setPos(E.x + (k ? 0.8 : -0.8), E.z, this); a.addTo(this.scene); this.actors.push(a);
      const f = b.addEnemy(a, mon);
      f.maxHp = Math.max(24, Math.round(f.maxHp * 0.25)); f.hp = f.maxHp;
      this.minis = (this.minis || []).concat([{ f, a }]);
    }
    this.hud.hint('卵がかえって<b>小あり</b>が出てきた！', 2.5);
  }

  updateBattle(dt) {
    const b = this.battle, f = this.queenF;
    if (!f) return;
    // 女王がたおれたら、残りのありも逃げていく（戦いを終わらせる）
    if (!f.alive) {
      let any = false;
      for (const e of b.enemies) if (e !== f && e.alive) { e.fled = true; e.hp = 0; e.actor.obj.visible = false; any = true; }
      for (const C of [...this.carriers]) this.removeCarrier(C, true);
      if (any) b.checkEnd();
      return;
    }
    // 運び手が来る（歌のあいだは2倍の速さ）
    const singing = !!f.flags.weak;
    this.carryT -= dt * (singing ? 2 : 1);
    if (this.carryT <= 0 && this.carriers.length < 4) { this.carryT = rand(6, 9); this.spawnCarrier(b); }
    for (const C of [...this.carriers]) if (!C.f.alive && !C.f.fled) this.removeCarrier(C, false);
    if (this.minis) for (const M of [...this.minis]) if (!M.f.alive) { this.minis = this.minis.filter((x) => x !== M); setTimeout(() => { M.a.removeFrom(this.scene); this.actors = this.actors.filter((x) => x !== M.a); }, 1200); }
    this.updateEggs(b, dt);
    if (this.crown) this.crown.scale.setScalar(singing ? 1.25 + Math.sin(engine.time * 8) * 0.08 : 1);
    if (f.threat) for (const [k, v] of f.threat) f.threat.set(k, v * Math.exp(-dt * 0.08));
    for (const T of this.team) {
      const P = T.tamer, A = T.actor;
      if (!T.f || !T.f.alive) continue;
      const g = this.queen.actor.pos;
      const dx0 = A.pos.x - g.x, dz0 = A.pos.z - g.z, l0 = Math.hypot(dx0, dz0) || 1;
      let tx = A.pos.x + dx0 / l0 * 2.4, tz = A.pos.z + dz0 / l0 * 2.4;
      const lt = Math.hypot(tx, tz), lim = this.L.r - 1.2;
      if (lt > lim) { tx *= lim / lt; tz *= lim / lt; }
      const dx = tx - P.pos.x, dz = tz - P.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.7 && P.lockT <= 0) P.move(dx, dz, Math.min(P.runSpeed, d * 3), dt, this); else { P.speedNow = 0; P.faceTo(g.x, g.z); }
    }
    this.updateBar();
  }
  onWeakStop() { this.songStops++; }
  buildBar() {
    this.barEl = document.createElement('div');
    this.barEl.className = 'heatbar glacier';
    this.barEl.innerHTML = '<span>水晶の鎧</span><b><i></i></b><em></em>';
    document.getElementById('ui').appendChild(this.barEl);
  }
  updateBar() {
    if (!this.barEl) return;
    this.barEl.querySelector('i').style.width = (Math.max(0, this.armor) / this.armorMax * 100).toFixed(1) + '%';
    const singing = this.queenF && this.queenF.flags.weak;
    this.barEl.classList.toggle('hot', !!singing || this.armor <= 0);
    this.barEl.querySelector('em').textContent = singing ? '女王が歌っている！ 冠をねらえ' : this.armor <= 0 ? '鎧が割れている！' : `運び手 ${this.carriers.length}　卵 ${this.eggs.length}`;
  }
  clearBattleUi() {
    if (this.barEl) { this.barEl.remove(); this.barEl = null; }
    for (const E of [...this.eggs]) this.removeEgg(E);
    for (const C of [...this.carriers]) { C.a.removeFrom(this.scene); this.actors = this.actors.filter((x) => x !== C.a); }
    this.carriers = [];
    for (const M of this.minis || []) { M.a.removeFrom(this.scene); this.actors = this.actors.filter((x) => x !== M.a); }
    this.minis = [];
  }
  onAiAllyDown(b, f) {
    const T = this.team.find((t) => t.f === f);
    if (T) { this.hud.toast(`${T.name}の${monName(T.mon)}がたおれた…`, 1.6); T.tamer.once('fist'); }
  }

  async onBossDefeated(battle, f) {
    this.clearBattleUi();
    const A = this.queen.actor;
    this.hud.setMode('cinema');
    A.model.play(A.model.has('stun') ? 'stun' : 'down', { loop: true, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.7 });
    await wait(900);
    bigWord('水晶城の女王蟻をしずめた！');
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    battle.giveRewards();
    for (const [id, n] of [['geode_shard', 2], ['glow_ore', 3], ['glowmoss', 2]]) addItem(id, n);
    const first = !S.flags.multi6Win;
    S.flags.multi6Win = (S.flags.multi6Win || 0) + 1;
    const titles = [];
    if (first && addTitle('女王に謁見した者')) titles.push('女王に謁見した者');
    if (battle.stat.clean >= 3 && addTitle('運び手止めの名手')) titles.push('運び手止めの名手');
    if (!battle.everDown && addTitle('歌を止めた者')) titles.push('歌を止めた者');
    save();
    await wait(1600);
    this.hud.setMode('none');
    await this.hud.talk([
      `${this.team.map((t) => t.name).join('・')}「やったー！」 水晶の広間に歓声がひびいた！`,
      '晶洞のかけら×2・光る鉱石×3・光苔×2を手に入れた！',
      ...(titles.length ? [`称号「${titles.join('」「')}」を手に入れた！`] : []),
    ]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '女王蟻が、冠をかたむけてこちらを見ている。捕獲に挑戦する？（参加した全員が1回ずつ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.fled = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.multi6Caught = true; res.mon.appearance.scale = 0.33; save(); }
    } else if (r === 0) await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    if (!caught) {
      await this.hud.talk(['ジェマリアは働きありたちに守られて、水晶城のさらに奥へと帰っていった……。', '（街の掲示板から、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0xe2ccff, count: 40, radius: 2.4 });
    }
    A.removeFrom(this.scene);
    this.actors = this.actors.filter((x) => x !== A);
    this.queen = null;
    battle.over = false;
    battle.end('boss');
  }
  async onEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.clearBattleUi();
    this.hud.setMode('explore');
    audio.bgm('cave_day');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    if (res === 'lose') {
      await wait(400);
      const r = await this.hud.talk([{ who: '', text: '女王のありたちに押しかえされてしまった…。仲間の魔獣使いたちが、魔獣を元気にしてくれた。どうする？', choices: ['もう一度挑む', '水晶城を出る'] }]);
      if (r === 0) { await this.resetFight(); return; }
    } else if (res === 'boss') {
      await this.hud.talk(['水晶城に、しずかな光がもどった。']);
    }
    this.leave();
  }
  async resetFight() {
    await engine.fade(true);
    const A = this.queen.actor;
    A.setPos(QUEEN_AT.x, QUEEN_AT.z, this); A.face(0, true);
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
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.05 + Math.sin(engine.time * 1.3) * 0.08;
    this.wind = 0.3;
  }
  async exit() { this.clearBattleUi(); document.body.classList.remove('letterbox'); this.baseExit(); }
}
