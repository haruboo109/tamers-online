// セーブデータ（端末内に保存。将来は Firebase の users/{uid}/... にそのまま移せる形）
import { DB, DEX_ORDER, lanternTypes, worldSpecies } from './data.js';
import { createMonster, upgradeMon } from './monster.js';

// ?slot=2 などで開くと、別のセーブ（2人目の魔獣使い）で遊べる（同じ端末の2つのタブで対戦を試すため）
export const SAVE_SLOT = (() => { try { const s = new URLSearchParams(location.search).get('slot'); return s && /^[2-9]$/.test(s) ? s : ''; } catch (_) { return ''; } })();
const KEY = 'tamers-online.save' + (SAVE_SLOT ? '.slot' + SAVE_SLOT : '');
const VERSION = 4;

export let S = null;   // 遊んでいるデータ

const defPrefs = () => ({ lantern: 'lantern', favs: [], shopLast: {}, box: { sort: 'new', filter: '' } });
/** ランク戦：tier 0=見習い 1=銅 2=銀 3=金 4=王者、pts=ランクポイント、opp=練習相手ごとの勝ち数 */
const defRank = () => ({ tier: 0, pts: 0, wins: 0, losses: 0, opp: {}, keeper: {} });
/** ガチャ：pulls=引いた回数、spent=使ったお金、best=出た中でいちばん上のレアリティ（番号）、seen=出たことのある道具、log=ミシック以上の記録 */
const defGacha = () => ({ pulls: 0, spent: 0, best: -1, seen: {}, log: [] });
/** 交換機：sold=両替でもらったお金の合計、trades=交換した回数、offers=AIの魔獣使いの申し出（日ごと） */
const defTrade = () => ({ sold: 0, trades: 0, offers: null, day: 0 });
/**
 * みんなの仕組み（段階G）：
 *  week=いまの週の番号、wk=その週の成績、last=前の週の結果（殿堂）、pvp=対戦のレート、cup=闘技場杯、
 *  market=取引所（自分の出品・売上箱・1日の出品数）、bet=賭け、raid=レイド（週の挑戦回数）、
 *  notices=お知らせの履歴（最近100件）、noticeOff=切ったお知らせの種類、firsts=最初に見つけた記録
 */
export const defOnline = () => ({
  week: 0,
  wk: { contrib: 0, totsu: 0, rateBest: 0, raidBest: 0 },
  last: null,
  hall: [],
  pvp: { rate: 1500, best: 1500, wins: 0, losses: 0, draws: 0, log: [] },
  cup: { wins: 0, best: 0, round: 0 },
  market: { listings: [], box: 0, boxN: 0, day: '', posted: 0, log: [], rare: {} },
  bet: { day: '', spent: 0, streak: 0, won: 0, lost: 0, log: [] },
  raid: { week: 0, tries: 0, clears: 0, best: {} },
  notices: [],
  noticeOff: {},
  firsts: {},
});

export function newGame(player) {
  const B = DB.bal;
  S = {
    version: VERSION, createdAt: Date.now(), updatedAt: Date.now(), playSec: 0,
    player: { name: player.name || 'リオ', hair: player.hair ?? 0, hairColor: player.hairColor || '#6B4226', clothColor: player.clothColor || '#2F4F9A', title: '' },
    money: B.start.money,
    items: { ...B.start.items },
    monsters: {},           // id → 魔獣（users/{uid}/monsters/{id}）
    party: [], active: null,
    dex: {},
    flags: { tutorial: 0, tutorialDone: false, rootGate: false, bossDefeated: false, bossCaught: false, world2Gate: false, hints: {}, talkedDan: false, arenaWins: 0, bossWorld: {}, w1clear: false, discovered: {} },
    world: { scene: 'town', hour: 9.5, weather: 'sunny', weatherLeft: 300, rest: {} },
    rank: defRank(),
    titles: [],             // もらった称号（名前の下に1つ選んで出せる）
    notes: {},              // 合体ノート：'土台の種類+素材の種類' → { best, compat, n }
    read: {},               // 読んだ会話（スキップできる）
    gacha: defGacha(),      // ガチャ：引いた回数・使ったお金・出たもの
    trade: defTrade(),      // 交換機：両替と交換の記録
    online: defOnline(),    // 取引所・賭け・ランキング・対戦・レイド・お知らせ
    prefs: defPrefs(),
    settings: { bgm: 0.6, sfx: 0.8, quality: 'auto', camSens: 1 },
  };
  return S;
}

export function hasSave() { try { return !!localStorage.getItem(KEY); } catch (_) { return false; } }

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    S = migrate(d);
    return S;
  } catch (e) { console.warn('load failed', e); return null; }
}

function migrate(d) {
  if (!d.version) d.version = 1;
  d.flags ||= {}; d.flags.hints ||= {}; d.flags.bossWorld ||= {};
  d.settings ||= { bgm: 0.6, sfx: 0.8, quality: 'auto', camSens: 1 };
  d.world ||= { scene: 'town', hour: 9.5, weather: 'sunny', weatherLeft: 300 };
  d.world.rest ||= {};
  d.prefs = { ...defPrefs(), ...(d.prefs || {}) };
  d.prefs.box ||= { sort: 'new', filter: '' };
  d.flags.discovered ||= {};
  d.rank = { ...defRank(), ...(d.rank || {}) };
  d.titles ||= []; d.notes ||= {}; d.read ||= {};
  d.gacha = { ...defGacha(), ...(d.gacha || {}) };
  d.trade = { ...defTrade(), ...(d.trade || {}) };
  {
    const o = d.online || {}, D = defOnline();
    d.online = { ...D, ...o };
    for (const k of ['wk', 'pvp', 'cup', 'market', 'bet', 'raid']) d.online[k] = { ...D[k], ...(o[k] || {}) };
    d.online.notices ||= []; d.online.noticeOff ||= {}; d.online.firsts ||= {}; d.online.hall ||= [];
  }
  d.player.title ??= '';
  // 版7.2：なくなった種類（レイドのボスの子ども イグニ・コジマ・ピリカ・ツキヒ）の魔獣は、セーブから外す
  if (Object.keys(DB.species || {}).length > 50) {
    d.monsters ||= {};
    for (const [id, m] of Object.entries(d.monsters)) if (!m || !DB.species[m.species]) delete d.monsters[id];
    d.party = (d.party || []).filter((id) => d.monsters[id]);
    if (d.active && !d.monsters[d.active]) d.active = d.party[0] || null;
  }
  for (const m of Object.values(d.monsters || {})) {
    m.inherit ||= []; m.records ||= [];
    m.stats.equip ||= m.stats.learned.slice(0, 2);
    m.stats.fusions ||= 0; m.stats.slotBonus ||= 0;
    m.fav ??= false;
    upgradeMon(m);     // 版7.2：能力は HP とアタック、才能は個体差（％）に
  }
  // 第1弾のセーブ：キャンプは登録ずみにする（もう歩いて通っているので）
  if (d.version < 2) { if (d.flags.tutorialDone) d.world.rest[1] = ['camp']; d.version = 2; }
  if (d.version < 3) d.version = 3;
  if (d.version < 4) d.version = 4;
  return d;
}

export function save() {
  if (!S) return false;
  S.updatedAt = Date.now();
  // 対戦・レイドのあいだは、試合用の写しではなく、本当のパーティを書きこむ
  const data = sandbox ? { ...S, monsters: sandbox.monsters, party: sandbox.party, active: sandbox.active } : S;
  let json;
  try { json = JSON.stringify(data); localStorage.setItem(KEY, json); } catch (e) { console.warn('save failed', e); return false; }
  if (saveHook) { try { saveHook(json); } catch (e) { console.warn('save hook', e); } }
  return true;
}
/** セーブのたびに呼ぶ関数（ログインしているときのクラウドへの引きつぎ：src/game/cloud.js） */
let saveHook = null;
export function setSaveHook(f) { saveHook = f; }
export const SAVE_KEY = KEY;

// ---------------------------------------------------------------- 試合用の写し（対戦・闘技場杯・大会）
// 試合のあいだだけ、パーティを「レベルをそろえた写し」に置きかえる。終わったら元にもどす（体力・経験値は本物に残らない）。
let sandbox = null;
export function inSandbox() { return !!sandbox; }
export function beginSandbox(mons) {
  if (sandbox) endSandbox();
  sandbox = { monsters: S.monsters, party: S.party, active: S.active };
  S.monsters = { ...S.monsters };
  for (const m of mons) S.monsters[m.id] = m;
  S.party = mons.map((m) => m.id);
  S.active = S.party[0] || sandbox.active;
}
export function endSandbox() {
  if (!sandbox) return;
  S.monsters = sandbox.monsters; S.party = sandbox.party; S.active = sandbox.active;
  sandbox = null;
}

export function deleteSave() { try { localStorage.removeItem(KEY); } catch (_) { /* */ } }

// ---------------------------------------------------------------- 魔獣
export function addMonster(mon) {
  S.monsters[mon.id] = mon;
  if (S.party.length < DB.bal.partyMax) S.party.push(mon.id);
  if (!S.active) S.active = mon.id;
  markDex(mon.species, 'caught', mon.capture?.grade);
  return mon;
}
export function removeMonster(id) {
  delete S.monsters[id];
  S.party = S.party.filter((x) => x !== id);
  if (S.active === id) S.active = S.party[0] || null;
}
export function activeMon() { return S.monsters[S.active] || null; }
export function partyMons() { return S.party.map((id) => S.monsters[id]).filter(Boolean); }
export function allMons() { return Object.values(S.monsters); }
export function setActive(id) { if (!S.monsters[id]) return; if (!S.party.includes(id)) { if (S.party.length >= DB.bal.partyMax) S.party[S.party.indexOf(S.active)] = id; else S.party.push(id); } S.active = id; }
export function toggleParty(id) {
  if (S.party.includes(id)) { if (S.party.length <= 1) return false; S.party = S.party.filter((x) => x !== id); if (S.active === id) S.active = S.party[0]; return true; }
  if (S.party.length >= DB.bal.partyMax) return false;
  S.party.push(id); return true;
}

// ---------------------------------------------------------------- 図鑑
export function markDex(speciesId, stage, grade) {
  const d = (S.dex[speciesId] ||= { seen: false, caught: false, best: null, count: 0 });
  if (stage === 'seen') d.seen = true;
  if (stage === 'caught') {
    d.seen = true; d.caught = true; d.count++;
    const rank = { S: 3, A: 2, B: 1 };
    if (grade && (!d.best || rank[grade] > rank[d.best])) d.best = grade;
  }
}
/** 野生を倒した印（版7.4：ボスの扉は「その世界の魔獣を5種類倒す」）。はじめて倒した種なら true */
export function markDefeated(speciesId) {
  const d = (S.dex[speciesId] ||= { seen: false, caught: false, best: null, count: 0 });
  d.seen = true;
  if (d.defeated) return false;
  d.defeated = true; return true;
}
/** その世界の魔獣（ボスはのぞく）を何種類倒したか。捕まえた種も倒した数に入れる */
export function worldBeatenCount(n) { return worldSpecies(n).filter((id) => DB.species[id].kind !== 'boss' && (S.dex[id]?.defeated || S.dex[id]?.caught)).length; }
export function dexCaughtCount() { return DEX_ORDER.filter((id) => S.dex[id]?.caught).length; }
/** 野で捕まえられる魔獣だけの捕獲数（ボス・ガチャの魔獣は数えない。世界1の根の門など） */
export function wildCaughtCount() { return DEX_ORDER.filter((id) => S.dex[id]?.caught && !['boss', 'gacha', 'raid'].includes(DB.species[id].kind)).length; }
export function dexSeenCount() { return DEX_ORDER.filter((id) => S.dex[id]?.seen).length; }

// ---------------------------------------------------------------- 持ち物・お金
export function itemCount(id) { return S.items[id] || 0; }
export function addItem(id, n = 1) { S.items[id] = Math.max(0, (S.items[id] || 0) + n); if (!S.items[id]) delete S.items[id]; }
export function useItem(id) { if (!itemCount(id)) return false; addItem(id, -1); return true; }
export function addMoney(n) { S.money = Math.max(0, S.money + n); }

export function giftStarter(speciesId) {
  const mon = createMonster(speciesId, { level: 5, grade: 'A', kind: 'starter' });
  mon.stats.learned = [...new Set([...mon.stats.learned, DB.species[speciesId].skills[1]])];
  mon.stats.equip = mon.stats.learned.slice(0, 2);
  return addMonster(mon);
}

export function hint(key) {
  if (S.flags.hints[key]) return false;
  S.flags.hints[key] = true;
  return true;
}

// ---------------------------------------------------------------- 進み具合
/** その世界のボスを倒したか */
export function bossBeaten(n) { return n === 1 ? !!S.flags.bossDefeated : !!S.flags.bossWorld?.[n]; }
/** 条件の文字列（boss1・w1clear など）を満たしているか */
export function unlocked(cond) {
  if (!cond) return true;
  const m = /^boss(\d)$/.exec(cond);
  if (m) return bossBeaten(+m[1]);
  const r = /^rank(\d)$/.exec(cond);
  if (r) return (S.rank?.tier || 0) >= +r[1];
  if (cond === 'w1clear') return !!S.flags.w1clear;
  return !!S.flags[cond];
}
/** 魔獣工房が開いているか（世界1のボスを倒したら） */
export function workshopOpen() { return bossBeaten(1); }
/** 取引所と賭け（闘技場の観戦席）：世界2のボスを倒したら */
export function marketOpen() { return bossBeaten(2); }
export function betOpen() { return bossBeaten(2); }
/** プレイヤー対戦のランク戦と大会：王者（レオンハルト）に勝ったら。フレンド対戦と闘技場杯は最初から */
export function rankedOpen() { return (S.rank?.tier || 0) >= 4; }
/** レイド：世界8のボスを倒したら */
export function raidOpen() { return bossBeaten(8); }

// ---------------------------------------------------------------- 称号・会話
export function addTitle(t) { if (!t) return false; if (S.titles.includes(t)) return false; S.titles.push(t); if (!S.player.title) S.player.title = t; return true; }
/** 読んだ会話の印（同じ会話は「スキップ」できる）。多くなりすぎたら古いものから消す */
export function wasRead(key) { return !!S?.read?.[key]; }
export function markRead(key) {
  if (!S) return;
  S.read[key] = 1;
  const ks = Object.keys(S.read);
  if (ks.length > 600) for (const k of ks.slice(0, ks.length - 600)) delete S.read[k];
}
/** 世界1の野生の魔獣（ボス以外）をぜんぶ捕まえたか */
export function worldCleared(n) { return worldSpecies(n).filter((id) => DB.species[id].kind !== 'boss').every((id) => S.dex[id]?.caught); }

// ---------------------------------------------------------------- ランタン
export function lanternCount(id) { return S.items[id] || 0; }
export function totalLanterns() { return lanternTypes().reduce((a, l) => a + (S.items[l.id] || 0), 0); }
/** 選んでいるランタン（持っていなければ、持っているいちばん安いもの） */
export function currentLantern() {
  const want = S.prefs.lantern;
  if (lanternCount(want) > 0) return DB.items[want];
  return lanternTypes().find((l) => lanternCount(l.id) > 0) || DB.items[want] || DB.items.lantern;
}
export function setLantern(id) { if (DB.items[id]?.kind === 'lantern') S.prefs.lantern = id; }

// ---------------------------------------------------------------- 休み場
export function restList(world) { return S.world.rest[world] || []; }
export function registerRest(world, id) {
  const l = (S.world.rest[world] ||= []);
  if (l.includes(id)) return false;
  l.push(id);
  return true;
}
