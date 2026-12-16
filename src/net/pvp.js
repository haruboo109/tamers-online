// 対戦の通信（段階G）
//   bus   ：連絡の口。タブどうし（BroadcastChannel）か Firebase（firebase.js の pvp.bus）。send(m)・on(f)・close() だけを使う
//   相手さがし：ランク戦はレートの近い人から（10秒ごとに ±50→±100→±200）。フレンド対戦は6文字の合言葉の部屋
//   Room  ：見つかった相手とチームを見せ合う → 準備 → 開始
//   DuelLink：試合中のやりとり（src/game/duel_pvp.js から）。毎ラウンドの「よけ終わった残りHPの割合」を送り合う
//           ・当たりは「当てられた側の画面」が決める。自分の魔獣が受けたダメージを相手に知らせる（相手の画面に数字が出る）
//           ・時間切れは部屋を作った人（ホスト）が残り体力の割合で決めて知らせる。12秒なにも届かなければ相手の通信切れ
import { net } from './net.js';
import { channel } from './local.js';
import { uid } from '../core/util.js';

const TAB = uid('p');
/** この端末（タブ）の対戦用の名前。Firebase のときはログインの uid */
export const meId = () => (net.api && net.api.online && net.api.uid) || TAB;

export function bus(name) {
  const api = net.api;
  if (api && api.online && api.pvp && typeof api.pvp.bus === 'function') return api.pvp.bus(name);
  return channel('pvp.' + name);
}
const CODE_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeCode() { let s = ''; for (let i = 0; i < 6; i++) s += CODE_CH[Math.floor(Math.random() * CODE_CH.length)]; return s; }
export const WIDEN = [50, 100, 200];

// ---------------------------------------------------------------- ランク戦の相手さがし
/**
 * レートの近い人をさがす。見つかったら { code, host, foe } で終わる（cancel() で null）。
 * onState({ sec, range, n }) が1秒ごとに呼ばれる（n＝いま探している人の数）
 */
export function searchRanked({ rate, band, info, onState = () => {} }) {
  const lb = bus('lobby');
  const ME = meId();
  const t0 = Date.now();
  const seen = new Map();
  let pending = null, done = false, iv = 0, off = null;
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  const range = () => WIDEN[Math.min(WIDEN.length - 1, Math.floor((Date.now() - t0) / 10000))];
  const finish = (v) => { if (done) return; done = true; clearInterval(iv); off && off(); setTimeout(() => lb.close(), 1500); resolve(v); };
  off = lb.on((m) => {
    if (done || !m || m.from === ME) return;
    if (m.t === 'q') seen.set(m.from, { ...m, at: Date.now() });
    else if (m.t === 'm' && m.to === ME) { lb.send({ t: 'ok', to: m.from, from: ME, room: m.room, info }); finish({ code: m.room, host: false, foe: m.info }); }
    else if (m.t === 'ok' && m.to === ME && pending && m.room === pending.room) finish({ code: pending.room, host: true, foe: pending.info });
  });
  const step = () => {
    if (done) return;
    const R = range();
    lb.send({ t: 'q', from: ME, rate, band, range: R, info });
    if (pending && Date.now() - pending.at > 3500) pending = null;
    if (!pending) {
      for (const [id, q] of seen) {
        if (Date.now() - q.at > 5000) { seen.delete(id); continue; }
        const ok = Math.abs(q.rate - rate) <= Math.max(R, q.range || 0) && Math.abs((q.band || 0) - (band || 0)) <= 1;
        if (ok && ME < id) { pending = { room: makeCode(), at: Date.now(), info: q.info, to: id }; lb.send({ t: 'm', to: id, from: ME, room: pending.room, info }); break; }
      }
    }
    onState({ sec: Math.floor((Date.now() - t0) / 1000), range: R, n: [...seen.values()].filter((q) => Date.now() - q.at < 5000).length });
  };
  iv = setInterval(step, 1000);
  setTimeout(step, 50);
  return { promise, cancel: () => finish(null) };
}

// ---------------------------------------------------------------- フレンド対戦（合言葉＝部屋のパスワード）
//   版7.4：合言葉は部屋を作る人が決められる（4〜12文字：英数字・ひらがな・カタカナ・漢字）。
//   同じ合言葉の人がほかにいても混ざらないように、試合の部屋の名前は入る人が作る（合言葉とは別のでたらめな記号）。
//   入る人 join{code, room} → 作った人 hi{to, room}（同時に1人だけ） → 入る人 ok{to, room} で両方そろう。
export const PASS_MIN = 4, PASS_MAX = 12;
/** 合言葉をそろえる（全角→半角・小文字→大文字・空白をとる） */
export function normPass(s) { return String(s || '').normalize('NFKC').toUpperCase().replace(/\s+/g, ''); }
/** 使えない合言葉なら理由、使えれば '' */
export function passProblem(s) {
  const p = normPass(s);
  if (p.length < PASS_MIN) return `合言葉は${PASS_MIN}文字以上にしてね`;
  if (p.length > PASS_MAX) return `合言葉は${PASS_MAX}文字までです`;
  if (!/^[0-9A-Zぁ-んァ-ヶー一-龠々]+$/u.test(p)) return '合言葉に使えるのは、英数字・ひらがな・カタカナ・漢字です';
  return '';
}
/** 合言葉の部屋を作って待つ。来たら { code（試合の部屋）, pass, host: true, foe } */
export function hostFriend({ info, code = makeCode() }) {
  const pass = normPass(code);
  const lb = bus('lobby');
  const ME = meId();
  let done = false, resolve, pend = null;
  const promise = new Promise((r) => { resolve = r; });
  const finish = (v) => { if (done) return; done = true; off && off(); setTimeout(() => lb.close(), 1500); resolve(v); };
  const off = lb.on((m) => {
    if (done || !m || m.from === ME) return;
    if (m.t === 'join' && m.code === pass && m.room) {
      if (pend && pend.from !== m.from && Date.now() - pend.at < 4000) return;   // ほかの人と話している途中
      pend = { from: m.from, room: m.room, info: m.info, at: Date.now() };
      lb.send({ t: 'hi', to: m.from, from: ME, code: pass, room: m.room, info });
    } else if (m.t === 'ok' && m.to === ME && pend && m.from === pend.from && m.room === pend.room) finish({ code: pend.room, pass, host: true, foe: pend.info });
  });
  return { code: pass, pass, promise, cancel: () => finish(null) };
}
/** 合言葉で部屋に入る。15秒で見つからなければ null */
export function joinFriend(code, { info }) {
  const pass = normPass(code);
  const lb = bus('lobby');
  const ME = meId();
  const room = 'f' + makeCode() + makeCode();
  let done = false, resolve, n = 0;
  const promise = new Promise((r) => { resolve = r; });
  const finish = (v) => { if (done) return; done = true; clearInterval(iv); off && off(); setTimeout(() => lb.close(), 1500); resolve(v); };
  const off = lb.on((m) => {
    if (done || !m || m.t !== 'hi' || m.to !== ME || m.code !== pass || m.room !== room) return;
    lb.send({ t: 'ok', to: m.from, from: ME, code: pass, room });
    finish({ code: room, pass, host: false, foe: m.info });
  });
  const iv = setInterval(() => { if (++n > 15) finish(null); else lb.send({ t: 'join', code: pass, room, from: ME, info }); }, 1000);
  lb.send({ t: 'join', code: pass, room, from: ME, info });
  return { promise, cancel: () => finish(null) };
}

// ---------------------------------------------------------------- 部屋：チームを見せ合う → 準備 → 開始
export class Room {
  constructor(code, host) {
    this.code = code; this.host = host; this.me = meId();
    this.b = bus('room.' + code);
    this.foe = null; this.acked = false; this.foeReady = false; this.goT = null; this.left = false;
    this.handlers = new Set();
    this.off = this.b.on((m) => {
      if (!m || m.from === this.me) return;
      if (m.t === 'tm') { this.foe = { team: m.team, info: m.info }; this.b.send({ t: 'ack', from: this.me }); }
      else if (m.t === 'ack') this.acked = true;
      else if (m.t === 'rd') this.foeReady = true;
      else if (m.t === 'go') this.goT = Date.now();
      else if (m.t === 'bye') this.left = true;
      for (const f of this.handlers) f(m);
    });
  }
  on(f) { this.handlers.add(f); return () => this.handlers.delete(f); }
  /** チームを見せ合う（20秒で相手が来なければ null） */
  async exchange(team, info) {
    for (let i = 0; i < 40 && !(this.foe && this.acked) && !this.left; i++) {
      this.b.send({ t: 'tm', from: this.me, team, info });
      await new Promise((r) => setTimeout(r, 500));
    }
    return this.foe && this.acked && !this.left ? this.foe : null;
  }
  /** 準備ができた → おたがいそろったら始める（ホストが合図を出す）。30秒で相手が来なければ false */
  async ready() {
    for (let i = 0; i < 60 && !this.left; i++) {
      this.b.send({ t: 'rd', from: this.me });
      if (this.foeReady && this.host) { this.b.send({ t: 'go', from: this.me }); this.b.send({ t: 'go', from: this.me }); return true; }
      if (!this.host && this.goT) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }
  leave() { if (this.closed) return; this.closed = true; this.b.send({ t: 'bye', from: this.me }); this.off && this.off(); this.handlers.clear(); }
  close() { this.off && this.off(); this.handlers.clear(); setTimeout(() => this.b.close(), 800); this.closed = true; }
}

// ---------------------------------------------------------------- 試合中のやりとり
export class DuelLink {
  /**
   * 試合中のやりとり（版7.2〜：よける箱の対戦）。room：Room。
   *  ・おたがいに1秒ごとに「いまの様子」（s：ラウンドと、よけ終わったラウンドの残りHPの割合）を送る。s は上書きなので、おくれて届いても最新だけ見ればよい
   *  ・あきらめた・部屋を出たは「できごと」（end・bye）
   *  ・同じラウンドの割合がそろえば、ダメージは両方の画面で同じ式で計算する（体力は送らない）
   */
  constructor(room) {
    this.room = room; this.b = room.b; this.host = room.host; this.me = room.me; this.code = room.code;
    this.ratios = {}; this.lastRecv = performance.now(); this.sendT = 0; this.ended = false; this.endMsg = null;
    this.round = 0; this.mine = {};
    this.off = this.b.on((m) => {
      if (!m || m.from === this.me) return;
      this.lastRecv = performance.now();
      if (m.t === 's' && m.d) for (const k in m.d) this.ratios[k] = m.d[k];
      else if (m.t === 'rr') this.ratios[m.r] = m.v;
      else if (m.t === 'end' || m.t === 'bye') this.endMsg = m;
    });
  }
  send(m) { this.b.send({ ...m, from: this.me }); }
  /** 毎フレーム：1秒ごとに様子を送る（直近3ラウンドの割合をのせる） */
  tick(dt, round) {
    this.round = round;
    this.sendT -= dt;
    if (this.sendT > 0) return;
    this.sendT = 1;
    const d = {};
    for (const k of Object.keys(this.mine).map(Number).sort((a, b) => b - a).slice(0, 3)) d[k] = this.mine[k];
    this.send({ t: 's', r: round, d });
  }
  /** よけ終わったラウンドの割合（0〜1、小数3けた）を送る */
  sendRatio(r, v) { this.mine[r] = v; this.send({ t: 'rr', r, v }); this.sendT = 0; }
  foeRatio(r) { return this.ratios[r]; }
  silentFor() { return performance.now() - this.lastRecv; }
  surrender() { if (this.ended) return; this.ended = true; this.send({ t: 'end', r: 'surrender' }); }
  close() { this.off && this.off(); }
}
