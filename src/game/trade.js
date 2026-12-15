// 交換機：いらない物の両替・決まった交換（data/gacha.json の trade）・魔獣使いどうしの交換
//   ・両替：がらくたは決まった値段（items.json の sell）、ほかの道具は買った値段の4割。大事な物（鍵・ガチャ券・絆のかけら）は引きとらない。
//   ・魔獣使いとの交換：ひとりのとき（LocalNet）は、街のAIの魔獣使いが毎日4つの申し出を出す。
//     Firebase（段階G）では net の tradeDesk から、ほかのプレイヤーの申し出が同じ形で届く。
import { DB } from './data.js';
import { S, addItem, addMoney, addMonster, removeMonster, allMons, itemCount, bossBeaten, save } from './state.js';
import { createMonster, monName } from './monster.js';
import { makeTamer } from './ai_tamer.js';
import { rng, uid } from '../core/util.js';

const NO_SELL = new Set(['key', 'ticket']);
const NO_SELL_ID = new Set(['bond_shard', 'gacha_ticket']);
const FIXED = { mirror_cloth: 300 };

/** 1つあたりの両替の値段（0 なら引きとらない） */
export function sellPrice(id) {
  const it = DB.items[id];
  if (!it || NO_SELL.has(it.kind) || NO_SELL_ID.has(id)) return 0;
  if (FIXED[id]) return FIXED[id];
  if (it.sell) return it.sell;
  if (it.price > 0) return Math.max(1, Math.floor(it.price * 0.4));
  if (it.kind === 'material' || it.kind === 'fuel') return 25;    // 世界の素材は少しだけ
  return 0;
}

/** 両替できる持ち物：[{ id, n, unit }]（がらくたが先） */
export function sellable() {
  const out = [];
  for (const [id, n] of Object.entries(S.items || {})) {
    if (!(n > 0)) continue;
    const unit = sellPrice(id);
    if (unit > 0) out.push({ id, n, unit });
  }
  const ord = (x) => (DB.items[x.id].kind === 'junk' ? 0 : 1);
  return out.sort((a, b) => ord(a) - ord(b) || b.unit - a.unit);
}

/** n こ両替する → もらったお金 */
export function sell(id, n) {
  const unit = sellPrice(id);
  n = Math.min(n, itemCount(id));
  if (!unit || n <= 0) return 0;
  addItem(id, -n);
  addMoney(unit * n);
  S.trade.sold = (S.trade.sold || 0) + unit * n;
  return unit * n;
}

/** がらくたをぜんぶ両替 → { n, money } */
export function sellAllJunk() {
  let n = 0, money = 0;
  for (const it of Object.values(DB.items)) {
    if (it.kind !== 'junk') continue;
    const c = itemCount(it.id);
    if (c > 0) { money += sell(it.id, c); n += c; }
  }
  return { n, money };
}

export const junkCount = () => Object.values(DB.items).filter((i) => i.kind === 'junk').reduce((a, i) => a + itemCount(i.id), 0);
/** まとめて数える仲間（junk＝がらくたどれでも・raidmat＝レイドの素材どれでも） */
export const GROUP = { junk: (i) => i.kind === 'junk', raidmat: (i) => !!i.raid };
export const groupCount = (g) => Object.values(DB.items).filter(GROUP[g]).reduce((a, i) => a + itemCount(i.id), 0);

// ---------------------------------------------------------------- 決まった交換
export function fixedTrades() { return DB.gacha.trade || []; }
export function canFixed(t) {
  return Object.entries(t.give).every(([id, n]) => (GROUP[id] ? groupCount(id) : itemCount(id)) >= n);
}
export function doFixed(t) {
  if (!canFixed(t)) return false;
  for (const [id, n] of Object.entries(t.give)) {
    if (GROUP[id]) {
      // 安いものから使う
      let left = n;
      const js = Object.values(DB.items).filter((i) => GROUP[id](i) && itemCount(i.id) > 0).sort((a, b) => (a.sell || 0) - (b.sell || 0) || itemCount(b.id) - itemCount(a.id));
      for (const j of js) { const k = Math.min(left, itemCount(j.id)); addItem(j.id, -k); left -= k; if (!left) break; }
    } else addItem(id, -n);
  }
  addItem(t.get[0], t.get[1]);
  S.trade.trades = (S.trade.trades || 0) + 1;
  save();
  return true;
}

// ---------------------------------------------------------------- 魔獣使いとの交換（AI の申し出）
/** いま行ける世界のいちばん奥 */
export function maxWorld() { let w = 1; while (w < 8 && bossBeaten(w)) w++; return w; }

const wildSpecies = (maxW) => Object.values(DB.species).filter((s) => s.no && s.spawn !== null && s.kind !== 'boss' && s.kind !== 'gacha' && (s.world || 1) <= maxW).map((s) => s.id);

/** 交換に出せる自分の魔獣（相棒・お気に入りは出さない） */
export function givableMons(speciesId) {
  return allMons().filter((m) => m.species === speciesId && m.id !== S.active && !m.fav && DB.species[m.species]?.kind !== 'raid').sort((a, b) => a.stats.level - b.stats.level);
}

function localDay() { const d = new Date(); return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000); }
function strSeed(s) { let h = 2166136261; for (const c of String(s || '')) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

const GIFTS_MAT = [['lantern_gold', 1], ['deluxe_feed', 2], ['tonic', 2], ['lantern_silver', 3], ['trap_box', 2], ['potion', 6]];
const GIFTS_JUNK = [['lantern_silver', 2], ['potion', 5], ['power_jerky', 1], ['guard_seed', 1], ['wind_feather', 1], ['wisdom_leaf', 1], ['life_root', 1], ['deluxe_feed', 1]];
const GIFTS_MON = [['kizuna_star', 1], ['lantern_gold', 2], ['charm', 1], ['deluxe_feed', 3]];

/** 今日のAIの申し出（日がかわると新しくなる。終わった申し出は done） */
export function aiOffers() {
  const day = localDay();
  const T = S.trade;
  if (T.day === day && Array.isArray(T.offers)) return T.offers;
  const r = rng(day * 7919 + strSeed(S.player?.name));
  const R = (a) => a[Math.floor(r() * a.length)];
  const maxW = maxWorld();
  const wild = wildSpecies(maxW);
  const owned = new Map();
  for (const m of allMons()) if (wild.includes(m.species)) owned.set(m.species, (owned.get(m.species) || 0) + 1);
  // ほしがる魔獣：2体以上いる種類を優先
  const dup = [...owned.keys()].filter((id) => owned.get(id) >= 2);
  const pickWant = () => (dup.length ? R(dup) : owned.size ? R([...owned.keys()]) : R(wild));
  const uncaught = wild.filter((id) => !S.dex[id]?.caught);
  const who = () => { const t = makeTamer(Math.floor(r() * 1e6) + 1); return { name: t.name, title: t.title, seed: t.id }; };
  const offers = [];
  // 1) 魔獣と魔獣（まだ捕まえていない種類をくれる）
  const wantA = pickWant();
  const giveA = R((uncaught.length ? uncaught : wild).filter((id) => id !== wantA)) || R(wild);
  offers.push({ id: `d${day}a`, who: who(), want: { mon: wantA }, give: { mon: giveA, grade: r() < 0.3 ? 'A' : 'B' } });
  // 2) 世界の素材と道具
  const mats = Object.values(DB.items).filter((i) => (i.kind === 'material' || i.kind === 'fuel') && i.world && i.world <= maxW).map((i) => i.id);
  if (mats.length) { const g = R(GIFTS_MAT); offers.push({ id: `d${day}b`, who: who(), want: { item: R(mats), n: 3 + Math.floor(r() * 4) }, give: { item: g[0], n: g[1] } }); }
  // 3) がらくたと道具（レアのがらくた3こなら、絆の星か金灯ランタン）
  const junks = Object.values(DB.items).filter((i) => i.kind === 'junk');
  const jk = R(junks);
  const rareJ = jk.sell >= 70;
  const gj = rareJ ? (r() < 0.6 ? ['kizuna_star', 1] : ['lantern_gold', 1]) : R(GIFTS_JUNK);
  offers.push({ id: `d${day}c`, who: who(), want: { item: jk.id, n: rareJ ? 3 : 2 + Math.floor(r() * 3) }, give: { item: gj[0], n: gj[1] } });
  // 4) 魔獣と道具
  const wantD = pickWant();
  const gm = R(GIFTS_MON);
  offers.push({ id: `d${day}d`, who: who(), want: { mon: wantD }, give: { item: gm[0], n: gm[1] } });
  T.day = day; T.offers = offers;
  save();
  return offers;
}

/** 申し出に応じられるか → { ok, reason } */
export function canAccept(o) {
  if (o.done) return { ok: false, reason: '交換ずみ' };
  if (o.want.mon) return givableMons(o.want.mon).length ? { ok: true } : { ok: false, reason: allMons().some((m) => m.species === o.want.mon) ? '相棒・お気に入りは出せない' : '持っていない' };
  if (o.want.item) return itemCount(o.want.item) >= o.want.n ? { ok: true } : { ok: false, reason: `あと${o.want.n - itemCount(o.want.item)}こ` };
  return { ok: false, reason: '' };
}

/** 交換する。mon は自分が出す魔獣（魔獣をほしがる申し出のとき）→ { ok, got: { mon? | item, n } } */
export function accept(o, mon = null) {
  const c = canAccept(o);
  if (!c.ok) return { ok: false, reason: c.reason };
  let level = 5;
  if (o.want.mon) {
    if (!mon || mon.species !== o.want.mon || mon.id === S.active || mon.fav || !S.monsters[mon.id]) return { ok: false, reason: '出す魔獣をえらんでね' };
    level = mon.stats.level;
    removeMonster(mon.id);
  } else addItem(o.want.item, -o.want.n);
  const got = {};
  if (o.give.mon) {
    const m = createMonster(o.give.mon, { level, grade: o.give.grade || 'B', kind: 'trade' });
    m.capture.from = o.who.name;
    m.affection = 10;
    addMonster(m);
    got.mon = m;
  } else { addItem(o.give.item, o.give.n); got.item = o.give.item; got.n = o.give.n; }
  o.done = true;
  S.trade.trades = (S.trade.trades || 0) + 1;
  save();
  return { ok: true, got };
}

// ---------------------------------------------------------------- ほかのプレイヤーとの交換（Firebase のとき。desk＝net の tradeDesk）
// 申し出を出す人は、出す魔獣を先に預ける（セーブから出しておく）。応じた人はその場で受け取り、出した人には受け取り箱に届く。
/** 申し出に出せる自分の魔獣（相棒・お気に入り・レイドの子は出さない） */
export function postableMons() { return allMons().filter((m) => m.id !== S.active && !m.fav && DB.species[m.species]?.kind !== 'raid').sort((a, b) => b.stats.level - a.stats.level); }
/** ほしい魔獣にえらべる種類（図鑑で見たことのある種類。レイドの子はのぞく） */
export function wantableSpecies() { return Object.values(DB.species).filter((s) => s.no && S.dex[s.id]?.seen && s.kind !== 'raid').sort((a, b) => a.no - b.no).map((s) => s.id); }
const monPayload = (mon) => { const m = JSON.parse(JSON.stringify(mon)); m.hp = null; return { mon: m.species, level: m.stats.level, data: m }; };
function receiveMon(data, from) {
  const m = JSON.parse(JSON.stringify(data));
  m.id = uid('m');
  m.capture = { ...(m.capture || {}), kind: 'trade', from, at: Date.now() };
  m.affection = Math.min(m.affection || 0, 10);
  m.fav = false; m.hp = null;
  addMonster(m);
  return m;
}
const restore = (give) => { if (give.data) S.monsters[give.data.id] = give.data; else if (give.item) addItem(give.item, give.n || 1); };

/** 自分の申し出を出す（出す魔獣は預ける。3つまで）→ { ok, reason } */
export async function postOffer(desk, mon, want) {
  if (!desk || !desk.post) return { ok: false, reason: 'オンラインにつながっていない' };
  if (!mon || !S.monsters[mon.id] || mon.id === S.active || mon.fav) return { ok: false, reason: '出す魔獣をえらんでね' };
  if ((S.trade.mine || []).length >= 3) return { ok: false, reason: '申し出は3つまで' };
  const give = monPayload(mon);
  removeMonster(mon.id);
  save();
  try {
    const r = await desk.post({ give, want, who: { name: S.player.name, title: S.player.title || '' } });
    if (!r || !r.ok) throw new Error('post');
    (S.trade.mine ||= []).push({ rid: r.id, give, want, at: Date.now() });
    save();
    return { ok: true };
  } catch (e) {
    console.warn(e);
    restore(give); save();
    return { ok: false, reason: 'つながらなかった。もう一度ためしてね' };
  }
}
/** 自分の申し出を取り下げる（まだ成立していなければ、預けた魔獣がもどる） */
export async function cancelOffer(desk, rid) {
  const o = (S.trade.mine || []).find((x) => x.rid === rid);
  if (!o || !desk) return { ok: false };
  const r = await desk.cancel(rid);
  if (!r || !r.ok) return { ok: false, reason: 'もう交換が成立していた（受け取り箱に届きます）' };
  S.trade.mine = S.trade.mine.filter((x) => x !== o);
  restore(o.give);
  save();
  return { ok: true };
}
/** 自分の申し出に応じてくれた人から届いた中身を受け取る → [{ fromName, got }] */
export async function collectInbox(desk) {
  if (!desk || !desk.inbox) return [];
  const list = await desk.inbox();
  for (const x of list) {
    const g = x.got || {};
    if (g.data) receiveMon(g.data, x.fromName);
    else if (g.item) addItem(g.item, g.n || 1);
    S.trade.mine = (S.trade.mine || []).filter((m) => m.rid !== x.rid);
    S.trade.trades = (S.trade.trades || 0) + 1;
  }
  if (list.length) save();
  return list;
}
/** ほかのプレイヤーの申し出に応じる → { ok, got } */
export async function acceptRemote(desk, o, mon = null) {
  const c = canAccept(o);
  if (!c.ok) return { ok: false, reason: c.reason };
  let give;
  if (o.want.mon) {
    if (!mon || mon.species !== o.want.mon || mon.id === S.active || mon.fav || !S.monsters[mon.id]) return { ok: false, reason: '出す魔獣をえらんでね' };
    give = monPayload(mon);
    removeMonster(mon.id);
  } else { give = { item: o.want.item, n: o.want.n }; addItem(give.item, -give.n); }
  save();
  let r;
  try { r = await desk.accept(o.rid, { give, name: S.player.name }); } catch (e) { console.warn(e); r = { ok: false, reason: 'つながらなかった。もう一度ためしてね' }; }
  if (!r || !r.ok) { restore(give); save(); return { ok: false, reason: (r && r.reason) || '交換できなかった' }; }
  const got = {};
  if (r.got && r.got.data) got.mon = receiveMon(r.got.data, o.who.name);
  else if (r.got && r.got.item) { addItem(r.got.item, r.got.n || 1); got.item = r.got.item; got.n = r.got.n || 1; }
  o.done = true;
  S.trade.trades = (S.trade.trades || 0) + 1;
  save();
  return { ok: true, got };
}

/** 申し出の文（「ほしい」「あげる」） */
export function sideText(side) {
  if (side.mon) return DB.species[side.mon]?.name || side.mon;
  const it = DB.items[side.item];
  return `${it ? it.name : side.item}${side.n > 1 ? ' ×' + side.n : ''}`;
}
export { monName };
