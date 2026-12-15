// 倒したときに拾える物（えさ・世界の素材・継承の燃料）。新しい戦い（battle.js）が使う
import { DB } from './data.js';
import { chance, pick } from '../core/util.js';

/** 1体倒したときの落とし物の一覧。kind：'wild'・'boss'・'arena'・'pvp'、worldNo：その場面の世界 */
export function rollDrops(sp, { kind = 'wild', worldNo = 0, isBoss = false } = {}) {
  const out = [];
  if (kind === 'pvp') return out;
  if (kind === 'wild' && chance(0.35)) out.push(pick(['berry', 'berry', 'nut', 'honey', 'fish']));
  // 世界の素材（スキル継承の燃料）：世界1は「森のしずく」。ボスは3つ
  const fuel = DB.fusion?.inherit?.fuelPerWorld?.[worldNo || 0];
  if (fuel && kind !== 'arena') {
    if (isBoss) out.push(fuel, fuel, fuel);
    else if (chance(0.25)) out.push(fuel);
  }
    // 世界2の素材（ランタンの手作り・えさ作りに使う）
    const MAT = { yugezaru: 'yunohana', kazangame: 'yunohana', homuhina: 'yunohana', magunagi: 'lava_orb', meradora: 'lava_orb', hashiraiwa: 'obsidian_shard', hibanagitsune: 'obsidian_shard', gakeyagi: 'obsidian_shard', tsurumogu: 'obsidian_shard', susumori: 'obsidian_shard', calderos: 'lava_orb',
      // 世界3：砂金（古代の布切れはまれ）／世界4：雪綿・古獣の毛
      koganedama: 'sand_gold', sunaagito: 'sand_gold', sunasuberi: 'sand_gold', sunazame: 'sand_gold', kobumizu: 'sand_gold', mizusabo: 'sand_gold', jutanei: 'sand_gold', kagerougitsune: 'sand_gold', scorlex: 'sand_gold',
      yukiwata: 'snow_cotton', aurojika: 'snow_cotton', mofumosu: 'snow_cotton', hyoumaru: 'snow_cotton', suberin: 'snow_cotton', yukidaru: 'snow_cotton', fubukikojo: 'snow_cotton', silvarou: 'snow_cotton',
      // 世界5：海藻・真珠／世界6：光苔・光る鉱石
      yurumana: 'seaweed', hiramiushi: 'seaweed', pukutoge: 'seaweed', naminoriruka: 'seaweed', pokerika: 'pearl', umineko: 'pearl', yadoshiro: 'pearl', sumidako: 'pearl', bokushako: 'pearl', tsurugikajiki: 'pearl', marenadia: 'pearl',
      howatake: 'glowmoss', itobotaru: 'glowmoss', yamitonbo: 'glowmoss', tsuzurigumo: 'glowmoss', kishiari: 'glowmoss', kirayamori: 'glow_ore', bakeishi: 'glow_ore', geomaru: 'glow_ore', suishoumai: 'glow_ore', yaibakama: 'glow_ore', glowvarm: 'glow_ore',
      // 世界7：雲のかけら・雷の結晶／世界8：紫炎のかけら
      fuwamee: 'cloud_piece', nijisui: 'cloud_piece', hayatebusa: 'cloud_piece', kazemomo: 'cloud_piece', sorakujira: 'cloud_piece', haneryu: 'cloud_piece', kazamidori: 'cloud_piece',
      ishigarasu: 'thunder_crystal', raiwashi: 'thunder_crystal', gorokumo: 'thunder_crystal', stratos: 'thunder_crystal', twinvelm: 'thunder_crystal',
      yakuma: 'violet_ember', yumekui: 'violet_ember', kurohomura: 'violet_ember', yamikiba: 'violet_ember', karayoroi: 'violet_ember', magaeru: 'violet_ember', jaryu: 'violet_ember', gougyu: 'violet_ember', ayatsuri: 'violet_ember', gyorome: 'violet_ember', netherion: 'violet_ember', garzark: 'violet_ember' };
  if (kind !== 'arena' && MAT[sp.id] && DB.items[MAT[sp.id]] && (isBoss || chance(0.4))) out.push(MAT[sp.id]);
  const RARE = { makimaki: 'old_cloth', sufine: 'old_cloth', scorlex: 'old_cloth', mofumosu: 'ancient_fur', tsurarakiba: 'ancient_fur', silvarou: 'ancient_fur', sumidako: 'old_cloth', marenadia: 'old_cloth' };
  if (kind !== 'arena' && RARE[sp.id] && DB.items[RARE[sp.id]] && (isBoss || chance(0.12))) out.push(RARE[sp.id]);
  return out.filter((id) => DB.items[id]);
}