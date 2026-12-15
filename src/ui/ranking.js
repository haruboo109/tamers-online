// ランキングの板（殿堂の掲示・メニューの「みんな」）：闘技場・図鑑・ボス貢献・凸、前の週の殿堂
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { S } from '../game/state.js';
import { BOARDS, BOARD_KEYS, board as loadBoard, myScore } from '../game/ranking.js';
import { weekIndex, nextWeekMs, leftText, gemOf } from '../game/online.js';
import { net } from '../net/net.js';

let current = null;
export function openRanking(world, onClose = () => {}, tab = 'arena') {
  if (current) current.close();
  current = new RankingUI(world, onClose, tab);
  return current;
}

/** 板の中身を body に描く（モーダルとメニューの両方で使う） */
export function rankingPanel(body, state = { tab: 'arena' }) {
  body.innerHTML = '';
  const tabs = h('div', { class: 'chips rtabs' });
  for (const k of [...BOARD_KEYS, 'hall']) {
    const label = k === 'hall' ? '🏛 殿堂（前の週）' : `${BOARDS[k].icon} ${BOARDS[k].name}`;
    const b = h('button', { class: state.tab === k ? 'on' : '' }, label);
    b.addEventListener('click', () => { if (state.tab === k) return; audio.sfx('click'); state.tab = k; rankingPanel(body, state); });
    tabs.appendChild(b);
  }
  body.appendChild(tabs);
  const view = h('div', { class: 'scroll rview' });
  body.appendChild(view);
  if (state.tab === 'hall') { hallView(view); return; }
  const B = BOARDS[state.tab];
  const mine = myScore(state.tab);
  view.appendChild(h('div', { class: 'rhead' },
    h('div', {}, h('b', {}, `${B.name}ランキング`), h('span', { class: 'sub' }, `　${net.api?.online ? 'オンライン（人が少ないうちは旅の魔獣使いもまざる）' : '旅の魔獣使い 約50人'}・締め切りまで ${leftText(nextWeekMs() - Date.now())}`)),
    h('div', { class: 'sd' }, B.desc),
    h('div', { class: 'sd' }, `ごほうび：${B.first ? `1位「${B.first}」・` : ''}10位まで「${B.top10}」${B.first ? '＋お金とガチャ券' : '＋お金'}`)));
  const list = h('div', { class: 'rlist' }, h('div', { class: 'empty' }, 'よみこみ中…'));
  view.appendChild(list);
  loadBoard(state.tab).then((r) => {
    list.innerHTML = '';
    if (!r.rows.length) { list.appendChild(h('div', { class: 'empty' }, 'まだだれも記録がありません')); return; }
    const top = r.rows.slice(0, 50);
    if (r.me && !top.includes(r.me)) top.push(r.me);
    for (const x of top) {
      const medal = x.rank === 1 ? '🥇' : x.rank === 2 ? '🥈' : x.rank === 3 ? '🥉' : '';
      const sc = state.tab === 'arena' ? h('span', { class: 'rgem', style: `--c:${gemOf(x.score).color}` }, `${gemOf(x.score).name} ${x.score}`) : h('span', { class: 'rsc' }, `${x.score.toLocaleString()}${B.unit}`);
      list.appendChild(h('div', { class: 'rrow' + (x.me ? ' me' : '') + (x.rank <= 3 ? ' top' : '') },
        h('span', { class: 'rk' }, medal || `${x.rank}`), h('span', { class: 'rn' }, x.name, x.title ? h('small', {}, x.title) : ''), sc));
    }
    if (!r.me) list.appendChild(h('div', { class: 'sd', style: 'margin-top:.5em' }, state.tab === 'arena' ? '（王者に勝つと開く「対戦のランク戦」で遊ぶと、ここにのります）' : state.tab === 'contrib' ? '（マルチボスやレイドに勝つと、評価点がたまります）' : state.tab === 'totsu' ? '（今週、凸をふやすとのります）' : ''));
  });
  void mine;
}

function hallView(view) {
  const H = S.online.hall || [];
  if (!H.length) { view.appendChild(h('div', { class: 'empty' }, `まだ締められた週がありません。毎週月曜の朝4時に、その週の順位が金の板に刻まれます。（いまは第${weekIndex() % 1000}週）`)); return; }
  for (const w of H) {
    const box = h('div', { class: 'hallweek' }, h('h4', {}, `${w.label}`));
    for (const k of BOARD_KEYS) {
      const b = w.boards[k];
      if (!b) continue;
      box.appendChild(h('div', { class: 'hallrow' }, h('b', {}, `${BOARDS[k].icon} ${BOARDS[k].name}`),
        h('span', { class: 'hallnames' }, b.top.map((t, i) => `${['🥇', '🥈', '🥉'][i]} ${t.name}（${t.score.toLocaleString()}）`).join('　')),
        h('span', { class: 'hallme' }, b.rank ? `あなた：${b.rank}位` : 'あなた：記録なし')));
    }
    if (w.titles?.length) box.appendChild(h('div', { class: 'sd' }, `もらった称号：${w.titles.join('・')}${w.money ? `　お金 +${w.money.toLocaleString()}G` : ''}${w.tickets ? `　ガチャ券 ×${w.tickets}` : ''}`));
    view.appendChild(box);
  }
}

class RankingUI {
  constructor(w, onClose, tab) {
    this.w = w; this.onClose = onClose;
    this.root = h('div', { class: 'modal' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root) this.close(); });
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => this.close());
    const body = h('div', { class: 'body rbody' });
    this.root.appendChild(h('div', { class: 'win parch rwin' }, h('h2', {}, '殿堂 — 週のランキング'), close, body));
    document.body.appendChild(this.root);
    rankingPanel(body, { tab });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    audio.sfx('close');
    this.root.remove();
    current = null;
    this.onClose();
  }
}
