// ランキング（毎週）：闘技場・図鑑・ボス貢献・凸。月曜の朝4時（日本時間）に締めて、殿堂に残す。
//   ・ひとりのとき（LocalNet）：AIの「旅の魔獣使い」約50人が、週のあいだに少しずつ成績をのばす。
//   ・Firebase のとき：rankings/{週}_{板}/rows/{uid} に自分の成績を出し、上位を読む（20人より少ないうちは、AIもまざる）。
import { DB, DEX_ORDER } from './data.js';
import { S, addTitle, addItem, addMoney, allMons, save } from './state.js';
import { weekIndex, weekStartMs, weekLabel, aiPerson, hashStr } from './online.js';
import { rng } from '../core/util.js';
import { net } from '../net/net.js';

export const BOARDS = {
  arena: { name: '闘技場', unit: '', desc: 'その週のランク戦（対戦）のいちばん高いレート', first: '今週の闘技王', top10: '闘技の星', icon: '⚔' },
  dex: { name: '図鑑', unit: '点', desc: '図鑑の登録数＋特別な子（色ちがい・突然変異・合体限定・マルチ限定・レイド限定）×2', first: '今週の博士', top10: '図鑑の星', icon: '📖' },
  contrib: { name: 'ボス貢献', unit: '点', desc: 'その週のマルチボス・レイドの評価点の合計', first: '今週の守り手', top10: '討伐の星', icon: '🛡' },
  totsu: { name: '凸', unit: '凸', desc: 'その週にふやした凸の合計（おまけ）', first: null, top10: '絆の星', icon: '★' },
};
export const BOARD_KEYS = Object.keys(BOARDS);
const AI_N = 50;
const H = 3600e3;

// ---------------------------------------------------------------- 自分の成績
/** 特別枠の数：色ちがい・突然変異の子（種類ごと）＋合体限定・マルチ限定・レイド限定の種類 */
export function dexSpecial() {
  const sp = new Set();
  for (const m of allMons()) if (m.appearance?.shiny || m.appearance?.mutation) sp.add('v:' + m.species);
  for (const id of DEX_ORDER) {
    const s = DB.species[id];
    if (!S.dex[id]?.caught) continue;
    if (s.badge || s.kind === 'multi' || s.kind === 'raid' || s.fusionOnly) sp.add('s:' + id);
  }
  // マルチボス（捕まえたら印が立つ）
  for (let n = 2; n <= 8; n++) if (S.flags['multi' + n + 'Caught']) sp.add('m:' + n);
  return sp.size;
}
export function myScore(board) {
  const O = S.online;
  if (board === 'arena') return O.wk.rateBest || 0;
  if (board === 'dex') return DEX_ORDER.filter((id) => S.dex[id]?.caught).length + dexSpecial() * 2;
  if (board === 'contrib') return Math.round(O.wk.contrib || 0);
  if (board === 'totsu') return O.wk.totsu || 0;
  return 0;
}

// ---------------------------------------------------------------- AIの成績
/** 週のどのくらいが過ぎたか（0〜1） */
function progress(week, t = Date.now()) { return Math.max(0, Math.min(1, (t - weekStartMs(week)) / (7 * 24 * H))); }
/** AIの最終の成績（週と板で決まる） */
function aiFinal(board, week, i) {
  const r = rng(hashStr(`${board}:${week}:${i}`));
  const u = r();
  const dexMax = DEX_ORDER.length + 30;
  switch (board) {
    case 'arena': return Math.round(1500 + (r() + r() + r() - 1.5) * 330 + (u > 0.94 ? 260 : 0));
    case 'dex': return Math.round(dexMax * (0.12 + 0.85 * Math.pow(u, 0.7)));
    case 'contrib': return u < 0.2 ? 0 : Math.round(-Math.log(1 - r() * 0.995) * 2600 + 300);
    case 'totsu': return u < 0.15 ? 0 : Math.round(Math.pow(r(), 2.6) * 700 + r() * 18);
  }
  return 0;
}
/** いまの時点のAIの成績（週のあいだに少しずつのびる） */
function aiNow(board, week, i, p) {
  const f = aiFinal(board, week, i);
  const r = rng(hashStr(`${board}:${week}:${i}:pace`));
  const pace = 0.6 + r() * 0.9;
  const k = Math.min(1, Math.pow(p, 0.75) * pace);
  if (board === 'arena') return Math.round(1500 + (f - 1500) * (0.25 + 0.75 * k));
  if (board === 'dex') return Math.round(f * (0.9 + 0.1 * k));
  return Math.round(f * k);
}
function aiList(board, week, p) {
  const out = [];
  for (let i = 0; i < AI_N; i++) {
    const P = aiPerson(hashStr(`ai:${i}`) ^ (week * 7919));
    const score = aiNow(board, week, i, p);
    if (score <= 0 || (board === 'arena' && score <= 1500 && p < 0.05)) continue;
    out.push({ id: 'ai' + i, name: P.name, title: P.title, score, ai: true });
  }
  return out;
}

/** 板の順位表：[{ rank, name, title, score, me }]、me=自分の行（出ていなければ null） */
export async function board(boardKey, week = weekIndex(), at = Date.now()) {
  const p = progress(week, at);
  let rows;
  const api = net.api;
  if (api && api.online && api.ranking) {
    try { rows = await api.ranking.top(boardKey, week); } catch (e) { console.warn(e); rows = null; }
  }
  if (!rows) rows = aiList(boardKey, week, p);
  else if (rows.length < 20) rows = rows.concat(aiList(boardKey, week, p));     // 人が少ないうちは、旅の魔獣使い（AI）もまざる
  const mine = week === weekIndex() ? myScore(boardKey) : (S.online.last?.week === week ? S.online.last.boards?.[boardKey]?.score || 0 : 0);
  const meRow = mine > 0 ? { id: 'me', name: S.player.name, title: S.player.title || '', score: mine, me: true } : null;
  rows = rows.filter((r) => !r.me && r.uid !== api?.uid);
  if (meRow) rows.push(meRow);
  rows.sort((a, b) => b.score - a.score);
  let rank = 0, last = null;
  rows.forEach((r, i) => { if (r.score !== last) { rank = i + 1; last = r.score; } r.rank = rank; });
  return { rows, me: rows.find((r) => r.me) || null, week, label: weekLabel(week) };
}

/** 自分の成績を出す（オンラインのとき。ひとりのときは何もしない）。変わった板だけ・5分に1回まで */
const lastSub = {};
let lastSubT = 0;
export async function submitScores(force = false) {
  const api = net.api;
  if (!api || !api.online || !api.ranking) return;
  if (!force && Date.now() - lastSubT < 5 * 60e3) return;
  lastSubT = Date.now();
  const wk = weekIndex();
  for (const b of BOARD_KEYS) {
    const s = myScore(b);
    if (s <= 0 || lastSub[b] === `${wk}:${s}`) continue;
    try { await api.ranking.submit(b, wk, s, { name: S.player.name, title: S.player.title || '' }); lastSub[b] = `${wk}:${s}`; } catch (e) { console.warn(e); }
  }
}

// ---------------------------------------------------------------- 週の区切り
/** 週が変わっていたら、前の週を締めて称号を贈る → 締めた結果（なければ null） */
export async function checkWeek() {
  if (!S) return null;
  const O = S.online;
  const now = weekIndex();
  if (!O.week) { O.week = now; return null; }
  if (O.week >= now) return null;
  const week = O.week;
  const res = { week, label: weekLabel(week), boards: {} };
  const end = weekStartMs(week + 1) - 60e3;
  const titles = [];
  for (const b of BOARD_KEYS) {
    const mine = b === 'dex' ? myScore('dex') : b === 'arena' ? O.wk.rateBest || 0 : b === 'contrib' ? Math.round(O.wk.contrib || 0) : O.wk.totsu || 0;
    const rows = aiList(b, week, 1).filter((r) => r.score > 0);
    if (mine > 0) rows.push({ id: 'me', name: S.player.name, title: S.player.title || '', score: mine, me: true });
    rows.sort((x, y) => y.score - x.score);
    const rank = mine > 0 ? rows.findIndex((r) => r.me) + 1 : 0;
    res.boards[b] = { score: mine, rank, top: rows.slice(0, 3).map((r) => ({ name: r.name, score: r.score, me: !!r.me })) };
    const B = BOARDS[b];
    if (rank === 1 && B.first) titles.push(B.first);
    if (rank >= 1 && rank <= 10 && B.top10) titles.push(B.top10);
    void end;
  }
  // ごほうび：称号と、少しのお金・ガチャ券
  let money = 0, tickets = 0;
  for (const b of BOARD_KEYS) { const r = res.boards[b].rank; if (r === 1) { money += 5000; tickets += 1; } else if (r >= 1 && r <= 10) money += 2000; else if (r >= 1 && r <= 30) money += 500; }
  for (const t of titles) addTitle(t);
  if (money) addMoney(money);
  if (tickets && DB.items.gacha_ticket) addItem('gacha_ticket', tickets);
  res.titles = titles; res.money = money; res.tickets = tickets;
  O.last = res;
  O.hall = [res, ...(O.hall || [])].slice(0, 8);
  O.week = now;
  O.wk = { contrib: 0, totsu: 0, rateBest: 0, raidBest: 0 };
  save();
  return res;
}
