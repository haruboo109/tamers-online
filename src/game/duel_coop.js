// マルチボス・レイド（版7.2〜）：みんなで同じ攻撃（スキルチェック）をよける。
//   ・ラウンドごとに、ボスの攻撃を全員でよける（自分は箱の中で灯を動かす。仲間の魔獣使いは腕前から当たった数を決める）
//   ・よけきって HP が残っている人だけが攻撃できる（自分は「こうげき」。仲間は自動）
//   ・HP が0になった人は、マルチボスでもレイドでも もどらない（版7.5：そのあとは観戦。noRevive）。
//     opt.noRevive:false のときだけ、前のように つぎの1ラウンドは休み、そのあと HP30% でもどる（duel.reviveHp）
//   ・全員が同時にたおれる、または duel.coopRounds（15）ラウンドで倒せなければ負け。倒したら参加した全員の勝ち
//   ・ボスの体力は「参加者みんなの1ラウンドの攻撃 × duel.coopTarget」（レイドは pool で決めて渡す）
//   仲間（crew）は場面の team の記録をそのまま使う（{ name, mon, role, real }）。戦いの仲間の様子は crew.f に入れる。
import { Battle, ELCOL } from './battle.js';
import { DB, ROLE3 } from './data.js';
import { calcStats, elementMult, hitDamage, healAmount } from './balance.js';
import { S } from './state.js';
import { audio } from '../core/audio.js';
import { clamp } from '../core/util.js';

/** 仲間の魔獣使い1人を「手持ち3体ぶん」として見る倍率 */
const AI_K = { attacker: { hp: 2.6, dmg: 2.4, cut: 0 }, tank: { hp: 3.4, dmg: 1.6, cut: 0.3 }, healer: { hp: 2.8, dmg: 0.8, cut: 0, heal: 1.5 } };
export const coopRole = (r) => (r === 'tank' ? 'tank' : r === 'healer' ? 'healer' : 'attacker');
/**
 * 仲間の魔獣使い（AI）が1ラウンドで当たる数の平均。skill（0〜1）は腕前、spec は相手の攻撃の形（diff.cnt・重なり '+'）。
 * 自動でよけるボット（tools/dodgetest.js）の測り方に合わせてある：腕前0.6で、強いボスの攻撃に1.5回くらい
 */
export function aiHitsMean(skill, spec) {
  const sp = spec || { diff: { cnt: 1 }, kind: '' };
  return Math.max(0.05, (1.2 - skill) * 1.3 * ((sp.diff && sp.diff.cnt) || 1) * (String(sp.kind).includes('+') ? 1.3 : 1));
}

export class CoopBattle extends Battle {
  /**
   * opt：{ boss: { actor, mon }, crew: [{ name, mon, role, real, skill? }], rounds, target, pool（レイド：体力を決めて渡す）, bgm, onEnd }
   */
  constructor(w, opt) {
    super(w, { ...opt, kind: 'boss', coop: true, multi: true, canCapture: false, canFlee: true, enemies: [{ actor: opt.boss.actor, mon: opt.boss.mon }] });
    const D = DB.bal.duel;
    this.coopDuel = true;
    this.maxRounds = opt.rounds || D.coopRounds || 15;
    this.parts = (opt.crew || []).map((c, i) => this.makePart(c, i));
    const f = this.cur;
    f.atk *= D.coopAtk || 1;
    if (opt.pool) f.maxHp = f.hp = Math.round(opt.pool);
    else {
      // 版7.5：マルチボスの体力も duel.foeK 倍（攻撃力は Foe で foeK 倍になっている）
      const ai = this.parts.reduce((a, p) => a + p.dmg, 0);
      f.maxHp = f.hp = Math.max(100, Math.round((this.myRoundDmg() + ai) * (opt.target || D.coopTarget || 8) * (D.foeK || 1)));
    }
    this.meDown = false; this.meRest = 0; this.everDown = false;
    // 版7.5：マルチボスもレイドも、一度HPがなくなったら もどらない（観戦）
    this.noRevive = opt.noRevive ?? true;
    // もどれないかわりに、HP満タンで始まる（弱ったまま来ても、1ラウンド目から観戦にならないように）
    if (this.noRevive) this.teamHp = this.teamMax;
  }
  /** たおれた人の札（もどらない：観戦・たおれた／もどる：休み） */
  downTag(me) { return this.noRevive ? (me ? '観戦' : 'たおれた') : '休み'; }
  makePart(c, i) {
    const st = calcStats(c.mon), sp = DB.species[c.mon.species];
    const role = coopRole(c.role), K = AI_K[role], D = DB.bal.duel;
    const max = Math.round(st.hp * K.hp);
    const p = {
      i, name: c.name, mon: c.mon, sp, role, real: !!c.real, crew: c, max, hp: max, atk: st.atk,
      dmg: st.atk * D.atkK * K.dmg, cut: K.cut, heal: K.heal ? healAmount(st.atk) * K.heal : 0,
      skill: c.skill ?? (0.45 + Math.random() * 0.35), down: false, restUntil: 0, dealt: 0,
      get alive() { return !this.down; },
    };
    c.f = p;
    return p;
  }
  /** 自分のチームの1ラウンドのだいたいの攻撃（ボスの体力を決めるのに使う） */
  myRoundDmg() { return this.team.filter((t) => t.role !== 'healer').reduce((a, t) => a + t.atk * DB.bal.duel.atkK, 0) || this.team.reduce((a, t) => a + t.atk * DB.bal.duel.atkK * 0.5, 0); }

  async start() {
    await super.start();
    this.refreshSide();
  }
  refreshSide() {
    if (!this.view) return;
    const list = [{ name: S.player.name || 'あなた', hp: this.meDown ? 0 : this.teamRatio(), me: true, down: this.meDown, tag: this.meDown ? this.downTag(true) : '' }];
    for (const p of this.parts) list.push({ name: p.name, hp: p.down ? 0 : p.hp / p.max, down: p.down, tag: p.down ? this.downTag(false) : (ROLE3[p.role] || {}).name || '' });
    if (this.sideExtra) list.push(...this.sideExtra);          // レイド：観客席の人たち
    this.view.setSide(list, this.sideTitle || 'なかま');
  }

  update(dt, mv, busy) {
    super.update(dt, mv, busy);
    if (!this.view || this.over || busy || this.paused) return;
    const P = this.phase;
    if (P.name === 'rest' && P.t > 2.4) this.afterDodge();
    else if (P.name === 'downed' && P.t > 1.6) this.afterDodge();
  }

  // ---------------------------------------------------------------- ラウンドの始め
  beginEnemyTurn() {
    const f = this.cur;
    if (this.over) return;
    if (!f || !f.alive) { this.next(); return; }
    if (this.round >= this.maxRounds) { this.timeUp(); return; }
    this.round++; this.stat.rounds++;
    this.view.setRound(this.round, `/ ${this.maxRounds}`);
    const D = DB.bal.duel;
    // 休みが終わった人は HP30% でもどる（レイドだけ。マルチボスは もどらない）
    if (!this.noRevive) for (const p of this.parts) if (p.down && p.restUntil < this.round) { p.down = false; p.hp = Math.round(p.max * D.reviveHp); this.view.num('box', `${p.name}がもどった！`, 'word'); }
    if (this.meDown && !this.noRevive && this.meRest < this.round) {
      this.meDown = false;
      this.teamHp = Math.round(this.teamMax * D.reviveHp);
      this.view.setTeamHp(this.teamHp, this.teamMax);
      this.view.num('team', 'HP30%でもどった！', 'heal');
      for (let i = 0; i < this.team.length; i++) this.view.anim(i, 'idle');
      this.stat.revives++;
    }
    this.refreshSide();
    const id = this.pickSkill(f);
    const sk = DB.skills[id] || DB.skills.basic1;
    this.spec = this.makeSpec(f, sk);
    if (this.w.coopSpec) this.w.coopSpec(this.spec, this);
    this.view.setMsg(`${f.sp.name}の「${sk.name}」！${this.meDown ? (this.noRevive ? '（あなたは観戦中）' : '（あなたは休み）') : ''}`, 'enemy');
    this.view.anim('enemy', sk.anim || 'attack1');
    this.view.setTurn('enemy');
    audio.sfx('growl', { pitch: f.sp.cry });
    this.setPhase(this.meDown ? 'rest' : 'announce');
  }
  /** 自分のHPが0になった：マルチボスはこのあと観戦（もどらない）。レイドはつぎのラウンドは休み */
  teamDown() {
    this.teamHp = 0;
    this.view.setTeamHp(0, this.teamMax);
    this.meDown = true; this.everDown = true; this.meRest = this.noRevive ? Infinity : this.round + 1;
    this.dots = [];
    if (this.noRevive) this.soulHidden = true;      // 観戦のあいだは箱の灯を出さない
    for (let i = 0; i < this.team.length; i++) this.view.anim(i, 'down', null);
    this.view.setMsg(this.noRevive ? 'チームのHPがなくなった…（ここからは観戦。仲間を応援しよう）' : 'チームのHPがなくなった…（つぎのラウンドは休んで、そのあとHP30%でもどる）', 'lose');
    this.view.setTurn('wait');
    this.setPhase('downed');
  }
  beginPlayerTurn() { this.afterDodge(); }
  /** よけ終わった（または休み）→ 仲間の当たりを決める → 攻撃 */
  afterDodge() {
    if (this.over) return;
    this.simulateAis();
    this.refreshSide();
    // レイドは舞台のふちの人たち（coopCrowd）がまだ戦っているので、まわりがみんなたおれても観戦をつづける
    if (this.meDown && this.parts.every((p) => p.down) && !this.w.coopCrowd) {
      this.view.setMsg('みんな たおれてしまった…', 'lose');
      this.view.setTurn('wait');
      this.setPhase('lose');
      return;
    }
    if (!this.meDown) { super.beginPlayerTurn(); return; }
    // 自分は休み：仲間だけで攻撃
    this.acts = []; this.attackTarget = this.cur; this.uniqRound = false;
    this.addAiActs(0.3);
    this.view.setTurn('wait');
    this.setPhase('attack');
  }
  /** 仲間の魔獣使い：腕前（skill）から、このラウンドで当たった数を決める */
  simulateAis() {
    const f = this.cur, sp = this.spec || { diff: { cnt: 1 }, kind: '', pw: 1, el: 'none' };
    for (const p of this.parts) {
      if (p.down) continue;
      const mean = aiHitsMean(p.skill, sp);
      let hits = 0;
      for (let i = 0; i < 8; i++) if (Math.random() < mean / 8) hits++;
      if (!hits) continue;
      const per = hitDamage(f.atk, sp.pw || 1, p.cut) * elementMult(sp.el || 'none', p.sp.element);
      p.hp = Math.max(0, p.hp - Math.round(per * hits));
      if (p.hp <= 0) {
        p.down = true; p.restUntil = this.noRevive ? Infinity : this.round + 1;
        this.view.num('box', `${p.name}がたおれた…`, 'word');
        this.w.onAiAllyDown && this.w.onAiAllyDown(this, p);
      }
    }
  }

  // ---------------------------------------------------------------- 攻撃（自分のあとに仲間）
  attack() {
    if (this.over || this.phase.name !== 'player' || this.paused) return;
    super.attack();
    const last = this.acts.length ? this.acts[this.acts.length - 1].at : 0;
    this.addAiActs(last + 0.45);
  }
  addAiActs(t0) {
    let at = t0;
    for (const p of this.parts) {
      if (p.down) continue;
      this.acts.push({ ai: p, at, done: false });
      at += 0.28;
    }
    // レイド：舞台のふちの参加者（場面の coopCrowd がまとめて攻撃する）
    if (this.w.coopCrowd) this.acts.push({ crowd: true, at: at + 0.1, done: false });
  }
  tickAttack() {
    const P = this.phase, f = this.attackTarget;
    for (const a of this.acts) {
      if (a.done || P.t < a.at) continue;
      a.done = true;
      if (!f.alive || f.hp <= 0) continue;
      if (a.crowd) this.w.coopCrowd(this, f);
      else if (a.ai) this.doAi(a.ai, f);
      else if (a.heal) this.doHeal(a);
      else this.doStrike(a, f);
    }
    const last = this.acts.length ? this.acts[this.acts.length - 1].at : 0;
    if (P.t > last + 0.85) {
      if (f.hp <= 0 && f.alive) this.foeDown(f);
      else if (this.round >= this.maxRounds) this.timeUp();
      else this.beginEnemyTurn();
    }
  }
  doAi(p, f) {
    const V = this.view;
    if (p.role === 'healer') {
      // いちばん弱っている人を回復（自分のチームもふくむ）
      let tgt = null, low = 0.98;
      if (!this.meDown && this.teamRatio() < low) { low = this.teamRatio(); tgt = 'me'; }
      for (const q of this.parts) if (!q.down && q.hp / q.max < low) { low = q.hp / q.max; tgt = q; }
      if (tgt === 'me') {
        const n = Math.round(Math.min(p.heal, this.teamMax - this.teamHp));
        this.teamHp += n;
        V.setTeamHp(this.teamHp, this.teamMax);
        V.num('team', `+${n}（${p.name}）`, 'heal');
        audio.sfx('heal');
      } else if (tgt) tgt.hp = Math.min(tgt.max, tgt.hp + p.heal);
    }
    let mult = elementMult(p.sp.element, f.sp.element);
    if (this.w.elemBoost) mult *= this.w.elemBoost(p.sp.element) || 1;
    const dmg = Math.max(1, Math.round(p.dmg * mult * (0.85 + Math.random() * 0.3)));
    f.hp = Math.max(0, f.hp - dmg);
    p.dealt += dmg;
    this.onAiDealt && this.onAiDealt(dmg, p, f);
    V.burst(V.centerOf('enemy'), ELCOL[p.sp.element] || 0xffffff, 8, 2);
    V.flash('enemy', 0xffffff, 0.5);
    V.num('enemy', `${p.name} ${dmg.toLocaleString()}`, mult > 1 ? 'good' : mult < 1 ? 'bad' : 'dmg');
    V.setEnemyHp(f.hp, f.maxHp);
    audio.sfx('hit');
    this.refreshSide();
  }
  timeUp() {
    this.timedOut = true;
    this.view.setMsg(`${this.maxRounds}ラウンドのうちに倒せなかった…`, 'lose');
    this.view.setTurn('wait');
    this.setPhase('lose');
  }
  /** あきらめる：マルチボスは負けになる */
  async giveUp() {
    if (this.over || this._giving) return;
    this._giving = true; this.paused = true;
    const r = await this.w.hud.talk([{ who: '', text: 'あきらめて、戦いをやめる？（負けになります）', choices: ['あきらめる', 'つづける'] }]);
    this.paused = false; this._giving = false;
    if (r === 0 && !this.over) this.end('lose');
  }
  /** 参加者の与えたダメージ（レイドの貢献・抽選に使う） */
  dealtBy() { return [{ me: true, name: S.player.name, dmg: this.stat.dmg }, ...this.parts.map((p) => ({ name: p.name, dmg: p.dealt, real: p.real }))]; }
  /** 自分の割合（0〜1） */
  myShare() { const all = this.dealtBy().reduce((a, x) => a + x.dmg, 0); return all > 0 ? clamp(this.stat.dmg / all) : 0; }
}
