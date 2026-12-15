// ガチャの機械：1回1000G・10連10000G（10連はミシック以上が1つ確定）。確率と中身は data/gacha.json
//   コモン・レア＝がらくた（交換機で両替）／ミシック＝少し強い道具と「絆の星（凸+1）」／レジェンド＝強い道具と「絆の大星（凸+5）」
//   虹＝ケルベルス（9%）・ヘッドレスホースマン（1%）／伝説＝キングドラゴン（0.1%）
import { DB } from './data.js';
import { S, addItem, addMoney, addMonster, allMons, itemCount, useItem, save } from './state.js';
import { createMonster } from './monster.js';

/** レアリティの並び（弱い→強い）。tier は配列の番号 */
export function rarities() { return DB.gacha.rarities || []; }
export function rarityOf(id) { return rarities().find((r) => r.id === id); }
export function tierOf(id) { return rarities().findIndex((r) => r.id === id); }

function weighted(pool, rng) {
  const tot = pool.reduce((a, p) => a + p[2], 0);
  let r = rng() * tot;
  for (const p of pool) { r -= p[2]; if (r <= 0) return p; }
  return pool[pool.length - 1];
}

/** 1回ぶん引く。minTier 以上のレアリティだけから（10連の確定わく） */
export function rollOne(rng = Math.random, minTier = 0) {
  const R = rarities().filter((_, i) => i >= minTier);
  const tot = R.reduce((a, r) => a + r.rate, 0);
  let x = rng() * tot, rar = R[R.length - 1];
  for (const r of R) { x -= r.rate; if (x < 0) { rar = r; break; } }
  const [id, n] = weighted(rar.pool, rng);
  const res = { rarity: rar.id, tier: tierOf(rar.id), n };
  if (id.startsWith('mon:')) res.mon = id.slice(4); else res.item = id;
  return res;
}

/** n回引く（10連のときは、ミシック以上が1つもなければ最後の1回をミシック以上から引き直す） */
export function rollMany(n, rng = Math.random) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(rollOne(rng));
  const g = DB.gacha.guarantee10;
  if (n >= 10 && g) {
    const gt = tierOf(g);
    if (!out.some((r) => r.tier >= gt)) { out[n - 1] = rollOne(rng, gt); out[n - 1].guaranteed = true; }
  }
  return out;
}

/** ガチャで出た魔獣のレベル：いちばん育っている子の2つ下（5〜上限） */
export function gachaLevel() {
  const best = Math.max(5, ...allMons().map((m) => m.stats.level));
  return Math.max(5, Math.min(DB.bal.levelCap, best - 2));
}

/** 結果を受けとる（道具は持ち物へ、魔獣はボックスへ）。魔獣は res.monObj、図鑑にはじめて載ったら res.isNew */
export function grant(res) {
  if (res.mon) {
    res.isNew = !S.dex[res.mon]?.caught;
    const grade = res.mon === 'keruberusu' ? (Math.random() < 0.2 ? 'S' : 'A') : 'S';
    const mon = createMonster(res.mon, { level: gachaLevel(), grade, kind: 'gacha' });
    mon.affection = 20;
    addMonster(mon);
    res.monObj = mon;
    // お知らせ：虹・伝説の魔獣
    const nm = DB.species[res.mon]?.name || res.mon;
    import('./notice.js').then((N) => N.notify('gacha', res.mon === 'kingdragon' ? `${S.player.name}さんがガチャで伝説の${nm}を引いた！` : `${S.player.name}さんがガチャで虹の${nm}を引いた！`)).catch(() => {});
  } else if (res.item) {
    res.isNew = !itemCount(res.item) && !S.gacha?.seen?.[res.item];
    addItem(res.item, res.n);
  }
  return res;
}

/** 引けるか：{ ok, cost, ticket } */
export function canPull(n, useTicket = false) {
  if (useTicket) return { ok: itemCount('gacha_ticket') >= n, ticket: true, cost: n };
  const cost = n >= 10 ? DB.gacha.price10 : DB.gacha.price * n;
  return { ok: S.money >= cost, cost };
}

/** 払って引いて受けとる → 結果の配列（払えなければ null） */
export function pull(n, useTicket = false) {
  const c = canPull(n, useTicket);
  if (!c.ok) return null;
  if (c.ticket) { for (let i = 0; i < n; i++) useItem('gacha_ticket'); } else addMoney(-c.cost);
  const list = rollMany(n).map(grant);
  const G = (S.gacha ||= { pulls: 0, spent: 0, best: -1, seen: {}, log: [] });
  G.seen ||= {}; G.log ||= [];
  G.pulls += n;
  if (!c.ticket) G.spent += c.cost;
  for (const r of list) {
    G.best = Math.max(G.best ?? -1, r.tier);
    if (r.item) G.seen[r.item] = 1;
    if (r.tier >= tierOf('mythic')) G.log.unshift({ r: r.rarity, id: r.mon || r.item, n: r.n, at: Date.now() });
  }
  if (G.log.length > 30) G.log.length = 30;
  save();
  return list;
}

/** 結果の名前・絵文字 */
export function resName(res) {
  if (res.mon) return DB.species[res.mon].name;
  const it = DB.items[res.item];
  return it ? it.name : res.item;
}
export function resIcon(res) {
  if (res.mon) return '★';
  return DB.items[res.item]?.icon || '？';
}
