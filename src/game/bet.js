// 賭け（段階G）：闘技場の観戦席で約3分ごとに始まる、NPCどうしの試合。ゲーム内のお金だけ（現金化・課金・外部との交換は一切なし）
//   ・試合は時計で決まる（3分ごと・40秒で決着）。だれが見ていても同じ結果になる（seed）
//   ・倍率：勝つ見込み p ＝ 1÷(1＋10^(差÷400)) ＋ 属性の相性（±5%）＋ 直近5戦の調子（±5%）。倍率 ＝ 0.92÷p（1.1〜10倍）
//   ・上限：1回に「持っているお金の10%」か5,000Gの少ないほう。1日20,000Gまで。負けが3回続くと「少し休みませんか」
//   ・払いもどしは自動（闘技場にいなくても、試合が終われば受け取れる）
import { DB } from './data.js';
import { S, addMoney, save, bossBeaten } from './state.js';
import { elementMult } from './balance.js';
import { winChance, aiPerson, hashStr, dayKey } from './online.js';
import { rng } from '../core/util.js';

export const BET = { slot: 180e3, play: 40e3, edge: 0.92, min: 1.1, max: 10, pct: 0.1, cap: 5000, day: 20000, least: 10, fighters: 24 };
export const betOpen = () => bossBeaten(2);

// ---------------------------------------------------------------- 選手（NPCの魔獣使い24人。それぞれの相棒は決まっている）
const POOL = () => Object.values(DB.species).filter((s) => s.no && s.kind !== 'boss' && s.kind !== 'gacha' && s.kind !== 'raid' && s.kind !== 'multi' && !s.fusionOnly && (s.world || 1) <= 8).map((s) => s.id).sort();
let fighters = null;
export function betFighters() {
  if (fighters) return fighters;
  const pool = POOL();
  fighters = [];
  for (let i = 0; i < BET.fighters; i++) {
    const P = aiPerson(hashStr('bet:' + i));
    const r = P.r;
    const sp = pool[Math.floor(r() * pool.length)];
    fighters.push({ i, name: P.name, title: P.title, look: { hair: P.hair, hairColor: P.hairColor, clothColor: P.clothColor }, rate: Math.round(1320 + r() * 480), sp, level: 30 + Math.floor(r() * 26) });
  }
  return fighters;
}

// ---------------------------------------------------------------- 試合
export const slotOf = (t = Date.now()) => Math.floor(t / BET.slot);
export const startOf = (n) => n * BET.slot;
/** 選手 i の直近5戦の勝ち数（0〜5） */
function form(i, n) {
  const F = betFighters()[i];
  const r = rng(hashStr(`form:${i}:${Math.floor(n / 3)}`));
  const p = winChance(F.rate, 1560);
  let w = 0; for (let k = 0; k < 5; k++) if (r() < p) w++;
  return w;
}
/** n 番目の試合（同じ n ならいつでも同じ） */
export function betMatch(n) {
  const F = betFighters();
  const r = rng(hashStr('betm:' + n));
  const ai = Math.floor(r() * F.length);
  let bi = Math.floor(r() * F.length); if (bi === ai) bi = (bi + 1 + Math.floor(r() * (F.length - 1))) % F.length;
  const A = F[ai], B = F[bi];
  const ea = DB.species[A.sp].element, eb = DB.species[B.sp].element;
  const elem = (elementMult(ea, eb) > 1 ? 0.05 : elementMult(ea, eb) < 1 ? -0.05 : 0) - (elementMult(eb, ea) > 1 ? 0.05 : elementMult(eb, ea) < 1 ? -0.05 : 0);
  const fa = form(ai, n), fb = form(bi, n);
  const fm = (fa - fb) / 5 * 0.05;
  const p = Math.max(0.08, Math.min(0.92, winChance(A.rate, B.rate) + Math.max(-0.05, Math.min(0.05, elem)) + fm));
  const oddsA = Math.round(Math.max(BET.min, Math.min(BET.max, BET.edge / p)) * 100) / 100;
  const oddsB = Math.round(Math.max(BET.min, Math.min(BET.max, BET.edge / (1 - p))) * 100) / 100;
  const win = rng(hashStr('betw:' + n))() < p ? 'a' : 'b';
  return { n, start: startOf(n), end: startOf(n) + BET.play, a: { ...A, form: fa, odds: oddsA }, b: { ...B, form: fb, odds: oddsB }, p, win };
}
/** 試合の流れ（観戦用）：[{ t, by:'a'|'b', dmg（割合）, anim, big }]。最後に負けた側の体力が0になる */
export function betScript(M) {
  const r = rng(hashStr('bets:' + M.n));
  const loser = M.win === 'a' ? 'b' : 'a';
  const n = 9 + Math.floor(r() * 5);
  const ev = [];
  let hpA = 1, hpB = 1, t = 2.2;
  // 負ける側も最後まで押しているように、途中は五分五分に近い
  for (let k = 0; k < n; k++) {
    const last = k === n - 1;
    const by = last ? M.win : (r() < 0.55 ? M.win : loser);
    const tgtHp = by === 'a' ? hpB : hpA;
    let dmg;
    if (last) dmg = tgtHp;
    else if (by === loser) dmg = Math.min(by === 'a' ? hpB - 0.08 : hpA - 0.25, 0.07 + r() * 0.12);
    else dmg = Math.min(tgtHp - 0.06, 0.08 + r() * 0.14);
    dmg = Math.max(0.02, dmg);
    if (by === 'a') hpB = Math.max(0, hpB - dmg); else hpA = Math.max(0, hpA - dmg);
    const big = last || r() < 0.18;
    ev.push({ t, by, dmg, anim: big ? 'skill' : (r() < 0.5 ? 'attack1' : 'attack2'), big, hpA, hpB });
    t += 2.0 + r() * 1.2;
  }
  // 最後の一撃で必ず0にする
  const L = ev[ev.length - 1];
  if (loser === 'a') { L.hpA = 0; } else { L.hpB = 0; }
  return ev;
}

// ---------------------------------------------------------------- 賭ける・受け取る
function B() {
  const b = S.online.bet;
  const dk = dayKey();
  if (b.day !== dk) { b.day = dk; b.spent = 0; }
  b.open ||= [];
  return b;
}
/** いま賭けられる上限 */
export function betLimit() {
  const b = B();
  return Math.max(0, Math.min(Math.floor(S.money * BET.pct), BET.cap, BET.day - b.spent));
}
export const dayLeft = () => Math.max(0, BET.day - B().spent);
/** 賭ける。side：'a' | 'b' */
export function placeBet(n, side, amt) {
  const b = B();
  const now = Date.now();
  amt = Math.floor(amt);
  if (now >= startOf(n)) return { ok: false, reason: 'もう試合が始まっています' };
  if (b.open.some((x) => x.n === n)) return { ok: false, reason: 'この試合にはもう賭けています' };
  if (amt < BET.least) return { ok: false, reason: `${BET.least}Gから賭けられます` };
  if (amt > betLimit()) return { ok: false, reason: `いま賭けられるのは ${betLimit().toLocaleString()}G まで` };
  if (S.money < amt) return { ok: false, reason: 'お金が足りない' };
  const M = betMatch(n);
  const odds = M[side].odds;
  addMoney(-amt);
  b.spent += amt;
  b.open.push({ n, side, amt, odds, who: M[side].name, sp: M[side].sp, at: now });
  save();
  return { ok: true, odds };
}
/** 終わった試合の賭けを精算する → [{ n, win, amt, pay, who }] */
export function settleBets(now = Date.now()) {
  const b = B();
  const out = [];
  for (const x of b.open.slice()) {
    const M = betMatch(x.n);
    if (now < M.end) continue;
    b.open = b.open.filter((y) => y !== x);
    const win = M.win === x.side;
    const pay = win ? Math.round(x.amt * x.odds) : 0;
    if (win) { addMoney(pay); b.won = (b.won || 0) + pay - x.amt; b.streak = 0; }
    else { b.lost = (b.lost || 0) + x.amt; b.streak = (b.streak || 0) + 1; }
    const e = { t: M.end, n: x.n, win, amt: x.amt, pay, odds: x.odds, who: x.who, vs: M[x.side === 'a' ? 'b' : 'a'].name };
    b.log = [e, ...(b.log || [])].slice(0, 20);
    out.push(e);
  }
  if (out.length) {
    save();
    import('./notice.js').then((N) => { for (const e of out) N.notify('bet', e.win ? `賭けに当たった！ ${e.who}が勝って ${e.pay.toLocaleString()}G（${e.odds}倍）` : `賭けははずれ…（${e.who}が負けた・${e.amt.toLocaleString()}G）`); }).catch(() => {});
  }
  return out;
}
/** 負けが3回続いた（「少し休みませんか」） */
export const needRest = () => (B().streak || 0) >= 3;
