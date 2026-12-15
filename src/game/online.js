// みんなの仕組み（段階G）の共通：週と日の区切り・レートと宝石の段階・名前の表
//   週は毎週月曜の朝4時（日本時間）に切りかわる。日（賭けの上限・1日の出品数）も朝4時で切りかわる。
import { rng } from '../core/util.js';

const H = 3600e3, DAY = 24 * H;
const SHIFT = 9 * H - 4 * H;          // 日本時間の朝4時を「日の始まり」にする
// 1970年1月1日（木）から数えた日の番号に3を足すと、月曜始まりの週の番号になる
export function weekIndex(t = Date.now()) { return Math.floor((Math.floor((t + SHIFT) / DAY) + 3) / 7); }
export function weekStartMs(idx) { return (idx * 7 - 3) * DAY - SHIFT; }
export function nextWeekMs(t = Date.now()) { return weekStartMs(weekIndex(t) + 1); }
/** 日の番号（朝4時で切りかわる） */
export function dayIndex(t = Date.now()) { return Math.floor((t + SHIFT) / DAY); }
export function dayKey(t = Date.now()) { return 'D' + dayIndex(t); }
const md = (ms) => { const d = new Date(ms + 9 * H); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`; };
/** 「12月7日〜12月13日」 */
export function weekLabel(idx) { const s = weekStartMs(idx); return `${md(s + 4 * H)}〜${md(s + 6 * DAY + 4 * H)}`; }
/** あと何日何時間（週の終わりまで など） */
export function leftText(ms) {
  if (ms <= 0) return 'まもなく';
  const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / H), m = Math.floor((ms % H) / 60e3);
  return d > 0 ? `あと${d}日${h}時間` : h > 0 ? `あと${h}時間${m}分` : `あと${Math.max(1, m)}分`;
}

// ---------------------------------------------------------------- レート（イロレーティング）と宝石の段階
export const GEMS = [
  { id: 'amber', name: '琥珀', min: 0, color: '#D9952E' },
  { id: 'jade', name: '翡翠', min: 1400, color: '#3FAE7A' },
  { id: 'sapphire', name: '蒼玉', min: 1600, color: '#3A6EC2' },
  { id: 'ruby', name: '紅玉', min: 1800, color: '#C13D4B' },
  { id: 'diamond', name: '金剛', min: 2000, color: '#9FE8FF' },
];
export function gemOf(rate) { let g = GEMS[0]; for (const x of GEMS) if (rate >= x.min) g = x; return g; }
/** 勝つ見込み（レート差から） */
export function winChance(ra, rb) { return 1 / (1 + Math.pow(10, (rb - ra) / 400)); }
/** 新しいレート（score：勝ち1・引き分け0.5・負け0） */
export function elo(ra, rb, score, K = 32) { return Math.round(ra + K * (score - winChance(ra, rb))); }

// ---------------------------------------------------------------- AIの魔獣使いの名前（街のAIと同じ雰囲気）
export const AI_NAMES = ['ユウ', 'ハルカ', 'ソラ', 'ミオ', 'レン', 'コハク', 'アオイ', 'ヒナタ', 'カイ', 'ツムギ', 'リク', 'サクラ', 'ナギ', 'ルカ', 'シオン', 'イブキ', 'トワ', 'ミナト', 'スズ', 'カエデ', 'ハヤテ', 'ノア', 'ユキ', 'ヨル',
  'アサヒ', 'ミズキ', 'ホノカ', 'タイガ', 'セナ', 'リン', 'ソウマ', 'ヒカリ', 'マシロ', 'クレハ', 'イツキ', 'ナナミ', 'カナタ', 'ユズ', 'ルイ', 'ミハル', 'コウ', 'アヤメ', 'ジン', 'サツキ', 'トモ', 'シズク', 'レオ', 'ハル', 'ウミ', 'ツバサ'];
export const AI_TITLES = ['草原の旅人', '捕獲の名人', '闘技場の常連', '図鑑あつめ中', '凸を重ねる者', 'ランタン好き', '夜歩きの探検家', 'のんびり屋', '火山帰り', '砂海の地図屋', '雪原の足あと', '潮騒の釣り人', '灯りを持つ者', '雲の上の散歩人', '魔界帰り'];
/** seed で決まるAIの魔獣使い（名前・称号・見た目の色） */
export function aiPerson(seed) {
  const r = rng(seed >>> 0);
  const R = (a) => a[Math.floor(r() * a.length)];
  return { name: R(AI_NAMES), title: R(AI_TITLES), hair: Math.floor(r() * 6), hairColor: R(['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#F2EBDD', '#5A6FB8', '#7FB46A']), clothColor: R(['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8', '#8A5A3A', '#4A4A58']), r };
}
/** 文字列から数を作る（同じ文字列なら同じ数） */
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
