// ゲームのデータ（魔獣・技・道具・バランス・世界）と、属性・役割などの表
export const DB = { species: {}, skills: {}, items: {}, bal: {}, worlds: {}, fusion: {}, ranks: {}, gacha: {} };

export const ELEMENTS = {
  fire: { name: '火', color: '#E8642E' }, water: { name: '水', color: '#4FA6E8' }, leaf: { name: '木', color: '#5DBB46' },
  wind: { name: '風', color: '#3FC8A0' }, earth: { name: '地', color: '#C9853A' }, ice: { name: '氷', color: '#7FCBE8' },
  light: { name: '光', color: '#E8B93A' }, dark: { name: '闇', color: '#8A5AD8' }, none: { name: '無', color: '#9A8A78' },
};
// 火>木>水>火、風>地>氷>風、光⇄闇
export const STRONG = { fire: ['leaf'], leaf: ['water'], water: ['fire'], wind: ['earth'], earth: ['ice'], ice: ['wind'], light: ['dark'], dark: ['light'] };
// 種の5つのくせ（species.json の role）。合体の相性などで使う。戦いの役割は ROLE3（roleOf）
export const ROLES = { def: { name: '耐久', color: '#3A6EC2' }, atk: { name: '火力', color: '#C13D4B' }, spd: { name: '速度', color: '#2A9866' }, heal: { name: '回復', color: '#D9A21E' }, dis: { name: '妨害', color: '#7C51C0' } };
// 戦いの役割：アタッカー（ダメージの主役）・タンク（HPが高く、受けるダメージをへらす）・ヒーラー（攻撃のかわりに回復）
export const ROLE3 = {
  attacker: { name: 'アタッカー', color: '#C13D4B', mark: '⚔', desc: 'ダメージの主役' },
  tank: { name: 'タンク', color: '#3A6EC2', mark: '◆', desc: 'HPが高く、1体いるごとに受けるダメージ−15%' },
  healer: { name: 'ヒーラー', color: '#2A9866', mark: '✚', desc: '攻撃のかわりに、みんなのHPを回復する' },
};
/** 種の戦いの役割：火力・速度→アタッカー、耐久→タンク、回復→ヒーラー、妨害→能力でタンクかアタッカー */
export function roleOf(s) {
  if (!s) return 'attacker';
  if (s.role3) return s.role3;
  if (s.role === 'heal') return 'healer';
  if (s.role === 'def') return 'tank';
  if (s.role === 'dis') { const b = s.base || {}; return (b.hp || 0) + (b.def || 0) >= (b.atk || 0) + (b.sp || 0) ? 'tank' : 'attacker'; }
  return 'attacker';
}
// 能力は HP とアタックの2つ（種の base は5つのまま持ち、balance.js の baseHA でまとめる）
export const STAT_NAMES = { hp: 'HP', atk: 'アタック' };
export const STAT_KEYS = ['hp', 'atk'];
/** 前の5つの能力 → いまの2つ（ぼうぎょ→HP、すばやさ・とくしゅ→アタック） */
export const STAT_MAP = { hp: 'hp', def: 'hp', atk: 'atk', spd: 'atk', sp: 'atk', all: 'all' };
export const NATURES = {
  brave: { name: '勇敢', desc: 'アタック寄り', mod: { atk: 1.1, hp: 0.95 } },
  sturdy: { name: '頑丈', desc: 'HP寄り', mod: { hp: 1.1, atk: 0.95 } },
  swift: { name: '俊敏', desc: 'アタックやや寄り', mod: { atk: 1.05, hp: 0.98 } },
  kind: { name: '慈愛', desc: 'HPやや寄り', mod: { hp: 1.05, atk: 0.98 } },
  sly: { name: '狡猾', desc: 'アタックやや寄り', mod: { atk: 1.06, hp: 0.97 } },
  plain: { name: '素直', desc: 'バランス', mod: {} },
};
export const GROWTH = {
  early: { name: '早熟', desc: '序盤によく伸びる' },
  normal: { name: '標準', desc: 'まんべんなく伸びる' },
  late: { name: '晩成', desc: '後半にぐんと伸びる' },
  wave: { name: '気まぐれ', desc: '伸び方に波がある' },
};
export const GRADE_COLORS = { S: '#D9A21E', A: '#8C9AA8', B: '#A8693A' };
export const STATUS_NAMES = { sleep: 'ねむけ', slow: 'どんそく', blind: 'めくらまし', confuse: 'まどわし', stun: 'ひるみ', burn: 'やけど', poison: 'どく', curse: 'のろい', freeze: 'こおり', chill: 'ひえ', para: 'しびれ', bubble: 'あわの牢', web: 'あみ', stone: '石化', cloud: '雨雲' };
export const TIME_NAMES = { morning: '朝', day: '昼', evening: '夕', night: '夜' };
// sand（砂嵐）は世界3、snow（雪）・blizzard（吹雪）は世界4、storm（嵐）は世界5、calm（静寂）・spores（胞子）・pulse（脈動）・rockfall（落盤）は世界6、
// rainbow（虹）は世界7（世界7の storm は「雷雨」と呼ぶ）、miasma（黒い霧）・ember（紫炎の雨）・bloodmoon（赤い月）は世界8の天気
export const WEATHER_NAMES = { sunny: '晴れ', rain: '雨', fog: '霧', wind: '風', sand: '砂嵐', snow: '雪', blizzard: '吹雪', storm: '嵐', calm: '静寂', spores: '胞子', pulse: '脈動', rockfall: '落盤', rainbow: '虹', miasma: '黒い霧', ember: '紫炎の雨', bloodmoon: '赤い月' };
export const WEATHER_ICONS = { sunny: '☀', rain: '☂', fog: '≋', wind: '༄', sand: '≈', snow: '❄', blizzard: '❆', storm: '⛈', calm: '·', spores: '✧', pulse: '◆', rockfall: '▼', rainbow: '⌒', miasma: '≋', ember: '✦', bloodmoon: '●' };
export const STARTERS = ['pomuru', 'kazakiri', 'yumeran'];
/** 図鑑の並び（species.json の no の順に loadData で作る） */
export const DEX_ORDER = [];
/** 世界の情報（data/worlds.json） */
export const WORLDS = {};

export const modelUrl = (id) => `assets/models/monsters/${id}.glb`;
export const charUrl = (id) => `assets/models/chars/${id}.glb`;

export async function loadData() {
  const get = async (p) => { const r = await fetch(p, { cache: 'no-cache' }); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
  const [species, skills, items, bal, worlds, fusion, ranks, gacha] = await Promise.all(['species', 'skills', 'items', 'balance', 'worlds', 'fusion', 'ranks', 'gacha'].map((n) => get(`data/${n}.json`)));
  Object.assign(DB, { species, skills, items, bal, worlds, fusion, ranks, gacha });
  for (const [id, s] of Object.entries(species)) { s.id = id; s.world ||= 1; }
  for (const [id, s] of Object.entries(skills)) s.id = id;
  for (const [id, s] of Object.entries(items)) s.id = id;
  for (const [id, w] of Object.entries(worlds)) { w.id = +id; WORLDS[id] = w; }
  DEX_ORDER.length = 0;
  DEX_ORDER.push(...Object.values(species).filter((s) => s.no).sort((a, b) => a.no - b.no).map((s) => s.id));
  return DB;
}

export function sp(id) { return DB.species[id]; }
export function sk(id) { return DB.skills[id]; }
export function it(id) { return DB.items[id]; }
/** その世界の魔獣（ボスをふくむ） */
export function worldSpecies(n) { return DEX_ORDER.filter((id) => DB.species[id].world === n); }
/** ランタンの種類（安い順） */
export function lanternTypes() { return Object.values(DB.items).filter((i) => i.kind === 'lantern').sort((a, b) => a.price - b.price); }
export function worldName(n) { return WORLDS[n]?.name || `世界${n}`; }
/** 系統（獣・竜・虫…）の名前 */
export function lineName(id) { return DB.fusion.lines?.[id] || '—'; }
/** 技が固有スキル（その種類の0番目）やボス・ガチャの魔獣の技か（受けつげない） */
export function isUniqueSkill(id) { return !!DB.skills[id]?.unique || Object.values(DB.species).some((s) => (s.kind === 'boss' || s.kind === 'gacha') && s.skills.includes(id)); }
/** ボスやガチャの魔獣のように、野生では出会えない特別な種類か */
export function isSpecialKind(s) { return s && (s.kind === 'boss' || s.kind === 'gacha' || s.kind === 'raid'); }
