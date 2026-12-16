// 街の「ほかの魔獣使い」
//  ・ほかのプレイヤー（オンラインの人・となりのタブの人）は PeerCrowd（peers.js）が出す。世界でも同じしくみ。
//  ・版7.4：街を歩く AI の「旅の魔獣使い」はやめた（少しでも軽くするため）。街にいるのは本物のプレイヤーだけ。
//  ・makeTamer は交換機の「魔獣使いの申し出」（trade.js）の名前と称号に使う。
import { PeerCrowd } from './peers.js';
import { S, activeMon } from './state.js';
import { DB, worldSpecies } from './data.js';
import { rng } from '../core/util.js';

const NAMES = ['ユウ', 'ハルカ', 'ソラ', 'ミオ', 'レン', 'コハク', 'アオイ', 'ヒナタ', 'カイ', 'ツムギ', 'リク', 'サクラ', 'ナギ', 'ルカ', 'シオン', 'イブキ', 'トワ', 'ミナト', 'スズ', 'カエデ', 'ハヤテ', 'ノア', 'ユキ', 'ヨル'];
const TITLES = ['見習い魔獣使い', '草原の旅人', '捕獲の名人', '闘技場の常連', '図鑑あつめ中', '凸を重ねる者', 'ランタン好き', '夜歩きの探検家', 'のんびり屋', '花冠を見た者'];
const HAIR_COLORS = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#F2EBDD', '#5A6FB8', '#7FB46A'];
const CLOTH_COLORS = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8', '#8A5A3A', '#4A4A58'];

/** AIの魔獣使いを1人作る。seed が同じなら同じ人になる（交換機の申し出の名前） */
export function makeTamer(seed) {
  const r = rng(seed);
  const R = (a) => a[Math.floor(r() * a.length)];
  const pool = [...worldSpecies(1), ...(S.flags.bossDefeated ? worldSpecies(2) : [])].filter((id) => DB.species[id].kind !== 'boss');
  const boss = S.flags.bossDefeated && r() < 0.1;
  const species = boss ? 'verdarion' : R(pool);
  const base = activeMon()?.stats.level || 5;
  return {
    id: 'ai' + seed, ai: true,
    name: R(NAMES), title: R(TITLES),
    look: { hair: Math.floor(r() * 6), hairColor: R(HAIR_COLORS), clothColor: R(CLOTH_COLORS) },
    partner: { species, level: Math.max(3, Math.min(DB.bal.levelCap, Math.round(base + r() * 8 - 3))), scale: boss ? 0.62 : +(0.9 + r() * 0.2).toFixed(2), shiny: r() < 0.04 },
    withPartner: boss || r() < 0.65,
    partnerName: DB.species[species].name,
    speed: 2.2 + r() * 0.6,
  };
}

/** 街：ほかのプレイヤー（PeerCrowd の街の部屋）。AI の魔獣使いは出さない */
export class TownCrowd extends PeerCrowd {
  constructor(w) { super(w, 'town'); }
}
