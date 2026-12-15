// 募集の部屋の画面（街の掲示板 → マルチボス）：役割を選んで「募集する」（30秒待って出発）・「自動マッチ」・「ひとりで行く」
//   ほかのタブ（オンラインならほかの人）が作った部屋も並ぶ。足りない分はAIの魔獣使いが入る
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { DB, ELEMENTS, modelUrl } from '../game/data.js';
import { activeMon } from '../game/state.js';
import { monName } from '../game/monster.js';
import { myCoopInfo } from '../game/coop.js';
import { Lobby } from '../net/coop.js';
import { net } from '../net/net.js';
import { portraits, appKey } from './portrait.js';

const WAIT = 30;

const monImg = (m) => {
  const img = h('img', { alt: '' });
  if (m && DB.species[m.species]) portraits.get('rc:' + m.species + ':' + appKey(m.app || m.appearance || {}), modelUrl(m.species), { appearance: m.app || m.appearance, sp: DB.species[m.species] }).then((src) => { if (src) img.src = src; });
  return img;
};

let current = null;
/**
 * cfg：{ kind:'multi'|'raid', boss, title, sub, roles:[[key,名前,説明]], max }
 * onGo({ role, members }) で出発（members は自分を含む部屋の人。自分には me:true）
 */
export function openRecruit(world, cfg, { onGo, onClose = () => {} } = {}) {
  if (current) current.close(true);
  current = new RecruitUI(world, cfg, onGo, onClose);
  return current;
}

class RecruitUI {
  constructor(w, cfg, onGo, onClose) {
    this.w = w; this.cfg = cfg; this.onGo = onGo; this.onClose = onClose;
    this.role = cfg.roles[0][0];
    this.lobby = new Lobby(cfg.kind, cfg.boss);
    this.state = 'pick';            // pick → hosting / joining
    this.lobby.on((ev, d) => this.onLobby(ev, d));
    this.root = h('div', { class: 'modal trade recm' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root && this.state === 'pick') this.close(); });
    document.body.appendChild(this.root);
    this.render();
    this.iv = setInterval(() => this.tick(), 500);
  }
  close(quiet = false) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.iv);
    this.lobby.close();
    if (!quiet) audio.sfx('close');
    this.root.remove(); current = null;
    if (!quiet) this.onClose();
  }
  me() { return myCoopInfo(this.role); }
  roleName(k) { return (this.cfg.roles.find((r) => r[0] === k) || [k, k])[1]; }

  onLobby(ev, d) {
    if (this.closed) return;
    if (ev === 'list' && this.state === 'pick') this.renderRooms();
    else if (ev === 'room') { this.room = d; this.renderWait(); if (this.state === 'hosting' && d.members.length > (this._n || 1)) audio.sfx('chime'); this._n = d.members.length; }
    else if (ev === 'joined') { audio.sfx('chime'); this.room = d; this.state = 'joining'; this.render(); }
    else if (ev === 'go') this.depart(d.members, d.roomId || (d.room && d.room.id) || null);
    else if (ev === 'closed' || ev === 'kicked') {
      if (this.state === 'joining' || this.state === 'knocking') {
        audio.sfx('error'); this.w.hud.toast(ev === 'kicked' ? '部屋に入れませんでした' : '部屋がなくなりました', 2);
        this.state = 'pick'; this.render();
        if (this.auto) this.startHost();
      }
    }
  }
  tick() {
    if (this.closed) return;
    if (this.state === 'pick') return;
    if (this.state === 'knocking' && Date.now() > this.knockEnd) { this.lobby.leave(); this.state = 'pick'; if (this.auto) this.startHost(); else this.render(); return; }
    if (this.state === 'hosting' && this.room) {
      const left = Math.max(0, Math.ceil((this.room.ends - Date.now()) / 1000));
      if (this.cdEl) this.cdEl.textContent = `出発まで ${left}秒`;
      if (left <= 0 || this.room.members.length >= this.room.max) this.go();
    }
  }

  render() {
    this.root.innerHTML = '';
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => { if (this.state === 'pick') this.close(); else this.cancel(); });
    const online = net.mode === 'firebase' && net.api && net.api.online;
    const body = h('div', { class: 'body scroll tbody' });
    this.root.appendChild(h('div', { class: 'win parch twin recwin' }, h('h2', {}, h('span', { class: 'rtitle' }, `募集：${this.cfg.title}`), h('span', { class: 'mnet' + (online ? ' on' : '') }, online ? 'オンライン' : 'タブどうし')), close, body));
    this.body = body;
    if (this.state === 'pick') this.renderPick(body);
    else this.renderWait();
  }

  renderPick(body) {
    body.appendChild(h('div', { class: 'sd', style: 'margin:.1em 0 .5em' }, this.cfg.sub));
    body.appendChild(h('div', { class: 'mhead' }, 'あなたの役割'));
    const grid = h('div', { class: 'rroles' });
    for (const [k, nm, desc] of this.cfg.roles) {
      const b = h('button', { class: 'rrole' + (k === this.role ? ' on' : '') }, h('b', {}, nm), h('small', {}, desc));
      b.addEventListener('click', () => { if (this.role === k) return; audio.sfx('click'); this.role = k; this.render(); });
      grid.appendChild(b);
    }
    body.appendChild(grid);
    const m = activeMon();
    body.appendChild(h('div', { class: 'mhead' }, '連れていく相棒'));
    body.appendChild(m ? h('div', { class: 'rmine', style: `--c:${ELEMENTS[DB.species[m.species].element].color}` }, monImg(m), h('div', {}, h('b', {}, monName(m)), h('small', {}, `Lv.${m.stats.level}・${ELEMENTS[DB.species[m.species].element].name}`))) : h('div', { class: 'sd' }, '相棒がいません'));
    const bHost = h('button', { class: 'pill gold big' }, `募集する（${WAIT}秒）`);
    const bAuto = h('button', { class: 'pill' }, '自動マッチ');
    const bSolo = h('button', { class: 'pill ghost' }, 'ひとりで行く（AIと）');
    bHost.addEventListener('click', () => { if (!m) return; audio.sfx('click'); this.auto = false; this.startHost(); });
    bAuto.addEventListener('click', () => { if (!m) return; audio.sfx('click'); this.autoMatch(); });
    bSolo.addEventListener('click', () => { if (!m) return; audio.sfx('click'); this.depart([{ ...this.me(), me: true }]); });
    body.appendChild(h('div', { class: 'btnrow', style: 'gap:.6em;flex-wrap:wrap;margin-top:.7em' }, bHost, bAuto, bSolo));
    body.appendChild(h('div', { class: 'mhead' }, '入れる部屋'));
    this.roomsEl = h('div', { class: 'rrooms' });
    body.appendChild(this.roomsEl);
    this.renderRooms();
    body.appendChild(h('div', { class: 'sd', style: 'margin-top:.6em' }, `仲間の魔獣使いは、名前・魔獣・役割をそのままに、あなたの画面ではAIが動かします。部屋は${this.cfg.max}人まで。同じパソコンで2つのタブ（2つ目は ?slot=2）を開くと、タブどうしで集まれます。`));
  }
  renderRooms() {
    if (!this.roomsEl) return;
    const list = this.lobby.rooms();
    this.roomsEl.innerHTML = '';
    if (!list.length) { this.roomsEl.appendChild(h('div', { class: 'sd' }, 'いま募集している部屋はありません（「募集する」で部屋を作れます）')); return; }
    for (const R of list) {
      const host = R.members[0] || {};
      const b = h('button', { class: 'pill gold' }, '入る');
      b.addEventListener('click', () => { audio.sfx('click'); this.auto = false; this.knock(R.id); });
      this.roomsEl.appendChild(h('div', { class: 'rroom' }, h('div', {}, h('b', {}, `${host.name || '？'}さんの部屋`), h('small', {}, `${R.members.length}/${R.max}人・${R.members.map((x) => this.roleName(x.role)).join('・')}`)), b));
    }
  }
  startHost() {
    this.room = this.lobby.host(this.me(), { max: this.cfg.max, sec: WAIT });
    this._n = 1;
    this.state = 'hosting';
    this.render();
  }
  knock(id) {
    this.lobby.join(id, this.me());
    this.state = 'knocking';
    this.knockEnd = Date.now() + 8000;
    this.render();
  }
  autoMatch() {
    this.auto = true;
    const list = this.lobby.rooms();
    if (list.length) { this.knock(list[0].id); return; }
    // まだ部屋の知らせが届いていないかもしれないので、少し待ってから自分で部屋を作る
    this.state = 'knocking'; this.knockEnd = Date.now() + 3200; this.render();
    const t0 = Date.now();
    const look = setInterval(() => {
      if (this.closed || this.state !== 'knocking' || this.lobby.joined) { clearInterval(look); return; }
      const l = this.lobby.rooms();
      if (l.length) { clearInterval(look); this.knock(l[0].id); }
      else if (Date.now() - t0 > 3000) { clearInterval(look); this.state = 'pick'; this.startHost(); }
    }, 400);
  }
  cancel() {
    audio.sfx('close');
    this.lobby.leave();
    this.state = 'pick'; this.auto = false;
    this.render();
  }
  go() {
    if (this.state !== 'hosting') return;
    const rid = this.room && this.room.id;
    const members = this.lobby.start();
    if (members) this.depart(members, rid);
  }
  depart(members, roomId = null) {
    if (this.closed) return;
    const ME = this.lobby.me;
    const list = members.map((x) => ({ ...x, me: x.me || x.id === ME }));
    const mine = list.find((x) => x.me);
    const role = mine ? mine.role : this.role;
    audio.sfx('warp');
    this.close(true);
    this.onGo && this.onGo({ role, members: list, room: roomId });
  }

  renderWait() {
    if (!this.body || this.state === 'pick') return;
    const body = this.body;
    body.innerHTML = '';
    const R = this.room;
    if (this.state === 'knocking') {
      body.appendChild(h('div', { class: 'pfind' }, h('div', { class: 'pspin' }), h('b', {}, this.auto ? '同じ相手をえらんだ人をさがしています…' : '部屋に入っています…')));
    } else {
      const host = this.state === 'hosting';
      body.appendChild(h('div', { class: 'pfind' }, h('div', { class: 'pspin' }), h('b', {}, host ? '仲間を待っています' : `${(R && R.members[0] && R.members[0].name) || ''}さんの部屋に入りました`), this.cdEl = h('div', { class: 'sd rcount' }, host ? `出発まで ${WAIT}秒` : '部屋を作った人の出発を待っています')));
      const mem = h('div', { class: 'rmems' });
      const n = R ? R.members.length : 1;
      const max = R ? R.max : this.cfg.max;
      // レイド（20人）は、あいている席をまとめて1つに
      const slots = max > 8 ? n + 1 : max;
      for (let i = 0; i < slots; i++) {
        const M = R && R.members[i];
        if (M) mem.appendChild(h('div', { class: 'rmem' + (M.id === this.lobby.me ? ' me' : '') }, monImg(M.mon), h('b', {}, M.name), h('small', {}, this.roleName(M.role)), h('i', {}, M.mon ? `${(DB.species[M.mon.species] || {}).name || ''} Lv.${M.mon.level}` : '')));
        else if (max > 8) { if (max - n > 0) mem.appendChild(h('div', { class: 'rmem empty' }, h('b', {}, `あき ${max - n}人`), h('small', {}, 'AIの魔獣使いが入ります'))); }
        else mem.appendChild(h('div', { class: 'rmem empty' }, h('b', {}, 'あき'), h('small', {}, 'AIの魔獣使いが入ります')));
      }
      body.appendChild(mem);
      body.appendChild(h('div', { class: 'sd' }, `${n}人あつまりました。足りない分はAIの魔獣使いが入ります。`));
    }
    const row = h('div', { class: 'btnrow', style: 'gap:.6em;margin-top:.6em' });
    if (this.state === 'hosting') {
      const bGo = h('button', { class: 'pill gold big' }, 'すぐに出発');
      bGo.addEventListener('click', () => this.go());
      row.appendChild(bGo);
    }
    const bCancel = h('button', { class: 'pill ghost' }, this.state === 'hosting' ? '募集をやめる' : 'やめる');
    bCancel.addEventListener('click', () => this.cancel());
    row.appendChild(bCancel);
    body.appendChild(row);
  }
}
