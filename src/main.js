// 起動：データとモデルを読み込んでタイトルへ
import { engine } from './core/engine.js';
import { input } from './core/input.js';
import { audio } from './core/audio.js';
import { preload, setProgressHandler } from './core/assets.js';
import { loadData, modelUrl, charUrl, STARTERS } from './game/data.js';
import { loadFxModels } from './game/actors.js';
import { S, load, hasSave } from './game/state.js';

export const VERSION = '第2部 版7.6';
const bar = document.getElementById('bootBar');
const msg = document.getElementById('bootMsg');

const scenes = {
  title: () => import('./scenes/title.js').then((m) => new m.TitleScene()),
  create: () => import('./scenes/create.js').then((m) => new m.CreateScene()),
  town: () => import('./scenes/town.js').then((m) => new m.TownScene()),
  world1: () => import('./scenes/field.js').then((m) => new m.FieldScene()),
  world2: () => import('./scenes/volcano.js').then((m) => new m.VolcanoScene()),
  forge: () => import('./scenes/forge.js').then((m) => new m.ForgeScene()),
  world3: () => import('./scenes/desert.js').then((m) => new m.DesertScene()),
  mirage: () => import('./scenes/mirage.js').then((m) => new m.MirageScene()),
  world4: () => import('./scenes/snow.js').then((m) => new m.SnowScene()),
  glacier: () => import('./scenes/glacier.js').then((m) => new m.GlacierScene()),
  world5: () => import('./scenes/sea.js').then((m) => new m.SeaScene()),
  world6: () => import('./scenes/cave.js').then((m) => new m.CaveScene()),
  raft: () => import('./scenes/raft.js').then((m) => new m.RaftScene()),
  throne: () => import('./scenes/throne.js').then((m) => new m.ThroneScene()),
  world7: () => import('./scenes/skyisle.js').then((m) => new m.SkyIsleScene()),
  world8: () => import('./scenes/abyss.js').then((m) => new m.AbyssScene()),
  stormring: () => import('./scenes/stormring.js').then((m) => new m.StormRingScene()),
  sealhall: () => import('./scenes/sealhall.js').then((m) => new m.SealHallScene()),
  raid: () => import('./scenes/raid.js').then((m) => new m.RaidScene()),
  finale: () => import('./scenes/finale.js').then((m) => new m.FinaleScene()),
  arena: () => import('./scenes/arena.js').then((m) => new m.ArenaScene()),
};

export async function go(name, params = {}) {
  const sc = await scenes[name]();
  await engine.go(sc, params);
}
export function goTitle() { return go('title'); }

async function boot() {
  try {
    const canvas = document.getElementById('gl');
    const ui = document.getElementById('ui');
    engine.init(canvas);
    input.init(canvas, ui);
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    // 縦向きのときの案内
    const pw = document.createElement('div');
    pw.className = 'portrait-warn';
    pw.innerHTML = '<div class="ph"></div><div>iPadを横向きにしてね</div>';
    document.body.appendChild(pw);
    msg.textContent = 'データをよみこみ中…';
    await loadData();
    const core = [charUrl('player'), charUrl('fina'), ...STARTERS.map(modelUrl), 'assets/models/fx.glb', 'assets/models/env/town.glb', 'assets/models/env/props.glb', 'assets/models/env/gate.glb'];
    let done = 0;
    setProgressHandler(() => { done++; bar.style.width = Math.min(100, done / core.length * 100) + '%'; });
    msg.textContent = '魔獣たちを呼んでいます…';
    await preload(core);
    await loadFxModels();
    // ログイン（Firebase のとき）：クラウドのセーブとくらべてから読みこむ
    const { bootCloud, cloud, ownsLocal } = await import('./game/cloud.js');
    if (cloud && (await import('./net/firebase-config.js')).FIREBASE.enabled) { msg.textContent = 'オンラインにつないでいます…'; await bootCloud(); }
    load();
    if (S && cloud.user && ownsLocal() && cloud.user.name) S.player.name = cloud.user.name;
    if (S) { audio.setVolume('bgm', S.settings.bgm); audio.setVolume('sfx', S.settings.sfx); engine.setQuality(S.settings.quality || 'auto'); }
    // みんなの仕組み：通信の窓口（ひとり用か Firebase）・お知らせ・週の区切り
    import('./game/notice.js').then((N) => {
      N.startNotices();
      import('./net/net.js').then(({ net }) => net.init().then((api) => N.bindRemoteNotices(api))).catch((e) => console.warn(e));
    });
    setProgressHandler(null);
    bar.style.width = '100%';
    msg.textContent = 'じゅんびできました';
    const boot = document.getElementById('boot');
    boot.classList.add('hide');
    setTimeout(() => boot.remove(), 700);
    const q = new URLSearchParams(location.search);
    if (q.get('scene') && S) await go(q.get('scene'));
    else await go('title');
  } catch (e) {
    console.error(e);
    msg.textContent = 'よみこみに失敗しました：' + (e.message || e);
  }
}

export function hasContinue() { return hasSave(); }
// 確認用（開発者ツールから触れる）
window.__g = { engine, go, get S() { return S; } };
boot();
