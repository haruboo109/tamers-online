// 魔獣1体ぶんのデータ（見た目と能力を分けて持つ）
import { DB, NATURES, GROWTH, STAT_KEYS, STAT_MAP } from './data.js';
import { calcStats, expToNext, inheritMismatch, rollIv, ivGrade } from './balance.js';
import { uid, pick, rand } from '../core/util.js';

const UNLOCK = [1, 4, 9, 15];   // 技を覚えるレベル（0番目＝固有スキル）
export const SKILL_UNLOCK = UNLOCK;

/** 魔獣を1体作る。個体差（iv：HP・アタックの％）をふって、評価（S・A・B）は個体差から決める。
 *  grade をわたすと、その評価になるまで個体差をふりなおす（ボス・ガチャなど）。iv をわたすとそのまま使う（野生で戦った子を捕まえたとき） */
export function createMonster(speciesId, { level = 1, grade = null, kind = 'wild', shiny = null, mutation = null, app = null, iv = null } = {}) {
  const s = DB.species[speciesId];
  const B = DB.bal;
  const isShiny = shiny ?? (Math.random() < 1 / B.shinyRate);
  const isMut = mutation ?? (!isShiny && Math.random() < 1 / B.mutationRate);
  const parts = {};
  for (const [g, names] of Object.entries(s.variants || {})) {
    const w = s.variantWeights?.[g];
    if (w) { let r = Math.random(), i = 0; while (i < w.length - 1 && r > w[i]) { r -= w[i]; i++; } parts[g] = i; }
    else parts[g] = Math.floor(Math.random() * names.length);
  }
  const appearance = app || {
    hue: isShiny ? 0 : Math.round(rand(-B.hueRange, B.hueRange)),
    scale: +(rand(B.scaleRange[0], B.scaleRange[1])).toFixed(3),
    pattern: pick(s.patterns || [0]),
    parts, shiny: isShiny, mutation: isMut,
  };
  let ivs = iv ? { hp: iv.hp || 0, atk: iv.atk || 0 } : rollIv();
  if (!iv && grade) for (let i = 0; i < 60 && ivGrade(ivs) !== grade; i++) ivs = rollIv();
  grade = ivGrade(ivs);
  const natures = Object.keys(NATURES), growths = Object.keys(GROWTH);
  // 初期スキル：固有スキル＋評価に応じて追加
  const pool = s.skills.slice(1);
  const learned = [];
  for (let i = 1; i < s.skills.length; i++) if (UNLOCK[i] <= level) learned.push(s.skills[i]);
  let extra = B.extraSkills[grade] || 0;
  if (extra % 1) extra = Math.floor(extra) + (Math.random() < extra % 1 ? 1 : 0);
  const rest = pool.filter((x) => !learned.includes(x));
  while (extra-- > 0 && rest.length) learned.push(rest.splice(Math.floor(Math.random() * rest.length), 1)[0]);
  let rare = null;
  if (kind !== 'boss' && kind !== 'gacha' && kind !== 'raid' && Math.random() < (B.rareSkillChance[grade] || 0)) {
    const others = Object.values(DB.species).filter((o) => o.id !== speciesId && o.kind !== 'boss' && o.kind !== 'gacha' && o.kind !== 'raid');
    rare = pick(others).skills[0];
  }
  const mon = {
    id: uid('m'), species: speciesId, nickname: '',
    appearance,
    stats: {
      nature: pick(natures), growth: pick(growths), level, exp: 0, totsu: 0,
      iv: ivs, train: { hp: 0, atk: 0 },
      learned, equip: learned.slice(0, 2), rare,
      fusions: 0, slotBonus: 0,     // 合体した回数・大成功で増えた継承の枠
    },
    capture: { grade, world: s.world || 1, at: Date.now(), kind },
    affection: kind === 'starter' ? 30 : 0,
    hp: null,
    inherit: [],        // 継承で受けついだ技（枠の数は inheritSlots）
    records: [],        // 外した技の記録（お金かかけらで戻せる）
    fav: false,         // ♥お気に入り（まとめて操作から守られる）
  };
  if (rare && mon.stats.equip.length < 2) mon.stats.equip.push(rare);
  return mon;
}

export function monName(mon) { return mon.nickname || DB.species[mon.species].name; }

/** 前の形のセーブ（5つの能力・才能）を、いまの形（HP・アタック・個体差）に直す。直したら true */
export function upgradeMon(mon) {
  const st = mon && mon.stats;
  if (!st) return false;
  let ch = false;
  if (!st.iv) {
    // 才能（0〜15）→ 個体差（0〜20%）。アタックは こうげき・とくしゅ の高いほう
    const t = st.talent || {};
    st.iv = { hp: Math.round(Math.min(15, Math.max(t.hp || 0, t.def || 0)) / 15 * 20), atk: Math.round(Math.min(15, Math.max(t.atk || 0, t.sp || 0)) / 15 * 20) };
    delete st.talent;
    ch = true;
  }
  const tr = st.train || {};
  if ('def' in tr || 'spd' in tr || 'sp' in tr || !st.train) {
    const cap = trainCap(mon);
    st.train = { hp: Math.min(cap, (tr.hp || 0) + (tr.def || 0)), atk: Math.min(cap, (tr.atk || 0) + (tr.sp || 0) + (tr.spd || 0)) };
    ch = true;
  }
  if (mon.capture && st.iv) { const g = ivGrade(st.iv); if (mon.capture.grade !== g) { mon.capture.grade = g; ch = true; } }
  return ch;
}
export function maxHp(mon) { return calcStats(mon).hp; }
export function curHp(mon) { const m = maxHp(mon); return mon.hp == null ? m : Math.min(m, mon.hp); }
export function healFull(mon) { mon.hp = null; }

/** 覚えられる技の一覧（覚えたか・何レベルで覚えるか） */
export function skillList(mon) {
  const s = DB.species[mon.species];
  const out = [];
  for (let i = 1; i < s.skills.length; i++) {
    const id = s.skills[i];
    out.push({ id, level: UNLOCK[i], learned: mon.stats.learned.includes(id) });
  }
  if (mon.stats.rare) out.push({ id: mon.stats.rare, level: 0, learned: true, rare: true });
  for (const id of mon.inherit || []) if (id && !out.some((o) => o.id === id)) out.push({ id, level: 0, learned: true, inherited: true, mismatch: inheritMismatch(mon, id) });
  return out;
}
/** 持っている技（覚えた技・めずらしい技・受けついだ技）。固有スキルはふくまない */
export function ownedSkills(mon) {
  return [...new Set([...mon.stats.learned, ...(mon.stats.rare ? [mon.stats.rare] : []), ...(mon.inherit || []).filter(Boolean)])];
}
/** その技が「受けついだ技で相性△」なら 0.7、ちがえば 1 */
export function skillPowerMult(mon, id) {
  return (mon.inherit || []).includes(id) && !mon.stats.learned.includes(id) && mon.stats.rare !== id && inheritMismatch(mon, id) ? DB.fusion.inherit.mismatch : 1;
}

/** 経験値を足す → 上がったレベル数と、新しく覚えた技 */
export function addExp(mon, amount) {
  const st = mon.stats;
  const cap = DB.bal.levelCap;
  const before = st.level;
  const oldMax = maxHp(mon);
  const learned = [];
  st.exp += Math.round(amount);
  while (st.level < cap && st.exp >= expToNext(st.level)) {
    st.exp -= expToNext(st.level);
    st.level++;
    const s = DB.species[mon.species];
    for (let i = 1; i < s.skills.length; i++) {
      if (UNLOCK[i] === st.level && !st.learned.includes(s.skills[i])) {
        st.learned.push(s.skills[i]); learned.push(s.skills[i]);
        if (st.equip.length < 2) st.equip.push(s.skills[i]);
      }
    }
  }
  if (st.level >= cap) st.exp = 0;
  if (mon.hp != null) mon.hp = Math.min(maxHp(mon), mon.hp + Math.max(0, maxHp(mon) - oldMax));
  return { levels: st.level - before, learned };
}

/** えさをあげる */
export function feed(mon, itemId) {
  const item = DB.items[itemId];
  const s = DB.species[mon.species];
  if (!item) return null;
  if (item.kind === 'train') {
    const cap = trainCap(mon);
    if (item.stat === 'all') {      // 万能の霊薬：HP とアタックの育成値をまとめて上げる
      let gained = 0;
      for (const k of STAT_KEYS) { const b = mon.stats.train[k] || 0; mon.stats.train[k] = Math.min(cap, b + item.amount); gained += mon.stats.train[k] - b; }
      mon.affection = Math.min(100, mon.affection + 4);
      return { kind: 'train', stat: 'all', gained, favorite: false };
    }
    const k = STAT_MAP[item.stat] || 'atk';
    const before = mon.stats.train[k] || 0;
    mon.stats.train[k] = Math.min(cap, before + item.amount);
    mon.affection = Math.min(100, mon.affection + 2);
    return { kind: 'train', stat: k, gained: mon.stats.train[k] - before, favorite: false };
  }
  const fav = s.food === itemId;
  const exp = Math.round(item.exp * (fav ? 1.6 : 1) * (1 + mon.stats.level * 0.08));
  const aff = item.aff * (fav ? 2 : 1);
  mon.affection = Math.min(100, mon.affection + aff);
  // 育成値も少し上がるえさ（火炎ペッパー：こうげき）
  let trained = null;
  if (item.trainUp) {
    const cap = trainCap(mon);
    for (const [k0, v] of Object.entries(item.trainUp)) {
      const k = STAT_MAP[k0] || 'atk';
      const before = mon.stats.train[k] || 0;
      mon.stats.train[k] = Math.min(cap, before + v);
      if (mon.stats.train[k] > before) trained = { stat: k, gained: mon.stats.train[k] - before };
    }
  }
  const r = addExp(mon, exp);
  return { kind: 'food', exp, aff, favorite: fav, trained, ...r };
}

export function trainCap(mon) {
  return Math.min(DB.bal.trainCap, 6 + mon.stats.level * DB.bal.trainPerLevel);
}

/** 特訓：お金を使って育成値を上げる */
export function trainCost(mon) { return DB.bal.trainCost + mon.stats.level * 6; }
export function train(mon, stat) {
  const cap = trainCap(mon);
  if ((mon.stats.train[stat] || 0) >= cap) return { ok: false, reason: 'cap' };
  const gain = 2 + (Math.random() < 0.3 ? 1 : 0) + (mon.affection >= 60 ? 1 : 0);
  const before = mon.stats.train[stat] || 0;
  mon.stats.train[stat] = Math.min(cap, before + gain);
  mon.affection = Math.min(100, mon.affection + 1);
  addExp(mon, 10 + mon.stats.level * 3);
  return { ok: true, gained: mon.stats.train[stat] - before };
}

/** 凸：同じ種の魔獣を合わせる（素材は消える）。
 *  素材が色違いなら、結果はかならず色違い（強さ2倍）。個体差は HP・アタックそれぞれ高いほうを受けつぐ */
export function totsuUp(mon, material) {
  const max = DB.bal.totsu.max;
  if (mon.species !== material.species) return { ok: false };
  upgradeMon(mon); upgradeMon(material);
  const before = mon.stats.totsu || 0;
  const add = 1 + (material.stats.totsu || 0);
  mon.stats.totsu = Math.min(max, before + add);
  const iv0 = { ...mon.stats.iv };
  for (const k of STAT_KEYS) mon.stats.iv[k] = Math.max(mon.stats.iv[k] || 0, material.stats.iv[k] || 0);
  const ivUp = STAT_KEYS.filter((k) => mon.stats.iv[k] > (iv0[k] || 0)).map((k) => [k, iv0[k] || 0, mon.stats.iv[k]]);
  if (mon.capture) mon.capture.grade = ivGrade(mon.stats.iv);
  const shinyNew = !!material.appearance?.shiny && !mon.appearance.shiny;
  if (shinyNew) { mon.appearance.shiny = true; mon.appearance.hue = 0; mon.appearance.mutation = false; }
  mon.affection = Math.min(100, mon.affection + 3);
  const crossed = DB.bal.totsu.milestones.filter((m) => before < m && mon.stats.totsu >= m);
  const looks = blendLooks(mon, material, 0.12, 0.15) || shinyNew;
  return { ok: true, before, after: mon.stats.totsu, crossed, looks, shinyNew, ivUp };
}

/** 凸の道具（絆の星 +1・絆の大星 +5）を使う。同じ種類の魔獣がいなくても凸できる（見た目は変わらない） */
export function totsuItem(mon, n) {
  const max = DB.bal.totsu.max;
  const before = mon.stats.totsu || 0;
  if (before >= max) return { ok: false, reason: 'max' };
  mon.stats.totsu = Math.min(max, before + n);
  mon.affection = Math.min(100, mon.affection + 2);
  const crossed = DB.bal.totsu.milestones.filter((m) => before < m && mon.stats.totsu >= m);
  return { ok: true, before, after: mon.stats.totsu, crossed, looks: false };
}

/** 合体や凸で、見た目が少しだけ素材に似る（姿見の布で固定していれば変わらない）。変わったら true */
export function blendLooks(mon, material, k = 0.25, partChance = 0.3) {
  const a = mon.appearance, b = material.appearance;
  if (a.locked) return false;
  const B = DB.bal;
  const before = JSON.stringify([a.scale, a.hue, a.pattern, a.parts]);
  if (!a.shiny) a.hue = Math.round(a.hue + ((b.shiny ? 0 : b.hue) - a.hue) * k);
  a.scale = +Math.min(B.scaleRange[1], Math.max(B.scaleRange[0], a.scale + (b.scale - a.scale) * k)).toFixed(3);
  if (mon.species === material.species) {
    for (const g of Object.keys(b.parts || {})) if (Math.random() < partChance) a.parts[g] = b.parts[g];
    if (Math.random() < partChance * 0.5) a.pattern = b.pattern;
  }
  return before !== JSON.stringify([a.scale, a.hue, a.pattern, a.parts]);
}

export function partName(mon) {
  const s = DB.species[mon.species];
  const groups = Object.entries(s.variants || {});
  if (!groups.length) return null;
  const [g, names] = groups[0];
  return { label: s.partName, value: names[mon.appearance.parts?.[g] ?? 0] };
}

export const PATTERN_NAMES = ['なし', 'そばかす', 'しま', 'まだら'];
