// マルチボス・レイドの「募集の部屋」（段階G）
//   連絡の口は対戦と同じ bus（タブどうしは BroadcastChannel、オンラインは Firebase の pvp.bus）。
//   部屋を作った人（ホスト）が1.5秒ごとに部屋の様子を知らせる：
//     {t:'room', id, kind, boss, host, members:[{id,name,title,role,look,mon}], max, open, ends}
//   入りたい人は {t:'join', room, from, info} をくり返し送り、部屋の知らせに自分がのったら入れた合図。
//   ホストが出発すると {t:'go', room, members}。やめたら {t:'close', room}。抜けるときは {t:'leave', room, from}
import { bus, meId } from './pvp.js';
import { uid } from '../core/util.js';

const ROOM_TTL = 6000;     // この時間、知らせが来ない部屋は消えたものとする

export class Lobby {
  /** kind：'multi'（マルチボス）か 'raid'。boss：場面の名前（forge など）かレイドのボスの id */
  constructor(kind, boss) {
    this.kind = kind; this.boss = boss;
    this.me = meId();
    this.b = bus('coop.' + kind);
    this.list = new Map();          // ほかの人の部屋
    this.room = null;               // 自分が作った部屋（ホストのとき）
    this.joined = null;             // 入った部屋（ホストでないとき）
    this.handlers = new Set();
    this.iv = 0;
    this.off = this.b.on((m) => this.recv(m));
  }
  on(f) { this.handlers.add(f); return () => this.handlers.delete(f); }
  emit(ev, data) { for (const f of this.handlers) { try { f(ev, data); } catch (e) { console.error(e); } } }
  send(m) { this.b.send({ ...m, from: this.me }); }

  /** 入れる部屋（同じボス・あいている・まだ出発していない）。人数の多い順 */
  rooms() {
    const now = Date.now();
    return [...this.list.values()].filter((r) => now - r.seen < ROOM_TTL && r.boss === this.boss && r.open && r.members.length < r.max && r.host !== this.me)
      .sort((a, b) => b.members.length - a.members.length);
  }

  recv(m) {
    if (!m || m.from === this.me) return;
    if (m.t === 'room' && m.kind === this.kind) {
      this.list.set(m.id, { ...m, seen: Date.now() });
      if (this.joined && this.joined.id === m.id) {
        const inRoom = m.members.some((x) => x.id === this.me);
        if (inRoom && !this.joined.ok) { this.joined.ok = true; this.emit('joined', m); }
        this.joined.room = m;
        if (!inRoom && this.joined.ok) { this.joined = null; this.emit('kicked', m); }
        else this.emit('room', m);
      } else this.emit('list', this.rooms());
    } else if (m.t === 'join' && this.room && m.room === this.room.id) {
      const R = this.room;
      if (!R.open) return;
      if (!R.members.some((x) => x.id === m.from)) {
        if (R.members.length >= R.max) return;
        R.members.push({ ...m.info, id: m.from });
        this.emit('room', R);
      }
      this.announce();
    } else if (m.t === 'leave' && this.room && m.room === this.room.id) {
      const n = this.room.members.length;
      this.room.members = this.room.members.filter((x) => x.id !== m.from);
      if (this.room.members.length !== n) { this.emit('room', this.room); this.announce(); }
    } else if (m.t === 'go' && this.joined && m.room === this.joined.id) {
      const j = this.joined; this.joined = null;
      this.emit('go', { members: m.members, room: j.room, roomId: m.room, host: false });
    } else if (m.t === 'close') {
      this.list.delete(m.room);
      if (this.joined && this.joined.id === m.room) { this.joined = null; this.emit('closed', m); }
      else this.emit('list', this.rooms());
    }
  }

  /** 部屋を作る（me：自分の情報。sec 秒たったら出発の合図を出すのは画面の側） */
  host(me, { max = 4, sec = 30 } = {}) {
    this.leave();
    this.room = { t: 'room', id: uid('r'), kind: this.kind, boss: this.boss, host: this.me, members: [{ ...me, id: this.me }], max, open: true, ends: Date.now() + sec * 1000 };
    this.announce();
    clearInterval(this.iv);
    this.iv = setInterval(() => this.announce(), 1500);
    return this.room;
  }
  announce() { if (this.room) this.send({ ...this.room }); }
  /** ホストが出発する → 部屋の人の並び（自分が先頭） */
  start() {
    const R = this.room;
    if (!R) return null;
    R.open = false;
    clearInterval(this.iv);
    const members = R.members.slice();
    this.send({ t: 'go', room: R.id, members });
    this.send({ t: 'go', room: R.id, members });
    this.room = null;
    return members;
  }
  /** 部屋に入る（入れたら 'joined'、出発で 'go'） */
  join(roomId, me) {
    this.leave();
    this.joined = { id: roomId, ok: false, room: this.list.get(roomId) || null, n: 0 };
    clearInterval(this.iv);
    const knock = () => {
      if (!this.joined) { clearInterval(this.iv); return; }
      if (!this.joined.ok) {
        if (++this.joined.n > 10) { const id = this.joined.id; this.joined = null; clearInterval(this.iv); this.emit('closed', { room: id }); return; }
        this.send({ t: 'join', room: roomId, info: me });
      }
    };
    knock();
    this.iv = setInterval(knock, 1000);
  }
  /** 作った部屋をやめる・入った部屋から抜ける */
  leave() {
    clearInterval(this.iv);
    if (this.room) { this.send({ t: 'close', room: this.room.id }); this.room = null; }
    if (this.joined) { this.send({ t: 'leave', room: this.joined.id }); this.joined = null; }
  }
  close() { this.leave(); this.off && this.off(); this.handlers.clear(); setTimeout(() => this.b.close(), 800); }
}
