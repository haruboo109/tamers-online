// マルチボス「氷河の谷」：雪原の奥の氷河で、氷河の古獣グレイシモスに挑む（2〜4人。足りない分はAIの魔獣使い）
// 額・背中・脇腹・しっぽの4枚の氷河の鎧を手分けして割ると、本体がむき出しになる（割った鎧は20秒で張りなおす）。
// 突進は、受け止め役が氷の壁ぎわで引きつけると、壁にぶつかってよろめく。
// HP40%を切ると冷気：ときどき来る冷気の前に、ともっている篝火のそばに入らないと「ひえ」。篝火は燃えつきるので、そばに行って薪をくべる。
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

const BOSS_AT = { x: 0, z: -6 };
const ENTRY = { x: 0, z: 9 };
const ARENA_R = 15.0;
const PLATES = { head: '額', back: '背中', side: '脇腹', tail: 'しっぽ' };
const AI_PICKS = { tank: ['mofumosu', 'hyoumaru'], breaker: ['tsurarakiba', 'fubukikojo', 'meradora'], healer: ['yukiwata', 'aurojika'] };
const AI_NAMES = ['リク', 'ミナ', 'ゴウ', 'ハルカ', 'ソラ', 'カエデ', 'トワ', 'ナギ'];
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8'];
let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/glacier/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

export class GlacierScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: 16.0, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 15.5, weather: 'snow', fogNear: 50, fogFar: 150, palette: 'snow', rain: false, leaves: false, snow: true, fireflies: false });
    const g = await loadGLB('assets/models/env/glacier.glb');
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.fireGlows = [];
    this.root.traverse((o) => { let m; if (o.isMesh && (m = /^gh_fire(\d)_glow/.exec(o.name))) this.fireGlows[+m[1] - 1] = o; });
    this.fires = L.fires.map((p) => ({ x: p[0], z: p[2], lit: true, t: 0 }));
    this.ground = new FlatGround();
    this.player.setPos(ENTRY.x, ENTRY.z, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.6; this.rig.maxDist = 11; this.rig.dist = 9; this.rig.snap(this.player.pos);
    this.camRadius = 16.2;
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: ENTRY.x, z: ENTRY.z + 6.0, r: 2.6, label: '出る', action: () => this.leave() });
    audio.bgm('snow_day');
    this.team = [];
    await this.spawnBeast();
    setTimeout(() => this.lobby(), 700);
  }

  async spawnBeast() {
    const mon = createMonster('glacimos', { level: 48, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.glacimos.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(BOSS_AT.x, BOSS_AT.z, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.beast = { actor: a, mon };
    this.beastCol = this.colliders.addDyn(BOSS_AT.x, BOSS_AT.z, 2.4, 'boss');
    // 4枚の鎧の部品（輪郭もいっしょに）
    this.plateMeshes = { head: [], back: [], side: [], tail: [] };
    a.model.root.traverse((o) => { const m = /glacimos_plate_(head|back|side|tail)/.exec(o.name || ''); if (m && (o.isMesh || o.isSkinnedMesh)) this.plateMeshes[m[1]].push(o); });
  }

  // ---------------------------------------------------------------- 募集と役割
  async lobby() {
    if (this.battle || !this.beast) return;
    const intro = { who: '', text: '青白い氷の壁にかこまれた、氷河の谷。雪の上に、氷の鎧をまとった大きな古獣がうずくまっている。' };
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
    this.beastIntro();
  }

  async makeTeam(role) {
    const roles = role === 'breaker' ? ['tank', 'breaker', 'healer'] : role === 'tank' ? ['breaker', 'breaker', 'healer'] : ['tank', 'breaker', 'breaker'];
    const lv = Math.max(46, Math.min(DB.bal.levelCap, (partyMons()[0]?.stats.level || 46) + 1));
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
    const C = A.pos.clone();
    let t = 0;
    this.cineUpdate = (dt) => {
      t += dt;
      const a = Math.min(1, t / 3);
      this.camera.position.set(C.x + Math.sin(0.5 - a * 0.5) * 12, C.y + 2.2 + a * 1.8, C.z + Math.cos(0.5 - a * 0.5) * 12);
      this.camera.lookAt(C.x, C.y + 2.4, C.z);
    };
    audio.bgm(null);
    audio.sfx('rumble');
    await wait(900);
    A.model.play('wake', { loop: false, force: true });
    this.fx.burst(A.pos.clone().setY(A.pos.y + 0.6), { color: 0xffffff, color2: 0xcfe8f4, count: 60, speed: 7, up: 5, size: 0.6, life: 1.3 });
    await wait(1400);
    audio.sfx('stomp'); engine.shake(0.5, 1.0);
    await wait(700);
    audio.sfx('roar', { pitch: 0.6 }); engine.shake(0.4, 0.9);
    banner('氷河の古獣', 'グレイシモス', 2.2);
    await wait(2000);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }

  // ---------------------------------------------------------------- 戦い
  newPlate() { return { hp: this.plateMax, broken: false, t: 0 }; }
  showPlate(k, on) {
    for (const m of this.plateMeshes[k] || []) { m.visible = on; if (on) m.scale.setScalar(1); }
  }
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

  /** 古獣の考え：いちばん注目している相手をねらう。牙・なだれ・突進・氷柱の雨 */
  bossAIFor(b, f) {
    if (!this.beast || f.actor !== this.beast.actor) return null;
    return (dt) => this.beastAI(b, f, dt);
  }
  beastAI(b, f, dt) {
    if (!f.alive || !f.canAct() || f.state !== 'free') return;
    let tgt = null, best = -1;
    for (const a of b.allies) if (a.targetable) { const v = (f.threat && f.threat.get(a)) || 0; if (v > best) { best = v; tgt = a; } }
    if (!tgt) return;
    const d = f.actor.dist(tgt.actor);
    f.ai.t -= dt;
    const dx = tgt.pos.x - f.pos.x, dz = tgt.pos.z - f.pos.z;
    if (d > 4.6 && d < 9) b.chase(f, dx, dz, f.speed() * 0.45, dt);
    else f.actor.faceTo(tgt.pos.x, tgt.pos.z);
    if (f.ai.t > 0) return;
    f.ai.t = rand(1.8, 2.6) * (f.hpRatio() < 0.5 ? 0.85 : 1);
    f.actor.faceTo(tgt.pos.x, tgt.pos.z, true);
    f.flags.rainN = (f.flags.rainN ?? 3) - 1;
    if (f.flags.rainN <= 0) { f.flags.rainN = 4; b.useSkill(f, 'hyouchuunoame', tgt); return; }
    const r = Math.random();
    if (d >= 7 || (r < 0.25 && d > 4.5)) { b.useSkill(f, 'hyougatosshin', tgt); this.charging = { t: 0 }; return; }
    if (d < 4.6 && r < 0.55) b.useSkill(f, 'kibatsukiage', tgt);
    else if (d < 8) b.useSkill(f, 'hyoganonadare', tgt);
    else b.useSkill(f, 'basic1', tgt);
  }

  /** 当たり方：当たった向きの鎧が受けとめる（本体には15%）。割れていれば本体へ。むき出しのあいだは1.5倍 */
  dmgHook(b, att, def, dmg, elem, act) {
    if (!this.beast || def.actor !== this.beast.actor) return dmg;
    if (att.role === 'tank' || (att === b.ally && this.myRole === 'tank')) def.threat && def.threat.set(att, (def.threat.get(att) || 0) + dmg * 2.5);
    if (this.exposedT > 0) return dmg * 1.5;
    const k = this.plateFor(att, def, act);
    const P = this.plates[k];
    if (!P || P.broken) return dmg;
    P.hp -= dmg;
    const pos = def.actor.centerPos();
    this.fx.burst(pos, { color: 0xdff6ff, color2: 0x9fd8f0, count: 6, speed: 3, up: 1.5, size: 0.3, life: 0.35, shape: 2 });
    if (P.hp <= 0) { this.breakPlate(k); if (att === b.ally) b.credit('breaks'); }
    else if (att === b.ally && !this._plateHint) { this._plateHint = true; this.hud.hint(`${PLATES[k]}の鎧に当たった！ 鎧を割ると本体にダメージが通る`, 3); }
    return dmg * 0.15;
  }
  plateFor(att, def, act) {
    // 遠くから飛んでくる技は背中の鎧に当たる
    const ranged = act && ['proj', 'bombs', 'aoe', 'breath', 'zone'].includes(act.kind);
    if (ranged && def.actor.dist(att.actor) > 5) return 'back';
    const A = def.actor, y = A.yaw;
    const rx = att.pos.x - def.pos.x, rz = att.pos.z - def.pos.z, l = Math.hypot(rx, rz) || 1;
    const c = (rx * Math.sin(y) + rz * Math.cos(y)) / l;
    return c > 0.5 ? 'head' : c < -0.5 ? 'tail' : 'side';
  }
  breakPlate(k) {
    const P = this.plates[k];
    P.broken = true; P.hp = 0; P.t = 20;
    this.showPlate(k, false);
    const pos = this.beast.actor.centerPos();
    this.fx.burst(pos, { color: 0xffffff, color2: 0x9fd8f0, count: 36, speed: 6, up: 3, size: 0.5, life: 0.9, shape: 2 });
    audio.sfx('crit');
    this.fx.number(this.beast.actor.headPos(), `${PLATES[k]}の鎧を割った！`, 'word');
    if (Object.values(this.plates).every((p) => p.broken)) {
      this.exposedT = 8; this.allBreaks++;
      const f = this.battle.enemies[0];
      f.status.stun = 3; f.state = 'stun'; f.act = null;
      if (f.actor.model.has('stun')) f.actor.model.play('stun', { loop: true, fade: 0.2, force: true });
      f.actor.lockT = 3;
      engine.hitStop(0.12); engine.shake(0.4, 0.6);
      bigWord('鎧がぜんぶ割れた！');
      this.hud.hint('<b>本体がむき出し</b>！ いまはダメージが1.5倍', 3.5);
    }
  }
  regrow(k) {
    const P = this.plates[k];
    Object.assign(P, this.newPlate());
    this.showPlate(k, true);
    for (const m of this.plateMeshes[k] || []) m.scale.setScalar(0.3);
    const t0 = performance.now();
    const step = () => { const kk = Math.min(1, (performance.now() - t0) / 600); for (const m of this.plateMeshes[k] || []) m.scale.setScalar(0.3 + 0.7 * kk); if (kk < 1) requestAnimationFrame(step); };
    step();
    if (this.beast) this.fx.number(this.beast.actor.headPos(), `${PLATES[k]}の鎧が張りなおした…`, 'miss');
  }
  /** 受け止め役は、古獣から見て中心の向こうの、氷の壁ぎわに立って突進を誘う */
  lurePoint(b) {
    if (!this.beast) return null;
    const g = this.beast.actor.pos;
    const dx = -g.x, dz = -g.z, l = Math.hypot(dx, dz);
    if (l < 1) return [0, ARENA_R - 2.0];
    return [dx / l * (ARENA_R - 2.0), dz / l * (ARENA_R - 2.0)];
  }

  refreshFires() { this.fires.forEach((F, i) => { if (this.fireGlows[i]) this.fireGlows[i].visible = F.lit; }); }
  nearLitFire(p) { return this.fires.some((F) => F.lit && Math.hypot(p.x - F.x, p.z - F.z) < 3.4); }

  updateBattle(dt) {
    const b = this.battle, f = b.enemies[0];
    if (!f || !f.alive || !this.plates) return;
    if (this.exposedT > 0) {
      this.exposedT -= dt;
      if (this.exposedT <= 0) for (const k of Object.keys(PLATES)) this.regrow(k);
    } else {
      for (const k of Object.keys(PLATES)) {
        const P = this.plates[k];
        if (P.broken) { P.t -= dt; if (P.t <= 0) this.regrow(k); }
      }
    }
    // 突進が氷の壁で止まったら、よろめく
    if (this.charging) {
      this.charging.t += dt;
      const inCharge = f.act && f.act.kind === 'charge';
      if (!inCharge && this.charging.t > 0.3) {
        if (Math.hypot(f.pos.x, f.pos.z) > ARENA_R - 3.2) {
          f.status.stun = 3.5; f.state = 'stun'; f.act = null; f.flags.exposed = 3.5;
          if (f.actor.model.has('stun')) f.actor.model.play('stun', { loop: true, fade: 0.2, force: true });
          f.actor.lockT = 3.5;
          this.wallStuns++;
          audio.sfx('boom'); engine.shake(0.5, 0.7);
          this.fx.burst(f.actor.centerPos(), { color: 0xffffff, color2: 0x9fd8f0, count: 40, speed: 7, up: 4, size: 0.55, life: 1.0, shape: 2 });
          this.fx.number(f.actor.headPos(), '氷の壁にぶつかった！', 'word');
          if (this.wallStuns === 1) this.hud.hint('古獣が<b>氷の壁にぶつかって</b>よろめいた！ いまはダメージが1.5倍', 3.5);
        }
        this.charging = null;
      } else if (this.charging.t > 4) this.charging = null;
    }
    // 冷気（HP40%を切ってから）と篝火
    if (!this.coldOn && f.hpRatio() < 0.4) {
      this.coldOn = true; this.coldT = 5;
      for (const F of this.fires) F.t = rand(14, 26);
      this.hud.hint('谷に<b>冷気</b>が流れこんできた！ 冷気が来る前に、<b>ともっている篝火</b>のそばへ。消えた篝火は、そばに行くと薪をくべる', 5.5);
    }
    if (this.coldOn) {
      for (const F of this.fires) {
        if (F.lit) { F.t -= dt; if (F.t <= 0) { F.lit = false; this.refreshFires(); this.fx.rise(new THREE.Vector3(F.x, 0.6, F.z), { color: 0x9aa8b8, count: 12, radius: 0.5, size: 0.8, life: 1.4, speed: 1.4 }); } }
        else {
          // 仲間（自分の魔獣・AIの仲間）がそばに来ると、薪をくべる
          const near = b.allies.some((a) => a.alive && Math.hypot(a.pos.x - F.x, a.pos.z - F.z) < 2.4) || Math.hypot(this.player.pos.x - F.x, this.player.pos.z - F.z) < 2.4;
          F.feed = near ? (F.feed || 0) + dt : 0;
          if (F.feed > 0.8) { F.lit = true; F.t = rand(22, 30); F.feed = 0; this.refreshFires(); audio.sfx('fire'); this.fx.burst(new THREE.Vector3(F.x, 1.0, F.z), { color: 0xffb040, color2: 0xfff0b0, count: 24, speed: 4, up: 3, size: 0.4, life: 0.8, shape: 2 }); this.fx.number(new THREE.Vector3(F.x, 2.2, F.z), '薪をくべた！', 'word'); }
        }
      }
      // 回復役のAIは、消えた篝火に薪をくべにいく
      const out = this.fires.find((F) => !F.lit);
      if (out) {
        const H = this.team.find((T) => T.role === 'healer' && T.f && T.f.alive && T.f.state === 'free');
        if (H) H.f.actor.move(out.x - H.f.pos.x, out.z - H.f.pos.z, H.f.actor.runSpeed, dt, this);
      }
      this.coldT -= dt;
      if (!this.cold && this.coldT <= 0) {
        this.cold = { warn: 3.0 };
        this.fx.telegraph(new THREE.Vector3(0, 0, 0), { shape: 'circle', radius: ARENA_R, dur: 3.0, color: 0x9fd8f0 });
        audio.sfx('wind');
        this.hud.hint('<b>冷気</b>が来る！ ともっている篝火のそばへ！', 3);
      }
      if (this.cold) {
        // 仲間のAIは近くのともっている篝火へ
        const lit = this.fires.filter((F) => F.lit);
        for (const T of this.team) {
          if (!T.f || !T.f.alive || T.f.state !== 'free' || !lit.length || this.nearLitFire(T.f.pos)) continue;
          let best = lit[0], bd = 1e9; for (const F of lit) { const d = Math.hypot(F.x - T.f.pos.x, F.z - T.f.pos.z); if (d < bd) { bd = d; best = F; } }
          T.f.actor.move(best.x - T.f.pos.x, best.z - T.f.pos.z, T.f.actor.runSpeed, dt, this);
        }
        this.cold.warn -= dt;
        if (this.cold.warn <= 0) {
          for (const a of b.allies) {
            if (!a.alive || this.nearLitFire(a.pos)) continue;
            b.addStatus(a, 'chill', 8);
            const dmg = Math.max(1, Math.round(a.maxHp * 0.06));
            a.hp = Math.max(1, a.hp - dmg);
            this.fx.number(a.actor.headPos(), String(dmg), 'resist');
          }
          for (let i = 0; i < 40; i++) this.fx.burst(new THREE.Vector3(rand(-14, 14), rand(0.5, 3), rand(-14, 14)), { color: 0xffffff, count: 1, speed: 3, up: 0.5, size: 0.3, life: 0.8 });
          audio.sfx('debuff');
          this.cold = null; this.coldT = rand(13, 17);
        }
      }
    }
    if (f.threat) for (const [k, v] of f.threat) f.threat.set(k, v * Math.exp(-dt * 0.08));
    // 仲間の魔獣使いは、自分の魔獣の後ろで指示を出す
    for (const T of this.team) {
      const P = T.tamer, A = T.actor;
      if (!T.f || !T.f.alive) continue;
      const g = this.beast.actor.pos;
      const dx0 = A.pos.x - g.x, dz0 = A.pos.z - g.z, l0 = Math.hypot(dx0, dz0) || 1;
      const tx = A.pos.x + dx0 / l0 * 2.4, tz = A.pos.z + dz0 / l0 * 2.4;
      const dx = tx - P.pos.x, dz = tz - P.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.7 && P.lockT <= 0) P.move(dx, dz, Math.min(P.runSpeed, d * 3), dt, this); else { P.speedNow = 0; P.faceTo(g.x, g.z); }
    }
    this.updateBar();
  }

  buildBar() {
    this.barEl = document.createElement('div');
    this.barEl.className = 'heatbar glacier';
    this.barEl.innerHTML = '<span>氷河の鎧</span><b><i></i></b><em></em>';
    document.getElementById('ui').appendChild(this.barEl);
  }
  updateBar() {
    if (!this.barEl || !this.plates) return;
    const left = Object.values(this.plates).filter((p) => !p.broken).length;
    this.barEl.querySelector('i').style.width = (this.exposedT > 0 ? this.exposedT / 8 * 100 : left / 4 * 100).toFixed(1) + '%';
    this.barEl.classList.toggle('hot', this.exposedT > 0 || !!this.cold);
    const mark = (k) => `${PLATES[k]}${this.plates[k].broken ? '×' : '○'}`;
    const fires = this.coldOn ? `　篝火 ${this.fires.map((F) => (F.lit ? '●' : '○')).join('')}` : '';
    this.barEl.querySelector('em').textContent = this.cold ? '冷気が来る！ 篝火のそばへ' : this.exposedT > 0 ? '本体がむき出し！' : `${['head', 'back', 'side', 'tail'].map(mark).join(' ')}${fires}`;
  }
  clearBattleUi() {
    if (this.barEl) { this.barEl.remove(); this.barEl = null; }
    this.cold = null;
  }
  onAiAllyDown(b, f) {
    const T = this.team.find((t) => t.f === f);
    if (T) { this.hud.toast(`${T.name}の${monName(T.mon)}がたおれた…`, 1.6); T.tamer.once('fist'); }
  }

  async onBossDefeated(battle, f) {
    this.clearBattleUi();
    const A = this.beast.actor;
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.55 });
    await wait(900);
    bigWord('氷河の古獣をしずめた！');
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    battle.giveRewards();
    for (const [id, n] of [['ice_shard', 2], ['snow_cotton', 2], ['ancient_fur', 2]]) addItem(id, n);
    const first = !S.flags.multi4Win;
    S.flags.multi4Win = (S.flags.multi4Win || 0) + 1;
    const titles = [];
    if (first && addTitle('氷河を割る者')) titles.push('氷河を割る者');
    if (battle.stat.clean >= 3 && addTitle('鎧割りの名手')) titles.push('鎧割りの名手');
    save();
    await wait(1600);
    this.hud.setMode('none');
    await this.hud.talk([
      `${this.team.map((t) => t.name).join('・')}「やったー！」 仲間の魔獣使いたちが歓声をあげた！`,
      '氷晶のかけら×2・雪綿×2・古獣の毛×2を手に入れた！',
      ...(titles.length ? [`称号「${titles.join('」「')}」を手に入れた！`] : []),
    ]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '古獣が、おだやかな目でこちらを見ている。捕獲に挑戦する？（参加した全員が1回ずつ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.multi4Caught = true; res.mon.appearance.scale = 0.35; save(); }
    } else if (r === 0) await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    if (!caught) {
      await this.hud.talk(['グレイシモスはゆっくりと立ち上がり、氷河の奥の吹雪の中へと帰っていった……。', '（街の掲示板から、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0xdff6ff, count: 40, radius: 2.4 });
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
    audio.bgm('snow_day');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    if (res === 'lose') {
      await wait(400);
      const r = await this.hud.talk([{ who: '', text: '古獣に押しかえされてしまった…。仲間の魔獣使いたちが、魔獣を元気にしてくれた。どうする？', choices: ['もう一度挑む', '氷河の谷を出る'] }]);
      if (r === 0) { await this.resetFight(); return; }
    } else if (res === 'boss') {
      await this.hud.talk(['氷河の谷に、しんとした静けさがもどった。']);
    }
    this.leave();
  }
  async resetFight() {
    await engine.fade(true);
    const A = this.beast.actor;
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
    if (this.battle) {
      const f = this.rig.focus, hd = this.rig.dist * Math.cos(this.rig.pitch);
      const cx = f.x + Math.sin(this.rig.yaw) * hd, cz = f.z + Math.cos(this.rig.yaw) * hd;
      if (Math.hypot(cx, cz) > this.camRadius - 0.6 && Math.hypot(f.x, f.z) > 2.5) this.rig.autoYaw = Math.atan2(-f.x, -f.z);
      else if (Math.hypot(cx, cz) < this.camRadius - 3) this.rig.autoYaw = null;
    } else this.rig.autoYaw = null;
    this.sky.update(dt, engine.time, this.player.pos);
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.1;
    // 篝火の火の粉
    for (const F of this.fires) if (F.lit && Math.random() < rdt * 3) this.fx.rise(new THREE.Vector3(F.x + rand(-0.3, 0.3), 1.2, F.z + rand(-0.3, 0.3)), { color: Math.random() < 0.5 ? 0xffb040 : 0xffe080, count: 1, radius: 0.2, size: 0.25, life: 1.0, speed: 1.6 });
  }

  async exit() { this.clearBattleUi(); document.body.classList.remove('letterbox'); this.baseExit(); }
}
