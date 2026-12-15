// 取引所（段階G）：オークションではなく「固定価格の早いもの順」
//   ・出品料2%（戻らない）・出品から60秒は見るだけ・同じ2秒に買おうとしたら抽選・売れたら税5%を引いて「売上箱」へ
//   ・48時間で売れ残りは手元にもどる・値段は基準の0.5〜3倍・最近10件の平均と最安値・まとめて10こまで・1日20件まで
//   ・ひとりのとき：AIの旅の商人が3時間ごとに出品し、自分の出品は値段が基準に近いほど早くAIが買う
//   ・NPC（ペンネ）：いつもの品（毎日）・めずらしい品（4時間ごと・数に限り）・引きとりは基準の40%
//   ・Firebase のときは net.api.market（list・post・buy・take・cancel・collect）の出品もまざる
import { DB } from './data.js';
import { S, addItem, addMoney, addMonster, itemCount, bossBeaten, unlocked, save, allMons } from './state.js';
import { createMonster } from './monster.js';
import { rng, uid } from '../core/util.js';
import { aiPerson, hashStr, dayKey, dayIndex } from './online.js';
import { net } from '../net/net.js';

const MIN = 60e3, H = 3600e3;
export const M_RULES = { fee: 0.02, tax: 0.05, lock: 60e3, lottery: 2000, expire: 48 * H, lo: 0.5, hi: 3, batch: 10, perDay: 20, npcBuy: 0.4, aiSlot: 3 * H, rareSlot: 4 * H };
const R = M_RULES;

const NO_LIST = new Set(['key', 'ticket']);
const FIXED_BASE = { mirror_cloth: 800, bond_shard: 120, charm: 1200 };

const MK = () => S.online.market;
const isOnline = () => net.mode === 'firebase' && !!net.api?.market;

// ---------------------------------------------------------------- 進み具合
/** 倒したボスのいちばん奥の世界（連続して倒した数） */
export function beatenMax() { let w = 0; while (w < 8 && bossBeaten(w + 1)) w++; return w; }
/** 魔獣・素材を出す世界の上限（ボスを倒した世界まで。最低でも世界2） */
const shopWorld = () => Math.max(2, beatenMax());

// ---------------------------------------------------------------- 基準の値段
/** 道具1つの基準の値段 */
export function basePrice(id) {
  const it = DB.items[id];
  if (!it) return 0;
  if (FIXED_BASE[id]) return FIXED_BASE[id];
  if (it.price > 0) return it.price;
  if (it.sell > 0) return Math.round(it.sell * 2.5);
  if ((it.kind === 'material' || it.kind === 'fuel') && it.world) return 30 + 30 * it.world;
  return 100;
}
/** 魔獣の基準の値段：種類（世界）・レベル・評価・凸・色ちがい・突然変異・めずらしい技 */
export function monBase(mon) {
  const sp = DB.species[mon.species] || {};
  const w = Math.min(9, sp.world || 1);
  let v = (150 + 100 * w) * (1 + (mon.stats?.level || 1) / 25);
  v *= { S: 1.5, A: 1.2 }[mon.capture?.grade] || 1;
  v *= 1 + 0.12 * Math.min(50, mon.stats?.totsu || 0);
  if (mon.appearance?.shiny) v *= 4; else if (mon.appearance?.mutation) v *= 2.5;
  if (mon.stats?.rare) v *= 1.4;
  if (sp.kind === 'boss' || sp.kind === 'multi' || sp.kind === 'gacha' || sp.fusionOnly) v *= 2.5;
  return Math.max(100, Math.round(v / 10) * 10);
}
const baseOf = (l) => (l.mon ? monBase(l.mon) : basePrice(l.item));
/** 出品できる値段の範囲 [下限, 上限]（1つあたり） */
export function priceRange(base) { return [Math.max(1, Math.ceil(base * R.lo)), Math.max(1, Math.floor(base * R.hi))]; }
export function listingFee(total) { return Math.max(1, Math.ceil(total * R.fee)); }
export function afterTax(total) { return Math.floor(total * (1 - R.tax)); }

/** AIの買い手が1つ買うまでの見こみ（分）。基準の値段なら約20分、安いとすぐ、高いと何日も */
export function aiMinutes(ratio) { return Math.max(1.5, 20 * Math.exp(4 * (ratio - 1))); }
export function speedText(ratio) {
  const m = aiMinutes(ratio);
  if (m < 4) return 'すぐに売れそう';
  if (m < 45) return `${Math.round(m / 5) * 5 || 5}分くらいで売れそう`;
  if (m < 300) return `${Math.round(m / 60)}時間くらいで売れそう`;
  if (m < 1500) return '半日〜1日かかりそう';
  if (m < 2880) return '期限までに売れるかどうか…';
  return 'この値段では、なかなか売れない';
}

// ---------------------------------------------------------------- 出品できるもの
export function canListItem(id) {
  const it = DB.items[id];
  if (!it) return { ok: false, reason: '' };
  if (NO_LIST.has(it.kind) || id === 'gacha_ticket') return { ok: false, reason: '大事な品は出品できない' };
  return { ok: true };
}
export function canListMon(mon) {
  if (!mon) return { ok: false, reason: '' };
  const sp = DB.species[mon.species] || {};
  if (mon.capture?.kind === 'starter') return { ok: false, reason: '最初の相棒は出せない' };
  if (mon.id === S.active || S.party.includes(mon.id)) return { ok: false, reason: 'パーティにいる子は出せない' };
  if (mon.fav) return { ok: false, reason: 'お気に入り（♥）は出せない' };
  if (sp.kind === 'raid' || mon.capture?.kind === 'raid') return { ok: false, reason: 'レイドの子は取引できない' };
  return { ok: true };
}
/** 出品できる持ち物 [{ id, n, base }] と、魔獣のリスト（出せない理由つき） */
export function listable() {
  const items = Object.entries(S.items || {}).filter(([id, n]) => n > 0 && canListItem(id).ok).map(([id, n]) => ({ id, n, base: basePrice(id) }));
  const order = { material: 0, fuel: 1, food: 2, train: 3, lantern: 4, trap: 5, totsu: 6, tool: 7 };
  items.sort((a, b) => (order[DB.items[a.id].kind] ?? 9) - (order[DB.items[b.id].kind] ?? 9) || b.base - a.base);
  const mons = allMons().map((m) => ({ mon: m, ...canListMon(m), base: monBase(m) })).sort((a, b) => (b.ok - a.ok) || b.base - a.base);
  return { items, mons };
}

// ---------------------------------------------------------------- 1日の出品数
export function postedToday() { const M = MK(); if (M.day !== dayKey()) { M.day = dayKey(); M.posted = 0; } return M.posted; }

// ---------------------------------------------------------------- 最近の取引の値段
function pseudoHist(key, base) {
  const r = rng(hashStr(key) ^ (dayIndex() * 2654435761));
  return Array.from({ length: 10 }, () => Math.max(1, Math.round(base * (0.82 + 0.5 * r() * r() + 0.08 * r()))));
}
/** 最近10件の平均と最安値 */
export function recent(key, base) {
  const real = (MK().hist || {})[key] || [];
  const all = [...real, ...pseudoHist(key, base)].slice(0, 10);
  return { avg: Math.round(all.reduce((a, b) => a + b, 0) / all.length), min: Math.min(...all), n: all.length };
}
function pushHist(key, price) {
  const Hh = (MK().hist ||= {});
  const a = (Hh[key] ||= []);
  a.unshift(price);
  if (a.length > 10) a.length = 10;
}
export const histKey = (l) => (l.mon ? 'mon:' + l.mon.species : l.item);

// ---------------------------------------------------------------- 自分の出品
function logIt(text) { const L = (MK().log ||= []); L.unshift({ t: Date.now(), text }); if (L.length > 40) L.length = 40; }
function noticeSelf(text) { import('./notice.js').then((N) => N.notify('market', text)).catch(() => {}); }

/** 道具を出品する（n こ・1つ price G）→ { ok, reason, listing } */
export function postItem(id, n, price) {
  const c = canListItem(id);
  if (!c.ok) return c;
  n = Math.floor(n); price = Math.floor(price);
  if (n < 1 || n > R.batch) return { ok: false, reason: `1〜${R.batch}こまで` };
  if (itemCount(id) < n) return { ok: false, reason: '数が足りない' };
  return post({ item: id, n, price });
}
/** 魔獣を出品する */
export function postMon(mon, price) {
  const c = canListMon(mon);
  if (!c.ok) return c;
  return post({ mon, n: 1, price: Math.floor(price) });
}
function post({ item = null, mon = null, n, price }) {
  const base = mon ? monBase(mon) : basePrice(item);
  const [lo, hi] = priceRange(base);
  if (!(price >= lo && price <= hi)) return { ok: false, reason: `値段は ${lo.toLocaleString()}〜${hi.toLocaleString()}G のあいだ` };
  if (postedToday() >= R.perDay) return { ok: false, reason: `今日はもう${R.perDay}件出品した（朝4時に戻ります）` };
  const fee = listingFee(price * n);
  if (S.money < fee) return { ok: false, reason: `出品料 ${fee}G が足りない` };
  addMoney(-fee);
  const now = Date.now();
  const l = { id: uid('L'), item, mon: null, n, n0: n, price, base, at: now, exp: now + R.expire, sold: 0, fee };
  if (mon) {
    l.mon = JSON.parse(JSON.stringify(mon));
    delete S.monsters[mon.id];
    S.party = S.party.filter((x) => x !== mon.id);
  } else addItem(item, -n);
  MK().listings.push(l);
  MK().posted = postedToday() + 1;
  logIt(`出品：${nameOf(l)}${n > 1 ? ' ×' + n : ''}（1つ${price.toLocaleString()}G・出品料${fee}G）`);
  save();
  if (isOnline()) net.api.market.post(publicListing(l)).then((rid) => { l.rid = rid; save(); }).catch((e) => console.warn('market post', e));
  return { ok: true, listing: l, fee };
}
/** Firebase に出す形（自分の名前・出品の中身だけ） */
function publicListing(l) { return { item: l.item, mon: l.mon, n: l.n, price: l.price, at: l.at, exp: l.exp, by: { name: S.player.name, title: S.player.title || '' } }; }

/** 売れ残りを手元にもどす */
function giveBack(l, n) {
  if (n <= 0) return;
  if (l.mon) { S.monsters[l.mon.id] = l.mon; }
  else addItem(l.item, n);
}
/** 取り下げる（出品料は戻らない） */
export async function cancel(lid) {
  const M = MK();
  const l = M.listings.find((x) => x.id === lid);
  if (!l) return { ok: false };
  if (l.rid && isOnline()) {
    try { const r = await net.api.market.cancel(l.rid); if (r && typeof r.n === 'number') l.n = r.n; } catch (e) { console.warn(e); }
  }
  giveBack(l, l.n);
  M.listings = M.listings.filter((x) => x !== l);
  logIt(`取り下げ：${nameOf(l)}${l.n > 1 ? ' ×' + l.n : ''}`);
  save();
  return { ok: true, n: l.n };
}
/** 売上箱のお金を受け取る */
export function collect() {
  const M = MK();
  const g = M.box || 0;
  if (g <= 0) return 0;
  addMoney(g);
  M.box = 0; M.boxN = 0;
  save();
  return g;
}

/** 自分の出品が売れた（AIの買い手・ほかのプレイヤー） */
function sold(l, k, buyer) {
  if (k <= 0) return;
  k = Math.min(k, l.n);
  l.n -= k; l.sold += k;
  const g = afterTax(l.price * k);
  const M = MK();
  M.box = (M.box || 0) + g; M.boxN = (M.boxN || 0) + k;
  pushHist(histKey(l), l.price);
  logIt(`売れた：${nameOf(l)}${k > 1 ? ' ×' + k : ''} → 売上箱へ ${g.toLocaleString()}G（${buyer}）`);
  noticeSelf(`取引所：${nameOf(l)}${k > 1 ? ' ×' + k : ''}が売れた！ 売上箱に${g.toLocaleString()}G`);
}

/** 時間を進める：AIの買い手・期限切れ・オンラインの売上の受け取り。返り値は できごとの数 */
let lastRemote = 0;
export async function tick(now = Date.now()) {
  if (!S || !S.online) return 0;
  const M = MK();
  const from = M.last || now;
  let ev = 0;
  for (const l of [...M.listings]) {
    // AIの買い手（ポアソン：基準に近いほど早い）
    const a = Math.max(from, l.at + R.lock), b = Math.min(now, l.exp);
    if (b > a && l.n > 0) {
      const lam = (b - a) / (aiMinutes(l.price / (l.base || baseOf(l))) * MIN);
      let k = 0, p = Math.exp(-lam), s = p, u = Math.random();
      while (u > s && k < l.n) { k++; p *= lam / k; s += p; }
      if (k > 0) {
        if (l.rid && isOnline()) { try { const r = await net.api.market.take(l.rid, k); k = r?.n ?? k; } catch (e) { k = 0; } }
        if (k > 0) { sold(l, k, 'AIの旅の商人'); ev++; }
      }
    }
    if (l.n <= 0) { M.listings = M.listings.filter((x) => x !== l); continue; }
    if (now >= l.exp) {
      if (l.rid && isOnline()) { try { const r = await net.api.market.cancel(l.rid); if (r && typeof r.n === 'number') l.n = r.n; } catch (_) { /* */ } }
      giveBack(l, l.n);
      M.listings = M.listings.filter((x) => x !== l);
      logIt(`期限切れ：${nameOf(l)}${l.n > 1 ? ' ×' + l.n : ''} が手元にもどった`);
      noticeSelf(`取引所：${nameOf(l)}が48時間で売れなかったので、手元にもどった`);
      ev++;
    }
  }
  M.last = now;
  // オンライン：ほかのプレイヤーが買った分の売上（5分ごと、または取引所を開いたとき）
  if (isOnline() && now - lastRemote > 5 * MIN) {
    lastRemote = now;
    try {
      const sales = await net.api.market.collect();
      for (const s of sales || []) {
        const l = M.listings.find((x) => x.rid && x.rid === s.rid);
        if (l) sold(l, s.n, s.buyer || 'ほかの魔獣使い');
        else { M.box += afterTax(s.price * s.n); M.boxN += s.n; logIt(`売れた：${s.name || '出品'} ×${s.n}（${s.buyer || 'ほかの魔獣使い'}）`); }
        ev++;
      }
    } catch (e) { console.warn('market collect', e); }
  }
  if (ev) save();
  return ev;
}
export function forceRemote() { lastRemote = 0; }

// ---------------------------------------------------------------- AIの旅の商人の出品（3時間ごと）
function seeded(r, f) { const M0 = Math.random; Math.random = r; try { return f(); } finally { Math.random = M0; } }
function itemPool() {
  const maxW = shopWorld();
  const pool = [];
  for (const it of Object.values(DB.items)) {
    if (!canListItem(it.id).ok) continue;
    let w = 0;
    if (it.kind === 'material' || it.kind === 'fuel') w = it.world ? (it.world <= maxW ? 3 : 0) : (it.id === 'bond_shard' ? 0.8 : 0.3);
    else if (it.kind === 'food') w = unlocked(it.unlock) ? 1.4 : 0;
    else if (it.kind === 'train') w = it.price > 0 ? 1.4 : 0.15;
    else if (it.kind === 'lantern') w = unlocked(it.unlock) ? (it.world ? 0.7 : 1.2) : 0;
    else if (it.kind === 'trap') w = S.flags.trapLearned ? 1 : 0;
    else if (it.kind === 'junk') w = 0.5;
    else if (it.kind === 'totsu') w = it.totsu > 1 ? 0.04 : 0.25;
    else if (it.kind === 'tool') w = it.id === 'charm' ? 0.3 : 0.12;
    else if (it.kind === 'heal' || it.kind === 'revive') w = 0.8;
    else if (it.kind === 'lure') w = 0.4;
    if (w > 0) pool.push([it.id, w]);
  }
  return pool;
}
function wildList(maxW) {
  return Object.values(DB.species).filter((s) => s.no && s.spawn !== null && !['boss', 'gacha', 'multi', 'raid'].includes(s.kind) && !s.fusionOnly && (s.world || 1) <= maxW).map((s) => s.id);
}
function topLevel() { return allMons().reduce((a, m) => Math.max(a, m.stats.level), 5); }
function wpick(r, pool) { const t = pool.reduce((a, p) => a + p[1], 0); let x = r() * t; for (const p of pool) { x -= p[1]; if (x <= 0) return p[0]; } return pool[pool.length - 1][0]; }

const slotCache = new Map();
function aiSlot(slot) {
  const key = slot + ':' + shopWorld() + ':' + (S.player?.name || '');
  if (slotCache.has(key)) return slotCache.get(key);
  const r = rng((Math.imul(slot, 2654435761) ^ hashStr(S.player?.name || '')) >>> 0);
  const t0 = slot * R.aiSlot;
  const out = [];
  const pool = itemPool();
  const n = 16 + Math.floor(r() * 9);
  for (let i = 0; i < n && pool.length; i++) {
    const id = wpick(r, pool);
    const it = DB.items[id];
    const base = basePrice(id);
    const bulk = it.kind === 'material' || it.kind === 'fuel' || it.kind === 'food' || it.kind === 'junk' || it.kind === 'heal';
    const cnt = bulk ? 2 + Math.floor(r() * 9) : (it.kind === 'totsu' || it.kind === 'tool' ? 1 : 1 + Math.floor(r() * 4));
    const ratio = r() < 0.16 ? 0.6 + r() * 0.2 : 0.85 + r() * r() * 0.85;
    const [lo, hi] = priceRange(base);
    const price = Math.min(hi, Math.max(lo, Math.round(base * ratio)));
    out.push(aiListing(r, slot, i, t0, { item: id, n: cnt, price, base }));
  }
  // 魔獣（ボスを倒した世界の野の魔獣。ときどき色ちがい・めずらしい技）
  const wild = wildList(shopWorld());
  const nm = 2 + Math.floor(r() * 3);
  for (let i = 0; i < nm && wild.length; i++) {
    const sp = wild[Math.floor(r() * wild.length)];
    const lv = Math.max(3, Math.min(DB.bal.levelCap, topLevel() - Math.floor(r() * 9)));
    const g = r() < 0.08 ? 'S' : r() < 0.4 ? 'A' : 'B';
    const shiny = r() < 0.04;
    const mon = seeded(r, () => createMonster(sp, { level: lv, grade: g, kind: 'trade', shiny, mutation: !shiny && r() < 0.02 }));
    if (r() < 0.12 && !mon.stats.rare) seeded(r, () => { const others = Object.values(DB.species).filter((o) => o.id !== sp && !['boss', 'gacha', 'raid'].includes(o.kind)); mon.stats.rare = others[Math.floor(r() * others.length)].skills[0]; });
    const base = monBase(mon);
    const [lo, hi] = priceRange(base);
    const price = Math.min(hi, Math.max(lo, Math.round(base * (0.85 + r() * 0.6) / 10) * 10));
    out.push(aiListing(r, slot, 100 + i, t0, { mon, n: 1, price, base }));
  }
  slotCache.set(key, out);
  if (slotCache.size > 6) slotCache.delete(slotCache.keys().next().value);
  return out;
}
function aiListing(r, slot, i, t0, o) {
  const P = aiPerson((Math.imul(slot + 7, 40503) + i * 977) >>> 0);
  const at = t0 + r() * R.aiSlot * 0.85;
  const life = Math.min(R.expire, R.lock + aiMinutes(o.price / o.base) * MIN * (2 + 6 * r()) * Math.max(1, o.n / 2));
  return { id: `a${slot}_${i}`, ai: true, seller: P.name, sellerTitle: P.title, at, goneAt: at + life, exp: at + R.expire, ...o };
}
/** いま取引所に並んでいるAIの出品（残りの数つき） */
function aiVisible(now) {
  const slot = Math.floor(now / R.aiSlot);
  const M = MK();
  if (!M.ai || M.ai.slot < slot - 1) M.ai = { slot, got: {} };
  if (M.ai.slot !== slot) { const keep = {}; for (const [k, v] of Object.entries(M.ai.got)) if (k.startsWith('a' + (slot - 1) + '_')) keep[k] = v; M.ai = { slot, got: keep }; }
  const out = [];
  for (const s of [slot - 1, slot]) {
    for (const l of aiSlot(s)) {
      if (l.at > now || now >= l.goneAt) continue;
      let left = l.n;
      const open = l.at + R.lock;
      if (now > open) left = l.n - Math.floor(l.n * (now - open) / Math.max(1, l.goneAt - open));
      left -= M.ai.got[l.id] || 0;
      if (left <= 0) continue;
      out.push({ ...l, n: left });
    }
  }
  return out;
}

// ---------------------------------------------------------------- NPC（ペンネ）の品
/** いつもの品：毎日同じ（ボスを倒した世界の素材・燃料・絆のかけら）。1日の数に限り */
export function npcStaples() {
  const day = dayKey();
  const M = MK();
  if (!M.npc || M.npc.day !== day) M.npc = { day, got: {} };
  const maxW = shopWorld();
  const out = [];
  for (const it of Object.values(DB.items)) {
    if ((it.kind === 'material' || it.kind === 'fuel') && it.world && it.world <= maxW) out.push({ id: 'n_' + it.id, item: it.id, stock: it.kind === 'fuel' ? 3 : 5, price: Math.round(basePrice(it.id) * 1.25) });
  }
  out.push({ id: 'n_bond_shard', item: 'bond_shard', stock: 3, price: Math.round(basePrice('bond_shard') * 1.25) });
  for (const o of out) o.left = Math.max(0, o.stock - (M.npc.got[o.id] || 0));
  return out;
}
const RARE_ITEMS = [['mirror_cloth', 1], ['kizuna_star', 1], ['lantern_gold', 3], ['charm', 1], ['elixir', 1]];
/** めずらしい品：4時間ごとに入れかわる3つ（色ちがいの魔獣・めずらしい技の魔獣・めずらしい道具）。早いもの順 */
const rareCache = new Map();
export function npcRares(now = Date.now()) {
  const slot = Math.floor(now / R.rareSlot);
  const M = MK();
  if (!M.rare || M.rare.slot !== slot) M.rare = { slot, got: {} };
  const key = slot + ':' + shopWorld() + ':' + (S.player?.name || '');
  let list = rareCache.get(key);
  if (!list) {
    const r = rng((Math.imul(slot, 97) ^ 0x5bd1e995 ^ hashStr(S.player?.name || '')) >>> 0);
    const wild = wildList(shopWorld());
    const t0 = slot * R.rareSlot;
    const lv = Math.max(5, Math.min(DB.bal.levelCap, topLevel() - 3));
    list = [];
    if (wild.length) {
      const a = wild[Math.floor(r() * wild.length)];
      const m1 = seeded(r, () => createMonster(a, { level: lv, grade: 'B', kind: 'trade', shiny: true }));
      list.push({ id: `r${slot}_0`, mon: m1, n: 1, price: monBase(m1), label: '色ちがい', snipeAt: t0 + (0.55 + 0.6 * r()) * R.rareSlot });
      const b = wild[Math.floor(r() * wild.length)];
      const m2 = seeded(r, () => createMonster(b, { level: lv, grade: 'A', kind: 'trade', shiny: false, mutation: false }));
      if (!m2.stats.rare) { const others = Object.values(DB.species).filter((o) => o.id !== b && !['boss', 'gacha', 'raid'].includes(o.kind)); m2.stats.rare = others[Math.floor(r() * others.length)].skills[0]; if (m2.stats.equip.length < 2) m2.stats.equip.push(m2.stats.rare); }
      list.push({ id: `r${slot}_1`, mon: m2, n: 1, price: monBase(m2), label: 'めずらしい技', snipeAt: t0 + (0.6 + 0.6 * r()) * R.rareSlot });
    }
    const [it, cnt] = RARE_ITEMS[Math.floor(r() * RARE_ITEMS.length)];
    list.push({ id: `r${slot}_2`, item: it, n: cnt, price: Math.round(basePrice(it) * cnt * 1.1), label: 'めずらしい品', snipeAt: t0 + (0.7 + 0.6 * r()) * R.rareSlot });
    rareCache.set(key, list);
    if (rareCache.size > 4) rareCache.delete(rareCache.keys().next().value);
  }
  return { list: list.map((x) => ({ ...x, soldOut: !!M.rare.got[x.id] || now > x.snipeAt, mine: !!M.rare.got[x.id] })), next: (slot + 1) * R.rareSlot };
}

// ---------------------------------------------------------------- 買う
const remoteCache = { t: 0, list: [] };
/** オンラインのほかのプレイヤーの出品（30秒ためておく） */
export async function remoteListings(force = false) {
  if (!isOnline()) return [];
  if (!force && Date.now() - remoteCache.t < 30e3) return remoteCache.list;
  try {
    const list = await net.api.market.list();
    const mine = new Set(MK().listings.map((l) => l.rid).filter(Boolean));
    remoteCache.list = (list || []).filter((l) => !mine.has(l.rid) && l.n > 0 && Date.now() < l.exp).map((l) => ({ ...l, id: 'p_' + l.rid, seller: l.by?.name || '魔獣使い', sellerTitle: l.by?.title || '', base: l.mon ? monBase(l.mon) : basePrice(l.item) }));
    remoteCache.t = Date.now();
  } catch (e) { console.warn('market list', e); }
  return remoteCache.list;
}
/** 取引所に並んでいる出品（自分以外）。now より前に出たものだけ */
export async function marketListings(now = Date.now()) {
  const list = [...aiVisible(now), ...(await remoteListings())];
  return list.filter((l) => (l.item && DB.items[l.item]) || (l.mon && DB.species[l.mon.species]));
}
/** 道具ごとにまとめる（魔獣は1体ずつ） */
export function groupListings(list) {
  const by = new Map();
  const mons = [];
  for (const l of list) {
    if (l.mon) { mons.push(l); continue; }
    const g = by.get(l.item) || { item: l.item, list: [], units: 0, buyable: 0, min: Infinity };
    g.list.push(l); g.units += l.n;
    by.set(l.item, g);
  }
  const now = Date.now();
  for (const g of by.values()) {
    g.list.sort((a, b) => a.price - b.price || a.at - b.at);
    const open = g.list.filter((l) => now >= l.at + R.lock);
    g.buyable = open.reduce((a, l) => a + l.n, 0);
    g.min = open.length ? open[0].price : g.list[0].price;
    g.lockLeft = open.length ? 0 : Math.min(...g.list.map((l) => l.at + R.lock - now));
  }
  return { items: [...by.values()], mons: mons.sort((a, b) => a.price - b.price) };
}

/** 同じ2秒に、ほかの買い手も押した？（ひとりのとき：安い出品ほど起きやすい）→ 抽選に負けたら true */
function lostLottery(l) {
  const ratio = l.price / (l.base || baseOf(l));
  const rival = ratio < 0.8 ? 0.28 : ratio < 0.95 ? 0.1 : 0.03;
  return Math.random() < rival && Math.random() < 0.5;
}

/** 1つの出品から k こ買う → { ok, reason, got, lottery } */
export async function buy(l, k = 1) {
  const now = Date.now();
  if (now < l.at + R.lock) return { ok: false, reason: `出品したての品は、あと${Math.ceil((l.at + R.lock - now) / 1000)}秒は見るだけです` };
  k = Math.max(1, Math.min(k, l.n, R.batch));
  const cost = l.price * k;
  if (S.money < cost) return { ok: false, reason: 'お金が足りない' };
  if (l.ai) {
    const cur = aiVisible(now).find((x) => x.id === l.id);
    if (!cur || cur.n < k) return { ok: false, reason: 'ひと足ちがいで、ほかの人が買っていった' };
    if (lostLottery(l)) {
      MK().ai.got[l.id] = (MK().ai.got[l.id] || 0) + cur.n;     // ほかの人のものになった
      save();
      return { ok: false, lottery: true, reason: '同じ2秒のあいだに、ほかの人も買おうとした！ 抽選の結果……ざんねん、ほかの人のものになった' };
    }
    MK().ai.got[l.id] = (MK().ai.got[l.id] || 0) + k;
  } else if (l.rid) {
    try {
      const r = await net.api.market.buy(l.rid, k, { name: S.player.name });
      if (!r || !r.ok) return { ok: false, lottery: !!r?.lottery, reason: r?.lottery ? '同じ2秒のあいだに、ほかの人も買おうとした！ 抽選の結果……ざんねん' : 'ひと足ちがいで、ほかの人が買っていった' };
      k = r.n || k;
      remoteCache.t = 0;
    } catch (e) { console.warn(e); return { ok: false, reason: 'つながらなかった。もう一度ためしてね' }; }
  } else return { ok: false, reason: '' };
  addMoney(-l.price * k);
  const got = receiveGoods(l, k);
  pushHist(histKey(l), l.price);
  logIt(`買った：${nameOf(l)}${k > 1 ? ' ×' + k : ''}（${(l.price * k).toLocaleString()}G・${l.seller}）`);
  save();
  return { ok: true, got, n: k, cost: l.price * k };
}
function receiveGoods(l, k) {
  if (l.mon) {
    const m = JSON.parse(JSON.stringify(l.mon));
    m.id = uid('m');
    m.capture = { ...(m.capture || {}), kind: 'trade', from: l.seller || '取引所', at: Date.now() };
    m.affection = Math.min(m.affection || 0, 10);
    m.hp = null;
    addMonster(m);
    return { mon: m };
  }
  addItem(l.item, k);
  return { item: l.item, n: k };
}
/** まとめ買い：同じ道具を安い順に最大10こ（確認は1回）→ { ok, n, cost, reason } */
export async function bulkBuy(group, want) {
  want = Math.min(R.batch, want);
  const now = Date.now();
  let n = 0, cost = 0, lostLot = false;
  for (const l of group.list) {
    if (n >= want) break;
    if (now < l.at + R.lock) continue;
    const k = Math.min(l.n, want - n);
    if (S.money < l.price * k) break;
    const r = await buy(l, k);
    if (r.ok) { n += r.n; cost += r.cost; } else if (r.lottery) lostLot = true;
  }
  return { ok: n > 0, n, cost, lottery: lostLot, reason: n ? '' : 'お金が足りないか、買える品がない' };
}
/** 「まとめ買い」の合計の見つもり（安い順に want こ） */
export function bulkQuote(group, want) {
  const now = Date.now();
  let n = 0, cost = 0;
  for (const l of group.list) { if (n >= want) break; if (now < l.at + R.lock) continue; const k = Math.min(l.n, want - n); n += k; cost += k * l.price; }
  return { n, cost };
}
/** NPCの品を買う（いつもの品・めずらしい品） */
export function buyNpc(o, k = 1, rare = false) {
  const M = MK();
  if (rare) {
    const cur = npcRares().list.find((x) => x.id === o.id);
    if (!cur || cur.soldOut) return { ok: false, reason: '売り切れ' };
    if (S.money < o.price) return { ok: false, reason: 'お金が足りない' };
    addMoney(-o.price);
    M.rare.got[o.id] = true;
    const got = receiveGoods({ ...o, seller: 'ペンネ' }, o.n);
    logIt(`めずらしい品：${nameOf(o)}（${o.price.toLocaleString()}G）`);
    save();
    return { ok: true, got };
  }
  const cur = npcStaples().find((x) => x.id === o.id);
  k = Math.min(k, cur ? cur.left : 0);
  if (k <= 0) return { ok: false, reason: '今日の分は売り切れ' };
  if (S.money < o.price * k) return { ok: false, reason: 'お金が足りない' };
  addMoney(-o.price * k);
  M.npc.got[o.id] = (M.npc.got[o.id] || 0) + k;
  addItem(o.item, k);
  save();
  return { ok: true, n: k, cost: o.price * k };
}
/** ペンネに引きとってもらう（基準の40%） */
export function npcBuyPrice(id) { return Math.max(1, Math.floor(basePrice(id) * R.npcBuy)); }
export function npcBuyMonPrice(mon) { return Math.max(10, Math.floor(monBase(mon) * R.npcBuy / 10) * 10); }
export function sellToNpc(id, n) {
  if (!canListItem(id).ok) return 0;
  n = Math.min(n, itemCount(id));
  if (n <= 0) return 0;
  const g = npcBuyPrice(id) * n;
  addItem(id, -n); addMoney(g);
  logIt(`ペンネに売った：${DB.items[id].name}${n > 1 ? ' ×' + n : ''}（${g.toLocaleString()}G）`);
  save();
  return g;
}
export function sellMonToNpc(mon) {
  if (!canListMon(mon).ok) return 0;
  const g = npcBuyMonPrice(mon);
  delete S.monsters[mon.id];
  S.party = S.party.filter((x) => x !== mon.id);
  addMoney(g);
  logIt(`ペンネに売った：${DB.species[mon.species].name} Lv.${mon.stats.level}（${g.toLocaleString()}G）`);
  save();
  return g;
}

// ---------------------------------------------------------------- 名前
export function nameOf(l) {
  if (l.mon) return `${l.mon.nickname || DB.species[l.mon.species]?.name || '魔獣'} Lv.${l.mon.stats?.level || 1}`;
  return DB.items[l.item]?.name || l.item;
}
