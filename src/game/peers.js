// ほかのプレイヤーを場面に出す（街と8つの世界）。
//  ・部屋は net の joinRoom(場所, 自分)。場所は 'town'・'world1'〜'world8'。1部屋20人（いっぱいなら次の部屋）。
//  ・オンライン（ログイン中）はほかの端末の人、ひとり用は同じ端末のとなりのタブの人が見える。
//  ・TownCrowd（ai_tamer.js）はこれを広げて、街に AI の魔獣使いも歩かせる。AI は一覧（members）には入れない。
//  ・人数のボタンと一覧の画面は src/ui/people.js（WorldScene の openPeople）。
import { HumanActor, MonsterActor } from './actors.js';
import { createMonster } from './monster.js';
import { S, activeMon, dexCaughtCount } from './state.js';
import { DB, worldName } from './data.js';
import { net } from '../net/net.js';
import { dampAngle } from '../core/util.js';
import { audio } from '../core/audio.js';

export const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 部屋の場所の名前（'town' → 街、'world3' → サブラの砂海） */
export function placeName(place) {
  if (place === 'town') return '街';
  const m = /^world(\d)$/.exec(place || '');
  return m ? worldName(+m[1]) : '';
}

/** 自分の見せ方（名前・称号・見た目・相棒・図鑑の数） */
export function selfInfo() {
  const m = activeMon();
  return {
    name: S.player.name, title: S.player.title || (S.flags.bossDefeated ? '花冠を倒した者' : '見習い魔獣使い'),
    look: { hair: S.player.hair, hairColor: S.player.hairColor, clothColor: S.player.clothColor },
    partner: m ? { species: m.species, level: m.stats.level, scale: m.appearance.scale, shiny: m.appearance.shiny } : null,
    dex: dexCaughtCount(),
  };
}

export class PeerCrowd {
  constructor(w, place) {
    this.w = w;
    this.place = place;
    this.list = [];
    this.alive = true;
    this.pending = new Set();
  }

  async start() {
    const api = await net.init();
    if (!this.alive) return null;
    this.api = api;
    this.info = this.selfInfo();
    this.room = api.joinRoom ? api.joinRoom(this.place, this.info) : api.joinTown(this.info);
    this.room.onPeer((ev, p) => this.onPeer(ev, p));
    return api;
  }

  selfInfo() { return selfInfo(); }

  async spawnPerson(info, x, z) {
    const w = this.w;
    const a = await HumanActor.create('player', { hair: info.look.hair, colors: { cloth: info.look.clothColor, hair: info.look.hairColor } });
    if (!this.alive || !w.scene) { a.dispose(); return null; }
    a.walkSpeed = info.speed || 2.4;
    a.setPos(x, z, w);
    a.face(Math.random() * Math.PI * 2, true);
    a.addTo(w.scene);
    let partner = null;
    if (info.partner && info.withPartner !== false && DB.species[info.partner.species]) {
      const mon = createMonster(info.partner.species, { level: info.partner.level || 10, grade: 'A', kind: 'wild', shiny: !!info.partner.shiny, mutation: false });
      mon.appearance.scale = info.partner.scale || 1;
      partner = await MonsterActor.create(mon);
      if (!this.alive || !w.scene) { a.dispose(); partner.dispose(); return null; }
      partner.setPos(x + 1.2, z + 0.8, w);
      partner.addTo(w.scene);
    }
    const mark = w.fx.mark(() => (a.obj.visible && a.dist(w.player) < 15 ? a.headPos() : null), '', 'tamer' + (info.ai ? '' : ' peer'));
    mark.el.innerHTML = `<small>${esc(info.title)}</small>${esc(info.name)}`;
    return { actor: a, partner, mark };
  }

  async onPeer(ev, peer) {
    if (ev === 'join') {
      if (this.list.some((x) => x.id === peer.id) || this.pending.has(peer.id) || !peer.info || !peer.info.look) return;
      this.pending.add(peer.id);
      const st = peer.st || { x: 0, z: 30, yaw: 0 };
      const info = { ...peer.info, ai: false, withPartner: true };
      const res = await this.spawnPerson(info, st.x, st.z);
      this.pending.delete(peer.id);
      if (!res) return;
      const p = { id: peer.id, ai: false, name: info.name, title: info.title, info, ...res, target: { ...(peer.st || st) } };
      p.inter = this.w.addInteract({ x: st.x, z: st.z, r: 2.3, label: '話す', action: () => this.talk(p) });
      this.list.push(p);
      // 読みこむあいだに帰っていた
      if (!this.room || (this.room.peers && !this.room.peers.has(peer.id))) { this.removePerson(p); return; }
      const where = placeName(this.place);
      this.w.hud.toast(`${info.name}さんが${where}に来た${net.mode === 'firebase' ? '' : '（となりのタブ）'}`, 2);
    } else if (ev === 'move') {
      const p = this.list.find((x) => x.id === peer.id);
      if (!p) return;
      if (peer.st) p.target = { ...peer.st };
      if (peer.info && peer.info !== p.info && peer.info.name) {
        p.info = { ...peer.info, ai: false, withPartner: true };
        if (p.info.title !== p.title) { p.title = p.info.title; p.mark.el.innerHTML = `<small>${esc(p.title)}</small>${esc(p.name)}`; }
      }
    } else if (ev === 'leave') {
      const p = this.list.find((x) => x.id === peer.id);
      if (p) this.removePerson(p);
    }
  }

  removePerson(p) {
    const w = this.w;
    p.mark.remove();
    if (w.scene) { p.actor.removeFrom(w.scene); if (p.partner) p.partner.removeFrom(w.scene); }
    p.actor.dispose();
    if (p.partner) p.partner.dispose();
    if (w.interactables) w.interactables = w.interactables.filter((x) => x !== p.inter);
    this.list = this.list.filter((x) => x !== p);
  }

  async talk(p) {
    const w = this.w;
    p.actor.faceTo(w.player.pos.x, w.player.pos.z);
    p.actor.once('wave');
    audio.sfx('click');
    const pt = p.info && p.info.partner && DB.species[p.info.partner.species];
    await w.hud.talk([
      { who: `${p.title}　${p.name}`, text: `（${p.name}さんが手をふっている。${pt ? `相棒は${pt.name}（Lv.${p.info.partner.level}）。` : ''}）` },
      '（フレンド対戦は、闘技場の受付で合言葉を決めるとできます。交換は東の通りの交換機で）',
    ]);
  }

  followPeer(p, dt) {
    const t = p.target, a = p.actor;
    if (!t) return;
    const dx = t.x - a.pos.x, dz = t.z - a.pos.z, d = Math.hypot(dx, dz);
    if (d > 12) { a.setPos(t.x, t.z, this.w); a.face(t.yaw ?? a.yaw, true); return; }
    if (d > 0.15) {
      const v = Math.min(Math.max(t.spd || 0, d * 3), a.runSpeed);
      a.move(dx, dz, Math.min(v, d / Math.max(dt, 1e-3)), dt, this.w, { face: false });
      // 壁などで進めないときは、そのまま目的の場所へ（ほかの人の場所が正しい）
      if (a.speedNow < 0.05 && d > 1.5) a.setPos(t.x, t.z, this.w);
      a.yaw = dampAngle(a.yaw, t.yaw ?? a.yaw, 10, dt); a.targetYaw = a.yaw;
    } else { a.speedNow = 0; if (t.yaw != null) a.face(t.yaw); }
  }

  followPartner(p, dt) {
    const A = p.partner, H = p.actor;
    if (!A) return;
    const tx = H.pos.x - Math.sin(H.yaw) * 1.6 + Math.cos(H.yaw) * 0.8;
    const tz = H.pos.z - Math.cos(H.yaw) * 1.6 - Math.sin(H.yaw) * 0.8;
    const dx = tx - A.pos.x, dz = tz - A.pos.z, d = Math.hypot(dx, dz);
    if (d > 14) { A.setPos(tx, tz, this.w); return; }
    if (d > 0.5) A.move(dx, dz, Math.min(d > 3 ? A.runSpeed : Math.max(H.speedNow, A.walkSpeed * 0.8), d / Math.max(dt, 1e-3)), dt, this.w);
    else { A.speedNow = 0; if (H.speedNow < 0.1) A.face(H.yaw); }
  }

  update(dt) {
    const w = this.w, P = w.player;
    if (!P || !w.scene) return;
    for (const p of this.list) {
      if (p.ai) this.brain && this.brain(p, dt); else this.followPeer(p, dt);
      const far = p.actor.dist(P) > 75;
      p.actor.obj.visible = !far;
      p.actor.update(dt, w);
      if (p.partner) { this.followPartner(p, dt); p.partner.obj.visible = !far; p.partner.update(dt, w); }
      p.inter.x = p.actor.pos.x; p.inter.z = p.actor.pos.z;
    }
    if (this.room) this.room.publish({ x: +P.pos.x.toFixed(2), z: +P.pos.z.toFixed(2), yaw: +P.yaw.toFixed(2), spd: +P.speedNow.toFixed(2) });
    // 相棒・称号・図鑑が変わったら知らせる（5秒に1回だけ調べる）
    this._infoT = (this._infoT || 0) - dt;
    if (this._infoT <= 0 && this.room) {
      this._infoT = 5;
      const now = this.selfInfo();
      if (JSON.stringify(now) !== JSON.stringify(this.info)) { this.info = now; this.room.setInfo(now); }
    }
  }

  /** 人数のボタン：自分をふくめた人数（AI はふくめない） */
  count() { return 1 + this.list.filter((p) => !p.ai).length; }

  /** 一覧の画面：自分が先頭、あとは近い順 */
  members() {
    const P = this.w.player;
    const me = { ...this.selfInfo(), id: 'me', me: true, dist: 0 };
    const others = this.list.filter((p) => !p.ai).map((p) => ({ ...p.info, id: p.id, name: p.name, title: p.title, dist: P ? p.actor.dist(P) : 0, dx: P ? p.actor.pos.x - P.pos.x : 0, dz: P ? p.actor.pos.z - P.pos.z : 0 }));
    others.sort((a, b) => a.dist - b.dist);
    return [me, ...others];
  }

  /** 部屋のようす（一覧の画面の下の説明） */
  status() {
    const r = this.room;
    return { online: net.mode === 'firebase', place: this.place, n: r && r.n, error: r && r.error, dup: !!(r && r.dup), ready: !!r };
  }

  stop() {
    this.alive = false;
    if (this.room) { this.room.leave(); this.room = null; }
    for (const p of [...this.list]) this.removePerson(p);
  }
}
