// 捕獲（版7.2〜）：相手を倒したあとに、ランタンを1回だけ投げる。判定はなし（輪のスキルチェックはなくなった）。
//   成功の率は balance.js の captureChance：ふつうの率 × 相手のレベルの倍率（レベルが高いほど下がる）× 種の捕まえやすさ × ランタン × 色違いは半分。
//   マルチボスはランタンに関係なく、ふつうの率 × 相手のレベルの倍率。いちばん低くても3%。ランタンをえらぶときに確率を見せる。
//   出てきたら、今回はゲットできない（その子はいなくなる）。前の形は tools/old/capture_v7.js。
import { audio } from '../core/audio.js';
import { DB, GRADE_COLORS, ELEMENTS, ROLE3, roleOf, NATURES, GROWTH, STAT_NAMES } from './data.js';
import { captureChance, chancePct, calcStats, lanternMult } from './balance.js';
import { createMonster, partName, PATTERN_NAMES } from './monster.js';
import { S, addMonster, useItem, save, currentLantern, lanternCount, setLantern } from './state.js';
import { lanternTypes } from './data.js';
import { bigWord, flashScreen } from '../ui/hud.js';
import { h, wait } from '../core/util.js';

const isMulti = (battle, opt = {}) => !!(opt.multi || battle?.coop || battle?.multi);

/** このランタンで捕まえられる確率（相手のレベル・種・ランタン・色違い・好物で夢中） */
export function captureOdds(w, target, L, { multi = false } = {}) {
  const sp = target.sp, boss = !!target.isBoss;
  return captureChance({
    kind: multi ? 'multi' : boss ? 'boss' : 'wild', level: target.level || target.mon?.stats?.level || 1, speciesCatch: sp.catch || 1,
    lantern: lanternMult(L, { boss, world: w.worldNo || 0, element: sp.element }), shiny: !!target.mon?.appearance?.shiny, calm: !!target.flags?.calm,
  });
}

/** 捕獲の問いかけに入れる確率の文（例：「ゲットできる確率 3%」「どのランタンでも 12%」）。持っているランタンで幅を出す */
export function oddsText(w, battle, target, opt = {}) {
  const multi = isMulti(battle, opt);
  if (multi) return `どのランタンでも ${chancePct(captureOdds(w, target, lanternTypes()[0], { multi }))}%`;
  const owned = lanternTypes().filter((l) => lanternCount(l.id) > 0);
  const list = (owned.length ? owned : [currentLantern() || lanternTypes()[0]]).map((l) => chancePct(captureOdds(w, target, l)));
  const lo = Math.min(...list), hi = Math.max(...list);
  return `ゲットできる確率 ${lo === hi ? lo : lo + '〜' + hi}%`;
}

/**
 * ランタンを投げる。opt.ask：「投げる？」もいっしょにたずねる（野生）。opt.multi：マルチボス（ランタンに関係なし）。
 * 返り値：{ success, mon?, canceled?, thrown? }
 */
export async function runCapture(w, battle, target, opt = {}) {
  const sp = target.sp;
  const boss = !!target.isBoss;
  const tut = !!battle.tutorial;
  const multi = isMulti(battle, opt);
  // ランタンを選ぶ（持っている種類が1つなら、たずねるのは野生のときだけ）。opt.free：ランタンを使わない（レイドの抽選に当たった）
  const owned = lanternTypes().filter((l) => lanternCount(l.id) > 0);
  if (!owned.length && !opt.free) { await w.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']); return { success: false, canceled: true }; }
  const cur = currentLantern();
  owned.sort((a, b) => (a.id === cur.id ? -1 : b.id === cur.id ? 1 : 0));
  let L = owned[0] || cur || lanternTypes()[0];
  const pct = (l) => chancePct(captureOdds(w, target, l, { multi }));
  const note = opt.note ?? (multi ? `（マルチボスは どのランタンでも ${pct(L)}%）` : '（1回だけ。出てきたら、今回はゲットできない）');
  if (!opt.free && (opt.ask || owned.length > 1)) {
    const q = opt.ask ? `${sp.name}は 弱っている！ ランタンを投げる？${note}` : `どのランタンを投げる？${note}`;
    const choices = owned.map((l) => tut || multi ? `${l.name}（のこり${lanternCount(l.id)}）` : `${l.name}（のこり${lanternCount(l.id)}・${pct(l)}%）`);
    if (!tut) choices.push(opt.ask ? '投げない' : 'やめる');
    const r = await w.hud.talk([{ who: '', text: q, choices }]);
    if (r == null || r >= owned.length) return { success: false, canceled: true };
    L = owned[r];
    setLantern(L.id);
  }
  if (!opt.free) useItem(L.id);
  const p = opt.chance != null ? opt.chance : captureOdds(w, target, L, { multi });
  const success = tut || opt.sure ? true : Math.random() < p;
  const shakes = success ? 3 : 1 + Math.floor(Math.random() * 2);
  const V = battle.view;
  if (V) V.setMsg(opt.label || `${L.name}を 投げた！`);
  audio.sfx('throw');
  if (V) {
    V.onShake = () => audio.sfx('shake');
    setTimeout(() => audio.sfx('absorb'), 560);
    await V.captureAnim(success, shakes, L.color || '#3FD38A');
  } else await wait(1800);
  if (success) {
    audio.sfx('burst');
    flashScreen();
    audio.sfx('success');
    audio.sfx('cry', { pitch: sp.cry });
    bigWord(boss ? `${sp.name}を仲間にした！` : `${sp.name}を捕まえた！`);
    if (V) V.setMsg(`${sp.name}を 捕まえた！`, 'win');
    target.captured = true;
    // 見た目と個体差は、戦った子のまま
    const kind = boss ? 'boss' : sp.kind === 'raid' ? 'raid' : sp.kind === 'gacha' ? 'gacha' : 'wild';
    const mon = createMonster(sp.id, { level: target.level, kind, app: target.mon.appearance, iv: target.mon.stats?.iv || null });
    mon.hp = null;
    const isNew = !S.dex[sp.id]?.caught;
    addMonster(mon);
    import('./notice.js').then((N) => N.noticeCapture(mon, { boss: boss && !N.isMultiScene(w), multi: N.isMultiScene(w) })).catch(() => {});
    save();
    await wait(1200);
    await showIdCard(mon, isNew);
    if (target.actor && target.actor.removeFrom && w.scene) target.actor.removeFrom(w.scene);
    w.onCaptured && w.onCaptured(mon, target, battle);
    return { success: true, mon, thrown: true };
  }
  // 失敗：飛び出して、いなくなる
  audio.sfx('fail');
  if (V) { V.num('enemy', '飛び出した！', 'word'); V.setMsg(`${sp.name}は ランタンから飛び出した！`, 'lose'); }
  await wait(900);
  if (!boss) {
    if (V) await V.enemyLeave();
    await w.hud.talk([`${sp.name}は どこかへ行ってしまった…。今回はゲットできない。`]);
  }
  target.escaped = true;
  w.onFled && !boss && w.onFled(target, battle);
  return { success: false, grade: null, thrown: true };
}

/** 個体カード（捕まえるまで中身はわからない） */
export function showIdCard(mon, isNew = false) {
  return new Promise((res) => {
    const s = DB.species[mon.species];
    const st = mon.stats;
    const g = mon.capture.grade;
    const el = ELEMENTS[s.element], role = ROLE3[roleOf(s)];
    const pn = partName(mon);
    const cs = calcStats(mon), iv = st.iv || { hp: 0, atk: 0 };
    const nat = NATURES[st.nature] || NATURES.plain;
    const feats = [
      ['性格', `${nat.name}（${nat.desc}）`],
      ['成長', `${GROWTH[st.growth].name}（${GROWTH[st.growth].desc}）`],
      ['大きさ', `${(mon.appearance.scale).toFixed(2)}倍`],
      ['色合い', mon.appearance.shiny ? '専用色' : `${mon.appearance.hue > 0 ? '+' : ''}${mon.appearance.hue}°`],
      ['模様', PATTERN_NAMES[mon.appearance.pattern] || 'なし'],
      pn ? [pn.label, pn.value] : ['レベル', 'Lv.' + st.level],
    ];
    const skills = [DB.skills[s.skills[0]].name + '（固有）', ...st.learned.map((id) => DB.skills[id].name)].join('、');
    const flags = [];
    if (mon.appearance.shiny) flags.push(h('span', { class: 'shiny-tag' }, '✦ 色違い（強さ2倍）'));
    if (mon.appearance.mutation) flags.push(h('span', { class: 'mut-tag' }, '突然変異'));
    if (st.rare) flags.push(h('span', { class: 'tag c', style: '--c:#7C51C0' }, 'めずらしい技：' + DB.skills[st.rare].name));
    if (g === 'S') flags.push(h('span', { class: 'tag c', style: '--c:#C9921E' }, '個体差が大きい！（評価S）'));
    if (isNew) flags.push(h('span', { class: 'tag c', style: '--c:#2A9866' }, '図鑑に登録！'));
    const card = h('div', { class: 'idcard parch' },
      h('div', { class: 'top' },
        h('div', { class: 'gr', style: `--gc:${GRADE_COLORS[g]}` }, g),
        h('div', {}, h('h3', {}, s.name + (mon.appearance.shiny ? ' ✦' : '')), h('div', { style: 'font-size:.85em;color:#6b5543' }, `${s.no ? 'No.' + String(s.no).padStart(3, '0') : '天の大祭壇'}　${role.mark} ${role.name}・${el.name}　Lv.${st.level}`))),
      h('div', { class: 'ivrow' },
        h('div', {}, h('b', {}, STAT_NAMES.hp), ` ${cs.hp.toLocaleString()}`, h('span', { class: 'iv' + (iv.hp >= 14 ? ' hi' : '') }, `個体差 +${iv.hp}%`)),
        h('div', {}, h('b', {}, STAT_NAMES.atk), ` ${cs.atk.toLocaleString()}`, h('span', { class: 'iv' + (iv.atk >= 14 ? ' hi' : '') }, `個体差 +${iv.atk}%`))),
      h('div', { class: 'feat' }, feats.map(([k, v]) => h('div', {}, h('b', {}, k), v))),
      h('div', { class: 'kv' }, h('b', {}, '初期スキル　'), skills),
      flags.length ? h('div', { class: 'tagrow', style: 'margin-top:.5em' }, flags) : '',
      h('div', { class: 'btnrow', style: 'margin-top:.8em;justify-content:flex-end' }, h('button', { class: 'pill gold', onclick: () => { audio.sfx('select'); card.remove(); res(); } }, 'なかまにする')));
    document.body.appendChild(card);
    audio.sfx('open');
  });
}
