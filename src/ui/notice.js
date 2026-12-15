// お知らせの帯（画面の上に3秒）と、メニューの「みんな」→「お知らせ」の一覧
import { h, wait } from '../core/util.js';
import { audio } from '../core/audio.js';
import { S } from '../game/state.js';
import { NOTICE_TYPES, onNotice } from '../game/notice.js';

/** 帯を出して、消えるまで待つ */
export async function showNoticeBar(n) {
  const T = NOTICE_TYPES[n.type] || { icon: '📣', scope: 'global' };
  const el = h('div', { class: 'noticebar' + (n.self ? ' self' : '') + (T.scope === 'room' ? ' room' : '') },
    h('span', { class: 'ni' }, T.icon || '📣'),
    h('span', { class: 'nt' }, n.text),
    h('span', { class: 'ns' }, T.scope === 'room' ? 'この街' : n.self ? 'あなた' : 'みんな'));
  el.addEventListener('pointerdown', (e) => { e.stopPropagation(); el.classList.add('out'); });
  document.body.appendChild(el);
  audio.sfx(n.self ? 'chime' : 'click', { vol: 0.5, pitch: n.self ? 1 : 1.3 });
  await wait(3200);
  el.classList.add('out');
  await wait(400);
  el.remove();
}

const ago = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'いま';
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  if (s < 86400) return `${Math.floor(s / 3600)}時間前`;
  return `${Math.floor(s / 86400)}日前`;
};

/** お知らせの一覧（最近100件）と、種類ごとの帯の設定 */
export function noticePanel(body) {
  const wrap = h('div', { class: 'scroll noticelist', style: 'flex:1' });
  const render = () => {
    wrap.innerHTML = '';
    const L = S.online.notices;
    if (!L.length) { wrap.appendChild(h('div', { class: 'empty' }, 'まだお知らせはありません。だれかが色ちがいを捕まえたり、ボスを仲間にしたりすると、ここに届きます。')); return; }
    for (const n of L) {
      const T = NOTICE_TYPES[n.type] || { icon: '📣', name: '' };
      wrap.appendChild(h('div', { class: 'nrow' + (n.self ? ' self' : '') }, h('span', { class: 'ni' }, T.icon), h('span', { class: 'nt' }, n.text), h('span', { class: 'na' }, ago(n.t))));
    }
  };
  render();
  const off = onNotice(() => { if (!wrap.isConnected) { off(); return; } render(); });
  // 種類ごとの帯の設定
  const sets = h('div', { class: 'nsets' }, h('div', { class: 'sub', style: 'margin-bottom:.3em' }, '帯を出すお知らせ（切っても一覧には残ります）'));
  for (const [k, T] of Object.entries(NOTICE_TYPES)) {
    const on = !S.online.noticeOff[k];
    const b = h('button', { class: 'nchip' + (on ? ' on' : '') }, `${T.icon} ${T.name}`);
    b.addEventListener('click', () => { audio.sfx('click'); if (S.online.noticeOff[k]) delete S.online.noticeOff[k]; else S.online.noticeOff[k] = true; b.classList.toggle('on', !S.online.noticeOff[k]); });
    sets.appendChild(b);
  }
  body.append(wrap, sets);
}
