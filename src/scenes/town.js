// 始まりの街オクタリア：闘技場・8つのワープ装置・よろず屋・ランタン工房・掲示板・育成の広場・魔獣工房（今後）
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { WorldScene } from '../game/world.js';
import { Sky } from '../world/sky.js';
import { buildTown, setGateState, MeshGround, WORLD_COLORS } from './backdrop.js';
import { HumanActor } from '../game/actors.js';
import { S, partyMons, save, dexCaughtCount, restList, unlocked, bossBeaten, workshopOpen, marketOpen, addItem } from '../game/state.js';
import { healFull } from '../game/monster.js';
import { charUrl, DB, WORLDS, worldName } from '../game/data.js';
import { portraits } from '../ui/portrait.js';
import { bigWord } from '../ui/hud.js';
import { go } from '../main.js';

export async function npcFace(id) {
  return portraits.get('face:' + id, charUrl(id), { frame: 'face', size: 192, yaw: 0.25 });
}

const SMOKE = [0x9ff5c8, 0xffe27a, 0x9fe8f0, 0xf7a8c2, 0xdde6f0];

export class TownScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    await this.baseEnter({ bounds: 55.5, boundsShape: 'circle' });
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 70, fogFar: 250, petals: true });
    this.town = await buildTown(this.scene);
    this.props = this.town.props;
    this.ground = new MeshGround(this.town.ground, 57);
    this.camBlockers = [];
    this.town.root.traverse((o) => { if (o.isMesh && ['town_arena', 'town_houses', 'town_places'].includes(o.name)) this.camBlockers.push(o); });
    if (this.town.market) this.camBlockers.push(...this.town.market.blockers);
    const L = this.town.layout;
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    this.colliders.add(0, 0, 13.9);
    this.updateGates();
    // NPC
    const mk = async (id, def) => {
      const a = await HumanActor.create(id, {});
      a.setPos(def.pos[0], def.pos[2], this);
      a.face(def.rotY, true);
      a.homeYaw = def.rotY;
      a.addTo(this.scene);
      this.npcs.push(a);
      this.colliders.add(def.pos[0], def.pos[2], 0.45);
      return a;
    };
    this.fina = await mk('fina', L.npcs.fina);
    this.baruto = await mk('baruto', L.npcs.baruto);
    this.dan = await mk('dan', L.npcs.dan);
    this.dan.quirk = 'fist';
    if (L.npcs.rume) { this.rume = await mk('rume', L.npcs.rume); this.rume.quirk = 'lantern'; }
    if (L.npcs.gold) { this.gold = await mk('gold', L.npcs.gold); this.gold.quirk = 'gold'; }
    if (L.npcs.penne) { this.penne = await mk('penne', L.npcs.penne); this.penne.quirk = 'penne'; }
    this.updateWorkshop();
    // 人物の顔写真（会話用）
    npcFace('fina'); npcFace('dan'); npcFace('baruto'); if (this.rume) npcFace('rume'); if (this.gold) npcFace('gold'); if (this.penne) npcFace('penne');
    // 自分の出る場所
    let sp = L.spawn, rot = L.spawnRot;
    let camOff = Math.PI;
    if (params.from === 'gate') {
      const g = this.town.gates.find((x) => x.def.world === (params.gate || 1));
      // ワープ装置の少し内側に出て、カメラはななめ後ろから（装置の輪の中にカメラが入らないように）
      if (g) { const k = 41.2 / 43.6; sp = [g.def.front[0] * k, 0, g.def.front[1] * k]; rot = Math.atan2(-g.def.front[0], -g.def.front[1]); camOff = Math.PI + 0.75; }
      else { sp = L.fromGate; rot = L.fromGateRot; }
    } else if (params.from === 'arena') { sp = L.fromArena; rot = L.fromArenaRot; camOff = 0.35; }
    else if (params.from === 'board' && L.spots?.board) { const b = L.spots.board; sp = [b[0], 0, b[2] + 2.4]; rot = Math.PI; camOff = Math.PI; }
    this.player.setPos(sp[0], sp[2], this);
    this.player.face(rot, true);
    this.placePartner();
    // 闘技場から出たときは、正面から主人公と闘技場を映す
    this.rig.yaw = rot + camOff;
    this.rig.snap(this.player.pos);
    this.setupInteracts();
    this.makeTownMap();
    audio.bgm('town');
    this.hud.setQuest('');
    this.smokeT = 0;
    // ほかの魔獣使い（ひとりのときはAI、タブを2つ開くとおたがいが見える）。チュートリアルの最初は出さない
    if (S.flags.tutorialDone || S.flags.tutorial >= 4) this.startCrowd();
    const { townStory } = await import('../game/story.js');
    this.story = townStory;
    setTimeout(() => townStory(this, params), 600);
  }

  startCrowd() {
    if (this.crowd || this._crowdP) return;
    this._crowdP = import('../game/ai_tamer.js').then((m) => { if (this.scene) { this.crowd = new m.TownCrowd(this); this.crowd.start(); } });
  }

  /** ワープ装置の土台の上は少し高い */
  groundAt(x, z) {
    let y = this.ground ? this.ground.height(x, z) : 0;
    if (this.town) for (const g of this.town.gates) {
      const d = Math.hypot(x - g.def.pos[0], z - g.def.pos[2]);
      if (d < 3.75) y = Math.max(y, 0.62 * Math.min(1, (3.75 - d) / 0.55));
    }
    return y;
  }

  /** 行ける世界：世界1と、前の世界のボスを倒した世界（世界8まで。版7.5 で世界8が「制作中」のままだったのを直した） */
  gateOpen(w) { return w === 1 || (w === 2 && (bossBeaten(1) || S.flags.world2Gate)) || (w >= 3 && w <= 8 && bossBeaten(w - 1)); }
  /** 封印はとけたが、まだ制作中の世界（いまはない。8つの世界はすべてできている） */
  gateSoon(w) { return false; }
  updateGates() {
    for (const g of this.town.gates) {
      const w = g.def.world;
      setGateState(g, this.gateOpen(w) ? 'open' : this.gateSoon(w) ? 'soon' : 'sealed');
    }
  }

  /** 魔獣工房：開くと扉の板がはずれ、前の合体の魔法陣が光る */
  updateWorkshop() {
    const open = workshopOpen();
    this.town.root.traverse((o) => {
      if (o.name.startsWith('town_workshop_boards')) o.visible = !open;     // 板と、その輪郭線
      if (o.name.startsWith('town_workshop_glow')) o.visible = open;
    });
    this.workshopGlow = open;
  }

  setupInteracts() {
    const L = this.town.layout;
    const T = (p) => ({ x: p[0], z: p[2] });
    this.addInteract({ ...T(L.npcs.fina.pos), r: 2.6, label: '話す', action: () => this.story(this, { talk: 'fina' }) });
    this.addInteract({ ...T(L.spots.shop), r: 2.8, label: 'お店', action: () => this.talkShop() });
    if (L.spots.lantern) this.addInteract({ ...T(L.spots.lantern), r: 3.0, label: 'お店', action: () => this.talkLantern() });
    this.addInteract({ ...T(L.npcs.dan.pos), r: 2.6, label: '話す', action: () => this.story(this, { talk: 'dan' }) });
    this.addInteract({ ...T(L.spots.board), r: 2.6, label: '調べる', action: () => this.readBoard() });
    this.addInteract({ ...T(L.spots.pen), r: 3.2, label: '育成', action: () => { this.hud.hint('ここは<b>育成の広場</b>。えさや特訓で魔獣を育てよう', 3); this.openMenu('monsters', { id: S.active, open: 'feed' }); } });
    this.addInteract({ ...T(L.spots.workshop), r: 2.9, label: workshopOpen() ? '工房' : '話す', action: () => this.talkWorkshop() });
    this.addInteract({ ...T(L.spots.fountain), r: 3.4, label: '調べる', action: () => this.fountain() });
    this.addInteract({ ...T(L.spots.arena), r: 2.4, label: '入る', action: () => this.enterArena() });
    if (L.spots.gacha) this.addInteract({ ...T(L.spots.gacha), r: 2.4, label: 'ガチャ', action: () => this.useGacha() });
    if (L.spots.trade) this.addInteract({ ...T(L.spots.trade), r: 2.4, label: '交換', action: () => this.useTrade() });
    if (L.spots.market) this.addInteract({ ...T(L.spots.market), r: 2.8, label: marketOpen() ? '取引所' : '話す', action: () => this.talkMarket() });
    if (L.spots.hall) this.addInteract({ ...T(L.spots.hall), r: 2.8, label: '殿堂', action: () => this.useHall() });
    for (const g of this.town.gates) {
      this.addInteract({ x: g.def.front[0], z: g.def.front[1], r: 3.0, label: this.gateOpen(g.def.world) ? 'ワープ' : '調べる', action: () => this.useGate(g) });
    }
  }

  async talkShop() {
    const face = await npcFace('baruto');
    this.baruto.faceTo(this.player.pos.x, this.player.pos.z);
    this.baruto.once('talk');
    const first = !S.flags.hints.shop;
    S.flags.hints.shop = true;
    const lines = first
      ? [{ who: 'バルト', face, text: 'へい、らっしゃい！ よろず屋バルトへようこそ。えさに特訓の道具、回復薬まで、旅のしたくは何でもそろうぜ。' }, { who: 'バルト', face, text: 'キズナランタンは、となりの西の通りの「ランタン工房」で売ってるぜ。ルーメの作るランタンは天下一品だ！' }]
      : [{ who: 'バルト', face, text: 'へい、毎度！ 今日は何にする？' }];
    await this.hud.talk(lines);
    this.baruto.once('laugh');
    this.menuOpen = true;
    const { openMenu } = await import('../ui/menu.js');
    openMenu(this, 'shop', 'baruto', () => { this.menuOpen = false; });
  }

  async talkLantern() {
    const face = this.rume ? await npcFace('rume') : null;
    if (this.rume) { this.rume.faceTo(this.player.pos.x, this.player.pos.z); this.rume.once('talk'); }
    const first = !S.flags.hints.lanternShop;
    S.flags.hints.lanternShop = true;
    const who = 'ルーメ';
    let lines;
    if (first) {
      lines = [
        { who, face, text: 'いらっしゃい！ ここはランタン工房。魔獣を迎えるランタンは、ぜーんぶわたしが吹いたガラスなんだよ。' },
        { who, face, text: 'ランタンは投げると光になって消えちゃうの。捕まえても、外れても1つずつ。でも割れても大丈夫、灯りはまた作れるからね！' },
        { who, face, text: '魔獣を倒したら、投げるランタンを選べるよ。上等なランタンほど捕まえやすいんだ。投げられるのは1回だけだから、よく考えてね。' },
      ];
    } else if (S.flags.w1clear && !S.flags.hints.w1lantern) {
      S.flags.hints.w1lantern = true;
      lines = [{ who, face, text: 'フェルンの野の魔獣をぜんぶ捕まえたんだって？ すごい！ 記念に作った「フェルン灯」、お店にも並べておいたよ。野原の中だけ、とってもよく効くの。' }];
    } else {
      lines = [{ who, face, text: ['今日はどの灯りにする？', '新しい色の煙、見た？ ガラスに混ぜる鉱石で色が変わるんだ。', 'ランタンは1回投げるとなくなるよ。多めに持っていこう。'][Math.floor(Math.random() * 3)] }];
    }
    await this.hud.talk(lines);
    if (this.rume) this.rume.once('cheer');
    this.menuOpen = true;
    const { openMenu } = await import('../ui/menu.js');
    openMenu(this, 'shop', 'lantern', () => { this.menuOpen = false; });
  }

  /** 魔獣工房の親方ゴルド：工房が開く前は「獅子王を倒したら来い」、開いたら合体・継承・見た目の固定 */
  async talkWorkshop() {
    const face = this.gold ? await npcFace('gold') : null;
    const who = 'ゴルド';
    if (this.gold) { this.gold.faceTo(this.player.pos.x, this.player.pos.z); this.gold.once('talk'); }
    if (!workshopOpen()) {
      await this.hud.talk([
        { who, face, text: 'ここは魔獣工房。……悪いが、まだ店は開けられん。' },
        { who, face, text: '世界1の奥の獅子王に勝てるくらいの魔獣使いになったら、また来い。魔獣の合体と、技の受けつぎを教えてやる。' },
      ]);
      return;
    }
    if (!S.flags.hints.goldIntro) {
      S.flags.hints.goldIntro = true;
      addItem('mirror_cloth', 1);
      await this.hud.talk([
        { who, face, text: '……おう、来たか。獅子王に勝ったそうだな。わしは魔獣工房の親方、ゴルドだ。' },
        { who, face, text: 'ここでは「合体」ができる。残したい子を土台に、力をわたす子を素材に選ぶ。土台の種類も見た目もそのままで、素材の育ちの一部を受けつぐんだ。' },
        { who, face, text: 'どの子を土台にするかで、仕上がりは全部変わる。属性・役割・系統の相性がいいほど、大成功しやすい。素材にした子はいなくなるから、よく考えろよ。' },
        { who, face, text: '「スキル継承」では、素材が覚えている技を1つ受けつがせられる。燃料に世界の素材がいる。世界1なら、野の魔獣が落とす「森のしずく」だ。' },
        { who, face, text: 'それと、これをやろう。「姿見の布」だ。かけた子の見た目は、合体しても凸しても変わらなくなる。最初の1枚はおためしだ。' },
        { who, face, text: '工房はメニューの「工房」からでも使える。……それから、闘技場の受付も、おまえを待ってたぞ。' },
      ]);
      audio.sfx('success');
      bigWord('姿見の布をもらった！');
      this.gold && this.gold.once('cheer');
      const { refreshQuest } = await import('../game/story.js');
      refreshQuest(this);
      this.setGoal(null);
      save();
    } else {
      const lines = ['合体ノートを見てみろ。一度うまくいった組み合わせは、相性が正確に分かる。', '守りの護符があれば、失敗しても土台は弱くならん。大事な子のときは持っていけ。', '同じ属性、同じ系統どうしは、よくなじむ。……まあ、例外もあるがな。', 'うわさじゃ、決まった組み合わせと条件で、まったく新しい魔獣が生まれるらしい。', '凸の見た目がじゃまなときは、「見た目」で消せるぞ。強さは変わらん。'];
      await this.hud.talk([{ who, face, text: lines[Math.floor(Math.random() * lines.length)] }]);
    }
    this.gold && this.gold.once(Math.random() < 0.5 ? 'stroke' : 'hammer');
    this.openMenu('workshop', { sub: 'fusion' });
  }

  async readBoard() {
    const caught = dexCaughtCount();
    const lines = [];
    if (!bossBeaten(1)) lines.push({ who: '掲示板', text: '【お知らせ】世界1「フェルンの野」の奥、根の門の先で花冠の獅子王を見たという話あり。世界1の魔獣を5種類倒した者には門が開くらしい。' });
    lines.push({ who: '掲示板', text: `【ランタン工房 開店】西の通りにランタン工房ができました。ランタンは投げると1つなくなります。\n【図鑑】あなたの捕獲数：${caught}種` });
    if (workshopOpen()) lines.push({ who: '掲示板', text: '【魔獣工房 開店】北西の魔獣工房で、合体・スキル継承・見た目の固定ができます。親方ゴルドまで。\n【闘技場】受付キーナがランク戦を受付中。勝ってランクポイントを集め、門番に挑もう。' });
    else lines.push({ who: '掲示板', text: '【闘技場】受付キーナがランク戦を受付中。見習いの魔獣使いも大歓迎！' });
    if (bossBeaten(1) && !bossBeaten(2)) lines.push({ who: '掲示板', text: '【世界2】北東のワープ装置2の先は「ヴァルカ火山」。火口の大扉は、世界2の魔獣を5種類倒すことと、坑道の3つの炉の火種で開くらしい。噴火の赤い円と、溶岩の満ち引きに注意！' });
    lines.push({ who: '掲示板', text: '【便利】右上の「地図」から、ワープ装置やお店の前へひとっとびで行けます。会話は長押しで早送りできます。' });
    if (bossBeaten(2) && !bossBeaten(3)) lines.push({ who: '掲示板', text: '【世界3】ワープ装置3の先は「サブラの砂海」。港の探検家ザハルが罠の使い方を教えてくれるそうだ。王墓の扉は、世界3の魔獣を5種類倒すことと、太陽の石版3つで開くらしい。' });
    if (bossBeaten(3) && !bossBeaten(4)) lines.push({ who: '掲示板', text: '【世界4】ワープ装置4の先は「ニヴェの雪原」。吹雪の「ひえ」は篝火で治る。白銀の神殿の扉は、世界4の魔獣を5種類倒すことと、3つの篝火で開くらしい。' });
    if (bossBeaten(4) && !bossBeaten(5)) lines.push({ who: '掲示板', text: '【世界5】ワープ装置5の先は「マーレの群島」。潮の満ち引きで海の姿が変わる。深淵の大聖堂の扉は、世界5の魔獣を5種類倒すことと、干潮のときに鳴らす3つの潮の鐘で開くらしい。' });
    if (bossBeaten(5) && !bossBeaten(6)) lines.push({ who: '掲示板', text: '【世界6】ワープ装置6の先は「ジオードの地底洞」。暗闇ではランタンの灯りの輪だけがたより。鉱脈の心臓の扉は、世界6の魔獣を5種類倒すことと、3つの結晶の灯り台で開くらしい。' });
    if (bossBeaten(6) && !bossBeaten(7)) lines.push({ who: '掲示板', text: '【世界7】ワープ装置7の先は「ゼフィラの空島」。雲の上の浮き島を、雲の橋と上昇気流の台でわたる。天空の玉座へ跳ぶ大気流の台は、世界7の魔獣を5種類倒すことと、3つの小島の風紋で動くらしい。雷雨の日は光る岩に近づかないこと。' });
    if (bossBeaten(7) && !bossBeaten(8)) lines.push({ who: '掲示板', text: '【世界8】ワープ装置8の先は「ネザリアの魔界」。黒い霧や毒の沼では「穢れ」がたまる。浄火台か「浄火」ボタンで清めよう。魔竜王の玉座へわたる鎖の大橋は、世界8の魔獣を5種類倒すことと、番人が持つ鍵で解く3つの「鎖の封印」で開くらしい。' });
    if ([1, 2, 3, 4, 5, 6, 7, 8].every((n) => bossBeaten(n))) lines.push({ who: '掲示板', text: '【祝】8つの世界のボスがすべてしずめられた！ 掲示板の募集やランク戦で、さらに腕をみがこう。' });
    // ボスを倒した世界のマルチボスの募集（2〜4人。足りない分はAIの魔獣使い）
    const posts = [];
    if (bossBeaten(2)) posts.push({ scene: 'forge', name: 'たたら場へ向かう', text: `【募集】坑道の奥の「たたら場」で、たたら巨兵が目をさました！ 2〜4人で挑む強敵。${S.flags.multi2Win ? `（これまでの勝利 ${S.flags.multi2Win}回）` : ''}`, col: 0xffd8a0 });
    if (bossBeaten(3)) posts.push({ scene: 'mirage', name: '幻の都へ向かう', text: `【募集】砂海の夜に「幻の都」が浮かびあがった！ 蜃気楼の精霊は、人数と同じ数の幻に分かれるという。${S.flags.multi3Win ? `（これまでの勝利 ${S.flags.multi3Win}回）` : ''}`, col: 0xfff0b0 });
    if (bossBeaten(4)) posts.push({ scene: 'glacier', name: '氷河の谷へ向かう', text: `【募集】雪原の奥の氷河で、古獣グレイシモスが目をさました！ 4枚の氷河の鎧を手分けして割れ。${S.flags.multi4Win ? `（これまでの勝利 ${S.flags.multi4Win}回）` : ''}`, col: 0xd8f6ff });
    if (bossBeaten(5)) posts.push({ scene: 'raft', name: '外海の大いかだへ向かう', text: `【募集】群島の外海で、三つ首の大シャチが暴れている！ 3つの首を手分けして気絶させろ。${S.flags.multi5Win ? `（これまでの勝利 ${S.flags.multi5Win}回）` : ''}`, col: 0x9fe8ff });
    if (bossBeaten(6)) posts.push({ scene: 'throne', name: '水晶城の玉座へ向かう', text: `【募集】蟲の巣穴の奥、水晶城の女王蟻が歌いはじめた！ 鉱石を運ぶ働きありを止めろ。${S.flags.multi6Win ? `（これまでの勝利 ${S.flags.multi6Win}回）` : ''}`, col: 0xe2ccff });
    if (bossBeaten(7)) posts.push({ scene: 'stormring', name: '嵐の雲上闘技場へ向かう', text: `【募集】空島の上の嵐の雲に、双頭の嵐竜があらわれた！ 風の首と雷の首を、ほぼ同時にたおせ。${S.flags.multi7Win ? `（これまでの勝利 ${S.flags.multi7Win}回）` : ''}`, col: 0xfff2a0 });
    if (bossBeaten(8)) posts.push({ scene: 'sealhall', name: '魔将の封印の間へ向かう', text: `【募集】魔界の奥の封印の間で、四腕の魔将が目をさました！ 4つの宝珠を、相性のいい属性で割れ。${S.flags.multi8Win ? `（これまでの勝利 ${S.flags.multi8Win}回）` : ''}`, col: 0xd8b0ff });
    // レイド（世界8のボスのあと）：週ごとに入れかわる伝説の魔獣に、最大20人で挑む
    if (bossBeaten(8)) {
      const { RAID, raidBossOf } = await import('../game/coop.js');
      const { weekIndex } = await import('../game/online.js');
      const rb = raidBossOf(), R = RAID[rb], O = S.online.raid;
      const left = O.week === weekIndex() ? Math.max(0, 3 - O.tries) : 3;
      posts.push({ scene: 'raid', raid: rb, name: '天の大祭壇へ（レイド）', text: `【レイド】今週は「${R.name}」が天の大祭壇にあらわれた！ 最大20人で挑む伝説の魔獣。今週の報酬はあと${left}回${left ? '' : '（練習はできる）'}。`, col: R.col });
    }
    if (posts.length) {
      for (const p of posts) lines.push({ who: '掲示板', text: p.text });
      lines[lines.length - 1] = { ...lines[lines.length - 1], choices: [...posts.map((p) => p.name), 'やめておく'] };
      const r = await this.hud.talk(lines);
      if (r != null && r < posts.length) {
        if (!S.active) { this.hud.hint('相棒がいないと戦えない', 2.5); return; }
        this.openRecruitFor(posts[r]);
      }
      return;
    }
    await this.hud.talk(lines);
  }

  /** マルチボスの募集の部屋：役割を選んで、部屋を作る・自動マッチ・ひとりで行く → 場面へ（部屋の人は coop で渡す） */
  async openRecruitFor(p) {
    if (this.menuOpen) return;
    const { COOP, RAID } = await import('../game/coop.js');
    const { openRecruit } = await import('../ui/recruit.js');
    const raid = p.scene === 'raid';
    const C = raid ? RAID[p.raid] : COOP[p.scene];
    this.menuOpen = true;
    const cfg = raid
      ? { kind: 'raid', boss: p.raid, title: C.name, sub: '天の大祭壇のレイド。最大20人で1体のボスの体力をけずる（制限時間10分）。足りない分はAIの魔獣使いが入るので、ひとりでも挑めます。評価は20人の中の貢献の順位で決まります。', roles: C.roles, max: 20 }
      : { kind: 'multi', boss: p.scene, title: C.name, sub: `世界${C.world}のマルチボス。2〜4人で挑む強敵です。足りない分はAIの魔獣使いが入るので、ひとりでも挑めます。`, roles: C.roles, max: 4 };
    openRecruit(this, cfg, {
      onGo: ({ role, members, room }) => {
        this.menuOpen = false;
        this.cinema = true;
        this.fx.rise(this.player.pos, { color: p.col, count: 40, radius: 1.2, speed: 4 });
        setTimeout(() => go(p.scene, { fadeColor: 'black', coop: { role, members, room, boss: p.raid || p.scene } }), 600);
      },
      onClose: () => { this.menuOpen = false; },
    });
  }

  /** ガチャの機械：はじめてのときだけ機械の説明の札を読む */
  async useGacha() {
    if (this.menuOpen) return;
    const G = DB.gacha;
    if (!S.flags.hints.gacha) {
      S.flags.hints.gacha = true;
      await this.hud.talk([
        { who: 'ガチャの機械', text: `【ガチャの機械】ハンドルを回すと、カプセルが1つ出てくる。1回${G.price.toLocaleString()}G、10連は${G.price10.toLocaleString()}G（10連はミシック以上が1つ確定）。` },
        { who: 'ガチャの機械', text: 'カプセルの色は、コモン・レア・ミシック・レジェンド・虹・伝説の6つ。虹と伝説のカプセルには、ここでしか会えない魔獣が入っているという……。' },
        { who: 'ガチャの機械', text: 'がらくたが出たら、となりの交換機へ。お金に両替したり、まとめてガチャ券に替えたりできる。' },
      ]);
      save();
    }
    this.menuOpen = true;
    this.player.faceTo && this.player.faceTo(this.town.layout.machines.pos[0] - 2.3, this.town.layout.machines.pos[2]);
    const { openGacha } = await import('../ui/gacha.js');
    openGacha(this, () => { this.menuOpen = false; this.refreshPartnerHud(); });
  }

  /** ガチャのハンドルを回す（画面の演出といっしょに、街の機械も） */
  turnGachaHandle() {
    this.handleT = 0.9;
    const m = this.town.layout.machines;
    if (m) this.fx.rise(new THREE.Vector3(m.pos[0] - 2.3, 1.9, m.pos[2]), { color: 0xffe27a, count: 14, radius: 0.6, size: 0.35, speed: 2 });
  }

  /** 交換機：いらない物の両替・決まった交換・ほかの魔獣使いとの交換 */
  async useTrade() {
    if (this.menuOpen) return;
    if (!S.flags.hints.trade) {
      S.flags.hints.trade = true;
      await this.hud.talk([
        { who: '交換機', text: '【交換機】いらない物をお金に両替できる。がらくたは決まった値段で、道具は買った値段の4割ほどで引きとる。' },
        { who: '交換機', text: '「絆の星」5つを「絆の大星」1つに、がらくた10こを「ガチャ券」1枚に替えることもできる。' },
        { who: '交換機', text: '街にいるほかの魔獣使いと、魔獣や道具を交換することもできる。おたがいが「はい」を押したら交換成立。' },
      ]);
      save();
    }
    this.menuOpen = true;
    this.coinSpin = 1.6;
    const { openTrade } = await import('../ui/trade.js');
    openTrade(this, () => { this.menuOpen = false; this.refreshPartnerHud(); });
  }

  /** 取引所の係ペンネ：世界2のボスを倒すまでは準備中。開いたら市場（固定価格の早いもの順） */
  async talkMarket() {
    if (this.menuOpen) return;
    const face = this.penne ? await npcFace('penne') : null;
    const who = 'ペンネ';
    if (this.penne) { this.penne.faceTo(this.player.pos.x, this.player.pos.z); this.penne.once('bow'); }
    if (!marketOpen()) {
      await this.hud.talk([
        { who, face, text: 'ここは商人ギルドの取引所です。……ただいま開店の準備中でして。' },
        { who, face, text: 'ヴァルカ火山の奥の大きな魔獣がしずまれば、旅の商人たちもこの街へ来られるようになります。それまで、帳面の整理をしておきますね。' },
      ]);
      this.penne && this.penne.once('write');
      return;
    }
    if (!S.flags.hints.marketIntro) {
      S.flags.hints.marketIntro = true;
      await this.hud.talk([
        { who, face, text: 'いらっしゃいませ。取引所の係、ペンネと申します。火山がしずまって、ようやく旅の商人たちが戻ってきました。' },
        { who, face, text: 'ここでは、魔獣使いどうしが品物を売り買いできます。値段は出品した人が決めた固定価格、早いもの順です。' },
        { who, face, text: '出品には、合計の2%の出品料がかかります。売れたお金は税を5%引いて「売上箱」へ。次にいらしたとき、お渡しします。' },
        { who, face, text: '出品したての品は、60秒のあいだ見るだけですよ。同じ2秒に何人も買おうとしたら、抽選です。……ずるをする方には、容赦しませんので。' },
        { who, face, text: '値段は「基準の値段」の半分から3倍まで。最近10件の取引の平均と最安値を帳面に書いておきますので、参考にどうぞ。' },
        { who, face, text: 'わたしからも、毎日の「いつもの品」と、4時間ごとの「めずらしい品」をご用意しています。いらない物の引きとりは、基準の4割です。' },
      ]);
      this.penne && this.penne.once('glasses');
      save();
    } else {
      const lines = ['相場の数字なら、すべて覚えています。', '今日のめずらしい品は、もうご覧になりました？', '安すぎる値段は、すぐに売れてしまいますよ。', '売上箱、たまっていませんか？', '出品は1日20件までです。'];
      await this.hud.talk([{ who, face, text: lines[Math.floor(Math.random() * lines.length)] }]);
    }
    this.menuOpen = true;
    const { openMarket } = await import('../ui/market.js');
    openMarket(this, () => { this.menuOpen = false; this.refreshPartnerHud(); this.penne && this.penne.once('bow'); });
  }

  /** 殿堂：週のランキングと、これまでの週の上位 */
  async useHall() {
    if (this.menuOpen) return;
    if (!S.flags.hints.hall) {
      S.flags.hints.hall = true;
      await this.hud.talk([
        { who: '殿堂', text: '【殿堂】金の板に、その週のランキング上位の魔獣使いの名前が刻まれる。週は毎週月曜の朝4時に締め切られる。' },
        { who: '殿堂', text: 'ランキングは「闘技場」「図鑑」「討伐の貢献」「凸」の4つ。1位には称号と、ごほうびのお金・ガチャ券がおくられる。' },
      ]);
      save();
    }
    this.menuOpen = true;
    const { openRanking } = await import('../ui/ranking.js');
    openRanking(this, () => { this.menuOpen = false; });
  }

  async fountain() {
    for (const m of partyMons()) healFull(m);
    audio.sfx('heal');
    if (this.partner) this.fx.rise(this.partner.pos, { color: 0x9ad6f2, count: 26 });
    this.refreshPartnerHud();
    save();
    this.hud.toast('噴水の水で、魔獣たちが元気になった！（セーブしました）', 2.2);
  }

  async enterArena() {
    if (!S.active) { this.hud.hint('まずは相棒をむかえよう', 2.5); return; }
    if (!S.flags.tutorialDone && S.flags.tutorial < 4) { this.hud.hint('闘技場は、あとでダンが案内してくれるよ', 2.5); return; }
    audio.sfx('open');
    go('arena', { mode: S.flags.tutorial === 4 ? 'dan' : 'menu' });
  }

  async useGate(g) {
    const w = g.def.world;
    if (this.gateOpen(w)) {
      if (!S.active) { this.hud.hint('相棒がいないと世界へは行けない', 2.5); return; }
      const W = WORLDS[w];
      // 登録した休み場があれば、どこから始めるか選べる
      let rest = null;
      const regs = (W.rest || []).filter((r) => restList(w).includes(r.id));
      if (regs.length && S.flags.tutorialDone) {
        const opts = [W.entrance || '世界の入口', ...regs.map((r) => r.name), 'やめる'];
        const r = await this.hud.talk([{ who: '', text: `世界${w}「${worldName(w)}」へ。どこから始める？`, choices: opts }]);
        if (r == null || r === opts.length - 1) return;
        rest = r === 0 ? null : regs[r - 1].id;
      } else if (w >= 2 && w <= 8 && !S.flags['w' + w + 'intro']) {
        const advice = { 2: '熱さに強い子や、水の技を使える子がいると心強い。', 3: '暑さとすばしこい魔獣に気をつけて。水や風の技を使える子がいると心強い。', 4: '寒さで体が冷える。火の魔獣や、地の技を使える子がいると心強い。',
          5: '潮の満ち引きと深い海に気をつけて。雷や草の技を使える子がいると心強い。', 6: '暗闇の洞窟。光や水の技を使える子と、ランタンをたくさん持っていこう。',
          7: '雲の上の浮き島。突風と雷に気をつけて。氷の技を使える子や、光の魔獣がいると心強い。', 8: '穢れた魔界。体が重くなる黒い霧に気をつけて。光の魔獣と、浄火のランタンを持っていこう。' }[w];
        const r = await this.hud.talk([{ who: '', text: `世界${w}「${worldName(w)}」へ行く？ おすすめのレベルは${(W.rec || W.lv)[0]}〜${(W.rec || W.lv)[1]}。${advice}`, choices: ['行く', 'やめる'] }]);
        if (r !== 0) return;
      }
      const col = { 2: 0xffb86a, 3: 0xffd45a, 4: 0x9fe8ff, 5: 0x4fc8f0, 6: 0xc8a8ff, 7: 0xbfe6ff, 8: 0xb070ff }[w] || 0x9cff8a;
      audio.sfx('warp');
      this.cinema = true;
      this.fx.pillar(new THREE.Vector3(g.def.pos[0], 0.6, g.def.pos[2]), { color: col, height: 9, radius: 2.4, life: 1.4 });
      this.fx.rise(this.player.pos, { color: { 2: 0xffd8a0, 3: 0xfff0b0, 4: 0xd8f6ff, 5: 0xbff0ff, 6: 0xe2ccff, 7: 0xeaf8ff, 8: 0xd8b0ff }[w] || 0xc8ffb0, count: 50, radius: 1.2, speed: 4 });
      setTimeout(() => go(W.scene || 'world' + w, { from: rest ? 'rest' : 'gate', rest, fadeColor: 'white' }), 700);
      return;
    }
    if (this.gateSoon(w)) {
      await this.hud.talk([`世界${w}「${worldName(w)}」のワープ装置。封印はとけている…けれど、光の幕のむこうはまだ静かだ。`, `【世界${w}　制作中】`]);
      return;
    }
    audio.sfx('seal');
    await this.hud.talk([`世界${w}「${worldName(w)}」のワープ装置。重い鎖と石の封印で閉ざされている。`]);
  }

  // ---------------------------------------------------------------- 地図とひとっとび移動
  mapTitle() { return '始まりの街オクタリア'; }
  mapView() { return { cx: 0, cz: 0, half: 58 }; }
  canReturnTown() { return false; }
  mapDestinations() {
    const L = this.town.layout, p = this.player.pos;
    const out = [];
    const face = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
    const add = (key, name, icon, color, x, z, yaw, extra = {}) => out.push({ key: 'town:' + key, name, icon, color, x, z, yaw, here: Math.hypot(p.x - x, p.z - z) < 4, ...extra });
    for (const g of this.town.gates) {
      const w = g.def.world, [fx, fz] = g.def.front;
      const open = this.gateOpen(w), soon = this.gateSoon(w);
      add('gate' + w, `ワープ装置${w}`, String(w), WORLD_COLORS[w - 1], fx, fz, face(fx, fz, g.def.pos[0], g.def.pos[2]),
        { short: String(w), sub: `世界${w}「${worldName(w)}」` + (open ? '' : soon ? '（制作中）' : '（封印）'), desc: open ? `ワープ装置の前に出ます。装置にふれると世界${w}へ。` : soon ? '封印はとけている。光の幕のむこうは、まだ静か。' : '重い鎖と石の封印で閉ざされている。前までは行けます。' });
    }
    const sp = L.spots;
    const spot = (key, name, icon, color, s, look, desc, extra) => s && add(key, name, icon, color, s[0], s[2], face(s[0], s[2], look[0], look[1]), { desc, ...extra });
    spot('arena', '闘技場', '⚔', '#C13D4B', sp.arena, [0, 0], '闘技場の入口。練習試合ができる。');
    spot('lantern', 'ランタン工房', '🏮', '#2E6A6A', sp.lantern, [L.npcs.rume ? L.npcs.rume.pos[0] : sp.lantern[0], (L.npcs.rume ? L.npcs.rume.pos[2] : sp.lantern[2]) + 3], 'ルーメのお店。キズナランタン・銀灯・金灯・世界限定のランタン。');
    spot('shop', 'よろず屋', '🛒', '#D9A21E', sp.shop, [L.npcs.baruto.pos[0], L.npcs.baruto.pos[2]], 'バルトのお店。えさ・特訓の道具・回復薬。');
    spot('workshop', '魔獣工房', '⚙', '#7C51C0', sp.workshop, [sp.workshop[0], sp.workshop[2] - 4], workshopOpen() ? '親方ゴルドの工房。合体・スキル継承・見た目の固定。' : '親方ゴルドの工房。世界1のボスを倒すと開く。');
    spot('pen', '育成の広場', '🌾', '#7FB458', sp.pen, [sp.pen[0] + 1.2, sp.pen[2] + 3.2], 'えさや特訓で魔獣を育てる広場。');
    spot('board', '掲示板', '📜', '#9A6A3C', sp.board, [sp.board[0], sp.board[2] - 2], '街のお知らせ。');
    spot('fountain', '噴水', '⛲', '#4FA6E8', sp.fountain, [sp.fountain[0], sp.fountain[2] - 3.6], '魔獣が元気になる噴水。フィナがいる。', { big: true });
    const mc = L.machines;
    if (mc) {
      // 2つのピンは近いので、絵の上では北と南にずらす
      spot('gacha', 'ガチャの機械', '🎁', '#E2493A', sp.gacha, [mc.pos[0] - 2.3, mc.pos[2]], `1回${DB.gacha.price.toLocaleString()}G・10連${DB.gacha.price10.toLocaleString()}G。虹と伝説のカプセルには、ここだけの魔獣が。`, { pinX: sp.gacha[0] - 1.0, pinZ: sp.gacha[2] - 6.5 });
      spot('trade', '交換機', '💱', '#3A6AC8', sp.trade, [mc.pos[0] + 2.3, mc.pos[2]], 'いらない物の両替・決まった交換・ほかの魔獣使いとの交換。', { pinX: sp.trade[0] + 2.0, pinZ: sp.trade[2] + 5.7 });
    }
    if (sp.market) spot('market', '取引所', '⚖', '#3A6EC2', sp.market, [sp.market[0] + 3, sp.market[2]], marketOpen() ? '係ペンネの取引所。魔獣使いどうしの売り買い・いつもの品・めずらしい品。' : '商人ギルドの取引所。世界2のボスを倒すと開く。', { pinX: sp.market[0] + 4.5 });
    if (sp.hall) spot('hall', '殿堂', '🏆', '#C9A25A', sp.hall, [sp.hall[0] - 3, sp.hall[2]], '週のランキング上位の名前が刻まれる塔。ランキングと、これまでの週の結果。', { pinX: sp.hall[0] - 4.5 });
    return out;
  }

  makeTownMap() {
    const L = this.town.layout;
    const half = 62, size = 512;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#79aa56' });
    this.makeMinimap((g, P, s, hasTop) => {
      if (hasTop) {
        // 真上からの景色の上に、ワープ装置の色の輪だけ重ねる
        for (const gt of this.town.gates) { g.strokeStyle = WORLD_COLORS[gt.def.world - 1]; g.lineWidth = 1.4 * s; g.beginPath(); g.arc(...P(gt.def.pos[0], gt.def.pos[2]), 4.2 * s, 0, Math.PI * 2); g.stroke(); }
        return;
      }
      g.fillStyle = '#8fbf6a'; g.beginPath(); g.arc(...P(0, 0), 58 * s, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#e2d4b0'; g.lineWidth = 6 * s; g.beginPath(); g.arc(...P(0, 0), 36.5 * s, 0, Math.PI * 2); g.stroke();
      g.lineWidth = 5 * s;
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; g.beginPath(); g.moveTo(...P(Math.cos(a) * 13, Math.sin(a) * 13)); g.lineTo(...P(Math.cos(a) * 34, Math.sin(a) * 34)); g.stroke(); }
      g.fillStyle = '#d8c49a'; g.beginPath(); g.arc(...P(0, 0), 13 * s, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#8a7a64'; g.lineWidth = 2 * s; g.beginPath(); g.arc(...P(0, 0), 58.5 * s, 0, Math.PI * 2); g.stroke();
      for (const gt of this.town.gates) { g.fillStyle = WORLD_COLORS[gt.def.world - 1]; g.beginPath(); g.arc(...P(gt.def.pos[0], gt.def.pos[2]), 3 * s, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#7cc6ea'; g.beginPath(); g.arc(...P(0, 26), 2.6 * s, 0, Math.PI * 2); g.fill();
      const bld = (x, z, w, d, c) => { g.fillStyle = c; g.fillRect(...P(x - w / 2, z - d / 2), w * s, d * s); };
      bld(17, 16.3, 6, 4.2, '#c13d4b'); bld(-17, 16, 3.4, 1.2, '#9a6a3c'); bld(-17, -17.5, 5.2, 4.2, '#8a8070');
      if (L.spots.lantern) bld(-25.5, 8, 6, 4.2, '#2e6a6a');
      if (L.machines) { const [mx, , mz] = L.machines.pos; bld(mx - 2.3, mz, 1.8, 1.8, '#e2493a'); bld(mx + 2.3, mz, 1.9, 1.9, '#3a6ac8'); }
      if (L.market) { const [mx, , mz] = L.market.pos; bld(mx + 2.6, mz, 5.2, 7.6, '#e8e0c8'); }
      if (L.hall) { const [hx, , hz] = L.hall.pos; g.fillStyle = '#c9a25a'; g.beginPath(); g.arc(...P(hx - 1.2, hz), 2.6 * s, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = '#a07a50'; g.lineWidth = 1.5 * s; g.beginPath(); g.arc(...P(17, -17), 6.2 * s, 0, Math.PI * 2); g.stroke();
    }, size, size / (half * 2), { top });
    this.miniDots = () => {
      const d = [{ x: this.fina.pos.x, z: this.fina.pos.z, c: '#e87a2e' }, { x: this.baruto.pos.x, z: this.baruto.pos.z, c: '#d9a21e' }, { x: this.dan.pos.x, z: this.dan.pos.z, c: '#c13d4b' }];
      if (this.rume) d.push({ x: this.rume.pos.x, z: this.rume.pos.z, c: '#2e8a8a' });
      if (this.gold) d.push({ x: this.gold.pos.x, z: this.gold.pos.z, c: '#7c51c0' });
      if (this.penne) d.push({ x: this.penne.pos.x, z: this.penne.pos.z, c: '#2e4a6a' });
      if (this.crowd) for (const t of this.crowd.list) d.push({ x: t.actor.pos.x, z: t.actor.pos.z, c: t.ai ? '#f4ead2' : '#7fd8ff', r: t.ai ? 2.2 : 2.6 });   // ほかのプレイヤーは水色
      return d;
    };
  }

  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    // NPC：近づくとこちらを向く、ときどきクセの動き
    for (const n of this.npcs) {
      const d = n.dist(this.player);
      if (d < 4.5) n.faceTo(this.player.pos.x, this.player.pos.z); else n.face(n.homeYaw);
      n.qT = (n.qT ?? 3 + Math.random() * 4) - rdt;
      if (n.qT <= 0 && n.lockT <= 0) {
        n.qT = 5 + Math.random() * 6;
        if (n.quirk === 'fist') n.once('fist'); else if (n.id === 'baruto') n.once(Math.random() < 0.5 ? 'laugh' : 'wave'); else if (n.quirk === 'lantern') n.once(d < 6 ? 'wave' : 'cheer');
        else if (n.quirk === 'gold') n.once(d < 6 ? 'stroke' : 'hammer');
        else if (n.quirk === 'penne') n.once(d < 6 ? (Math.random() < 0.5 ? 'glasses' : 'bow') : 'write');
        else if (d < 6) n.once('wave');
      }
    }
    if (this.crowd) this.crowd.update(dt, rdt);
    // ゲートの光の幕がゆらめく
    const t = engine.time;
    for (const g of this.town.gates) {
      if (g.portal && g.portal.visible) g.portal.scale.set(1 + Math.sin(t * 2 + g.def.world) * 0.02, 1, 1 + Math.cos(t * 2.3 + g.def.world) * 0.02);
      if (g.state !== 'sealed' && Math.random() < 0.05) this.fx.rise(new THREE.Vector3(g.def.pos[0], 0.6, g.def.pos[2]), { color: g.color.getHex(), count: 1, radius: 2, size: 0.3, speed: 1.2 });
    }
    // ランタン工房の煙突から色とりどりの煙
    const sm = this.town.layout.spots.lanternSmoke;
    if (sm && Math.hypot(this.player.pos.x - sm[0], this.player.pos.z - sm[2]) < 70) {
      this.smokeT -= rdt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.16;
        this.fx.rise(new THREE.Vector3(sm[0], sm[1], sm[2]), { color: SMOKE[Math.floor(engine.time * 0.7) % SMOKE.length], count: 1, radius: 0.25, size: 0.55, speed: 1.1, life: 2.4 });
      }
    }
    // ガチャの機械：ハンドルを回すと1回転、ドームのカプセルがはねる。交換機のてっぺんの金貨はいつも回る（使うと速く）
    const M = this.town.machines;
    if (M) {
      if (this.handleT > 0) {
        this.handleT = Math.max(0, this.handleT - rdt);
        const k = 1 - this.handleT / 0.9, a = -Math.PI * 2 * (k * k * (3 - 2 * k));
        for (const o of M.handle) o.rotation.z = a;
        for (const o of M.caps) o.position.y = o.userData.base.y + Math.abs(Math.sin(k * Math.PI * 4)) * 0.05 * (1 - k);
      }
      this.coinSpin = Math.max(0, (this.coinSpin || 0) - rdt);
      const sp = 1.4 + this.coinSpin * 5;
      for (const o of M.coin) o.rotation.y += rdt * sp;
    }
    this.sky.setTime(S.world.hour); this.sky.setWeather(S.world.weather);
    this.sky.update(dt, engine.time, this.player.pos);
    this.props.update(this.camera.position, this.player.pos);
    this.wind = this.sky.windK;
  }

  async exit() { if (this.crowd) this.crowd.stop(); this.baseExit(); }
}
