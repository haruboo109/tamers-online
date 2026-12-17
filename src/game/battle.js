// 戦い（版7.2〜）：よける箱（スキルチェック）の戦い。前の「丸い場所で動かして戦う」形は tools/old/battle_v7.js。
//   1ラウンド ＝ 相手の番（技を出す → 白い箱の中の「灯（ともしび）」をスティックで動かして弾をよける）→ こっちの番（こうげきだけ）。
//   こっちは手持ち（最大3体）がひとつのチーム：チームのHP＝みんなのHPの合計。アタッカーとタンクは攻撃、ヒーラーは回復。
//   タンクが1体いるごとに受けるダメージ −15%（上限40%）。相手を倒したら、野生はランタンを1回だけ投げられる（出てきたら今回はゲットできない）。
//   ボスは場面の onBossDefeated(battle, foe) が捕獲をたずねる。闘技場の魔獣使いは控え（reserve）を順に出し、チームのHPは引きつぐ。
//   対戦（kind 'pvp'）とマルチボス・レイド（coop）は src/game/duel_pvp.js・duel_coop.js が、この Battle を広げて使う。
import { input } from '../core/input.js';
import { audio } from '../core/audio.js';
import { DB, roleOf } from './data.js';
import { calcStats, elementMult, expYield, moneyYield, hitDamage, tankCut, attackDamage, healAmount, contribScore } from './balance.js';
import { curHp, monName, addExp } from './monster.js';
import { S, partyMons, addMoney, addItem, save, totalLanterns } from './state.js';
import { DodgeField, patternForSkill, patternFamily, PATTERNS } from './patterns.js';
import { rollDrops } from './drops.js';
import { DuelView } from '../ui/duel.js';
import { bigWord } from '../ui/hud.js';
import { clamp, chance, pick, wait } from '../core/util.js';

export const ELCOL = { fire: 0xff7a3a, water: 0x5fc0ff, leaf: 0x8cff6a, wind: 0x8ff0d0, earth: 0xe0a04a, ice: 0xbff0ff, light: 0xffe27a, dark: 0xb48aff, none: 0xfff3dd };
const ST_NAME = { slow: ['ひえ', '#9fe6ff'], stun: ['しびれ', '#e0a04a'], confuse: ['まどい', '#c49aff'], blind: ['目くらまし', '#ffe27a'] };

/** 手持ちの数で相手の強さをならす（1体なら半分。3体でそのまま） */
const SIZE_K = [0.5, 0.5, 0.75, 1];
/** レベルからだいたいの世界（攻撃の速さ・数の目安） */
export function worldOfLevel(lv) { return lv < 15 ? 1 : lv < 25 ? 2 : lv < 36 ? 3 : lv < 47 ? 4 : lv < 57 ? 5 : lv < 70 ? 6 : lv < 84 ? 7 : 8; }

/** 相手の魔獣 */
export class Foe {
  constructor(b, actor, mon, idx = 0) {
    this.b = b; this.actor = actor; this.mon = mon;
    const sp = (this.sp = DB.species[mon.species]);
    this.level = mon.stats.level;
    this.isBoss = b.kind === 'boss' && (idx === 0 || sp.kind === 'boss' || sp.kind === 'raid');
    const st = calcStats(mon), D = DB.bal.duel;
    // ボスの体力は世界が進むほど多い（bossHp ＋ bossHpW × 世界）
    const wn = b.w.worldNo || worldOfLevel(this.level);
    const keeper = b.kind === 'arena' && b.tamer?.keeper;   // 闘技場の門番は体力と力が多め
    const hk = b.kind === 'pvp' ? D.pvpHp : b.kind === 'arena' ? (keeper ? D.keeperHp || D.tamerHp : D.tamerHp) : this.isBoss ? (b.coop ? D.coopBossHp : D.bossHp + (D.bossHpW || 0) * wn) : D.wildHp;
    const size = b.kind === 'pvp' || b.coop ? 1 : SIZE_K[clamp(b.team.length, 1, 3)];
    // 版7.5：野生・ボス・マルチボスは体力と攻撃力を duel.foeK 倍（レイド・闘技場・対戦・チュートリアルはそのまま）
    const fk = (b.kind === 'wild' || b.kind === 'boss') && !b.opt.pool && !b.tutorial ? (D.foeK || 1) : 1;
    this.maxHp = Math.max(1, Math.round(st.hp * hk * size * fk * (b.opt.enemyHpMult || 1)));
    this.hp = this.maxHp;
    this.atk = st.atk * (this.isBoss ? D.bossAtk : keeper ? D.keeperAtk || D.enemyAtk : D.enemyAtk) * size * fk * (b.opt.enemyAtkMult || 1);
    this.flags = {}; this.state = 'free';
    this.defeated = false; this.fled = false; this.captured = false;
    this.skipTurns = 0; this.slowTurns = 0; this.nextSkill = null;
    this.title = this.isBoss ? (sp.title || '') : '';
    this.owner = b.tamer ? b.tamer.name : '';
    const ids = [sp.skills[0], ...(mon.stats.equip || []), ...(mon.stats.learned || [])].filter((id) => id && DB.skills[id] && !/^basic/.test(id));
    this.skills = [...new Set(ids)];
    if (!this.skills.length) this.skills = ['basic1'];
    this.used = {};
  }
  get alive() { return !this.defeated && !this.fled && !this.captured; }
  hpRatio() { return clamp(this.hp / this.maxHp); }
  get pos() { return this.actor ? this.actor.pos : { x: 0, y: 0, z: 0 }; }
  hasStatus() { return false; }
}

/** 手持ちの1体（チームのHPを分けて見せる） */
class Member {
  constructor(b, t, i) { this.b = b; this.t = t; this.i = i; this.mon = t.mon; this.sp = t.sp; this.role = t.role; this.maxHp = t.maxHp; this.level = t.mon.stats.level; this.flags = {}; }
  get hp() { return this.maxHp * this.b.teamRatio(); }
  set hp(v) { /* 前の形の場面が体力を直接さわっても、チームのHPは変えない */ }
  get alive() { return this.b.teamHp > 0; }
  hpRatio() { return this.b.teamRatio(); }
  get actor() { return this.mon.id === S.active ? this.b.w.partner : null; }
  get pos() { const a = this.actor || this.b.w.player; return a ? a.pos : { x: 0, y: 0, z: 0 }; }
  hasStatus() { return false; }
}

export class Battle {
  constructor(world, opt = {}) {
    this.w = world; this.opt = opt;
    this.kind = opt.kind || 'wild';
    this.canCapture = opt.canCapture ?? (this.kind === 'wild');
    this.canFlee = opt.canFlee ?? (this.kind === 'wild');
    this.onEnd = opt.onEnd;
    this.tutorial = opt.tutorial || null;
    this.multi = opt.multi ?? /^multi/.test(opt.bgm || '');
    this.coop = !!opt.coop;
    this.center = opt.center || null; this.radius = opt.radius || 9;
    this.reserve = (opt.reserve || []).slice();
    this.spawnNext = opt.spawnNext || null;
    this.withdraw = opt.withdraw || null;
    this.tamer = opt.tamer || null;
    this.bgmName = opt.bgm || null;
    this.remote = opt.remote || null;
    this.timeLimit = opt.timeLimit || 0;
    this.enemyStart = opt.enemyStart || null;
    this.allyStart = opt.allyStart || null;
    this.stat = { dmg: 0, heal: 0, taken: 0, breaks: 0, revives: 0, hits: 0, clean: 0, rounds: 0 };
    this.over = false; this.paused = false;
    this.origActive = S.active;
    this.round = 0;
    this.phase = { name: 'init', t: 0 };
    this.field = null; this.spec = null; this.dots = [];
    this.enemies = [];
    this.buildTeam(opt.party || partyMons());
    for (const e of opt.enemies || []) this.addEnemy(e.actor, e.mon);
    this.cur = this.enemies[0] || null;
  }

  // ---------------------------------------------------------------- チーム
  buildTeam(mons) {
    this.team = mons.filter(Boolean).slice(0, DB.bal.partyMax || 3).map((m) => {
      const sp = DB.species[m.species], st = calcStats(m);
      return { mon: m, sp, role: roleOf(sp), atk: st.atk, maxHp: st.hp, name: monName(m) };
    });
    this.teamMax = this.team.reduce((a, t) => a + t.maxHp, 0) || 1;
    this.teamHp = this.team.reduce((a, t) => a + curHp(t.mon), 0);
    // 場面の上限の上書き（世界8の穢れ：体力の上限が下がる など）
    const k = this.w.duelHpCap ? this.w.duelHpCap() : 1;
    if (k < 1) { this.teamMax = Math.round(this.teamMax * k); this.teamHp = Math.min(this.teamHp, this.teamMax); }
    this.allies = this.team.map((t, i) => new Member(this, t, i));
    this.nTanks = this.team.filter((t) => t.role === 'tank').length;
  }
  teamRatio() { return clamp(this.teamHp / this.teamMax); }
  teamLevel() { return this.team.reduce((a, t) => a + t.mon.stats.level, 0) / Math.max(1, this.team.length); }
  get ally() { return this.allies.find((a) => a.mon.id === S.active) || this.allies[0]; }

  addEnemy(actor, mon) {
    const f = new Foe(this, actor, mon, this.enemies.length);
    this.enemies.push(f);
    return f;
  }

  // ---------------------------------------------------------------- はじめ
  async start() {
    const w = this.w;
    w.hud.setMode('duel');
    audio.bgm(this.bgmName || (this.kind === 'boss' ? 'boss' : this.kind === 'arena' || this.kind === 'pvp' ? 'arena' : 'battle'));
    const give = this.kind === 'wild' ? (this.canFlee ? 'にげる' : null) : this.kind === 'pvp' || this.canFlee || this.kind === 'arena' ? 'あきらめる' : null;
    this.view = new DuelView({ giveUp: give, onAttack: () => this.attack(), onGiveUp: () => this.giveUp() });
    this.view.setTeamHp(this.teamHp, this.teamMax, true);
    this.view.setSide(null);
    if (this.cur) audio.sfx('growl', { pitch: this.cur.sp.cry });
    await Promise.all([
      this.view.setParty(this.team.map((t) => ({ mon: t.mon, role: t.role, name: t.name }))),
      this.cur ? this.view.setEnemy(this.cur) : null,
    ]);
    // 罠：しびれ（最初の攻撃がおそい）・夢中で食べている（こっちが先）・弱っている
    const ES = this.enemyStart, E0 = this.cur;
    if (ES && E0) {
      if (ES.dmg) E0.hp = Math.max(1, Math.round(E0.hp - E0.maxHp * ES.dmg));
      if (ES.status === 'para' || ES.status === 'freeze') E0.slowTurns = 1;
      if (ES.status === 'sleep') { E0.skipTurns = 1; E0.skipLabel = 'ねむっている'; }
      if (ES.calm) { E0.flags.calm = true; E0.skipTurns = 1; E0.skipLabel = ES.skipLabel || '夢中で食べている'; }
      if (ES.buff && ES.buff.atk) E0.atk *= 1 + ES.buff.atk;
      this.view.setEnemyHp(E0.hp, E0.maxHp, true);
      setTimeout(() => this.view && this.view.num('enemy', ES.label || '罠にかかっている！', 'word'), 400);
    }
    // 吹雪の「ひえ」：灯の動きがおそい（火の魔獣がいればへいき）
    const AS = this.allyStart;
    this.slowBase = 0;
    if (AS && (AS.status === 'chill' || AS.status === 'freeze') && !this.team.some((t) => AS.resist && AS.resist.includes(t.sp.element))) this.slowBase = 0.25;
    this.introFoe(this.cur, true);
  }

  introFoe(f, first = false) {
    if (!f) { this.next(); return; }
    this.cur = f;
    const name = (f.title ? f.title + ' ' : '') + f.sp.name;
    this.view.setMsg(this.tamer && !first ? `${this.tamer.name}は ${f.sp.name} を出した！` : this.tamer ? `${this.tamer.name}の ${f.sp.name}！` : `${name}が あらわれた！`);
    this.view.setTurn('wait');
    this.setPhase('intro');
  }
  setPhase(name) { this.phase = { name, t: 0 }; this.tutorial && this.tutorial.onPhase && this.tutorial.onPhase(this, name); }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, mv, busy) {
    if (!this.view) return;
    if (!Number.isFinite(dt) || dt < 0) dt = 1 / 60;
    try { this.view.update(dt); } catch (e) { if (!this._verr) { this._verr = true; console.error('[battle] view', e); } }
    // 版7.5：会話の箱が出ていないのに「会話中」のままだと戦いが止まってしまうので、1秒でもとにもどす
    if (busy && this.w.hud && this.w.hud.talking && !this.w.cinema && !this.w.menuOpen && !document.querySelector('#ui > .talk')) {
      this._talkStuck = (this._talkStuck || 0) + dt;
      if (this._talkStuck > 1) { this.w.hud._talking = 0; this._talkStuck = 0; busy = false; }
    } else this._talkStuck = 0;
    const P = this.phase;
    if (!this.over && !(busy || this.paused)) {
      P.t += dt;
      try {
        switch (P.name) {
          case 'intro': if (P.t > 1.25) this.beginEnemyTurn(); break;
          case 'skip': if (P.t > 1.3) this.beginPlayerTurn(); break;
          case 'announce': if (P.t > 0.95) this.beginDodge(); break;
          case 'dodge': this.tickDodge(dt, mv); break;
          case 'player':
            if (input.pressed('attack') || input.pressed('interact')) this.attack();
            break;
          case 'attack': this.tickAttack(dt); break;
          case 'lose': if (P.t > 1.3) this.end('lose'); break;
        }
        if (this.phase !== P) this._errN = 0;
      } catch (e) { this.recover(P, e); }
    }
    const dodging = this.phase.name === 'dodge';
    // 止まっているあいだ（会話・メニュー）は灯を点滅させない（当たった直後に止まると、灯が消えて見える）
    try { this.view.drawBox(dodging ? this.field : null, { hideSoul: this.soulHidden, still: busy || this.paused }); } catch (e) { if (!this._derr) { this._derr = true; console.error('[battle] draw', e); } }
    // 状態の札（ひえ・しびれ…）
    const chips = [];
    if (this.slowBase > 0) chips.push(['ひえ', '#9fe6ff']);
    if (dodging && this.field) for (const k in ST_NAME) if (this.field.eff[k] > 0 && !(k === 'slow' && this.slowBase > 0)) chips.push(ST_NAME[k]);
    if (this.dots.length) chips.push(['やけど', '#ff7a3a']);
    this.view.setChips(chips);
  }

  /** 版7.4：戦いの進み（相手の番・よける・こうげき）でエラーが続いても止まらないように、次の番へ進める */
  recover(P, e) {
    this._errN = (this._errN || 0) + 1;
    if (this._errN <= 3) console.error('[battle] ' + P.name, e);
    if (this._errN < 12 || this.over) return;
    this._errN = 0;
    const f = this.cur;
    try {
      if (P.name === 'announce') { this.spec = { kind: 'aimed', el: f?.sp?.element || 'none', pw: 1, diff: { spd: 1, cnt: 1 }, name: '' }; this.beginDodge(); }
      else if (P.name === 'dodge' || P.name === 'skip') { this.dots = []; this.beginPlayerTurn(); }
      else if (P.name === 'intro' || P.name === 'attack') { if (f && f.alive && f.hp > 0) this.beginEnemyTurn(); else if (f && f.alive) this.foeDown(f); else this.next(); }
      else if (P.name === 'lose') this.end('lose');
    } catch (e2) { console.error('[battle] recover', e2); this.beginPlayerTurn(); }
  }

  // ---------------------------------------------------------------- 相手の番
  beginEnemyTurn() {
    const f = this.cur;
    if (!f || !f.alive) { this.next(); return; }
    this.round++; this.stat.rounds++;
    this.view.setRound(this.round);
    if (f.skipTurns > 0) {
      f.skipTurns--;
      this.view.setMsg(`${f.sp.name}は ${f.skipLabel || 'ようすを見ている'}…！`);
      this.setPhase('skip');
      return;
    }
    const id = this.pickSkill(f);
    const sk = DB.skills[id] || DB.skills.basic1;
    this.spec = this.makeSpec(f, sk);
    this.view.setMsg(`${f.sp.name}の「${sk.name}」！`, 'enemy');
    this.view.anim('enemy', sk.anim || 'attack1');
    this.view.setTurn('enemy');
    audio.sfx('growl', { pitch: f.sp.cry });
    this.setPhase('announce');
  }
  /** 相手の技を選ぶ（ボスは体力が半分を切ると固有の技が多くなり、2つの攻撃が重なる） */
  pickSkill(f) {
    if (f.nextSkill && DB.skills[f.nextSkill]) { const id = f.nextSkill; f.nextSkill = null; return id; }
    const uniq = f.sp.skills[0];
    const late = f.hpRatio() <= 0.5;
    let id;
    if (uniq && DB.skills[uniq] && (this.round === 1 && f.isBoss || chance(f.isBoss ? (late ? 0.45 : 0.28) : 0.3))) id = uniq;
    else {
      // 同じ技が続きすぎないように、使った回数の少ない技を選びやすく
      const pool = f.skills.map((s) => [s, 1 / (1 + (f.used[s] || 0))]);
      let r = Math.random() * pool.reduce((a, p) => a + p[1], 0);
      for (const [s, wgt] of pool) { r -= wgt; if (r <= 0) { id = s; break; } }
      id = id || pick(f.skills);
    }
    f.used[id] = (f.used[id] || 0) + 1;
    return id;
  }
  makeSpec(f, sk) {
    let kind = patternForSkill(sk);
    // 版7.4：同じ技でも、ときどき なかまの別の形で来る（攻撃の形がいつも同じにならないように）
    if (!this.tutorial && chance(0.35)) { const fam = patternFamily(sk); if (fam.length > 1) kind = pick(fam); }
    const el = sk.element && sk.element !== 'none' ? sk.element : (f.sp.element || 'none');
    const pw = clamp(Math.sqrt((sk.power || (sk.kind === 'buff' || sk.kind === 'guard' || sk.kind === 'heal' ? 40 : 50)) / 55), 0.75, DB.bal.duel.pwMax || 1.45);
    // ボスの後半（体力 duel.diff.comboAt 以下）・闘技王の切り札・世界4からの野生（ときどき。世界8で半分）：ちがう形をもう1つ重ねる
    const DF = DB.bal.duel.diff, wn = this.w.worldNo || worldOfLevel(f.level);
    const wildCombo = !f.isBoss && this.kind === 'wild' && !this.tutorial && chance(Math.max(0, wn - 3) * DF.wildCombo);
    if ((f.isBoss || f.isUlt) && f.hpRatio() <= DF.comboAt || wildCombo) {
      const others = f.skills.map((s) => patternForSkill(DB.skills[s])).filter((k) => k !== kind && PATTERNS[k] && k !== 'guard');
      kind = `${kind}+${others.length ? pick(others) : 'spiral'}`;
    }
    return { kind, el, pw, homing: !!sk.homing, diff: this.difficulty(f), name: sk.name };
  }
  /** 弾の速さ（spd）と数（cnt）。版7.2：難しめ（data/balance.json の duel.diff） */
  difficulty(f) {
    const wn = this.w.worldNo || worldOfLevel(f.level), DF = DB.bal.duel.diff;
    let spd = DF.spd0 + DF.spdW * wn, cnt = DF.cnt0 + DF.cntW * wn;
    if (f.isBoss) { spd += DF.bossSpd; cnt += DF.bossCnt; if (f.hpRatio() <= DF.comboAt) { spd += DF.lateSpd; cnt += DF.lateCnt; } }
    // 闘技場：門番の段（0〜3）と腕前で決まる。王者（段3）は世界8のボスくらい
    if (this.kind === 'arena') { const tier = this.tamer?.tier ?? 1, sk = this.tamer?.skill ?? 0.5; spd = DF.spd0 + 0.1 * tier + 0.15 * sk; cnt = DF.cnt0 + 0.2 * tier + 0.25 * sk; if (f.isUlt) { spd += 0.12; cnt += 0.2; } }
    const gap = clamp((f.level - this.teamLevel()) / 20, -0.15, 0.15);
    spd += gap * 0.5; cnt += gap;
    if (f.slowTurns > 0) { spd *= 0.72; cnt *= 0.75; }
    if (this.tutorial) { spd = 0.7; cnt = 0.5; }
    if (this.w.duelDiff) { const d = this.w.duelDiff(f) || {}; spd *= d.spd || 1; cnt *= d.cnt || 1; }
    // 数がおかしくても攻撃が出なくならないように（版7.4）
    if (!Number.isFinite(spd)) spd = 1;
    if (!Number.isFinite(cnt)) cnt = 1;
    return { spd: clamp(spd, 0.5, 2.2), cnt: clamp(cnt, 0.4, 2.6) };
  }
  beginDodge() {
    const D = DB.bal.duel;
    this.field = new DodgeField({ speed: D.soulSpeed, r: D.soulR, iframe: D.iframe, onHit: (b) => this.onHit(b), slow: this.slowBase, dark: this.w.duelDark ? this.w.duelDark() : 0 });
    this.field.start(this.spec);
    if (this.cur.slowTurns > 0) this.cur.slowTurns--;
    this.setPhase('dodge');
  }
  tickDodge(dt, mv) {
    const F = this.field;
    F.update(dt, mv);
    // やけど
    for (const d of this.dots) { d.t -= dt; if (d.t <= 0) { d.t = 0.8; d.left--; this.hurt(d.per, 'やけど'); } }
    this.dots = this.dots.filter((d) => d.left > 0);
    if (this.teamHp <= 0) { this.teamDown(); return; }
    if (F.done && this.phase.t > F.dur + 0.35) {
      this.dots = [];
      if (F.hits === 0) { this.stat.clean++; this.view.num('box', 'ノーダメージ！', 'word'); audio.sfx('select'); }
      this.beginPlayerTurn();
    }
  }
  /** 箱の中で当たった */
  onHit(b) {
    const f = this.cur;
    let el = b.el || 'none';
    let k = 0;
    for (const t of this.team) k += elementMult(el, t.sp.element);
    k /= Math.max(1, this.team.length);
    if (this.w.elemBoost) k *= this.w.elemBoost(el) || 1;
    let dmg = hitDamage(f.atk, b.pw || 1, tankCut(this.nTanks)) * k;
    if (this.tutorial) dmg *= 0.5;
    if (this.w.duelHitMult) dmg *= this.w.duelHitMult(b, this) || 1;
    dmg = Math.max(1, Math.round(dmg));
    this.stat.hits++;
    this.hurt(dmg);
    this.view.hitBox();
    audio.sfx('hit');
    const mi = Math.floor(Math.random() * this.team.length);
    this.view.anim(mi, 'hit');
    this.hitEffects(b, dmg, true);
  }
  /** 属性ごとの当たりの効果：火＝やけど・氷＝灯がおそい・地＝しびれ・闇＝逆・光＝目くらまし・風＝飛ばされる・木＝相手が回復 */
  hitEffects(b, dmg, leafHeal = true) {
    const F = this.field, f = this.cur, el = b.el || 'none';
    if (!F) return;
    if (el === 'fire') this.dots.push({ left: 2, per: Math.max(1, Math.round(dmg * 0.12)), t: 0.8 });
    else if (el === 'ice') F.eff.slow = 1.6;
    else if (el === 'earth') F.eff.stun = 0.35;
    else if (el === 'dark') F.eff.confuse = 1.4;
    else if (el === 'light') F.eff.blind = 1.2;
    else if (el === 'wind') { const S0 = F.soul, a = Math.atan2(S0.y - b.y, S0.x - b.x); S0.x = clamp(S0.x + Math.cos(a) * 34, 8, F.W - 8); S0.y = clamp(S0.y + Math.sin(a) * 34, 8, F.H - 8); }
    else if (el === 'leaf' && leafHeal && f && f.alive) { f.hp = Math.min(f.maxHp, f.hp + dmg * 0.25); this.view.setEnemyHp(f.hp, f.maxHp); }
  }
  hurt(dmg, label = '') {
    this.teamHp = Math.max(0, this.teamHp - dmg);
    this.stat.taken += dmg;
    this.view.setTeamHp(this.teamHp, this.teamMax);
    this.view.num('team', (label ? label + ' ' : '') + '-' + Math.round(dmg), 'hurt');
  }
  teamDown() {
    this.teamHp = 0;
    this.view.setTeamHp(0, this.teamMax);
    this.view.setMsg('チームのHPがなくなった…', 'lose');
    this.view.setTurn('wait');
    for (let i = 0; i < this.team.length; i++) this.view.anim(i, 'down', null);
    this.setPhase('lose');
  }

  // ---------------------------------------------------------------- こっちの番（こうげきだけ）
  beginPlayerTurn() {
    input.pressed('attack'); input.pressed('interact');
    this.setPhase('player');
    this.view.setTurn('player');
    this.view.setMsg('こっちの番！「こうげき」を押そう', 'player');
  }
  attack() {
    if (this.over || this.phase.name !== 'player' || this.paused) return;
    audio.sfx('select');
    const f = this.cur;
    const full = this.teamHp >= this.teamMax - 0.5;
    this.acts = this.team.map((t, i) => ({ i, t, at: i * 0.42, done: false, heal: t.role === 'healer' && !full }));
    this.uniqRound = this.round % 3 === 0;
    this.view.setTurn('wait');
    this.view.setMsg(this.uniqRound ? '固有の技で こうげき！' : 'こうげき！', 'player');
    this.setPhase('attack');
    this.attackTarget = f;
  }
  tickAttack() {
    const P = this.phase, f = this.attackTarget;
    for (const a of this.acts) {
      if (a.done || P.t < a.at) continue;
      a.done = true;
      if (!f.alive || f.hp <= 0) continue;
      if (a.heal) this.doHeal(a);
      else this.doStrike(a, f);
    }
    const last = this.acts.length ? this.acts[this.acts.length - 1].at : 0;
    if (P.t > last + 0.85) {
      if (f.hp <= 0 && f.alive) this.foeDown(f);
      else {
        // 闘技王の切り札：最後の1体の体力が半分を切ったら
        if (this.tamer && this.tamer.ult && !this.reserve.length && !this.ultDone && f.hpRatio() <= 0.5) { this.ultDone = true; f.isUlt = true; this.w.onTamerUlt && this.w.onTamerUlt(f); }
        this.beginEnemyTurn();
      }
    }
  }
  memberSkill(t) {
    const st = t.mon.stats, uniq = t.sp.skills[0];
    if (this.uniqRound && uniq && DB.skills[uniq]) return uniq;
    const ids = [...(st.equip || []), uniq].filter((id) => id && DB.skills[id] && !['heal', 'buff', 'guard'].includes(DB.skills[id].kind));
    return ids.length ? pick(ids) : 'basic1';
  }
  /** その子の1回の攻撃のダメージ（対戦・協力でも使う） */
  strikeDamage(t, f, unique = false) {
    const D = DB.bal.duel;
    let mult = elementMult(t.sp.element, f.sp.element);
    if (this.w.elemBoost) mult *= this.w.elemBoost(t.sp.element) || 1;
    const atk = t.atk * D.atkK * (t.role === 'healer' ? 0.5 : 1);
    return { dmg: Math.round(attackDamage(atk, unique ? 1.3 : 1, mult)), mult };
  }
  doStrike(a, f) {
    const t = a.t, id = this.memberSkill(t), sk = DB.skills[id] || DB.skills.basic1;
    const { dmg, mult } = this.strikeDamage(t, f, this.uniqRound && id === t.sp.skills[0]);
    this.view.anim(a.i, sk.anim || 'attack1');
    this.view.num(a.i, sk.name, 'skill');
    const el = sk.element && sk.element !== 'none' ? sk.element : t.sp.element;
    this.view.shot(a.i, el, () => {
      if (this.over || !f.alive) return;
      f.hp = Math.max(0, f.hp - dmg);
      this.stat.dmg += dmg;
      this.view.flash('enemy', 0xffffff, 0.8);
      if (f.hp > 0) this.view.anim('enemy', 'hit');
      this.view.num('enemy', dmg.toLocaleString() + (mult > 1 ? ' ばつぐん！' : mult < 1 ? ' いまひとつ' : ''), mult > 1 ? 'good' : mult < 1 ? 'bad' : 'dmg');
      this.view.setEnemyHp(f.hp, f.maxHp);
      audio.sfx('hit');
      this.onDealt && this.onDealt(dmg, f);
    }, this.uniqRound);
  }
  doHeal(a) {
    const t = a.t;
    let n = healAmount(t.atk);
    if (typeof this.w.healBoost === 'function') { try { n *= this.w.healBoost(this.allies[a.i]) || 1; } catch (_) { /* */ } }
    n = Math.round(Math.min(n, this.teamMax - this.teamHp));
    this.teamHp = Math.min(this.teamMax, this.teamHp + n);
    this.stat.heal += n;
    this.view.anim(a.i, 'skill');
    this.view.num(a.i, 'かいふく', 'skill');
    this.view.num('team', '+' + n, 'heal');
    this.view.setTeamHp(this.teamHp, this.teamMax);
    audio.sfx('heal');
  }

  // ---------------------------------------------------------------- 相手がたおれた
  foeDown(f) {
    f.hp = 0; f.defeated = true; f.state = 'down';
    this.view.setEnemyHp(0, f.maxHp);
    if (this.kind !== 'pvp') this.grantExp(f);
    if (f.isBoss) this.bossDefeated = f;
    else if (this.kind === 'wild' && this.w.onFoeDefeated) { try { this.w.onFoeDefeated(f, this); } catch (e) { console.warn(e); } }
    this.view.setTurn('wait');
    this.view.setMsg(`${f.title ? f.title + ' ' : ''}${f.sp.name}を たおした！`, 'win');
    audio.sfx('cry', { pitch: f.sp.cry * 0.8 });
    this.setPhase('wait');
    this.view.enemyDown().then(() => this.afterDown(f));
  }
  async afterDown(f) {
    if (this.over || !this.view) return;
    if (this.kind === 'wild' && this.canCapture) await this.offerCapture(f);
    if (this.over || !this.view) return;
    this.next();
  }
  /** 野生：倒したあとにランタンを1回だけ */
  async offerCapture(f) {
    const w = this.w;
    if (totalLanterns() <= 0) {
      await w.hud.talk([`${f.sp.name}は 弱っている…。でもランタンがない！（街のランタン工房で買える）`]);
      await this.view.enemyLeave();
      return;
    }
    const { runCapture } = await import('./capture.js');
    const res = await runCapture(w, this, f, { ask: true });
    if (!res.success && this.view && !res.thrown) await this.view.enemyLeave();
  }
  async next() {
    if (this.over) return;
    const nf = this.enemies.find((e) => e.alive);
    if (nf) { await this.view.setEnemy(nf); this.introFoe(nf); return; }
    if (this.reserve.length) {
      const mon = this.reserve.shift();
      this.setPhase('wait');
      let actor = null;
      try { actor = this.spawnNext ? await this.spawnNext(mon, this) : null; } catch (e) { console.warn(e); }
      if (this.over) return;
      const f = this.addEnemy(actor, mon);
      await this.view.setEnemy(f);
      this.introFoe(f);
      return;
    }
    if (this.bossDefeated && this.w.onBossDefeated) {
      this.over = true;
      this.setPhase('boss');
      this.writeBack('win');
      this.recordContrib();
      this.w.onBossDefeated(this, this.bossDefeated);
      return;
    }
    this.end(this.enemies.some((e) => e.captured) ? 'capture' : 'win');
  }

  // ---------------------------------------------------------------- 罠・先制（場面から）
  /** 先制：その技でつぎの番に攻めてくる */
  useSkill(f, id) { if (f && DB.skills[id]) f.nextSkill = id; }
  /** 戦いの始めの状態（眠っていた → 最初の番は動かない） */
  addStatus(f, type) {
    if (!f) return;
    if (type === 'sleep') { f.skipTurns = Math.max(f.skipTurns, 1); f.skipLabel = 'ねむっている'; }
    else if (type === 'para' || type === 'freeze') f.slowTurns = Math.max(f.slowTurns, 1);
  }

  // ---------------------------------------------------------------- あきらめる・終わり
  async giveUp() {
    if (this.over || this._giving) return;
    if (this.kind === 'wild') { audio.sfx('select'); this.view.setMsg('うまく逃げきった！'); this.end('flee'); return; }
    this._giving = true; this.paused = true;
    const r = await this.w.hud.talk([{ who: '', text: this.canFlee ? 'あきらめて、戦いをやめる？' : 'あきらめる？（負けになります）', choices: ['あきらめる', 'つづける'] }]);
    this.paused = false; this._giving = false;
    if (r === 0 && !this.over) this.end(this.canFlee ? 'flee' : 'lose');
  }
  /** 戦いのあと：チームのHPの割合を、それぞれの子の体力にもどす */
  writeBack(result) {
    if (this._wrote) return;
    this._wrote = true;
    const r = result === 'lose' ? 0 : this.teamRatio();
    for (const t of this.team) t.mon.hp = r >= 0.999 ? null : Math.max(result === 'lose' ? 0 : 1, Math.round(t.maxHp * r));
  }
  checkEnd() { /* 前の形の場面からの呼び出し用（新しい戦いは自分で終わりを決める） */ }
  recordContrib() {
    if (!this.multi || this.contribDone) return 0;
    this.contribDone = true;
    const pts = contribScore(this.stat);
    if (pts > 0 && S.online && S.online.wk) {
      S.online.wk.contrib = (S.online.wk.contrib || 0) + pts;
      this.contribPts = pts;
      const s = this.stat;
      this.w.hud.toast(`ボス貢献 +${pts.toLocaleString()}点（与えた ${Math.round(s.dmg)}・回復 ${Math.round(s.heal)}・受けた ${Math.round(s.taken)}）`, 3.4);
    }
    return pts;
  }
  async end(result) {
    if (this.over && result !== 'boss') return;
    this.over = true;
    this.setPhase('over');
    const w = this.w;
    this.writeBack(result);
    let report = null;
    if (result === 'win' || result === 'capture') {
      audio.jingle('win');
      report = this.giveRewards();
      if (this.view) for (let i = 0; i < this.team.length; i++) this.view.anim(i, 'joy');
    }
    if (result === 'win') bigWord('勝利！');
    else if (result === 'draw') bigWord('引き分け');
    if (result !== 'flee') this.recordContrib();
    await wait(result === 'win' || result === 'draw' ? 1100 : 350);
    if (report) await this.showReport(report);
    save();
    this.onEnd && this.onEnd(result, this);
  }
  grantExp(f) {
    const k = f.isBoss ? 'boss' : this.kind === 'arena' ? 'arena' : 'wild';
    this.expPool = (this.expPool || 0) + expYield(f.level, k);
    this.moneyPool = (this.moneyPool || 0) + moneyYield(f.level, k);
    this.dropPool = [...(this.dropPool || []), ...rollDrops(f.sp, { kind: this.kind === 'arena' ? 'arena' : f.isBoss ? 'boss' : 'wild', worldNo: this.w.worldNo || 0, isBoss: f.isBoss })];
  }
  /** けいけんちとお金：手持ちのみんなが同じだけもらう */
  giveRewards() {
    if (this._rewarded !== undefined) return this._rewarded;
    const exp = this.expPool || 0, money = this.moneyPool || 0;
    if (!exp && !money) { this._rewarded = null; return null; }
    const out = { exp, money, ups: [], drops: this.dropPool || [] };
    addMoney(money);
    for (const d of out.drops) addItem(d, 1);
    for (const t of this.team) {
      if (!S.monsters[t.mon.id]) continue;
      const r = addExp(t.mon, exp);
      if (r.levels > 0) out.ups.push({ mon: t.mon, ...r });
    }
    this.w.refreshPartnerHud && this.w.refreshPartnerHud();
    this._rewarded = out;
    return out;
  }
  async showReport(r) {
    const w = this.w;
    audio.sfx('coin');
    w.hud.toast(`けいけんち +${r.exp}（みんな）　お金 +${r.money}`, 2.2);
    if (r.drops.length) setTimeout(() => w.hud.hint('拾った：' + r.drops.map((d) => DB.items[d].name).join('、'), 2.5), 900);
    for (const u of r.ups) {
      await wait(800);
      audio.sfx('levelup');
      bigWord(`${monName(u.mon)} Lv.${u.mon.stats.level}！`);
      for (const sid of u.learned) { await wait(900); w.hud.toast(`${monName(u.mon)}は「${DB.skills[sid].name}」を覚えた！`, 2.2); }
    }
    await wait(400);
  }

  // ---------------------------------------------------------------- 前の形の場面のための口（世界のカメラ・柵など）
  allySp() { return 0; }
  fenceFor() { return false; }
  fence() { /* */ }
  cameraFocus() { return this.w.player.pos; }
  cameraDist() { return 8; }
  refreshSkills() { /* */ }
  updateHud() { /* */ }
  capturable(f) { return !!f && f.defeated; }

  destroy() {
    this.over = true;
    if (this.view) { this.view.dispose(); this.view = null; }
  }
}
