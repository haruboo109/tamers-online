// 取引所の画面：買う（ほかの魔獣使い・AIの旅の商人の出品）／ペンネの品（いつもの品・めずらしい品）／出品する／自分の出品と売上箱
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { DB, modelUrl } from '../game/data.js';
import { S, itemCount } from '../game/state.js';
import * as MK from '../game/market.js';
import { monName } from '../game/monster.js';
import { leftText } from '../game/online.js';
import { portraits, appKey } from './portrait.js';
import { bigWord } from './hud.js';
import { net } from '../net/net.js';

let current = null;
export function openMarket(world, onClose = () => {}, tab = 'buy') {
  if (current) current.close();
  current = new MarketUI(world, onClose, tab);
  return current;
}

const FILTERS = [['all', 'すべて'], ['mat', '素材'], ['grow', 'えさ・育成'], ['lamp', 'ランタン・罠'], ['mon', '魔獣'], ['etc', 'その他']];
const CAT = (id) => {
  const k = DB.items[id]?.kind;
  if (k === 'material' || k === 'fuel') return 'mat';
  if (k === 'food' || k === 'train' || k === 'totsu') return 'grow';
  if (k === 'lantern' || k === 'trap' || k === 'lure') return 'lamp';
  return 'etc';
};
const G = (n) => `${Math.round(n).toLocaleString()}G`;

function monImg(mon) {
  const img = h('img', { alt: '' });
  portraits.get('mk:' + mon.species + ':' + appKey(mon.appearance), modelUrl(mon.species), { appearance: mon.appearance, sp: DB.species[mon.species] }).then((src) => { if (src) img.src = src; });
  return img;
}
function monTags(mon) {
  const t = [];
  if (mon.appearance?.shiny) t.push(h('b', { class: 'mtag shiny' }, '✦色ちがい'));
  else if (mon.appearance?.mutation) t.push(h('b', { class: 'mtag mut' }, '突然変異'));
  if (mon.stats?.rare) t.push(h('b', { class: 'mtag rare' }, `めずらしい技「${DB.skills[mon.stats.rare]?.name || ''}」`));
  if (mon.stats?.totsu) t.push(h('b', { class: 'mtag' }, `${mon.stats.totsu}凸`));
  return t;
}

class MarketUI {
  constructor(w, onClose, tab) {
    this.w = w; this.onClose = onClose;
    this.tab = tab; this.filter = 'all'; this.sellKind = 'item';
    this.root = h('div', { class: 'modal trade market' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root && !this.busy) this.close(); });
    document.body.appendChild(this.root);
    this.timer = setInterval(() => this.everySec(), 1000);
    this.tickT = 0;
    this.start();
  }

  async start() {
    await MK.tick();
    MK.forceRemote();
    const got = MK.collect();
    this.render();
    if (got > 0) { this.coins(8); this.w.hud.toast(`売上箱から ${G(got)} を受け取った！`, 2.6); this.refreshMoney(); }
  }

  close() {
    if (this.closed || this.busy) return;
    this.closed = true;
    clearInterval(this.timer);
    audio.sfx('close');
    this.root.remove();
    current = null;
    this.onClose();
  }

  /** 1秒ごと：「あと◯秒」の表示を進める。15秒ごとにAIの買い手を動かす */
  everySec() {
    if (this.closed) return;
    const now = Date.now();
    let reopen = false;
    for (const el of this.root.querySelectorAll('[data-until]')) {
      const left = +el.dataset.until - now;
      if (left <= 0) { reopen = true; continue; }
      el.textContent = el.dataset.fmt === 'long' ? leftText(left) : `あと${Math.ceil(left / 1000)}秒`;
    }
    if (reopen && !this.popup) this.render();
    if (++this.tickT >= 15) {
      this.tickT = 0;
      MK.tick().then((ev) => { if (ev && !this.popup && !this.closed) { this.render(); this.refreshMoney(); } });
    }
  }

  async render() {
    if (this.closed) return;
    const keep = this.bodyEl ? this.bodyEl.scrollTop : 0;
    const again = this.root.childElementCount > 0;
    this.root.innerHTML = '';
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => this.close());
    this.money = h('span', { class: 'money', style: 'font-family:var(--font);font-size:.6em;margin-left:auto;margin-right:3.8em' }, S.money.toLocaleString());
    const tabs = h('div', { class: 'tabs' });
    const M = S.online.market;
    const mineN = M.listings.length;
    for (const [k, label] of [['buy', '買う'], ['npc', 'ペンネの品'], ['sell', '出品する'], ['mine', `自分の出品${mineN ? `（${mineN}）` : ''}${M.box > 0 ? ' 💰' : ''}`]]) {
      const b = h('button', { class: k === this.tab ? 'on' : '' }, label);
      b.addEventListener('click', () => { if (this.tab === k) return; audio.sfx('click'); this.tab = k; this.bodyEl = null; this.render(); });
      tabs.appendChild(b);
    }
    const body = h('div', { class: 'body scroll tbody' });
    const online = net.mode === 'firebase';
    const w = h('div', { class: 'win parch twin mwin' + (again ? ' again' : '') }, h('h2', {}, '取引所', h('span', { class: 'mnet' + (online ? ' on' : '') }, online ? 'オンライン' : 'ひとり用'), this.money), close, tabs, body);
    this.root.appendChild(w);
    this.winEl = w;
    if (this.tab === 'buy') await this.buyTab(body);
    else if (this.tab === 'npc') this.npcTab(body);
    else if (this.tab === 'sell') this.sellTab(body);
    else this.mineTab(body);
    body.scrollTop = this.bodyEl === null || this.bodyEl === undefined ? 0 : keep;
    this.bodyEl = body;
  }

  refreshMoney() { if (this.money) this.money.textContent = S.money.toLocaleString(); }
  coins(n) {
    audio.sfx('coin');
    setTimeout(() => audio.sfx('coin', { pitch: 1.1 }), 120);
    const layer = h('div', { class: 'tcoins' });
    for (let i = 0; i < Math.min(14, 4 + n); i++) layer.appendChild(h('i', { style: `left:${42 + Math.random() * 16}%;animation-delay:${(i * 0.04).toFixed(2)}s;--dx:${(Math.random() * 2 - 1).toFixed(2)}` }));
    this.winEl?.appendChild(layer);
    setTimeout(() => layer.remove(), 1200);
  }

  // ---------------------------------------------------------------- 買う
  async buyTab(body) {
    const chips = h('div', { class: 'mchips' });
    for (const [k, label] of FILTERS) {
      const c = h('button', { class: 'nchip' + (this.filter === k ? ' on' : '') }, label);
      c.addEventListener('click', () => { audio.sfx('click'); this.filter = k; this.bodyEl = null; this.render(); });
      chips.appendChild(c);
    }
    body.appendChild(h('div', { class: 'thead' }, chips,
      h('div', { class: 'sd' }, '値段は出品した人が決めた固定価格。早いもの順です。出品から60秒は見るだけ、同じ2秒に何人も押したら抽選になります。')));
    const list = await MK.marketListings();
    if (this.closed || this.tab !== 'buy') return;
    const { items, mons } = MK.groupListings(list);
    const f = this.filter;
    const ord = { mat: 0, grow: 1, lamp: 2, etc: 3 };
    const its = items.filter((g) => f === 'all' || f === CAT(g.item)).sort((a, b) => ord[CAT(a.item)] - ord[CAT(b.item)] || a.min - b.min);
    const ms = f === 'all' || f === 'mon' ? mons : [];
    if (!its.length && !ms.length) { body.appendChild(h('div', { class: 'empty' }, 'いまは並んでいる品がない。少したつと、旅の商人が新しい品を出しにくるよ。')); return; }
    if (ms.length) {
      body.appendChild(h('div', { class: 'mhead' }, '魔獣'));
      for (const l of ms) body.appendChild(this.monRow(l));
    }
    if (its.length) {
      body.appendChild(h('div', { class: 'mhead' }, '道具・素材'));
      for (const g of its) body.appendChild(this.itemRow(g));
    }
  }

  itemRow(g) {
    const it = DB.items[g.item];
    const base = MK.basePrice(g.item);
    const rc = MK.recent(g.item, base);
    const sellers = [...new Set(g.list.map((l) => l.seller))];
    const right = h('div', { class: 'mbtns' });
    if (g.buyable > 0) {
      const one = h('button', { class: 'pill green sm' }, '1こ買う');
      one.addEventListener('click', () => this.buyOne(g));
      right.appendChild(one);
      if (g.buyable > 1) {
        const bulk = h('button', { class: 'pill gold sm' }, 'まとめ買い');
        bulk.addEventListener('click', () => this.buyBulk(g));
        right.appendChild(bulk);
      }
    } else right.appendChild(h('span', { class: 'mlock' }, '見るだけ ', h('span', { 'data-until': String(Date.now() + g.lockLeft) }, `あと${Math.ceil(g.lockLeft / 1000)}秒`)));
    const cheap = g.min < rc.avg * 0.85 ? h('b', { class: 'mdeal' }, 'お買い得') : '';
    return h('div', { class: 'skill shoprow mrow' },
      h('div', { class: 'mic' }, it.icon || '？'),
      h('div', { class: 'grow' },
        h('div', { class: 'sn' }, it.name, h('span', { class: 'sub' }, `　出品 ${g.units}こ`), cheap),
        h('div', { class: 'sd' }, `最近10件　平均 ${G(rc.avg)}／最安 ${G(rc.min)}　・　基準 ${G(base)}`),
        h('div', { class: 'sd mseller' }, `出品者：${sellers.slice(0, 2).join('・')}${sellers.length > 2 ? ` ほか${sellers.length - 2}人` : ''}`)),
      h('div', { class: 'mprice' }, h('small', {}, '1つ'), G(g.min)), right);
  }

  monRow(l) {
    const mon = l.mon;
    const now = Date.now();
    const lock = l.at + MK.M_RULES.lock - now;
    const b = h('button', { class: 'pill gold sm' }, '買う');
    b.addEventListener('click', () => this.buyMon(l));
    const right = lock > 0 ? h('span', { class: 'mlock' }, '見るだけ ', h('span', { 'data-until': String(l.at + MK.M_RULES.lock) }, `あと${Math.ceil(lock / 1000)}秒`)) : b;
    return h('div', { class: 'skill shoprow mrow' },
      h('div', { class: 'mic mon' }, monImg(mon)),
      h('div', { class: 'grow' },
        h('div', { class: 'sn' }, `${monName(mon)} Lv.${mon.stats.level}`, h('span', { class: 'sub' }, `　評価${mon.capture?.grade || 'B'}`), ...monTags(mon)),
        h('div', { class: 'sd' }, `基準 ${G(l.base)}　・　出品者：${l.seller}${l.sellerTitle ? `（${l.sellerTitle}）` : ''}`),
        S.dex[mon.species]?.caught ? '' : h('div', { class: 'sd', style: 'color:#2a9866;font-weight:900' }, '図鑑にまだいない種類！')),
      h('div', { class: 'mprice' }, G(l.price)), right);
  }

  async buyOne(g) {
    if (this.busy) return;
    const l = g.list.find((x) => Date.now() >= x.at + MK.M_RULES.lock);
    if (!l) return;
    const it = DB.items[g.item];
    if (S.money < l.price) { audio.sfx('error'); this.w.hud.toast('お金が足りない', 1.6); return; }
    const ok = await this.confirm(`${l.seller}から\n${it.name} ×1 を ${G(l.price)} で買う？`);
    if (!ok) return;
    this.busy = true;
    const r = await MK.buy(l, 1);
    this.busy = false;
    this.afterBuy(r, `${it.name}を手に入れた！`);
  }

  async buyBulk(g) {
    if (this.busy) return;
    const it = DB.items[g.item];
    const max = Math.min(MK.M_RULES.batch, g.buyable);
    let n = Math.min(max, 5);
    const q = () => MK.bulkQuote(g, n);
    const sum = h('div', { class: 'mqsum' });
    const num = h('b', { class: 'mqn' });
    const upd = () => { const x = q(); num.textContent = `${n}こ`; sum.textContent = `安い順に ${x.n}こ　合計 ${G(x.cost)}${x.cost > S.money ? '（お金が足りない）' : ''}`; };
    const step = (d) => () => { n = Math.max(1, Math.min(max, n + d)); audio.sfx('click'); upd(); };
    upd();
    const ok = await this.confirm(h('div', {}, h('div', {}, `${it.name}をまとめ買い（最大${max}こ）`),
      h('div', { class: 'mstep' }, h('button', { class: 'pill ghost sm', onclick: step(-1) }, '－'), num, h('button', { class: 'pill ghost sm', onclick: step(1) }, '＋'), h('button', { class: 'pill ghost sm', onclick: () => { n = max; upd(); } }, '最大')), sum),
    '', '買う');
    if (!ok) return;
    if (q().cost > S.money) { audio.sfx('error'); this.w.hud.toast('お金が足りない', 1.6); return; }
    this.busy = true;
    const r = await MK.bulkBuy(g, n);
    this.busy = false;
    if (r.ok) { audio.sfx('success'); bigWord(`${it.name} ×${r.n}！`); this.w.hud.toast(`${r.n}こ買った（${G(r.cost)}）${r.lottery ? '　一部は抽選でほかの人へ' : ''}`, 2.4); this.coins(3); }
    else { audio.sfx('error'); this.w.hud.toast(r.reason, 2); }
    this.refreshMoney();
    this.render();
  }

  async buyMon(l) {
    if (this.busy) return;
    if (S.money < l.price) { audio.sfx('error'); this.w.hud.toast('お金が足りない', 1.6); return; }
    const mon = l.mon;
    const ok = await this.confirm(`${l.seller}から\n${monName(mon)} Lv.${mon.stats.level}（評価${mon.capture?.grade || 'B'}）を ${G(l.price)} で買う？`, '買った魔獣は、パーティに空きがなければボックスに入ります。');
    if (!ok) return;
    this.busy = true;
    const r = await MK.buy(l, 1);
    this.busy = false;
    this.afterBuy(r, `${DB.species[mon.species].name}がやってきた！`);
  }

  afterBuy(r, word) {
    if (r.ok) {
      audio.sfx('success');
      bigWord(word);
      this.coins(2);
      this.w.refreshPartnerHud && this.w.refreshPartnerHud();
    } else {
      audio.sfx(r.lottery ? 'seal' : 'error');
      this.w.hud.toast(r.reason || '買えなかった', r.lottery ? 3.6 : 2);
    }
    this.refreshMoney();
    this.render();
  }

  // ---------------------------------------------------------------- ペンネの品
  npcTab(body) {
    body.appendChild(h('div', { class: 'kv thead' }, h('b', {}, 'ペンネ'), '：「いつもの品は毎日朝4時に入荷、めずらしい品は4時間ごとに入れかわります。数に限りがありますので、早いもの順ですよ」'));
    body.appendChild(h('div', { class: 'mhead' }, 'いつもの品（毎日）'));
    for (const o of MK.npcStaples()) {
      const it = DB.items[o.item];
      const one = h('button', { class: 'pill green sm' }, '1こ');
      const all = h('button', { class: 'pill gold sm' }, `${o.left}こ（${G(o.price * o.left)}）`);
      if (!o.left) { one.disabled = true; all.disabled = true; }
      const go = (k) => {
        const r = MK.buyNpc(o, k);
        if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason, 1.8); return; }
        this.coins(1);
        this.w.hud.toast(`${it.name} ×${r.n}（${G(r.cost)}）`, 1.6);
        this.refreshMoney(); this.render();
      };
      one.addEventListener('click', () => go(1));
      all.addEventListener('click', () => go(o.left));
      body.appendChild(h('div', { class: 'skill shoprow mrow' + (o.left ? '' : ' lock') },
        h('div', { class: 'mic' }, it.icon || '？'),
        h('div', { class: 'grow' }, h('div', { class: 'sn' }, it.name, h('span', { class: 'sub' }, `　持っている ${itemCount(o.item)}`)), h('div', { class: 'sd' }, o.left ? `今日の残り ${o.left}／${o.stock}こ` : '今日の分は売り切れ（朝4時に入荷）')),
        h('div', { class: 'mprice' }, G(o.price)), h('div', { class: 'mbtns' }, one, o.left > 1 ? all : '')));
    }
    const R = MK.npcRares();
    body.appendChild(h('div', { class: 'mhead' }, 'めずらしい品（4時間ごと）', h('span', { class: 'sub' }, '　入れかえまで ', h('span', { 'data-until': String(R.next), 'data-fmt': 'long' }, leftText(R.next - Date.now())))));
    for (const o of R.list) {
      const b = h('button', { class: 'pill gold sm' }, '買う');
      if (o.soldOut) b.disabled = true;
      b.addEventListener('click', async () => {
        if (S.money < o.price) { audio.sfx('error'); this.w.hud.toast('お金が足りない', 1.6); return; }
        const ok = await this.confirm(`ペンネから\n${MK.nameOf(o)}${o.item && o.n > 1 ? ' ×' + o.n : ''} を ${G(o.price)} で買う？`);
        if (!ok) return;
        const r = MK.buyNpc(o, 1, true);
        if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason, 1.8); this.render(); return; }
        audio.sfx('success'); this.coins(4);
        bigWord(o.mon ? `${DB.species[o.mon.species].name}がやってきた！` : `${DB.items[o.item].name}！`);
        this.w.refreshPartnerHud && this.w.refreshPartnerHud();
        this.refreshMoney(); this.render();
      });
      const status = o.mine ? '買いました' : o.soldOut ? '売り切れ（ほかの魔獣使いが買っていった）' : '';
      body.appendChild(h('div', { class: 'skill shoprow mrow rare' + (o.soldOut ? ' lock' : '') },
        o.mon ? h('div', { class: 'mic mon' }, monImg(o.mon)) : h('div', { class: 'mic' }, DB.items[o.item]?.icon || '？'),
        h('div', { class: 'grow' },
          h('div', { class: 'sn' }, h('b', { class: 'mtag lab' }, o.label), MK.nameOf(o), o.item && o.n > 1 ? h('span', { class: 'sub' }, ` ×${o.n}`) : '', ...(o.mon ? monTags(o.mon) : [])),
          h('div', { class: 'sd' }, status || (o.mon ? `評価${o.mon.capture.grade}・強さではなく、めずらしさの品です` : DB.items[o.item]?.desc || ''))),
        h('div', { class: 'mprice' }, G(o.price)), o.soldOut ? '' : b));
    }
  }

  // ---------------------------------------------------------------- 出品する
  sellTab(body) {
    const posted = MK.postedToday();
    const sub = h('div', { class: 'mchips' });
    for (const [k, label] of [['item', '道具・素材'], ['mon', '魔獣']]) {
      const c = h('button', { class: 'nchip' + (this.sellKind === k ? ' on' : '') }, label);
      c.addEventListener('click', () => { audio.sfx('click'); this.sellKind = k; this.bodyEl = null; this.render(); });
      sub.appendChild(c);
    }
    body.appendChild(h('div', { class: 'thead' }, sub,
      h('div', { class: 'sd' }, `今日の出品 ${posted}／${MK.M_RULES.perDay}件　・　出品料は合計の2%（戻りません）　・　売れたら税5%を引いて売上箱へ　・　48時間で売れ残りは手元にもどります`)));
    const L = MK.listable();
    if (this.sellKind === 'item') {
      if (!L.items.length) { body.appendChild(h('div', { class: 'empty' }, '出品できる道具を持っていない。')); return; }
      for (const x of L.items) {
        const it = DB.items[x.id];
        const b = h('button', { class: 'pill gold sm' }, '出品');
        b.addEventListener('click', () => this.sheet({ item: x.id }));
        const rc = MK.recent(x.id, x.base);
        body.appendChild(h('div', { class: 'skill shoprow mrow' },
          h('div', { class: 'mic' }, it.icon || '？'),
          h('div', { class: 'grow' }, h('div', { class: 'sn' }, it.name, h('span', { class: 'sub' }, `　×${x.n}`)), h('div', { class: 'sd' }, `基準 ${G(x.base)}　最近10件の平均 ${G(rc.avg)}`)),
          b));
      }
    } else {
      for (const x of L.mons) {
        const m = x.mon;
        const b = h('button', { class: 'pill gold sm' }, '出品');
        if (!x.ok) b.disabled = true;
        b.addEventListener('click', () => this.sheet({ mon: m }));
        body.appendChild(h('div', { class: 'skill shoprow mrow' + (x.ok ? '' : ' lock') },
          h('div', { class: 'mic mon' }, monImg(m)),
          h('div', { class: 'grow' }, h('div', { class: 'sn' }, `${monName(m)} Lv.${m.stats.level}`, h('span', { class: 'sub' }, `　評価${m.capture.grade}`), ...monTags(m)),
            h('div', { class: 'sd' }, x.ok ? `基準 ${G(x.base)}` : x.reason)),
          x.ok ? b : ''));
      }
    }
  }

  /** 出品の画面：数・値段（基準の0.5〜3倍）・出品料・受け取れるお金・売れる早さの見こみ */
  sheet({ item = null, mon = null }) {
    const base = mon ? MK.monBase(mon) : MK.basePrice(item);
    const [lo, hi] = MK.priceRange(base);
    const key = mon ? 'mon:' + mon.species : item;
    const rc = MK.recent(key, base);
    const have = mon ? 1 : itemCount(item);
    let n = mon ? 1 : Math.min(have, MK.M_RULES.batch);
    let price = Math.min(hi, Math.max(lo, rc.avg));
    const stepBig = base >= 1000 ? 100 : base >= 200 ? 10 : 1;
    const pN = h('b', { class: 'mqn' }), pP = h('b', { class: 'mqn big' }), info = h('div', { class: 'mqsum' }), speed = h('div', { class: 'mspeed' });
    const slider = h('input', { type: 'range', min: String(lo), max: String(hi), step: '1', value: String(price), class: 'mslider' });
    const upd = () => {
      pN.textContent = `${n}こ`;
      pP.textContent = G(price);
      slider.value = String(price);
      const total = price * n, fee = MK.listingFee(total);
      info.innerHTML = '';
      info.append(h('div', {}, `合計 ${G(total)}　出品料 ${G(fee)}`), h('div', {}, '売れたら受け取れるお金：', h('b', {}, G(MK.afterTax(total)))));
      const ratio = price / base;
      speed.textContent = `${net.mode === 'firebase' ? 'AIの買い手なら' : 'この値段なら'}：${MK.speedText(ratio)}`;
      speed.className = 'mspeed ' + (ratio < 0.9 ? 'fast' : ratio > 1.6 ? 'slow' : '');
    };
    slider.addEventListener('input', () => { price = +slider.value; upd(); });
    const sp = (d) => () => { price = Math.max(lo, Math.min(hi, price + d)); audio.sfx('click'); upd(); };
    const setP = (v) => () => { price = Math.max(lo, Math.min(hi, Math.round(v))); audio.sfx('click'); upd(); };
    const sn = (d) => () => { n = Math.max(1, Math.min(Math.min(have, MK.M_RULES.batch), n + d)); audio.sfx('click'); upd(); };
    upd();
    const title = mon ? `${monName(mon)} Lv.${mon.stats.level} を出品` : `${DB.items[item].name} を出品（持っている ${have}）`;
    const box = h('div', { class: 'modal', style: 'z-index:18;background:rgba(0,0,0,.35)' });
    const doneP = (v) => { box.remove(); this.popup = false; return v; };
    const npcP = mon ? MK.npcBuyMonPrice(mon) : MK.npcBuyPrice(item);
    const bPost = h('button', { class: 'pill gold' }, '出品する');
    const bNpc = h('button', { class: 'pill ghost' }, `ペンネに売る（${G(npcP * (mon ? 1 : n))}）`);
    const bNo = h('button', { class: 'pill ghost' }, 'やめる');
    bNo.addEventListener('click', () => { audio.sfx('close'); doneP(); });
    bPost.addEventListener('click', () => {
      const r = mon ? MK.postMon(mon, price) : MK.postItem(item, n, price);
      if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason, 2.2); return; }
      doneP();
      audio.sfx('success');
      this.coins(1);
      this.w.hud.toast(`出品しました（出品料 ${G(r.fee)}）。60秒たつと買えるようになります`, 2.6);
      this.w.refreshPartnerHud && this.w.refreshPartnerHud();
      this.refreshMoney();
      this.tab = 'mine'; this.bodyEl = null; this.render();
    });
    bNpc.addEventListener('click', async () => {
      const g = npcP * (mon ? 1 : n);
      box.style.display = 'none';
      const ok = await this.confirm(`ペンネに引きとってもらう？\n${mon ? `${monName(mon)} Lv.${mon.stats.level}` : `${DB.items[item].name} ×${n}`} → ${G(g)}（基準の40%）`, mon ? '引きとった魔獣はもどってきません。' : '');
      if (!ok) { box.style.display = ''; return; }
      const got = mon ? MK.sellMonToNpc(mon) : MK.sellToNpc(item, n);
      doneP();
      if (!got) { audio.sfx('error'); return; }
      this.coins(3);
      this.w.hud.toast(`${G(got)} を受け取った`, 1.8);
      this.w.refreshPartnerHud && this.w.refreshPartnerHud();
      this.refreshMoney(); this.render();
    });
    const qtyRow = mon ? '' : h('div', { class: 'mstep' }, h('span', { class: 'mlab' }, '数'), h('button', { class: 'pill ghost sm', onclick: sn(-1) }, '－'), pN, h('button', { class: 'pill ghost sm', onclick: sn(1) }, '＋'), h('button', { class: 'pill ghost sm', onclick: () => { n = Math.min(have, MK.M_RULES.batch); upd(); } }, '最大'), h('span', { class: 'sub' }, `（1回に${MK.M_RULES.batch}こまで。1つずつ売れます）`));
    box.appendChild(h('div', { class: 'parch popwin msheet' },
      h('h3', {}, title),
      h('div', { class: 'sd' }, `基準の値段 ${G(base)}　・　出品できる値段 ${G(lo)}〜${G(hi)}（1つ）`),
      h('div', { class: 'sd' }, `最近10件の取引：平均 ${G(rc.avg)}／最安 ${G(rc.min)}`),
      qtyRow,
      h('div', { class: 'mstep' }, h('span', { class: 'mlab' }, '値段'), h('button', { class: 'pill ghost sm', onclick: sp(-stepBig) }, `－${stepBig}`), pP, h('button', { class: 'pill ghost sm', onclick: sp(stepBig) }, `＋${stepBig}`)),
      slider,
      h('div', { class: 'mstep quick' }, h('button', { class: 'pill ghost sm', onclick: setP(rc.min) }, '最安に合わせる'), h('button', { class: 'pill ghost sm', onclick: setP(rc.avg) }, '平均'), h('button', { class: 'pill ghost sm', onclick: setP(base) }, '基準')),
      info, speed,
      h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.6em;gap:.5em;flex-wrap:wrap' }, bNo, bNpc, bPost)));
    this.popup = true;
    document.body.appendChild(box);
  }

  // ---------------------------------------------------------------- 自分の出品・売上箱
  mineTab(body) {
    const M = S.online.market;
    const boxB = h('button', { class: 'pill gold' }, '受け取る');
    if (!(M.box > 0)) boxB.disabled = true;
    boxB.addEventListener('click', () => { const g = MK.collect(); if (!g) return; this.coins(8); this.w.hud.toast(`売上箱から ${G(g)} を受け取った！`, 2); this.refreshMoney(); this.render(); });
    body.appendChild(h('div', { class: 'mbox' }, h('div', { class: 'mboxic' }, '💰'), h('div', { class: 'grow' }, h('div', { class: 'sn' }, '売上箱'), h('div', { class: 'sd' }, M.box > 0 ? `${M.boxN}こ売れて、${G(M.box)} 入っています（税5%を引いたあと）` : '売れたお金はここに入ります。')), boxB));
    body.appendChild(h('div', { class: 'mhead' }, `出品中（${M.listings.length}）`));
    if (!M.listings.length) body.appendChild(h('div', { class: 'empty' }, 'いまは出品していない。「出品する」から、いらない物や魔獣を出してみよう。'));
    const now = Date.now();
    for (const l of M.listings) {
      const b = h('button', { class: 'pill ghost sm' }, '取り下げ');
      b.addEventListener('click', async () => {
        const ok = await this.confirm(`${MK.nameOf(l)}${l.n > 1 ? ' ×' + l.n : ''} を取り下げる？\n売れていない分が手元にもどります。`, '出品料はもどりません。');
        if (!ok) return;
        const r = await MK.cancel(l.id);
        if (r.ok) { audio.sfx('close'); this.w.hud.toast('取り下げて、手元にもどしました', 1.8); this.w.refreshPartnerHud && this.w.refreshPartnerHud(); }
        this.render();
      });
      const lock = l.at + MK.M_RULES.lock - now;
      const ratio = l.price / (l.base || 1);
      body.appendChild(h('div', { class: 'skill shoprow mrow' },
        l.mon ? h('div', { class: 'mic mon' }, monImg(l.mon)) : h('div', { class: 'mic' }, DB.items[l.item]?.icon || '？'),
        h('div', { class: 'grow' },
          h('div', { class: 'sn' }, MK.nameOf(l), h('span', { class: 'sub' }, l.n0 > 1 ? `　売れた ${l.sold}／${l.n0}こ` : ''), l.rid ? h('b', { class: 'mtag' }, 'オンライン') : ''),
          h('div', { class: 'sd' }, lock > 0 ? h('span', {}, '見るだけの時間　', h('span', { 'data-until': String(l.at + MK.M_RULES.lock) }, `あと${Math.ceil(lock / 1000)}秒`)) : h('span', {}, '期限まで ', h('span', { 'data-until': String(l.exp), 'data-fmt': 'long' }, leftText(l.exp - now))), `　・　${MK.speedText(ratio)}`)),
        h('div', { class: 'mprice' }, h('small', {}, l.n0 > 1 ? '1つ' : ''), G(l.price)), b));
    }
    if ((M.log || []).length) {
      body.appendChild(h('div', { class: 'mhead' }, '最近の記録'));
      body.appendChild(h('div', { class: 'glog' }, ...M.log.slice(0, 12).map((e) => h('div', {}, `${new Date(e.t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}　${e.text}`))));
    }
  }

  confirm(msg, warn = '', yes = 'はい') {
    return new Promise((res) => {
      this.popup = true;
      const box = h('div', { class: 'modal', style: 'z-index:19;background:rgba(0,0,0,.35)' },
        h('div', { class: 'parch', style: 'padding:1.2em 1.4em;max-width:30em;white-space:pre-wrap;line-height:1.7' }, msg, warn ? h('div', { style: 'color:#c13d4b;font-weight:900;margin-top:.4em' }, warn) : '',
          h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.8em' },
            h('button', { class: 'pill ghost', onclick: () => { audio.sfx('close'); box.remove(); this.popup = false; res(false); } }, 'やめる'),
            h('button', { class: 'pill gold', onclick: () => { audio.sfx('select'); box.remove(); this.popup = false; res(true); } }, yes))));
      document.body.appendChild(box);
    });
  }
}
