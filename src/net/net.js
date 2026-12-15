// 通信の窓口：設定を見て LocalNet（ひとり用＋タブどうし）か FirebaseNet を選ぶ。ゲームはここだけを使う。
//   const api = await net.init();
//   const room = api.joinTown(self);      // 街の部屋に入る（自分の見た目・相棒）
//   room.onPeer((ev, peer) => …)          // 'join' | 'move' | 'leave'
//   room.publish({ x, z, yaw, anim })     // 自分の位置（1秒に5回まで）
//   room.leave()
//   const desk = api.tradeDesk(self)      // 交換機：ほかのプレイヤーとの交換
//   await desk.offers()                   // 届いている申し出 [{ id, who:{name,title}, give, want }]（give/want は { mon, level, grade } か { item, n }）
//   await desk.post({ give, want })       // 自分の申し出を出す
//   await desk.accept(id, payload)        // 申し出に応じる（おたがいの「はい」で成立）→ { ok, got }
//   desk.close()
//   ※ ひとりのとき（LocalNet）は desk.online=false で申し出は空。AIの魔獣使いの申し出は src/game/trade.js が作る。
//   api.pvp.bus(name)                     // 連絡の口（対戦・マルチボスとレイドの募集・レイドの共有HP）。send・on・close
//   api.notices・api.market・api.ranking・api.tour   // お知らせ・取引所・週のランキング・週末大会（Firebase のときだけ。ひとりのときはゲームの側がAIで作る）
// どちらの実装も同じ形の関数を持つ（Firebase は firebase.js）。
import { FIREBASE } from './firebase-config.js';

let impl = null;
let initP = null;

export const net = {
  mode: 'local',
  init() {
    if (initP) return initP;
    initP = (async () => {
      if (FIREBASE.enabled) {
        try {
          const m = await import('./firebase.js');
          impl = await m.create(FIREBASE);
          this.mode = 'firebase';
        } catch (e) {
          console.warn('Firebase を使わずに、ひとり用で遊びます：', e && e.message);
          impl = null;
        }
      }
      if (!impl) {
        const m = await import('./local.js');
        impl = m.create();
        this.mode = 'local';
      }
      return impl;
    })();
    return initP;
  },
  get api() { return impl; },
  /** 画面に出す接続のようす */
  status() { return this.mode === 'firebase' ? (impl?.connected ? 'オンライン' : '接続が切れています（自動でつなぎ直します）') : FIREBASE.enabled ? 'ひとり用（ログインしていないか、つながっていません）' : 'ひとり用（オンラインは未設定）'; },
};
