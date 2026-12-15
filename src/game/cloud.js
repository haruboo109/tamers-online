// セーブの引きつぎ（ログインしているとき・Firebase のときだけ）
//   ・起動したとき：クラウドのセーブとこの端末のセーブをくらべて、新しいほうを使う（bootCloud → syncDown）
//       この端末のセーブがほかの人（またはログインしないで遊んだ分）のものなら、tamers-online.save.backup に退避してからクラウドのものを使う
//   ・遊んでいるあいだ：セーブのたびに、1分に1回までクラウドへ送る。画面を閉じる・アプリを切りかえるときにも送る
//   ・送るときに、運営が見る要約（お金・いちばん高いレベル・図鑑・あやしい点）も players/{名前の記号} に書く（checkSave）
// どの端末のセーブがだれのものかは localStorage の tamers-online.owner（名前の記号）で見分ける。
import { FIREBASE } from '../net/firebase-config.js';
import { S, SAVE_SLOT, SAVE_KEY, setSaveHook, save, load, deleteSave } from './state.js';
import { DB } from './data.js';

const OWNER_KEY = 'tamers-online.owner';
const BACKUP_KEY = 'tamers-online.save.backup';
const GAP = 60e3;          // ふだんは1分に1回まで
const MIN_GAP = 16e3;      // 閉じるとき・「今すぐ保存」でも16秒はあける（ルールで15秒より短い書きこみは断られる）
const MAX_LEN = 900000;    // Firestore の1つの文書は1MBまで

export const cloud = { enabled: false, acc: null, user: null, needSetup: false, status: '', error: '', last: 0, lastOk: 0 };

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { console.warn('[cloud]', e); } },
  del(k) { try { localStorage.removeItem(k); } catch (_) { /* */ } },
};
const updOf = (raw) => { try { return JSON.parse(raw).updatedAt || 0; } catch (_) { return 0; } };
const clock = (t) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** 起動のとき（main.js の load() の前）に呼ぶ */
export async function bootCloud(FB = FIREBASE, mods = null) {     // mods：試験用（tools/fbmock.js）
  if (!FB.enabled || SAVE_SLOT) return cloud;
  cloud.enabled = true;
  try {
    const { openAccount } = await import('../net/account.js');
    cloud.acc = await openAccount(FB, mods);
    cloud.user = cloud.acc.user;
    if (cloud.user) { await syncDown(); startSync(); }
  } catch (e) { cloud.error = (e && e.message) || String(e); console.warn('[cloud]', e); }
  return cloud;
}

/** この端末のセーブは、ログインしている人のものか */
export function ownsLocal() { return !!cloud.user && ls.get(OWNER_KEY) === cloud.user.key; }

export async function syncDown() {
  const u = cloud.acc && cloud.acc.user;
  if (!u) return;
  const local = ls.get(SAVE_KEY), owner = ls.get(OWNER_KEY);
  let remote = null;
  try { remote = await cloud.acc.pull(); } catch (e) {
    cloud.error = (e && e.message) || String(e);
    cloud.status = 'クラウドのセーブを読みこめませんでした（この端末のセーブで遊びます。あとで送ります）';
    console.warn('[cloud] pull', e);
    return;
  }
  cloud.needSetup = false;
  if (remote) {
    if (owner === u.key && local && updOf(local) > remote.upd) {
      await pushRaw(local);
      cloud.status = 'この端末のセーブのほうが新しかったので、クラウドに送りました';
    } else {
      if (local && owner !== u.key) ls.set(BACKUP_KEY, local);
      ls.set(SAVE_KEY, remote.j);
      ls.set(OWNER_KEY, u.key);
      cloud.status = 'クラウドのセーブを読みこみました';
    }
  } else if (local && owner === u.key) {
    await pushRaw(local);
  } else {
    cloud.needSetup = true;        // このアカウントのセーブは、まだどこにもない（はじめから／この端末のセーブを引きつぐ）
  }
}

let timer = null, pending = null, started = false;
function startSync() {
  if (started) return;
  started = true;
  setSaveHook((json) => { if (!ownsLocal()) return; pending = json; schedule(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
  window.addEventListener('pagehide', () => flush(true));
}
function schedule() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; flush(); }, Math.max(1000, cloud.last + GAP - Date.now()));
}
/** たまっているセーブを送る（force：閉じるとき・今すぐ） */
export async function flush(force = false) {
  if (!pending) return true;
  if (Date.now() - cloud.last < (force ? MIN_GAP : GAP)) { schedule(); return false; }
  const j = pending; pending = null;
  return pushRaw(j);
}
async function pushRaw(json) {
  if (!json || !cloud.acc) return false;
  if (json.length > MAX_LEN) { cloud.status = 'セーブが大きすぎて、クラウドに送れません'; return false; }
  cloud.last = Date.now();
  try {
    const d = JSON.parse(json);
    await cloud.acc.push(json, d.updatedAt || Date.now(), summary(d));
    cloud.lastOk = Date.now();
    cloud.status = `クラウドに保存しました（${clock(cloud.lastOk)}）`;
    return true;
  } catch (e) {
    pending = pending || json;
    cloud.status = 'クラウドに保存できませんでした（あとでもう一度送ります）';
    console.warn('[cloud] push', e);
    schedule();
    return false;
  }
}

/** いまのセーブを、すぐクラウドへ（メニューの「今すぐ保存」） */
export async function saveNow() {
  if (!ownsLocal()) return { ok: false, msg: 'この端末のセーブは、このアカウントのものではありません' };
  save();
  const wait = Math.ceil((cloud.last + MIN_GAP - Date.now()) / 1000);
  if (wait > 0) return { ok: false, msg: `${wait}秒待ってから、もう一度押してください` };
  pending = ls.get(SAVE_KEY);
  const ok = await flush(true);
  return ok ? { ok: true, msg: cloud.status } : { ok: false, msg: cloud.status };
}

/** 新しく始めたセーブ・引きついだセーブを、このアカウントのものにする */
export function claimSave() {
  if (!cloud.user) return;
  ls.set(OWNER_KEY, cloud.user.key);
  cloud.needSetup = false;
  startSync();
  if (S) { S.player.name = cloud.user.name || S.player.name; save(); }
}

/** 登録したとき：この端末のセーブを引きつぐ（carry）か、はじめからにするか */
export async function afterRegister(carry) {
  cloud.user = cloud.acc.user;
  if (carry && load()) {
    S.player.name = cloud.user.name;
    ls.set(OWNER_KEY, cloud.user.key);
    save();
    await pushRaw(ls.get(SAVE_KEY));
  } else {
    const local = ls.get(SAVE_KEY);
    if (local) { ls.set(BACKUP_KEY, local); deleteSave(); }
    ls.set(OWNER_KEY, cloud.user.key);
  }
}

/** ログアウト：クラウドに送れたら、この端末からはセーブを消す（ほかの人がこの端末で遊んでも見えないように） */
export async function logout() {
  let ok = true;
  if (ownsLocal()) {
    const wait = cloud.last + MIN_GAP - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    save();
    ok = await pushRaw(ls.get(SAVE_KEY));
  }
  if (ok) { deleteSave(); ls.del(OWNER_KEY); }
  await cloud.acc.logout();
  return ok;
}

// ---------------------------------------------------------------- 運営が見る要約と、あやしい点
/** セーブの中のありえない値を調べる（見つかったものの名前の一覧） */
export function checkSave(d) {
  const w = [];
  const mons = Object.values(d.monsters || {});
  const items = d.items || {};
  if (!(d.money >= 0) || d.money > 99999999) w.push('お金');
  if (mons.some((m) => !(m.stats && m.stats.level >= 1 && m.stats.level <= 60))) w.push('レベル');
  if (mons.some((m) => !((m.stats && m.stats.totsu || 0) >= 0 && (m.stats.totsu || 0) <= 1000))) w.push('凸');
  if (mons.some((m) => !DB.species[m.species])) w.push('魔獣の種類');
  if (mons.length > 3000) w.push('魔獣の数');
  if (Object.values(items).some((n) => !(n >= 0 && n <= 9999))) w.push('道具の数');
  if (Object.keys(items).some((k) => DB.items && !DB.items[k])) w.push('道具の種類');
  const caught = Object.values(d.dex || {}).filter((x) => x && x.caught).length;
  if (caught > Object.keys(DB.species).length) w.push('図鑑');
  const bosses = (d.flags && d.flags.bossDefeated ? 1 : 0) + Object.keys((d.flags && d.flags.bossWorld) || {}).length;
  if (bosses >= 4 && (d.playSec || 0) < 3600) w.push('進みが速すぎる');
  if ((d.playSec || 0) > (Date.now() - (d.createdAt || Date.now())) / 1000 + 600) w.push('遊んだ時間');
  return w;
}
function summary(d) {
  const mons = Object.values(d.monsters || {});
  const lv = mons.reduce((a, m) => Math.max(a, (m.stats && m.stats.level) || 0), 0);
  const totsu = mons.reduce((a, m) => a + ((m.stats && m.stats.totsu) || 0), 0);
  const bosses = (d.flags && d.flags.bossDefeated ? 1 : 0) + Object.keys((d.flags && d.flags.bossWorld) || {}).length;
  const num = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  return {
    money: num(d.money, 999999999),
    level: num(lv, 999),
    dex: num(Object.values(d.dex || {}).filter((x) => x && x.caught).length, 9999),
    bosses: num(bosses, 99),
    mons: num(mons.length, 99999),
    totsu: num(totsu, 99999999),
    playH: Math.round(num(d.playSec, 1e9) / 360) / 10,
    warn: checkSave(d).slice(0, 12),
  };
}
