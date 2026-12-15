// 募集の部屋で集まった仲間（段階G）
//   マルチボス：部屋の人は、名前・見た目・魔獣・役割をそのままに、それぞれの画面でAIが動かす仲間として入る（足りない分はいつものAI）。
//   レイド：同じ。ボスの体力だけは部屋の全員で共有する（src/scenes/raid.js）。
import { S, activeMon } from './state.js';
import { DB } from './data.js';
import { createMonster } from './monster.js';
import { weekIndex } from './online.js';

/** マルチボスごとの名前と役割（場面の lobby の選択肢と同じ並び） */
export const COOP = {
  forge: { name: 'たたら巨兵 タタラギガス', world: 2, roles: [['breaker', 'ふいご壊し', '背中のふいごをねらう'], ['tank', '受け止め役', '正面で引きつける'], ['healer', '回復役', '仲間を回復する']] },
  mirage: { name: '蜃気楼の精霊 ミラージェ', world: 3, roles: [['breaker', 'アタッカー', '本物を見つけて攻撃する'], ['seer', '見破り役', '灯りで本物を照らす'], ['healer', '回復役', '仲間を回復する']] },
  glacier: { name: '氷河の古獣 グレイシモス', world: 4, roles: [['breaker', '鎧割り', '氷河の鎧を割る'], ['tank', '受け止め役', '突進を引きつける'], ['healer', '回復役', '仲間を回復する']] },
  raft: { name: '三つ首の大シャチ トリプルシャチーン', world: 5, roles: [['breaker', '首落とし', '首を気絶させる'], ['tank', '受け止め役', 'かみつきを引きつける'], ['healer', '回復役', '仲間を回復する']] },
  throne: { name: '水晶城の女王 ジェマリア', world: 6, roles: [['breaker', '運び手止め', '鉱石を運ぶありを止める'], ['tank', '受け止め役', '前脚を引きつける'], ['healer', '回復役', '「どく」を治して回復する']] },
  stormring: { name: '双頭の嵐竜 ツインヴェルム', world: 7, roles: [['breaker', '首落とし', '2つの首をたおす'], ['tank', '受け止め役', '首の攻撃を引きつける'], ['bond', '絆断ち', '光の帯の上に立つ'], ['healer', '回復役', '仲間を回復する']] },
  sealhall: { name: '四腕の魔将 ガルザーク', world: 8, roles: [['breaker', '宝珠割り', '相性のいい属性で宝珠を割る'], ['tank', '受け止め役', '四本腕の連撃を引きつける'], ['healer', '回復役', '仲間を回復する']] },
};

/** レイド（天の大祭壇）：週ごとに入れかわるボス。pool＝部屋の全員で共有する体力（どの画面でも同じ値にするため、決まった数）。hit＝ボスの攻撃の倍率 */
export const RAID_ORDER = ['ignasiel', 'atoragame', 'voltex', 'eclipse'];
export const RAID = {
  ignasiel: {
    name: '焦天竜 イグナシエル', mat: 'raid_scale', weak: 'water', pool: 200000, col: 0xffb27a,
    roles: [['breaker', 'つばさ消し', '水の技で炎の翼を消す'], ['tank', '受け止め役', '正面で引きつける'], ['healer', '回復役', 'やけどの仲間を回復する']],
    tip: '炎の翼から、火の雨と火の玉が降ってくる。当たるとやけどになるので、すきまを見てよけよう。水の魔獣がよく効く。',
    hint: '<b>水の魔獣</b>がよく効く！ 火の雨のすきまをくぐろう'
  },
  atoragame: {
    name: '大海嘯 アトラガメ', mat: 'raid_pearl', weak: 'leaf', pool: 210000, col: 0x9fe8ff,
    roles: [['breaker', '封印こわし', '甲羅の塔の封印をこわす'], ['tank', '受け止め役', '正面で引きつける'], ['healer', '回復役', '仲間を回復する']],
    tip: '大波とうず潮は、箱いっぱいに広がる攻撃。波のすきまを見つけてよけよう。木の魔獣がよく効く。',
    hint: '<b>木の魔獣</b>がよく効く！ 大波のすきまを見つけよう'
  },
  voltex: {
    name: '天雷鳥 ヴォルテクス', mat: 'raid_plume', weak: 'dark', pool: 190000, col: 0xfff2a0,
    roles: [['breaker', '柱守り', '光る避雷柱のそばで攻める'], ['tank', '受け止め役', '降りてきたところを引きつける'], ['healer', '回復役', 'しびれた仲間を回復する']],
    tip: '雷の攻撃はとても速い。しびれると灯の動きがにぶるので、早めによけよう。闇の魔獣がよく効く。',
    hint: '<b>闇の魔獣</b>がよく効く！ 速い雷に気をつけて'
  },
  eclipse: {
    name: '蝕の獣 エクリプス', mat: 'raid_shard', weak: 'light', pool: 220000, col: 0xd8b0ff,
    roles: [['breaker', '昼夜うち', '光は夜の側・闇は昼の側を攻める'], ['tank', '受け止め役', '正面で引きつける'], ['healer', '回復役', '仲間を回復する']],
    tip: '昼の光と夜の影の攻撃が、入れかわりながら来る。目くらましとまどいに気をつけよう。光の魔獣がよく効く。',
    hint: '<b>光の魔獣</b>がよく効く！ 目くらましに気をつけて'
  },
};
/** その週のレイドのボス（月曜の朝4時に入れかわる） */
export function raidBossOf(week = weekIndex()) { return RAID_ORDER[((week % 4) + 4) % 4]; }

/** 部屋に出す自分の情報（相棒の魔獣つき） */
export function myCoopInfo(role) {
  const m = activeMon();
  return {
    name: S.player.name, title: S.player.title || '', role,
    look: { hair: S.player.hair, hairColor: S.player.hairColor, clothColor: S.player.clothColor },
    mon: m ? { species: m.species, level: m.stats.level, app: m.appearance, learned: m.stats.learned, nick: m.nickname || '' } : null,
  };
}

/** 募集の部屋から来たとき：自分以外の部屋の人 */
export function coopCrew(params) {
  const c = params && params.coop;
  if (!c || !Array.isArray(c.members)) return [];
  return c.members.filter((x) => x && !x.me && x.mon && DB.species[x.mon.species]);
}
/** 募集の部屋から来たときは、部屋で選んだ役割の番号（keys の中の位置）。来ていなければ null */
export function coopRoleIndex(params, keys) {
  const c = params && params.coop;
  if (!c || !c.role) return null;
  const i = keys.indexOf(c.role);
  return i >= 0 ? i : 0;
}
/**
 * 仲間の席（AIの役割の並び slots）に、部屋の人を割りあてる。同じ役割の席があればそこへ、なければうしろの席を入れかえる。
 * 返り値：席ごとの部屋の人（いなければ null）。roleOf(slot) で席の役割、setRole(i, role) で席の役割を変える
 */
export function seatCrew(slots, crew, roleOf = (s) => s, setRole = (i, r) => { slots[i] = r; }) {
  const seats = slots.map(() => null);
  for (const M of crew.slice(0, slots.length)) {
    let i = slots.findIndex((s, k) => !seats[k] && roleOf(s) === M.role);
    if (i < 0) { for (let k = slots.length - 1; k >= 0; k--) if (!seats[k]) { i = k; break; } if (i >= 0) setRole(i, M.role); }
    if (i >= 0) seats[i] = M;
  }
  return seats;
}
/** 部屋の人の魔獣（見た目・技は本人のもの） */
export function coopMonster(M, fallbackLv) {
  const sp = M.mon.species;
  const lv = Math.max(1, Math.min(DB.bal.levelCap, M.mon.level || fallbackLv));
  const mon = createMonster(sp, { level: lv, grade: 'A', kind: 'coop', app: M.mon.app || null });
  const sk = DB.species[sp].skills.slice(1);
  mon.stats.learned = Array.isArray(M.mon.learned) && M.mon.learned.length ? M.mon.learned.filter((id) => DB.skills[id]) : sk;
  if (!mon.stats.learned.length) mon.stats.learned = sk;
  if (M.mon.nick) mon.nickname = String(M.mon.nick).slice(0, 12);
  return mon;
}
/** AIの名前（部屋の人と同じ名前はさける）をまぜた並び */
export function aiNames(names, crew) {
  const used = new Set(crew.map((M) => M.name));
  return names.filter((n) => !used.has(n)).sort(() => Math.random() - 0.5);
}
/** 「〜が仲間に入った！」の文（部屋の人がいれば、そう書く） */
export function crewLine(team, label = (t) => t.name) {
  const real = team.filter((t) => t.real).map(label);
  const ai = team.filter((t) => !t.real).map(label);
  if (!real.length) return `${ai.join('・')}が仲間に入った！（オンラインの仲間がいないときは、AIの魔獣使いが手伝ってくれます）`;
  return `募集の部屋の${real.join('・')}${ai.length ? `と、AIの魔獣使い ${ai.join('・')}` : ''}が仲間に入った！（部屋の仲間の動きは、この画面ではAIが受けもちます）`;
}
/** 部屋の人の見た目（HumanActor の作り方） */
export function coopLook(M, fallback) {
  const L = M && M.look;
  if (!L) return fallback;
  return { hair: L.hair ?? 0, colors: { cloth: L.clothColor || '#2F4F9A', hair: L.hairColor || '#6B4226' } };
}
