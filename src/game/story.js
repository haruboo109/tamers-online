// チュートリアルと目標：フィナの案内、相棒えらび、はじめての捕獲、えさ、練習試合、1凸
import * as THREE from 'three';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { h, wait } from '../core/util.js';
import { DB, STARTERS, ELEMENTS, ROLES, charUrl, worldSpecies, DEX_ORDER } from './data.js';
import { S, save, giftStarter, addItem, addMonster, activeMon, dexCaughtCount, worldBeatenCount } from './state.js';
import { createMonster, monName } from './monster.js';
import { MonsterActor } from './actors.js';
import { portraits } from '../ui/portrait.js';
import { bigWord } from '../ui/hud.js';
import { go } from '../main.js';

export const T = { START: 0, GATE: 1, CAPTURE: 2, FEED: 3, ARENA: 4, TOTSU: 5 };
/** ボスの扉を開くのに倒す、その世界の魔獣の種類の数（data/worlds.json の doorSpecies。捕まえた種も倒した数に入る） */
export const doorNeed = (k) => DB.worlds[k]?.doorSpecies || 5;
/** 扉の碑文の数字（五つ・六つ…） */
export const KANJI_NUM = ['〇', '一つ', '二つ', '三つ', '四つ', '五つ', '六つ', '七つ', '八つ', '九つ', '十'];
const face = (id) => portraits.get('face:' + id, charUrl(id), { frame: 'face', size: 192, yaw: 0.25 });

export async function fina(lines) {
  const f = await face('fina');
  return lines.map((t) => (typeof t === 'string' ? { who: 'フィナ', face: f, text: t } : { who: 'フィナ', face: f, ...t }));
}
async function dan(lines) {
  const f = await face('dan');
  return lines.map((t) => ({ who: 'ダン', face: f, text: t }));
}

export function questFor(w) {
  const F = S.flags;
  const n = dexCaughtCount();
  if (!F.tutorialDone) {
    switch (F.tutorial) {
      case T.START: return ['フィナに話しかけよう', ''];
      case T.GATE: return ['北のワープ装置から世界1へ行こう', ''];
      case T.CAPTURE: return ['マメポンを捕まえよう', 'そっと歩いて近づき、「戦う」で戦闘'];
      case T.FEED: return F.fedOnce ? ['ワープ台から街へ戻ろう', ''] : ['捕まえた魔獣にえさをあげよう', 'メニュー →「魔獣」→「えさ」'];
      case T.ARENA: return ['闘技場の前のダンに話しかけよう', '練習試合'];
      case T.TOTSU: return ['フィナに話しかけよう', '「凸」を体験'];
      default: break;
    }
  }
  const need = DB.bal.rootGateSpecies;
  const b1 = worldBeatenCount(1);
  if (!F.rootGate) return [`世界1の魔獣を${need}種類倒して根の門を開こう`, `倒した種類 ${b1}/${need}　根の門まであと${Math.max(0, need - b1)}種`];
  if (!F.bossDefeated) return ['根の門の先、大樹の広場へ', '花冠の獅子王が待っている'];
  // 第2部：獅子王のあとは魔獣工房と銅ランク昇格戦
  if (!F.hints.goldIntro) return ['魔獣工房の親方ゴルドに会おう', '街の北西。合体・スキル継承・見た目の固定'];
  if (!F.hints.kinaIntro) return ['闘技場の受付キーナに話しかけよう', 'ランク戦で銅ランクをめざそう'];
  // 世界2「ヴァルカ火山」
  if (!F.bossWorld?.[2]) {
    if (!F.w2intro && !(w && w.worldNo === 2)) return ['世界2「ヴァルカ火山」へ行こう', '街の北東のワープ装置2から'];
    const c2 = worldBeatenCount(2);
    const e2 = (F.w2forges || []).filter(Boolean).length, n2 = doorNeed(2);
    if (!F.w2door) {
      if (c2 < n2) return [`世界2の魔獣を${n2}種類倒そう`, `世界2 ${c2}/${n2}　炉の火種 ${e2}/3`];
      if (e2 < 3) return ['坑道の3つの炉から火種を集めよう', `炉の火種 ${e2}/3　東の鍛冶跡の坑道`];
      return ['火口の大扉へ', `${n2}種類と火種3つがそろった！`];
    }
    return ['火口の玉座へ', '熔岩の鎧竜カルデロスが眠っている'];
  }
  // 世界3「サブラの砂海」
  const caught = (k) => worldBeatenCount(k);   // 倒した種類（捕まえた種もふくむ）
  if (!F.bossWorld?.[3]) {
    if (!F.w3intro && !(w && w.worldNo === 3)) return ['世界3「サブラの砂海」へ行こう', '街のワープ装置3から（たたら場やランク戦も挑める）'];
    if (!F.trapLearned) return ['砂の港の探検家ザハルに話を聞こう', 'ワープ台のそばの天幕。罠の使い方を教えてくれる'];
    const c3 = caught(3), t3 = (F.w3tablets || []).filter(Boolean).length, n3 = doorNeed(3);
    if (!F.w3door) {
      if (c3 < n3) return [`世界3の魔獣を${n3}種類倒そう`, `世界3 ${c3}/${n3}　太陽の石版 ${t3}/3`];
      if (t3 < 3) return ['太陽の石版を3つ集めよう', `石版 ${t3}/3　柱廊・毒沼・大階段`];
      return ['王墓の扉へ', `${n3}種類と石版3つがそろった！`];
    }
    return ['王墓の祭壇へ', '王墓の黄金蠍スコルレクスが眠っている'];
  }
  // 世界4「ニヴェの雪原」
  if (!F.bossWorld?.[4]) {
    if (!F.w4intro && !(w && w.worldNo === 4)) return ['世界4「ニヴェの雪原」へ行こう', '街のワープ装置4から（幻の都や銀ランク戦も挑める）'];
    const c4 = caught(4), b4 = (F.w4fires || []).filter(Boolean).length, n4 = doorNeed(4);
    if (!F.w4door) {
      if (c4 < n4) return [`世界4の魔獣を${n4}種類倒そう`, `世界4 ${c4}/${n4}　篝火 ${b4}/3`];
      if (b4 < 3) return ['吹雪の尾根の篝火を3つともそう', `篝火 ${b4}/3　薪は駅・森・洞にある（持っている薪 ${S.items.firewood || 0}）`];
      return ['白銀の神殿の扉へ', `${n4}種類と篝火3つがそろった！`];
    }
    return ['白銀の神殿へ', '白銀の狼王シルヴァロウが眠っている'];
  }
  // 世界5「マーレの群島」
  if (!F.bossWorld?.[5]) {
    if (!F.w5intro && !(w && w.worldNo === 5)) return ['世界5「マーレの群島」へ行こう', '街のワープ装置5から（氷河の谷や銀ランク戦も挑める）'];
    const c5 = caught(5), b5 = (F.w5bells || []).filter(Boolean).length, n5 = doorNeed(5);
    if (!F.w5door) {
      if (c5 < n5) return [`世界5の魔獣を${n5}種類倒そう`, `世界5 ${c5}/${n5}　潮の鐘 ${b5}/3`];
      if (b5 < 3) return ['干潮のときに潮の鐘を3つ鳴らそう', `潮の鐘 ${b5}/3　潮だまりの磯・入口の島・泡の都`];
      return ['深淵の大聖堂の扉へ', `${n5}種類と潮の鐘3つがそろった！`];
    }
    return ['深淵の大聖堂へ', '潮冠の海竜マーレディアが眠っている'];
  }
  // 世界6「ジオードの地底洞」
  if (!F.bossWorld?.[6]) {
    if (!F.w6intro && !(w && w.worldNo === 6)) return ['世界6「ジオードの地底洞」へ行こう', '街のワープ装置6から（外海の大いかだも挑める）'];
    const c6 = caught(6), t6 = (F.w6towers || []).filter(Boolean).length, n6 = doorNeed(6);
    if (!F.w6door) {
      if (c6 < n6) return [`世界6の魔獣を${n6}種類倒そう`, `世界6 ${c6}/${n6}　灯り台 ${t6}/3`];
      if (t6 < 3) return ['3つの灯り台に結晶を入れてともそう', `灯り台 ${t6}/3　結晶は回廊・地底湖・大空洞に（持っている結晶 ${S.items.tower_crystal || 0}）`];
      return ['鉱脈の心臓の扉へ', `${n6}種類と灯り台3つがそろった！`];
    }
    return ['鉱脈の心臓へ', '晶脈の竜蟲グロウヴァームが眠っている'];
  }
  // 世界7「ゼフィラの空島」
  if (!F.bossWorld?.[7]) {
    if (!F.w7intro && !(w && w.worldNo === 7)) return ['世界7「ゼフィラの空島」へ行こう', '街のワープ装置7から（水晶城の玉座も挑める）'];
    const c7 = caught(7), k7 = (F.w7crests || []).filter(Boolean).length, n7 = doorNeed(7);
    if (!F.w7door) {
      if (c7 < n7) return [`世界7の魔獣を${n7}種類倒そう`, `世界7 ${c7}/${n7}　風紋 ${k7}/3`];
      if (k7 < 3) return ['3つの小島の風紋を集めよう', `風紋 ${k7}/3　上昇気流の台で小島へ跳ぼう`];
      return ['大気流の台へ', `${n7}種類と風紋3つがそろった！ 天の回廊の西のはし`];
    }
    return ['天空の玉座へ', '大気流の台から。天空の王ストラトスが眠っている'];
  }
  // 世界8「ネザリアの魔界」
  if (!F.bossWorld?.[8]) {
    if (!F.w8intro && !(w && w.worldNo === 8)) return ['世界8「ネザリアの魔界」へ行こう', '街のワープ装置8から（嵐の双頭竜も挑める）'];
    const c8 = caught(8), s8 = (F.w8seals || []).filter(Boolean).length, k8 = (F.w8keys || []).filter(Boolean).length, n8 = doorNeed(8);
    if (!F.w8door) {
      if (c8 < n8) return [`世界8の魔獣を${n8}種類倒そう`, `世界8 ${c8}/${n8}　封印 ${s8}/3`];
      if (s8 < 3) return k8 > s8 ? ['封印の鍵で、鎖の封印を解こう', `封印 ${s8}/3　鍵 ${k8 - s8}本　荒野・城下町・尖塔`] : ['3つの鎖の封印を解こう', `封印 ${s8}/3　鍵は封印を守る番人の魔獣が持っている`];
      return ['鎖の大橋の門へ', `${n8}種類と封印3つがそろった！ 嘆きの尖塔の西`];
    }
    return ['魔竜王の玉座へ', '鎖の大橋の先。鎖の魔竜王ネザリオンが眠っている'];
  }
  // 版7.6 ラスボス：世界8の嘆きの尖塔の台の「蝕の門」の先
  if (!F.finalWin) return w && w.constructor.name === 'FinaleScene' ? ['蝕の魔皇をたおそう', '神殿のまんなかで眠っている。近づくと戦いが始まる'] : ['蝕の門へ（ラスボス）', '世界8の嘆きの尖塔の台。地図の「蝕の門」から行ける'];
  const R = S.rank || { tier: 0, pts: 0 };
  if (!F.multi2Win) return ['たたら場の巨人に挑もう', '街の掲示板から（AIの仲間と協力）'];
  if (!F.multi3Win) return ['幻の都の精霊に挑もう', '街の掲示板から（本物を見破ろう）'];
  if (!F.multi4Win) return ['氷河の古獣に挑もう', '街の掲示板から（鎧を手分けして割ろう）'];
  if (!F.multi5Win) return ['三つ首の大シャチに挑もう', '街の掲示板から（首を手分けして気絶させよう）'];
  if (!F.multi6Win) return ['水晶城の女王蟻に挑もう', '街の掲示板から（運び手を止めよう）'];
  if (!F.multi7Win) return ['嵐の双頭竜に挑もう', '街の掲示板から（2つの首を同時にたおそう）'];
  if (!F.multi8Win) return ['四腕の魔将に挑もう', '街の掲示板から（相性のよい技で宝珠を割ろう）'];
  if (R.tier < 1) return R.pts >= DB.ranks.points.need ? ['銅の門番リコに挑もう', '闘技場のキーナ →「ランク戦」'] : ['ランク戦でポイントを100ためよう', `いま ${R.pts}/${DB.ranks.points.need}　闘技場のキーナから`];
  if (R.tier < 2) return ['銀の門番オルドに挑もう', '闘技場のキーナ →「ランク戦」'];
  if (R.tier < 3) return ['金の門番ミラに挑もう', '闘技場のキーナ →「ランク戦」'];
  if (R.tier < 4) return ['王者レオンハルトに挑もう', '闘技場のキーナ →「ランク戦」'];
  return ['図鑑を完成させよう', `図鑑 ${n}/${DEX_ORDER.length}`];
}
export function refreshQuest(w) { const [a, b] = questFor(w); w.hud.setQuest(a, b); }

// ---------------------------------------------------------------- 街
export async function townStory(w, params = {}) {
  const F = S.flags;
  w.hud.showSkip(!F.tutorialDone);
  w.hud.onSkip = () => skipTutorial(w);
  refreshQuest(w);
  if (params.talk === 'fina') return finaTalk(w);
  if (params.talk === 'dan') return danTalk(w);
  if (F.tutorialDone) { goalForFree(w); return; }
  if (F.tutorial === T.START) return intro(w);
  if (F.tutorial === T.GATE) { gateGoal(w); return; }
  if (F.tutorial === T.FEED || F.tutorial === T.CAPTURE) {
    // 世界1から戻ってきた
    F.tutorial = T.ARENA; save();
  }
  if (F.tutorial === T.ARENA) {
    refreshQuest(w);
    w.setGoal(w.dan.pos.clone(), 'ダン');
    if (params.from === 'gate') {
      await w.hud.talk(await fina(['おかえり！ はじめての捕獲、どうだった？', '次は闘技場で、練習試合をしてみよう。闘技場の前にいるダンに話しかけてね！']));
    }
    return;
  }
  if (F.tutorial === T.TOTSU) return totsuLesson(w);
}

async function intro(w) {
  w.cinema = true; w.hud.setMode('cinema');
  const cam = w.camera;
  const P = w.player.pos;
  let t = 0;
  w.cineUpdate = (dt) => {
    t += dt;
    const k = Math.min(1, t / 4);
    const e = k * k * (3 - 2 * k);
    cam.position.set(P.x + 6 - e * 4.2, 9 - e * 6.6, P.z + 10 - e * 5.6);
    cam.lookAt(P.x + 1.2 * e, 1.2 + (1 - e) * 4, P.z - 6 * (1 - e) - 1.5);
  };
  await wait(1200);
  w.fina.faceTo(P.x, P.z); w.fina.once('wave');
  audio.sfx('happy');
  await wait(1600);
  w.hud.setMode('none');
  await w.hud.talk(await fina([
    `ようこそ、始まりの街オクタリアへ！ ${S.player.name}だね。わたしはフィナ。新しい魔獣使いの案内役だよ。`,
    'この街のまんなかが闘技場。そして、まわりの8つのワープ装置が、8つの世界につながってるの。',
    'いま開いているのは、北にある世界1「フェルンの野」だけ。ほかの門は、まだ封印されてるんだ。',
    '魔獣使いには、いっしょに旅する相棒が必要だね。……じつはね、相棒になりたいって子たちが来てるの！',
  ]));
  const id = await pickStarter(w);
  giftStarter(id);
  F_set('tutorial', T.GATE);
  await w.spawnPartner();
  const A = w.partner;
  A.setPos(P.x - 1.3, P.z - 1.2, w);
  A.face(Math.PI * 0.8, true);
  w.player.face(Math.PI, true);
  w.cineUpdate = () => { cam.position.set(P.x + 1.6, 1.45, P.z - 3.4); cam.lookAt(P.x - 0.55, 0.75, P.z - 0.4); };
  A.once('joy');
  audio.sfx('cry', { pitch: DB.species[id].cry });
  w.fx.rise(A.pos, { color: 0xffe27a, count: 36, shape: 2 });
  bigWord(`${DB.species[id].name}が相棒になった！`);
  save();
  await wait(1400);
  w.hud.setMode('none');
  await w.hud.talk(await fina([
    `${DB.species[id].name}、いい顔してる！ きっといいコンビになるよ。`,
    '操作を教えるね。画面の左下をさわると、移動のスティックが出るよ。大きく倒すと走って、少しだけ倒すと歩くの。',
    '画面の右側をなぞるとカメラがまわるよ。それじゃあ、北のワープ装置まで行ってみよう！ 光る印についてきてね。',
  ]));
  w.cinema = false; w.cineUpdate = null;
  w.player.face(Math.PI, true);
  w.rig.yaw = 0; w.rig.snap(w.player.pos);
  w.hud.setMode('explore');
  gateGoal(w);
}

function F_set(k, v) { S.flags[k] = v; }

function gateGoal(w) {
  const g = w.town.gates.find((x) => x.def.world === 1);
  w.setGoal(new THREE.Vector3(g.def.front[0], 0, g.def.front[1]), '世界1');
  refreshQuest(w);
  w.hud.hint('左下でスティック、右側をなぞってカメラ', 4);
}

/** 相棒えらび：3体を並べて見くらべる */
export function pickStarter(w) {
  return new Promise(async (resolve) => {
    // 噴水の前に並べる（人物は見えないようにする）
    const base = new THREE.Vector3(0, 0, 30.2);
    const hidden = [w.player, w.fina].filter(Boolean);
    for (const a of hidden) { a.visible = false; a.obj.visible = false; }
    const actors = [];
    for (let i = 0; i < 3; i++) {
      const mon = createMonster(STARTERS[i], { level: 5, kind: 'starter', app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
      const a = await MonsterActor.create(mon);
      a.setPos(base.x + (i - 1) * 2.2, base.z + Math.abs(i - 1) * 0.5, w);
      a.face((1 - i) * 0.25, true);
      a.addTo(w.scene);
      w.actors.push(a);
      actors.push(a);
      w.fx.pillar(a.pos, { color: 0xfff3b0, height: 4, radius: 0.7, life: 1 });
    }
    audio.sfx('burst');
    let sel = 1;
    w.cinema = true; w.hud.setMode('cinema');
    let ct = 0;
    const camPos = new THREE.Vector3(), look = new THREE.Vector3();
    w.cineUpdate = (dt) => {
      ct += dt;
      const a = actors[sel];
      camPos.lerp(new THREE.Vector3(a.pos.x * 0.55, 1.05, a.pos.z + 2.75), 1 - Math.exp(-dt * 4));
      look.lerp(new THREE.Vector3(a.pos.x, 0.62, a.pos.z), 1 - Math.exp(-dt * 5));
      w.camera.position.copy(camPos); w.camera.lookAt(look.x, look.y - 0.95, look.z);
    };
    camPos.set(base.x, 1.05, base.z + 2.75); look.set(base.x, 0.62, base.z);
    const panel = h('div', { class: 'starter parch' });
    document.getElementById('ui').appendChild(panel);
    const render = () => {
      const s = DB.species[STARTERS[sel]];
      const el = ELEMENTS[s.element], ro = ROLES[s.role];
      const u = DB.skills[s.skills[0]];
      panel.innerHTML = '';
      const prev = h('button', { class: 'pill ghost', 'aria-label': 'まえ' }, '◀');
      const next = h('button', { class: 'pill ghost', 'aria-label': 'つぎ' }, '▶');
      prev.addEventListener('click', () => { sel = (sel + 2) % 3; audio.sfx('click'); actors[sel].once('joy'); audio.sfx('cry', { pitch: DB.species[STARTERS[sel]].cry }); render(); });
      next.addEventListener('click', () => { sel = (sel + 1) % 3; audio.sfx('click'); actors[sel].once('joy'); audio.sfx('cry', { pitch: DB.species[STARTERS[sel]].cry }); render(); });
      const ok = h('button', { class: 'pill gold' }, 'この子にする');
      ok.addEventListener('click', async () => {
        audio.sfx('select');
        panel.style.display = 'none';
        const r = await w.hud.talk([{ who: 'フィナ', text: `${s.name}を相棒にする？`, choices: ['うん！', 'もう少し考える'] }]);
        if (r !== 0) { panel.style.display = ''; return; }
        panel.remove();
        for (const a of actors) { a.removeFrom(w.scene); w.actors = w.actors.filter((x) => x !== a); a.dispose(); }
        for (const a of hidden) { a.visible = true; a.obj.visible = true; }
        w.cineUpdate = null;
        resolve(STARTERS[sel]);
      });
      panel.append(
        h('div', { class: 'arrows' }, prev, h('div', {}, h('div', { style: 'font-size:.8em;color:#6b5543' }, ['かわいい系', 'かっこいい系', 'ふしぎ系'][sel]), h('h3', {}, s.name), h('div', { class: 'tagrow', style: 'justify-content:center' }, h('span', { class: 'tag c', style: `--c:${el.color}` }, el.name), h('span', { class: 'tag c', style: `--c:${ro.color}` }, ro.name))), next),
        h('div', { class: 'lore' }, s.lore),
        h('div', { class: 'kv', style: 'text-align:left' }, h('b', {}, '固有スキル　'), u.name, '：', u.desc),
        h('div', { style: 'margin-top:.6em' }, ok));
    };
    render();
  });
}

async function finaTalk(w) {
  const F = S.flags;
  w.fina.once('talk');
  if (!F.tutorialDone && F.tutorial === T.START) return intro(w);
  if (!F.tutorialDone && F.tutorial === T.TOTSU) return totsuLesson(w);
  if (!F.tutorialDone && F.tutorial === T.GATE) return w.hud.talk(await fina(['北のワープ装置から、世界1へ行けるよ。光る印を目印にしてね！']));
  if (!F.tutorialDone && F.tutorial === T.ARENA) return w.hud.talk(await fina(['闘技場の前にいるダンに話しかけてみて。練習試合をしてくれるよ！']));
  const n = dexCaughtCount();
  const tips = [
    '図鑑の「出会える所」を見ると、魔獣を探しやすいよ。',
    '夜にしか出てこない魔獣もいるみたい。世界1のキャンプで休むと、時間を進められるよ。',
    '雨の日は、コケダンゴやセセラがよく出てくるんだって。',
    'ソヨミミは正面から見られると逃げちゃう。後ろからそっと近づいてね。',
    'ミツモフは甘い蜜が大好き。持っていると寄ってくるよ。',
    '捕獲の評価がSだと、はじめから覚えている技が増えるの。金色の帯をねらってね！',
    '噴水の水を調べると、魔獣たちが元気になるよ。',
  ];
  if (!F.rootGate) return w.hud.talk(await fina([`根の門まで、あと${Math.max(0, DB.bal.rootGateSpecies - worldBeatenCount(1))}種！ 世界1の魔獣を倒すと数えられるよ。`, tips[Math.floor(Math.random() * tips.length)]]));
  if (!F.bossDefeated) return w.hud.talk(await fina(['根の門が開いたんだね！ 大樹の広場には、花冠の獅子王が眠ってる……。', 'HPが半分を切ると、花粉で回復を始めるみたい。光るルーンを攻撃して止めてね！']));
  if (!F.hints.goldIntro) return w.hud.talk(await fina(['獅子王に勝つなんて、すごいよ！ 世界2の門の封印もとけたね。', 'それとね、北西の魔獣工房が開いたんだって！ 親方のゴルドさん、ちょっとこわそうだけど、魔獣の話になるとやさしいんだ。']));
  const w2tips = [
    '世界2のヴァルカ火山、溶岩の川は飛び石でしか渡れないんだって。',
    '火山はときどき噴火するの。地鳴りがしたら、赤い円からすぐ離れてね！',
    '温泉につかると、魔獣たちが少しずつ元気になるよ。ユゲザルも、いっしょにつかると寄ってくるんだって。',
    'マグナギは溶岩の中だと攻撃が届かないの。水の魔獣を連れていくと、溶岩が冷えて岸に上がってくるかも？',
    'ハシライワは柱のふりをしてるの。光るすじのある柱に、そっと近づいてみて！',
    '火口の主は、火の息を吐き終わると胸の炉心が開くみたい。正面から、水の技でねらうといいよ！',
  ];
  const later = ['闘技場のランク戦、もう挑んだ？ 門番のリコちゃんの魔獣は、速い弾をたくさん撃ってくるんだって。箱の中で灯を小さく動かすのがコツみたい。', '合体するときは、属性と役割と系統の相性を見てね。同じなかまどうしは大成功しやすいよ。', '会話は、長押しで早送りできるよ。読んだことのある会話は「スキップ」もできるの。'];
  if (!F.bossWorld?.[2]) return w.hud.talk(await fina([w2tips[Math.floor(Math.random() * w2tips.length)]]));
  const w3tips = [
    '世界3のサブラの砂海には、港に探検家のザハルさんがいるんだって。罠の使い方を教えてくれるよ！',
    '暑い昼には蜃気楼が出るの。カゲロウギツネの分身は、足もとに影がないんだって。',
    '砂の上に背びれが見えたら、立ち止まっちゃだめ！ 止まると真下から跳びかかってくるよ。',
    'スフィネは昼のあいだは石像のふりをしてるの。夜になると台座から降りて歩きだすんだって。',
    'コブミズのキャラバンは、いちばん後ろの子にうしろから近づくのがコツみたい。',
    '王墓のさそりは、しっぽの円盤が紫に光ったら大技の合図。光っているあいだに3回攻撃すると、ひっくり返るんだって！',
  ];
  const w4tips = [
    '世界4のニヴェの雪原は、吹雪になると体が冷えて「ひえ」になっちゃうの。篝火であたたまってね。',
    '雪の上の足あとをたどると、魔獣の巣が見つかるよ。オーロラランタンを持っていると、足あとが光って見えるんだって。',
    'ユキワタは風上から近づくと逃げちゃうの。雪が流れていく向きから、そっと近づいてね。',
    'オーロジカはオーロラの夜にしか出てこないの。立ち止まってランタンをかかげると寄ってくるよ。',
    'ツララキバはうしろからとびかかってくるの。ふり向いてよけてから戦うといいよ！',
    '白銀の狼王は、のどの結晶が光ったら遠吠えの合図。火の技でねらうとよく効くんだって！',
  ];
  if (!F.bossWorld?.[3]) return w.hud.talk(await fina([!F.multi2Win && Math.random() < 0.3 ? 'カルデロスに勝ったんだね！ 掲示板に「たたら場」の募集も出てたよ。' : w3tips[Math.floor(Math.random() * w3tips.length)]]));
  if (!F.bossWorld?.[4]) return w.hud.talk(await fina([w4tips[Math.floor(Math.random() * w4tips.length)]]));
  const one = (a) => a[Math.floor(Math.random() * a.length)];
  const w5tips = [
    '世界5のマーレの群島は、潮が満ちたり引いたりするの。右上の潮時計を見てね。',
    '海の魔獣を連れていると泳げるよ。でも、泳いでいるあいだは戦えないから気をつけて！',
    '潮の鐘は、潮が引いているときにしか鳴らせないんだって。3つ鳴らすと、沈んだ回廊に足場が出るよ。',
    '深淵の大聖堂の主は、胸の大真珠が光ったら大技の合図。光っているうちに攻撃して止めてね！',
  ];
  const w6tips = [
    '世界6の地底洞は真っ暗なの。ランタンの灯りの輪の中しか見えないよ。「灯り」ボタンで灯りを消すと、灯りをきらう魔獣が出てくるかも？',
    '光る鉱脈には、にせものもあるんだって。掘る前によーく見てね。',
    '天井がみしみし鳴る日は、落盤に気をつけて！ 地面に印が出たら、すぐ離れてね。',
    'グロウヴァームは、背中の3つの大水晶が順に光ったら大技の合図なんだって。',
  ];
  const w7tips = [
    '世界7のゼフィラの空島は、雲の橋と上昇気流の台で島から島へわたるの。',
    '雷雨の日は、光る岩に近づいちゃだめ！ 雷が落ちてくるよ。',
    '3つの小島の「風紋」を集めると、天空の玉座へ跳ぶ大気流の台が動くんだって。',
    'ストラトスは、両翼の風紋が光ったら大技の合図。光っているあいだに攻撃すると、地面に落ちてくるよ！',
  ];
  const w8tips = [
    '世界8の魔界では、黒い霧や毒の沼で「穢れ」がたまるの。浄火台か「浄火」ボタンで清めてね。',
    '鎖の封印の鍵は、番人の魔獣が持ってるんだって。倒しても、捕まえても手に入るよ。',
    '赤い月の夜は魔獣が強くなるけど、色ちがいに出会いやすいんだって！',
    '魔竜王ネザリオンは、最後に胸の封印の炎が燃えあがるの。15秒のうちに10回攻撃すると止められるんだって！',
  ];
  if (!F.bossWorld?.[5]) return w.hud.talk(await fina([one(w5tips)]));
  if (!F.bossWorld?.[6]) return w.hud.talk(await fina([one(w6tips)]));
  if (!F.bossWorld?.[7]) return w.hud.talk(await fina([one(w7tips)]));
  if (!F.bossWorld?.[8]) return w.hud.talk(await fina([!F.multi7Win && Math.random() < 0.3 ? 'ストラトスに勝ったんだね！ 掲示板に「嵐の雲上闘技場」の募集も出てたよ。2つの首は、ほぼ同時にたおさないとだめなんだって。' : one(w8tips)]));
  const end = [
    '8つの世界のボス、ぜんぶしずめちゃったんだね……！ 本当にすごいよ！',
    '闘技王レオンハルトさんの切り札は、獅子王ヴェルダリオンなんだって。どの属性で挑む？',
    ...(F.multi8Win ? [] : ['掲示板に「魔将の封印の間」の募集が出てたよ。4つの宝珠は、相性のいい属性でしか割れないんだって。']),
  ];
  return w.hud.talk(await fina([one([...later, ...end])]));
}

async function danTalk(w) {
  const F = S.flags;
  w.dan.once('fist');
  if (!F.tutorialDone && F.tutorial < T.ARENA) return w.hud.talk(await dan(['おう！ オレはダン、闘技場で修行中だ！ ……まずは相棒と世界1に行ってこいよ！']));
  if (!F.tutorialDone && F.tutorial === T.ARENA) {
    await w.hud.talk(await dan([`お前が新しい魔獣使いか！ オレはダン。相棒はヤリカブだ！`, 'いっちょ練習試合といこうぜ！ 闘技場の中で待ってる！']));
    go('arena', { mode: 'dan' });
    return;
  }
  const r = await w.hud.talk([...(await dan(['よう！ 今日も修行していくか？'])).map((x, i, arr) => (i === arr.length - 1 ? { ...x, choices: ['練習試合をする', 'またあとで'] } : x))]);
  if (r === 0) go('arena', { mode: 'menu' });
}

async function totsuLesson(w) {
  const starter = Object.values(S.monsters).find((m) => m.capture?.kind === 'starter') || activeMon();
  const sid = starter?.species || 'pomuru';
  const s = DB.species[sid];
  w.cinema = false;
  w.hud.setMode('explore');
  w.setGoal(null);
  w.fina.faceTo(w.player.pos.x, w.player.pos.z);
  await w.hud.talk(await fina([
    'ダンとの試合、すごかったよ！ ……そうだ、これをあげる。',
    `草原で見つけた、${s.name}のなかまだよ。この子もあなたと旅がしたいって！`,
  ]));
  if (!S.flags.totsuGift) {
    const gift = createMonster(sid, { level: 3, grade: 'B', kind: 'gift' });
    addMonster(gift);
    S.flags.totsuGift = gift.id;
    audio.sfx('success');
    bigWord(`${s.name}をもらった！`);
    await wait(1200);
  }
  await w.hud.talk(await fina([
    '同じ種類の魔獣を合わせると「凸（とつ）」ができるの。凸すると、ぜんぶの能力が上がるんだ。',
    `メニューの「魔獣」から、${monName(starter)}を選んで「凸」を押してみて！`,
  ]));
  w.onTotsu = async () => {
    w.onTotsu = null;
    S.flags.tutorialDone = true; S.flags.tutorial = 99;
    save();
    setTimeout(async () => {
      if (w.menuOpen) await new Promise((r) => { const iv = setInterval(() => { if (!w.menuOpen) { clearInterval(iv); r(); } }, 200); });
      await w.hud.talk(await fina([
        '1凸、おめでとう！ 凸は最大1000まで。100凸、500凸、1000凸で見た目も変わるんだって！',
        'これで基本はおしまい！ わからなくなったら、メニューの「あそびかた」を見てね。',
        '世界1で5種類の魔獣を倒すと、奥の根の門が開くよ。花冠の獅子王が待ってる……がんばってね！',
      ]));
      w.hud.showSkip(false);
      refreshQuest(w);
      goalForFree(w);
    }, 1800);
  };
  w.openMenu('monsters', { id: starter.id, open: 'totsu' });
}

function goalForFree(w) {
  refreshQuest(w);
  if (w.town) {
    const F = S.flags;
    const g = w.town.gates.find((x) => x.def.world === 1);
    if (!F.bossDefeated) w.setGoal(new THREE.Vector3(g.def.front[0], 0, g.def.front[1]), '世界1');
    else if (!F.hints.goldIntro && w.gold) {
      w.setGoal(w.gold.pos.clone(), 'ゴルド');
      if (!F.hints.workshopOpenNote) { F.hints.workshopOpenNote = true; setTimeout(() => w.hud.hint('<b>魔獣工房が開いた！</b> 街の北西で、親方ゴルドが待っている', 5), 1200); }
    } else if (!F.hints.kinaIntro) {
      const a = w.town.layout.spots.arena;
      w.setGoal(new THREE.Vector3(a[0], 0, a[2]), '闘技場');
    } else w.setGoal(null);
  }
}

export async function skipTutorial(w) {
  const r = await w.hud.talk([{ who: '', text: 'チュートリアルを飛ばしますか？（あとでメニューの「あそびかた」で見られます）', choices: ['飛ばす', 'つづける'] }]);
  if (r !== 0) return;
  if (!S.active) {
    const id = await pickStarter(w);
    giftStarter(id);
    await w.spawnPartner();
    w.cinema = false; w.cineUpdate = null; w.hud.setMode('explore');
  }
  if (!S.dex.mamepon?.caught) addItem('berry', 3);
  S.flags.tutorialDone = true; S.flags.tutorial = 99;
  save();
  w.hud.showSkip(false);
  w.setGoal(null);
  refreshQuest(w);
  w.hud.toast('チュートリアルを飛ばしました');
  if (w.town) goalForFree(w);
}

// ---------------------------------------------------------------- 世界1
export async function fieldStory(w, params = {}) {
  const F = S.flags;
  w.hud.showSkip(!F.tutorialDone);
  w.hud.onSkip = () => skipTutorial(w);
  refreshQuest(w);
  if (F.tutorialDone) return;
  if (F.tutorial === T.GATE) { F.tutorial = T.CAPTURE; save(); }
  if (F.tutorial === T.CAPTURE) return captureLesson(w);
  if (F.tutorial === T.FEED) return feedLesson(w);
}

async function captureLesson(w) {
  refreshQuest(w);
  await wait(400);
  w.hud.setMode('none');
  // フィナがついてくる
  await w.spawnGuide();
  await w.hud.talk(await fina([
    'ここが世界1「フェルンの野」！ 草原と森が広がってて、時間や天気で出てくる魔獣が変わるんだ。',
    'あっ、見て！ マメポンだよ。草原にたくさんいる、豆の魔獣。',
    'マメポンは、走って近づくと逃げちゃうの。スティックを少しだけ倒して、そーっと歩いて近づいてみて！',
  ]));
  w.hud.setMode('explore');
  const m = await w.spawnTutorialMamepon();
  w.setGoal(m.pos, 'マメポン');
  // 新しい戦い（よける箱）：相手の番は白い箱の中の灯をスティックで動かしてよける → こっちの番は「こうげき」 → 倒したらランタンを1回だけ
  w.tutorialBattle = {
    step: 0,
    onPhase(b, name) {
      if (name === 'dodge' && this.step === 0) { this.step = 1; w.hud.hint('相手の番！ スティック（キーボードは矢印）で、白い箱の中の<b>灯（ともしび）</b>を動かして、光る弾をよけよう', 5); }
      if (name === 'player' && this.step <= 1) { this.step = 2; w.hud.hint('こっちの番！ <b>こうげき</b>を押すと、手持ちのみんなで攻撃するよ', 4); }
      if (name === 'wait' && this.step === 2 && b.cur && b.cur.defeated) { this.step = 3; w.hud.hint('倒した！ <b>ランタン</b>を投げて捕まえよう（1回だけ。出てきたら、その子はいなくなる）', 6); }
    },
  };
  w.onCapturedTutorial = async () => {
    w.onCapturedTutorial = null;
    w.setGoal(null);
    S.flags.tutorial = T.FEED; save();
    refreshQuest(w);
    await wait(800);
    await w.hud.talk(await fina(['やったね！ はじめての捕獲、おめでとう！ 個体カードには、その子だけの特ちょうが書いてあるんだ。']));
    feedLesson(w);
  };
}

async function feedLesson(w) {
  refreshQuest(w);
  if (!w.guide) await w.spawnGuide();
  if (!S.flags.berryGift) { addItem('berry', 3); S.flags.berryGift = true; }
  await w.hud.talk(await fina(['捕まえた魔獣は、えさで育てられるよ。森の木の実を3つあげるね！', 'メニューの「魔獣」から、魔獣を選んで「えさ」を押してみて！']));
  w.onFed = async (mon, r) => {
    if (S.flags.fedOnce) return;
    S.flags.fedOnce = true; save();
    w.hud.hint('えさで<b>けいけんち</b>が上がる！ <b>大好物</b>だともっと喜ぶよ', 4);
  };
  w.afterMenu = async () => {
    if (!S.flags.fedOnce) { w.hud.hint('メニュー →「魔獣」→「えさ」で、えさをあげてみよう', 4); return; }
    w.afterMenu = null;
    await w.hud.talk(await fina(['特訓やスキルの付け替えも、メニューからできるよ。', '次は街の闘技場で練習試合をしてみよう！ あそこの光るワープ台から街に戻れるよ。']));
    refreshQuest(w);
    w.setGoal(w.warpPos.clone(), 'ワープ台');
  };
  w.openMenu('monsters', { id: Object.values(S.monsters).find((m) => m.species === 'mamepon')?.id || S.active, open: 'feed' });
}

// ---------------------------------------------------------------- 闘技場
export async function arenaDanIntro(w) {
  return w.hud.talk(await dan(['いくぞ、ヤリカブ！ 突撃だーっ！']));
}
export async function arenaDanWin(w) {
  await w.hud.talk(await dan(['くっそー、まいった！ お前、筋がいいな！', 'よけてから反撃、か……。オレも覚えとく！ また相手してくれよな！']));
  if (!S.flags.tutorialDone && S.flags.tutorial === T.ARENA) { S.flags.tutorial = T.TOTSU; save(); }
}
export async function arenaDanLose(w) {
  await w.hud.talk(await dan(['へへっ、オレの勝ちだ！ でもいい勝負だったぜ。白い箱の弾は、よく見ればよけられる！ もう一回やるか？']));
}
