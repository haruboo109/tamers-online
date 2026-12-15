// 賭けの画面（闘技場の観戦席・受付キーナ）：次の試合の倍率・賭ける・いまの試合を観戦する・記録
//   ゲーム内のお金だけ。現金・課金・外部との交換は一切なし
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { DB, ELEMENTS, modelUrl } from '../game/data.js';
import { S } from '../game/state.js';
import * as BT from '../game/bet.js';
import { portraits } from './portrait.js';

const G = (n) => `${Math.round(n).toLocaleString()}G`;
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function spImg(id) {
  const img = h('img', { alt: '' });
  portraits.get('s:' + id, modelUrl(id), { appearance: { hue: 0, pattern: 0, parts: {}, shiny: false, mutation: false, scale: 1 }, sp: DB.species[id] }).then((src) => { if (src) img.src = src; });
  return img;
}
const formDots = (w) => h('span', { class: 'bform', title: `直近5戦 ${w}勝${5 - w}敗` }, ...[0, 1, 2, 3, 4].map((i) => h('i', { class: i < w ? 'w' : '' })));

let current = null;
export function openBet(world, onClose = () => {}) {
  if (current) current.close();
  current = new BetUI(world, onClose);
  return current;
}

class BetUI {
  constructor(w, onClose) {
    this.w = w; this.onClose = onClose; this.side = null; this.amt = 0;
    this.root = h('div', { class: 'modal trade betm' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root) this.close(); });
    document.body.appendChild(this.root);
    const got = BT.settleBets();
    this.render();
    for (const e of got) this.w.hud.toast(e.win ? `賭けに当たった！ +${G(e.pay)}` : `賭けははずれ…（−${G(e.amt)}）`, 2.4);
    this.timer = setInterval(() => this.everySec(), 1000);
  }
  close() {
    if (this.closed) return;
    this.closed = true; clearInterval(this.timer);
    audio.sfx('close'); this.root.remove(); current = null; this.onClose();
  }
  everySec() {
    if (this.closed) return;
    const now = Date.now();
    for (const el of this.root.querySelectorAll('[data-until]')) el.textContent = mmss(+el.dataset.until - now);
    const n = BT.slotOf(now);
    if (n !== this.n || (this.cur && now >= this.cur.end && !this.curDone)) {
      const got = BT.settleBets();
      for (const e of got) { audio.sfx(e.win ? 'coin' : 'error'); this.w.hud.toast(e.win ? `賭けに当たった！ +${G(e.pay)}` : `賭けははずれ…（−${G(e.amt)}）`, 2.4); }
      if (!this.sheetOpen) this.render();
    }
  }

  render() {
    const now = Date.now();
    this.n = BT.slotOf(now);
    const cur = this.cur = BT.betMatch(this.n), next = BT.betMatch(this.n + 1);
    this.curDone = now >= cur.end;
    this.root.innerHTML = '';
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => this.close());
    const money = h('span', { class: 'money', style: 'font-family:var(--font);font-size:.6em;margin-left:auto;margin-right:3.8em' }, S.money.toLocaleString());
    const body = h('div', { class: 'body scroll tbody' });
    this.root.appendChild(h('div', { class: 'win parch twin betwin' }, h('h2', {}, '観戦席の賭け', h('span', { class: 'sub2' }, '係：キーナ'), money), close, body));
    body.appendChild(h('div', { class: 'bnote' }, '🎫 ゲームの中のお金（G）だけを使います。現金・課金・ほかの人との交換は一切ありません。'));
    const b = S.online.bet;
    if (BT.needRest()) body.appendChild(h('div', { class: 'brest' }, h('b', {}, '少し休みませんか？'), h('span', {}, '　負けが3回続きました。魔獣たちと散歩するのもおすすめです。')));
    // 次の試合
    const mine = (b.open || []).find((x) => x.n === next.n);
    body.appendChild(h('div', { class: 'mhead' }, '次の試合', h('span', { class: 'sub' }, '　開始まで ', h('b', { 'data-until': String(next.start) }, mmss(next.start - now)), '　（約3分ごと）')));
    body.appendChild(this.vs(next, mine, true));
    if (mine) body.appendChild(h('div', { class: 'bmine' }, `あなたの賭け：${mine.who}に ${G(mine.amt)}（${mine.odds}倍 → 当たれば ${G(Math.round(mine.amt * mine.odds))}）`));
    // いまの試合
    const myCur = (b.open || []).find((x) => x.n === cur.n) || (b.log || []).find((x) => x.n === cur.n);
    body.appendChild(h('div', { class: 'mhead' }, 'いまの試合', h('span', { class: 'sub' }, this.curDone ? '　決着' : '　試合中')));
    const watch = h('button', { class: 'pill gold' }, this.curDone ? '終わりました' : '観戦する');
    if (this.curDone || !this.w.watchBet) watch.disabled = true;
    watch.addEventListener('click', () => { audio.sfx('select'); const n = cur.n; this.close(); this.w.watchBet(n); });
    const watchNext = h('button', { class: 'pill ghost' }, '次の試合を観戦席で待つ');
    if (!this.w.watchBet) watchNext.disabled = true;
    watchNext.addEventListener('click', () => { audio.sfx('select'); const n = next.n; this.close(); this.w.watchBet(n); });
    const winName = cur.win === 'a' ? cur.a.name : cur.b.name;
    body.appendChild(h('div', { class: 'skill shoprow mrow bcur' },
      h('div', { class: 'grow' },
        h('div', { class: 'sn' }, `${cur.a.name}（${DB.species[cur.a.sp].name}） 対 ${cur.b.name}（${DB.species[cur.b.sp].name}）`),
        h('div', { class: 'sd' }, this.curDone ? `勝ったのは ${winName}！` : h('span', {}, '決着まで ', h('b', { 'data-until': String(cur.end) }, mmss(cur.end - now))), myCur ? `　あなたの賭け：${myCur.who} ${G(myCur.amt)}${myCur.win != null ? (myCur.win ? `→ 当たり ${G(myCur.pay)}` : '→ はずれ') : ''}` : '')),
      h('div', { class: 'mbtns' }, watch, watchNext)));
    // 記録
    body.appendChild(h('div', { class: 'mhead' }, '記録', h('span', { class: 'sub' }, `　今日の賭け ${G(b.spent || 0)} / ${G(BT.BET.day)}　・　1回の上限 ${G(Math.min(BT.BET.cap, Math.floor(S.money * BT.BET.pct)))}（持っているお金の10%か5,000Gの少ないほう）`)));
    const log = (b.log || []).slice(0, 6);
    if (!log.length) body.appendChild(h('div', { class: 'sd', style: 'padding:.3em .6em' }, 'まだ賭けたことはありません。'));
    for (const e of log) body.appendChild(h('div', { class: 'blog' + (e.win ? ' w' : '') }, `${e.win ? '当たり' : 'はずれ'}　${e.who}（対 ${e.vs}）に ${G(e.amt)}${e.win ? ` → ${G(e.pay)}（${e.odds}倍）` : ''}`));
    body.appendChild(h('div', { class: 'sd', style: 'margin-top:.6em' }, `倍率の決め方：レートの差から勝つ見込みを出し、属性の相性と直近5戦の調子で少し動かして「0.92÷見込み」（1.1〜10倍）。差の8%は場代です。`));
  }

  /** 対戦カード（2人の選手と倍率） */
  vs(M, mine, canBet) {
    const card = (F, side) => {
      const sp = DB.species[F.sp], el = ELEMENTS[sp.element];
      const btn = h('button', { class: 'pill ' + (side === 'a' ? 'gold' : 'red') }, `${F.odds}倍に賭ける`);
      if (!canBet || mine || Date.now() >= M.start) btn.disabled = true;
      btn.addEventListener('click', () => { audio.sfx('select'); this.sheet(M, side); });
      return h('div', { class: 'bcard' + (mine && mine.side === side ? ' picked' : ''), style: `--c:${el.color}` },
        h('div', { class: 'bpic' }, spImg(F.sp)),
        h('div', { class: 'bname' }, F.name, h('small', {}, F.title)),
        h('div', { class: 'bmon' }, h('span', { class: 'el', style: `background:${el.color}` }, el.name), ` ${sp.name} Lv.${F.level}`),
        h('div', { class: 'brate' }, `レート ${F.rate}`, formDots(F.form)),
        h('div', { class: 'bodds' }, '×', h('b', {}, F.odds.toFixed(2))),
        btn);
    };
    return h('div', { class: 'bvs' }, card(M.a, 'a'), h('div', { class: 'bvsmark' }, 'VS'), card(M.b, 'b'));
  }

  /** いくら賭けるか */
  sheet(M, side) {
    const F = M[side];
    const lim = BT.betLimit();
    if (lim < BT.BET.least) { audio.sfx('error'); this.w.hud.toast(BT.dayLeft() <= 0 ? '今日はもう賭けられません（1日20,000Gまで）' : 'お金が少ないので賭けられません', 2.4); return; }
    let amt = Math.min(lim, Math.max(BT.BET.least, Math.round(lim / 4 / 10) * 10));
    const pA = h('b', { class: 'mqn big' }), info = h('div', { class: 'mqsum' });
    const upd = () => { pA.textContent = G(amt); info.innerHTML = ''; info.append(h('div', {}, `当たれば `, h('b', {}, G(Math.round(amt * F.odds))), `（${F.odds}倍）　はずれたら −${G(amt)}`), h('div', { class: 'sd' }, `いま賭けられる上限 ${G(lim)}`)); };
    const sp = (d) => () => { amt = Math.max(BT.BET.least, Math.min(lim, amt + d)); audio.sfx('click'); upd(); };
    const set = (v) => () => { amt = Math.max(BT.BET.least, Math.min(lim, Math.round(v))); audio.sfx('click'); upd(); };
    upd();
    const box = h('div', { class: 'modal', style: 'z-index:18;background:rgba(0,0,0,.35)' });
    const done = () => { box.remove(); this.sheetOpen = false; };
    const bNo = h('button', { class: 'pill ghost' }, 'やめる');
    const bOk = h('button', { class: 'pill gold' }, '賭ける');
    bNo.addEventListener('click', () => { audio.sfx('close'); done(); });
    bOk.addEventListener('click', () => {
      const r = BT.placeBet(M.n, side, amt);
      if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason, 2.2); return; }
      done(); audio.sfx('coin');
      this.w.hud.toast(`${F.name}に ${G(amt)} 賭けた！（${r.odds}倍）`, 2.2);
      this.render();
    });
    box.appendChild(h('div', { class: 'parch popwin msheet' },
      h('h3', {}, `${F.name}（${DB.species[F.sp].name}）に賭ける`),
      h('div', { class: 'sd' }, `倍率 ${F.odds}倍・レート ${F.rate}・直近5戦 ${F.form}勝${5 - F.form}敗`),
      h('div', { class: 'mstep' }, h('span', { class: 'mlab' }, '金額'), h('button', { class: 'pill ghost sm', onclick: sp(-100) }, '－100'), h('button', { class: 'pill ghost sm', onclick: sp(-10) }, '－10'), pA, h('button', { class: 'pill ghost sm', onclick: sp(10) }, '＋10'), h('button', { class: 'pill ghost sm', onclick: sp(100) }, '＋100')),
      h('div', { class: 'mstep quick' }, h('button', { class: 'pill ghost sm', onclick: set(BT.BET.least) }, '最小'), h('button', { class: 'pill ghost sm', onclick: set(lim / 2) }, '半分'), h('button', { class: 'pill ghost sm', onclick: set(lim) }, '上限')),
      info,
      h('div', { class: 'sd' }, 'ゲームの中のお金だけ。払いもどしは試合のあと自動で受け取れます。'),
      h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.6em;gap:.5em' }, bNo, bOk)));
    this.sheetOpen = true;
    document.body.appendChild(box);
  }
}

// ---------------------------------------------------------------- 観戦中の体力の帯（画面の上）
export function showBetBars(M) {
  document.querySelectorAll('.betshow').forEach((e) => e.remove());
  const side = (F, k) => {
    const sp = DB.species[F.sp];
    const bar = h('i', { style: 'width:100%' });
    const el = h('div', { class: 'bside ' + k, style: `--c:${ELEMENTS[sp.element].color}` }, h('div', { class: 'bpic' }, spImg(F.sp)), h('div', { class: 'binfo' }, h('b', {}, `${F.name}・${sp.name}`), h('div', { class: 'bbar' }, bar)));
    return { el, bar };
  };
  const A = side(M.a, 'a'), B = side(M.b, 'b');
  const mine = (S.online.bet.open || []).find((x) => x.n === M.n);
  const midT = h('span', {}, 'VS');
  const root = h('div', { class: 'betshow' }, A.el, h('div', { class: 'bmid' }, midT, mine ? h('small', {}, `賭け：${mine.who}`) : ''), B.el);
  (document.getElementById('ui') || document.body).appendChild(root);
  return {
    set(hpA, hpB) { A.bar.style.width = `${Math.max(0, hpA) * 100}%`; B.bar.style.width = `${Math.max(0, hpB) * 100}%`; },
    mid(text) { midT.textContent = text; },
    remove() { root.remove(); },
  };
}
