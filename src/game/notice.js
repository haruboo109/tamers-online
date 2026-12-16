// お知らせ（段階G）：だれかが色ちがいを捕まえた・ボスを仲間にした・合体ではじめての種類を生んだ・凸の節目 など
//   ・全体のお知らせ（global）と、同じ街の部屋だけのお知らせ（room）がある
//   ・画面の上に3秒の帯で出る。戦いの最中は出さずに、終わってから出す
//   ・メニューの「みんな」→「お知らせ」に最近の100件が残る。種類ごとに帯を出さない設定ができる
//   ・ほかの人のお知らせは、本物のプレイヤーのもの（Firebase の net）だけ。版7.4 で AI の魔獣使いのお知らせはやめた
import { DB } from './data.js';
import { S } from './state.js';
import { AI_NAMES } from './online.js';
import { net } from '../net/net.js';

export const NOTICE_TYPES = {
  shiny: { name: '色ちがい・突然変異の捕獲', scope: 'global', icon: '✦' },
  boss: { name: 'ボスを仲間にした', scope: 'global', icon: '👑' },
  multi: { name: 'マルチボス・レイドの限定魔獣', scope: 'global', icon: '⚔' },
  fusion: { name: '合体ではじめての種類', scope: 'global', icon: '⚗' },
  totsu1000: { name: '凸1000', scope: 'global', icon: '★' },
  gacha: { name: 'ガチャの伝説・虹', scope: 'global', icon: '🎰' },
  rare: { name: 'めずらしい技を持つ子', scope: 'room', icon: '✧' },
  totsu: { name: '凸100・500', scope: 'room', icon: '☆' },
  raid: { name: 'レイドの始まりと結果', scope: 'room', icon: '🔥' },
  rank: { name: 'ランキングと対戦', scope: 'global', icon: '🏆' },
  market: { name: '取引所', scope: 'self', icon: '⚖' },
  bet: { name: '賭けの結果', scope: 'self', icon: '🎫' },
};
const KEEP = 100;

let queue = [];
let shown = null;
let ticking = false;
let listeners = new Set();
let remoteOff = null;

/** 届いたお知らせを記録して、帯の順番に並べる。n = { type, text, who, self, t } */
function receive(n, banner = true) {
  if (!S) return;
  n.t ||= Date.now();
  const L = S.online.notices;
  L.unshift({ t: n.t, type: n.type, text: n.text, who: n.who || '', self: !!n.self, ...(n.remote ? { remote: true } : {}) });
  if (L.length > KEEP) L.length = KEEP;
  if (banner && !S.online.noticeOff[n.type]) queue.push(n);
  for (const f of listeners) try { f(n); } catch (_) { /* */ }
}

/** 自分のできごとをお知らせにする（オンラインなら、ほかの人にも届く） */
export function notify(type, text, opt = {}) {
  if (!S) return;
  const n = { type, text, who: S.player.name, self: true };
  receive(n, opt.banner !== false);
  const T = NOTICE_TYPES[type];
  if (!T || T.scope === 'self' || opt.local) return;
  try { const api = net.api; if (api && api.notices) api.notices.post({ type, text, scope: T.scope, who: S.player.name }); } catch (_) { /* */ }
}

/** 一覧を見ている画面が、新しいお知らせを受け取る */
export function onNotice(f) { listeners.add(f); return () => listeners.delete(f); }

// ---------------------------------------------------------------- できごと → お知らせ
const spName = (id) => DB.species[id]?.name || id;
const MULTI = new Set(['ForgeScene', 'MirageScene', 'GlacierScene', 'RaftScene', 'ThroneScene', 'StormRingScene', 'SealHallScene', 'RaidScene']);
/** マルチボス・レイドの場面か */
export function isMultiScene(w) { return !!(w && (w.multiBoss || MULTI.has(w.constructor?.name))); }
/** 捕まえたとき（capture.js・ガチャ・レイド） */
export function noticeCapture(mon, { boss = false, multi = false } = {}) {
  if (!mon || !S) return;
  const nm = spName(mon.species);
  const me = S.player.name;
  if (multi) notify('multi', `${me}さんが限定の魔獣「${nm}」を仲間にした！`);
  else if (boss) notify('boss', `${me}さんがボスの${nm}を仲間にした！`);
  if (mon.appearance?.shiny) notify('shiny', `${me}さんが色ちがいの${nm}を捕まえた！`);
  else if (mon.appearance?.mutation) notify('shiny', `${me}さんが突然変異の${nm}を捕まえた！`);
  if (mon.stats?.rare) notify('rare', `${me}さんの${nm}は、めずらしい技「${DB.skills[mon.stats.rare]?.name || ''}」を持っている！`);
}
/** 凸の節目（100・500は部屋、1000は全体）と、今週の凸の数（ランキング） */
export function noticeTotsu(mon, before, after) {
  if (!S) return;
  S.online.wk.totsu = (S.online.wk.totsu || 0) + Math.max(0, after - before);
  const nm = mon.nick || spName(mon.species);
  for (const m of [100, 500, 1000]) {
    if (before < m && after >= m) {
      if (m === 1000) notify('totsu1000', `${S.player.name}さんの${nm}が1000凸になった！`);
      else notify('totsu', `${S.player.name}さんの${nm}が${m}凸になった！`);
    }
  }
}
/** 合体ではじめての種類を生んだとき */
export function noticeFusion(to) { notify('fusion', `${S.player.name}さんが合体で「${spName(to)}」をはじめて生み出した！`); }

// ---------------------------------------------------------------- 前の AI のお知らせを一覧から消す（版7.4・1回だけ）
/** 前の版で届いた AI の魔獣使いのお知らせ（自分のでもネットのでもなく、名前が AI の名前の表にある）を消す */
function dropAiNotices() {
  if (!S || !S.online || S.online.noAiNotices) return;
  S.online.noAiNotices = true;
  const L = S.online.notices || [];
  const keep = L.filter((n) => n.self || n.remote || !AI_NAMES.includes(n.who));
  if (keep.length !== L.length) S.online.notices = keep;
}

// ---------------------------------------------------------------- 帯を出す順番（戦いの最中は待つ）
function canShow() {
  const sc = window.__g?.engine?.scene;
  if (!sc || !sc.hud || sc.battle || sc.cinema || document.querySelector('.banner,.capture,.idcard')) return false;
  return true;
}
let weekT = 3, mktT = 8;
async function tick() {
  if (!S) return;
  const sc = window.__g?.engine?.scene;
  const playing = !!(sc && sc.hud && sc.player);
  // 取引所：自分の出品をAIの買い手が買う・期限切れ（30秒ごと）
  if (playing && --mktT <= 0) {
    mktT = 30;
    if (S.online.market.listings.length || net.mode === 'firebase') import('./market.js').then((M) => M.tick()).catch((e) => console.warn(e));
    // 賭け：終わった試合の払いもどし
    if (S.online.bet.open && S.online.bet.open.length) import('./bet.js').then((B) => B.settleBets()).catch((e) => console.warn(e));
  }
  // 週の区切り（ランキングの締め）：1分ごとに見る
  if (playing && --weekT <= 0) {
    weekT = 60;
    import('./ranking.js').then(async (R) => {
      const res = await R.checkWeek();
      if (res) {
        const best = Object.entries(res.boards).filter(([, b]) => b.rank > 0).map(([k, b]) => `${R.BOARDS[k].name}${b.rank}位`).join('・');
        receive({ type: 'rank', text: `週のランキングが締め切られた！ ${best ? 'あなたの順位：' + best : '殿堂で結果を見よう'}${res.titles.length ? `（称号「${res.titles[0]}」${res.titles.length > 1 ? 'ほか' : ''}）` : ''}`, self: true });
      } else R.submitScores?.();
    }).catch((e) => console.warn(e));
  }
  dropAiNotices();
  if (shown || !queue.length || !canShow()) return;
  const n = queue.shift();
  if (Date.now() - n.t > 10 * 60e3) return;      // 古すぎるものは帯に出さない（一覧には残っている）
  shown = n;
  try { const { showNoticeBar } = await import('../ui/notice.js'); await showNoticeBar(n); } catch (e) { console.warn(e); }
  shown = null;
}

/** 起動のあと1回だけ呼ぶ */
export function startNotices() {
  if (ticking) return;
  ticking = true;
  setInterval(tick, 1000);
}

/** オンラインになったら、net からのお知らせを受け取る */
export function bindRemoteNotices(api) {
  if (remoteOff) { remoteOff(); remoteOff = null; }
  if (!api || !api.notices) return;
  remoteOff = api.notices.on((n) => { if (n && n.text && n.uid !== api.uid) receive({ type: n.type, text: n.text, who: n.who, self: false, t: n.t, remote: true }); });
}
