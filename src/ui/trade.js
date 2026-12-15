// 交換機の画面：両替（いらない物をお金に）・交換（決まった交換）・魔獣使いと交換（AIの申し出／段階Gでほかのプレイヤー）
import { h, wait } from '../core/util.js';
import { audio } from '../core/audio.js';
import { DB, modelUrl } from '../game/data.js';
import { S, itemCount, save } from '../game/state.js';
import * as TR from '../game/trade.js';
import { monName } from '../game/monster.js';
import { portraits, appKey } from './portrait.js';
import { bigWord } from './hud.js';
import { net } from '../net/net.js';

let current = null;
export function openTrade(world, onClose = () => {}) {
  if (current) current.close();
  current = new TradeUI(world, onClose);
  return current;
}

const DEF_APP = { hue: 0, pattern: 0, parts: {}, shiny: false, mutation: false, scale: 1 };
function monImg(speciesId, app) {
  const img = h('img', { alt: '' });
  const a = app || DEF_APP;
  portraits.get('t:' + speciesId + ':' + appKey(a), modelUrl(speciesId), { appearance: a, sp: DB.species[speciesId] }).then((src) => { if (src) img.src = src; });
  return img;
}
/** 申し出の片がわの絵（魔獣は顔写真、道具は絵文字） */
function sideIcon(side) {
  if (side.mon) return h('div', { class: 'tic mon' }, monImg(side.mon, side.data && side.data.appearance));
  return h('div', { class: 'tic' }, DB.items[side.item]?.icon || '？');
}

class TradeUI {
  constructor(w, onClose) {
    this.w = w; this.onClose = onClose;
    this.tab = 'sell';
    this.root = h('div', { class: 'modal trade' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root && !this.busy) this.close(); });
    document.body.appendChild(this.root);
    this.render();
  }

  close() {
    if (this.closed || this.busy) return;
    this.closed = true;
    audio.sfx('close');
    this.root.remove();
    current = null;
    this.onClose();
  }

  render() {
    const again = this.root.childElementCount > 0;
    const keepScroll = this.bodyEl ? this.bodyEl.scrollTop : 0;
    this.root.innerHTML = '';
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => this.close());
    this.money = h('span', { class: 'money', style: 'font-family:var(--font);font-size:.6em;margin-left:auto;margin-right:3.8em' }, S.money.toLocaleString());
    const tabs = h('div', { class: 'tabs' });
    for (const [k, label] of [['sell', '両替'], ['fixed', '交換'], ['people', '魔獣使いと交換']]) {
      const b = h('button', { class: k === this.tab ? 'on' : '' }, label);
      b.addEventListener('click', () => { if (this.tab === k) return; audio.sfx('click'); this.tab = k; this.bodyEl = null; this.render(); });
      tabs.appendChild(b);
    }
    const body = h('div', { class: 'body scroll tbody' });
    const w = h('div', { class: 'win parch twin' + (again ? ' again' : '') }, h('h2', {}, '交換機', this.money), close, tabs, body);
    this.root.appendChild(w);
    this.winEl = w;
    if (this.tab === 'sell') this.sellTab(body);
    else if (this.tab === 'fixed') this.fixedTab(body);
    else this.peopleTab(body);
    if (this.bodyEl === undefined || this.bodyEl === null) body.scrollTop = 0; else body.scrollTop = keepScroll;
    this.bodyEl = body;
  }

  refreshMoney() { if (this.money) this.money.textContent = S.money.toLocaleString(); }

  /** 金貨が出てくる演出 */
  coins(n) {
    audio.sfx('coin');
    setTimeout(() => audio.sfx('coin', { pitch: 1.1 }), 120);
    const layer = h('div', { class: 'tcoins' });
    for (let i = 0; i < Math.min(14, 4 + n); i++) layer.appendChild(h('i', { style: `left:${42 + Math.random() * 16}%;animation-delay:${(i * 0.04).toFixed(2)}s;--dx:${(Math.random() * 2 - 1).toFixed(2)}` }));
    this.winEl.appendChild(layer);
    setTimeout(() => layer.remove(), 1200);
    if (this.w.coinSpin !== undefined) this.w.coinSpin = 1.6;
  }

  // ---------------------------------------------------------------- 両替
  sellTab(body) {
    const list = TR.sellable();
    const jn = TR.junkCount();
    const jMoney = list.filter((x) => DB.items[x.id].kind === 'junk').reduce((a, x) => a + x.n * x.unit, 0);
    const head = h('div', { class: 'thead' },
      h('div', { class: 'kv' }, 'いらない物をお金に替える。', h('b', {}, 'がらくた'), 'は決まった値段、ほかの道具は買った値段の4割で引きとる。'));
    if (jn > 0) {
      const all = h('button', { class: 'pill gold' }, `がらくた ${jn}こ をぜんぶ両替（${jMoney.toLocaleString()}G）`);
      all.addEventListener('click', () => {
        const r = TR.sellAllJunk();
        if (!r.n) return;
        save();
        this.coins(r.n);
        this.w.hud.toast(`がらくた ${r.n}こ → ${r.money.toLocaleString()}G`, 2);
        this.refreshMoney();
        this.render();
      });
      head.appendChild(h('div', { class: 'btnrow', style: 'margin:.3em 0' }, all));
    }
    body.appendChild(head);
    if (!list.length) { body.appendChild(h('div', { class: 'empty' }, '両替できる物を持っていない。ガチャのがらくたや、使わない道具をここでお金に替えられます。')); return; }
    for (const x of list) {
      const it = DB.items[x.id];
      const junk = it.kind === 'junk';
      const one = h('button', { class: 'pill green sm' }, '1こ');
      const allB = h('button', { class: 'pill gold sm' }, `ぜんぶ（${(x.unit * x.n).toLocaleString()}G）`);
      const doSell = async (n) => {
        if (!junk && n > 1) {
          const ok = await this.confirm(`${it.name} ×${n} を ${(x.unit * n).toLocaleString()}G で両替する？`, it.kind === 'lantern' || it.kind === 'train' || it.kind === 'tool' || it.kind === 'totsu' ? '両替した物はもどりません。' : '');
          if (!ok) return;
        }
        const g = TR.sell(x.id, n);
        if (!g) return;
        save();
        this.coins(n);
        this.w.hud.toast(`${it.name}${n > 1 ? ' ×' + n : ''} → ${g.toLocaleString()}G`, 1.6);
        this.refreshMoney();
        this.render();
      };
      one.addEventListener('click', () => doSell(1));
      allB.addEventListener('click', () => doSell(itemCount(x.id)));
      body.appendChild(h('div', { class: 'skill shoprow' },
        h('div', { style: 'font-size:1.8em;width:1.4em;text-align:center' }, it.icon),
        h('div', { class: 'grow' }, h('div', { class: 'sn' }, it.name, h('span', { class: 'sub' }, `　×${x.n}`), junk ? h('span', { class: 'tjunk' }, 'がらくた') : ''), h('div', { class: 'sd' }, it.desc || '')),
        h('span', { class: 'money' }, `${x.unit.toLocaleString()}G`), one, x.n > 1 ? allB : ''));
    }
    body.appendChild(h('div', { class: 'glog', style: 'margin-top:.4em' }, '※ 世界の鍵の品・ガチャ券・絆のかけらは両替できません。いらない魔獣は、ボックスの「まとめて操作」で絆のかけらにできます。'));
  }

  // ---------------------------------------------------------------- 決まった交換
  fixedTab(body) {
    body.appendChild(h('div', { class: 'kv thead' }, '決まった組み合わせで、いつでも交換できる。'));
    for (const t of TR.fixedTrades()) {
      const can = TR.canFixed(t);
      const giveEls = Object.entries(t.give).map(([id, n]) => {
        const have = TR.GROUP[id] ? TR.groupCount(id) : itemCount(id);
        const icon = id === 'junk' ? '🧺' : id === 'raidmat' ? '🐉' : DB.items[id]?.icon || '？';
        const name = id === 'junk' ? 'がらくた（どれでも）' : id === 'raidmat' ? 'レイドの素材（どれでも）' : DB.items[id]?.name || id;
        return h('div', { class: 'tside' }, h('div', { class: 'tic' }, icon), h('div', { class: 'tn' }, `${name} ×${n}`), h('div', { class: 'th' + (have >= n ? ' ok' : '') }, `持っている ${have}`));
      });
      const g = DB.items[t.get[0]];
      const getEl = h('div', { class: 'tside' }, h('div', { class: 'tic' }, g?.icon || '？'), h('div', { class: 'tn' }, `${g?.name || t.get[0]} ×${t.get[1]}`), h('div', { class: 'th' }, `持っている ${itemCount(t.get[0])}`));
      const b = h('button', { class: 'pill ' + (can ? 'gold' : 'ghost') }, '交換する');
      if (!can) b.disabled = true;
      b.addEventListener('click', () => {
        if (!TR.doFixed(t)) { audio.sfx('error'); return; }
        audio.sfx('success');
        bigWord(`${g.name}${t.get[1] > 1 ? '×' + t.get[1] : ''}！`);
        this.w.coinSpin = 1.6;
        this.render();
      });
      body.appendChild(h('div', { class: 'tcard' }, ...giveEls, h('div', { class: 'tarrow' }, '➜'), getEl, h('div', { class: 'tgo' }, h('div', { class: 'sd' }, t.text), b)));
    }
  }

  // ---------------------------------------------------------------- 魔獣使いと交換
  async peopleTab(body) {
    const online = net.mode === 'firebase';
    body.appendChild(h('div', { class: 'kv thead' }, online
      ? 'ほかの魔獣使いから届いた申し出。「交換する」を押して、相手も「はい」を押すと成立します。'
      : '街の魔獣使いからの申し出（毎日かわります）。ほかのプレイヤーとの交換は、オンラインにつながると、ここに届くようになります。'));
    const offers = [...TR.aiOffers()];
    this.desk = null;
    if (online) {
      try {
        const api = await net.init();
        const desk = api.tradeDesk?.() || null;
        this.desk = desk;
        if (desk) {
          // 受け取り箱：自分の申し出に応じてくれた人から届いた魔獣
          const got = await TR.collectInbox(desk).catch((e) => { console.warn(e); return []; });
          for (const x of got) this.w.hud.toast(`${x.fromName}さんが申し出に応じてくれた！ ${TR.sideText(x.got)}を受け取った`, 3);
          if (got.length) { audio.sfx('success'); this.w.refreshPartnerHud && this.w.refreshPartnerHud(); }
          this.mineSection(body, desk);
          offers.push(...(await desk.offers()));
        }
      } catch (e) { console.warn(e); }
    }
    for (const o of offers) {
      const c = TR.canAccept(o);
      const wantName = TR.sideText(o.want), giveName = TR.sideText(o.give);
      const wantHave = o.want.mon ? TR.givableMons(o.want.mon).length : itemCount(o.want.item);
      const caughtMark = o.give.mon && !S.dex[o.give.mon]?.caught ? h('b', { class: 'tnew' }, '図鑑にない！') : '';
      const b = h('button', { class: 'pill ' + (o.done ? 'ghost' : c.ok ? 'gold' : 'ghost') }, o.done ? '交換ずみ' : '交換する');
      if (!c.ok) b.disabled = true;
      b.addEventListener('click', () => this.doOffer(o));
      body.appendChild(h('div', { class: 'tcard offer' + (o.done ? ' done' : '') },
        h('div', { class: 'twho' }, h('div', { class: 'tname' }, o.who.name), h('div', { class: 'sub' }, o.who.title)),
        h('div', { class: 'tside' }, h('div', { class: 'tlab' }, 'ほしい'), sideIcon(o.want), h('div', { class: 'tn' }, wantName), h('div', { class: 'th' + (wantHave ? ' ok' : '') }, o.want.mon ? `出せる子 ${wantHave}体` : `持っている ${wantHave}`)),
        h('div', { class: 'tarrow' }, '⇄'),
        h('div', { class: 'tside' }, h('div', { class: 'tlab' }, 'もらえる'), sideIcon(o.give), h('div', { class: 'tn' }, giveName + (o.remote && o.give.level ? ` Lv.${o.give.level}` : '')), caughtMark),
        h('div', { class: 'tgo' }, b, !c.ok && !o.done ? h('div', { class: 'sd' }, c.reason) : '')));
    }
    body.appendChild(h('div', { class: 'glog', style: 'margin-top:.4em' }, '※ 相棒とお気に入り（♥）の魔獣は交換に出せません。街の魔獣使いと交換でもらった魔獣は、出した魔獣と同じレベルになります（ほかのプレイヤーの魔獣は、そのままのレベルで届きます）。'));
  }

  /** 自分の申し出（Firebase のとき）：出す・取り下げる */
  mineSection(body, desk) {
    const mine = S.trade.mine || [];
    const post = h('button', { class: 'pill gold' }, '申し出を出す');
    if (mine.length >= 3) post.disabled = true;
    post.addEventListener('click', () => this.newOffer(desk));
    body.appendChild(h('div', { class: 'kv thead', style: 'display:flex;align-items:center;gap:.6em' }, h('span', { style: 'flex:1' }, `あなたの申し出（${mine.length}/3）：出す魔獣は預かります。だれかが応じると、ほしい魔獣がここに届きます。`), post));
    for (const o of mine) {
      const b = h('button', { class: 'pill ghost' }, '取り下げ');
      b.addEventListener('click', async () => {
        if (this.busy) return;
        this.busy = true;
        const r = await TR.cancelOffer(desk, o.rid).catch((e) => { console.warn(e); return { ok: false, reason: 'つながらなかった' }; });
        this.busy = false;
        audio.sfx(r.ok ? 'click' : 'error');
        this.w.hud.toast(r.ok ? '取り下げた。預けた魔獣がもどった' : r.reason || '取り下げられなかった', 2.2);
        this.render();
      });
      body.appendChild(h('div', { class: 'tcard offer' },
        h('div', { class: 'twho' }, h('div', { class: 'tname' }, 'あなた'), h('div', { class: 'sub' }, '受付中')),
        h('div', { class: 'tside' }, h('div', { class: 'tlab' }, '出す'), sideIcon(o.give), h('div', { class: 'tn' }, TR.sideText(o.give) + (o.give.level ? ` Lv.${o.give.level}` : ''))),
        h('div', { class: 'tarrow' }, '⇄'),
        h('div', { class: 'tside' }, h('div', { class: 'tlab' }, 'ほしい'), sideIcon(o.want), h('div', { class: 'tn' }, TR.sideText(o.want))),
        h('div', { class: 'tgo' }, b)));
    }
  }

  /** 申し出を出す：出す魔獣 → ほしい魔獣の種類 → 確かめる */
  async newOffer(desk) {
    if (this.busy) return;
    const mons = TR.postableMons();
    if (!mons.length) { audio.sfx('error'); this.w.hud.toast('出せる魔獣がいない（相棒とお気に入りは出せません）', 2.2); return; }
    const mon = await this.pickFrom('出す魔獣をえらぶ', mons.map((m) => ({ key: m, icon: monImg(m.species, m.appearance), name: monName(m) + (m.appearance.shiny ? ' ✦' : ''), sub: `Lv.${m.stats.level}　評価${m.capture.grade}` })));
    if (!mon) return;
    const sps = TR.wantableSpecies().filter((id) => id !== mon.species);
    const want = await this.pickFrom('ほしい魔獣の種類をえらぶ（図鑑で見たことのある種類）', sps.map((id) => ({ key: id, name: `No.${DB.species[id].no}　${DB.species[id].name}`, sub: S.dex[id]?.caught ? '持っている' : 'まだいない' })));
    if (!want) return;
    const ok = await this.confirm(`この申し出を出す？\n\nあなたが出す：${monName(mon)} Lv.${mon.stats.level}\nほしい：${DB.species[want].name}`, '出す魔獣は、取り下げるまで預かります。');
    if (!ok) return;
    this.busy = true;
    const r = await TR.postOffer(desk, mon, { mon: want });
    this.busy = false;
    if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason || '出せなかった', 2.2); return; }
    audio.sfx('success');
    this.w.hud.toast('申し出を出した！ だれかが応じると、ここに届きます', 2.4);
    this.w.refreshPartnerHud && this.w.refreshPartnerHud();
    this.render();
  }

  /** 一覧からえらぶ（items：[{ key, icon?, name, sub }]）→ key か null */
  pickFrom(title, items) {
    return new Promise((res) => {
      const box = h('div', { class: 'modal', style: 'z-index:18;background:rgba(0,0,0,.35)' });
      const grid = h('div', { class: 'list', style: 'grid-template-columns:repeat(auto-fill,minmax(8em,1fr));max-height:18em;overflow:auto' });
      for (const it of items) {
        const c = h('div', { class: 'card' }, it.icon ? h('div', { class: 'ic' }, it.icon) : '', h('div', { class: 'nm' }, it.name), h('div', { class: 'sub' }, it.sub || ''));
        c.addEventListener('click', () => { audio.sfx('select'); box.remove(); res(it.key); });
        grid.appendChild(c);
      }
      const cancel = h('button', { class: 'pill ghost' }, 'やめる');
      cancel.addEventListener('click', () => { audio.sfx('close'); box.remove(); res(null); });
      box.appendChild(h('div', { class: 'parch popwin' }, h('h3', {}, title), grid, h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.8em' }, cancel)));
      document.body.appendChild(box);
    });
  }

  async doOffer(o) {
    if (this.busy) return;
    let mon = null;
    if (o.want.mon) {
      mon = await this.pickMon(o.want.mon, o);
      if (!mon) return;
    }
    const giveTxt = mon ? `${monName(mon)} Lv.${mon.stats.level}` : TR.sideText(o.want);
    const lv = o.remote ? o.give.level : mon && mon.stats.level;
    const ok = await this.confirm(`${o.who.name}と交換する？\n\nあなたが出す：${giveTxt}\nもらえる：${TR.sideText(o.give)}${o.give.mon && lv ? ` Lv.${lv}` : ''}`, mon ? '出した魔獣はもどってきません。' : '');
    if (!ok) return;
    this.busy = true;
    const r = o.remote ? await TR.acceptRemote(this.desk, o, mon) : TR.accept(o, mon);
    if (!r.ok) { this.busy = false; audio.sfx('error'); this.w.hud.toast(r.reason || '交換できなかった', 1.8); return; }
    await this.swapAnim(o, mon, r.got);
    this.busy = false;
    if (r.got.mon) {
      audio.sfx('success');
      bigWord(`${DB.species[r.got.mon.species].name}がやってきた！`);
      this.w.hud.toast('ボックスに入りました。メニューの「魔獣」で相棒にできます', 2.4);
    } else {
      audio.sfx('success');
      bigWord(`${TR.sideText({ item: r.got.item, n: r.got.n })}！`);
    }
    this.w.refreshPartnerHud && this.w.refreshPartnerHud();
    this.render();
  }

  /** 交換の演出：2つのカプセルが入れかわる */
  async swapAnim(o, mon, got) {
    const st = h('div', { class: 'tswap' });
    const left = h('div', { class: 'tcapsule l' }, mon ? monImg(mon.species, mon.appearance) : h('span', {}, DB.items[o.want.item]?.icon || '？'));
    const right = h('div', { class: 'tcapsule r' }, got.mon ? monImg(got.mon.species, got.mon.appearance) : h('span', {}, DB.items[got.item]?.icon || '？'));
    st.append(left, right, h('div', { class: 'tswapt' }, `${o.who.name}と交換中…`));
    this.winEl.appendChild(st);
    audio.sfx('warp');
    this.w.coinSpin = 2.5;
    await wait(1300);
    audio.sfx('chime');
    st.classList.add('end');
    await wait(500);
    st.remove();
  }

  /** 出す魔獣をえらぶ */
  pickMon(speciesId, o) {
    return new Promise((res) => {
      const mons = TR.givableMons(speciesId);
      const box = h('div', { class: 'modal', style: 'z-index:18;background:rgba(0,0,0,.35)' });
      const grid = h('div', { class: 'list', style: 'grid-template-columns:repeat(auto-fill,minmax(8em,1fr));max-height:18em;overflow:auto' });
      for (const m of mons) {
        const c = h('div', { class: 'card' }, h('div', { class: 'ic' }, monImg(m.species, m.appearance)), h('div', { class: 'nm' }, monName(m) + (m.appearance.shiny ? ' ✦' : '')), h('div', { class: 'sub' }, `Lv.${m.stats.level}　評価${m.capture.grade}${m.stats.totsu ? `　${m.stats.totsu}凸` : ''}`));
        c.addEventListener('click', () => { audio.sfx('select'); box.remove(); res(m); });
        grid.appendChild(c);
      }
      const cancel = h('button', { class: 'pill ghost' }, 'やめる');
      cancel.addEventListener('click', () => { audio.sfx('close'); box.remove(); res(null); });
      box.appendChild(h('div', { class: 'parch popwin' }, h('h3', {}, `${o.who.name}に出す${DB.species[speciesId].name}をえらぶ`), grid, h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.8em' }, cancel)));
      document.body.appendChild(box);
    });
  }

  confirm(msg, warn = '') {
    return new Promise((res) => {
      const box = h('div', { class: 'modal', style: 'z-index:18;background:rgba(0,0,0,.35)' },
        h('div', { class: 'parch', style: 'padding:1.2em 1.4em;max-width:28em;white-space:pre-wrap;line-height:1.7' }, msg, warn ? h('div', { style: 'color:#c13d4b;font-weight:900;margin-top:.4em' }, warn) : '',
          h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.8em' },
            h('button', { class: 'pill ghost', onclick: () => { audio.sfx('close'); box.remove(); res(false); } }, 'やめる'),
            h('button', { class: 'pill gold', onclick: () => { audio.sfx('select'); box.remove(); res(true); } }, 'はい'))));
      document.body.appendChild(box);
    });
  }
}
