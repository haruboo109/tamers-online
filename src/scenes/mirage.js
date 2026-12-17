// マルチボス「幻の都」：砂海の夜に浮かびあがる幻の都で、蜃気楼の精霊ミラージェに挑む（2〜4人。足りない分はAIの魔獣使い）
// 人数と同じ数の姿に分かれる（足もとに影がある1体が本物）。幻を攻撃するとダメージがはね返る。
// 見破り役が灯りで本物を照らすと、しばらくは全員が本物をねらえる。HPが25%減るたびに分かれ直す。
// HP50%を切ると熱波：オアシスの輪の中にいないと体力が減っていく。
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
const OASES = [[10.5, 0], [0, 10.5], [-10.5, 0], [0, -10.5]];
const OASIS_R = 2.6;
const AI_PICKS = { seer: ['kagerougitsune', 'sufine'], breaker: ['sunazame', 'sunaagito', 'koganedama', 'meradora'], healer: ['mizusabo', 'kobumizu'] };
const AI_NAMES = ['リク', 'ミナ', 'ゴウ', 'ハルカ', 'ソラ', 'カエデ', 'トワ', 'ナギ'];
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8'];

export class MirageScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    await this.baseEnter({ bounds: 16.0, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 22.2, weather: 'sunny', fogNear: 60, fogFar: 170, palette: 'desert', rain: false, leaves: false, sand: true, fireflies: false });
    const g = await loadGLB('assets/models/env/mirage.glb');
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.root.traverse((o) => { if (o.isMesh && o.name === 'mh_city_trans') this.city = o; });
    this.ground = new FlatGround();
    this.player.setPos(ENTRY.x, ENTRY.z, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.6; this.rig.maxDist = 11; this.rig.dist = 9; this.rig.snap(this.player.pos);
    this.camRadius = 16.2;
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: ENTRY.x, z: ENTRY.z + 6.0, r: 2.6, label: '出る', action: () => this.leave() });
    audio.bgm('desert_night');
    this.team = [];
    await this.spawnSpirit();
    setTimeout(() => this.lobby(), 700);
  }

  async spawnSpirit() {
    const mon = createMonster('miraje', { level: 36, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.miraje.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(BOSS_AT.x, BOSS_AT.z, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.spirit = { actor: a, mon };
    this.spiritCol = this.colliders.addDyn(BOSS_AT.x, BOSS_AT.z, 1.6, 'boss');
  }

  // ---------------------------------------------------------------- 募集と役割
  async lobby() {
    if (this.battle || !this.spirit) return;
    const intro = { who: '', text: '月明かりの砂の広場。遠くに、ゆらゆらと透ける都の塔が浮かんでいる。広場のまん中で、衣をまとった精霊が眠っている。' };
    let r = coopRoleIndex(this.params, ['breaker', 'seer', 'healer']);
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
    this.spiritIntro();
  }

  async makeTeam(role) {
    const roles = role === 'breaker' ? ['seer', 'breaker', 'healer'] : role === 'seer' ? ['breaker', 'breaker', 'healer'] : ['seer', 'breaker', 'breaker'];
    const lv = Math.max(34, Math.min(DB.bal.levelCap, (partyMons()[0]?.stats.level || 34) + 1));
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
      side = -side;
      this.team.push({ name: M ? M.name : names[i], real: !!M, role: rl, mon, actor: a, tamer: t, side });
    }
  }

  async spiritIntro() {
    const A = this.spirit.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    const C = A.pos.clone();
    let t = 0;
    this.cineUpdate = (dt) => {
      t += dt;
      const a = Math.min(1, t / 3.2);
      this.camera.position.set(C.x + Math.sin(0.6 - a * 0.6) * 11, C.y + 2.0 + a * 1.6, C.z + Math.cos(0.6 - a * 0.6) * 11);
      this.camera.lookAt(C.x, C.y + 2.4, C.z);
    };
    audio.bgm(null);
    audio.sfx('wind');
    await wait(900);
    A.model.play('wake', { loop: false, force: true });
    this.fx.burst(A.centerPos(), { color: 0xffe7a8, color2: 0xd0b0ff, count: 40, speed: 4, up: 3, size: 0.45, life: 1.2, shape: 2 });
    await wait(1400);
    audio.sfx('seal');
    if (A.model.has('cast')) A.model.play('cast', { loop: false, force: true });
    await wait(900);
    audio.sfx('roar', { pitch: 1.3 }); engine.shake(0.3, 0.8);
    banner('蜃気楼の精霊', 'ミラージェ', 2.2);
    await wait(2000);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }

  // ---------------------------------------------------------------- 戦い
  async startBattle() {
    const A = this.spirit.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    // 版7.2〜：よける箱のマルチボス（src/game/duel_coop.js）。前の仕掛け（updateBattle など）は使わない
    const b = new CoopBattle(this, { boss: { actor: A, mon: this.spirit.mon }, crew: this.team, bgm: 'multi', onEnd: (res) => this.onEnd(res, b) });
    this.battle = b;
    await b.start();
    this.hud.hint('みんなで同じ攻撃をよけよう！ よけきった人だけが<b>こうげき</b>できる', 4);
  }
  /** 本物と、幻の数（生きている仲間の数と同じ） */
  realF() { return this.battle && this.battle.enemies[0]; }
  splitCount() { return Math.max(1, (this.battle ? this.battle.allies.filter((a) => a.alive).length : 4)); }

  /** 精霊の考え：分かれ直し・光の矢・衣の舞・砂のうず */
  bossAIFor(b, f) {
    if (!this.spirit || f.actor !== this.spirit.actor) return null;
    return (dt) => this.spiritAI(b, f, dt);
  }
  spiritAI(b, f, dt) {
    if (!f.alive || !f.canAct() || f.state !== 'free') return;
    const hp = f.hpRatio();
    const want = hp < 0.25 ? 3 : hp < 0.5 ? 2 : hp < 0.75 ? 1 : 0;
    const tgt = b.nearestEnemy(f) || b.ally;
    if (want > this.splitN) { this.splitN = want; b.useSkill(f, 'maboroshinomiyako', tgt); return; }
    if (!tgt) return;
    const d = f.actor.dist(tgt.actor);
    f.ai.t -= dt;
    const dx = tgt.pos.x - f.pos.x, dz = tgt.pos.z - f.pos.z;
    if (d > 7) b.chase(f, dx, dz, f.speed() * 0.5, dt);
    else f.actor.faceTo(tgt.pos.x, tgt.pos.z);
    if (f.ai.t > 0) return;
    f.ai.t = rand(1.4, 2.2) * (hp < 0.5 ? 0.85 : 1);
    f.actor.faceTo(tgt.pos.x, tgt.pos.z, true);
    const r = Math.random();
    if (d < 4.4 && r < 0.45) b.useSkill(f, 'veilnomai', tgt);
    else if (r < 0.8) b.useSkill(f, 'hikarinoya', tgt);
    else b.useSkill(f, 'sunanouzu', tgt);
  }
  /** 幻の都：本物が少しはなれた所へ移り、人数分の姿に分かれる（幻は影がない・攻撃をはね返す） */
  onMirage(b, f) {
    for (const d of b.decoys.slice()) if (d.owner === f) b.popDecoy(d, true);
    const ang = Math.random() * Math.PI * 2, r = rand(3, 7);
    this.fx.burst(f.actor.centerPos(), { color: 0xffe7a8, color2: 0xd0b0ff, count: 40, speed: 6, up: 3, size: 0.5, life: 0.9, shape: 2 });
    f.actor.setPos(Math.cos(ang) * r, Math.sin(ang) * r, this);
    const n = this.splitCount() - 1;
    b.spawnDecoys(f, Math.max(1, n), 999, { mirror: true });
    audio.sfx('absorb');
    bigWord(this.splitN === 0 ? '幻の都！' : '分かれ直した！');
    if (this.splitN > 0) this.hud.hint('ミラージェが<b>分かれ直した</b>！ もう一度、影のある本物をさがそう', 3.5);
  }
  onMirrorHit(b, att) { if (att === b.ally) { this.playerReflects++; if (this.playerReflects === 1) this.hud.hint('それは<b>幻</b>だった！ 足もとに<b>影</b>がある本物をねらおう', 3.5); } }

  /** 見破る：本物を灯りで照らす（5秒） */
  reveal(byName) {
    const b = this.battle, f = this.realF();
    if (!b || !f || !f.alive) return false;
    b.revealT = 5.5;
    this.reveals++;
    this.fx.pillar(new THREE.Vector3(f.pos.x, 0, f.pos.z), { color: 0xffe27a, height: 8, radius: 1.8, life: 1.2 });
    audio.sfx('seal');
    if (this.revealMark) this.revealMark.remove();
    this.revealMark = this.fx.mark(() => (this.battle && this.battle.revealT > 0 && f.alive ? f.actor.headPos().setY(f.actor.headPos().y + 0.8) : null), '★本物', 'weak');
    for (const d of b.decoys) if (d.mirror) d.actor.model.flash && d.actor.model.flash(0x8a7ab0, 0.6, 4);
    this.fx.number(f.actor.headPos(), byName ? `${byName}が見破った！` : '見破った！', 'word');
    return true;
  }
  buildSeerButton() {
    if (this.myRole !== 'seer') return;
    const el = document.createElement('div');
    el.className = 'gem trapbtn seerbtn';
    el.innerHTML = '見破る<small></small>';
    el.style.position = 'absolute'; el.style.right = 'calc(2em + var(--sar))'; el.style.bottom = 'calc(15.5em + var(--sab))'; el.style.zIndex = 30;
    el.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (this.revealCd > 0) { audio.sfx('error'); return; } if (this.reveal('')) this.revealCd = 11; });
    document.getElementById('ui').appendChild(el);
    this.seerBtn = el;
  }

  /** 熱波：オアシスの輪の外にいると体力が減る（HP50%を切ってから、ときどき） */
  makeOases() {
    this.oasisMeshes = OASES.map(([x, z]) => {
      const geo = new THREE.RingGeometry(OASIS_R - 0.25, OASIS_R, 40); geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x8ff0e8, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
      m.position.set(x, 0.05, z); this.scene.add(m);
      const g2 = new THREE.CircleGeometry(OASIS_R - 0.25, 32); g2.rotateX(-Math.PI / 2);
      const m2 = new THREE.Mesh(g2, new THREE.MeshBasicMaterial({ color: 0x6ad0e0, transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
      m2.position.set(x, 0.04, z); this.scene.add(m2);
      return [m, m2];
    });
    this.hud.hint('ミラージェが熱波を呼んだ！ 熱波のあいだは<b>オアシスの輪</b>の中に入ろう', 4.5);
  }
  inOasis(p) { return OASES.some(([x, z]) => Math.hypot(p.x - x, p.z - z) < OASIS_R); }
  nearestOasis(p) { let best = OASES[0], bd = 1e9; for (const o of OASES) { const d = Math.hypot(p.x - o[0], p.z - o[1]); if (d < bd) { bd = d; best = o; } } return best; }

  updateBattle(dt) {
    const b = this.battle, f = this.realF();
    if (!f || !f.alive) return;
    b.revealT = Math.max(0, (b.revealT || 0) - dt);
    this.revealCd = Math.max(0, this.revealCd - dt);
    if (this.seerBtn) { this.seerBtn.classList.toggle('cool', this.revealCd > 0); this.seerBtn.querySelector('small').textContent = this.revealCd > 0 ? Math.ceil(this.revealCd) : ''; }
    // 見破り役のAI：幻がいるとき、ときどき本物を照らす
    const hasDecoy = b.decoys.some((d) => d.mirror && d.owner === f);
    for (const T of this.team) {
      if (T.role !== 'seer' || !T.f || !T.f.alive || !hasDecoy) continue;
      T.seerT -= dt;
      if (T.seerT <= 0 && b.revealT <= 0) { T.seerT = rand(11, 14); T.tamer.once('wave'); this.reveal(T.name); }
    }
    // 幻は本物と同じ動きをする（見分けにくい）
    if (f.state === 'act' && f.act && f.act !== this._lastAct) {
      this._lastAct = f.act;
      const an = f.act.s && f.act.s.anim;
      if (an) for (const d of b.decoys) if (d.mirror && d.actor.model.has(an)) d.actor.once(an);
    }
    // 熱波（HP50%を切ってから）
    if (!this.oasisMeshes && f.hpRatio() < 0.5) { this.makeOases(); this.heatT = 4; }
    if (this.oasisMeshes) {
      this.heatT -= dt;
      if (!this.heat && this.heatT <= 0) {
        this.heat = { warn: 2.6, t: 5.5 };
        this.fx.telegraph(new THREE.Vector3(0, 0, 0), { shape: 'circle', radius: 15, dur: 2.6, color: 0xffb040 });
        audio.sfx('charge');
        this.hud.hint('<b>熱波</b>が来る！ オアシスの輪へ！', 2.6);
      }
      if (this.heat) {
        const H = this.heat;
        // 仲間のAIはオアシスへ向かう
        for (const T of this.team) {
          if (!T.f || !T.f.alive || T.f.state !== 'free') continue;
          if (!this.inOasis(T.f.pos)) { const o = this.nearestOasis(T.f.pos); T.f.actor.move(o[0] - T.f.pos.x, o[1] - T.f.pos.z, T.f.actor.runSpeed, dt, this); }
        }
        if (H.warn > 0) H.warn -= dt;
        else {
          H.t -= dt;
          H.tick = (H.tick || 0) - dt;
          if (Math.random() < 0.5) this.fx.rise(new THREE.Vector3(rand(-12, 12), 0.3, rand(-12, 12)), { color: 0xffd8a0, count: 1, radius: 0.5, size: 1.2, life: 1.2, speed: 1.2 });
          if (H.tick <= 0) {
            H.tick = 1;
            for (const a of b.allies) {
              if (!a.alive || this.inOasis(a.pos)) continue;
              const dmg = Math.max(1, Math.round(a.maxHp * 0.05));
              a.hp = Math.max(1, a.hp - dmg);
              this.fx.number(a.actor.headPos(), String(dmg), 'resist');
              a.actor.model.flash && a.actor.model.flash(0xffa040, 0.6, 5);
            }
          }
          if (H.t <= 0) { this.heat = null; this.heatT = rand(13, 17); }
        }
      }
      const pulse = 0.7 + Math.sin(engine.time * 4) * 0.25;
      for (const [m, m2] of this.oasisMeshes) { m.material.opacity = this.heat ? pulse : 0.55; m2.material.opacity = this.heat ? 0.4 : 0.18; }
    }
    // 仲間の魔獣使いは、自分の魔獣の後ろで指示を出す
    for (const T of this.team) {
      const P = T.tamer, A = T.actor;
      if (!T.f || !T.f.alive) continue;
      const g = f.actor.pos;
      const dx0 = A.pos.x - g.x, dz0 = A.pos.z - g.z, l0 = Math.hypot(dx0, dz0) || 1;
      const tx = A.pos.x + dx0 / l0 * 2.4, tz = A.pos.z + dz0 / l0 * 2.4;
      const dx = tx - P.pos.x, dz = tz - P.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.7 && P.lockT <= 0) P.move(dx, dz, Math.min(P.runSpeed, d * 3), dt, this); else { P.speedNow = 0; P.faceTo(g.x, g.z); }
    }
    this.updateBar();
  }

  buildBar() {
    this.barEl = document.createElement('div');
    this.barEl.className = 'heatbar mirage';
    this.barEl.innerHTML = '<span>幻の都</span><b><i></i></b><em></em>';
    document.getElementById('ui').appendChild(this.barEl);
  }
  updateBar() {
    if (!this.barEl) return;
    const b = this.battle, f = this.realF();
    const n = b ? b.decoys.filter((d) => d.mirror).length : 0;
    this.barEl.querySelector('i').style.width = (b && b.revealT > 0 ? b.revealT / 5.5 * 100 : 0).toFixed(1) + '%';
    this.barEl.classList.toggle('hot', !!this.heat);
    this.barEl.querySelector('em').textContent = this.heat ? (this.heat.warn > 0 ? '熱波が来る！' : '熱波！ オアシスへ') : b && b.revealT > 0 ? '本物を照らしている！' : `幻 ${n}体　本物は影がある`;
    if (f && !f.alive) this.barEl.querySelector('em').textContent = '';
  }
  clearBattleUi() {
    if (this.barEl) { this.barEl.remove(); this.barEl = null; }
    if (this.seerBtn) { this.seerBtn.remove(); this.seerBtn = null; }
    if (this.revealMark) { this.revealMark.remove(); this.revealMark = null; }
    for (const pair of this.oasisMeshes || []) for (const m of pair) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    this.oasisMeshes = null; this.heat = null;
  }
  onAiAllyDown(b, f) {
    const T = this.team.find((t) => t.f === f);
    if (T) { this.hud.toast(`${T.name}の${monName(T.mon)}がたおれた…`, 1.6); T.tamer.once('fist'); }
  }

  async onBossDefeated(battle, f) {
    this.clearBattleUi();
    for (const d of battle.decoys.slice()) battle.popDecoy(d, true);
    const A = this.spirit.actor;
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 1.2 });
    await wait(900);
    bigWord('蜃気楼の精霊をしずめた！');
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    battle.giveRewards();
    for (const [id, n] of [['mirage_shard', 2], ['sand_gold', 3]]) addItem(id, n);
    const first = !S.flags.multi3Win;
    S.flags.multi3Win = (S.flags.multi3Win || 0) + 1;
    const titles = [];
    if (first && addTitle('幻を見破る者')) titles.push('幻を見破る者');
    if (battle.stat.clean >= 3 && addTitle('真実の目')) titles.push('真実の目');
    save();
    await wait(1600);
    this.hud.setMode('none');
    await this.hud.talk([
      `${this.team.map((t) => t.name).join('・')}「やったー！」 仲間の魔獣使いたちが歓声をあげた！`,
      '遠くの幻の都が、朝もやのようにすうっと消えていく……。',
      '蜃気楼のかけら×2・砂金×3を手に入れた！',
      ...(titles.length ? [`称号「${titles.join('」「')}」を手に入れた！`] : []),
    ]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '精霊の衣が、かすかにゆれている。捕獲に挑戦する？（参加した全員が1回ずつ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.multi3Caught = true; res.mon.appearance.scale = 0.4; save(); }
    } else if (r === 0) await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    if (!caught) {
      await this.hud.talk(['ミラージェは月の光にとけるように、砂の上から消えていった……。', '（街の掲示板から、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0xffe7a8, count: 40, radius: 2.4 });
    }
    A.removeFrom(this.scene);
    this.actors = this.actors.filter((x) => x !== A);
    this.spirit = null;
    battle.over = false;
    battle.end('boss');
  }

  async onEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.clearBattleUi();
    this.hud.setMode('explore');
    audio.bgm('desert_night');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    if (res === 'lose') {
      await wait(400);
      const r = await this.hud.talk([{ who: '', text: '幻に惑わされてしまった…。仲間の魔獣使いたちが、魔獣を元気にしてくれた。どうする？', choices: ['もう一度挑む', '幻の都を出る'] }]);
      if (r === 0) { await this.resetFight(); return; }
    } else if (res === 'boss') {
      await this.hud.talk(['砂の広場に、静かな夜風だけが残った。']);
    }
    this.leave();
  }
  async resetFight() {
    await engine.fade(true);
    const A = this.spirit.actor;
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
    // 月明かり：夜でも砂の広場がよく見えるように（青白い光で照らす）
    this.sky.hemi.color.set('#a8b4e0'); this.sky.hemi.groundColor.set('#6a5a48'); this.sky.hemi.intensity = 1.35;
    this.sky.sun.color.set('#d8e0ff'); this.sky.sun.intensity = 1.1;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.15;
    if (this.city) { this.city.position.y = Math.sin(engine.time * 0.4) * 0.4; this.city.visible = !!this.spirit; }
  }

  async exit() { this.clearBattleUi(); document.body.classList.remove('letterbox'); this.baseExit(); }
}
