// NPCランク昇格戦：見習い→銅→銀→金→王者。
//  各ランクに練習相手（NPCの魔獣使い）が8人。勝つとランクポイント＋10〜30、負けると−5。100で門番に挑める。
//  門番に勝つと昇格（称号・バッジ・ごほうび）。門番に負けてもポイントは減らない。
import { DB, WORLDS } from './data.js';
import { S, unlocked, partyMons, addTitle, bossBeaten } from './state.js';
import { createMonster } from './monster.js';
import { rankPoints } from './balance.js';
import { rng } from '../core/util.js';

const HAIR_COLORS = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#F2EBDD', '#5A6FB8', '#7FB46A'];
const CLOTH_COLORS = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8', '#8A5A3A', '#4A4A58'];

export function tierInfo(t = S.rank.tier) { return DB.ranks.tiers[Math.min(t, DB.ranks.tiers.length - 1)]; }
export function nextTier() { return DB.ranks.tiers[S.rank.tier + 1] || null; }
export function needPoints() { return DB.ranks.points.need; }
/** パーティの平均レベル */
export function myLevel() { const p = partyMons(); return p.length ? Math.round(p.reduce((a, m) => a + m.stats.level, 0) / p.length) : 1; }

/** 練習相手に出てくる魔獣：開いている世界の魔獣（ボスはのぞく）と最初の3体 */
function speciesPool() {
  let maxW = 1;
  for (let n = 2; n <= 8; n++) if (WORLDS[n] && bossBeaten(n - 1)) maxW = n;
  return Object.values(DB.species).filter((s) => s.no && s.kind !== 'boss' && s.kind !== 'gacha' && s.kind !== 'raid' && (s.world || 1) <= maxW).map((s) => s.id);
}

/** そのランクの練習相手8人（ランクごとに同じ顔ぶれ） */
export function practiceOpponents(t = S.rank.tier) {
  const P = DB.ranks.practice;
  const r = rng(1009 + t * 7919);
  const R = (a) => a[Math.floor(r() * a.length)];
  const [lo, hi] = P.levels[Math.min(t, P.levels.length - 1)];
  const pool = speciesPool();
  const qk = Object.keys(P.quirks);
  const used = new Set();
  const out = [];
  for (let i = 0; i < P.count; i++) {
    let name = R(P.names);
    for (let k = 0; k < 20 && used.has(name); k++) name = R(P.names);
    used.add(name);
    const quirk = qk[(i + Math.floor(r() * qk.length)) % qk.length];
    const q = P.quirks[quirk];
    const lv = Math.round(lo + (hi - lo) * i / (P.count - 1));
    const n = i < 2 ? 2 : 3;
    const prefer = pool.filter((id) => q.roles.includes(DB.species[id].role));
    const team = [];
    for (let k = 0; k < n; k++) {
      const src = (k === 0 || r() < 0.55) && prefer.length ? prefer : pool;
      let id = R(src);
      for (let j = 0; j < 6 && team.some((x) => x[0] === id); j++) id = R(src);
      team.push([id, Math.max(2, Math.min(DB.bal.levelCap, lv + (k === n - 1 ? 1 : 0) - Math.floor(r() * 2)))]);
    }
    out.push({
      id: `p${t}_${i}`, kind: 'practice', name, title: `${P.titles[Math.min(t, P.titles.length - 1)]}・${q.name}`,
      quirk, style: quirk, skill: Math.min(0.75, 0.1 + 0.05 * i + 0.12 * t), grade: i >= 6 ? 'A' : 'B',
      look: { hair: Math.floor(r() * 6), hairColor: R(HAIR_COLORS), clothColor: R(CLOTH_COLORS) },
      team, lv: Math.round(team.reduce((a, x) => a + x[1], 0) / team.length),
      wins: S.rank.opp[`p${t}_${i}`] || 0,
    });
  }
  return out;
}

/** いまのランクの門番（いなければ null） */
export function currentKeeper() {
  const nt = nextTier();
  if (!nt || !nt.keeper) return null;
  const k = DB.ranks.keepers[nt.keeper];
  const open = unlocked(nt.open);
  const enough = S.rank.pts >= needPoints();
  return {
    id: nt.keeper, kind: 'keeper', tier: nt, ...k, open, enough, ready: open && enough,
    lv: Math.round(k.team.reduce((a, x) => a + x[1], 0) / k.team.length),
  };
}

/** 相手の魔獣たちを作る */
export function buildTeam(opp) {
  return opp.team.map(([id, lv]) => createMonster(id, { level: lv, grade: opp.grade || 'B', kind: 'tamer', shiny: false, mutation: false }));
}

/** 試合のあとの記録。昇格したら { promoted: 段の情報 } */
export function recordResult(opp, win) {
  const R = S.rank;
  const out = { win, points: 0, promoted: null, pts: R.pts };
  if (win) R.wins++; else R.losses++;
  if (opp.kind === 'practice') {
    const d = rankPoints(opp.lv, myLevel(), win);
    const before = R.pts;
    R.pts = Math.max(0, Math.min(needPoints() * 2, R.pts + d));
    out.points = R.pts - before;
    if (win) R.opp[opp.id] = (R.opp[opp.id] || 0) + 1;
  } else if (opp.kind === 'keeper') {
    R.keeper[opp.id] = (R.keeper[opp.id] || 0) + 1;
    if (win) {
      R.tier++;
      R.pts = 0;
      const t = tierInfo(R.tier);
      addTitle(t.title);
      out.promoted = t;
    }
  }
  out.pts = R.pts;
  return out;
}
