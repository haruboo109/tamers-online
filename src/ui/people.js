// この世界のプレイヤーの一覧（右上の人数のボタンから）。街と8つの世界で使う。
// 中身は場面の peerCrowd()（peers.js の PeerCrowd・ai_tamer.js の TownCrowd）の members()・status()。開いているあいだ1秒ごとに作り直す。
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { S } from '../game/state.js';
import { DB } from '../game/data.js';
import { placeName, esc } from '../game/peers.js';

const SKIN = '#f3d2b3';

/** 見た目の色で作る小さな顔（髪・服） */
function avatar(look = {}) {
  const hair = /^#[0-9a-f]{6}$/i.test(look.hairColor || '') ? look.hairColor : '#6B4226';
  const cloth = /^#[0-9a-f]{6}$/i.test(look.clothColor || '') ? look.clothColor : '#2F4F9A';
  const el = h('div', { class: 'pp-face' });
  el.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M6 40c1-9 6.5-13 14-13s13 4 14 13z" fill="${cloth}"/><circle cx="20" cy="17" r="9" fill="${SKIN}"/><path d="M10.6 16.5c0-6.2 4.2-9.6 9.4-9.6s9.4 3.4 9.4 9.6c-2.2-2.6-5.4-3.8-9.4-3.8s-7.2 1.2-9.4 3.8z" fill="${hair}"/><circle cx="16.6" cy="18.2" r="1.1" fill="#3a2a20"/><circle cx="23.4" cy="18.2" r="1.1" fill="#3a2a20"/></svg>`;
  return el;
}

function row(m) {
  const sp = m.partner && DB.species[m.partner.species];
  const right = h('div', { class: 'pp-right' },
    h('span', { class: 'pp-chip dex' }, `図鑑 ${m.dex != null ? m.dex : '?'}種`),
    m.me ? h('span', { class: 'pp-chip me' }, 'あなた') : h('span', { class: 'pp-chip far' }, m.dist < 8 ? 'すぐ近く' : `${Math.round(m.dist)}m先`));
  const main = h('div', { class: 'pp-main' },
    h('div', { class: 'pp-name' }, m.name || '？', m.me ? h('small', {}, '（あなた）') : ''),
    h('div', { class: 'pp-sub' }, h('i', { class: 'pp-medal' }), m.title || '', sp ? h('span', { class: 'pp-mon' }, `相棒 ${sp.name} Lv.${m.partner.level}`) : ''));
  return h('div', { class: 'pp-row' + (m.me ? ' me' : '') }, avatar(m.look), main, right);
}

export function openPeople(w, onClose) {
  const crowd = w.peerCrowd();
  const box = h('div', { class: 'modal people-modal' });
  const title = h('h3', {});
  const place = h('div', { class: 'pp-place' });
  const money = h('div', { class: 'pp-money' }, h('i', {}, 'G'), h('b', {}, ''));
  const close = h('button', { class: 'pp-close' }, '× 閉じる');
  const list = h('div', { class: 'scroll pp-list' });
  const note = h('div', { class: 'pp-note' });
  const icon = h('span', { class: 'pp-icon' });
  icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.6"/><path d="M1.8 20c.6-4.2 3.6-6.6 7.2-6.6s6.6 2.4 7.2 6.6z"/><circle cx="17" cy="9" r="2.9" opacity=".75"/><path d="M15.6 13.7c.5-.1 1-.2 1.4-.2 3 0 5.2 2 5.6 5.6h-4.4c-.4-2.2-1.3-4-2.6-5.4z" opacity=".75"/></svg>';
  const win = h('div', { class: 'night people-win' },
    h('div', { class: 'pp-head' }, icon, h('div', { class: 'pp-ttl' }, title, place), money, close),
    list, note);
  box.appendChild(win);

  let lastKey = '';
  const render = () => {
    if (!crowd) return;
    const ms = crowd.members();
    const st = crowd.status();
    const where = placeName(st.place);
    title.textContent = `${st.place === 'town' ? '街' : 'この世界'}のプレイヤー（${ms.length}人）`;
    place.textContent = st.online && st.n ? `${where}・${st.n}番の部屋` : where;
    money.lastChild.textContent = (S.money || 0).toLocaleString();
    // 一覧は中身が変わったときだけ作り直す（スクロールの位置をたもつ）
    const key = JSON.stringify(ms.map((m) => [m.id, m.name, m.title, m.dex, m.partner && m.partner.species, m.partner && m.partner.level, m.me ? 0 : Math.round(m.dist / 2)]));
    if (key !== lastKey) {
      lastKey = key;
      list.innerHTML = '';
      for (const m of ms) list.appendChild(row(m));
    }
    const msgs = [];
    if (!st.online) msgs.push('ログインしていないので、この端末のとなりのタブの人だけが見えます。タイトルの画面でログインすると、ほかの端末のプレイヤーも見えます。');
    else if (st.error) msgs.push('ほかのプレイヤーの場所を受け取れませんでした。しばらくしてから、この場所に入りなおしてください。');
    if (st.dup) msgs.push('同じプレイヤー名で、ほかの端末からも入っています。同じ名前どうしは、おたがいに見えません（ほかの端末では、べつの名前でログインしてください）。');
    if (ms.length <= 1 && !msgs.length) msgs.push('まだほかのプレイヤーはいないみたい。');
    note.innerHTML = msgs.map((s) => `<p>${esc(s)}</p>`).join('');
  };
  render();
  const iv = setInterval(() => { if (!w.scene) done(); else render(); }, 1000);

  let closed = false;
  function done() {
    if (closed) return;
    closed = true;
    clearInterval(iv);
    window.removeEventListener('keydown', onKey, true);
    audio.sfx('close');
    box.remove();
    onClose && onClose();
  }
  const onKey = (e) => { if (e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); done(); } };
  window.addEventListener('keydown', onKey, true);
  close.addEventListener('click', (e) => { e.stopPropagation(); done(); });
  box.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (e.target === box) done(); });
  document.body.appendChild(box);
  return box;
}
