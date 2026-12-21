// メニュー（6つのタブ）：魔獣（ボックス・育成・まとめて操作）、図鑑、持ち物、地図、工房（合体・継承・見た目）、設定（あそびかた・称号・ログ）、お店
import { h, wait } from '../core/util.js';
import { audio } from '../core/audio.js';
import { engine } from '../core/engine.js';
import { DB, ELEMENTS, ROLES, ROLE3, roleOf, NATURES, GROWTH, STAT_NAMES, STAT_KEYS, GRADE_COLORS, DEX_ORDER, modelUrl, charUrl, TIME_NAMES, WEATHER_NAMES, lineName, WORLDS } from '../game/data.js';
import { calcStats, totsuBonus, expToNext, inheritSlots, shardValue, compatStars, levelFactor } from '../game/balance.js';
import { monName, curHp, feed, train, trainCost, trainCap, totsuUp, totsuItem, skillList, partName, PATTERN_NAMES, healFull, ownedSkills } from '../game/monster.js';
import { S, allMons, partyMons, setActive, toggleParty, removeMonster, itemCount, addItem, useItem, addMoney, save, deleteSave, dexCaughtCount, unlocked, setLantern, currentLantern, workshopOpen } from '../game/state.js';
import { portraits, appKey } from './portrait.js';
import { Viewer3D } from './viewer.js';
import { bigWord, openTalkLog } from './hud.js';
import * as WS from '../game/workshop.js';
import { noticeTotsu } from '../game/notice.js';
import { noticePanel } from './notice.js';
import { rankingPanel } from './ranking.js';
import { gemOf, weekIndex } from '../game/online.js';
import { net } from '../net/net.js';
import { cloud, saveNow, logout as cloudLogout } from '../game/cloud.js';

let current = null;

export function openMenu(world, kind = 'main', arg = null, onClose = () => {}) {
  if (current) current.close();
  const m = new Menu(world, kind, arg, onClose);
  current = m;
  return m;
}

function portraitImg(mon, cls = '') {
  const img = h('img', { alt: '', class: cls });
  const sp = DB.species[mon.species];
  portraits.get('c:' + mon.id + ':' + mon.species + ':' + appKey(mon.appearance), modelUrl(mon.species), { appearance: mon.appearance, sp }).then((src) => { if (src) img.src = src; });
  return img;
}
function speciesImg(id) {
  const img = h('img', { alt: '' });
  const sp = DB.species[id];
  portraits.get('s:' + id, modelUrl(id), { appearance: { hue: 0, pattern: 0, parts: {}, shiny: false, mutation: false, scale: 1 }, sp }).then((src) => { if (src) img.src = src; });
  return img;
}
const elTag = (el) => h('span', { class: 'tag c', style: `--c:${ELEMENTS[el].color}` }, ELEMENTS[el].name);
const roleTag = (r) => h('span', { class: 'tag c', style: `--c:${ROLES[r].color}` }, ROLES[r].name);
/** 戦いの役割（アタッカー・タンク・ヒーラー） */
const role3Tag = (s) => { const R = ROLE3[roleOf(s)]; return h('span', { class: 'tag c', style: `--c:${R.color}`, title: R.desc }, R.mark + ' ' + R.name); };

class Menu {
  constructor(world, kind, arg, onClose) {
    this.w = world; this.onClose = onClose;
    this.root = h('div', { class: 'modal' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root) this.close(); });
    document.body.appendChild(this.root);
    this.viewer = null;
    if (kind === 'shop') this.shop(arg || 'baruto');
    else this.main(kind === 'main' ? 'monsters' : kind, arg);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    audio.sfx('close');
    if (this.viewer) { this.viewer.dispose(); this.viewer = null; }
    this.root.remove();
    current = null;
    save();
    this.w.refreshPartnerHud && this.w.refreshPartnerHud();
    this.onClose();
  }

  win(title, extra = null) {
    const again = this.root.childElementCount > 0;   // 作り直すとき（タブの切りかえ・買い物）は、ぽんと出る動きをしない
    this.root.innerHTML = '';
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => this.close());
    const w = h('div', { class: 'win parch' + (again ? ' again' : '') }, h('h2', {}, title, extra || ''), close);
    this.root.appendChild(w);
    return w;
  }

  // ---------------------------------------------------------------- タブ
  main(tab, arg) {
    this.tab = tab;
    const w = this.win('メニュー', h('span', { class: 'money', style: 'font-family:var(--font);font-size:.6em;margin-left:auto;margin-right:1em' }, S.money.toLocaleString()));
    if (this.w.canReturnTown && this.w.canReturnTown()) {
      const back = h('button', { class: 'pill green', style: 'font-family:var(--font);font-size:.5em;margin-right:3.6em' }, '街へ帰る');
      back.addEventListener('click', () => { audio.sfx('select'); this.close(); this.w.returnTown(); });
      w.querySelector('h2').appendChild(back);
    } else w.querySelector('h2 .money').style.marginRight = '3em';
    const tabs = h('div', { class: 'tabs' });
    const names = [['monsters', '魔獣'], ['dex', '図鑑'], ['items', '持ち物'], ['map', '地図'], ['workshop', '工房'], ['online', 'みんな'], ['settings', '設定']];
    const cur = tab === 'help' ? 'settings' : tab;
    for (const [k, label] of names) {
      const b = h('button', { class: k === cur ? 'on' : '' }, label, k === 'workshop' && !workshopOpen() ? h('span', { class: 'tlock' }, '🔒') : '');
      b.addEventListener('click', () => {
        audio.sfx('click');
        if (k === 'map') {
          if (this.w.mapDestinations && !this.w.battle) { this.close(); this.w.openMap(); }
          else { audio.sfx('error'); this.w.hud.toast('ここでは地図は使えません'); }
          return;
        }
        if (this.viewer) { this.viewer.dispose(); this.viewer = null; }
        this.main(k);
      });
      tabs.appendChild(b);
    }
    w.appendChild(tabs);
    const body = h('div', { class: 'body' });
    w.appendChild(body);
    this.body = body;
    if (tab === 'monsters') this.monsters(body, arg);
    else if (tab === 'dex') this.dex(body, arg);
    else if (tab === 'items') this.items(body);
    else if (tab === 'workshop') this.workshop(body, arg);
    else if (tab === 'help') this.help(body, arg);
    else if (tab === 'settings') this.settings(body);
    else if (tab === 'online') this.online(body, arg);
  }

  // ---------------------------------------------------------------- みんな（お知らせ・ランキング・対戦の記録・オンライン）
  online(body, page = 'notice') {
    const pages = [['notice', '📣 お知らせ'], ['ranking', '🏆 ランキング'], ['record', '⚔ 記録'], ['net', '🌐 オンライン']];
    const nav = h('div', { class: 'scroll', style: 'width:10.5em;flex:none;display:flex;flex-direction:column;gap:.4em' });
    const view = h('div', { style: 'flex:1;display:flex;flex-direction:column;min-width:0;min-height:0' });
    for (const [k, label] of pages) {
      const b = h('button', { class: 'pill ' + (k === page ? 'gold' : 'ghost'), style: 'font-size:.85em' }, label);
      b.addEventListener('click', () => { audio.sfx('click'); this.main('online', k); });
      nav.appendChild(b);
    }
    body.append(nav, view);
    if (page === 'notice') noticePanel(view);
    else if (page === 'ranking') rankingPanel(view, { tab: 'arena' });
    else if (page === 'record') this.onlineRecord(view);
    else this.onlineNet(view);
  }

  onlineRecord(view) {
    const O = S.online, P = O.pvp, g = gemOf(P.rate);
    const box = h('div', { class: 'scroll lore', style: 'flex:1;font-size:1em' });
    const row = (k, v) => h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:9em' }, k), v);
    box.appendChild(h('h3', { style: 'margin:.1em 0 .4em' }, '対戦'));
    box.appendChild(row('レート', h('span', { class: 'rgem', style: `--c:${g.color}` }, `${g.name} ${P.rate}`)));
    box.appendChild(row('いちばん高いレート', String(P.best)));
    box.appendChild(row('戦績', `${P.wins}勝 ${P.losses}敗${P.draws ? ` ${P.draws}分` : ''}`));
    box.appendChild(row('闘技場杯', O.cup.wins ? `優勝 ${O.cup.wins}回` : (O.cup.best ? `最高 ${['', '1回戦', '準決勝', '決勝'][O.cup.best] || ''}まで` : 'まだ出ていない')));
    box.appendChild(h('h3', { style: 'margin:.8em 0 .4em' }, '賭け・取引所'));
    box.appendChild(row('賭け', `当たり ${O.bet.won}回・はずれ ${O.bet.lost}回`));
    box.appendChild(row('取引所', `売れた ${O.market.log.filter((l) => l.k === 'sold').length}件・買った ${O.market.log.filter((l) => l.k === 'buy').length}件`));
    box.appendChild(h('h3', { style: 'margin:.8em 0 .4em' }, '今週'));
    box.appendChild(row('ボス貢献', `${Math.round(O.wk.contrib || 0).toLocaleString()}点`));
    box.appendChild(row('ふやした凸', `${O.wk.totsu || 0}`));
    box.appendChild(row('レイドの挑戦', O.raid.week === weekIndex() ? `${O.raid.tries}/3回` : '0/3回'));
    view.appendChild(box);
  }

  onlineNet(view) {
    const box = h('div', { class: 'scroll lore', style: 'flex:1;font-size:1em' });
    const api = net.api;
    const st = net.status();
    if (cloud.enabled) this.accountBox(box);
    box.appendChild(h('h3', { style: 'margin:.1em 0 .5em' }, 'つながり'));
    box.appendChild(h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, 'いまの状態'), h('span', { class: 'netst ' + (api?.online && api.connected !== false ? 'on' : '') }, st)));
    if (api?.online) {
      box.appendChild(h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, 'あなたの番号'), String(api.uid || '').slice(0, 8)));
      box.appendChild(h('p', {}, '街・取引所・ランキング・週末大会・お知らせ・対戦・マルチボスとレイドの募集・交換機は、ほかのプレイヤーとつながっています（人が少ないうちは、旅の魔獣使い（AI）もいっしょに動きます）。'));
    } else {
      box.appendChild(h('p', {}, 'いまは「ひとり用」です。街の魔獣使い・取引所の商人・ランキングの相手は、AIの「旅の魔獣使い」が代わりに動いています。ひとりでも、すべての仕組みを遊べます。'));
      if (cloud.enabled) box.appendChild(h('p', {}, 'タイトルの画面でログインすると、ほかのプレイヤーとつながります。'));
    }
    box.appendChild(h('h3', { style: 'margin:.8em 0 .5em' }, '同じ端末の2つのタブで試す'));
    box.appendChild(h('p', { html: 'アドレスの最後に <b>?slot=2</b> をつけて別のタブで開くと、別のセーブ（2人目の魔獣使い）で遊べます。2つのタブの闘技場で「フレンド対戦」の合言葉を使うと、タブどうしで対戦できます。街ではおたがいの姿も見えます。' }));
    view.appendChild(box);
  }

  /** アカウント（ログインしているとき）：クラウドに保存・パスワードを変える・ログアウト */
  accountBox(box) {
    box.appendChild(h('h3', { style: 'margin:.1em 0 .5em' }, 'アカウント'));
    const u = cloud.user;
    const ab = h('div', { class: 'acctbox' });
    box.appendChild(ab);
    if (!u) {
      ab.appendChild(h('div', {}, 'ログインしていません（ひとり用）。タイトルの「ログイン」「新しく登録」から、プレイヤー名とパスワードでログインすると、セーブがクラウドに保存されて、ほかの端末でもつづきから遊べます。'));
      return;
    }
    ab.appendChild(h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, 'プレイヤー名'), u.name));
    const st = h('div', { class: 'sd' }, cloud.status || 'セーブは1分に1回まで、自動でクラウドに保存します。');
    ab.appendChild(st);
    const bSave = h('button', { class: 'pill green sm' }, '今すぐクラウドに保存');
    bSave.onclick = async () => { bSave.disabled = true; const r = await saveNow(); st.textContent = r.msg; audio.sfx(r.ok ? 'select' : 'error'); bSave.disabled = false; };
    const bPw = h('button', { class: 'pill ghost sm' }, 'パスワードを変える');
    const bOut = h('button', { class: 'pill red sm' }, 'ログアウト');
    bOut.onclick = async () => {
      if (!confirm('ログアウトしますか？（セーブはクラウドに保存して、この端末からは消します）')) return;
      bOut.disabled = true; st.textContent = 'クラウドに保存しています…';
      const ok = await cloudLogout();
      if (!ok) alert('クラウドに保存できなかったので、この端末のセーブは残しました。');
      location.href = location.pathname;
    };
    const row = h('div', { class: 'row' }, bSave, bPw, bOut);
    ab.appendChild(row);
    bPw.onclick = () => {
      if (ab.querySelector('.pwrow')) return;
      const stop = (el) => { el.addEventListener('pointerdown', (e) => e.stopPropagation()); el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };
      const o = stop(h('input', { type: 'password', placeholder: 'いまのパスワード', autocomplete: 'current-password' }));
      const n1 = stop(h('input', { type: 'password', placeholder: '新しいパスワード', autocomplete: 'new-password' }));
      const n2 = stop(h('input', { type: 'password', placeholder: 'もう一度（確認）', autocomplete: 'new-password' }));
      const go = h('button', { class: 'pill gold sm' }, '変える');
      go.onclick = async () => {
        if (n1.value !== n2.value) { st.textContent = '新しいパスワードが、確認のものと合っていません'; audio.sfx('error'); return; }
        go.disabled = true;
        const r = await cloud.acc.changePassword(o.value, n1.value);
        go.disabled = false;
        st.textContent = r.ok ? 'パスワードを変えました' : r.msg;
        audio.sfx(r.ok ? 'select' : 'error');
        if (r.ok) pr.remove();
      };
      const pr = h('div', { class: 'row pwrow' }, o, n1, n2, go);
      ab.appendChild(pr);
    };
    ab.appendChild(h('div', { class: 'sd', style: 'margin-top:.5em' }, 'パスワードは運営にも見えないように守られています。忘れたときは運営に連絡してください（同じプレイヤー名で登録しなおすと、セーブがもどります）。'));
  }

  // ---------------------------------------------------------------- 魔獣（ボックス：並べかえ・しぼりこみ・さがす・まとめて操作）
  monsters(body, arg) {
    if (!allMons().length) { body.appendChild(h('div', { class: 'empty' }, 'まだ魔獣がいません')); return; }
    const pref = S.prefs.box;
    let query = (arg && arg.q) || '';
    let sel = (arg && arg.id && S.monsters[arg.id]) ? S.monsters[arg.id] : (S.monsters[S.active] || allMons()[0]);
    const picked = new Set((arg && arg.picked) || []);
    let selecting = picked.size > 0;
    const col = h('div', { class: 'boxcol' });
    const detail = h('div', { class: 'detail scroll' });
    // 並べかえ・しぼりこみ
    const tools = h('div', { class: 'boxtools' });
    const sortRow = h('div', { class: 'chips sm' }, h('b', {}, '並べかえ'));
    for (const [k, label] of [['new', '新しい順'], ['level', 'レベル'], ['totsu', '凸'], ['species', '種類']]) {
      const b = h('button', { class: pref.sort === k ? 'on' : '' }, label);
      b.addEventListener('click', () => { audio.sfx('click'); pref.sort = k; [...sortRow.querySelectorAll('button')].forEach((x) => x.classList.toggle('on', x === b)); render(); });
      sortRow.appendChild(b);
    }
    const fsel = h('select', { class: 'fsel', 'aria-label': 'しぼりこみ' });
    const fopts = [['', 'すべて'], ['fav', '♥ お気に入り'], ['party', 'パーティ'], ['shiny', '✦ 色違い・変異'], ['locked', '🔒 見た目を固定']];
    for (const [k, v] of Object.entries(ELEMENTS)) if (k !== 'none') fopts.push(['el:' + k, `属性：${v.name}`]);
    for (const [k, v] of Object.entries(ROLES)) fopts.push(['role:' + k, `役割：${v.name}`]);
    for (const n of Object.keys(WORLDS)) if (allMons().some((m) => (DB.species[m.species].world || 1) === +n)) fopts.push(['w:' + n, `世界${n}`]);
    if (allMons().some((m) => DB.species[m.species].kind === 'gacha')) fopts.push(['gacha', '★ ガチャの魔獣']);
    for (const [k, label] of fopts) { const o = h('option', { value: k }, label); if (pref.filter === k) o.selected = true; fsel.appendChild(o); }
    fsel.addEventListener('change', () => { pref.filter = fsel.value; render(); });
    const search = h('input', { class: 'fsearch', type: 'search', placeholder: '名前・技でさがす', value: query });
    search.addEventListener('input', () => { query = search.value.trim(); render(); });
    tools.append(sortRow, h('div', { class: 'frow' }, fsel, search));
    const count = h('div', { class: 'boxcount' });
    const list = h('div', { class: 'list scroll boxlist' });
    // まとめて操作のバー
    const bar = h('div', { class: 'batchbar night' });
    col.append(tools, count, list, bar);
    body.append(col, detail);
    const filtered = () => {
      let a = allMons();
      const f = pref.filter || '';
      if (f === 'fav') a = a.filter((m) => m.fav);
      else if (f === 'party') a = a.filter((m) => S.party.includes(m.id));
      else if (f === 'shiny') a = a.filter((m) => m.appearance.shiny || m.appearance.mutation);
      else if (f === 'locked') a = a.filter((m) => m.appearance.locked);
      else if (f.startsWith('el:')) a = a.filter((m) => DB.species[m.species].element === f.slice(3));
      else if (f.startsWith('role:')) a = a.filter((m) => DB.species[m.species].role === f.slice(5));
      else if (f.startsWith('w:')) a = a.filter((m) => (DB.species[m.species].world || 1) === +f.slice(2));
      else if (f === 'gacha') a = a.filter((m) => DB.species[m.species].kind === 'gacha');
      if (query) {
        const q = query.toLowerCase();
        a = a.filter((m) => monName(m).toLowerCase().includes(q) || DB.species[m.species].name.includes(query) || ownedSkills(m).some((id) => DB.skills[id]?.name.includes(query)));
      }
      const no = (m) => DB.species[m.species].no || 999;
      const by = { new: (x, y) => (y.capture?.at || 0) - (x.capture?.at || 0), level: (x, y) => y.stats.level - x.stats.level || (y.stats.totsu || 0) - (x.stats.totsu || 0), totsu: (x, y) => (y.stats.totsu || 0) - (x.stats.totsu || 0) || y.stats.level - x.stats.level, species: (x, y) => no(x) - no(y) || y.stats.level - x.stats.level };
      return a.sort(by[pref.sort] || by.new);
    };
    const updateBar = () => {
      bar.innerHTML = '';
      bar.style.display = selecting ? '' : 'none';
      if (!selecting) return;
      const mons = [...picked].map((id) => S.monsters[id]).filter(Boolean);
      const btn = (label, cls, fn, dis = false, title = '') => { const b = h('button', { class: 'pill ' + cls, title }, label); if (dis) b.disabled = true; b.addEventListener('click', () => { audio.sfx('click'); fn(); }); return b; };
      bar.append(h('b', {}, `${mons.length}体を選んでいます`),
        btn('まとめてえさ', 'green', () => this.batchFeed(mons, () => this.main('monsters', { id: sel && S.monsters[sel.id] ? sel.id : null })), !mons.length),
        btn(`絆のかけらにする`, 'gold', () => this.batchShards(mons), !mons.length),
        btn('まとめて出品', 'ghost', () => {}, true, '取引所が開くと使えます（世界2のボスのあと）'),
        btn('やめる', 'ghost', () => { selecting = false; picked.clear(); render(); }));
    };
    const render = () => {
      list.innerHTML = '';
      const mons = filtered();
      count.textContent = `${mons.length} / ${allMons().length}体（ボックスは${DB.bal.boxMax}体まで）　${selecting ? 'タップで選ぶ・もう一度で外す' : '長押しで「まとめて操作」'}`;
      if (!mons.length) list.appendChild(h('div', { class: 'empty', style: 'grid-column:1/-1' }, '見つかりませんでした'));
      for (const m of mons) {
        const s = DB.species[m.species];
        const c = h('div', { class: 'card' + (m === sel && !selecting ? ' on' : '') + (picked.has(m.id) ? ' picked' : '') },
          S.party.includes(m.id) ? h('span', { class: 'badge', style: `--c:${m.id === S.active ? '#C9921E' : '#3A6EC2'}` }, m.id === S.active ? '相棒' : 'パーティ') : '',
          m.stats.totsu ? h('span', { class: 'badge r', style: '--c:#7C51C0' }, m.stats.totsu + '凸') : '',
          m.fav ? h('span', { class: 'favmark' }, '♥') : '',
          picked.has(m.id) ? h('span', { class: 'pickmark' }, '✓') : '',
          h('div', { class: 'ic' }, portraitImg(m)),
          h('div', { class: 'nm' }, monName(m) + (m.appearance.shiny ? ' ✦' : '') + (m.appearance.locked ? ' 🔒' : '')),
          h('div', { class: 'sub' }, `Lv.${m.stats.level}　${ELEMENTS[s.element].name}　${m.capture.grade}`));
        if (curHp(m) <= 0) c.style.opacity = 0.6;
        // 長押しで「まとめて操作」に入る。選んでいる間はタップで追加・外す
        let lp = 0, long = false;
        c.addEventListener('pointerdown', () => { long = false; clearTimeout(lp); lp = setTimeout(() => { long = true; selecting = true; picked.add(m.id); audio.sfx('select'); render(); }, 480); });
        const cancel = () => clearTimeout(lp);
        c.addEventListener('pointerleave', cancel); c.addEventListener('pointercancel', cancel);
        c.addEventListener('pointerup', cancel);
        c.addEventListener('click', () => {
          if (long) { long = false; return; }
          audio.sfx('click');
          if (selecting) { if (picked.has(m.id)) picked.delete(m.id); else picked.add(m.id); if (!picked.size) selecting = false; render(); return; }
          sel = m; [...list.children].forEach((x) => x.classList.remove('on')); c.classList.add('on'); this.monDetail(detail, m);
        });
        list.appendChild(c);
      }
      updateBar();
    };
    render();
    if (sel) this.monDetail(detail, sel, arg && arg.open);
  }

  /** まとめてえさ：えさを選んで、選んだ魔獣1体ずつにあげる */
  batchFeed(mons, done) {
    const foods = Object.values(DB.items).filter((i) => (i.kind === 'food' || i.kind === 'train') && itemCount(i.id) > 0);
    if (!foods.length) { audio.sfx('error'); this.w.hud.toast('えさを持っていない（よろず屋で買えます）', 2); return; }
    const box = h('div', { class: 'modal', style: 'z-index:17;background:rgba(0,0,0,.35)' });
    let n = 1, food = null;
    const win = h('div', { class: 'parch popwin' });
    const grid = h('div', { class: 'list', style: 'grid-template-columns:repeat(auto-fill,minmax(7em,1fr));max-height:15em;overflow:auto' });
    const fav = h('div', { class: 'card', title: 'それぞれの大好物を持っていれば、それをあげる' }, h('div', { class: 'ic', style: 'font-size:2em;height:1.6em' }, '★'), h('div', { class: 'nm' }, 'おすすめ'), h('div', { class: 'sub' }, '大好物を優先'));
    const pickF = (f, el) => { food = f; [...grid.children].forEach((x) => x.classList.toggle('on', x === el)); };
    fav.addEventListener('click', () => { audio.sfx('click'); pickF('auto', fav); });
    grid.appendChild(fav);
    for (const f of foods) {
      const c = h('div', { class: 'card' }, h('div', { class: 'ic', style: 'font-size:2em;height:1.6em' }, f.icon), h('div', { class: 'nm' }, f.name), h('div', { class: 'sub' }, `×${itemCount(f.id)}`));
      c.addEventListener('click', () => { audio.sfx('click'); pickF(f, c); });
      grid.appendChild(c);
    }
    pickF('auto', fav);
    const qn = h('div', { class: 'chips' });
    for (const k of [1, 3, 5, 10]) { const b = h('button', { class: k === n ? 'on' : '' }, `${k}こずつ`); b.addEventListener('click', () => { n = k; [...qn.children].forEach((x) => x.classList.toggle('on', x === b)); }); qn.appendChild(b); }
    const go = h('button', { class: 'pill green' }, 'あげる');
    const cancel = h('button', { class: 'pill ghost' }, 'やめる');
    win.append(h('h3', {}, `${mons.length}体にえさをあげる`), grid, h('div', { class: 'kv', style: 'margin:.5em 0 .2em' }, '1体に'), qn, h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.8em' }, cancel, go));
    box.appendChild(win);
    document.body.appendChild(box);
    cancel.addEventListener('click', () => { audio.sfx('close'); box.remove(); });
    go.addEventListener('click', () => {
      let given = 0, exp = 0, ups = 0;
      for (const m of mons) {
        for (let k = 0; k < n; k++) {
          let id = null;
          // おすすめ：ガチャだけの品（黄金のりんごなど）は、えらんだときだけあげる
          if (food === 'auto') { const s = DB.species[m.species]; id = itemCount(s.food) && DB.items[s.food].price > 0 ? s.food : (foods.find((f) => f.kind === 'food' && f.price > 0 && itemCount(f.id)) || {}).id; }
          else id = itemCount(food.id) ? food.id : null;
          if (!id) break;
          useItem(id);
          const r = feed(m, id);
          given++; if (r && r.exp) exp += r.exp; if (r && r.levels) ups += r.levels;
        }
      }
      box.remove();
      audio.sfx(given ? 'eat' : 'error');
      if (given) { setTimeout(() => audio.sfx('happy'), 400); this.w.hud.toast(`えさを${given}こあげた（けいけんち 合計+${exp}${ups ? `・レベルアップ ${ups}回` : ''}）`, 2.6); if (ups) audio.sfx('levelup'); }
      else this.w.hud.toast('えさが足りない');
      this.w.refreshPartnerHud && this.w.refreshPartnerHud();
      done && done();
    });
  }

  /** 選んだ魔獣を「絆のかけら」にする（お気に入り・パーティ・色違いは確認つき。いまの相棒はのぞく） */
  async batchShards(mons) {
    const skip = mons.filter((m) => WS.materialBlock(m));
    const ok = mons.filter((m) => !WS.materialBlock(m));
    if (!ok.length) { audio.sfx('error'); this.w.hud.toast(skip.length ? 'いまの相棒は、かけらにできません' : '選んでいません', 2); return; }
    const n = ok.reduce((a, m) => a + shardValue(m), 0);
    const warn = [];
    const cnt = (f) => ok.filter(f).length;
    if (cnt((m) => m.fav)) warn.push(`♥お気に入り ${cnt((m) => m.fav)}体`);
    if (cnt((m) => S.party.includes(m.id))) warn.push(`パーティの魔獣 ${cnt((m) => S.party.includes(m.id))}体`);
    if (cnt((m) => m.appearance.shiny || m.appearance.mutation)) warn.push(`色違い・突然変異 ${cnt((m) => m.appearance.shiny || m.appearance.mutation)}体`);
    const msg = `選んだ${ok.length}体を「絆のかけら」にしますか？\n（魔獣はいなくなります）\nもらえる絆のかけら：${n}こ` + (skip.length ? `\n※いまの相棒（${skip.length}体）はのぞきます` : '');
    const yes = await this.confirm(msg, warn.length ? `${warn.join('・')}がふくまれています！` : '');
    if (!yes) return;
    const got = WS.toShards(ok);
    audio.sfx('totsu');
    bigWord(`絆のかけら ×${got}`);
    this.w.refreshPartnerHud && this.w.refreshPartnerHud();
    this.w.swapPartnerModel && !S.monsters[this.w.partner?.mon?.id] && this.w.swapPartnerModel();
    this.main('monsters');
  }

  monDetail(el, mon, open) {
    el.innerHTML = '';
    if (this.viewer) { this.viewer.dispose(); this.viewer = null; }
    const s = DB.species[mon.species];
    const st = calcStats(mon), m = mon.stats;
    const vbox = h('div', { class: 'viewer' }, h('div', { class: 'rot' }, '指でまわせます'));
    const hpNow = curHp(mon);
    const expNeed = expToNext(m.level);
    const pn = partName(mon);
    const info = h('div', { style: 'flex:1;min-width:0' },
      h('div', { style: 'display:flex;align-items:center;gap:.4em;flex-wrap:wrap' }, h('b', { style: 'font-size:1.25em' }, monName(mon)), mon.nickname ? h('span', { class: 'sub' }, `（${s.name}）`) : '', mon.appearance.shiny ? h('span', { class: 'shiny-tag' }, '✦ 色違い') : '', mon.appearance.mutation ? h('span', { class: 'mut-tag' }, '突然変異') : ''),
      h('div', { class: 'tagrow', style: 'margin:.3em 0' }, elTag(s.element), role3Tag(s), h('span', { class: 'tag' }, '評価 ' + mon.capture.grade), h('span', { class: 'tag' }, NATURES[m.nature].name), h('span', { class: 'tag' }, GROWTH[m.growth].name)),
      h('div', { class: 'kv' }, h('b', {}, `Lv.${m.level}`), `　けいけん ${m.exp}/${expNeed}　`, h('b', {}, 'なつき '), `${mon.affection}`),
      h('div', { class: 'kv' }, h('b', {}, 'HP '), `${hpNow}/${st.hp}`, '　', h('b', {}, '凸 '), `${m.totsu}（+${(totsuBonus(m.totsu) * 100).toFixed(1)}%）`),
      h('div', { class: 'kv' }, h('b', {}, '系統 '), lineName(s.line), '　', h('b', {}, '合体 '), `${m.fusions || 0}/${DB.fusion.maxFusions}回`, '　', h('b', {}, '継承の枠 '), `${(mon.inherit || []).filter(Boolean).length}/${inheritSlots(mon)}`),
      h('div', { class: 'kv', style: 'font-size:.82em;color:#6b5543' }, `大きさ ${mon.appearance.scale.toFixed(2)}倍　模様 ${PATTERN_NAMES[mon.appearance.pattern] || '—'}　${pn ? pn.label + ' ' + pn.value : ''}${mon.appearance.locked ? '　🔒見た目を固定' : ''}${mon.capture.kind === 'gacha' ? '　🎁ガチャの機械から' : mon.capture.kind === 'trade' ? `　⇄${mon.capture.from || '魔獣使い'}から交換` : ''}`));
    const favB = h('button', { class: 'favbtn' + (mon.fav ? ' on' : ''), 'aria-label': 'お気に入り', title: 'お気に入り（まとめて操作から守られる）' }, mon.fav ? '♥' : '♡');
    favB.addEventListener('click', () => { mon.fav = !mon.fav; audio.sfx(mon.fav ? 'select' : 'click'); favB.textContent = mon.fav ? '♥' : '♡'; favB.classList.toggle('on', mon.fav); const card = [...(this.body?.querySelectorAll('.boxlist .card.on') || [])][0]; if (card) { const fm = card.querySelector('.favmark'); if (mon.fav && !fm) card.appendChild(h('span', { class: 'favmark' }, '♥')); else if (!mon.fav && fm) fm.remove(); } });
    info.firstChild.appendChild(favB);
    el.appendChild(h('div', { class: 'row' }, vbox, info));
    this.viewer = new Viewer3D(vbox);
    this.viewer.show(modelUrl(mon.species), { appearance: mon.appearance, sp: s });
    // 能力
    const cap = trainCap(mon);
    const stats = h('div', { class: 'stats' });
    // バーは「同じレベルのよく育った子」を100%にした目安
    const lf = levelFactor(m.level, 'normal');
    const maxv = { hp: (80 * lf * 6 + 40 + cap * 4) * 1.2, atk: (80 * lf * 2 + 10 + cap * 1.5) * 1.2 };
    const iv = m.iv || { hp: 0, atk: 0 };
    for (const k of STAT_KEYS) {
      stats.append(h('span', {}, STAT_NAMES[k]), h('div', { class: 'sbar' }, h('i', { style: `--v:${Math.min(100, st[k] / maxv[k] * 100)}%` })), h('b', {}, String(st[k]) + `（個体差+${iv[k] || 0}%${m.train[k] ? '・育成+' + m.train[k] : ''}）`));
    }
    el.appendChild(stats);
    // ボタン
    const isParty = S.party.includes(mon.id), isActive = S.active === mon.id;
    const btn = (label, cls, fn, dis = false) => { const b = h('button', { class: 'pill ' + cls }, label); if (dis) b.disabled = true; b.addEventListener('click', () => { audio.sfx('click'); fn(); }); return b; };
    const row = h('div', { class: 'btnrow' },
      btn(isActive ? '相棒です' : '相棒にする', 'gold', () => { setActive(mon.id); this.w.swapPartnerModel && this.w.swapPartnerModel(); this.main('monsters', { id: mon.id }); }, isActive || curHp(mon) <= 0),
      btn(isParty ? 'パーティから外す' : 'パーティに入れる', 'ghost', () => { if (!toggleParty(mon.id)) { audio.sfx('error'); this.w.hud.toast(isParty ? '1体は残してね' : 'パーティは3体まで'); return; } if (isActive || !S.monsters[S.active]) this.w.swapPartnerModel && this.w.swapPartnerModel(); this.main('monsters', { id: mon.id }); }, false),
      btn('えさ', 'green', () => this.feedPanel(el, mon)),
      btn('特訓', '', () => this.trainPanel(el, mon)),
      btn('スキル', '', () => this.skillPanel(el, mon)),
      btn('凸', 'red', () => this.totsuPanel(el, mon)),
      btn('工房へ', 'purple', () => { if (!workshopOpen()) { audio.sfx('error'); this.w.hud.toast('魔獣工房は、世界1のボスを倒すと開きます', 2.2); return; } this.main('workshop', { sub: 'fusion', base: mon.id }); }),
      btn('名前', 'ghost', () => { const n = prompt('ニックネーム（空でもとの名前）', mon.nickname || ''); if (n !== null) { mon.nickname = n.slice(0, 10); this.main('monsters', { id: mon.id }); } }));
    el.appendChild(row);
    const sub = h('div', { class: 'subpanel' });
    el.appendChild(sub);
    this.sub = sub;
    // 技（装備中）
    const eq = h('div', { class: 'kv' }, h('b', {}, '固有スキル　'), DB.skills[s.skills[0]].name, h('span', { class: 'sub' }, '（こうげきの3回に1回、強く出る）'));
    const eq2 = h('div', { class: 'kv' }, h('b', {}, 'スキル　'), (m.equip.map((id) => DB.skills[id].name).join('、') || '—'));
    el.append(eq, eq2);
    const inh = (mon.inherit || []).filter(Boolean);
    if (inh.length) el.appendChild(h('div', { class: 'kv' }, h('b', {}, '受けついだ技　'), inh.map((id) => DB.skills[id].name).join('、')));
    if (open === 'feed') this.feedPanel(el, mon);
    if (open === 'totsu') this.totsuPanel(el, mon);
    if (open === 'train') this.trainPanel(el, mon);
  }

  reveal() { const s = this.sub; if (s) setTimeout(() => s.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60); }

  feedPanel(el, mon) {
    const sub = this.sub; sub.innerHTML = '';
    const foods = Object.values(DB.items).filter((i) => (i.kind === 'food' || i.kind === 'train') && (i.price > 0 || itemCount(i.id) > 0));   // ガチャだけの品は持っているときだけ
    const s = DB.species[mon.species];
    sub.appendChild(h('div', { class: 'kv', style: 'margin-top:.4em' }, h('b', {}, 'えさをあげる　'), `大好物：${DB.items[s.food].name}`));
    const grid = h('div', { class: 'list', style: 'grid-template-columns:repeat(auto-fill,minmax(7.5em,1fr))' });
    for (const f of foods) {
      const n = itemCount(f.id);
      const c = h('div', { class: 'card', style: n ? '' : 'opacity:.45' }, h('div', { class: 'ic', style: 'font-size:2em;height:1.6em' }, f.icon), h('div', { class: 'nm' }, f.name), h('div', { class: 'sub' }, `×${n}`));
      c.addEventListener('click', async () => {
        if (!n) { audio.sfx('error'); this.w.hud.toast('持っていない'); return; }
        useItem(f.id);
        const r = feed(mon, f.id);
        audio.sfx('eat');
        this.viewer && this.viewer.play('eat');
        if (this.w.partner && this.w.partner.mon === mon) this.w.partner.once('eat');
        let msg = r.kind === 'train' ? `${STAT_NAMES[r.stat] || 'すべて'}の育成値 +${r.gained}` : `けいけんち +${r.exp}` + (r.favorite ? '　大好物！' : '');
        await wait(900);
        if (r.favorite) { audio.sfx('happy'); this.viewer && this.viewer.play('joy'); }
        this.w.hud.toast(msg, 1.8);
        if (r.levels > 0) { audio.sfx('levelup'); bigWord(`Lv.${mon.stats.level}！`); }
        if (r.learned?.length) setTimeout(() => this.w.hud.toast(`「${DB.skills[r.learned[0]].name}」を覚えた！`, 2.2), 1200);
        this.w.onFed && this.w.onFed(mon, r, f.id);
        const keep = this.viewer; this.viewer = null;
        this.monDetail(el, mon);
        if (this.viewer) { this.viewer.dispose(); }
        this.viewer = keep;
        const vb = el.querySelector('.viewer');
        if (vb && keep) { vb.innerHTML = ''; vb.appendChild(keep.canvas); vb.appendChild(h('div', { class: 'rot' }, '指でまわせます')); keep.el = vb; }
        this.feedPanel(el, mon);
      });
      grid.appendChild(c);
    }
    sub.appendChild(grid);
    this.reveal();
  }

  trainPanel(el, mon) {
    const sub = this.sub; sub.innerHTML = '';
    const cost = trainCost(mon), cap = trainCap(mon);
    sub.appendChild(h('div', { class: 'kv', style: 'margin-top:.4em' }, h('b', {}, '特訓　'), `1回 `, h('span', { class: 'money' }, String(cost)), `　育成値の上限 ${cap}（レベルで上がる）`));
    const row = h('div', { class: 'btnrow' });
    for (const k of STAT_KEYS) {
      const b = h('button', { class: 'pill', style: '--c:#3A6EC2' }, `${STAT_NAMES[k]} ${mon.stats.train[k]}/${cap}`);
      if (mon.stats.train[k] >= cap) b.disabled = true;
      b.addEventListener('click', async () => {
        if (S.money < cost) { audio.sfx('error'); this.w.hud.toast('お金が足りない'); return; }
        const r = train(mon, k);
        if (!r.ok) { audio.sfx('error'); return; }
        addMoney(-cost);
        audio.sfx('swing'); setTimeout(() => audio.sfx('hit'), 250);
        this.viewer && this.viewer.play('train');
        if (this.w.partner && this.w.partner.mon === mon) this.w.partner.once('train');
        await wait(700);
        audio.sfx('buff');
        this.w.hud.toast(`${STAT_NAMES[k]}の育成値 +${r.gained}！`, 1.6);
        this.w.onTrained && this.w.onTrained(mon, k);
        const keep = this.viewer; this.viewer = null;
        this.monDetail(el, mon);
        if (this.viewer) this.viewer.dispose();
        this.viewer = keep;
        const vb = el.querySelector('.viewer');
        if (vb && keep) { vb.innerHTML = ''; vb.appendChild(keep.canvas); keep.el = vb; }
        this.trainPanel(el, mon);
      });
      row.appendChild(b);
    }
    sub.appendChild(row);
    this.reveal();
  }

  skillPanel(el, mon) {
    const sub = this.sub; sub.innerHTML = '';
    sub.appendChild(h('div', { class: 'kv', style: 'margin-top:.4em' }, h('b', {}, 'スキル　'), 'タップで付け外し（2つまで）'));
    for (const it of skillList(mon)) {
      const s = DB.skills[it.id];
      const on = mon.stats.equip.includes(it.id);
      const row = h('div', { class: 'skill' + (on ? ' on' : '') + (it.learned ? '' : ' lock') },
        elTag(s.element && s.element !== 'none' ? s.element : 'none'),
        h('div', { class: 'grow' }, h('div', { class: 'sn' }, s.name + (it.rare ? '（めずらしい技）' : '') + (it.inherited ? '（受けついだ技）' : ''), it.mismatch ? h('span', { class: 'mis' }, '相性△ 0.7倍') : ''), h('div', { class: 'sd' }, s.desc || '')),
        h('div', { class: 'sub' }, it.learned ? (on ? 'セット中' : '') : `Lv.${it.level}で覚える`));
      if (it.learned) row.addEventListener('click', () => {
        audio.sfx('click');
        const eq = mon.stats.equip;
        if (on) { if (eq.length > 1) eq.splice(eq.indexOf(it.id), 1); }
        else { if (eq.length >= 2) eq.shift(); eq.push(it.id); }
        this.skillPanel(el, mon);
      });
      sub.appendChild(row);
    }
  }

  totsuPanel(el, mon) {
    const sub = this.sub; sub.innerHTML = '';
    const mats = allMons().filter((x) => x.species === mon.species && x.id !== mon.id);
    sub.appendChild(h('div', { class: 'kv', style: 'margin-top:.4em' }, h('b', {}, '凸（とつ）　'), `同じ種類の魔獣を合わせると強くなる。いま ${mon.stats.totsu}凸（+${(totsuBonus(mon.stats.totsu) * 100).toFixed(1)}%）／ 最大1000凸`));
    sub.appendChild(h('div', { class: 'kv', style: 'font-size:.8em;color:#6b5543' }, '100凸で足元に紋章、500凸でオーラ、1000凸で光輪と光の羽。凸が多いほど1凸あたりの伸びは小さくなります。凸すると見た目が少し素材に似ることがあります（工房の「姿見の布」で固定できます）。'));
    // 凸の道具（ガチャの「絆の星」+1・「絆の大星」+5）：同じ種類がいなくても凸できる
    const stars = ['kizuna_star', 'kizuna_bigstar'].filter((id) => itemCount(id) > 0 && DB.items[id]);
    if (stars.length) {
      const row = h('div', { class: 'btnrow', style: 'margin:.4em 0;flex-wrap:wrap' });
      for (const id of stars) {
        const it = DB.items[id];
        const b = h('button', { class: 'pill gold sm' }, `${it.icon} ${it.name}を使う（+${it.totsu}凸）×${itemCount(id)}`);
        b.addEventListener('click', async () => {
          if ((mon.stats.totsu || 0) >= DB.bal.totsu.max) { audio.sfx('error'); this.w.hud.toast('もう最大の凸です'); return; }
          if (!useItem(id)) return;
          const r = totsuItem(mon, it.totsu);
          if (!r.ok) { addItem(id, 1); return; }
          audio.sfx('totsu');
          this.viewer && this.viewer.flash(0xfff3b0);
          this.viewer && this.viewer.play('joy');
          bigWord(`${r.after}凸！`);
          if (r.crossed.length) setTimeout(() => { audio.sfx('levelup'); this.w.hud.toast(`${r.crossed[r.crossed.length - 1]}凸の節目に到達！`, 2.4); }, 1300);
          if (this.w.partner && this.w.partner.mon === mon) { this.w.partner.setTotsu(mon.stats.totsu); this.w.fx.rise(this.w.partner.pos, { color: 0xffe27a, count: 40, shape: 2 }); }
          this.w.onTotsu && this.w.onTotsu(mon, r);
          noticeTotsu(mon, r.before, r.after);
          save();
          await wait(600);
          this.main('monsters', { id: mon.id, open: 'totsu' });
        });
        row.appendChild(b);
      }
      sub.appendChild(row);
    }
    if (!mats.length) { sub.appendChild(h('div', { class: 'empty', style: 'padding:1em' }, `合わせられる${DB.species[mon.species].name}がいません。同じ種類を捕まえよう！${stars.length ? '' : '（ガチャの「絆の星」でも凸できます）'}`)); return; }
    const grid = h('div', { class: 'list' });
    for (const x of mats) {
      const c = h('div', { class: 'card' }, h('div', { class: 'ic' }, portraitImg(x)), h('div', { class: 'nm' }, monName(x)), h('div', { class: 'sub' }, `Lv.${x.stats.level}　${x.capture.grade}${x.appearance.shiny ? '　✦' : ''}${x.stats.iv ? `　+${x.stats.iv.hp}/+${x.stats.iv.atk}%` : ''}${x.stats.totsu ? '　' + x.stats.totsu + '凸' : ''}`));
      c.addEventListener('click', async () => {
        const msg = `${monName(x)}を合わせて、${monName(mon)}を凸しますか？\n（${monName(x)}はいなくなります）`;
        const ok = await this.confirm(msg, x.appearance.shiny ? (mon.appearance.shiny ? '色違いです！ 本当に合わせますか？' : '色違いを合わせると、' + monName(mon) + 'も色違い（強さ2倍）になります！') : '');
        if (!ok) return;
        const r = totsuUp(mon, x);
        if (!r.ok) return;
        removeMonster(x.id);
        audio.sfx('totsu');
        this.viewer && this.viewer.flash(0xfff3b0);
        this.viewer && this.viewer.play('joy');
        bigWord(`${r.after}凸！`);
        if (r.crossed.length) setTimeout(() => { audio.sfx('levelup'); this.w.hud.toast(`${r.crossed[r.crossed.length - 1]}凸の節目に到達！`, 2.4); }, 1300);
        if (this.w.partner && this.w.partner.mon === mon) { this.w.partner.setTotsu(mon.stats.totsu); this.w.fx.rise(this.w.partner.pos, { color: 0xffe27a, count: 40, shape: 2 }); if (r.looks) this.w.partner.model.setAppearance(mon.appearance, DB.species[mon.species]); }
        if (r.shinyNew) setTimeout(() => { audio.sfx('rainbow'); bigWord('色違いになった！ 強さ2倍！'); }, 900);
        else if (r.looks) setTimeout(() => this.w.hud.toast('見た目が少し素材に似た（工房の姿見の布で固定できる）', 2.4), 2600);
        if (r.ivUp && r.ivUp.length) setTimeout(() => this.w.hud.toast('個体差を受けついだ：' + r.ivUp.map(([k, a, b2]) => `${STAT_NAMES[k]} +${a}% → +${b2}%`).join('　'), 2.6), 1900);
        this.w.onTotsu && this.w.onTotsu(mon, r);
        noticeTotsu(mon, r.before, r.after);
        await wait(600);
        this.main('monsters', { id: mon.id, open: 'totsu' });
      });
      grid.appendChild(c);
    }
    sub.appendChild(grid);
    this.reveal();
  }

  confirm(msg, warn = '') {
    return new Promise((res) => {
      const box = h('div', { class: 'modal', style: 'z-index:17;background:rgba(0,0,0,.35)' },
        h('div', { class: 'parch', style: 'padding:1.2em 1.4em;max-width:28em;white-space:pre-wrap;line-height:1.7' }, msg, warn ? h('div', { style: 'color:#c13d4b;font-weight:900;margin-top:.4em' }, warn) : '',
          h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.8em' },
            h('button', { class: 'pill ghost', onclick: () => { audio.sfx('close'); box.remove(); res(false); } }, 'やめる'),
            h('button', { class: 'pill gold', onclick: () => { audio.sfx('select'); box.remove(); res(true); } }, 'はい'))));
      document.body.appendChild(box);
    });
  }

  // ---------------------------------------------------------------- 工房（親方ゴルド）：合体・スキル継承・見た目・合体ノート・親方の店
  workshop(body, arg = {}) {
    if (!workshopOpen()) {
      const face = h('img', { alt: '' });
      portraits.get('face:gold', charUrl('gold'), { frame: 'face', size: 192, yaw: 0.25 }).then((s) => { if (s) face.src = s; });
      body.appendChild(h('div', { class: 'wslock' }, h('div', { class: 'wsface' }, face),
        h('div', {}, h('h3', {}, '魔獣工房（親方ゴルド）'), h('p', {}, '世界1のボス「花冠の獅子王」を倒すと開きます。'),
          h('p', { class: 'sub' }, '合体：残したい子（土台）に、別の子（素材）の力を受けつがせる。\nスキル継承：素材の技を1つ受けつがせる。\n見た目の固定：姿見の布で、模様や色合いを守る。'))));
      return;
    }
    const sub = arg.sub || this.wsSub || 'fusion';
    this.wsSub = sub;
    if (arg.base && S.monsters[arg.base]) { if (this.wsBase !== arg.base) this.wsMat = null; this.wsBase = arg.base; }
    if (!S.monsters[this.wsBase]) this.wsBase = S.active;
    if (this.wsMat && (!S.monsters[this.wsMat] || this.wsMat === this.wsBase)) this.wsMat = null;
    const nav = h('div', { class: 'wsnav' });
    for (const [k, label] of [['fusion', '⚗ 合体'], ['inherit', '📜 スキル継承'], ['looks', '🪞 見た目'], ['notes', '📖 合体ノート'], ['shop', '🛠 親方の店']]) {
      const b = h('button', { class: 'pill ' + (k === sub ? 'gold' : 'ghost') }, label);
      b.addEventListener('click', () => { audio.sfx('click'); if (this.viewer) { this.viewer.dispose(); this.viewer = null; } this.main('workshop', { sub: k }); });
      nav.appendChild(b);
    }
    const inv = (id) => h('div', { class: 'wsinv', title: DB.items[id].desc }, h('span', {}, DB.items[id].icon), DB.items[id].name, h('b', {}, `×${itemCount(id)}`));
    nav.appendChild(h('div', { class: 'wsitems' }, inv('charm'), inv('mirror_cloth'), inv('forest_dew'), inv('bond_shard')));
    const view = h('div', { class: 'wsview scroll' });
    body.append(nav, view);
    if (sub === 'fusion') this.wsFusion(view);
    else if (sub === 'inherit') this.wsInherit(view);
    else if (sub === 'looks') this.wsLooks(view);
    else if (sub === 'notes') this.wsNotes(view);
    else this.wsShop(view);
  }

  /** 魔獣を入れる枠（タップで選びなおす） */
  monSlot(label, mon, onPick, extra = '') {
    const sp = mon && DB.species[mon.species];
    const el = h('button', { class: 'mslot' + (mon ? '' : ' empty') },
      h('div', { class: 'ml' }, label),
      h('div', { class: 'mi' }, mon ? portraitImg(mon) : h('span', { class: 'q' }, '？')),
      h('div', { class: 'mtx' },
        h('div', { class: 'mn' }, mon ? monName(mon) + (mon.appearance.shiny ? ' ✦' : '') + (mon.fav ? ' ♥' : '') : 'タップしてえらぶ'),
        mon ? h('div', { class: 'ms' }, `Lv.${mon.stats.level}　${ELEMENTS[sp.element].name}・${ROLES[sp.role].name}・${lineName(sp.line)}`) : '',
        mon && extra ? h('div', { class: 'ms' }, extra) : ''));
    el.addEventListener('click', () => { audio.sfx('click'); onPick(); });
    return el;
  }

  /** 魔獣をえらぶ小窓。block(m) が文字列を返すとえらべない */
  pickMon(title, { exclude = [], block = null, note = '' } = {}) {
    return new Promise((res) => {
      const box = h('div', { class: 'modal', style: 'z-index:17;background:rgba(0,0,0,.35)' });
      const close = h('button', { class: 'pill ghost' }, 'やめる');
      const grid = h('div', { class: 'list scroll', style: 'flex:1;min-height:0' });
      const mons = allMons().filter((m) => !exclude.includes(m.id)).sort((a, b) => (DB.species[a.species].no - DB.species[b.species].no) || b.stats.level - a.stats.level);
      if (!mons.length) grid.appendChild(h('div', { class: 'empty', style: 'grid-column:1/-1' }, 'えらべる魔獣がいません'));
      for (const m of mons) {
        const why = block ? block(m) : null;
        const s = DB.species[m.species];
        const c = h('div', { class: 'card' + (why ? ' dis' : ''), title: why || '' },
          S.party.includes(m.id) ? h('span', { class: 'badge', style: `--c:${m.id === S.active ? '#C9921E' : '#3A6EC2'}` }, m.id === S.active ? '相棒' : 'パーティ') : '',
          m.stats.totsu ? h('span', { class: 'badge r', style: '--c:#7C51C0' }, m.stats.totsu + '凸') : '',
          m.fav ? h('span', { class: 'favmark' }, '♥') : '',
          h('div', { class: 'ic' }, portraitImg(m)),
          h('div', { class: 'nm' }, monName(m) + (m.appearance.shiny ? ' ✦' : '')),
          h('div', { class: 'sub' }, why ? why : `Lv.${m.stats.level}　${ELEMENTS[s.element].name}・${lineName(s.line)}`));
        c.addEventListener('click', () => { if (why) { audio.sfx('error'); this.w.hud.toast(why, 2); return; } audio.sfx('select'); box.remove(); res(m); });
        grid.appendChild(c);
      }
      const win = h('div', { class: 'parch popwin big' }, h('h3', {}, title), note ? h('div', { class: 'kv sub', style: 'margin-bottom:.4em' }, note) : '', grid, h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.5em' }, close));
      close.addEventListener('click', () => { audio.sfx('close'); box.remove(); res(null); });
      box.addEventListener('pointerdown', (e) => { if (e.target === box) { box.remove(); res(null); } });
      box.appendChild(win);
      document.body.appendChild(box);
    });
  }

  // ---- 合体
  wsFusion(view) {
    const base = S.monsters[this.wsBase] || null;
    const mat = S.monsters[this.wsMat] || null;
    const ctx = WS.fusionContext(this.w);
    const row = h('div', { class: 'fuserow' },
      this.monSlot('土台（残る子）', base, async () => { const m = await this.pickMon('土台をえらぶ', { note: '土台の種類・見た目・レベル・凸・固有スキルはそのまま残ります。' }); if (m) { this.wsBase = m.id; if (this.wsMat === m.id) this.wsMat = null; this.main('workshop', { sub: 'fusion' }); } },
        base ? `合体 ${base.stats.fusions || 0}/${DB.fusion.maxFusions}回・凸 ${base.stats.totsu || 0}` : ''),
      h('div', { class: 'plus' }, '＋'),
      this.monSlot('素材（いなくなる子）', mat, async () => { const m = await this.pickMon('素材をえらぶ', { exclude: base ? [base.id] : [], block: (x) => WS.materialBlock(x), note: '素材にした子はいなくなります。♥お気に入りやパーティの子は、決める前に確認が出ます。' }); if (m) { this.wsMat = m.id; this.main('workshop', { sub: 'fusion' }); } },
        mat ? `育成値 合計${STAT_KEYS.reduce((a, k) => a + (mat.stats.train[k] || 0), 0)}・凸 ${mat.stats.totsu || 0}` : ''));
    view.appendChild(row);
    if (!base || !mat) {
      view.appendChild(h('div', { class: 'wshelp' },
        h('div', { class: 'flowrow' }, ...[['1', '土台をえらぶ', '残したい子'], ['2', '素材をえらぶ', '力をわたす子（いなくなる）'], ['3', '相性を見る', '星5つ。合体ノートで正確に'], ['4', '守りの護符', '失敗しても弱くならない'], ['5', '結果', '大成功・成功・ふつう・失敗']].map(([n, t, d]) => h('div', { class: 'flow' }, h('em', {}, n), h('b', {}, t), h('span', {}, d)))),
        h('p', { class: 'sub' }, '受けつぐもの：大成功＝素材の育成値の50%・技の枠+1・性格をえらび直せる／成功＝35%・素材の技を1つもらえる／ふつう＝20%／失敗＝受けつぎなし（土台の育成値が10%へる）。1体につき10回まで。合体するたびに才能が少し上がります。')));
      return;
    }
    const pv = WS.fusionPreview(base, mat, ctx);
    const stars = compatStars(pv.compat);
    const starEl = h('div', { class: 'stars', 'aria-label': `相性 星${stars}` });
    for (let i = 1; i <= 5; i++) starEl.appendChild(h('i', { class: stars >= i ? 'f' : stars >= i - 0.5 ? 'hf' : '' }, '★'));
    const parts = h('div', { class: 'cparts' }, ...pv.parts.map(([l, v]) => h('span', { class: 'cp ' + (v > 0 ? 'p' : 'm') }, pv.noted ? `${l} ${v > 0 ? '+' : ''}${v}` : `${l} ${v > 0 ? '＋' : '−'}`)));
    const G = DB.fusion.grades;
    const odds = h('div', { class: 'oddsbar' }, ...WS.GRADE_ORDER.map((g) => h('i', { style: `width:${(pv.odds[g] * 100).toFixed(1)}%;--c:${G[g].color}`, title: G[g].name }, pv.odds[g] > 0.08 ? (pv.noted ? `${G[g].name} ${Math.round(pv.odds[g] * 100)}%` : G[g].name) : '')));
    view.appendChild(h('div', { class: 'compat' },
      h('div', { class: 'ch' }, h('b', {}, '相性'), starEl, h('span', { class: 'cv' }, pv.noted ? `${pv.compat} / 100` : '（合体ノートに書くと数字が分かる）')),
      parts, odds));
    if (pv.recipe) {
      const r = pv.recipe, known = r.r && (S.flags.discovered[r.r.result] || S.dex[r.r.result]?.caught);
      const nm = known ? DB.species[r.r.result].name : '？？？';
      view.appendChild(h('div', { class: 'recipe' + (r.ready ? ' ready' : '') }, r.ready ? `✦ 合体限定のレシピ！ 成功以上で「${nm}」に生まれ変わる` : `✦ 何かが起こりそうな気配……　足りないもの：${r.missing.join('・')}`));
    }
    if (pv.maxed) view.appendChild(h('div', { class: 'warnline' }, 'この土台は、もう10回合体しました。'));
    const nCharm = itemCount('charm');
    const charm = h('input', { type: 'checkbox', id: 'charmck' });
    if (!nCharm) charm.disabled = true; else charm.checked = !!this.wsCharm;
    charm.addEventListener('change', () => { this.wsCharm = charm.checked; });
    const go = h('button', { class: 'pill red big' }, `合体する（${pv.fee.toLocaleString()}G）`);
    if (pv.maxed || S.money < pv.fee) go.disabled = true;
    go.addEventListener('click', async () => {
      const warns = WS.materialWarnings(mat);
      const ok = await this.confirm(`${monName(mat)}を素材にして、${monName(base)}に合体しますか？\n（${monName(mat)}はいなくなります）`, warns.length ? `素材は ${warns.join('・')} です！` : '');
      if (!ok) return;
      this.runFusion(base, mat, charm.checked && nCharm > 0);
    });
    view.appendChild(h('div', { class: 'fusego' },
      h('label', { class: 'charm' + (nCharm ? '' : ' off'), for: 'charmck' }, charm, `守りの護符をつかう（持っている数 ${nCharm}）`, h('small', {}, '失敗しても育成値がへらない。守ったときだけなくなる')),
      go));
  }

  async runFusion(base, mat, charm) {
    const ov = h('div', { class: 'fuseanim' }, h('div', { class: 'fa l' }, portraitImg(base)), h('div', { class: 'fa r' }, portraitImg(mat)), h('div', { class: 'ring' }), h('div', { class: 'gw' }));
    document.body.appendChild(ov);
    audio.sfx('charge');
    await wait(950);
    audio.sfx('totsu');
    const res = WS.doFusion(base, mat, { charm, ctx: WS.fusionContext(this.w) });
    if (!res.ok) { ov.remove(); audio.sfx('error'); this.w.hud.toast(res.reason, 2); return; }
    const G = DB.fusion.grades[res.grade];
    ov.classList.add('flash');
    const gw = ov.querySelector('.gw');
    gw.textContent = G.name + (res.grade === 'great' ? '！！' : res.grade === 'fail' ? '…' : '！');
    gw.style.color = G.color;
    audio.sfx(res.grade === 'great' ? 'levelup' : res.grade === 'success' ? 'success' : res.grade === 'normal' ? 'coin' : 'error');
    if (res.grade === 'great') setTimeout(() => audio.sfx('cheer'), 300);
    this.wsMat = null;
    await wait(1500);
    ov.remove();
    if (this.w.partner && this.w.partner.mon === base) this.w.swapPartnerModel && this.w.swapPartnerModel();
    this.w.refreshPartnerHud && this.w.refreshPartnerHud();
    this.w.onFused && this.w.onFused(base, res);
    this.fusionResult(base, res);
  }

  fusionResult(base, res) {
    const G = DB.fusion.grades[res.grade];
    const box = h('div', { class: 'modal', style: 'z-index:17;background:rgba(0,0,0,.4)' });
    const win = h('div', { class: 'parch popwin big fuseres' });
    win.appendChild(h('div', { class: 'rg', style: `--c:${G.color}` }, G.name, h('small', {}, `相性 ${res.compat}`)));
    if (res.evolved) {
      const to = DB.species[res.evolved.to];
      win.appendChild(h('div', { class: 'evo' }, `${DB.species[res.evolved.from].name} は「${to.name}」に生まれ変わった！`, res.evolved.first ? h('small', {}, `世界ではじめての発見！ 図鑑に「発見者：${S.player.name}」と残ります`) : ''));
    }
    win.appendChild(h('div', { class: 'row', style: 'gap:1em;align-items:center' }, h('div', { class: 'ic big' }, portraitImg(base)), h('div', { class: 'kv' }, h('b', { style: 'font-size:1.2em' }, monName(base)), h('div', { class: 'sub' }, `${res.matName}の力を受けついだ`))));
    const tbl = h('table', { class: 'chg' }, h('tr', {}, h('th', {}, ''), h('th', {}, '前'), h('th', {}, ''), h('th', {}, 'あと')));
    for (const [l, a, b] of res.changes) tbl.appendChild(h('tr', {}, h('td', {}, l), h('td', {}, String(a)), h('td', {}, '→'), h('td', { class: String(a) !== String(b) ? 'up' : '' }, String(b))));
    win.appendChild(tbl);
    const extra = h('div', {});
    win.appendChild(extra);
    // 成功以上：素材の技を1つもらえる
    if (res.cands.length) {
      extra.appendChild(h('div', { class: 'kv', style: 'margin-top:.6em' }, h('b', {}, '受けつぐ技を1つえらぶ'), h('span', { class: 'sub' }, '（継承の枠があいていれば入る・なければ技の記録へ）')));
      const lst = h('div', {});
      for (const id of res.cands) {
        const s = DB.skills[id];
        const r = h('div', { class: 'skill pick' }, elTag(s.element && s.element !== 'none' ? s.element : 'none'), h('div', { class: 'grow' }, h('div', { class: 'sn' }, s.name), h('div', { class: 'sd' }, s.desc || '')));
        r.addEventListener('click', () => {
          const g = WS.giftSkill(base, id);
          audio.sfx('success');
          this.w.hud.toast(g.slot >= 0 ? `「${s.name}」を継承の枠${g.slot + 1}に入れた` : `「${s.name}」を技の記録に入れた`, 2.2);
          lst.remove(); extra.querySelector('.kv')?.remove();
        });
        lst.appendChild(r);
      }
      extra.appendChild(lst);
    }
    // 大成功：性格をえらび直せる
    if (res.chooseNature) {
      const nat = h('div', { class: 'chips', style: 'margin-top:.3em' });
      for (const [k, v] of Object.entries(NATURES)) {
        const b = h('button', { class: base.stats.nature === k ? 'on' : '' }, `${v.name}（${v.desc}）`);
        b.addEventListener('click', () => { base.stats.nature = k; audio.sfx('select'); [...nat.children].forEach((x) => x.classList.toggle('on', x === b)); });
        nat.appendChild(b);
      }
      extra.append(h('div', { class: 'kv', style: 'margin-top:.6em' }, h('b', {}, '大成功！ 性格をえらび直せる')), nat);
    }
    const close = h('button', { class: 'pill gold' }, 'とじる');
    close.addEventListener('click', () => { audio.sfx('close'); box.remove(); this.main('workshop', { sub: 'fusion', base: base.id }); });
    win.appendChild(h('div', { class: 'btnrow', style: 'justify-content:flex-end;margin-top:.8em' }, close));
    box.appendChild(win);
    document.body.appendChild(box);
  }

  // ---- スキル継承
  wsInherit(view) {
    const base = S.monsters[this.wsBase] || null;
    const mat = S.monsters[this.wsMat] || null;
    const cands = base && mat ? WS.inheritCandidates(base, mat) : [];
    view.appendChild(h('div', { class: 'fuserow' },
      this.monSlot('受けつぐ子（土台）', base, async () => { const m = await this.pickMon('技を受けつぐ子をえらぶ'); if (m) { this.wsBase = m.id; if (this.wsMat === m.id) this.wsMat = null; this.wsSlot = null; this.main('workshop', { sub: 'inherit' }); } }, base ? `継承の枠 ${(base.inherit || []).filter(Boolean).length}/${inheritSlots(base)}` : ''),
      h('div', { class: 'plus' }, '←'),
      this.monSlot('技をわたす子（素材・いなくなる）', mat, async () => {
        const m = await this.pickMon('技をわたす子をえらぶ', { exclude: base ? [base.id] : [], block: (x) => WS.materialBlock(x) || (base && !WS.inheritCandidates(base, x).length ? '受けつげる技がない' : null), note: '素材が覚えている通常の技から1つ。固有スキルは受けつげません。' });
        if (m) { this.wsMat = m.id; this.main('workshop', { sub: 'inherit' }); }
      }, mat ? `受けつげる技 ${cands.length}つ` : '')));
    if (!base) return;
    // 継承の枠
    const n = inheritSlots(base);
    const st = base.stats;
    const conds = [['Lv30で開く', st.level >= 30], ['凸50で開く', (st.totsu || 0) >= 50], ['凸500で開く', (st.totsu || 0) >= 500]].filter((c) => !c[1]).map((c) => c[0]);
    const bonusLeft = DB.fusion.maxSlotBonus - Math.min(DB.fusion.maxSlotBonus, st.slotBonus || 0);
    for (let i = 0; i < bonusLeft; i++) conds.push('合体の大成功で開く');
    if (this.wsSlot != null && this.wsSlot >= n) this.wsSlot = null;
    const slots = h('div', { class: 'islots' });
    const total = Math.min(6, n + conds.length);
    for (let i = 0; i < total; i++) {
      const id = (base.inherit || [])[i];
      if (i >= n) { slots.appendChild(h('div', { class: 'islot lock' }, h('em', {}, `枠${i + 1}`), h('span', {}, '🔒 ' + conds[i - n]))); continue; }
      const s = id && DB.skills[id];
      const el = h('div', { class: 'islot' + (this.wsSlot === i ? ' on' : '') + (id ? '' : ' free') }, h('em', {}, `枠${i + 1}`), s ? h('span', { class: 'sn' }, s.name) : h('span', { class: 'sub' }, this.wsSlot === i ? 'ここに入れる' : 'あき'));
      if (s) {
        const mis = skillList(base).find((x) => x.id === id)?.mismatch;
        if (mis) el.appendChild(h('span', { class: 'mis' }, '相性△'));
        const off = h('button', { class: 'qb', title: '外す（技の記録に残る）' }, '外す');
        off.addEventListener('click', (e) => { e.stopPropagation(); WS.clearSlot(base, i); audio.sfx('click'); this.main('workshop', { sub: 'inherit' }); });
        el.appendChild(off);
      }
      el.addEventListener('click', () => { audio.sfx('click'); this.wsSlot = this.wsSlot === i ? null : i; this.main('workshop', { sub: 'inherit' }); });
      slots.appendChild(el);
    }
    view.append(h('div', { class: 'kv' }, h('b', {}, '継承の枠'), h('span', { class: 'sub' }, '　枠をタップすると、そこに入れる（入っている技は記録へ）。受けついだ技はメニューの「魔獣」→「スキル」でセットできる。')), slots);
    // 素材の技
    if (mat) {
      view.appendChild(h('div', { class: 'kv', style: 'margin-top:.5em' }, h('b', {}, `${monName(mat)}から受けつげる技`)));
      if (!cands.length) view.appendChild(h('div', { class: 'empty', style: 'padding:.8em' }, '受けつげる技がありません（同じ技はもう持っています）'));
      for (const c of cands) {
        const s = DB.skills[c.id], fuel = DB.items[c.fuel];
        const can = S.money >= c.cost && itemCount(c.fuel) > 0;
        const r = h('div', { class: 'skill pick' + (can ? '' : ' lock') }, elTag(s.element && s.element !== 'none' ? s.element : 'none'),
          h('div', { class: 'grow' }, h('div', { class: 'sn' }, s.name, c.mismatch ? h('span', { class: 'mis' }, '相性△ 効果0.7倍') : ''), h('div', { class: 'sd' }, s.desc || '')),
          h('div', { class: 'cost' }, h('span', { class: 'money' }, c.cost.toLocaleString()), h('span', { class: 'fuel' + (itemCount(c.fuel) ? '' : ' no') }, `${fuel.icon}${fuel.name}×1（${itemCount(c.fuel)}）`)));
        r.addEventListener('click', async () => {
          if (!can) { audio.sfx('error'); this.w.hud.toast(S.money < c.cost ? 'お金が足りない' : `${fuel.name}が足りない（${fuel.desc.split('。')[0]}）`, 2.4); return; }
          let slot = this.wsSlot != null ? this.wsSlot : WS.firstFreeSlot(base);
          if (slot < 0) { audio.sfx('error'); this.w.hud.toast('あいている枠がない。入れかえる枠をタップしてね', 2.4); return; }
          const warns = WS.materialWarnings(mat);
          const old = (base.inherit || [])[slot];
          const ok = await this.confirm(`${monName(mat)}の「${s.name}」を、${monName(base)}の枠${slot + 1}に受けつがせますか？\n費用：${c.cost}G ＋ ${fuel.name}×1\n（${monName(mat)}はいなくなります）${old ? `\n※いま入っている「${DB.skills[old].name}」は技の記録へ` : ''}`, [c.mismatch ? 'この技は相性△（効果0.7倍）です' : '', warns.length ? `素材は ${warns.join('・')} です！` : ''].filter(Boolean).join('　'));
          if (!ok) return;
          const res = WS.doInherit(base, mat, c.id, slot);
          if (!res.ok) { audio.sfx('error'); this.w.hud.toast(res.reason, 2); return; }
          audio.sfx('success'); bigWord(`「${s.name}」を受けついだ！`);
          this.wsMat = null; this.wsSlot = null;
          this.w.refreshPartnerHud && this.w.refreshPartnerHud();
          this.main('workshop', { sub: 'inherit' });
        });
        view.appendChild(r);
      }
    }
    // 技の記録
    const recs = base.records || [];
    view.appendChild(h('div', { class: 'kv', style: 'margin-top:.6em' }, h('b', {}, '技の記録'), h('span', { class: 'sub' }, `　外した技はここに残り、${DB.fusion.inherit.recordGold}Gか絆のかけら${DB.fusion.inherit.recordShards}こで枠にもどせる`)));
    if (!recs.length) view.appendChild(h('div', { class: 'sub', style: 'padding:.3em .6em' }, 'まだ記録はありません'));
    for (const id of recs) {
      const s = DB.skills[id];
      const back = (pay) => { const slot = this.wsSlot != null ? this.wsSlot : WS.firstFreeSlot(base); if (slot < 0) { audio.sfx('error'); this.w.hud.toast('あいている枠がない。入れかえる枠をタップしてね', 2.4); return; } const r = WS.restoreRecord(base, id, slot, pay); if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason, 2); return; } audio.sfx('success'); this.w.hud.toast(`「${s.name}」を枠${slot + 1}にもどした`, 1.8); this.main('workshop', { sub: 'inherit' }); };
      const bG = h('button', { class: 'pill ghost sm' }, `もどす ${DB.fusion.inherit.recordGold}G`); bG.addEventListener('click', () => back('gold'));
      const bS = h('button', { class: 'pill ghost sm' }, `もどす 💠${DB.fusion.inherit.recordShards}`); bS.addEventListener('click', () => back('shards'));
      view.appendChild(h('div', { class: 'skill' }, elTag(s.element && s.element !== 'none' ? s.element : 'none'), h('div', { class: 'grow' }, h('div', { class: 'sn' }, s.name), h('div', { class: 'sd' }, s.desc || '')), bG, bS));
    }
  }

  // ---- 見た目（姿見の布・凸の見た目）
  wsLooks(view) {
    const mon = S.monsters[this.wsBase] || null;
    view.appendChild(h('div', { class: 'fuserow' }, this.monSlot('魔獣', mon, async () => { const m = await this.pickMon('見た目を変える魔獣をえらぶ'); if (m) { this.wsBase = m.id; this.main('workshop', { sub: 'looks' }); } }, mon ? `大きさ ${mon.appearance.scale.toFixed(2)}倍` : '')));
    if (!mon) return;
    const vbox = h('div', { class: 'viewer', style: 'width:13em;height:13em' }, h('div', { class: 'rot' }, '指でまわせます'));
    const right = h('div', { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:.6em' });
    view.appendChild(h('div', { class: 'row', style: 'display:flex;gap:1em;align-items:flex-start;margin-top:.6em' }, vbox, right));
    if (this.viewer) this.viewer.dispose();
    this.viewer = new Viewer3D(vbox);
    this.viewer.show(modelUrl(mon.species), { appearance: mon.appearance, sp: DB.species[mon.species] });
    const ap = mon.appearance;
    const lockB = h('button', { class: 'pill ' + (ap.locked ? 'ghost' : 'gold') }, ap.locked ? '固定をはずす' : `姿見の布で固定する（${itemCount('mirror_cloth')}枚）`);
    lockB.addEventListener('click', async () => {
      if (ap.locked) { const ok = await this.confirm('見た目の固定をはずしますか？', '使った姿見の布はもどりません'); if (!ok) return; WS.unlockLooks(mon); audio.sfx('click'); }
      else { const r = WS.lockLooks(mon); if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason === '姿見の布がない' ? '姿見の布がない（古代の布切れから親方が作る）' : r.reason, 2.4); return; } audio.sfx('success'); bigWord('見た目を固定した！'); }
      this.main('workshop', { sub: 'looks' });
    });
    right.appendChild(h('div', { class: 'lookbox' }, h('b', {}, '姿見の布'), h('div', { class: 'sub' }, ap.locked ? '🔒 固定中：合体や凸をしても、模様・色合い・大きさ・部品の形が変わりません。' : '合体や凸をすると、見た目が少し素材に似ることがあります。固定すると変わらなくなります。'), lockB));
    const t = mon.stats.totsu || 0;
    const fxRow = h('div', { class: 'chips' });
    for (const [key, label, need] of [['emblem', '足元の紋章', 100], ['aura', 'オーラ', 500], ['halo', '光輪と光の羽', 1000]]) {
      const on = WS.totsuFxOn(mon, key);
      const b = h('button', { class: on && t >= need ? 'on' : '' }, `${label}：${t >= need ? (on ? '出す' : '出さない') : `${need}凸で出る`}`);
      if (t < need) b.disabled = true;
      b.addEventListener('click', () => { WS.setTotsuFx(mon, key, !on); audio.sfx('click'); if (this.w.partner && this.w.partner.mon === mon) this.w.partner.setTotsu(t); this.main('workshop', { sub: 'looks' }); });
      fxRow.appendChild(b);
    }
    right.appendChild(h('div', { class: 'lookbox' }, h('b', {}, '凸の見た目'), h('div', { class: 'sub' }, `いま ${t}凸。出すか出さないかを選べます（強さは変わりません）。`), fxRow));
  }

  // ---- 合体ノート
  wsNotes(view) {
    const G = DB.fusion.grades;
    const sImg = (id) => { const img = h('img', { alt: '' }); portraits.get('s:' + id, modelUrl(id), { appearance: { hue: 0, pattern: 0, parts: {}, shiny: false, mutation: false, scale: 1 }, sp: DB.species[id] }).then((s) => { if (s) img.src = s; }); return img; };
    const entries = Object.entries(S.notes).sort((a, b) => b[1].n - a[1].n);
    view.appendChild(h('div', { class: 'kv' }, h('b', {}, '合体ノート'), h('span', { class: 'sub' }, '　一度うまくいった組み合わせは、相性の数字が正確に分かり、次から相性+5。')));
    if (!entries.length) view.appendChild(h('div', { class: 'empty', style: 'padding:1em' }, 'まだ合体していません'));
    const grid = h('div', { class: 'notes' });
    for (const [k, n] of entries) {
      const [a, b] = k.split('+');
      if (!DB.species[a] || !DB.species[b]) continue;
      grid.appendChild(h('div', { class: 'note' }, h('span', { class: 'ni' }, sImg(a)), h('span', { class: 'plus' }, '＋'), h('span', { class: 'ni' }, sImg(b)),
        h('div', { class: 'nt' }, h('b', {}, `${DB.species[a].name}＋${DB.species[b].name}`), h('div', { class: 'sub' }, `相性 ${n.best && n.best !== 'fail' ? n.compat : '？'}・${n.n}回`)),
        h('span', { class: 'ng', style: `--c:${G[n.best]?.color || '#999'}` }, G[n.best]?.name || '—')));
    }
    view.appendChild(grid);
    // 合体限定のうわさ
    const recs = DB.fusion.recipes || [];
    const found = recs.filter((r) => S.flags.discovered[r.result] || S.dex[r.result]?.caught).length;
    view.appendChild(h('div', { class: 'kv', style: 'margin-top:.8em' }, h('b', {}, `合体限定の魔獣のうわさ（${found}/${recs.length}）`), h('span', { class: 'sub' }, '　決まった組み合わせと条件で、新しい魔獣に生まれ変わる')));
    for (const r of recs) {
      const d = S.flags.discovered[r.result];
      const known = d || S.dex[r.result]?.caught;
      view.appendChild(h('div', { class: 'rumor' + (known ? ' known' : '') }, h('b', {}, known && DB.species[r.result] ? DB.species[r.result].name : '？？？'), h('span', {}, r.hint), known && d ? h('small', {}, `発見者：${d.name}`) : ''));
    }
  }

  // ---- 親方の店
  wsShop(view) {
    const charm = DB.items.charm;
    let n = 1;
    const num = h('b', { class: 'qn' }, '1');
    const total = h('span', { class: 'money' }, String(charm.price));
    const buy = h('button', { class: 'pill gold' }, '買う');
    const set = (v) => { n = Math.max(1, Math.min(9, v)); num.textContent = String(n); total.textContent = (charm.price * n).toLocaleString(); buy.classList.toggle('poor', S.money < charm.price * n); };
    const qb = (label, fn) => { const b = h('button', { class: 'qb' }, label); b.addEventListener('click', () => { audio.sfx('click'); fn(); }); return b; };
    buy.addEventListener('click', () => { if (S.money < charm.price * n) { audio.sfx('error'); this.w.hud.toast('お金が足りないぞ'); return; } addMoney(-charm.price * n); addItem('charm', n); audio.sfx('coin'); this.w.hud.toast(`守りの護符を${n}こ買った`, 1.6); this.main('workshop', { sub: 'shop' }); });
    view.appendChild(h('div', { class: 'skill shoprow' }, h('div', { style: 'font-size:1.8em' }, charm.icon), h('div', { class: 'grow' }, h('div', { class: 'sn' }, charm.name, h('span', { class: 'sub' }, `　持っている数 ${itemCount('charm')}`)), h('div', { class: 'sd' }, charm.desc)),
      h('div', { class: 'qty' }, qb('−', () => set(n - 1)), num, qb('＋', () => set(n + 1))), total, buy));
    set(1);
    const C = DB.fusion.clothCraft, cl = DB.items.mirror_cloth, need = DB.items[C.need];
    const craft = h('button', { class: 'pill ' + (itemCount(C.need) ? 'gold' : 'ghost') }, `作ってもらう（${C.gold}G）`);
    craft.addEventListener('click', () => { const r = WS.craftCloth(); if (!r.ok) { audio.sfx('error'); this.w.hud.toast(r.reason, 2.4); return; } audio.sfx('success'); bigWord('姿見の布ができた！'); this.main('workshop', { sub: 'shop' }); });
    view.appendChild(h('div', { class: 'skill shoprow' }, h('div', { style: 'font-size:1.8em' }, cl.icon), h('div', { class: 'grow' }, h('div', { class: 'sn' }, cl.name, h('span', { class: 'sub' }, `　持っている数 ${itemCount('mirror_cloth')}`)), h('div', { class: 'sd' }, `${need.name}×1（${itemCount(C.need)}）＋${C.gold}Gで作る。${need.desc}`)), craft));
    const dew = DB.items.forest_dew;
    view.appendChild(h('div', { class: 'skill shoprow lock' }, h('div', { style: 'font-size:1.8em' }, dew.icon), h('div', { class: 'grow' }, h('div', { class: 'sn' }, `${dew.name}（スキル継承の燃料）`, h('span', { class: 'sub' }, `　持っている数 ${itemCount('forest_dew')}`)), h('div', { class: 'sd' }, '世界1の野生の魔獣がときどき落とす（ボスは3つ）。売り物ではない。'))));
  }

  // ---------------------------------------------------------------- 図鑑
  dex(body, arg) {
    const list = h('div', { class: 'list scroll', style: 'flex:1;max-width:46%' });
    const detail = h('div', { class: 'detail scroll' });
    let sel = arg || DEX_ORDER.find((id) => S.dex[id]?.seen) || DEX_ORDER[0];
    const cards = new Map();
    for (const id of DEX_ORDER) {
      const s = DB.species[id], d = S.dex[id] || {};
      const img = speciesImg(id);
      const c = h('div', { class: 'card' + (id === sel ? ' on' : '') + (d.seen ? '' : ' sil') },
        h('span', { class: 'badge', style: '--c:#5a3a14' }, 'No.' + String(s.no).padStart(3, '0')),
        h('div', { class: 'ic' }, img),
        h('div', { class: 'nm' }, d.seen ? s.name : '？？？'),
        h('div', { class: 'dexstage' }, h('i', { class: d.seen ? 'on' : '' }), h('i', { class: d.caught ? 'on' : '' }), h('i', { class: d.best === 'S' ? 'gold' : '' })));
      c.addEventListener('click', () => { audio.sfx('click'); cards.get(sel)?.classList.remove('on'); sel = id; c.classList.add('on'); this.dexDetail(detail, id); });
      cards.set(id, c);
      list.appendChild(c);
    }
    const head = h('div', { class: 'kv', style: 'grid-column:1/-1;font-weight:900;color:#5a3a14' }, `捕獲 ${dexCaughtCount()} / ${DEX_ORDER.length}　（● 発見　● 捕獲　● 最高評価S）`);
    list.prepend(head);
    body.append(list, detail);
    this.dexDetail(detail, sel);
  }

  dexDetail(el, id) {
    el.innerHTML = '';
    if (this.viewer) { this.viewer.dispose(); this.viewer = null; }
    const s = DB.species[id], d = S.dex[id] || {};
    const vbox = h('div', { class: 'viewer' }, h('div', { class: 'rot' }, d.seen ? '指でまわせます' : 'まだ見つけていない'));
    const stage = d.best === 'S' ? '最高評価で捕獲' : d.caught ? '捕獲' : d.seen ? '発見' : '未発見';
    const info = h('div', { style: 'flex:1;min-width:0' },
      h('div', { class: 'kv' }, 'No.' + String(s.no).padStart(3, '0')),
      h('div', { style: 'font-size:1.35em;font-weight:900' }, d.seen ? (s.title ? s.title + ' ' : '') + s.name : '？？？'),
      d.seen ? h('div', { class: 'tagrow', style: 'margin:.3em 0' }, elTag(s.element), roleTag(s.role), s.badge ? h('span', { class: 'tag c', style: '--c:#B8860B' }, '★ ' + s.badge) : '') : '',
      h('div', { class: 'kv' }, h('b', {}, '登録　'), stage, d.caught ? `（${d.count}体）` : ''),
      h('div', { class: 'dexstage', style: 'margin:.3em 0' }, h('i', { class: d.seen ? 'on' : '' }), h('i', { class: d.caught ? 'on' : '' }), h('i', { class: d.best === 'S' ? 'gold' : '' })),
      h('div', { class: 'kv', style: 'font-size:.8em;color:#6b5543' }, '● 発見　● 捕獲　● 最高評価(S)で捕獲'));
    el.appendChild(h('div', { class: 'row' }, vbox, info));
    this.viewer = new Viewer3D(vbox);
    this.viewer.show(modelUrl(id), { appearance: { hue: 0, pattern: 0, parts: {}, shiny: false, mutation: false, scale: 1 }, sp: s, silhouette: !d.seen });
    if (d.seen) {
      el.appendChild(h('div', { class: 'kv' }, h('b', {}, '出会える所　'), s.habitat));
      el.appendChild(h('div', { class: 'kv' }, h('b', {}, '捕獲のコツ　'), s.tips));
      if (d.caught) {
        el.appendChild(h('div', { class: 'lore' }, s.lore));
        el.appendChild(h('div', { class: 'kv' }, h('b', {}, '固有スキル　'), DB.skills[s.skills[0]].name, '：', DB.skills[s.skills[0]].desc));
        el.appendChild(h('div', { class: 'kv' }, h('b', {}, '系統　'), lineName(s.line)));
        const disc = S.flags.discovered?.[id];
        if (disc) el.appendChild(h('div', { class: 'kv' }, h('b', {}, '発見者　'), `${disc.name}（合体限定の新種をはじめて生み出した人）`));
      } else el.appendChild(h('div', { class: 'lore' }, '捕まえると、くわしい説明が読めます。'));
    } else {
      const hintTxt = s.kind === 'gacha' ? '街の東の通りの「ガチャの機械」から、ごくまれに出てくるという…'
        : s.raid ? '街の掲示板の「天の大祭壇（レイド）」に、週ごとにあらわれるという。ゲットできるのは、しずめた20人の中の1人だけ…'
        : s.final ? '世界8の魔竜王をたおすと開く「蝕の門」の先、蝕の神殿で待っているという…'
        : s.kind === 'boss' ? (s.multi ? `世界${s.world}の強敵。街の掲示板の募集から挑めるという…` : `世界${s.world}の奥にいるという…`)
        : 'まだ出会っていない魔獣。時間や天気を変えて探してみよう。';
      el.appendChild(h('div', { class: 'lore' }, hintTxt));
    }
  }

  // ---------------------------------------------------------------- 持ち物
  items(body) {
    const list = h('div', { class: 'scroll', style: 'flex:1' });
    const ids = Object.keys(S.items).filter((k) => S.items[k] > 0 && DB.items[k]);
    if (!ids.length) list.appendChild(h('div', { class: 'empty' }, '何も持っていません'));
    for (const id of ids) {
      const it = DB.items[id];
      const row = h('div', { class: 'skill' }, h('div', { style: 'font-size:1.8em' }, it.icon), h('div', { class: 'grow' }, h('div', { class: 'sn' }, `${it.name}　×${S.items[id]}`), h('div', { class: 'sd' }, it.desc)));
      if (it.kind === 'heal' || it.kind === 'revive') {
        const b = h('button', { class: 'pill green' }, 'つかう');
        b.addEventListener('click', () => this.useHeal(id));
        row.appendChild(b);
      }
      if (it.kind === 'food' || it.kind === 'train') {
        const b = h('button', { class: 'pill' }, 'あげる');
        b.addEventListener('click', () => { audio.sfx('click'); this.main('monsters', { id: S.active, open: 'feed' }); });
        row.appendChild(b);
      }
      if (it.kind === 'totsu') {
        const b = h('button', { class: 'pill gold' }, '凸に使う');
        b.addEventListener('click', () => { audio.sfx('click'); this.main('monsters', { id: S.active, open: 'totsu' }); });
        row.appendChild(b);
      }
      if (it.kind === 'junk' || it.kind === 'ticket') row.appendChild(h('span', { class: 'sub', style: 'white-space:nowrap' }, it.kind === 'junk' ? `交換機で ${it.sell}G` : 'ガチャの機械で使う'));
      if (it.kind === 'lantern') {
        const on = currentLantern().id === id;
        const b = h('button', { class: 'pill ' + (on ? 'gold' : 'ghost') }, on ? 'つかう中' : 'これをつかう');
        if (on) b.disabled = true;
        b.addEventListener('click', () => { audio.sfx('select'); setLantern(id); this.main('items'); });
        row.appendChild(b);
      }
      list.appendChild(row);
    }
    body.appendChild(list);
  }

  async useHeal(id) {
    const it = DB.items[id];
    const cands = partyMons().filter((m) => (it.kind === 'revive' ? curHp(m) <= 0 : curHp(m) > 0 && curHp(m) < calcStats(m).hp));
    if (!cands.length) { audio.sfx('error'); this.w.hud.toast(it.kind === 'revive' ? 'たおれた魔獣はいない' : 'みんな元気です'); return; }
    const m = cands[0];
    useItem(id);
    m.hp = Math.min(calcStats(m).hp, curHp(m) + Math.round(calcStats(m).hp * it.heal));
    if (m.hp >= calcStats(m).hp) healFull(m);
    audio.sfx('heal');
    this.w.hud.toast(`${monName(m)}が元気になった！`);
    if (this.w.partner && this.w.partner.mon === m) this.w.fx.rise(this.w.partner.pos, { color: 0xb6ff7a, count: 20 });
    this.main('items');
  }

  // ---------------------------------------------------------------- あそびかた
  help(body, page = 0) {
    const pages = HELP;
    const nav = h('div', { class: 'scroll', style: 'width:12em;flex:none;display:flex;flex-direction:column;gap:.4em' });
    const view = h('div', { class: 'scroll lore', style: 'flex:1;font-size:1em' });
    const show = (i) => {
      view.innerHTML = '';
      view.appendChild(h('h3', { style: 'margin:.1em 0 .5em' }, pages[i][0]));
      for (const p of pages[i][1]) view.appendChild(h('p', { style: 'margin:.35em 0', html: p }));
      [...nav.children].forEach((b, k) => b.classList.toggle('gold', k === i));
    };
    pages.forEach((p, i) => { const b = h('button', { class: 'pill ghost', style: 'font-size:.85em' }, p[0]); b.addEventListener('click', () => { audio.sfx('click'); show(i); }); nav.appendChild(b); });
    body.append(nav, view);
    show(page);
  }

  // ---------------------------------------------------------------- 設定
  settings(body) {
    const st = S.settings;
    const box = h('div', { class: 'scroll', style: 'flex:1;display:flex;flex-direction:column;gap:.9em' });
    // 魔獣使いのカード（ランク・称号）
    const tier = DB.ranks.tiers[Math.min(S.rank.tier, DB.ranks.tiers.length - 1)];
    const tsel = h('select', { class: 'fsel', 'aria-label': '名前の下に出す称号' });
    tsel.appendChild(h('option', { value: '' }, '（出さない）'));
    for (const t of S.titles) { const o = h('option', { value: t }, t); if (S.player.title === t) o.selected = true; tsel.appendChild(o); }
    tsel.addEventListener('change', () => { S.player.title = tsel.value; audio.sfx('select'); });
    box.appendChild(h('div', { class: 'profile' },
      h('div', { class: 'pn' }, h('small', {}, S.player.title || '　'), S.player.name),
      h('div', { class: 'pr' }, h('span', { class: 'rbadge', style: `--c:${tier.color}` }, `${tier.name}ランク`), `　ランク戦 ${S.rank.wins}勝${S.rank.losses}敗`, S.rank.tier < 4 ? `・ポイント ${S.rank.pts}/${DB.ranks.points.need}` : ''),
      h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, '称号'), S.titles.length ? tsel : h('span', { class: 'sub' }, 'まだ称号はありません（ランク戦で昇格するともらえる）'))));
    box.appendChild(h('div', { class: 'btnrow' },
      h('button', { class: 'pill', onclick: () => { audio.sfx('click'); this.main('help'); } }, 'あそびかた'),
      h('button', { class: 'pill ghost', onclick: () => { audio.sfx('open'); openTalkLog(); } }, '会話のログ')));
    const slider = (label, key, fn) => {
      const inp = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: st[key], style: 'width:16em' });
      inp.addEventListener('input', () => { st[key] = +inp.value; fn(+inp.value); });
      return h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, label), inp);
    };
    box.appendChild(slider('BGM', 'bgm', (v) => audio.setVolume('bgm', v)));
    box.appendChild(slider('効果音', 'sfx', (v) => { audio.setVolume('sfx', v); audio.sfx('click'); }));
    const cam = h('input', { type: 'range', min: 0.4, max: 2, step: 0.1, value: st.camSens, style: 'width:16em' });
    cam.addEventListener('input', () => { st.camSens = +cam.value; });
    box.appendChild(h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, 'カメラの速さ'), cam));
    // 小さな地図の向き：北が上（ふつう）／進む向き（カメラの向き）が上
    const mm = h('div', { class: 'chips' });
    for (const [k, label] of [['north', '北が上'], ['heading', '進む向きが上']]) {
      const b = h('button', { class: (st.miniMode || 'north') === k ? 'on' : '' }, label);
      b.addEventListener('click', () => { st.miniMode = k; audio.sfx('click'); this.main('settings'); });
      mm.appendChild(b);
    }
    box.appendChild(h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, '小さな地図'), mm));
    const q = h('div', { class: 'chips' });
    for (const [k, label] of [['auto', 'おまかせ'], ['high', 'きれい'], ['low', '軽い']]) {
      const b = h('button', { class: st.quality === k ? 'on' : '' }, label);
      b.addEventListener('click', () => { st.quality = k; engine.setQuality(k); audio.sfx('click'); this.main('settings'); });
      q.appendChild(b);
    }
    box.appendChild(h('div', { class: 'kv' }, h('b', { style: 'display:inline-block;width:8em' }, '画質'), q));
    const W = S.world;
    box.appendChild(h('div', { class: 'kv' }, h('b', {}, 'プレイ時間　'), `${Math.floor(S.playSec / 3600)}時間${Math.floor(S.playSec / 60) % 60}分`, '　', h('b', {}, 'いまの天気　'), `${WEATHER_NAMES[W.weather]}`));
    const row = h('div', { class: 'btnrow' },
      h('button', { class: 'pill green', onclick: () => { save(); audio.sfx('coin'); this.w.hud.toast('セーブしました'); } }, 'セーブする'),
      h('button', { class: 'pill ghost', onclick: async () => { save(); this.close(); const { goTitle } = await import('../main.js'); goTitle(); } }, 'タイトルへ'),
      h('button', { class: 'pill red', onclick: async () => { const ok = await this.confirm('セーブデータを消して、はじめからにしますか？', '消したデータはもどせません'); if (ok) { deleteSave(); location.reload(); } } }, 'データを消す'));
    box.appendChild(row);
    box.appendChild(h('div', { class: 'kv', style: 'font-size:.8em;color:#6b5543' }, 'データはこの端末の中に保存されます（自動セーブあり）。'));
    body.appendChild(box);
  }

  // ---------------------------------------------------------------- お店（数を選ぶつまみ・前回と同じものを買う「いつもの」）
  shop(kind = 'baruto') {
    const SHOPS = {
      baruto: { title: 'よろず屋バルト', goods: ['berry', 'nut', 'honey', 'fish', 'pepper', 'manju', 'cactus_jelly', 'dates', 'yakiimo', 'kourizato', 'deluxe_feed', 'glassball', 'trap_shock', 'trap_sleep', 'trap_box', 'potion', 'tonic', 'power_jerky', 'guard_seed', 'wind_feather', 'wisdom_leaf', 'life_root'] },
      lantern: { title: 'ランタン工房', goods: ['lantern', 'lantern_silver', 'lantern_gold', 'lantern_w1', 'lantern_w2', 'lantern_w3', 'lantern_w4', 'lantern_w5', 'lantern_w6', 'lantern_w7', 'lantern_w8'], craft: true },
      zahar: { title: '探検家ザハルの店', goods: ['trap_shock', 'trap_sleep', 'trap_box', 'cactus_jelly', 'dates', 'potion', 'tonic'] },
    };
    const def = SHOPS[kind] || SHOPS.baruto;
    const keep = this.body ? this.body.querySelector('.shoplist')?.scrollTop : 0;
    const w = this.win(def.title, h('span', { class: 'money', style: 'font-family:var(--font);font-size:.6em;margin-left:auto;margin-right:3.8em' }, S.money.toLocaleString()));
    const body = h('div', { class: 'body' });
    w.appendChild(body);
    this.body = body;
    const list = h('div', { class: 'scroll shoplist', style: 'flex:1' });
    const last = S.prefs.shopLast[kind];
    const lastIt = last && DB.items[last.id];
    if (lastIt && unlocked(lastIt.unlock)) {
      const b = h('button', { class: 'pill green' }, `いつもの：${lastIt.name} ×${last.n}`, h('span', { class: 'money', style: 'margin-left:.6em;color:#fff' }, (lastIt.price * last.n).toLocaleString()));
      b.addEventListener('click', () => this.buy(kind, lastIt, last.n));
      list.appendChild(h('div', { class: 'usualrow' }, b, h('span', { class: 'sub' }, '前に買ったものを、同じ数だけ買う')));
    }
    for (const id of def.goods) {
      const it = DB.items[id];
      if (!it) continue;
      const ok = unlocked(it.unlock);
      const icon = it.kind === 'lantern' ? h('div', { class: 'lanicon', style: `--c:${it.color}` }, h('i')) : h('div', { style: 'font-size:1.8em' }, it.icon);
      const row = h('div', { class: 'skill shoprow' + (ok ? '' : ' lock') }, icon,
        h('div', { class: 'grow' }, h('div', { class: 'sn' }, ok ? it.name : '？？？', h('span', { class: 'sub' }, ok ? `　持っている数 ${itemCount(id)}` : '')), h('div', { class: 'sd' }, ok ? it.desc : (it.lockText || 'まだ売っていない'))));
      if (ok) {
        let n = 1;
        const num = h('b', { class: 'qn' }, '1');
        const total = h('span', { class: 'money' }, String(it.price));
        const buy = h('button', { class: 'pill gold' }, '買う');
        const set = (v) => { n = Math.max(1, Math.min(99, v)); num.textContent = String(n); total.textContent = (it.price * n).toLocaleString(); buy.classList.toggle('poor', S.money < it.price * n); };
        const qb = (label, fn) => { const b = h('button', { class: 'qb' }, label); b.addEventListener('click', () => { audio.sfx('click'); fn(); }); return b; };
        row.append(h('div', { class: 'qty' }, qb('−', () => set(n - 1)), num, qb('＋', () => set(n + 1)), qb('×10', () => set(n === 1 ? 10 : n + 10))), total, buy);
        buy.addEventListener('click', () => this.buy(kind, it, n));
        set(1);
      }
      list.appendChild(row);
    }
    if (def.craft) {
      // 材料からの手作り：各世界の素材とお金で、ランタンを少し安く作れる
      const RECIPES = [
        { out: 'lantern_silver', need: { obsidian_shard: 2, lantern: 1 }, gold: 80, unlock: 'boss1', from: '世界2「ヴァルカ火山」', lock: '世界1のボスを倒すと作れるようになる' },
        { out: 'lantern_w2', need: { lava_orb: 1, obsidian_shard: 1, yunohana: 1 }, gold: 100, unlock: 'boss1', from: '世界2「ヴァルカ火山」', lock: '世界1のボスを倒すと作れるようになる' },
        { out: 'lantern_gold', need: { sand_gold: 3, lantern_silver: 1 }, gold: 160, unlock: 'boss2', from: '世界3「サブラの砂海」', lock: '世界2のボスを倒すと作れるようになる' },
        { out: 'lantern_w3', need: { mirage_shard: 1, sand_gold: 2 }, gold: 110, unlock: 'boss2', from: '世界3「サブラの砂海」', lock: '世界2のボスを倒すと作れるようになる' },
        { out: 'lantern_w4', need: { ice_shard: 1, snow_cotton: 2 }, gold: 120, unlock: 'boss3', from: '世界4「ニヴェの雪原」', lock: '世界3のボスを倒すと作れるようになる' },
        { out: 'lantern_w5', need: { pearl: 1, seaweed: 2, coral_shard: 1 }, gold: 130, unlock: 'boss4', from: '世界5「マーレの群島」', lock: '世界4のボスを倒すと作れるようになる' },
        { out: 'lantern_w6', need: { glow_ore: 2, glowmoss: 1, geode_shard: 1 }, gold: 140, unlock: 'boss5', from: '世界6「ジオードの地底洞」（光る鉱石は採掘でも手に入る）', lock: '世界5のボスを倒すと作れるようになる' },
        { out: 'lantern_w7', need: { sky_feather: 1, cloud_piece: 2, thunder_crystal: 1 }, gold: 150, unlock: 'boss6', from: '世界7「ゼフィラの空島」（雷の結晶は、雷が落ちた光る岩のそばでも見つかる）', lock: '世界6のボスを倒すと作れるようになる' },
        { out: 'lantern_w8', need: { abyss_iron: 1, violet_ember: 2 }, gold: 160, unlock: 'boss7', from: '世界8「ネザリアの魔界」（紫炎のかけらは、紫炎の荒野でも見つかる）', lock: '世界7のボスを倒すと作れるようになる' },
      ];
      list.appendChild(h('div', { class: 'sub', style: 'margin:.8em 0 .3em' }, '🔨 材料からの手作り（工房の奥）'));
      for (const R of RECIPES) {
        const it = DB.items[R.out];
        const okUnlock = unlocked(R.unlock);
        const have = Object.entries(R.need).every(([id, n]) => itemCount(id) >= n) && S.money >= R.gold;
        const needTxt = Object.entries(R.need).map(([id, n]) => `${DB.items[id]?.name || id}×${n}（${itemCount(id)}）`).join('・');
        const icon = h('div', { class: 'lanicon', style: `--c:${it.color}` }, h('i'));
        const make = h('button', { class: 'pill gold' + (have ? '' : ' poor') }, '作る');
        make.addEventListener('click', () => {
          if (!okUnlock) { audio.sfx('error'); return; }
          if (!have) { audio.sfx('error'); this.w.hud.toast('材料かお金が足りないよ', 1.8); return; }
          for (const [id, n] of Object.entries(R.need)) addItem(id, -n);      // 材料は必要な数だけへる（useItem は1つずつ）
          addMoney(-R.gold); addItem(R.out, 1);
          audio.sfx('success');
          this.w.hud.toast(`${it.name}ができた！`, 1.6);
          this.shop(kind);
        });
        list.appendChild(h('div', { class: 'skill shoprow' + (okUnlock ? '' : ' lock') }, icon,
          h('div', { class: 'grow' }, h('div', { class: 'sn' }, okUnlock ? `${it.name}を作る` : '？？？', h('span', { class: 'sub' }, okUnlock ? `　持っている数 ${itemCount(R.out)}` : '')),
            h('div', { class: 'sd' }, okUnlock ? `${needTxt}＋${R.gold}G。素材は${R.from}の魔獣がときどき落とす。` : R.lock)),
          okUnlock ? h('span', { class: 'money' }, String(R.gold)) : '', okUnlock ? make : ''));
      }
    }
    body.appendChild(list);
    if (keep) list.scrollTop = keep;
  }

  buy(kind, it, n) {
    const cost = it.price * n;
    if (S.money < cost) { audio.sfx('error'); this.w.hud.toast('お金が足りないよ'); return; }
    addMoney(-cost); addItem(it.id, n);
    S.prefs.shopLast[kind] = { id: it.id, n };
    audio.sfx('coin');
    this.w.hud.toast(`${it.name}を${n}こ買った`, 1.4);
    this.w.onBuy && this.w.onBuy(it.id, n);
    this.shop(kind);
  }
}

const HELP = [
  ['うごかす', ['画面の<b>左下</b>をさわると移動スティックが出ます。大きく倒すと<b>走り</b>、少しだけ倒すと<b>歩き</b>。', '画面の<b>右側をなぞる</b>とカメラがまわり、2本の指でつまむと近づいたり離れたりします。', '人や物の近くで<b>「話す」「調べる」</b>のボタンが出ます。', '会話は<b>タップ</b>で進み、<b>長押し</b>のあいだ早送り。前に読んだ会話は「<b>スキップ</b>」、読み返すときは「<b>ログ</b>」。', 'キーボード：WASDで移動（Shiftで歩く）、Eで話す、J攻撃、K/Lスキル、Space回避、F捕獲、U固有スキル、1・2で交代、M地図、Tabメニュー。']],
  ['交代', ['戦いの中、左上の<b>仲間の顔</b>を押すと、その子と交代します（キーボードは1・2）。', '交代は<b>5秒に1回</b>。顔のまわりの暗い円が待ち時間です。<b>眠っていても、ひるんでいても</b>交代できます。', '戻った子の体力はそのまま。交代するとゲージは半分を引きつぎます。', '相手の名前の横が<b>◎ばつぐん</b>になる子に交代すると有利です。']],
  ['魔獣工房', ['世界1のボスを倒すと、街の北西の<b>魔獣工房</b>（親方ゴルド）が開きます。メニューの「<b>工房</b>」からも使えます。', '<b>合体</b>：残したい子（<b>土台</b>）と、力をわたす子（<b>素材</b>）をえらびます。土台の種類・見た目・レベル・凸・固有スキルはそのまま。素材はいなくなります。', '属性・役割・系統の<b>相性</b>（星5つ）がいいほど大成功しやすい。大成功＝育成値50%・技の枠+1・性格をえらび直せる／成功＝35%・技を1つ／ふつう＝20%／失敗＝土台の育成値が10%へる（<b>守りの護符</b>で防げる）。', '1体につき<b>10回</b>まで。一度うまくいった組み合わせは<b>合体ノート</b>に残り、相性が正確に分かります。', '決まった組み合わせと条件で、新しい魔獣に生まれ変わる「<b>合体限定</b>」のうわさも……。']],
  ['スキル継承・見た目', ['<b>スキル継承</b>：素材が覚えている通常の技を1つ、<b>継承の枠</b>に入れます（はじめ1枠、Lv30・凸50・凸500で増える）。お金と世界の素材（世界1は<b>森のしずく</b>）を使い、素材はいなくなります。', '魔獣の属性と<b>反発する技</b>（例：火の魔獣に水の技）や、回復役の大技は「<b>相性△</b>」で効果0.7倍。', '外した技は<b>技の記録</b>に残り、お金か<b>絆のかけら</b>で戻せます。', '<b>姿見の布</b>：かけた子の模様・色合い・大きさ・部品の形が、合体や凸で変わらなくなります。凸の紋章・オーラ・光輪は、出すか出さないかを選べます。']],
  ['ランク戦', ['闘技場の受付<b>キーナ</b>から。見習い→銅→銀→金→王者。', '<b>練習相手</b>（8人）に勝つとランクポイント＋10〜30（相手が強いほど多い）、負けると−5。<b>100</b>で<b>門番</b>に挑めます。', '門番に勝つと<b>昇格</b>：称号・バッジ・ごほうび。銅の門番は世界1のボスのあとに挑めます。称号はメニューの「設定」で、名前の下に出すものをえらべます。', '相手の魔獣使いは2〜3体を順番に出してきます。うまい人ほど、こちらの構えを見てよけたり、相性のいい子に交代したりします。']],
  ['ボックス', ['メニューの「魔獣」で、<b>並べかえ</b>（新しい順・レベル・凸・種類）と<b>しぼりこみ</b>（属性・役割・世界・♥・色違い）、名前や技の名前で<b>さがす</b>ことができます。', '魔獣を<b>長押し</b>すると「まとめて操作」。タップで追加して、<b>まとめてえさ</b>・<b>絆のかけらにする</b>（取引所が開くと、まとめて出品も）。', '<b>♥お気に入り</b>・パーティ・色違いは、かけらにする前に確認が出ます。いまの相棒はかけらにできません。']],
  ['ガチャ・交換機', ['街の<b>東の通り</b>（ランタン工房の反対がわ）に<b>ガチャの機械</b>と<b>交換機</b>があります。地図からひとっとびで行けます。', '<b>ガチャ</b>：1回<b>1,000G</b>、10連<b>10,000G</b>（10連は<b>ミシック以上が1つ確定</b>）。<b>ガチャ券</b>でも引けます。カプセルの色がレアリティです：コモン40%・レア30%・ミシック15.9%・レジェンド4%・<b>虹10%</b>・<b>伝説0.1%</b>。', 'コモンとレアは<b>がらくた</b>。ミシックは少し強い道具と<b>絆の星</b>（凸+1）。レジェンドは強い道具（黄金のりんご・万能の霊薬など）と、レジェンドの中のレア枠で<b>絆の大星</b>（凸+5）。', '<b>虹</b>のカプセルからは<b>ケルベルス</b>（9%）か<b>ヘッドレスホースマン</b>（1%）、<b>伝説</b>のカプセルからは<b>キングドラゴン</b>（0.1%）。ガチャでしか会えない魔獣で、いちばん育った子の少し下のレベルで来ます。', '<b>絆の星・絆の大星</b>は、メニューの「魔獣」→「凸」で使います。同じ種類の魔獣がいなくても凸できます。', '<b>交換機</b>：「両替」でがらくたや使わない道具をお金に（道具は買った値段の4割）。「交換」で絆の星5つ→絆の大星、がらくた10こ→ガチャ券。「魔獣使いと交換」では、街の魔獣使いの申し出（毎日かわる）に応じて、魔獣や道具を交換できます。相棒と♥お気に入りの子は出せません。']],
  ['ひとっとび移動', ['右上の<b>小さな地図</b>か「<b>地図</b>」ボタンで大きな地図が開きます。印をさわって「<b>ここへ行く</b>」で、約2秒でその場所の前へ。', '街では、ワープ装置1〜8・闘技場・お店・工房・噴水などへ行けます。', '世界では<b>休み場</b>（キャンプや休み石）に一度ふれると登録され、休み場どうし・世界の入口・（根の門が開いたら）ボスの前へ行けます。', '地図の「<b>街へ帰る</b>」で、どこからでも3秒の詠唱のあと街へ。♡で<b>よく行く所</b>に登録できます。']],
  ['世界2・火山', ['北東のワープ装置2から「<b>ヴァルカ火山</b>」へ（世界1のボスのあと）。', '<b>溶岩の川</b>は玄武岩の<b>飛び石</b>でしか渡れません。約3分ごとに<b>噴火</b>：地鳴り→空から火山弾（<b>赤い円</b>からはなれる）→溶岩が満ちて飛び石が沈む→引くと東に<b>近道の飛び石</b>が出ます。', '<b>温泉</b>につかると、パーティの魔獣が少しずつ回復します。温泉の灯籠は<b>休み場</b>です。', '火口の<b>大扉</b>は、世界2の魔獣を<b>5種類</b>倒して、東の坑道の<b>3つの炉</b>から火種を集めると開きます。', '晴れの日は<b>熱気</b>で火の技が1.1倍（氷は0.9倍）。<b>やけど</b>は少しずつ体力が減る状態です（温泉や回復の技で治る）。', 'ボスのカルデロスは、火の息を吐き終えると<b>胸の炉心</b>が開きます。正面から攻撃（水の技はさらに1.5倍）。']],
  ['世界3・砂漠', ['ワープ装置3から「<b>サブラの砂海</b>」へ（世界2のボスのあと）。港の探検家<b>ザハル</b>が<b>罠</b>の使い方を教えてくれます。', '<b>暑い昼</b>（晴れ・10時半〜15時半）は<b>蜃気楼</b>：幻の泉や、カゲロウギツネの<b>分身</b>（足もとに<b>影がない</b>）が出ます。<b>蜃気楼ランタン</b>をえらんでいると幻が消えます。暑い昼は火の技1.1倍・水の技0.9倍、夜は逆。', '<b>砂嵐</b>のあいだは前が見えにくく、小さな地図も乱れます。砂の中を泳ぐスナザメがふえます。', '<b>オアシスの水</b>につかると魔獣が少しずつ回復。<b>毒沼</b>の水にふれると体力が減ります。', '王墓の<b>扉</b>は、世界3の魔獣を<b>5種類</b>倒して、<b>太陽の石版</b>を3つ（柱廊・毒沼・大階段）集めると開きます。', 'ボスのスコルレクスは、しっぽの<b>円盤が紫に光る</b>と大技の合図。光っているあいだに<b>3回</b>攻撃すると止まり、ひっくり返ります（ダメージ1.5倍）。']],
  ['世界4・雪原', ['ワープ装置4から「<b>ニヴェの雪原</b>」へ（世界3のボスのあと）。', '<b>吹雪</b>のあいだは前が見えにくく、体が冷えて<b>ひえ</b>（足がおそくなる）になります。<b>篝火</b>のそばであたたまるか、<b>ほかほか焼きいも</b>で治ります。火の魔獣は冷えにくい。', '雪の上の<b>足あと</b>をたどると魔獣が見つかります。<b>オーロラランタン</b>を持っていると足あとが光ります。晴れた夜には<b>オーロラ</b>が出て、オーロジカが現れます。', '<b>凍った湖</b>の上はすべります。<b>氷の穴</b>に気をつけて。', '白銀の神殿の<b>扉</b>は、世界4の魔獣を<b>5種類</b>倒して、<b>篝火の薪</b>で3つの篝火（森・洞・尾根）をともすと開きます。', 'ボスのシルヴァロウは、<b>のどの結晶が光る</b>と遠吠えの合図。光っているあいだに<b>3回</b>攻撃すると止まります（火の技は1.5倍）。体力が半分を切ると、遠吠えのときは<b>オーロラの柱</b>の中だけが安全です。']],
  ['世界5・群島', ['ワープ装置5から「<b>マーレの群島</b>」へ（世界4のボスのあと）。', '海は約6分の<b>潮の満ち引き</b>で姿を変えます（右上の<b>潮時計</b>）。<b>干潮</b>のときだけ潮だまりの磯と石の道が現れ、<b>満潮</b>は泳ぐ所がふえます。', '深い所は<b>泳いで</b>進みます。泳いでいるあいだは<b>戦えません</b>（足のつく所まで行こう）。沖のナミノリルカは、桟橋の先で<b>口笛</b>を吹くと寄ってきます。', '<b>ガラス玉</b>を持って立ち止まると、光る物が好きな魔獣（ウミネコ・スミダコ）が近づいてきます。', '深淵の大聖堂の<b>扉</b>は、世界5の魔獣を<b>5種類</b>倒して、干潮のときに<b>潮の鐘</b>を3つ鳴らすと開きます。', 'ボスのマーレディアは、<b>胸の大真珠が光る</b>と大潮の合図。光っているあいだに<b>3回</b>攻撃すると止まります。体力が半分を切ると大聖堂が水に沈み、<b>うずしお</b>が出ます。']],
  ['世界6・地底洞', ['ワープ装置6から「<b>ジオードの地底洞</b>」へ（世界5のボスのあと）。', '暗闇の中は、<b>ランタンの灯りの輪</b>の中だけがよく見えます。右の「<b>灯り</b>」ボタンで灯りを消せます。灯りに寄る・灯りをきらう・灯りで<b>正体がばれる</b>魔獣がいます（晶光ランタンは輪が2倍）。', '光る<b>鉱脈</b>を「掘る」と光る鉱石が手に入ります（しばらくするとまた光る）。<b>にせ鉱脈</b>（バケイシ）に注意。ヤイバカマには近くで「<b>おじぎ</b>」をしてみよう。', '天気：<b>胞子の季節</b>（森がほんのり光る）・<b>地脈の脈動</b>（ときどき洞窟じゅうが光る）・<b>落盤</b>（地面の印から離れよう）。', '鉱脈の心臓の<b>扉</b>は、世界6の魔獣を<b>5種類</b>倒して、<b>灯り台の結晶</b>（回廊・地底湖の小島・大空洞の採掘場）を3つの<b>結晶の灯り台</b>に入れると開きます。', 'ボスのグロウヴァームは、<b>背中の大水晶が順に光る</b>と大閃光の合図。光っているあいだに<b>3回</b>攻撃すると止まり、ひっくり返ります。体力が半分を切ると<b>洞窟の灯りが消えます</b>。']],
  ['世界7・空島', ['ワープ装置7から「<b>ゼフィラの空島</b>」へ（世界6のボスのあと）。', '雲の上の島々を<b>雲の橋</b>がつないでいます。島のふちから先は雲の海（ふちで止まります）。光る輪の<b>上昇気流の台</b>に乗ってしばらく立つと、風に乗って決まった島へ跳べます。', '天気：<b>風</b>（<b>突風</b>で押し流される。風上へはおそく、風下へは速い）・<b>雷雨</b>（地面の<b>黄色い円</b>に雷。<b>光る岩</b>のまわりは特に落ちやすい）・<b>虹</b>（風車の丘から<b>虹の橋</b>がのび、虹の小島へ渡れる）。', '右の「<b>鈴</b>」ボタンで鈴を鳴らすと、驚いて空へ浮いてしまったフワメェの群れが降りてきます。<b>天翔ランタン</b>は高く飛び、空を飛んでいる魔獣にも届きます。', '天空の玉座へは、天の回廊の西のはしの<b>大気流の台</b>から。世界7の魔獣を<b>5種類</b>倒して、3つの小島の<b>風紋</b>を集めると動きます。', 'ボスのストラトスは、<b>両翼の風紋が光る</b>と大旋風の合図。光っているあいだに<b>3回</b>攻撃すると止まり、地面に落ちてきます。体力が半分を切ると<b>空高く</b>舞い上がるので、<b>光る上昇気流の台</b>に乗って翼をねらおう。']],
  ['世界8・魔界', ['ワープ装置8から「<b>ネザリアの魔界</b>」へ（世界7のボスのあと）。谷へは落ちません。谷の向こうへは<b>鎖の吊り橋</b>で渡ります。', '<b>穢れ</b>：黒い霧のたまり・毒の沼・天気「黒い霧」の日にたまり、魔獣たちの<b>体力の上限</b>がけずられます。半分をこえると、戦いの始めが<b>のろい</b>に。<b>浄火台</b>（休み場）にふれるか、右の「<b>浄火</b>」ボタンで清めます（<b>浄火ランタン</b>をえらんでいると強い。光の魔獣がいるとたまりにくい）。', '浄火は近くの黒い霧も晴らし、霧にひそむ<b>ユメクイ</b>が姿を現します。', '天気：<b>黒い霧</b>（穢れがたまる・闇の技が強い）・<b>紫炎の雨</b>（火の技が強い）・<b>赤い月</b>（夜だけ。魔獣が強くなり、<b>色ちがい</b>が出やすい）。', '3つの<b>鎖の封印</b>には<b>番人</b>（ゴウギュウの長・アヤツリの座長・ヤミキバの騎士団長）がいます。倒すか捕まえると<b>封印の鍵</b>。世界8の魔獣を<b>5種類</b>倒して封印を3つ解くと、<b>鎖の大橋</b>の門が開きます。', 'ボスの魔竜王ネザリオンは3段階：体力66%で鎖がはじけて<b>空へ</b>（赤い円に黒炎の火球）→ 33%で戦場が暗くなり、これまでのボスの<b>影</b>が現れて大技を使う → 最後に<b>胸の封印の炎</b>が燃えあがったら、15秒のうちに<b>10回</b>攻撃して「終焉の黒炎」を止めよう。']],
  ['罠', ['世界3の港で探検家ザハルに教わると、画面に「<b>罠</b>」のボタンが出ます（罠を持っているとき・探索中）。どの世界でも使えます。', '<b>しびれ罠</b>：ふんだ野生の魔獣がしばらく<b>しびれて動けなくなる</b>。そのあいだに「戦う」と、しびれたまま戦いが始まります（少しダメージも）。', '<b>ねむり香</b>：置くとけむりが広がり、<b>近くの魔獣が眠ります</b>。眠っている相手は、戦いの始めも眠ったまま。', '<b>好物の箱</b>：においで<b>近くの魔獣を呼び寄せ</b>、夢中で食べているあいだは逃げません。', '罠はザハルの店や、街のよろず屋で買えます。']],
  ['状態異常', ['<b>やけど</b>・<b>どく</b>・<b>のろい</b>：少しずつ体力が減る（これでは倒れない）。どくがいちばん強く、のろいは動きもおそくなる。', '<b>こおり</b>：氷にとじこめられて数秒動けない。攻撃を受けると<b>砕けて</b>少し多くダメージ。', '<b>ひえ</b>：足と技がおそくなる。<b>しびれ</b>：ときどき体が止まる。<b>ねむけ</b>：眠って動けない（攻撃で起きる）。', '<b>めくらまし</b>：攻撃が外れやすい。<b>まどわし</b>：技が出ないことがある。<b>ひるみ</b>：少しのあいだ動けない。', '回復の技の多くは悪い状態を消し、しばらく<b>かかりにくく</b>します。ボスにはかかりにくい。']],
  ['マルチボス', ['世界2のボスを倒すと、街の<b>掲示板</b>に「たたら場」の募集が出ます。2〜4人で挑む強敵で、足りない分は<b>AIの魔獣使い</b>が入ります。', '戦い方は同じ<b>よける箱</b>です。みんなで<b>同じ攻撃</b>をよけて、<b>よけきった人だけ</b>が攻撃できます。', 'HPが<b>一度でもなくなった人は、もどれません</b>（あとは観戦）。全員がたおれるか、<b>15ラウンド</b>のうちに倒せないと負けです。', '倒したら、参加した全員が<b>1回ずつ</b>ランタンを投げられます。確率はどのランタンでも同じで、ボスのレベルが高いほど下がります（たたら巨兵で13%、世界7・8のマルチボスは3%）。', 'ボスを倒した世界ごとに、新しい募集が出ます：幻の都（世界3）・氷河の谷（世界4）・外海の大いかだ（世界5）・水晶城の玉座（世界6）・嵐の雲上闘技場（世界7）・魔将の封印の間（世界8）。']],
  ['たたかう', ['野生の魔獣に近づいて<b>戦う</b>を押すと戦いが始まります（見つかると、相手から向かってくることも）。', '戦いは<b>ラウンド</b>のくり返し。まず<b>相手の番</b>：まん中の白い箱に弾やビームが出ます。スティック（キーボードは矢印・WASD）で<b>灯（ともしび）</b>を動かして、よけきろう！', '当たると<b>チームのHP</b>が減ります。チームのHPは、手持ち（最大3体）のHPの合計です。0になると負け。', 'よけきったら<b>こっちの番</b>。<b>こうげき</b>を押すと、手持ちのみんなで攻撃します（3回に1回は固有の技で強く出ます）。', '<b>アタッカー</b>はダメージの主役、<b>タンク</b>はHPが高く、1体いるごとに受けるダメージが15%へります。<b>ヒーラー</b>は攻撃のかわりにチームのHPを回復します。', '弾の色は属性。火はやけど、氷は灯がおそく、地はしびれ、闇は動きが逆に、光は目くらまし、風は灯が飛ばされ、木は相手が回復します。', '相手の名前の横の<b>ばつぐん</b>・<b>いまひとつ</b>は属性の相性です。ボスに負けたら「<b>もう一度挑む</b>」で、回復してボスの前からやり直せます。']],
  ['捕まえる', ['相手の魔獣を<b>倒したあと</b>に、ランタンを<b>1回だけ</b>投げられます。', 'ランタンから<b>出てきたら、今回はゲットできません</b>（その子はいなくなります）。', '<b>レベルが高い相手ほど、捕まえにくく</b>なります（ふつうのランタンで、世界1の野生は4〜6割、世界4のボスは12%、世界8のボスは3%）。ランタンをえらぶときに、ゲットできる確率が出ます。', 'ランタンは投げると1つなくなります。街の<b>ランタン工房</b>で買えます。銀灯・金灯は捕まえやすく、世界限定のランタンはその世界でよく効きます。', '<b>色違い</b>（100体に1体くらい）は強さが2倍ですが、捕まえられる確率は半分です。マルチボスは、どのランタンでも同じ確率です（相手のレベルで決まります）。', '捕まえた子には<b>個体差</b>（HP・アタックがそれぞれ0〜20%強い）があります。捕まえるまで中身はわかりません。']],
  ['育てる', ['メニューの<b>魔獣</b>から、えさ・特訓・スキルの付け替えができます。', '<b>えさ</b>：けいけんちが上がります。種類ごとに<b>大好物</b>があり、喜びます。', '<b>特訓</b>：お金を使って、<b>HP</b>か<b>アタック</b>の育成値を上げます（上限はレベルで上がる）。', 'レベルが上がると新しい<b>スキル</b>を覚えます。2つまでセットできます。']],
  ['凸（とつ）', ['同じ種類の魔獣を合わせると<b>凸</b>が1つ増え、HPとアタックが上がります（最大1000凸）。素材が<b>色違い</b>なら結果もかならず色違いになり、個体差は高いほうを受けつぎます。ガチャの<b>絆の星</b>（+1）・<b>絆の大星</b>（+5）でも凸できます。', '凸ボーナス ＝ 0.12 × log2(1＋凸数÷8)。1凸 +2%、10凸 +14%、100凸 +45%、1000凸 +84%。', '<b>100凸</b>で足元に紋章、<b>500凸</b>でオーラ、<b>1000凸</b>で光輪と光の羽。']],
  ['属性', ['火→木→水→火、風→地→氷→風、光⇄闇。矢印の先の相手に<b>1.5倍</b>、逆は<b>0.7倍</b>。', '光と闇はおたがいに強い（1.5倍）。']],
  ['昼と夜・天気', ['世界は約12分で朝→昼→夕→夜とめぐります。天気も晴れ・雨・霧・風と変わります。', '時間と天気で出てくる魔獣が変わります。<b>図鑑</b>の「出会える所」を見てみよう。', '世界1の<b>休み場</b>（キャンプ・休み石）で休むと時間を進められ、魔獣も元気になります。']],
  ['世界1と根の門', ['世界1「フェルンの野」では、<b>5種類</b>の魔獣を倒すと奥の<b>根の門</b>が開きます（捕まえた種も数えます）。', '門の先の大樹の広場には、ボスの<b>花冠の獅子王</b>が眠っています。倒すと世界2のワープ装置が開き、捕獲にも挑戦できます。']],
];
