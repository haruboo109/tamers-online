// LocalNet：Firebase を設定する前の「ひとり用」の通信。
// ・同じ端末で開いたタブどうしは BroadcastChannel（ブラウザの中の連絡）で、おたがいが街に見える。
// ・版7.4 から街を歩く AI の魔獣使いと、AI のお知らせは出さない（見えるのは本物のプレイヤーだけ）。
// ・お知らせ・対戦（フレンド対戦の合言葉・ランク戦の相手さがし）・マルチボスの募集も、タブどうしならつながる。
//   ?slot=2 をつけて開いたタブは別のセーブ（2人目）になるので、同じ端末で2人ぶんを試せる。
// ・取引所・ランキング・レイドの「ほかの人」は、ゲームの側（market.js・ranking.js・raid.js）がAIで作る。
import { uid } from '../core/util.js';

const CH = 'tamers-online.town.v1';
const TIMEOUT = 4000;

/** タブどうしの連絡の口（名前ごとに1つ）。closed になったら何もしない */
export function channel(name) {
  let bc = null;
  try { bc = new BroadcastChannel('tamers-online.' + name + '.v1'); } catch (_) { bc = null; }
  const hs = new Set();
  if (bc) bc.onmessage = (e) => { for (const f of hs) { try { f(e.data); } catch (err) { console.error(err); } } };
  return {
    ok: !!bc,
    send(m) { if (bc) { try { bc.postMessage(m); } catch (_) { /* */ } } },
    on(f) { hs.add(f); return () => hs.delete(f); },
    close() { hs.clear(); if (bc) { bc.close(); bc = null; } },
  };
}

export function create() {
  const sid = uid('tab');
  const noticeCh = channel('notice');
  return {
    kind: 'local',
    online: false,
    sid,
    uid: sid,
    useAI: false,             // 版7.4：街の AI の魔獣使い・AI のお知らせはやめた（いまはどこからも使わない）
    joinRoom(place, self) { return new LocalRoom(sid, self, place); },
    joinTown(self) { return new LocalRoom(sid, self, 'town'); },
    // 交換機の窓口。同じ端末のタブどうしは同じセーブを使うので、ここでは交換しない（AIの申し出はゲームの側で作る）
    tradeDesk() {
      return { online: false, offers: async () => [], post: async () => ({ ok: false, reason: 'offline' }), accept: async () => ({ ok: false, reason: 'offline' }), close() {} };
    },
    // お知らせ：タブどうしで送りあう
    notices: {
      post(n) { noticeCh.send({ ...n, uid: sid, t: Date.now() }); },
      on(f) { return noticeCh.on((m) => { if (m && m.uid !== sid) f(m); }); },
    },
    // 対戦：フレンド対戦（合言葉）・ランク戦の相手さがし。中身は src/net/pvp.js
    pvp: { local: true },
    // マルチボスの募集の部屋（タブどうし）
    multi: { local: true },
  };
}

class LocalRoom {
  constructor(sid, self, place = 'town') {
    this.sid = sid;
    this.place = place;
    this.n = 1;
    this.error = null; this.dup = false;
    this.self = { ...self, id: sid };
    this.peers = new Map();
    this.handlers = [];
    this.lastPub = 0;
    this.state = null;
    try { this.bc = new BroadcastChannel(place === 'town' ? CH : 'tamers-online.room.' + place + '.v1'); } catch (_) { this.bc = null; }
    if (this.bc) {
      this.bc.onmessage = (e) => this._recv(e.data);
      this._send({ t: 'hello' });
    }
    this.iv = setInterval(() => this._tick(), 1000);
    this._onHide = () => { if (document.hidden) this._send({ t: 'bye' }); else this._send({ t: 'hello' }); };
    document.addEventListener('visibilitychange', this._onHide);
  }
  onPeer(fn) { this.handlers.push(fn); }
  _emit(ev, p) { for (const f of this.handlers) { try { f(ev, p); } catch (e) { console.error(e); } } }
  _send(m) { if (this.bc) { try { this.bc.postMessage({ ...m, id: this.sid, info: this.self, st: this.state }); } catch (_) { /* */ } } }
  _recv(m) {
    if (!m || m.id === this.sid) return;
    if (m.t === 'bye') { if (this.peers.delete(m.id)) this._emit('leave', { id: m.id }); return; }
    let p = this.peers.get(m.id);
    if (!p) { p = { id: m.id, info: m.info, st: m.st, seen: performance.now() }; this.peers.set(m.id, p); this._emit('join', p); if (m.t === 'hello') this._send({ t: 'state' }); }
    p.seen = performance.now();
    if (m.info) p.info = m.info;
    if (m.st) { p.st = m.st; this._emit('move', p); }
  }
  /** 自分の位置を知らせる（1秒に5回まで） */
  publish(st) {
    this.state = st;
    const now = performance.now();
    if (now - this.lastPub < 200) return;
    this.lastPub = now;
    this._send({ t: 'state' });
  }
  setInfo(info) { this.self = { ...this.self, ...info }; this._send({ t: 'state' }); }
  _tick() {
    const now = performance.now();
    for (const [id, p] of this.peers) if (now - p.seen > TIMEOUT) { this.peers.delete(id); this._emit('leave', { id }); }
    this._send({ t: 'state' });
  }
  leave() {
    this._send({ t: 'bye' });
    clearInterval(this.iv);
    document.removeEventListener('visibilitychange', this._onHide);
    if (this.bc) { this.bc.close(); this.bc = null; }
    this.peers.clear();
    this.handlers = [];
  }
}
