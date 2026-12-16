// FirebaseNet：オンラインの通信（段階G）。src/net/firebase-config.js の enabled を true にすると、net.js がこれを読みこむ。
// 形は LocalNet（local.js）と同じ。ゲームの側は net.api の関数だけを使う。
//
// しくみ（設定書「オンライン」の章のとおり）
//   ・ログイン：プレイヤー名＋パスワード（account.js）。ログインの uid がプレイヤーの番号になる。ログインしていなければ使わない（ひとり用）
//   ・Realtime Database（すぐ変わるデータ）
//       rooms/{場所}/{n}/players/{uid} 街（town）と世界（world1〜world8）の部屋（1部屋20人。いっぱいなら次の部屋）。位置は1秒に5回まで。接続が切れたら自動で消える
//       bus/{name}/ev/{id}             連絡の口の「できごと」（対戦の技・募集の申しこみなど）。送った人が20秒後に消す
//       bus/{name}/st/{uid}            連絡の口の「いまの様子」（試合中の位置・部屋の知らせ・レイドの与えた量）。人ごとに上書き
//   ・Firestore（あまり変わらないデータ）
//       market/{id}・market/{id}/requests/{uid}・sales/{uid}/items/{id}   取引所（固定価格・同じ2秒は抽選）と売上
//       rankings/{週}_{板}/rows/{uid}   週のランキング
//       tours/{週}/entries/{uid}        週末大会の参加者（その人のチームをAIが動かす）
//       notices/{id}                    お知らせ
//       tradeOffers/{id}・tradeInbox/{uid}/items/{id}   魔獣使いどうしの交換
//   ・こみいった中身（魔獣・チーム・連絡の中身）は JSON の文字列にして送る（空の配列なども形がくずれない・ルールで大きさを調べやすい）
// ルール：rules/database.rules.json・rules/firestore.rules。手順：docs/firebase-setup.md
import { initFirebase } from './account.js';

const TIMEOUT = 12000;
const ROOM_MAX = 20;
const STATE_T = new Set(['s', 'q', 'room', 'dmg']);    // 人ごとに上書きする連絡（最新だけでよいもの）
const EV_LIFE = 20000;

const str = (v, n) => String(v ?? '').slice(0, n);
const J = (v) => JSON.stringify(v ?? null);
const P = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch (_) { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const warn = (tag) => (e) => console.warn('[firebase] ' + tag, e);
const tms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : typeof t === 'number' ? t : 0);
function withTimeout(p, ms, msg) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]); }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

/** mods：試験用に Firebase の部品を差しかえるとき（tools/fbmock.js）。ふだんは gstatic から読みこむ */
export async function create(FB, mods = null) {
  if (!FB || !FB.config || !FB.config.apiKey || !FB.config.databaseURL) throw new Error('firebase-config.js の config（apiKey・databaseURL など）が空です');
  // アプリとログインは account.js が用意する（プレイヤー名＋パスワード）。ログインしていなければ、ひとり用で遊ぶ
  const F = await initFirebase(FB, mods);
  const { FS, RT, app, auth, fs } = F;
  if (!auth.currentUser) throw new Error('ログインしていないので、ひとり用で遊びます');
  const uid = auth.currentUser.uid;
  const db = RT.getDatabase(app);
  let connected = false, skew = 0;
  RT.onValue(RT.ref(db, '.info/connected'), (s) => { connected = !!s.val(); });
  RT.onValue(RT.ref(db, '.info/serverTimeOffset'), (s) => { skew = Number(s.val()) || 0; });
  const now = () => Date.now() + skew;
  const col = (...p) => FS.collection(fs, ...p);
  const docRef = (...p) => FS.doc(fs, ...p);

  // ---------------------------------------------------------------- 街と世界の部屋
  // place：'town'・'world1'〜'world8'（ルールで決まった名前だけ書ける）。d は端末の印（同じ名前で2台から入ったのを見つける）
  const DEV = Math.random().toString(36).slice(2, 10);
  class FireRoom {
    constructor(place, self) {
      this.place = /^(town|world[1-8])$/.test(place) ? place : 'town';
      this.self = { ...self, id: uid };
      this.peers = new Map(); this.handlers = []; this.offs = [];
      this.lastPub = 0; this.lastSent = null; this.left = false; this.me = null;
      this.error = null; this.dupT = 0;
      this.enter().catch((e) => { this.error = String((e && (e.code || e.message)) || e); warn('room ' + this.place)(e); });
    }
    get dup() { return Date.now() - this.dupT < 20000; }
    async enter() {
      let n = 1;
      for (; n < 9; n++) {     // 20人より少ない部屋をさがす（1番の部屋から順に）
        const s = await RT.get(RT.ref(db, `rooms/${this.place}/${n}/players`));
        const all = s.val() || {};
        const cnt = Object.entries(all).filter(([k, p]) => k !== uid && p && now() - (p.t || 0) < 60000).length;
        if (cnt < ROOM_MAX) break;
      }
      if (this.left) return;
      this.n = n;
      const me = RT.ref(db, `rooms/${this.place}/${n}/players/${uid}`);
      await RT.onDisconnect(me).remove();
      const st0 = this.lastSent || { x: 0, z: 30, yaw: 0 };
      const row = { i: J(this.self), x: +st0.x || 0, z: +st0.z || 0, y: +st0.yaw || 0, s: 0, t: RT.serverTimestamp() };
      // 端末の印 d は新しいルールで書ける。前のルールのままなら d なしで入る（街だけは前のルールでも動く）
      try { await RT.set(me, { ...row, d: DEV }); } catch (e) { this.noD = true; await RT.set(me, row); }
      if (this.left) { RT.onDisconnect(me).cancel().catch(() => {}); RT.remove(me).catch(() => {}); return; }
      this.me = me;
      const list = RT.ref(db, `rooms/${this.place}/${n}/players`);
      this.offs.push(
        RT.onChildAdded(list, (s) => this.upsert(s)),
        RT.onChildChanged(list, (s) => this.upsert(s)),
        RT.onChildRemoved(list, (s) => this.gone(s.key)),
      );
      this.iv = setInterval(() => this.tick(), 4000);
    }
    onPeer(fn) { this.handlers.push(fn); }
    emit(ev, p) { for (const f of this.handlers) { try { f(ev, p); } catch (e) { console.error(e); } } }
    upsert(s) {
      if (s.key === uid) {      // 自分の行がほかの端末の印で書きかわった＝同じ名前で、ほかの端末からも入っている
        const v = s.val();
        if (v && v.d && v.d !== DEV) this.dupT = Date.now();
        return;
      }
      const v = s.val();
      if (!v || now() - (v.t || 0) > 60000) return;     // 古い（接続が切れたまま残った）人は出さない
      const st = { x: +v.x || 0, z: +v.z || 0, yaw: +v.y || 0, spd: +v.s || 0 };
      let p = this.peers.get(s.key);
      if (!p) {
        const info = P(v.i);
        if (!info || !info.look) return;                 // 見た目が届いてから出す
        p = { id: s.key, info, ij: v.i, st, seen: Date.now() };
        this.peers.set(s.key, p); this.emit('join', p); return;
      }
      p.seen = Date.now(); p.st = st;
      if (v.i && v.i !== p.ij) { p.info = P(v.i, p.info); p.ij = v.i; }
      this.emit('move', p);
    }
    gone(id) { if (this.peers.delete(id)) this.emit('leave', { id }); }
    tick() {
      if (!this.me) return;
      if (performance.now() - this.lastPub > 3500) RT.update(this.me, { t: RT.serverTimestamp() }).catch(() => {});
      for (const [id, p] of this.peers) if (Date.now() - p.seen > 30000) this.gone(id);
    }
    /** 自分の位置を知らせる（1秒に5回まで・動いていないときは3秒に1回） */
    publish(st) {
      if (!st) return;
      if (!this.me) { this.lastSent = { x: st.x, z: st.z, yaw: st.yaw }; return; }   // 部屋に入るときの最初の位置にする
      const t = performance.now();
      if (t - this.lastPub < 200) return;
      const L = this.lastSent;
      if (L && Math.abs(L.x - st.x) < 0.05 && Math.abs(L.z - st.z) < 0.05 && Math.abs(L.yaw - st.yaw) < 0.05 && t - this.lastPub < 3000) return;
      this.lastPub = t; this.lastSent = { x: st.x, z: st.z, yaw: st.yaw };
      const up = { x: +st.x || 0, z: +st.z || 0, y: +st.yaw || 0, s: +st.spd || 0, t: RT.serverTimestamp() };
      if (!this.noD) up.d = DEV;
      RT.update(this.me, up).catch(() => {});
    }
    setInfo(info) { this.self = { ...this.self, ...info }; if (this.me) RT.update(this.me, { i: J(this.self) }).catch(() => {}); }
    leave() {
      this.left = true;
      clearInterval(this.iv);
      for (const o of this.offs) o();
      this.offs = [];
      if (this.me) { RT.onDisconnect(this.me).cancel().catch(() => {}); RT.remove(this.me).catch(() => {}); this.me = null; }
      this.peers.clear();
      this.handlers = [];
    }
  }

  // ---------------------------------------------------------------- 連絡の口（対戦・募集・レイド）
  /** send(m)・on(f)・close() だけを持つ。自分の送ったものは自分に届かない（BroadcastChannel と同じ） */
  function bus(name) {
    const key = String(name).replace(/[.#$[\]/]/g, '_').slice(0, 120);
    const evRef = RT.ref(db, `bus/${key}/ev`), stRoot = RT.ref(db, `bus/${key}/st`), myRef = RT.ref(db, `bus/${key}/st/${uid}`);
    const hs = new Set(), offs = [];
    let closed = false, stOn = false;
    const deliver = (val) => {
      if (closed || !val || val.u === uid) return;
      if (val.t && now() - val.t > 15000) return;          // 古い知らせ（抜けた人の残り）は使わない
      const m = P(val.j);
      if (!m) return;
      for (const f of hs) { try { f(m); } catch (e) { console.error(e); } }
    };
    offs.push(RT.onChildAdded(RT.query(evRef, RT.orderByChild('t'), RT.startAt(now() - 4000)), (s) => deliver(s.val())));
    const onSt = (s) => deliver(s.val());
    offs.push(RT.onChildAdded(stRoot, onSt), RT.onChildChanged(stRoot, onSt));
    // 古いできごとのそうじ（ルールで60秒より古いものだけ、だれでも消せる）
    RT.get(RT.query(evRef, RT.orderByChild('t'), RT.endAt(now() - 60000), RT.limitToFirst(40)))
      .then((s) => { s.forEach((c) => { RT.remove(c.ref).catch(() => {}); }); }).catch(() => {});
    return {
      ok: true,
      send(m) {
        if (closed || !m) return;
        const d = { u: uid, t: RT.serverTimestamp(), j: J(m) };
        if (STATE_T.has(m.t)) {
          if (!stOn) { stOn = true; RT.onDisconnect(myRef).remove().catch(() => {}); }
          RT.set(myRef, d).catch(warn('bus'));
        } else {
          const r = RT.push(evRef);
          RT.set(r, d).catch(warn('bus'));
          setTimeout(() => RT.remove(r).catch(() => {}), EV_LIFE);
        }
      },
      on(f) { hs.add(f); return () => hs.delete(f); },
      close() {
        if (closed) return;
        closed = true; hs.clear();
        for (const o of offs) o();
        if (stOn) { RT.onDisconnect(myRef).cancel().catch(() => {}); RT.remove(myRef).catch(() => {}); }
      },
    };
  }

  // ---------------------------------------------------------------- お知らせ
  const notices = {
    post(n) {
      if (!n || !n.text) return;
      FS.addDoc(col('notices'), { uid, type: str(n.type, 16), text: str(n.text, 150), who: str(n.who, 24), scope: str(n.scope || 'all', 8), t: FS.serverTimestamp() }).catch(warn('notice'));
    },
    on(f) {
      const t0 = now();
      const seen = new Set();
      const q = FS.query(col('notices'), FS.orderBy('t', 'desc'), FS.limit(15));
      const off = FS.onSnapshot(q, (snap) => {
        for (const ch of snap.docChanges()) {
          if (ch.type !== 'added' || seen.has(ch.doc.id)) continue;
          seen.add(ch.doc.id);
          const d = ch.doc.data({ serverTimestamps: 'estimate' });
          const t = tms(d.t) || now();
          if (d.uid === uid || t < t0 - 10 * 60e3) continue;     // 自分のもの・起動より10分以上前のものは出さない
          f({ type: d.type, text: d.text, who: d.who, uid: d.uid, t });
        }
      }, warn('notices'));
      // 30日より古いお知らせのそうじ（少しずつ）
      FS.getDocs(FS.query(col('notices'), FS.where('t', '<', FS.Timestamp.fromMillis(now() - 30 * 86400e3)), FS.limit(10)))
        .then((s) => s.forEach((d) => { FS.deleteDoc(d.ref).catch(() => {}); })).catch(() => {});
      return off;
    },
  };

  // ---------------------------------------------------------------- 週のランキング
  const ranking = {
    async top(board, week) {
      const s = await FS.getDocs(FS.query(col('rankings', `${week}_${board}`, 'rows'), FS.orderBy('score', 'desc'), FS.limit(100)));
      return s.docs.map((d) => { const x = d.data(); return { id: d.id, uid: d.id, name: x.name || '魔獣使い', title: x.title || '', score: x.score || 0 }; });
    },
    async submit(board, week, score, info = {}) {
      await FS.setDoc(docRef('rankings', `${week}_${board}`, 'rows', uid), { score: Math.max(0, Math.round(score)), name: str(info.name, 24), title: str(info.title, 24), t: FS.serverTimestamp() });
    },
  };

  // ---------------------------------------------------------------- 週末大会
  const tour = {
    async enter(wk, info = {}) {
      await FS.setDoc(docRef('tours', String(wk), 'entries', uid), { name: str(info.name, 24), title: str(info.title, 24), rate: Math.round(info.rate || 1500), lookJ: J(info.look || {}), teamJ: J(info.team || []), t: FS.serverTimestamp() });
    },
    async entries(wk) {
      const s = await FS.getDocs(FS.query(col('tours', String(wk), 'entries'), FS.orderBy('t', 'desc'), FS.limit(30)));
      return s.docs.map((d) => { const x = d.data(); return { uid: d.id, name: x.name, title: x.title || '', rate: x.rate || 1500, look: P(x.lookJ, {}), team: P(x.teamJ, []) }; }).filter((e) => Array.isArray(e.team) && e.team.length);
    },
  };

  // ---------------------------------------------------------------- 取引所
  const market = {
    /** 並んでいる出品（期限内・残りあり）→ [{ rid, item, mon, n, price, at, exp, by, uid }] */
    async list() {
      const s = await FS.getDocs(FS.query(col('market'), FS.where('exp', '>', now()), FS.orderBy('exp'), FS.limit(200)));
      return s.docs.map((d) => { const x = d.data(); return { rid: d.id, uid: x.uid, item: x.item || null, mon: P(x.monJ), n: x.n || 0, price: x.price, at: x.at, exp: x.exp, by: x.by || {} }; }).filter((l) => l.n > 0);
    },
    /** 出品する → 出品の番号 */
    async post(l) {
      const r = await FS.addDoc(col('market'), { uid, item: l.item || null, monJ: l.mon ? J(l.mon) : null, n: Math.round(l.n), price: Math.round(l.price), at: l.at, exp: l.exp, by: { name: str(l.by?.name, 24), title: str(l.by?.title, 24) }, created: FS.serverTimestamp() });
      return r.id;
    },
    /** 買う（同じ2秒に押した人どうしは抽選）→ { ok, n, lottery } */
    async buy(rid, k, who = {}) {
      k = Math.max(1, Math.min(10, Math.round(k)));
      const L = docRef('market', rid), R = docRef('market', rid, 'requests', uid);
      await FS.setDoc(R, { k, name: str(who.name, 24), at: FS.serverTimestamp() });
      await sleep(2300);
      let order = [];
      try {
        const rs = await FS.getDocs(col('market', rid, 'requests'));
        const all = rs.docs.map((d) => ({ uid: d.id, k: d.data().k || 1, at: tms(d.data().at) })).filter((r) => r.at && now() - r.at < 20000).sort((a, b) => a.at - b.at);
        // 2秒ごとの組に分けて、自分の組の中だけで順番を決める（どの画面でも同じ順になる）
        let start = -1, grp = [];
        for (const r of all) { if (start < 0 || r.at > start + 2000) { if (grp.some((x) => x.uid === uid)) break; start = r.at; grp = []; } grp.push(r); }
        order = grp.sort((a, b) => hash(rid + a.uid) - hash(rid + b.uid));
      } catch (e) { order = [{ uid, k }]; }
      const pos = Math.max(0, order.findIndex((r) => r.uid === uid));
      let ahead = 0;
      for (let i = 0; i < pos; i++) ahead += order[i].k;
      const cur = await FS.getDoc(L);
      const avail = cur.exists() ? cur.data().n || 0 : 0;
      if (ahead >= avail) { FS.deleteDoc(R).catch(() => {}); return { ok: false, lottery: order.length > 1 && avail > 0 }; }
      if (pos > 0) await sleep(500 * pos);     // 先の順番の人が買うのを待つ
      let got = 0, seller = null, price = 0, label = '';
      try {
        await FS.runTransaction(fs, async (tx) => {
          const s = await tx.get(L);
          got = 0;
          if (!s.exists()) return;
          const d = s.data();
          if (d.uid === uid) return;
          got = Math.min(k, d.n || 0);
          if (got <= 0) return;
          seller = d.uid; price = d.price; label = d.item || (P(d.monJ) || {}).species || '';
          tx.update(L, { n: d.n - got });
        });
      } finally { FS.deleteDoc(R).catch(() => {}); }
      if (got <= 0) return { ok: false };
      await FS.addDoc(col('sales', seller, 'items'), { rid, n: got, price, buyer: str(who.name, 24), buyerUid: uid, name: str(label, 40), t: FS.serverTimestamp() }).catch(warn('sale'));
      return { ok: true, n: got };
    },
    /** 自分の出品をAIの買い手が買った分を減らす → { n: 本当に減らせた数 } */
    async take(rid, k) {
      let got = 0;
      await FS.runTransaction(fs, async (tx) => {
        const s = await tx.get(docRef('market', rid));
        got = 0;
        if (!s.exists()) return;
        got = Math.min(k, s.data().n || 0);
        if (got > 0) tx.update(s.ref, { n: s.data().n - got });
      });
      return { n: got };
    },
    /** 取り下げ・期限切れ → { n: 残っていた数 } */
    async cancel(rid) {
      let left = 0;
      await FS.runTransaction(fs, async (tx) => {
        const s = await tx.get(docRef('market', rid));
        left = 0;
        if (!s.exists()) return;
        left = s.data().n || 0;
        if (left > 0) tx.update(s.ref, { n: 0 });
      });
      FS.deleteDoc(docRef('market', rid)).catch(() => {});
      return { n: left };
    },
    /** ほかのプレイヤーが買った分の売上を受け取る → [{ rid, n, price, buyer, name }] */
    async collect() {
      const s = await FS.getDocs(col('sales', uid, 'items'));
      const out = [];
      for (const d of s.docs) { const x = d.data(); out.push({ rid: x.rid, n: x.n || 0, price: x.price || 0, buyer: x.buyer || '', name: x.name || '' }); FS.deleteDoc(d.ref).catch(() => {}); }
      // 売り切れた自分の出品のそうじ
      FS.getDocs(FS.query(col('market'), FS.where('uid', '==', uid), FS.limit(40)))
        .then((m) => m.forEach((d) => { if ((d.data().n || 0) <= 0) FS.deleteDoc(d.ref).catch(() => {}); })).catch(() => {});
      return out;
    },
  };

  // ---------------------------------------------------------------- 魔獣使いどうしの交換
  // 申し出を出す人は、出す魔獣（道具）を先に預ける（自分のセーブから出しておく）。
  // 応じた人がおたがいの中身を受けとる：応じた人はその場で、出した人は受け取り箱（tradeInbox）から。
  function tradeDesk() {
    return {
      online: true,
      /** ほかの人の申し出 → [{ id, rid, remote, who, give, want }] */
      async offers() {
        const s = await FS.getDocs(FS.query(col('tradeOffers'), FS.where('state', '==', 'open'), FS.limit(30)));
        return s.docs.filter((d) => d.data().uid !== uid).map((d) => { const x = d.data(); return { id: 'p_' + d.id, rid: d.id, remote: true, who: { name: x.name || '魔獣使い', title: x.title || '' }, give: P(x.giveJ, {}), want: P(x.wantJ, {}) }; })
          .filter((o) => (o.give.mon || o.give.item) && (o.want.mon || o.want.item));
      },
      /** 申し出を出す（give は預けた中身）→ { ok, id } */
      async post({ give, want, who = {} }) {
        const r = await FS.addDoc(col('tradeOffers'), { uid, name: str(who.name, 24), title: str(who.title, 24), giveJ: J(give), wantJ: J(want), state: 'open', t: FS.serverTimestamp() });
        return { ok: true, id: r.id };
      },
      /** 申し出に応じる（payload.give＝自分が出す中身）→ { ok, got } */
      async accept(id, payload = {}) {
        const rid = String(id).replace(/^p_/, '');
        let offer = null;
        await FS.runTransaction(fs, async (tx) => {
          const s = await tx.get(docRef('tradeOffers', rid));
          offer = null;
          if (!s.exists() || s.data().state !== 'open' || s.data().uid === uid) return;
          offer = s.data();
          tx.update(s.ref, { state: 'taken', taker: uid, takerName: str(payload.name, 24) });
        });
        if (!offer) return { ok: false, reason: 'ひと足ちがいで、ほかの人と交換された' };
        await FS.addDoc(col('tradeInbox', offer.uid, 'items'), { from: uid, fromName: str(payload.name, 24), rid, gotJ: J(payload.give), t: FS.serverTimestamp() });
        return { ok: true, got: P(offer.giveJ, {}) };
      },
      /** 自分の申し出を取り下げる → { ok }（もう成立していたら ok:false） */
      async cancel(rid) {
        let ok = false;
        await FS.runTransaction(fs, async (tx) => {
          const s = await tx.get(docRef('tradeOffers', rid));
          ok = false;
          if (!s.exists() || s.data().uid !== uid || s.data().state !== 'open') return;
          ok = true;
          tx.update(s.ref, { state: 'closed' });
        });
        if (ok) FS.deleteDoc(docRef('tradeOffers', rid)).catch(() => {});
        return { ok };
      },
      /** 自分の申し出に応じてくれた人から届いた中身 → [{ rid, fromName, got }] */
      async inbox() {
        const s = await FS.getDocs(col('tradeInbox', uid, 'items'));
        const out = [];
        for (const d of s.docs) {
          const x = d.data();
          out.push({ rid: x.rid, fromName: x.fromName || '魔獣使い', got: P(x.gotJ, {}) });
          FS.deleteDoc(d.ref).catch(() => {});
          FS.deleteDoc(docRef('tradeOffers', x.rid)).catch(() => {});
        }
        return out;
      },
      close() {},
    };
  }

  return {
    kind: 'firebase',
    online: true,                 // ログインできた（つながり具合は connected）
    get connected() { return connected; },
    uid,
    sid: uid,
    useAI: false,                 // 版7.4：街の AI の魔獣使い・AI のお知らせはやめた（いまはどこからも使わない）
    now,
    joinRoom(place, self) { return new FireRoom(place, self); },
    joinTown(self) { return new FireRoom('town', self); },
    tradeDesk,
    notices,
    pvp: { bus: (name) => bus('pvp.' + name) },
    multi: { online: true },
    market,
    ranking,
    tour,
  };
}
