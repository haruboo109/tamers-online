// 対戦（版7.2〜）：毎ラウンド、おたがいに「ラウンドHP 1000」で同じ攻撃（スキルチェック）をよける。
//   よけ終わった残りの割合 × 自分のチームの素のアタック（ヒーラーをのぞく手持ちの合計）＝ 相手のチームのHPへのダメージ。
//   ヒーラーは自分のチームを回復（同じ割合をかける）。タンクは受けるダメージをへらす（1体 −15%、上限40%）。
//   ラウンドHPは毎ラウンド1000にもどる。ゲームのHP（チームのHP）が先に0になったほうの負け。
//   決まったラウンド（duel.pvpRounds）で決着しなければ、チームのHPの割合が多いほうの勝ち。
//   攻撃の形は、両方のチームの魔獣の技から交代で選ぶ（部屋の合言葉とラウンドの番号から決まるので、両方の画面で同じになる）。
//   人との試合は src/net/pvp.js の DuelLink で「よけ終わった割合」だけを送り合い、ダメージは両方の画面で同じ式で計算する。
//   旅の魔獣使い（AI）は、腕前（skill）から当たった数を決める。
import { Battle } from './battle.js';
import { DB, roleOf } from './data.js';
import { calcStats, elementMult, tankCut } from './balance.js';
import { patternForSkill, PATTERNS, DodgeField } from './patterns.js';
import { monName } from './monster.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { clamp, rng } from '../core/util.js';
import { hashStr } from './online.js';

const r3 = (v) => Math.round(v * 1000) / 1000;

export class PvpBattle extends Battle {
  /** opt：{ foe（{ name, skill, ... }）, foeTeam（魔獣の配列。レベル50の写し）, link（DuelLink。AIなら null）, onEnd } */
  constructor(w, opt) {
    super(w, { ...opt, kind: 'pvp', canCapture: false, canFlee: true, enemies: [] });
    const D = DB.bal.duel;
    this.link = opt.link || null;
    this.foeInfo = opt.foe || { name: '相手' };
    this.host = this.link ? !!this.link.host : true;
    this.seedKey = 'pvp:' + (this.link ? this.link.code : Math.floor(Math.random() * 1e9));
    this.maxRounds = D.pvpRounds || 12;
    this.roundMax = D.roundHp || 1000;
    // 相手のチーム（自分のチームと同じ式）
    this.foeT = (opt.foeTeam || []).slice(0, DB.bal.partyMax || 3).map((m) => {
      const sp = DB.species[m.species], st = calcStats(m);
      return { mon: m, sp, role: roleOf(sp), atk: st.atk, maxHp: st.hp, name: monName(m) };
    });
    this.foeMax = this.foeT.reduce((a, t) => a + t.maxHp, 0) || 1;
    this.foeHp = this.foeMax;
    this.foeTanks = this.foeT.filter((t) => t.role === 'tank').length;
    // 素のアタック・回復・属性の倍率（試合のあいだ変わらない）
    const atkOf = (T) => T.filter((t) => t.role !== 'healer').reduce((a, t) => a + t.atk, 0);
    const healOf = (T) => T.filter((t) => t.role === 'healer').reduce((a, t) => a + t.atk, 0) * D.healK * (D.pvpHealK ?? 1);
    const elemK = (A, B) => {
      let s = 0, wt = 0;
      for (const a of A) {
        if (a.role === 'healer') continue;
        let k = 0;
        for (const d of B) k += elementMult(a.sp.element, d.sp.element);
        s += a.atk * (k / Math.max(1, B.length)); wt += a.atk;
      }
      return wt ? s / wt : 1;
    };
    this.myBase = atkOf(this.team); this.foeBase = atkOf(this.foeT);
    this.myHealBase = healOf(this.team); this.foeHealBase = healOf(this.foeT);
    this.myElK = elemK(this.team, this.foeT); this.foeElK = elemK(this.foeT, this.team);
    this.shownFoe = 0;
    this.cur = this.dispFoe(0);
    this.rhp = this.roundMax;
  }

  /** 上の段に出す相手の魔獣（HPの棒は相手のチームのHP） */
  dispFoe(i) {
    const b = this, t = this.foeT[i] || this.foeT[0];
    if (!t) return null;
    return { mon: t.mon, sp: t.sp, level: t.mon.stats.level, isBoss: false, title: '', owner: this.foeInfo.name, get hp() { return b.foeHp; }, get maxHp() { return b.foeMax; }, hpRatio() { return clamp(b.foeHp / b.foeMax); }, alive: true };
  }
  showFoeMon(i) {
    if (this.shownFoe === i || !this.foeT[i]) return;
    this.shownFoe = i;
    this.cur = this.dispFoe(i);
    this.view.setEnemy(this.cur);
  }

  async start() {
    await super.start();
    if (!this.view) return;
    this.view.setRoundHp(null);
    this.view.setEnemyHp(this.foeHp, this.foeMax, true);
  }
  introFoe() {
    this.view.setMsg(`${this.foeInfo.name}との対戦！ ${this.maxRounds}ラウンドのうちに、相手のHPを0にしよう`);
    this.view.setTurn('wait');
    this.setPhase('intro');
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, mv, busy) {
    super.update(dt, mv, busy);
    if (!this.view || this.over) return;
    const L = this.link;
    if (L) {
      L.tick(dt, this.round);
      if (L.endMsg) { const m = L.endMsg; L.endMsg = null; this.onLinkEnd(m); return; }
      if (L.silentFor() > 12000) { this.w.hud.toast('相手との通信が切れました（あなたの勝ち）', 2.6); this.forfeit = true; this.end('win'); return; }
    }
    const P = this.phase;
    if (P.name === 'player' && !busy && !this.paused) {
      this.autoT -= dt;
      const sec = Math.ceil(this.autoT);
      if (sec !== this._autoSec) { this._autoSec = sec; this.view.setMsg(`よけきった！ 残り${Math.round(this.myRatio * 100)}%の力で「こうげき」！（あと${Math.max(0, sec)}秒）`, 'player'); }
      if (this.autoT <= 0) this.attack();
    }
    if (P.name === 'sync') {
      const v = L ? L.foeRatio(this.round) : this.aiNow;
      if (v != null) this.resolve(v);
      else if (P.t > 25) this.resolve(0);      // 相手がずっと止まっている
    }
  }

  // ---------------------------------------------------------------- ラウンドの始め：攻撃の形を選ぶ
  skillsOf(t) {
    const ids = [t.sp.skills[0], ...(t.mon.stats.equip || [])].filter((id) => id && DB.skills[id] && !/^basic/.test(id));
    const u = [...new Set(ids)];
    return u.length ? u : ['basic1'];
  }
  beginEnemyTurn() {
    if (this.over) return;
    this.round++; this.stat.rounds++;
    this.view.setRound(this.round, `/ ${this.maxRounds}`);
    const rnd = (this.roundRnd = rng(hashStr(this.seedKey + ':' + this.round)));
    const sides = this.host ? [this.team, this.foeT] : [this.foeT, this.team];
    const T = sides[(this.round - 1) % 2].length ? sides[(this.round - 1) % 2] : sides[this.round % 2];
    const idx = Math.floor((this.round - 1) / 2) % T.length;
    const t = T[idx], mine = T === this.team;
    const ids = this.skillsOf(t);
    const id = ids[Math.floor(rnd() * ids.length)];
    const sk = DB.skills[id] || DB.skills.basic1;
    this.spec = this.pvpSpec(t, sk, rnd);
    if (mine) {
      this.view.anim(idx, sk.anim || 'attack1');
      this.view.setMsg(`あなたの ${t.name}の「${sk.name}」！ おたがいに よけよう`, 'player');
    } else {
      this.showFoeMon(idx);
      this.view.anim('enemy', sk.anim || 'attack1');
      this.view.setMsg(`${this.foeInfo.name}の ${t.name}の「${sk.name}」！ おたがいに よけよう`, 'enemy');
    }
    this.view.setTurn('enemy');
    this.rhp = this.roundMax;
    this.view.setRoundHp(this.rhp, this.roundMax);
    audio.sfx('growl', { pitch: t.sp.cry });
    this.setPhase('announce');
  }
  /** 攻撃の形（ラウンドが進むほど速く・多く。7ラウンド目からは2つ重なる） */
  pvpSpec(t, sk, rnd) {
    let kind = patternForSkill(sk);
    if (kind === 'guard') kind = 'spiral';
    const el = sk.element && sk.element !== 'none' ? sk.element : (t.sp.element || 'none');
    const pw = clamp(Math.sqrt((sk.power || 50) / 55), 0.8, 1.35);
    const k = 1.02 + 0.025 * Math.min(12, this.round);
    if (this.round >= 7) {
      const others = this.skillsOf(t).map((s) => patternForSkill(DB.skills[s])).filter((p) => p !== kind && PATTERNS[p] && p !== 'guard');
      const pool = others.length ? others : ['spiral', 'rain', 'aimed'].filter((p) => p !== kind);
      kind = `${kind}+${pool[Math.floor(rnd() * pool.length)]}`;
    }
    return { kind, el, pw, homing: !!sk.homing, diff: { spd: k, cnt: k + 0.08 }, name: sk.name };
  }
  beginDodge() {
    const D = DB.bal.duel;
    this.field = new DodgeField({ speed: D.soulSpeed, r: D.soulR, iframe: D.iframe, rnd: this.roundRnd, onHit: (b) => this.onHit(b) });
    this.field.start(this.spec);
    this.setPhase('dodge');
  }
  /** 当たり：ラウンドHPがへる（チームのHPは、ラウンドの終わりにまとめて） */
  onHit(b) {
    const dmg = Math.max(1, Math.round((DB.bal.duel.pvpHit || 130) * (b.pw || 1)));
    this.stat.hits++;
    this.hurt(dmg);
    this.view.hitBox();
    audio.sfx('hit');
    this.view.anim(Math.floor(Math.random() * this.team.length), 'hit');
    this.hitEffects(b, dmg, false);
  }
  hurt(dmg, label = '') {
    this.rhp = Math.max(0, this.rhp - dmg);
    this.view.setRoundHp(this.rhp, this.roundMax);
    this.view.num('box', (label ? label + ' ' : '') + '-' + Math.round(dmg), 'hurt');
  }

  // ---------------------------------------------------------------- よけ終わった → こうげき（自動でも出る）
  beginPlayerTurn() {
    input.pressed('attack'); input.pressed('interact');
    this.myRatio = r3(clamp(this.rhp / this.roundMax));
    this.autoT = 5; this._autoSec = null;
    this.setPhase('player');
    this.view.setTurn('player');
  }
  attack() {
    if (this.over || this.phase.name !== 'player' || this.paused) return;
    audio.sfx('select');
    this.view.setTurn('wait');
    if (this.link) { this.link.sendRatio(this.round, this.myRatio); this.view.setMsg('相手を待っています…'); }
    else this.aiNow = this.aiRatio();
    this.setPhase('sync');
  }
  /** 旅の魔獣使い：腕前から、このラウンドで当たった数を決める */
  aiRatio() {
    const D = DB.bal.duel, sk = clamp(this.foeInfo.skill ?? 0.5, 0.2, 0.95), sp = this.spec || { diff: {}, kind: '', pw: 1 };
    const mean = (1.25 - sk) * 2.1 * (sp.diff.cnt || 1) * (String(sp.kind).includes('+') ? 1.4 : 1);
    let hits = 0;
    for (let i = 0; i < 8; i++) if (Math.random() < mean / 8) hits++;
    return r3(clamp(1 - hits * (D.pvpHit || 130) * (sp.pw || 1) / this.roundMax));
  }

  // ---------------------------------------------------------------- おたがいの割合がそろった → ダメージ
  resolve(v) {
    const D = DB.bal.duel, K = D.pvpAtkK || 1;
    const mine = this.myRatio, theirs = r3(clamp(v));
    const myDmg = Math.round(this.myBase * K * mine * this.myElK * (1 - tankCut(this.foeTanks)));
    const foeDmg = Math.round(this.foeBase * K * theirs * this.foeElK * (1 - tankCut(this.nTanks)));
    const myHeal = Math.round(this.myHealBase * mine), foeHeal = Math.round(this.foeHealBase * theirs);
    this.res = { myDmg, foeDmg, myHeal, foeHeal, mine, theirs };
    this.view.setRoundHp(this.rhp, this.roundMax, theirs);
    this.view.setMsg(`ラウンドHP　あなた ${Math.round(mine * 100)}%　相手 ${Math.round(theirs * 100)}%`, 'player');
    // 見せる順：こっちのこうげき（手持ちの子が順に）→ 相手のこうげき → 回復
    const acts = [];
    const atk = this.team.map((t, i) => ({ t, i })).filter((x) => x.t.role !== 'healer');
    const sumA = atk.reduce((a, x) => a + x.t.atk, 0) || 1;
    let at = 0.5, left = myDmg;
    atk.forEach((x, k) => {
      const d = k === atk.length - 1 ? left : Math.round(myDmg * x.t.atk / sumA);
      left -= d;
      acts.push({ at, kind: 'hit', i: x.i, t: x.t, dmg: d });
      at += 0.38;
    });
    at += 0.3;
    acts.push({ at, kind: 'foe', dmg: foeDmg });
    at += 0.75;
    if (myHeal > 0) acts.push({ at, kind: 'heal', n: myHeal });
    if (foeHeal > 0) acts.push({ at, kind: 'foeHeal', n: foeHeal });
    this.acts = acts;
    this.showFoe = this.foeHp; this.showTeam = this.teamHp;
    this.setPhase('attack');
  }
  tickAttack() {
    const P = this.phase;
    for (const a of this.acts) {
      if (a.done || P.t < a.at) continue;
      a.done = true;
      this.playAct(a);
    }
    const last = this.acts.length ? this.acts[this.acts.length - 1].at : 0;
    if (P.t > last + 1.0) this.finishRound();
  }
  /** 見せるだけ（HPの本当の計算は finishRound でまとめて） */
  playAct(a) {
    const V = this.view;
    if (a.kind === 'hit') {
      const ids = this.skillsOf(a.t), sk = DB.skills[ids[0]] || DB.skills.basic1;
      V.anim(a.i, sk.anim || 'attack1');
      V.shot(a.i, a.t.sp.element, () => {
        if (!this.view) return;
        this.showFoe = Math.max(0, this.showFoe - a.dmg);
        V.flash('enemy', 0xffffff, 0.8);
        V.anim('enemy', 'hit');
        V.num('enemy', a.dmg.toLocaleString(), this.myElK > 1.05 ? 'good' : this.myElK < 0.95 ? 'bad' : 'dmg');
        V.setEnemyHp(this.showFoe, this.foeMax);
        audio.sfx('hit');
      }, this.res.mine >= 0.999);
    } else if (a.kind === 'foe') {
      if (a.dmg <= 0) { V.num('enemy', 'ミス！', 'word'); return; }
      const ft = this.foeT.find((t) => t.role !== 'healer') || this.foeT[0];
      V.anim('enemy', 'attack1');
      const to = Math.floor(Math.random() * Math.max(1, this.team.length));
      V.shotTo('enemy', to, ft ? ft.sp.element : 'none', () => {
        if (!this.view) return;
        this.showTeam = Math.max(0, this.showTeam - a.dmg);
        V.num('team', '-' + a.dmg.toLocaleString(), 'hurt');
        V.setTeamHp(this.showTeam, this.teamMax);
        V.anim(to, 'hit');
        audio.sfx('hit');
      }, this.res.theirs >= 0.999);
    } else if (a.kind === 'heal') {
      const hi = this.team.findIndex((t) => t.role === 'healer');
      if (hi >= 0) V.anim(hi, 'skill');
      V.num('team', '+' + a.n, 'heal');
      audio.sfx('heal');
    } else if (a.kind === 'foeHeal') {
      V.num('enemy', '+' + a.n, 'heal');
    }
  }
  finishRound() {
    const r = this.res;
    let foeHp = this.foeHp - r.myDmg, myHp = this.teamHp - r.foeDmg;
    if (foeHp > 0) foeHp = Math.min(this.foeMax, foeHp + r.foeHeal);
    if (myHp > 0) myHp = Math.min(this.teamMax, myHp + r.myHeal);
    this.foeHp = Math.max(0, foeHp); this.teamHp = Math.max(0, myHp);
    this.stat.dmg += r.myDmg; this.stat.heal += r.myHeal; this.stat.taken += r.foeDmg;
    this.view.setEnemyHp(this.foeHp, this.foeMax);
    this.view.setTeamHp(this.teamHp, this.teamMax);
    let res = null;
    if (this.teamHp <= 0 || this.foeHp <= 0) {
      if (this.teamHp <= 0 && this.foeHp <= 0) res = r.mine > r.theirs ? 'win' : r.mine < r.theirs ? 'lose' : 'draw';
      else res = this.foeHp <= 0 ? 'win' : 'lose';
    } else if (this.round >= this.maxRounds) {
      const a = r3(this.teamRatio()), e = r3(this.foeHp / this.foeMax);
      res = Math.abs(a - e) < 0.005 ? 'draw' : a > e ? 'win' : 'lose';
      this.w.hud.toast(`${this.maxRounds}ラウンド終了！ のこりHP ${Math.round(a * 100)}% 対 ${Math.round(e * 100)}%`, 2.8);
    }
    if (res) {
      this.view.setRoundHp(null);
      this.view.setTurn('wait');
      if (res === 'win') { this.view.setMsg(`${this.foeInfo.name}のチームのHPが0になった！`, 'win'); this.view.enemyDown(); }
      else if (res === 'lose') { this.view.setMsg('チームのHPがなくなった…', 'lose'); for (let i = 0; i < this.team.length; i++) this.view.anim(i, 'down', null); }
      this.end(res);
      return;
    }
    this.beginEnemyTurn();
  }

  // ---------------------------------------------------------------- あきらめる・相手から
  async giveUp() {
    if (this.over || this._giving) return;
    this._giving = true;
    const r = await this.w.hud.talk([{ who: '', text: 'あきらめる？（負けになります）', choices: ['あきらめる', 'つづける'] }]);
    this._giving = false;
    if (r === 0 && !this.over) { this.surrendered = true; this.link && this.link.surrender(); this.end('lose'); }
  }
  onLinkEnd(m) {
    if (this.over) return;
    this.forfeit = true;
    this.w.hud.toast(m.t === 'bye' ? '相手が部屋を出ました（あなたの勝ち）' : '相手が降参した！', 2.4);
    this.end('win');
  }
  writeBack() { /* 試合用の写し：体力はもどさない */ }
}
