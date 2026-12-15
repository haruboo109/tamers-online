// プレイヤー対戦（段階G）：ルール・レート・試合用の写し・旅の魔獣使い（AI）・闘技場杯・週末大会
//   ・手持ちから3体を選ぶ。試合のあいだはレベル50にそろえた「写し」で戦う（凸と育成値はそのまま。本物の体力・経験値は変わらない）
//   ・版7.2〜：よける箱の対戦（src/game/duel_pvp.js）。毎ラウンド ラウンドHP 1000、残りの割合×アタックでダメージ。決まったラウンドで決着しなければHPの割合
//   ・ランク戦はレート（はじめ1500・K=32）。宝石の5段階。フレンド対戦はレートが変わらない
//   ・相手が見つからないとき・ひとり用のときは「旅の魔獣使い（AI）」と戦う（レートは少しだけ動く）
//   ・闘技場杯：NPC7人との勝ち抜き戦（いつでも）。週末大会：土日の8人の勝ち抜き戦（足りない分はAI）
import { DB, WORLDS } from './data.js';
import { S, allMons, partyMons, addTitle, addItem, addMoney, save, bossBeaten } from './state.js';
import { createMonster, monName } from './monster.js';
import { weekIndex, dayIndex, gemOf, GEMS, elo, winChance, aiPerson, hashStr, weekStartMs } from './online.js';
import { rng } from '../core/util.js';
import { net } from '../net/net.js';

export const PVP = { level: 50, time: 300, team: 3, K: 32, kAI: 20 };
const H = 3600e3, DAY = 24 * H;

/** 開く時期：フレンド対戦はチュートリアルのあとすぐ。ランク戦・大会は闘技王に勝ったあと */
export const friendOpen = () => !!S.flags.tutorialDone;
export const rankedOpen = () => (S.rank.tier || 0) >= 4;

// ---------------------------------------------------------------- チーム
/** 対戦に出せる魔獣（ガチャ・交換の子も出せる）。強い順 */
export function teamCandidates() {
  return allMons().slice().sort((a, b) => (b.stats.level - a.stats.level) || ((b.stats.totsu || 0) - (a.stats.totsu || 0)));
}
/** はじめの3体：前に選んだチーム → パーティ → 強い順 */
export function defaultTeam() {
  const ids = (S.online.pvp.team || []).filter((id) => S.monsters[id]);
  for (const m of partyMons()) if (ids.length < PVP.team && !ids.includes(m.id)) ids.push(m.id);
  for (const m of teamCandidates()) if (ids.length < PVP.team && !ids.includes(m.id)) ids.push(m.id);
  return ids.slice(0, PVP.team);
}
/** 試合用の写し（レベルをそろえる・体力は満タン・id は別） */
export function pvpCopy(mon, level = PVP.level) {
  const c = JSON.parse(JSON.stringify(mon));
  c.id = 'pvp_' + mon.id; c.srcId = mon.id; c.hp = null;
  if (level) c.stats.level = level;
  return c;
}
/** 凸の帯（相手さがしで、凸の差が大きすぎる相手と当たらないように） */
export function totsuBand(mons) {
  const t = mons.reduce((a, m) => a + (m.stats.totsu || 0), 0);
  return t < 30 ? 0 : t < 150 ? 1 : t < 500 ? 2 : t < 1500 ? 3 : 4;
}
/** 相手に見せる自分の情報 */
export function myInfo() {
  return { name: S.player.name, title: S.player.title || '', rate: S.online.pvp.rate, look: { hair: S.player.hair, hairColor: S.player.hairColor, clothColor: S.player.clothColor } };
}

// ---------------------------------------------------------------- 旅の魔獣使い（AI）
function reachWorld() { let w = 1; for (let n = 2; n <= 8; n++) if (WORLDS[n] && bossBeaten(n - 1)) w = n; return w; }
function speciesPool() {
  const maxW = Math.max(3, reachWorld());
  return Object.values(DB.species).filter((s) => s.no && s.kind !== 'boss' && s.kind !== 'gacha' && s.kind !== 'raid' && s.kind !== 'multi' && !s.fusionOnly && (s.world || 1) <= maxW).map((s) => s.id);
}
const STYLES = () => Object.keys(DB.ranks?.practice?.quirks || { rush: 1, guard: 1, heal: 1, trick: 1, switch: 1 });
/** seed で決まるAIの対戦相手。rate のまわりの強さ、my（自分のチーム）の凸に合わせる */
export function aiRival(seed, rate, my = []) {
  const P = aiPerson(seed >>> 0);
  const r = P.r;
  const pool = speciesPool();
  const myT = my.length ? my.reduce((a, m) => a + (m.stats.totsu || 0), 0) / my.length : 0;
  const rr = Math.round(rate + (r() - 0.5) * 120);
  const ids = [];
  for (let k = 0; k < PVP.team; k++) { let id = pool[Math.floor(r() * pool.length)]; for (let j = 0; j < 8 && ids.includes(id); j++) id = pool[Math.floor(r() * pool.length)]; ids.push(id); }
  const grade = rr > 1750 ? 'S' : rr > 1550 ? 'A' : 'B';
  const save0 = Math.random;
  let team;
  try {
    Math.random = r;     // 個体の性格・成長も seed で決める
    team = ids.map((id, i) => {
      const m = createMonster(id, { level: PVP.level, grade: i === 2 && grade === 'B' ? 'A' : grade, kind: 'tamer', shiny: false, mutation: false });
      m.id = `ai${seed}_${i}`;
      m.stats.totsu = Math.max(0, Math.round(myT * (0.7 + 0.6 * r())));
      return m;
    });
  } finally { Math.random = save0; }
  const st = STYLES();
  return {
    kind: 'ai', seed, name: P.name, title: P.title, rate: rr,
    look: { hair: P.hair, hairColor: P.hairColor, clothColor: P.clothColor },
    team, style: st[Math.floor(r() * st.length)], skill: Math.max(0.3, Math.min(0.85, 0.3 + (rr - 1300) / 900)),
  };
}

// ---------------------------------------------------------------- 結果の記録
/**
 * mode：'rank'（ランク戦・人）・'rankAI'（ランク戦・旅の魔獣使い）・'friend'・'cup'・'tour'
 * res：'win' | 'lose' | 'draw'。→ { rate, d, gemUp }
 */
export function recordPvp(mode, opp, res) {
  const P = S.online.pvp;
  const out = { rate: P.rate, d: 0, gemUp: null };
  if (res === 'win') P.wins++; else if (res === 'lose') P.losses++; else P.draws++;
  if (mode === 'rank' || mode === 'rankAI') {
    const before = P.rate, g0 = gemOf(before);
    const score = res === 'win' ? 1 : res === 'draw' ? 0.5 : 0;
    P.rate = Math.max(800, elo(before, opp.rate || 1500, score, mode === 'rank' ? PVP.K : PVP.kAI));
    P.best = Math.max(P.best || 1500, P.rate);
    S.online.wk.rateBest = Math.max(S.online.wk.rateBest || 0, P.rate);
    out.d = P.rate - before; out.rate = P.rate;
    const g1 = gemOf(P.rate);
    if (GEMS.indexOf(g1) > GEMS.indexOf(g0) && g1.min > 0) {
      out.gemUp = g1;
      addTitle(`${g1.name}の段`);
      import('./notice.js').then((N) => N.notify('rank', `${S.player.name}さんが対戦で「${g1.name}の段」に上がった！`)).catch(() => {});
    }
  }
  P.log = [{ t: Date.now(), mode, opp: opp.name, res, rate: P.rate, d: out.d }, ...(P.log || [])].slice(0, 30);
  save();
  return out;
}

// ---------------------------------------------------------------- 勝ち抜き戦（闘技場杯・週末大会）
/** a と b のどちらが勝つか（見ていない試合）。seed で決まる */
function simWinner(a, b, key) {
  const p = winChance(a.rate, b.rate);
  return rng(hashStr(key))() < p ? a : b;
}
const ROUND_NAMES = ['1回戦', '準決勝', '決勝'];
export const roundName = (i) => ROUND_NAMES[i] || '';

/** 8人の勝ち抜き戦を作る（自分は0番）。ents：自分以外の7人 */
function makeBracket(kind, seed, ents) {
  const me = { me: true, name: S.player.name, title: S.player.title || '', rate: S.online.pvp.rate, look: myInfo().look };
  return { kind, seed, round: 0, ents: [me, ...ents], pairs: [[0, 1], [2, 3], [4, 5], [6, 7]], log: [], done: false, place: 0 };
}
/** 名前がかぶらないAIの人を n 人（taken：もう使っている名前） */
function distinctPeople(key, n, taken = new Set()) {
  const out = [];
  for (let k = 0; out.length < n && k < n * 30; k++) {
    const s = hashStr(`${key}:${k}`);
    const P = aiPerson(s);
    if (taken.has(P.name)) continue;
    taken.add(P.name);
    out.push({ P, s });
  }
  return out;
}
/** 闘技場杯：NPC7人（だんだん強くなる）。いつでも */
export function newCup() {
  const seed = (Date.now() / 1000) | 0;
  const base = S.online.pvp.rate;
  const ents = distinctPeople(`cup:${seed}`, 7, new Set([S.player.name])).map(({ P, s }, i) => (
    { name: P.name, title: P.title, look: { hair: P.hair, hairColor: P.hairColor, clothColor: P.clothColor }, rate: Math.round(base - 120 + i * 30 + (P.r() - 0.5) * 60), seed: s }));
  // 1回戦の相手はいちばん弱い子、決勝に強い子が来やすい並び
  const order = [0, 3, 1, 5, 2, 4, 6];
  S.online.cup.run = makeBracket('cup', seed, order.map((i) => ents[i]));
  save();
  return S.online.cup.run;
}
/** 週末大会：土曜の朝4時〜月曜の朝4時（日本時間）。1週に1回参加できる */
export function tourOpen(t = Date.now()) { const dow = (dayIndex(t) + 3) % 7; return dow >= 5; }
export function tourOpensAt(t = Date.now()) { return weekStartMs(weekIndex(t)) + 5 * DAY; }
export function tourDone() { return S.online.cup.tourWeek === weekIndex(); }
export async function newTour() {
  const wk = weekIndex();
  const seed = hashStr(`tour:${wk}:${S.player.name}`);
  const base = S.online.pvp.rate;
  let ents = [];
  // オンラインのとき：同じ週に参加した人のチーム（その人のチームをAIが動かす）
  const api = net.api;
  if (api && api.online && api.tour) {
    try {
      await api.tour.enter(wk, { ...myInfo(), team: defaultTeam().map((id) => pvpCopy(S.monsters[id])) });
      const list = await api.tour.entries(wk);
      ents = (list || []).filter((e) => e.uid !== api.uid).slice(0, 7).map((e, i) => ({ name: e.name, title: e.title || '', look: e.look, rate: e.rate || 1500, team: e.team, seed: hashStr(`tour:${wk}:${e.uid}:${i}`), real: true }));
    } catch (e) { console.warn(e); ents = []; }
  }
  const taken = new Set([S.player.name, ...ents.map((e) => e.name)]);
  for (const { P, s } of distinctPeople(`tour:${wk}:${seed}`, 7 - ents.length, taken)) {
    ents.push({ name: P.name, title: P.title, look: { hair: P.hair, hairColor: P.hairColor, clothColor: P.clothColor }, rate: Math.round(base + (P.r() - 0.4) * 300), seed: s });
  }
  ents.sort((a, b) => a.rate - b.rate);
  const order = [0, 3, 1, 5, 2, 4, 6];
  S.online.cup.tour = makeBracket('tour', seed, order.map((i) => ents[i]));
  S.online.cup.tourWeek = wk;
  save();
  return S.online.cup.tour;
}
/** いまの自分の相手（勝ち抜き戦の中の番号） */
export function bracketFoe(br) {
  const p = br.pairs.find((x) => x.includes(0));
  return p ? br.ents[p[0] === 0 ? p[1] : p[0]] : null;
}
/** 相手のチーム（本物のプレイヤーならその人のチーム、AIなら seed から） */
export function bracketTeam(ent, my) {
  if (ent.team && ent.team.length) return { ...aiRival(ent.seed, ent.rate, my), name: ent.name, title: ent.title, look: ent.look, rate: ent.rate, team: ent.team.map((m, i) => ({ ...JSON.parse(JSON.stringify(m)), id: `t${ent.seed}_${i}`, hp: null })) };
  return { ...aiRival(ent.seed, ent.rate, my), name: ent.name, title: ent.title, look: ent.look, rate: ent.rate };
}
/** 自分の試合が終わった → ほかの試合を進めて、次の回へ。→ { champion, place, next } */
export function advanceBracket(br, myRes) {
  const R = br.round;
  const winners = [];
  for (const [a, b] of br.pairs) {
    let w;
    if (a === 0 || b === 0) w = myRes === 'win' ? 0 : (a === 0 ? b : a);
    else w = br.ents.indexOf(simWinner(br.ents[a], br.ents[b], `${br.seed}:${R}:${a}:${b}`));
    br.log.push({ round: R, a, b, w });
    winners.push(w);
  }
  if (myRes !== 'win') {
    // 負けたら、残りは見ていないところで進む（優勝した人だけ記録）
    let alive = winners;
    let r = R + 1;
    while (alive.length > 1) {
      const nx = [];
      for (let i = 0; i < alive.length; i += 2) { const a = alive[i], b = alive[i + 1]; const w = br.ents.indexOf(simWinner(br.ents[a], br.ents[b], `${br.seed}:${r}:${a}:${b}`)); br.log.push({ round: r, a, b, w }); nx.push(w); }
      alive = nx; r++;
    }
    br.done = true; br.champion = alive[0]; br.place = R === 2 ? 2 : R === 1 ? 4 : 8;
    return { champion: br.ents[br.champion], place: br.place, next: null };
  }
  if (winners.length === 1) { br.done = true; br.champion = 0; br.place = 1; return { champion: br.ents[0], place: 1, next: null }; }
  br.round = R + 1;
  br.pairs = [];
  for (let i = 0; i < winners.length; i += 2) br.pairs.push([winners[i], winners[i + 1]]);
  return { champion: null, place: 0, next: bracketFoe(br) };
}
/** 勝ち抜き戦のごほうび → 文 */
export function bracketReward(br) {
  const C = S.online.cup;
  const lines = [];
  if (br.kind === 'cup') {
    C.best = Math.max(C.best || 0, br.place === 1 ? 3 : br.place === 2 ? 2 : br.place === 4 ? 1 : 0);
    if (br.place === 1) { C.wins = (C.wins || 0) + 1; addMoney(3000); addItem('kizuna_star', 1); lines.push('3,000G', '絆の星×1'); if (addTitle('闘技場杯の覇者')) lines.push('称号「闘技場杯の覇者」'); }
    else if (br.place === 2) { addMoney(1000); lines.push('1,000G'); }
    else if (br.place === 4) { addMoney(300); lines.push('300G'); }
  } else {
    if (br.place === 1) {
      C.tourWins = (C.tourWins || 0) + 1; addMoney(8000); if (DB.items.gacha_ticket) addItem('gacha_ticket', 1); lines.push('8,000G', 'ガチャ券×1');
      if (addTitle('週末大会の覇者')) lines.push('称号「週末大会の覇者」');
      import('./notice.js').then((N) => N.notify('rank', `${S.player.name}さんが週末大会で優勝した！`)).catch(() => {});
    } else if (br.place === 2) { addMoney(3000); lines.push('3,000G'); }
    else if (br.place === 4) { addMoney(1000); lines.push('1,000G'); }
  }
  save();
  return lines;
}
export { monName };
