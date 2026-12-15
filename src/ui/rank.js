// ランク戦の受付（キーナ）：いまのランク・ポイント・練習相手8人・門番
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { DB, ELEMENTS, modelUrl, charUrl } from '../game/data.js';
import { S } from '../game/state.js';
import { tierInfo, nextTier, needPoints, practiceOpponents, currentKeeper, myLevel } from '../game/rank.js';
import { portraits } from './portrait.js';

function speciesIcon(id) {
  const img = h('img', { alt: DB.species[id].name, title: DB.species[id].name });
  portraits.get('s:' + id, modelUrl(id), { appearance: { hue: 0, pattern: 0, parts: {}, shiny: false, mutation: false, scale: 1 }, sp: DB.species[id] }).then((src) => { if (src) img.src = src; });
  return h('span', { class: 'ricon', style: `--c:${ELEMENTS[DB.species[id].element].color}` }, img);
}
function faceImg(id, opts = {}) {
  const img = h('img', { alt: '' });
  portraits.get('face:' + id + (opts.key || ''), charUrl(id), { frame: 'face', size: 192, yaw: 0.25, ...opts }).then((src) => { if (src) img.src = src; });
  return img;
}
const rankBadge = (t) => h('span', { class: 'rbadge', style: `--c:${t.color}` }, t.name);

/** ランク戦の画面を開く。onPick(相手) で試合へ、onClose で閉じる */
export function openRank(w, { onPick, onClose = () => {} } = {}) {
  const root = h('div', { class: 'modal' });
  const close = () => { audio.sfx('close'); root.remove(); onClose(); };
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  const t = tierInfo(), nt = nextTier(), need = needPoints();
  const cbtn = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
  cbtn.addEventListener('click', close);
  const win = h('div', { class: 'win parch rankwin' }, h('h2', {}, 'ランク戦', h('span', { class: 'sub2' }, '受付：キーナ')), cbtn);
  // いまのランクとポイント
  const pts = Math.min(need, S.rank.pts);
  const head = h('div', { class: 'rankhead' },
    h('div', { class: 'rk' }, h('small', {}, 'いまのランク'), rankBadge(t)),
    nt ? h('div', { class: 'rp' }, h('div', { class: 'rpt' }, `${nt.name}ランクの昇格戦まで`, h('b', {}, ` ${S.rank.pts} / ${need}`), h('span', { class: 'sub' }, '　ポイント')),
      h('div', { class: 'rbar' }, h('i', { style: `width:${(pts / need * 100).toFixed(1)}%` })),
      h('div', { class: 'sub' }, '勝つと＋10〜30（相手が強いほど多い）・負けると−5。100で門番に挑める。'))
      : h('div', { class: 'rp' }, h('b', {}, 'あなたは闘技王！'), h('div', { class: 'sub' }, 'プレイヤー対戦のランク戦と週末大会が開きました。キーナの「対戦・大会」から挑めます。')),
    h('div', { class: 'rstat' }, h('small', {}, '戦績'), h('b', {}, `${S.rank.wins}勝 ${S.rank.losses}敗`)));
  const body = h('div', { class: 'rankbody' });
  // 門番
  const K = currentKeeper();
  if (K) {
    const st = !K.open ? K.tier.openText : !K.enough ? `あと${need - S.rank.pts}ポイントで挑める` : '挑戦できます！';
    const go = h('button', { class: 'pill ' + (K.ready ? 'red' : 'ghost') }, K.ready ? '昇格戦に挑む' : 'まだ挑めない');
    if (!K.ready) go.disabled = true;
    go.addEventListener('click', () => { audio.sfx('select'); root.remove(); onPick && onPick(K); });
    body.appendChild(h('div', { class: 'keeper' + (K.ready ? ' ready' : ''), style: `--c:${K.color}` },
      h('div', { class: 'kface' }, faceImg(K.model)),
      h('div', { class: 'kinfo' },
        h('div', { class: 'kt' }, rankBadge(K.tier), ` 昇格戦　門番`),
        h('div', { class: 'kn' }, K.full),
        h('div', { class: 'kteam' }, ...K.team.map(([id]) => speciesIcon(id)), h('span', { class: 'sub' }, `Lv.${K.lv}前後・3体`)),
        h('div', { class: 'kst' + (K.ready ? ' ok' : '') }, st),
        h('div', { class: 'sub' }, `昇格のごほうび：称号「${K.tier.title}」・${K.tier.badge}・${K.tier.reward}`)),
      h('div', { class: 'kgo' }, go)));
  }
  // 練習相手
  body.appendChild(h('div', { class: 'rlabel' }, `練習相手（${t.name}ランク）`, h('span', { class: 'sub' }, `　あなたのパーティの平均 Lv.${myLevel()}`)));
  const grid = h('div', { class: 'opps' });
  const Q = DB.ranks.practice.quirks;
  for (const o of practiceOpponents()) {
    const q = Q[o.quirk];
    const c = h('button', { class: 'opp' },
      h('div', { class: 'on' }, h('span', { class: 'qi', title: q.name }, q.icon), o.name, o.wins ? h('span', { class: 'ow' }, `${o.wins}勝`) : ''),
      h('div', { class: 'ot' }, o.title),
      h('div', { class: 'oteam' }, ...o.team.map(([id]) => speciesIcon(id))),
      h('div', { class: 'olv' }, `Lv.${o.lv}`, h('span', {}, `${o.team.length}体`)));
    c.addEventListener('click', () => { audio.sfx('select'); root.remove(); onPick && onPick(o); });
    grid.appendChild(c);
  }
  body.appendChild(grid);
  body.appendChild(h('div', { class: 'sub rnote' }, '試合の前と後に、闘技場の係の人が魔獣たちを元気にしてくれます。闘技場の魔獣は捕まえられません。左上の仲間の顔を押すと交代（5秒に1回）。'));
  win.append(head, h('div', { class: 'scroll', style: 'flex:1;min-height:0' }, body));
  root.appendChild(win);
  document.body.appendChild(root);
  audio.sfx('open');
  return root;
}
