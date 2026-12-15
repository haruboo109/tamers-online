// 魔獣工房（親方ゴルド）：合体（土台選択式）・合体限定の新種・スキル継承・技の記録・見た目の固定・絆のかけら
//  合体：土台の種類・見た目・レベル・凸・固有スキルはそのまま。素材の育成値の一部を受けつぎ、才能と技の枠が育つ。素材はいなくなる。
//  継承：素材が覚えている通常の技を1つ、継承の枠に入れる（相性の悪い技は0.7倍）。外した技は「技の記録」に残る。
import { DB, STAT_KEYS, STAT_NAMES, WEATHER_NAMES, TIME_NAMES, isUniqueSkill } from './data.js';
import { fusionCompat, fusionOdds, fusionFee, inheritSlots, inheritCost, inheritMismatch, shardValue, ivGrade } from './balance.js';
import { trainCap, ownedSkills, blendLooks, monName, SKILL_UNLOCK, upgradeMon } from './monster.js';
import { S, removeMonster, markDex, itemCount, addItem, useItem, addMoney } from './state.js';
import { periodOf } from '../world/sky.js';

export const GRADE_ORDER = ['great', 'success', 'normal', 'fail'];
const RANK = { fail: 0, normal: 1, success: 2, great: 3 };
export const noteKey = (a, b) => `${a}+${b}`;

/** いまの場所・天気・時間（合体限定の条件を調べるのに使う） */
export function fusionContext(w) {
  const p = w && w.player ? w.player.pos : null;
  return { world: (w && w.worldNo) || 0, weather: S.world.weather, period: periodOf(S.world.hour), zone: w && w.zoneAt && p ? w.zoneAt(p.x, p.z) : null };
}

/** 素材にできないときは理由を返す */
export function materialBlock(mon) {
  if (S.active === mon.id) return 'いまの相棒は素材にできません（ほかの子を相棒にしてから）';
  if (S.party.includes(mon.id) && S.party.length <= 1) return 'パーティの最後の1体は素材にできません';
  return null;
}
/** 素材にする前に確かめること */
export function materialWarnings(mon) {
  const w = [];
  if (mon.fav) w.push('♥お気に入り');
  if (S.party.includes(mon.id)) w.push('パーティの魔獣');
  if (mon.appearance.shiny) w.push('色違い');
  if (mon.appearance.mutation) w.push('突然変異');
  if ((mon.stats.totsu || 0) >= 10) w.push(`${mon.stats.totsu}凸`);
  if ((mon.stats.fusions || 0) > 0) w.push(`合体${mon.stats.fusions}回`);
  return w;
}

/** 合体限定のレシピに当てはまるか（ready=条件もそろっている、missing=足りないもの） */
export function findRecipe(base, mat, ctx = {}) {
  for (const r of DB.fusion.recipes || []) {
    if (r.base !== base.species || r.mat !== mat.species) continue;
    if (!DB.species[r.result]) return { r, ready: false, missing: ['まだ見つかっていない魔獣'] };
    const c = r.cond || {}, miss = [];
    if (c.baseTotsu && (base.stats.totsu || 0) < c.baseTotsu) miss.push(`土台の凸${c.baseTotsu}以上`);
    if (c.world && ctx.world !== c.world) miss.push(`世界${c.world}の中`);
    if (c.weather && ctx.weather !== c.weather) miss.push(c.weather === 'blizzard' ? '吹雪' : `${WEATHER_NAMES[c.weather] || c.weather}のとき`);
    if (c.period && !c.period.includes(ctx.period)) miss.push(c.period.map((p) => TIME_NAMES[p] || p).join('か'));
    if (c.zone && ctx.zone !== c.zone) miss.push('決まった場所');
    if (c.item && !itemCount(c.item)) miss.push(DB.items[c.item]?.name || '特別な道具');
    return { r, ready: miss.length === 0, missing: miss };
  }
  return null;
}

/** 合体する前の見通し（相性・確率・手数料・レシピ） */
export function fusionPreview(base, mat, ctx = {}) {
  const note = S.notes[noteKey(base.species, mat.species)];
  const noted = !!(note && note.best && note.best !== 'fail');
  const c = fusionCompat(base, mat, { noted });
  return {
    compat: c.value, parts: c.parts, noted, note,
    odds: fusionOdds(c.value, base.stats.fusions || 0),
    fee: fusionFee(base),
    recipe: findRecipe(base, mat, ctx),
    maxed: (base.stats.fusions || 0) >= DB.fusion.maxFusions,
  };
}

function rollGrade(odds) {
  let r = Math.random();
  for (const g of GRADE_ORDER) { r -= odds[g]; if (r <= 0) return g; }
  return 'normal';
}

/** 合体する。素材はいなくなる。結果（変わった所の表・受けつげる技の候補）を返す */
export function doFusion(base, mat, { charm = false, ctx = {}, force = null } = {}) {
  const pv = fusionPreview(base, mat, ctx);
  if (pv.maxed) return { ok: false, reason: 'この魔獣は、もう10回合体した' };
  if (materialBlock(mat)) return { ok: false, reason: materialBlock(mat) };
  if (S.money < pv.fee) return { ok: false, reason: 'お金が足りない' };
  const grade = force || rollGrade(pv.odds);
  const st = base.stats;
  upgradeMon(base); upgradeMon(mat);
  const before = { train: { ...st.train }, iv: { ...st.iv }, fusions: st.fusions || 0, slots: inheritSlots(base), species: base.species, name: monName(base) };
  const matName = monName(mat), matSpecies = mat.species;
  addMoney(-pv.fee);
  // 育成値を受けつぐ（大成功50%・成功35%・ふつう20%）
  const share = DB.fusion.share[grade] || 0;
  const cap = trainCap(base);
  if (share > 0) for (const k of STAT_KEYS) st.train[k] = Math.min(cap, (st.train[k] || 0) + Math.round((mat.stats.train[k] || 0) * share));
  // 失敗：土台の育成値が10%減る（守りの護符があれば減らない。守ったときだけ護符がなくなる）
  let charmUsed = false;
  if (grade === 'fail') {
    if (charm && itemCount('charm')) { useItem('charm'); charmUsed = true; }
    else for (const k of STAT_KEYS) st.train[k] = Math.floor((st.train[k] || 0) * (1 - DB.fusion.failLoss));
  }
  // 大成功：技の枠が1つ増える（最大+2）
  if (grade === 'great') st.slotBonus = Math.min(DB.fusion.maxSlotBonus, (st.slotBonus || 0) + 1);
  // 合体の回数と、わずかに上がる個体差（低いほうを +1%、上限 20%）
  st.fusions = (st.fusions || 0) + 1;
  const low = STAT_KEYS.reduce((a, k) => ((st.iv[k] || 0) < (st.iv[a] || 0) ? k : a), STAT_KEYS[0]);
  const talentUp = (st.iv[low] || 0) < DB.bal.iv.max ? low : null;
  if (talentUp) { st.iv[low] = (st.iv[low] || 0) + 1; if (base.capture) base.capture.grade = ivGrade(st.iv); }
  base.affection = Math.min(100, (base.affection || 0) + 4);
  // 見た目が少し素材に似る（姿見の布で固定していれば変わらない）
  const looks = grade !== 'fail' ? blendLooks(base, mat, 0.25, 0.3) : false;
  // 受けつげる技の候補（成功以上）
  const cands = (grade === 'great' || grade === 'success') ? inheritCandidates(base, mat).map((c) => c.id) : [];
  // 合体限定の新種
  let evolved = null;
  if (pv.recipe && pv.recipe.ready && grade !== 'fail') {
    if (pv.recipe.r.cond?.item) useItem(pv.recipe.r.cond.item);
    evolved = evolveTo(base, pv.recipe.r);
  }
  // 合体ノート
  const n = (S.notes[noteKey(before.species, matSpecies)] ||= { best: null, compat: pv.compat, n: 0 });
  n.n++; n.compat = pv.compat;
  if (!n.best || RANK[grade] > RANK[n.best]) n.best = grade;
  removeMonster(mat.id);
  // 変わった所の表
  const sumT = (t) => STAT_KEYS.reduce((a, k) => a + (t[k] || 0), 0);
  const changes = [];
  if (evolved) changes.push(['種類', DB.species[evolved.from].name, DB.species[evolved.to].name]);
  changes.push(['育成値の合計', sumT(before.train), sumT(st.train)]);
  for (const k of STAT_KEYS) if (before.train[k] !== st.train[k]) changes.push(['　' + STAT_NAMES[k], before.train[k], st.train[k]]);
  if (talentUp) changes.push([`個体差（${STAT_NAMES[talentUp]}）`, `+${before.iv[talentUp] || 0}%`, `+${st.iv[talentUp]}%`]);
  changes.push(['合体の回数', `${before.fusions}/${DB.fusion.maxFusions}`, `${st.fusions}/${DB.fusion.maxFusions}`]);
  const slotsNow = inheritSlots(base);
  if (slotsNow !== before.slots) changes.push(['継承の枠', before.slots, slotsNow]);
  if (looks) changes.push(['見た目', '—', `少し${matName}に似た`]);
  if (charmUsed) changes.push(['守りの護符', '1つ使った', '育成値は守られた']);
  return { ok: true, grade, compat: pv.compat, charmUsed, looks, cands, evolved, chooseNature: grade === 'great', changes, matName, baseName: before.name };
}

/** 合体限定のレシピで、新しい種類に生まれ変わる（見た目の色合い・大きさ・色違いは残す） */
function evolveTo(mon, r) {
  const ns = DB.species[r.result];
  const from = mon.species;
  mon.species = r.result;
  const ap = mon.appearance;
  ap.parts = {};
  for (const g of Object.keys(ns.variants || {})) ap.parts[g] = 0;
  if (!(ns.patterns || [0]).includes(ap.pattern)) ap.pattern = (ns.patterns || [0])[0];
  mon.stats.learned = ns.skills.slice(1).filter((_, i) => SKILL_UNLOCK[i + 1] <= mon.stats.level);
  mon.stats.equip = mon.stats.learned.slice(0, 2);
  markDex(r.result, 'caught', mon.capture?.grade);
  const first = !S.flags.discovered[r.result];
  if (first) {
    S.flags.discovered[r.result] = { name: S.player.name, at: Date.now() };
    import('./notice.js').then((N) => N.noticeFusion(r.result)).catch(() => {});
  }
  return { from, to: r.result, first };
}

// ---------------------------------------------------------------- スキル継承
function skillWorld(id) { const s = Object.values(DB.species).find((sp) => sp.skills.includes(id)); return (s && s.world) || 1; }
/** その技を受けつぐのに使う燃料（技のふるさとの世界の素材） */
export function fuelFor(id) { const F = DB.fusion.inherit.fuelPerWorld; return F[skillWorld(id)] || F['1']; }

/** 素材から受けつげる技（固有スキル・ボスの大技・もう持っている技はのぞく） */
export function inheritCandidates(base, mat) {
  const have = new Set([...ownedSkills(base), DB.species[base.species].skills[0]]);
  return ownedSkills(mat).filter((id) => DB.skills[id] && !have.has(id) && !isUniqueSkill(id))
    .map((id) => ({ id, cost: inheritCost(DB.skills[id]), fuel: fuelFor(id), mismatch: inheritMismatch(base, id) }));
}

/** 技を枠に入れる（前に入っていた技は記録へ） */
function putInSlot(mon, id, slot) {
  mon.inherit ||= []; mon.records ||= [];
  const old = mon.inherit[slot];
  if (old && old !== id) { if (!mon.records.includes(old)) mon.records.push(old); mon.stats.equip = mon.stats.equip.filter((e) => e !== old); }
  mon.inherit[slot] = id;
  mon.records = mon.records.filter((r) => r !== id);
  if (mon.stats.equip.length < 2 && !mon.stats.equip.includes(id)) mon.stats.equip.push(id);
}
export function firstFreeSlot(mon) {
  const n = inheritSlots(mon);
  for (let i = 0; i < n; i++) if (!(mon.inherit || [])[i]) return i;
  return -1;
}

/** スキル継承：お金と燃料を使い、素材はいなくなる */
export function doInherit(base, mat, skillId, slot) {
  const c = inheritCandidates(base, mat).find((x) => x.id === skillId);
  if (!c) return { ok: false, reason: 'この技は受けつげない' };
  if (materialBlock(mat)) return { ok: false, reason: materialBlock(mat) };
  if (slot < 0 || slot >= inheritSlots(base)) return { ok: false, reason: 'その枠はまだ使えない' };
  if (S.money < c.cost) return { ok: false, reason: 'お金が足りない' };
  if (!itemCount(c.fuel)) return { ok: false, reason: `${DB.items[c.fuel].name}が足りない` };
  addMoney(-c.cost); useItem(c.fuel);
  putInSlot(base, skillId, slot);
  removeMonster(mat.id);
  return { ok: true, mismatch: c.mismatch };
}

/** 合体の成功でもらえる技：あいている枠へ。なければ記録へ */
export function giftSkill(mon, id) {
  const i = firstFreeSlot(mon);
  if (i >= 0) { putInSlot(mon, id, i); return { slot: i }; }
  mon.records ||= [];
  if (!mon.records.includes(id)) mon.records.push(id);
  return { slot: -1 };
}

/** 枠から技を外す（記録に残る・お金はかからない） */
export function clearSlot(mon, slot) {
  const id = (mon.inherit || [])[slot];
  if (!id) return false;
  mon.inherit[slot] = null;
  if (!mon.records.includes(id)) mon.records.push(id);
  mon.stats.equip = mon.stats.equip.filter((e) => e !== id);
  if (!mon.stats.equip.length && mon.stats.learned.length) mon.stats.equip.push(mon.stats.learned[0]);
  return true;
}

/** 技の記録から枠へもどす（お金か絆のかけら） */
export function restoreRecord(mon, id, slot, pay = 'gold') {
  const I = DB.fusion.inherit;
  if (!(mon.records || []).includes(id)) return { ok: false, reason: '記録にない技' };
  if (slot < 0 || slot >= inheritSlots(mon)) return { ok: false, reason: 'その枠はまだ使えない' };
  if (pay === 'shards') { if (itemCount('bond_shard') < I.recordShards) return { ok: false, reason: '絆のかけらが足りない' }; addItem('bond_shard', -I.recordShards); }
  else { if (S.money < I.recordGold) return { ok: false, reason: 'お金が足りない' }; addMoney(-I.recordGold); }
  putInSlot(mon, id, slot);
  return { ok: true };
}

// ---------------------------------------------------------------- 見た目
/** 姿見の布で見た目を固定する（布を1枚使う） */
export function lockLooks(mon) {
  if (mon.appearance.locked) return { ok: false, reason: 'もう固定してある' };
  if (!useItem('mirror_cloth')) return { ok: false, reason: '姿見の布がない' };
  mon.appearance.locked = true;
  return { ok: true };
}
/** 固定をはずす（布はもどらない） */
export function unlockLooks(mon) { mon.appearance.locked = false; }
/** 凸の見た目（紋章・オーラ・光輪）を出すか */
export function totsuFxOn(mon, key) { return (mon.appearance.fx || {})[key] !== false; }
export function setTotsuFx(mon, key, on) { mon.appearance.fx = { ...(mon.appearance.fx || {}), [key]: !!on }; }

/** 古代の布切れから姿見の布を作る（親方の手間賃） */
export function craftCloth() {
  const C = DB.fusion.clothCraft;
  if (!itemCount(C.need)) return { ok: false, reason: `${DB.items[C.need].name}がない（世界3で見つかる）` };
  if (S.money < C.gold) return { ok: false, reason: 'お金が足りない' };
  useItem(C.need); addMoney(-C.gold); addItem('mirror_cloth', 1);
  return { ok: true };
}

// ---------------------------------------------------------------- 絆のかけら
/** 魔獣を絆のかけらにする（いなくなる）。もらった数を返す */
export function toShards(mons) {
  let n = 0;
  for (const m of mons) { if (materialBlock(m)) continue; n += shardValue(m); removeMonster(m.id); }
  if (n) addItem('bond_shard', n);
  return n;
}
