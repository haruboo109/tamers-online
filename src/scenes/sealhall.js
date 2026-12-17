// マルチボス「魔将の封印の間」：四腕の魔将ガルザーク（2〜4人。仲間が足りないときはAIの魔獣使いが入る）
// 4本の腕の宝珠（火・水・風・地）は、相性のいい属性の攻撃でしか割れない（火の宝珠←水・水←木・風←氷・地←風）。
// 宝珠が残っているあいだは鎧が固い（割るほどダメージが通る）。4つとも割ると鎧がはがれて大チャンス。割れた宝珠の技は使えなくなる。
// 四元の封陣：4すみに火・水・風・地の陣。自分の魔獣の属性で安全な陣（強い属性の陣。なければ同じ属性の陣）の上に立つと無傷。
// 魔将の構え（HP30%）：割れた宝珠が1つ元に戻る。どれが戻ったかを見て、担当の属性でもう一度割る。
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
import { DB, ELEMENTS, STRONG } from '../game/data.js';
import { S, partyMons, save, addItem, addTitle, totalLanterns, setActive } from '../game/state.js';
import { createMonster, healFull, monName } from '../game/monster.js';
import { banner, bigWord } from '../ui/hud.js';
import { pick, rand, wait } from '../core/util.js';
import { go } from '../main.js';
import { coopRoleIndex, coopCrew, seatCrew, coopMonster, coopLook, aiNames, crewLine } from '../game/coop.js';

const ENTRY = { x: 0, z: 9.4 };
const BOSS_AT = { x: 0, z: -4 };
const ORBS = ['fire', 'wind', 'water', 'earth'];
const ORB_NAME = { fire: '火', water: '水', wind: '風', earth: '地' };
const ORB_BY = { water: 'fire', leaf: 'water', ice: 'wind', wind: 'earth' };      // 攻撃の属性 → 割れる宝珠
const BREAKER = { fire: 'water', water: 'leaf', wind: 'ice', earth: 'wind' };      // 宝珠 → 割れる属性
const ORB_COL = { fire: 0xf0603a, water: 0x2f9fe0, wind: 0x36c29d, earth: 0xc08a3e };
const ORB_CSS = { fire: '#F0603A', water: '#2F9FE0', wind: '#36C29D', earth: '#C08A3E' };
const ORB_SKILL = { fire: 'kaennohouju', water: 'suiryuunohouju', wind: 'senpuunohouju', earth: 'daichinohouju' };
const ORB_BONE = { fire: 'armU_R2', wind: 'armU_L2', water: 'armD_R2', earth: 'armD_L2' };
const POOL = {
  water: { tank: 'pukutoge', breaker: 'bokushako', healer: 'pokerika' },
  leaf: { tank: 'pomuru', breaker: 'yarikabu', healer: 'howatake' },
  ice: { tank: 'hyoumaru', breaker: 'tsurarakiba', healer: 'yukiwata' },
  wind: { tank: 'sorakujira', breaker: 'haneryu', healer: 'fuwamee' },
};
const AI_NAMES = ['リク', 'ミナ', 'ゴウ', 'ハルカ', 'ソラ', 'カエデ', 'トワ', 'ナギ'];
const HAIRC = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#5A6FB8'];
const CLOTHC = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8'];
const EL = (e) => (ELEMENTS[e] || ELEMENTS.none).name;
let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/sealhall/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

export class SealHallScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.r - 0.7, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 21.5, weather: 'calm', fogNear: 55, fogFar: 210, palette: 'abyss', violet: true, rain: false, leaves: false, fireflies: false });
    const g = await loadGLB('assets/models/env/sealhall.glb');
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.zoneMat = makeToon({ glow: 1, rim: 0 });
    this.zoneGlow = {};
    this.root.traverse((o) => {
      let m;
      if (o.isMesh && (m = /^hall_zone_(fire|water|wind|earth)_glow/.exec(o.name))) { o.material = this.zoneMat; o.visible = false; this.zoneGlow[m[1]] = o; }
    });
    this.zones = L.zones.map((z) => ({ ...z }));
    this.ground = new FlatGround((x, z) => (Math.hypot(x, z) < L.r + 0.3 ? L.deck : -1.1));
    this.player.setPos(ENTRY.x, ENTRY.z, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.6; this.rig.maxDist = 12.5; this.rig.dist = 10.5; this.rig.snap(this.player.pos);
    this.camRadius = 17.5;
    this.showClock = false;
    this.hud.setClock('');
    this.addInteract({ x: L.pad[0], z: L.pad[1], r: 2.4, label: '出る', action: () => this.leave() });
    audio.bgm('abyss_night');
    this.team = [];
    await this.spawnBeast();
    setTimeout(() => this.lobby(), 700);
  }

  async spawnBeast() {
    const mon = createMonster('garzark', { level: 96, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.garzark.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(BOSS_AT.x, BOSS_AT.z, this);
    a.face(0, true);
    a.addTo(this.scene);
    a.lockT = 1e9;
    if (a.model.has('seal')) a.model.play('seal', { loop: true, fade: 0, force: true });
    this.actors.push(a);
    this.beast = { actor: a, mon };
    // 宝珠のメッシュ（割れたら消す）と、腕の骨から見た宝珠の中心
    this.orbMesh = {};
    a.model.root.traverse((o) => { const m = /^garzark_orb_(fire|water|wind|earth)_glow/.exec(o.name || ''); if (m && o.isMesh) this.orbMesh[m[1]] = o; });
    a.obj.updateMatrixWorld(true);
    this.orbOff = {};
    const v = new THREE.Vector3();
    for (const el of ORBS) {
      const mesh = this.orbMesh[el], bone = a.model.root.getObjectByName(ORB_BONE[el]);
      if (!mesh || !bone) continue;
      mesh.skeleton.update();
      const c = new THREE.Vector3(), pos = mesh.geometry.attributes.position;
      let n = 0;
      for (let i = 0; i < pos.count; i += 2) { mesh.getVertexPosition(i, v); c.add(v); n++; }
      c.divideScalar(Math.max(1, n));
      mesh.localToWorld(c);
      this.orbOff[el] = { bone, off: bone.worldToLocal(c) };
    }
  }
  orbPos(el) {
    const o = this.orbOff && this.orbOff[el];
    if (o) return o.bone.localToWorld(o.off.clone());
    return this.beast.actor.headPos();
  }

  // ---------------------------------------------------------------- 募集と役割
  async lobby() {
    if (this.battle || !this.beast) return;
    const intro = { who: '', text: '紫の炎がゆらめく、魔界の奥の封印の間。4つの宝珠をかかげた四本腕の魔将が、だまってこちらを見下ろしている。' };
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
    const need = ['water', 'leaf', 'ice', 'wind'];
    const have = new Set(partyMons().map((m) => DB.species[m.species].element));
    const els = need.filter((e) => !have.has(e)).sort(() => Math.random() - 0.5);
    for (const e of need.slice().sort(() => Math.random() - 0.5)) if (!els.includes(e)) els.push(e);
    const lv = Math.max(94, Math.min(DB.bal.levelCap, (partyMons()[0]?.stats.level || 94) + 1));
    const crew = coopCrew(this.params), seats = seatCrew(roles, crew);
    const names = aiNames(AI_NAMES, crew);
    for (let i = 0; i < roles.length; i++) {
      const rl = roles[i], M = seats[i], el = M ? DB.species[M.mon.species].element : els[i];
      const sp = M ? M.mon.species : POOL[el][rl];
      const mon = M ? coopMonster(M, lv) : createMonster(sp, { level: lv, grade: 'A', kind: 'wild' });
      if (!M) mon.stats.learned = DB.species[sp].skills.slice(1);
      const a = await MonsterActor.create(mon);
      if (!this.scene) return;
      const x = -4.6 + i * 4.6, z = ENTRY.z - 3.2;
      a.setPos(x, z, this); a.face(Math.PI, true); a.addTo(this.scene); this.actors.push(a);
      const t = await HumanActor.create('player', coopLook(M, { hair: Math.floor(Math.random() * 6), colors: { cloth: pick(CLOTHC), hair: pick(HAIRC) } }));
      t.setPos(x + (i === 1 ? 2.0 : i ? 0.8 : -0.8), z + 1.8, this); t.face(Math.PI, true); t.addTo(this.scene); this.actors.push(t);
      t.once('wave');
      this.team.push({ name: M ? M.name : names[i], real: !!M, role: rl, el, mon, actor: a, tamer: t, side: i % 2 ? 1 : -1 });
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
      const a = Math.min(1, t / 5);
      this.camera.position.set(C.x + Math.sin(0.5 - a * 0.5) * 9, C.y + 1.2 + a * 1.8, C.z + 7 + a * 3);
      this.camera.lookAt(C.x, C.y + 2.8 - a * 0.6, C.z);
    };
    audio.bgm(null);
    audio.sfx('seal', { pitch: 0.7 });
    for (const el of ORBS) setTimeout(() => { this.fx.burst(this.orbPos(el), { color: ORB_COL[el], color2: 0xffffff, count: 18, speed: 4, up: 1, size: 0.4, life: 0.7, shape: 2 }); audio.sfx('chime', { pitch: 0.8 + ORBS.indexOf(el) * 0.12 }); }, 500 + ORBS.indexOf(el) * 380);
    await wait(2400);
    if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
    audio.sfx('roar', { pitch: 0.5 }); engine.shake(0.45, 1.0);
    this.fx.ring(A.pos.clone().setY(this.L.deck + 0.1), { color: 0xb060ff, radius: 9, life: 0.9, width: 0.5, opacity: 0.8 });
    banner('四腕の魔将', 'ガルザーク', 2.2);
    await wait(2200);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.startBattle();
  }

  // ---------------------------------------------------------------- 戦い
  async startBattle() {
    const A = this.beast.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    // 版7.2〜：よける箱のマルチボス（src/game/duel_coop.js）。前の仕掛け（updateBattle など）は使わない
    const b = new CoopBattle(this, { boss: { actor: A, mon: this.beast.mon }, crew: this.team, bgm: 'multi8', onEnd: (res) => this.onEnd(res, b) });
    this.battle = b;
    await b.start();
    this.hud.hint('みんなで同じ攻撃をよけよう！ よけきった人だけが<b>こうげき</b>できる', 4);
  }
  brokenCount() { return ORBS.filter((el) => this.orbs[el].hp <= 0).length; }
  armorMult() { return this.armorOff ? 1 : 0.3 + 0.175 * this.brokenCount(); }

  /** 魔将の考え：注目している相手をねらう。近くは四腕の連撃、離れると残っている宝珠の技。四元の封陣・魔将の構え */
  bossAIFor(b, f) {
    if (!this.beast || f.actor !== this.beast.actor) return null;
    return (dt) => this.beastAI(b, f, dt);
  }
  beastAI(b, f, dt) {
    if (!f.alive || this.seal || !this.orbs) return;
    if (!f.canAct() || f.state !== 'free') return;
    let tgt = null, best = -1;
    for (const a of b.allies) if (a.targetable) { const v = (f.threat && f.threat.get(a)) || 0; if (v > best) { best = v; tgt = a; } }
    if (!tgt) return;
    const d = f.actor.dist(tgt.actor);
    f.ai.t -= dt;
    const dx = tgt.pos.x - f.pos.x, dz = tgt.pos.z - f.pos.z;
    if (d > 4.6 && d < 12) b.chase(f, dx, dz, f.speed() * 0.5, dt);
    else f.actor.faceTo(tgt.pos.x, tgt.pos.z);
    if (f.ai.t > 0) return;
    const p2 = f.hpRatio() < 0.3;
    f.ai.t = rand(1.6, 2.4) * (p2 ? 0.85 : 1);
    f.actor.faceTo(tgt.pos.x, tgt.pos.z, true);
    if (p2 && !this.stanceDone) { this.stanceDone = true; this.doStance(b, f); return; }
    if (this.sealT <= 0) { this.startSeal(b, f); return; }
    const live = (el) => this.orbs[el].hp > 0;
    const opts = [];
    if (d < 5.0) opts.push('yonrengeki', 'yonrengeki');
    if (live('fire') && d > 3.5) opts.push('kaennohouju');
    if (live('water') && d < 14) opts.push('suiryuunohouju');
    if (live('wind') && d < 7.5) opts.push('senpuunohouju');
    if (live('earth')) opts.push('daichinohouju');
    if (!opts.length) opts.push(d < 5.0 ? 'yonrengeki' : 'basic1');
    b.useSkill(f, pick(opts), tgt);
  }
  /** 宝珠：相性のいい属性の攻撃だけが割れる（本体には少しだけ）。それ以外は鎧の固さのぶん弱くなる */
  dmgHook(b, att, def, dmg, elem) {
    if (!this.beast || def.actor !== this.beast.actor || !this.orbs) return dmg;
    if (att.role === 'tank' || (att === b.ally && this.myRole === 'tank')) def.threat && def.threat.set(att, (def.threat.get(att) || 0) + dmg * 2.5);
    const el = ORB_BY[elem];
    if (el && this.orbs[el].hp > 0) {
      const O = this.orbs[el];
      O.hp -= dmg * 1.6;
      const p = this.orbPos(el);
      this.fx.burst(p, { color: ORB_COL[el], color2: 0xffffff, count: 7, speed: 3.5, up: 1, size: 0.3, life: 0.35, shape: 2 });
      if (O.hp <= 0) this.breakOrb(el, att);
      else {
        this.fx.number(p, `${ORB_NAME[el]}の宝珠 ${Math.ceil(O.hp / this.orbMax * 100)}%`, 'weak');
        if (att === b.ally && !this._orbHint) { this._orbHint = true; this.hud.hint(`${ORB_NAME[el]}の宝珠にひびが入った！ このまま割ろう`, 3); }
      }
      return dmg * 0.25 * this.armorMult();
    }
    if (att === b.ally && !this.armorOff && !this._armorHint) {
      this._armorHint = true;
      this.hud.hint(this.brokenCount() < 4 ? '鎧が固い！ <b>宝珠に強い属性</b>で宝珠を割ると、ダメージが通るようになる' : '', 3.5);
    }
    return dmg * this.armorMult();
  }
  breakOrb(el, att) {
    const O = this.orbs[el];
    O.hp = 0;
    this.orbBreaks++;
    if (this.battle && att === this.battle.ally) this.battle.credit('breaks');
    const p = this.orbPos(el);
    if (this.orbMesh[el]) this.orbMesh[el].visible = false;
    audio.sfx('crit'); audio.sfx('chime', { pitch: 0.6 });
    engine.hitStop(0.1); engine.shake(0.3, 0.5);
    this.fx.burst(p, { color: ORB_COL[el], color2: 0xffffff, count: 34, speed: 7, up: 2, size: 0.5, life: 0.9, shape: 2 });
    this.fx.ring(p, { color: ORB_COL[el], radius: 2.2, life: 0.5, width: 0.25, opacity: 0.9, flat: false });
    this.fx.number(p, `${ORB_NAME[el]}の宝珠を割った！`, 'word');
    const f = this.battle.enemies[0];
    if (this.brokenCount() >= 4 && !this.armorOff) {
      this.armorOff = true; this.armorBreaks++;
      if (this.seal) { this.endSeal(null, null); this.fx.number(f.actor.headPos(), '封陣がくずれた！', 'word'); }
      if (f.act && f.act.tele) f.act.tele.remove();
      f.status.stun = 6; f.state = 'stun'; f.act = null; f.flags.exposed = 6;
      if (f.actor.model.has('stun')) { f.actor.model.play('stun', { loop: true, fade: 0.2, force: true }); f.actor.lockT = 6; }
      engine.hitStop(0.16); engine.shake(0.5, 0.8);
      this.fx.burst(f.actor.centerPos(), { color: 0xc9a25a, color2: 0xb060ff, count: 50, speed: 8, up: 3, size: 0.55, life: 1.0, shape: 2 });
      bigWord('鎧がはがれた！ いまだ！');
    } else {
      const left = ORBS.filter((k) => this.orbs[k].hp > 0).map((k) => `${ORB_NAME[k]}（${EL(BREAKER[k])}で割れる）`).join('・');
      this.hud.hint(`${ORB_NAME[el]}の宝珠を割った！ ${ORB_NAME[el]}の宝珠の技はもう使えない。のこり：${left}`, 3.5);
    }
  }
  restoreOrb(el) {
    this.orbs[el].hp = this.orbMax;
    this.armorOff = false;
    if (this.orbMesh[el]) this.orbMesh[el].visible = true;
    const p = this.orbPos(el);
    this.fx.suck(p.clone().setY(p.y + 3), p, { color: ORB_COL[el], count: 30, life: 0.7 });
    this.fx.number(p, `${ORB_NAME[el]}の宝珠が元に戻った…`, 'miss');
  }
  doStance(b, f) {
    b.useSkill(f, 'mashounokamae', f);
    const broken = ORBS.filter((el) => this.orbs[el].hp <= 0);
    if (broken.length) {
      const el = pick(broken);
      this.restoreOrb(el);
      this.hud.hint(`魔将の構え！ <b>${ORB_NAME[el]}の宝珠</b>が元に戻った。<b>${EL(BREAKER[el])}</b>の技でもう一度割ろう`, 4.5);
    } else this.hud.hint('魔将の構え！ こうげきとぼうぎょが上がった', 3);
  }

  // 四元の封陣
  safeZone(el) {
    const strong = this.zones.find((z) => (STRONG[el] || []).includes(z.el));
    return strong || this.zones.find((z) => z.el === el) || null;
  }
  zoneAt(p) { return this.zones.find((z) => Math.hypot(p.x - z.x, p.z - z.z) < z.r) || null; }
  startSeal(b, f) {
    this.sealT = f.hpRatio() < 0.3 ? rand(20, 24) : rand(26, 31);
    b.useSkill(f, 'shigennofuujin', f);
    f.state = 'act'; f.act = { kind: 'wait', t: 0, dur: 7.0 };
    f.actor.lockT = 7.0;
    if (f.actor.model.has('seal')) f.actor.model.play('seal', { loop: true, fade: 0.2, force: true });
    this.seal = { t: 0, dur: 6.0 };
    for (const el of ORBS) if (this.zoneGlow[el]) this.zoneGlow[el].visible = true;
    audio.sfx('seal'); audio.sfx('rumble', { pitch: 0.7 });
    const A = b.ally, sz = this.safeZone(A.sp.element);
    if (this.zoneMark) this.zoneMark.remove();
    this.zoneMark = sz ? this.fx.mark(() => (this.seal ? new THREE.Vector3(sz.x, this.L.deck + 2.6, sz.z) : null), '安全！', 'weak') : null;
    this.hud.hint(sz ? `四元の封陣！ ${monName(A.mon)}（${EL(A.sp.element)}）は<b>${ORB_NAME[sz.el]}の陣</b>が安全！` : `四元の封陣！ ${monName(A.mon)}（${EL(A.sp.element)}）に安全な陣はない…<b>どれかの陣</b>の上ならダメージが半分`, 4.5);
  }
  updateSeal(b, f, dt) {
    const Sx = this.seal;
    Sx.t += dt;
    this.zoneMat.userData.u.uDim.value = 1.2 + Math.sin(engine.time * (6 + Sx.t * 2)) * 0.4 + Sx.t * 0.1;
    if (Math.random() < dt * 6) { const z = pick(this.zones); this.fx.rise(new THREE.Vector3(z.x + rand(-2, 2), this.L.deck, z.z + rand(-2, 2)), { color: ORB_COL[z.el], count: 4, radius: 0.4, speed: 2.4, life: 0.9 }); }
    if (Sx.t < Sx.dur) return;
    // 封陣がはじける
    audio.sfx('boom', { pitch: 0.6 }); audio.sfx('crit');
    engine.shake(0.55, 0.9); engine.hitStop(0.1);
    this.fx.ring(new THREE.Vector3(0, this.L.deck + 0.1, 0), { color: 0xb060ff, radius: this.L.r, life: 0.8, width: 0.8, opacity: 0.85 });
    for (const z of this.zones) this.fx.pillar(new THREE.Vector3(z.x, this.L.deck, z.z), { color: ORB_COL[z.el], height: 8, radius: z.r * 0.8, life: 0.9 });
    for (const a of b.allies) {
      if (!a.alive) continue;
      const z = this.zoneAt(a.pos), sz = this.safeZone(a.sp.element);
      if (z && sz && z === sz) {
        this.fx.number(a.actor.headPos(), '無傷！', 'word');
        this.fx.burst(a.actor.centerPos(), { color: ORB_COL[z.el], color2: 0xffffff, count: 14, speed: 3, up: 2, size: 0.35, life: 0.6 });
        if (a === b.ally) this.sealSafe++;
        continue;
      }
      const half = z && !sz;
      const dx = a.pos.x, dz = a.pos.z, l = Math.hypot(dx, dz) || 1;
      b.deal(f, a, half ? 66 : 140, 'dark', { knock: 2.5, dir: new THREE.Vector3(dx / l, 0, dz / l), status: { type: 'curse', chance: 0.6, dur: 6 } });
    }
    this.endSeal(b, f);
  }
  endSeal(b, f) {
    this.seal = null;
    for (const el of ORBS) if (this.zoneGlow[el]) this.zoneGlow[el].visible = false;
    if (this.zoneMark) { this.zoneMark.remove(); this.zoneMark = null; }
    if (b && f && f.alive && f.act && f.act.kind === 'wait') { b.setFree(f); f.actor.lockT = 0; f.actor.model.play('idle', { fade: 0.2, force: true }); }
  }

  /** 受け止め役は、魔将の正面の、まんなか寄りに立つ */
  lurePoint(b) {
    if (!this.beast) return null;
    const A = this.beast.actor, g = A.pos, l = Math.hypot(g.x, g.z);
    if (l < 2) return [g.x + Math.sin(A.yaw) * 4.6, g.z + Math.cos(A.yaw) * 4.6];
    return [g.x - g.x / l * 4.8, g.z - g.z / l * 4.8];
  }
  /** 四元の封陣のあいだ、AIの仲間は自分の魔獣に安全な陣へ（なければ近い陣） */
  aiWantFor(b, f, boss) {
    if (!this.seal || !this.beast || boss.actor !== this.beast.actor) return null;
    let z = this.safeZone(f.sp.element);
    if (!z) { let bd = 1e9; for (const q of this.zones) { const d = Math.hypot(q.x - f.pos.x, q.z - f.pos.z); if (d < bd) { bd = d; z = q; } } }
    const i = this.team.findIndex((t) => t.f === f), a = i * 2.2;
    return [z.x + Math.cos(a) * 0.9, z.z + Math.sin(a) * 0.9];
  }

  updateBattle(dt) {
    const b = this.battle, f = b.enemies[0];
    if (!f || !this.orbs) return;
    if (f.alive) {
      if (this.seal) this.updateSeal(b, f, dt); else this.sealT -= dt;
    } else if (this.seal) this.endSeal(null, null);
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
    this.barEl.className = 'heatbar orbs';
    this.barEl.innerHTML = `<span>4つの宝珠</span><b class="orbrow">${ORBS.map((el) => `<span class="orb" data-el="${el}" style="--c:${ORB_CSS[el]}"><i></i></span>`).join('')}</b><em></em>`;
    document.getElementById('ui').appendChild(this.barEl);
  }
  updateBar() {
    if (!this.barEl || !this.orbs) return;
    const mine = this.battle && ORB_BY[this.battle.ally.sp.element];
    for (const el of ORBS) {
      const o = this.barEl.querySelector(`.orb[data-el="${el}"]`);
      const O = this.orbs[el];
      o.classList.toggle('broken', O.hp <= 0);
      o.classList.toggle('mine', el === mine && O.hp > 0);
      o.querySelector('i').style.transform = `scaleX(${Math.max(0, O.hp / this.orbMax).toFixed(3)})`;
    }
    this.barEl.classList.toggle('hot', !!this.seal || this.armorOff);
    const left = ORBS.filter((el) => this.orbs[el].hp > 0).length;
    const sz = this.seal && this.battle ? this.safeZone(this.battle.ally.sp.element) : null;
    this.barEl.querySelector('em').textContent = this.seal ? (sz ? `封陣！ ${ORB_NAME[sz.el]}の陣へ ${Math.max(0, Math.ceil(this.seal.dur - this.seal.t))}` : `封陣！ どれかの陣へ ${Math.max(0, Math.ceil(this.seal.dur - this.seal.t))}`) : this.armorOff ? '鎧がはがれている！' : `鎧の固さ ${Math.round((1 - this.armorMult()) * 100)}%（のこり${left}つ）`;
  }
  clearBattleUi() {
    if (this.barEl) { this.barEl.remove(); this.barEl = null; }
    if (this.seal) this.endSeal(null, null);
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
    audio.sfx('roar', { pitch: 0.45 });
    await wait(900);
    bigWord('四腕の魔将をしずめた！');
    for (const T of this.team) { T.tamer.once('cheer'); if (T.f && T.f.alive) T.actor.once('joy'); }
    battle.giveRewards();
    for (const [id, n] of [['violet_ember', 2], ['abyss_iron', 2], ['honetsukiniku', 2]]) addItem(id, n);
    const first = !S.flags.multi8Win;
    S.flags.multi8Win = (S.flags.multi8Win || 0) + 1;
    const titles = [];
    if (first && addTitle('四腕をしずめた者')) titles.push('四腕をしずめた者');
    if (battle.stat.clean >= 4 && addTitle('四元を読む者')) titles.push('四元を読む者');
    save();
    await wait(1600);
    this.hud.setMode('none');
    await this.hud.talk([
      `${this.team.map((t) => t.name).join('・')}「やったー！」 封印の間に歓声がひびいた！`,
      '紫炎のかけら×2・魔界の黒鉄×2・特上の骨付き肉×2を手に入れた！',
      ...(titles.length ? [`称号「${titles.join('」「')}」を手に入れた！`] : []),
      '魔将「……見事だ。八人の魔獣使いの力、たしかに受けついでいるな」',
    ]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '魔将は4本の腕を下ろし、静かにこちらを見ている。捕獲に挑戦する？（参加した全員が1回ずつ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.multi8Caught = true; res.mon.appearance.scale = 0.4; save(); }
    } else if (r === 0) await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    if (!caught) {
      await this.hud.talk(['ガルザークは紫の炎に包まれると、封印の門の奥へ静かに消えていった……。', '（街の掲示板から、何度でも挑戦できます）']);
      this.fx.burst(A.centerPos(), { color: 0xb060ff, color2: 0xffd27a, count: 40, speed: 6, up: 4, size: 0.5, life: 1.0 });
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
    audio.bgm('abyss_night');
    for (const m of partyMons()) healFull(m);
    this.refreshPartnerHud();
    if (res === 'lose') {
      await wait(400);
      const r = await this.hud.talk([{ who: '', text: '魔将の力に押しかえされてしまった…。仲間の魔獣使いたちが、魔獣を元気にしてくれた。どうする？', choices: ['もう一度挑む', '封印の間を出る'] }]);
      if (r === 0) { await this.resetFight(); return; }
    } else if (res === 'boss') {
      await this.hud.talk(['封印の間の紫の炎が、静かにゆらめいている。魔将の気配は、もうない。']);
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
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = 1.15 + Math.sin(engine.time * 3) * 0.08;
    this.wind = this.sky.windK;
  }
  async exit() { this.clearBattleUi(); document.body.classList.remove('letterbox'); this.baseExit(); }
}
