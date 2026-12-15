// 大きな地図とひとっとび移動：行き先をえらぶ →「ここへ行く（約2秒）」。♡でよく行く所に登録
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { S, save } from '../game/state.js';

let current = null;

export function openMap(world, focus = null, onClose = () => {}) {
  if (current) current.close(true);
  current = new MapView(world, focus, onClose);
  return current;
}

class MapView {
  constructor(w, focus, onClose) {
    this.w = w; this.onClose = onClose;
    this.dests = w.mapDestinations();
    this.root = h('div', { class: 'modal' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root) this.close(); });
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => this.close());
    const win = h('div', { class: 'win parch mapwin' }, h('h2', {}, w.mapTitle ? w.mapTitle() : '地図'), close);
    const body = h('div', { class: 'body' });
    this.mapBox = h('div', { class: 'mapbox' });
    this.side = h('div', { class: 'mapside scroll' });
    body.append(this.mapBox, this.side);
    win.appendChild(body);
    this.root.appendChild(win);
    document.body.appendChild(this.root);
    this.drawMap();
    const goal = focus === 'goal' && w.goal ? w.goal : null;
    const first = goal ? null : (this.dests.find((d) => d.here) || null);
    this.select(first, goal);
    this.onKey = (e) => { if (e.code === 'Escape' || e.code === 'KeyM') { e.preventDefault(); this.close(); } };
    window.addEventListener('keydown', this.onKey);
  }

  /** 地図の絵（場面のミニマップの元絵）と、行き先のピン */
  drawMap() {
    const w = this.w, box = this.mapBox;
    box.innerHTML = '';
    const base = w.miniBase, size = w.miniSize || 256, s = w.miniScale || 1;
    const view = w.mapView ? w.mapView() : { cx: 0, cz: 0, half: size / 2 / s };
    this.view = view;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 640;
    const g = cv.getContext('2d');
    g.fillStyle = '#5e8e55'; g.fillRect(0, 0, 640, 640);
    if (base) {
      // 元絵の中の、表示したい範囲だけを切り出す
      const px = (x) => size / 2 + x * s;
      const sx = px(view.cx - view.half), sz = px(view.cz - view.half), sw = view.half * 2 * s;
      g.imageSmoothingEnabled = true;
      g.drawImage(base, sx, sz, sw, sw, 0, 0, 640, 640);
    }
    box.appendChild(cv);
    const toPct = (x, z) => [((x - (view.cx - view.half)) / (view.half * 2)) * 100, ((z - (view.cz - view.half)) / (view.half * 2)) * 100];
    this.toPct = toPct;
    // 自分（矢印は向いている方。地図は北が上）
    const p = w.player.pos;
    const [mx, my] = toPct(p.x, p.z);
    const deg = ((Math.PI - w.player.yaw) * 180) / Math.PI;
    box.appendChild(h('div', { class: 'mapme', style: `left:${mx}%;top:${my}%;--r:${deg.toFixed(1)}deg` }, h('em'), h('i'), h('span', {}, 'いま')));
    // 方位
    box.appendChild(h('div', { class: 'mapcompass', 'aria-hidden': 'true' }, h('span', { class: 'n' }, '北'), h('span', { class: 'e' }, '東'), h('span', { class: 's' }, '南'), h('span', { class: 'w' }, '西')));
    // 目的地
    if (w.goal) { const [gx, gy] = toPct(w.goal.pos.x, w.goal.pos.z); box.appendChild(h('div', { class: 'mapgoal', style: `left:${gx}%;top:${gy}%` }, h('span', {}, w.goal.label || '目的地'))); }
    // 行き先
    this.pins = new Map();
    for (const d of this.dests) {
      // pinX/pinZ：となりあう行き先のピンが重ならないよう、絵の上の位置だけずらす（着く場所は x/z のまま）
      const [x, y] = toPct(d.pinX ?? d.x, d.pinZ ?? d.z);
      const pin = h('button', { class: 'mappin' + (d.locked ? ' locked' : '') + (d.big ? ' big' : ''), style: `left:${x}%;top:${y}%;--c:${d.color || '#c9921e'}`, 'aria-label': d.name },
        h('i', {}, d.icon || ''), h('span', {}, d.short || d.name));
      pin.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('click'); this.select(d); });
      box.appendChild(pin);
      this.pins.set(d, pin);
    }
  }

  select(d, goal = null) {
    this.sel = d;
    for (const [k, pin] of this.pins) pin.classList.toggle('on', k === d);
    const side = this.side, w = this.w;
    side.innerHTML = '';
    // よく行く所
    const favs = this.dests.filter((x) => S.prefs.favs.includes(x.key));
    if (favs.length) {
      const row = h('div', { class: 'chips favrow' });
      for (const f of favs) { const b = h('button', { class: f === d ? 'on' : '' }, '♥ ' + (f.short || f.name)); b.addEventListener('click', () => { audio.sfx('click'); this.select(f); }); row.appendChild(b); }
      side.append(h('div', { class: 'mlabel' }, 'よく行く所'), row);
    }
    if (!d) {
      if (goal) side.append(h('div', { class: 'mlabel' }, '次にやること'), h('div', { class: 'mgoal' }, w.hud.questText || goal.label || ''));
      side.append(h('div', { class: 'mhelp' }, '地図の印をさわると、そこへひとっとびで行けます。'));
    } else {
      side.append(
        h('div', { class: 'mhead', style: `--c:${d.color || '#c9921e'}` }, h('i', {}, d.icon || ''), h('div', {}, h('b', {}, d.name), d.sub ? h('small', {}, d.sub) : '')),
        d.desc ? h('div', { class: 'mdesc' }, d.desc) : '');
      if (d.locked) side.append(h('div', { class: 'mlock' }, d.lockText || 'まだ行けない'));
      const row = h('div', { class: 'btnrow' });
      const go = h('button', { class: 'pill gold mgo' }, d.here ? 'いまここにいる' : `ここへ行く（約${w.travelSec || 2}秒）`);
      if (d.locked || d.here) go.disabled = true;
      go.addEventListener('click', () => { audio.sfx('select'); this.close(true); w.fastTravel(d); });
      const fav = h('button', { class: 'pill ghost mfav' + (S.prefs.favs.includes(d.key) ? ' on' : '') }, S.prefs.favs.includes(d.key) ? '♥ 登録ずみ' : '♡ よく行く所');
      if (d.locked) fav.disabled = true;
      fav.addEventListener('click', () => {
        audio.sfx('click');
        const f = S.prefs.favs;
        if (f.includes(d.key)) f.splice(f.indexOf(d.key), 1); else { f.push(d.key); if (f.length > 8) f.shift(); }
        save();
        this.select(d);
      });
      row.append(go, fav);
      side.appendChild(row);
    }
    // 世界の中なら「街へ帰る」
    if (w.canReturnTown && w.canReturnTown()) {
      const back = h('button', { class: 'pill green mback' }, '街へ帰る');
      back.addEventListener('click', () => { audio.sfx('select'); this.close(true); w.returnTown(); });
      side.append(h('div', { class: 'mlabel', style: 'margin-top:1em' }, 'どこからでも'), back, h('div', { class: 'mhelp' }, `${w.chantSec || 3}秒の光の詠唱のあと、${w.returnLabel ? w.returnLabel() : '街'}へ。`));
    }
  }

  close(silent = false) {
    if (this.closed) return;
    this.closed = true;
    if (!silent) audio.sfx('close');
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
    current = null;
    this.onClose();
  }
}
