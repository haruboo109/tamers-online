// 計算式はすべてここにまとめる（凸・能力・ダメージ・経験値・捕獲率）
import { DB, STRONG, NATURES, STAT_KEYS } from './data.js';
import { clamp } from '../core/util.js';

/** 凸ボーナス ＝ 0.12 × log2(1 ＋ 凸数 ÷ 8)：1凸 +2.0%、10凸 +14%、100凸 +45%、500凸 +72%、1000凸 +84% */
export function totsuBonus(n) {
  const t = DB.bal.totsu;
  return t.k * Math.log2(1 + Math.max(0, n) / t.div);
}

/** 属性の相性倍率 */
export function elementMult(atk, def) {
  if (!atk || atk === 'none' || !def) return 1;
  if ((STRONG[atk] || []).includes(def)) return DB.bal.element.strong;
  if ((STRONG[def] || []).includes(atk) && !(atk === 'light' || atk === 'dark')) return DB.bal.element.weak;
  return 1;
}

/** 次のレベルまでの経験値 */
export function expToNext(lv) {
  const e = DB.bal.exp;
  return Math.floor(e.a * Math.pow(lv, e.p)) + e.c;
}

/** レベルによる伸び（成長タイプで形が変わる） */
export function levelFactor(lv, growth) {
  let f = 0.42 + lv * 0.058;
  // 早熟・晩成：レベル100までで ±15% くらいの差（44・40レベルあたりで入れかわる）
  if (growth === 'early') f *= 1.12 - lv * 0.0027;
  else if (growth === 'late') f *= 0.9 + lv * 0.0025;
  else if (growth === 'wave') f *= 1 + 0.05 * Math.sin(lv * 0.9);
  return f;
}

/** 種の土台の HP とアタック（species.json の5つの base から：ぼうぎょ→HP、とくしゅ・すばやさ→アタック） */
export function baseHA(s) {
  const b = s.base || {};
  return { hp: (b.hp || 50) * 0.62 + (b.def || 50) * 0.38, atk: (b.atk || 50) * 0.58 + (b.sp || 50) * 0.3 + (b.spd || 50) * 0.12 };
}

/** 個体差（HP・アタックそれぞれ 0〜20%。大きい数ほど出にくい） */
export function rollIv(rnd = Math.random) {
  const I = DB.bal.iv;
  const one = () => Math.round(I.max * Math.pow(rnd(), I.pow));
  return { hp: one(), atk: one() };
}
/** 個体差から評価（S・A・B）：HPとアタックの％の合計で決める */
export function ivGrade(iv) {
  const I = DB.bal.iv, t = (iv?.hp || 0) + (iv?.atk || 0);
  return t >= I.S ? 'S' : t >= I.A ? 'A' : 'B';
}

/** 最終的な能力値（HP・アタック）：土台×レベル＋育成 → 個体差・性格・凸・色違い（2倍） */
export function calcStats(mon) {
  const s = DB.species[mon.species];
  const st = mon.stats;
  const b = baseHA(s);
  const lf = levelFactor(st.level, st.growth);
  const nat = (NATURES[st.nature] || NATURES.plain).mod;
  const tb = 1 + totsuBonus(st.totsu || 0);
  const iv = st.iv || { hp: 0, atk: 0 };
  const tr = st.train || {};
  const shiny = mon.appearance?.shiny ? (DB.bal.shinyPower || 2) : 1;
  const hp = (b.hp * lf * 6 + 40 + (tr.hp || 0) * 4) * (1 + (iv.hp || 0) / 100) * (nat.hp || 1);
  const atk = (b.atk * lf * 2 + 10 + (tr.atk || 0) * 1.5) * (1 + (iv.atk || 0) / 100) * (nat.atk || 1);
  return { hp: Math.max(1, Math.round(hp * tb * shiny)), atk: Math.max(1, Math.round(atk * tb * shiny)) };
}

/** 倒したときの経験値（版7.2.2〜：戦いでもらえる分は balance.json の exp.battle 倍＝2倍。えさ・特訓の分はそのまま） */
export function expYield(level, kind = 'wild') {
  const base = 14 + level * 7;
  const k = DB.bal.exp.battle ?? 1;
  return Math.round((kind === 'boss' ? base * 5 : kind === 'arena' ? base * 1.4 : base) * k);
}

/** お金 */
export function moneyYield(level, kind = 'wild') {
  return Math.round((8 + level * 4) * (kind === 'boss' ? 6 : kind === 'arena' ? 2 : 1));
}

/** ランタンの捕獲倍率：ふつうの倍率 × その世界の限定ランタンなら世界の倍率 × 属性の倍率（熔岩ランタンは火に強い）× ボスへの倍率 */
export function lanternMult(item, { boss = false, world = 0, element = null } = {}) {
  if (!item) return 1;
  let m = item.mult || 1;
  if (item.world && item.world === world) m *= item.worldMult || 1;
  if (element && item.elemMult && item.elemMult[element]) m *= item.elemMult[element];
  if (boss) m *= item.boss || 1;
  return m;
}

/** 相手のレベルで下がる捕獲の倍率：Lv10（capture.lv0）までは1。そこから1レベルごとに約2.8%ずつ（かけ算で）下がる。
 *  Lv30で0.56・Lv50で0.32・Lv70で0.18・Lv92で0.094（世界8のボス：ふつうのランタンで3%） */
export function levelCatch(lv) {
  const c = DB.bal.capture;
  return Math.exp(-(c.lvK || 0) * Math.max(0, (lv || 1) - (c.lv0 ?? 10)));
}

/** 捕獲できる確率（倒したあとにランタンを1回だけ投げる）。
 *  野生・ボス：ふつうの率 × 相手のレベルの倍率 × 種の捕まえやすさ × ランタン × 色違いは半分 × 好物で夢中なら少し上。
 *  マルチボス：ふつうの率 × 相手のレベルの倍率（ランタンに関係なし）。いちばん低くても3%（capture.min） */
export function captureChance({ kind = 'wild', level = 1, speciesCatch = 1, lantern = 1, shiny = false, calm = false } = {}) {
  const c = DB.bal.capture;
  const lm = levelCatch(level);
  if (kind === 'multi') return clamp(c.multi * lm, c.min, c.max);
  let p = (kind === 'boss' ? c.boss : c.wild) * lm * speciesCatch * lantern;
  if (shiny) p *= c.shiny;
  if (calm) p *= c.calm;
  return clamp(p, c.min, c.max);
}
/** 画面に出す確率（%。整数） */
export function chancePct(p) { return Math.max(1, Math.round(p * 100)); }

// ---------------------------------------------------------------- 戦い（よける箱の戦い）
/** 相手の攻撃が1回当たったときのダメージ：相手のアタック × 係数 × 技の強さ × タンクでへる分 */
export function hitDamage(enemyAtk, power = 1, cut = 0) {
  const D = DB.bal.duel;
  return Math.max(1, Math.round(enemyAtk * D.hitK * power * (1 - cut) * (0.94 + Math.random() * 0.12)));
}
/** タンクでへる割合（1体 15%、上限 40%） */
export function tankCut(nTanks) { const D = DB.bal.duel; return Math.min(D.tankCutMax, nTanks * D.tankCut); }
/** こっちの攻撃のダメージ：アタック × 技の強さ × 相性 × ばらつき */
export function attackDamage(atk, power = 1, mult = 1) {
  return Math.max(1, Math.round(atk * power * mult * (0.95 + Math.random() * 0.1)));
}
/** ヒーラーの回復量 */
export function healAmount(atk, power = 1) { return Math.max(1, Math.round(atk * DB.bal.duel.healK * power)); }

// ---------------------------------------------------------------- 魔獣工房（合体・継承）
/** 合体の相性（0〜100）：属性・役割・系統・素材の凸・レベル差・合体ノート。parts は内訳 */
export function fusionCompat(base, mat, { noted = false } = {}) {
  const F = DB.fusion.compat;
  const a = DB.species[base.species], b = DB.species[mat.species];
  let c = F.base;
  const parts = [];
  const add = (label, v) => { if (v) { c += v; parts.push([label, v]); } };
  const ea = a.element, eb = b.element;
  if (ea === eb) add('属性が同じ', F.sameEl);
  else if ((ea === 'light' && eb === 'dark') || (ea === 'dark' && eb === 'light')) add('光と闇', F.lightDark);
  else if ((STRONG[ea] || []).includes(eb)) add('属性で土台が強い', F.strongEl);
  else if ((STRONG[eb] || []).includes(ea)) add('属性で土台が弱い', F.weakEl);
  if (a.role === b.role) add('役割が同じ', F.sameRole);
  else add('役割の組み合わせ', DB.fusion.rolePairs[`${a.role}-${b.role}`] ?? DB.fusion.rolePairs[`${b.role}-${a.role}`] ?? 0);
  if (a.line && a.line === b.line) add('系統が同じ', F.sameLine);
  else if (a.line && (DB.fusion.lineNear[a.line] || []).includes(b.line)) add('系統が近い', F.nearLine);
  add('素材の凸', Math.min(F.totsuMax, Math.round(4 * Math.log2(1 + (mat.stats.totsu || 0)))));
  const dl = Math.abs(base.stats.level - mat.stats.level);
  add('レベルの差', -Math.min(F.lvMax, Math.max(0, Math.floor((dl - F.lvFree) / F.lvPer))));
  if (noted) add('合体ノート', F.note);
  return { value: clamp(Math.round(c), 0, 100), parts };
}

/** 合体の結果の確率（大成功・成功・ふつう・失敗）。10回目は大成功が出やすい */
export function fusionOdds(compat, fusions = 0) {
  let great = compat >= 80 ? 0.4 : compat >= 65 ? 0.2 : compat >= 50 ? 0.1 : compat >= 35 ? 0.05 : 0.02;
  const fail = compat < 25 ? 0.4 : compat < 40 ? 0.22 : compat < 55 ? 0.1 : compat < 70 ? 0.05 : 0.02;
  const success = compat >= 80 ? 0.42 : compat >= 50 ? 0.5 : compat >= 35 ? 0.38 : 0.26;
  if (fusions >= DB.fusion.maxFusions - 1) great = Math.min(0.7, great * 1.6);
  const normal = Math.max(0, 1 - great - fail - success);
  const tot = great + success + normal + fail;
  return { great: great / tot, success: success / tot, normal: normal / tot, fail: fail / tot };
}

/** 相性を星の数（0〜5、半分きざみ）に */
export function compatStars(v) { return Math.round(clamp(v, 0, 100) / 10) / 2; }

/** 合体の手数料 */
export function fusionFee(base) { const f = DB.fusion.fee; return f.base + f.perLevel * base.stats.level; }

/** スキル継承の枠：はじめ1、Lv30で2、凸50で3、凸500で4（＋合体の大成功で最大+2） */
export function inheritSlots(mon) {
  const st = mon.stats;
  let n = 1;
  if (st.level >= 30) n++;
  if ((st.totsu || 0) >= 50) n++;
  if ((st.totsu || 0) >= 500) n++;
  return Math.min(6, n + Math.min(DB.fusion.maxSlotBonus, st.slotBonus || 0));
}

/** 継承のお金（技の強さで200〜2,000G） */
export function inheritCost(sk) {
  const I = DB.fusion.inherit;
  const raw = 200 + (sk.power || 20) * 12 + (sk.status ? 160 : 0) + (sk.heal ? 220 : 0) + (sk.buff ? 120 : 0) + (sk.hits ? 100 : 0);
  return clamp(Math.round(raw / 50) * 50, I.min, I.max);
}

/** 受けついだ技が相性△か（技の属性が魔獣の属性に勝つ＝反発する、または回復役に大技）。△なら効果0.7倍 */
export function inheritMismatch(mon, skillId) {
  const s = DB.species[mon.species], sk = DB.skills[skillId];
  if (!s || !sk) return false;
  if (sk.element && sk.element !== 'none' && (STRONG[sk.element] || []).includes(s.element) && !(sk.element === 'light' || sk.element === 'dark')) return true;
  if (s.role === 'heal' && (sk.power || 0) >= 55 && ['melee', 'dash', 'charge', 'aoe', 'proj'].includes(sk.kind)) return true;
  return false;
}

/** 魔獣を「絆のかけら」にしたときの数 */
export function shardValue(mon) {
  const st = mon.stats, ap = mon.appearance;
  return 1 + Math.floor(st.level / 10) + Math.floor(Math.sqrt(st.totsu || 0)) + ({ S: 2, A: 1 }[mon.capture?.grade] || 0) + (ap.shiny ? 10 : 0) + (ap.mutation ? 6 : 0) + (st.fusions || 0);
}

// ---------------------------------------------------------------- マルチボス・レイドの評価
/** 評価点＝与えたダメージ＋回復×1.2＋受けたダメージ×0.8＋弱点・鎧・宝珠などを止めた回数×300＋ピンチの仲間を助けた回数×200 */
export function contribScore(s) {
  return Math.round((s.dmg || 0) + (s.heal || 0) * 1.2 + (s.taken || 0) * 0.8 + (s.breaks || 0) * 300 + (s.revives || 0) * 200);
}
/** レイドの評価：参加した中の順位で S（上位10%）・A（30%まで）・B（70%まで）・C */
export function raidGrade(rank, n) {
  const p = rank / Math.max(1, n);
  return p <= 0.1 ? 'S' : p <= 0.3 ? 'A' : p <= 0.7 ? 'B' : 'C';
}

// ---------------------------------------------------------------- ランク戦
/** ランクポイント：勝つと相手とのレベル差で＋10〜30、負けると−5 */
export function rankPoints(oppLv, myLv, win) {
  const P = DB.ranks.points;
  if (!win) return -P.lose;
  return clamp(Math.round(P.winBase + P.perLv * (oppLv - myLv)), P.min, P.max);
}

/** 野生の相手のレベル。range は種の spawn.lv（その世界のおすすめレベルより5〜10ひくい）。
 *  相棒がその世界のおすすめレベルの上（recMax）より育っているときだけ、こえた分の半分（balance.json の enemy.catchUp）だけ野生も追いついてくる */
export function wildLevel(range, playerLv, recMax = null) {
  const [a, b] = range;
  const lv = a + Math.floor(Math.random() * (b - a + 1));
  const k = DB.bal.enemy?.catchUp ?? 0.35;
  const top = recMax ?? b;
  return Math.max(1, Math.min(lv + Math.max(0, Math.floor((playerLv - top) * k)), DB.bal.levelCap));
}
