// ガチャの機械の画面：1回／10連・確率表・カプセルが開く演出（虹は七色の光、伝説は金の光）・結果の一覧・スキップ
import { h, wait } from '../core/util.js';
import { audio } from '../core/audio.js';
import { DB, modelUrl } from '../game/data.js';
import { S, itemCount } from '../game/state.js';
import { pull, canPull, rarities, rarityOf, resName, resIcon, tierOf } from '../game/gacha.js';
import { monName } from '../game/monster.js';
import { portraits, appKey } from './portrait.js';
import { Viewer3D } from './viewer.js';

let current = null;
export function openGacha(world, onClose = () => {}) {
  if (current) current.close();
  current = new GachaUI(world, onClose);
  return current;
}

const RAINBOW = 'linear-gradient(90deg,#ff5a5a,#ffb02e,#ffe94a,#5ad06a,#4ab8ff,#8a6aff,#ff6ad0)';
const colOf = (rid) => { const r = rarityOf(rid); return !r ? '#999' : r.color === 'rainbow' ? RAINBOW : r.color; };
const solidOf = (rid) => { const r = rarityOf(rid); return !r ? '#999' : r.color === 'rainbow' ? '#ff6ad0' : r.color; };
/** レアリティごとの中身の説明（確率表） */
const WHAT = {
  common: 'がらくた（交換機で少しのお金に両替できる）',
  rare: 'ちょっといいがらくた（交換機で両替できる）',
  mythic: '絆の星（凸+1）・金灯ランタン×3・ごちそうボール×3・元気の粉×3・特訓の道具×3 など',
  legend: '黄金のりんご・万能の霊薬・守りの護符・姿見の布。レア枠で絆の大星（凸+5・レジェンドの中の10%）',
  niji: 'ケルベルス（9%）・ヘッドレスホースマン（1%）',
  densetsu: 'キングドラゴン（0.1%）',
};

function speciesImg(id, app) {
  const img = h('img', { alt: '' });
  const sp = DB.species[id];
  const a = app || { hue: 0, pattern: 0, parts: {}, shiny: false, mutation: false, scale: 1 };
  portraits.get('g:' + id + ':' + appKey(a), modelUrl(id), { appearance: a, sp }).then((src) => { if (src) img.src = src; });
  return img;
}

class GachaUI {
  constructor(w, onClose) {
    this.w = w; this.onClose = onClose;
    this.root = h('div', { class: 'modal gacha' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root && !this.busy) this.close(); });
    document.body.appendChild(this.root);
    this.viewer = null;
    this.home();
  }

  close() {
    if (this.closed || this.busy) return;
    this.closed = true;
    audio.sfx('close');
    this.dropViewer();
    this.root.remove();
    current = null;
    this.onClose();
  }

  dropViewer() { if (this.viewer) { this.viewer.dispose(); this.viewer = null; } }

  win() {
    const again = this.root.childElementCount > 0;
    this.root.innerHTML = '';
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => this.close());
    this.money = h('span', { class: 'money', style: 'font-family:var(--font);font-size:.6em;margin-left:auto;margin-right:3.8em' }, S.money.toLocaleString());
    const w = h('div', { class: 'win parch gwin' + (again ? ' again' : '') }, h('h2', {}, 'ガチャの機械', this.money), close);
    this.root.appendChild(w);
    this.winEl = w;
    return w;
  }

  /** 機械の絵（CSS）：ドームの中のカプセル・6つの宝石・ハンドル・取り出し口 */
  machine() {
    const dome = h('div', { class: 'dome' });
    const cols = ['#5AA8F0', '#F2B530', '#E85A8A', '#7AD06A', '#B068E8', '#FF8A3A', '#4ED0C8'];
    const spots = [[12, 58], [36, 66], [60, 62], [24, 40], [50, 44], [72, 42], [8, 30], [40, 22], [64, 24], [84, 58], [30, 80], [56, 82]];
    spots.forEach(([x, y], i) => dome.appendChild(h('i', { style: `left:${x}%;top:${y}%;--c:${cols[i % cols.length]};--r:${(i * 47) % 360}deg` })));
    const gems = h('div', { class: 'gems' }, ...rarities().map((r) => h('b', { style: `--c:${solidOf(r.id)}` })));
    this.handle = h('div', { class: 'handle' });
    this.chute = h('div', { class: 'chute' });
    return h('div', { class: 'gmach' }, h('div', { class: 'star' }, '★'), dome, h('div', { class: 'bodyb' }, gems, this.handle, this.chute));
  }

  home() {
    this.dropViewer();
    const w = this.win();
    const body = h('div', { class: 'body' });
    w.appendChild(body);
    const side = h('div', { class: 'gside scroll' });
    body.append(this.machine(), side);
    const G = DB.gacha;
    side.appendChild(h('div', { class: 'kv' }, 'ハンドルを回すと、カプセルが1つ出てくる。カプセルの色がレアリティ。', h('b', {}, '虹と伝説'), 'のカプセルからは、ここでしか会えない魔獣が出る！'));
    const btns = h('div', { class: 'gbtns' });
    const mk = (label, sub, cls, n, ticket = false) => {
      const c = canPull(n, ticket);
      const b = h('button', { class: 'pill ' + cls + (c.ok ? '' : ' poor') }, label, h('small', {}, sub));
      b.addEventListener('click', () => this.go(n, ticket));
      return b;
    };
    btns.append(mk('1回 引く', `${G.price.toLocaleString()}G`, 'gold', 1), mk('10連 引く', `${G.price10.toLocaleString()}G・ミシック以上1つ確定`, 'red', 10));
    const tk = itemCount('gacha_ticket');
    if (tk > 0) btns.append(mk('ガチャ券で1回', `持っている券 ${tk}枚`, 'green', 1, true));
    if (tk >= 10) btns.append(mk('ガチャ券で10連', 'ミシック以上1つ確定', 'purple', 10, true));
    side.appendChild(btns);
    // 確率表
    const tbl = h('div', { class: 'grates' });
    for (const r of [...rarities()].reverse()) {
      const pct = r.rate * 100;
      tbl.append(h('span', { class: 'chip ' + r.id, style: `--c:${colOf(r.id)}` }, r.name), h('span', { class: 'rate' }, (pct < 1 ? pct.toFixed(1) : pct.toFixed(pct % 1 ? 1 : 0)) + '%'), h('span', { class: 'what' }, WHAT[r.id] || ''));
    }
    side.append(h('div', { class: 'sub', style: 'margin-top:.3em;font-weight:900;color:#5a3a14' }, '出る確率'), tbl);
    // これまでの記録
    const g = S.gacha || {};
    const logTxt = (g.log || []).slice(0, 6).map((l) => `${rarityOf(l.r)?.name || ''}：${l.id && DB.species[l.id] ? DB.species[l.id].name : (DB.items[l.id]?.name || l.id)}${l.n > 1 ? '×' + l.n : ''}`).join('　');
    side.appendChild(h('div', { class: 'glog' }, `これまで ${g.pulls || 0}回（使ったお金 ${(g.spent || 0).toLocaleString()}G）`, logTxt ? h('div', {}, '最近のいいもの：', logTxt) : ''));
    side.appendChild(h('div', { class: 'glog' }, '※ がらくたは、となりの交換機で両替できます。がらくた10こでガチャ券1枚とも交換できます。'));
  }

  async go(n, ticket) {
    if (this.busy) return;
    const c = canPull(n, ticket);
    if (!c.ok) { audio.sfx('error'); this.w.hud.toast(ticket ? 'ガチャ券が足りない' : 'お金が足りない', 1.8); return; }
    const list = pull(n, ticket);
    if (!list) return;
    this.busy = true;
    audio.sfx('coin');
    if (this.money) this.money.textContent = S.money.toLocaleString();
    // ハンドルを回す（街の機械のハンドルもいっしょに回る）
    this.handle && this.handle.classList.add('turn');
    this.w.turnGachaHandle && this.w.turnGachaHandle();
    audio.sfx('ratchet');
    await wait(900);
    this.skipped = false;
    // いいものほどあとに出す（10連）
    const order = n > 1 ? [...list].sort((a, b) => a.tier - b.tier) : list;
    await this.play(order, n > 1);
    this.busy = false;
    this.results(list, n, ticket);
    this.w.refreshPartnerHud && this.w.refreshPartnerHud();
  }

  /** カプセルの演出を順番に */
  async play(list, multi) {
    const stage = h('div', { class: 'gstage' });
    const skip = h('button', { class: 'pill ghost sm skip' }, 'スキップ');
    skip.addEventListener('click', (e) => { e.stopPropagation(); this.skipped = true; audio.sfx('click'); if (this.tapRes) this.tapRes(); });
    const count = h('div', { class: 'count' });
    stage.append(skip, count);
    this.winEl.appendChild(stage);
    stage.addEventListener('pointerdown', () => { this.fast = true; if (this.tapRes) this.tapRes(); });
    this.fast = false;
    if (multi) {
      // 10連：10個のカプセルがいっぺんに転がり出て、順に開く。レジェンド以上だけ、あとで1つずつ大きく見せる
      const grid = h('div', { class: 'gcgrid' });
      stage.appendChild(grid);
      const cells = list.map((r, i) => {
        const c = h('div', { class: 'gcell ' + r.rarity, style: `--c:${colOf(r.rarity)};--s:${solidOf(r.rarity)};animation-delay:${(i * 0.07).toFixed(2)}s` }, h('div', { class: 'mini' }, h('i', { class: 't' }), h('i', { class: 'b' })));
        grid.appendChild(c);
        return c;
      });
      audio.sfx('capdrop');
      setTimeout(() => audio.sfx('capdrop', { pitch: 1.2 }), 280);
      await Promise.race([wait(1000), this.tap(0)]);
      for (let i = 0; i < list.length; i++) {
        if (this.skipped) break;
        const r = list[i], c = cells[i];
        c.classList.add('open');
        const icon = r.mon ? speciesImg(r.mon, r.monObj?.appearance) : (DB.items[r.item]?.icon || '？');
        c.appendChild(h('div', { class: 'cin' }, h('div', { class: 'ic' }, icon), h('div', { class: 'nm' }, resName(r) + (r.n > 1 ? '×' + r.n : ''))));
        if (!this.fast) { audio.sfx('capopen', { pitch: 1 + r.tier * 0.08 }); await Promise.race([wait(r.tier >= tierOf('mythic') ? 420 : 240), this.tap(0)]); }
      }
      if (!this.skipped) { if (this.fast) audio.sfx('capopen'); await Promise.race([wait(900), this.tap(0)]); }
      for (const r of list.filter((x) => x.tier >= tierOf('legend'))) {
        if (this.skipped) break;
        count.textContent = '';
        await this.capsule(stage, r, false);
      }
    } else {
      count.textContent = '';
      await this.capsule(stage, list[0], false);
    }
    this.dropViewer();
    stage.remove();
  }

  /** タップを待つ（ms たったら自動で進む。0 なら待ち続ける） */
  tap(ms) {
    if (this.tapRes) this.tapRes();      // 前の待ちは終わらせる（Promise.race で残った待ちが次のタップを横取りしないように）
    return new Promise((res) => {
      let done = false;
      const fin = () => { if (done) return; done = true; if (this.tapRes === fin) this.tapRes = null; res(); };
      this.tapRes = fin;
      if (ms) setTimeout(fin, ms);
    });
  }

  async capsule(stage, r, multi) {
    const keep = [...stage.children].slice(0, 2);   // スキップ・数
    for (const el of [...stage.children]) if (!keep.includes(el)) el.remove();
    this.dropViewer();
    const rid = r.rarity, big = r.tier >= tierOf('niji'), good = r.tier >= tierOf('mythic');
    const cap = h('div', { class: 'gcap ' + rid, style: `--c:${colOf(rid)}` }, h('div', { class: 't' }), h('div', { class: 'b' }), h('div', { class: 'band' }));
    stage.appendChild(cap);
    audio.sfx('capdrop', { pitch: 1 + r.tier * 0.06 });
    await wait(this.skipped ? 0 : 520);
    if (this.skipped) return;
    // いいカプセルほど長くゆれる
    cap.classList.add('shake');
    if (good) audio.sfx('shake');
    await Promise.race([wait(good ? (big ? 1400 : 900) : 380), this.tap(0)]);
    if (this.skipped) return;
    cap.classList.remove('shake'); cap.classList.add('open');
    audio.sfx('capopen', { pitch: 1 + r.tier * 0.08 });
    stage.appendChild(h('div', { class: 'gburst', style: `--c:${solidOf(rid)}` }));
    if (rid === 'niji') {
      stage.appendChild(h('div', { class: 'grays niji' }));
      stage.appendChild(h('div', { class: 'gword niji' }, '虹！'));
      audio.sfx('rainbow');
    } else if (rid === 'densetsu') {
      stage.appendChild(h('div', { class: 'gflash' }));
      stage.appendChild(h('div', { class: 'grays', style: '--c1:#ffd23a' }));
      stage.appendChild(h('div', { class: 'gword', style: '--c:#ffd23a' }, '伝説'));
      for (let k = 0; k < 26; k++) stage.appendChild(h('i', { class: 'gspark', style: `left:${Math.random() * 100}%;animation-delay:${(Math.random() * 1.6).toFixed(2)}s;--s:${(0.5 + Math.random()).toFixed(2)}` }));
      audio.sfx('legend');
    } else if (rid === 'legend') {
      stage.appendChild(h('div', { class: 'grays', style: '--c1:#f0a020' }));
      audio.sfx('success');
    } else if (rid === 'mythic') audio.sfx('levelup');
    await wait(rid === 'densetsu' ? 1500 : big ? 900 : 380);
    if (this.skipped) return;
    cap.remove();
    // 中身を見せる
    const card = h('div', { class: 'greveal ' + rid, style: `--c:${solidOf(rid)}` }, h('div', { class: 'rb', style: `background:${colOf(rid)}` }, rarityOf(rid)?.name || ''));
    if (r.mon) {
      const sp = DB.species[r.mon], m = r.monObj;
      const vw = h('div', { class: 'vw' });
      card.append(vw, sp.title ? h('div', { class: 'tt' }, sp.title) : '', h('div', { class: 'nm' }, sp.name), h('div', { class: 'sd' }, `Lv.${m ? m.stats.level : ''}　評価${m ? m.capture.grade : ''}${m && m.appearance.shiny ? '　✦色違い！' : ''}　ボックスに入りました`));
      if (r.isNew) card.appendChild(h('div', { class: 'new' }, 'NEW!'));
      stage.appendChild(card);
      this.viewer = new Viewer3D(vw);
      this.viewer.auto = true;
      this.viewer.yaw = 0.35;
      await this.viewer.show(modelUrl(r.mon), { appearance: m ? m.appearance : null, sp });
      if (this.viewer && this.viewer.dist) this.viewer.dist *= 0.7;     // 大きく見せる
      if (this.viewer && !this.skipped) { this.viewer.play(r.mon === 'keruberusu' ? 'howl' : r.mon === 'kingdragon' ? 'idle2' : 'joy'); this.viewer.flash(0xfff3b0); }
      audio.sfx('cry', { pitch: sp.cry || 1 });
    } else {
      const it = DB.items[r.item];
      card.append(h('div', { class: 'ic' }, it?.icon || '？'), h('div', { class: 'nm' }, `${resName(r)}${r.n > 1 ? ' ×' + r.n : ''}`), h('div', { class: 'sd' }, it?.desc || ''));
      if (r.isNew && good) card.appendChild(h('div', { class: 'new' }, 'NEW!'));
      stage.appendChild(card);
    }
    if (r.mon) {
      // 魔獣は指でまわして見られるので、「次へ」のボタンで進む
      const next = h('button', { class: 'pill gold gnext' }, '次へ');
      next.addEventListener('pointerdown', (e) => { e.stopPropagation(); audio.sfx('click'); if (this.tapRes) this.tapRes(); });
      card.appendChild(next);
    } else stage.appendChild(h('div', { class: 'gtap' }, multi && !good ? '' : 'タップで次へ'));
    await this.tap(multi && !good ? 900 : r.mon ? 0 : 2600);
  }

  /** 結果の一覧 */
  results(list, n, ticket) {
    const w = this.win();
    const body = h('div', { class: 'body', style: 'flex-direction:column;align-items:stretch' });
    w.appendChild(body);
    const best = list.reduce((a, r) => (r.tier > a.tier ? r : a), list[0]);
    body.appendChild(h('div', { class: 'kv', style: 'font-weight:900;color:#5a3a14' }, n > 1 ? `10連の結果（いちばんいいもの：${rarityOf(best.rarity)?.name}）` : '結果'));
    const grid = h('div', { class: 'ggrid' + (n > 1 ? '' : ' one') });
    for (const r of list) {
      const ic = r.mon ? speciesImg(r.mon, r.monObj?.appearance) : (DB.items[r.item]?.icon || '？');
      const c = h('div', { class: 'gcard ' + r.rarity, style: `--c:${solidOf(r.rarity)}` },
        h('span', { class: 'rr', style: `background:${colOf(r.rarity)}` }, rarityOf(r.rarity)?.name || ''),
        h('div', { class: 'ic' }, ic),
        h('div', { class: 'nm' }, (r.mon ? (r.monObj ? monName(r.monObj) : resName(r)) : resName(r)) + (r.n > 1 ? ' ×' + r.n : '')),
        r.isNew && r.tier >= tierOf('mythic') ? h('b', { class: 'newb' }, 'NEW') : '', r.guaranteed ? h('b', { class: 'gtd' }, '確定') : '');
      grid.appendChild(c);
    }
    body.appendChild(grid);
    const junk = list.filter((r) => DB.items[r.item]?.kind === 'junk').length;
    const mons = list.filter((r) => r.mon);
    if (mons.length) body.appendChild(h('div', { class: 'kv', style: 'color:#7c51c0;font-weight:900' }, `${mons.map((r) => DB.species[r.mon].name).join('・')}がボックスに入った！ メニューの「魔獣」で相棒にできます。`));
    if (junk) body.appendChild(h('div', { class: 'glog' }, `がらくた ${junk}こ → となりの交換機で両替できます。`));
    const row = h('div', { class: 'btnrow', style: 'justify-content:center;margin-top:auto;gap:.8em' });
    // 券で引いたあとは、券が足りるときだけ券で。足りなければお金の値段に切りかえる
    const again = (cnt, cls) => {
      const useT = !!ticket && canPull(cnt, true).ok;
      const label = (cnt === 1 ? 'もう1回' : 'もう10連') + (useT ? '（券）' : `（${(cnt === 1 ? DB.gacha.price : DB.gacha.price10).toLocaleString()}G）`);
      const b = h('button', { class: 'pill ' + cls + (canPull(cnt, useT).ok ? '' : ' poor') }, label);
      b.addEventListener('click', () => { this.home(); this.go(cnt, useT); });
      return b;
    };
    row.append(again(1, 'gold'), again(10, 'red'));
    const back = h('button', { class: 'pill ghost' }, 'もどる');
    back.addEventListener('click', () => { audio.sfx('click'); this.home(); });
    row.appendChild(back);
    body.appendChild(row);
  }
}
