// 画面の表示（HUD）：相棒の札・仲間の顔（交代）・目標・時計・ボタン・会話（長押しで早送り・スキップ・ログ）・ヒント
import { h, wait } from '../core/util.js';
import { input } from '../core/input.js';
import { audio } from '../core/audio.js';
import { ELEMENTS } from '../game/data.js';
import { wasRead, markRead } from '../game/state.js';

/** 会話のログ（最近の80行。メニューの設定からも読める） */
export const talkLog = [];
function logLine(who, text) { talkLog.push({ who, text }); if (talkLog.length > 80) talkLog.splice(0, talkLog.length - 80); }
function hashLines(lines) {
  let s = '';
  for (const ln of lines) s += (typeof ln === 'string' ? ln : (ln.who || '') + ':' + ln.text) + '|';
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; }
  return 't' + x.toString(36) + s.length;
}

/** 会話のログを開く（上に重ねて出す） */
export function openTalkLog() {
  const box = h('div', { class: 'modal talklog-modal', style: 'z-index:24' });
  const list = h('div', { class: 'scroll talklog' });
  if (!talkLog.length) list.appendChild(h('div', { class: 'empty' }, 'まだ会話がありません'));
  for (const l of talkLog) list.appendChild(h('div', { class: 'tl' + (l.choice ? ' ch' : '') }, l.who ? h('b', {}, l.who) : '', h('span', {}, l.text)));
  const close = h('button', { class: 'pill ghost' }, 'とじる');
  const win = h('div', { class: 'parch talklog-win' }, h('h3', {}, '会話のログ'), list, h('div', { class: 'btnrow', style: 'justify-content:flex-end' }, close));
  box.appendChild(win);
  const done = () => { audio.sfx('close'); box.remove(); };
  close.addEventListener('click', (e) => { e.stopPropagation(); done(); });
  box.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (e.target === box) done(); });
  document.body.appendChild(box);
  setTimeout(() => { list.scrollTop = list.scrollHeight; }, 0);
  return box;
}

export class HUD {
  constructor(root) {
    this.root = h('div', { class: 'hud' });
    root.appendChild(this.root);
    const R = this.root;
    // 相棒の札
    this.plate = h('div', { class: 'plate parch' },
      this.portrait = h('div', { class: 'portrait' }),
      h('div', { class: 'info' },
        this.pname = h('div', { class: 'pname' }, ''),
        this.hpbar = h('div', { class: 'bar hp' }, this.hpGhost = h('i', { class: 'ghost' }), this.hpFill = h('i')),
        this.spbar = h('div', { class: 'bar sp' }, this.spFill = h('i')),
      ));
    this.plate.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (this.plate.classList.contains('unique')) { input.press('unique'); setTimeout(() => input.release('unique'), 50); } else this.onPlate && this.onPlate(); });
    this.quest = h('div', { class: 'quest night' });
    this.quest.addEventListener('click', () => { if (this.mode === 'explore' && this.onMap) { audio.sfx('open'); this.onMap('goal'); } });
    this.clock = h('div', { class: 'clock night pass' });
    // ほかのプレイヤーの人数（押すと一覧）。街と世界だけ出る（setPeople）
    this.btnPeople = h('button', { class: 'peoplebtn', 'aria-label': 'この世界のプレイヤー' }, this.peopleN = h('b', {}, '1'));
    this.btnPeople.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.6"/><path d="M1.8 20c.6-4.2 3.6-6.6 7.2-6.6s6.6 2.4 7.2 6.6z"/><circle cx="17" cy="9" r="2.9" opacity=".75"/><path d="M15.6 13.7c.5-.1 1-.2 1.4-.2 3 0 5.2 2 5.6 5.6h-4.4c-.4-2.2-1.3-4-2.6-5.4z" opacity=".75"/></svg>');
    this.btnPeople.style.display = 'none';
    this.btnPeople.addEventListener('click', () => { audio.sfx('open'); this.onPeople && this.onPeople(); });
    this.topbtns = h('div', { class: 'topbtns' },
      this.btnPeople,
      this.btnMap = h('button', {}, '地図'),
      this.btnDex = h('button', {}, '図鑑'),
      this.btnMon = h('button', {}, '魔獣'),
      this.btnMenu = h('button', {}, 'メニュー'));
    this.btnMap.addEventListener('click', () => { audio.sfx('open'); this.onMap && this.onMap(); });
    this.btnDex.addEventListener('click', () => { audio.sfx('open'); this.onDex && this.onDex(); });
    this.btnMon.addEventListener('click', () => { audio.sfx('open'); this.onMonsters && this.onMonsters(); });
    this.btnMenu.addEventListener('click', () => { audio.sfx('open'); this.onMenu && this.onMenu(); });
    this.mini = h('div', { class: 'mini' }, h('span', { class: 'tap' }, '地図'));
    this.mini.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.mini.addEventListener('click', () => { if (this.mode === 'explore' && this.onMap) { audio.sfx('open'); this.onMap(); } });
    this.tgt = h('div', { class: 'tgt night pass' }, this.tname = h('div', { class: 'tname' }), h('div', { class: 'bar' }, this.tFill = h('i')), this.tweak = h('div', { class: 'weak' }, 'よわっている！'));
    // ボタン
    const gem = (cls, c, label, name, style) => {
      const b = h('button', { class: 'gem ' + cls, style: `--c:${c};${style}` }, h('span', { class: 'lb' }, label), h('small'), h('span', { class: 'cd' }));
      input.bindButton(b, name);
      b.addEventListener('pointerdown', () => audio.unlock());
      return b;
    };
    this.acts = h('div', { class: 'acts' });
    this.bAttack = gem('big', '#C13D4B', '攻撃', 'attack', 'right:0;bottom:2.6em');
    this.bSkill1 = gem('', '#3A6EC2', 'スキル1', 'skill1', 'right:8.4em;bottom:.6em');
    this.bSkill2 = gem('', '#2A9866', 'スキル2', 'skill2', 'right:9.2em;bottom:6.6em');
    this.bDodge = gem('', '#7C51C0', '回避', 'dodge', 'right:2.6em;bottom:10.6em');
    this.bCapture = gem('', '#D9A21E', '捕獲', 'capture', 'right:15.6em;bottom:3.2em;width:5.6em;height:5.6em');
    this.bUnique = gem('', '#E8892A', '固有', 'unique', 'right:16.4em;bottom:10.2em');
    this.bInteract = gem('big', '#E87A2E', '話す', 'interact', 'right:0;bottom:2.6em');
    // 捕獲ボタンの右上：選んでいるランタンと残りの数（押すと種類をえらぶ）
    // 位置はバッジ自身の文字の大きさ（.78em）が基準：捕獲ボタン（右15.6em・下3.2em・5.6em）の真下
    this.lanBadge = h('button', { class: 'lanbadge', style: 'right:19.4em;bottom:.5em', 'aria-label': 'ランタンをえらぶ' }, h('i'), h('b'));
    this.lanBadge.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.lanBadge.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('click'); this.toggleLanternPicker(); });
    // 罠を置く（世界3で探検家ザハルに教わると出る。探索中だけ）
    this.bTrap = h('button', { class: 'gem trapbtn', style: '--c:#8A6A48;right:8.8em;bottom:.9em' }, h('span', { class: 'lb' }, '罠'), h('small'), h('span', { class: 'cd' }));
    this.bTrap.addEventListener('pointerdown', (e) => { e.stopPropagation(); audio.unlock(); });
    this.bTrap.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('click'); this.onTrap && this.onTrap(); });
    this.acts.append(this.bAttack, this.bSkill1, this.bSkill2, this.bDodge, this.bCapture, this.bUnique, this.bInteract, this.lanBadge, this.bTrap);
    this.hintEl = h('div', { class: 'hint night pass' });
    this.toastEl = h('div', { class: 'toast parch pass' });
    this.fleeBtn = h('button', { class: 'pill ghost fleebtn' }, 'にげる');
    this.fleeBtn.addEventListener('click', () => { this.onFlee && this.onFlee(); });
    this.skipBtn = h('button', { class: 'pill ghost skipbtn' }, 'チュートリアルを飛ばす');
    this.skipBtn.addEventListener('click', () => { this.onSkip && this.onSkip(); });
    this.markerEl = h('div', { class: 'marker pass' }, h('span', { class: 'd' }));
    // 仲間の顔（戦闘中、押すと交代）
    this.party = h('div', { class: 'partyfaces' }, h('span', { class: 'lbl' }, '押すと交代'));
    this.party.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.faceEls = new Map(); this.faceImg = {};
    // 対戦の残り時間（戦闘中だけ）
    this.timerEl = h('div', { class: 'btimer pass' });
    this.timerEl.style.display = 'none';
    R.append(this.plate, this.quest, this.clock, this.topbtns, this.mini, this.tgt, this.acts, this.hintEl, this.toastEl, this.fleeBtn, this.skipBtn, this.markerEl, this.party, this.timerEl);
    this.icons = new Map();
    this.setMode('explore');
    this.setTarget(null);
    this.showSkip(false);
    this.setMarker(null);
  }

  setMode(m) {
    // 前の「丸い場所の戦い」の 'battle' は、いまは戦いの画面（よける箱）の 'duel'
    if (m === 'battle') m = 'duel';
    this.mode = m;
    const du = m === 'duel';
    const ex = m === 'explore', bt = false, none = m === 'none' || m === 'cinema' || du;
    this.root.style.display = m === 'cinema' ? 'none' : '';
    for (const b of [this.bAttack, this.bSkill1, this.bSkill2, this.bDodge]) b.style.display = bt ? '' : 'none';
    this.bCapture.style.display = bt ? '' : 'none';
    this.lanBadge.style.display = bt && this.lanOn ? '' : 'none';
    if (!bt) this.closeLanternPicker();
    this.bUnique.style.display = 'none';
    this.bInteract.style.display = 'none';
    if (this.bTrap) this.bTrap.style.display = ex && this.trapOn ? '' : 'none';
    this.fleeBtn.style.display = bt && this.canFlee !== false ? '' : 'none';
    this.topbtns.style.display = ex ? '' : 'none';
    this.mini.style.display = ex && this.miniOn ? '' : 'none';
    this.quest.style.display = (ex || bt) && this.questText ? '' : 'none';
    this.plate.style.display = none ? 'none' : '';
    this.clock.style.display = ex && this.clockOn ? '' : 'none';
    input.showStickHome(!none || du);
    if (!bt) this.setTarget(null);
    if (this.skipBtn) this.skipBtn.style.display = this.skipOn && ex ? '' : 'none';
    if (this.party) this.party.style.display = bt && this._partyOn ? '' : 'none';
    this.root.classList.toggle('hasparty', !!(bt && this._partyOn));
  }

  /** ほかのプレイヤーの人数のボタン（自分をふくむ人数）。null で隠す */
  setPeople(n) {
    const on = n != null;
    this.btnPeople.style.display = on ? '' : 'none';
    if (on && this._peopleN !== n) {
      if (this._peopleN != null && n > this._peopleN) { this.btnPeople.classList.remove('bump'); void this.btnPeople.offsetWidth; this.btnPeople.classList.add('bump'); }
      this._peopleN = n; this.peopleN.textContent = String(n);
      this.btnPeople.classList.toggle('many', n > 1);
    }
  }

  /** 仲間の顔：list=[{id,name,hp(0-1),down}]、cd=交代の待ち（0-1）。null で消す */
  setParty(list, cd = 0) {
    this._partyOn = !!(list && list.length);
    this.party.style.display = this._partyOn && this.mode === 'battle' ? '' : 'none';
    this.root.classList.toggle('hasparty', this._partyOn && this.mode === 'battle');
    if (!this._partyOn) return;
    const keep = new Set(list.map((p) => p.id));
    for (const [id, el] of this.faceEls) if (!keep.has(id)) { el.remove(); this.faceEls.delete(id); }
    list.forEach((p, i) => {
      let el = this.faceEls.get(p.id);
      if (!el) {
        el = h('button', { class: 'pface', 'aria-label': `${p.name}と交代` }, h('img', { alt: '' }), h('span', { class: 'cd' }), h('i', { class: 'hp' }, h('b')), h('small', { class: 'k' }));
        el.addEventListener('pointerdown', (e) => e.stopPropagation());
        el.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('click'); this.onSwap && this.onSwap(p.id); });
        if (this.faceImg[p.id]) el.querySelector('img').src = this.faceImg[p.id];
        this.faceEls.set(p.id, el);
      }
      this.party.appendChild(el);
      el.querySelector('.hp b').style.width = (Math.max(0, Math.min(1, p.hp)) * 100).toFixed(0) + '%';
      el.classList.toggle('down', !!p.down);
      el.classList.toggle('low', !p.down && p.hp < 0.3);
      el.classList.toggle('wait', cd > 0 && !p.down);
      el.querySelector('.cd').style.setProperty('--p', (cd * 100).toFixed(1) + '%');
      el.querySelector('.k').textContent = String(i + 1);
    });
    this.party.appendChild(this.party.querySelector('.lbl'));
  }
  setPartyFace(id, src) { if (!src) return; this.faceImg[id] = src; const el = this.faceEls.get(id); if (el) el.querySelector('img').src = src; }

  setPartner(name, sub, img, element) {
    this.pname.innerHTML = '';
    this.pname.append(name, h('small', {}, sub || ''));
    if (img !== undefined) {
      this.portrait.innerHTML = '';
      if (img) this.portrait.appendChild(h('img', { src: img, alt: '' }));
      else this.portrait.appendChild(h('span', { class: 'el', style: `color:${ELEMENTS[element]?.color || '#888'}` }, '●'));
    }
  }
  setBars(hp, hpMax, sp) {
    const r = Math.max(0, Math.min(1, hp / Math.max(1, hpMax)));
    this.hpFill.style.setProperty('--v', (r * 100).toFixed(1) + '%');
    this.hpGhost.style.width = (r * 100).toFixed(1) + '%';
    this.hpbar.classList.toggle('low', r < 0.5 && r >= 0.25);
    this.hpbar.classList.toggle('crit', r < 0.25);
    const s = Math.max(0, Math.min(1, sp));
    this.spFill.style.setProperty('--v', (s * 100).toFixed(1) + '%');
    this.spbar.classList.toggle('full', s >= 1);
  }
  setUniqueReady(v, name) {
    this.plate.classList.toggle('unique', v && this.mode === 'battle');
    this.bUnique.style.display = v && this.mode === 'battle' ? '' : 'none';
    this.bUnique.classList.toggle('ready', v);
    if (name) this.bUnique.querySelector('small').textContent = name;
  }
  setQuest(text, sub = '') {
    this.questText = text;
    this.quest.innerHTML = '';
    if (text) this.quest.append(h('b', {}, '目標'), text, sub ? h('div', { class: 'sub' }, sub) : '');
    this.quest.style.display = text && (this.mode === 'explore' || this.mode === 'battle') ? '' : 'none';
  }
  /** 対戦の残り時間（sec。null で消す）。残り30秒から赤くなる */
  setTimer(sec) {
    if (sec == null) { this.timerEl.style.display = 'none'; return; }
    const s = Math.max(0, Math.ceil(sec));
    this.timerEl.textContent = `⏱ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    this.timerEl.classList.toggle('warn', s <= 30);
    this.timerEl.style.display = '';
  }
  setClock(text, icon) {
    this.clockOn = !!text;
    this.clock.innerHTML = '';
    if (text) this.clock.append(h('span', { class: 'ic' }, icon || ''), text);
    this.clock.style.display = text && this.mode === 'explore' ? '' : 'none';
  }
  setMinimap(canvas) {
    this.miniOn = !!canvas;
    if (canvas) { this.mini.querySelector('canvas')?.remove(); this.mini.insertBefore(canvas, this.mini.firstChild); }
    this.mini.style.display = canvas && this.mode === 'explore' ? '' : 'none';
  }
  setTarget(t) {
    if (!t) { this.tgt.style.display = 'none'; return; }
    this.tgt.style.display = '';
    const el = ELEMENTS[t.element] || ELEMENTS.none;
    this.tname.innerHTML = '';
    const MATCH = { good: ['◎ ばつぐん', 'good'], bad: ['△ いまひとつ', 'bad'], danger: ['！ 相手が有利', 'danger'] };
    const mt = MATCH[t.match];
    this.tname.append(h('span', { class: 'el', style: `--c:${el.color}` }, el.name), t.name, h('span', { class: 'lv' }, 'Lv.' + t.level), mt ? h('span', { class: 'match ' + mt[1] }, mt[0]) : '');
    this.tFill.style.setProperty('--v', (Math.max(0, t.hp) * 100).toFixed(1) + '%');
    this.tweak.style.display = t.weak ? '' : 'none';
    this.tweak.textContent = t.weakText || 'よわっている！';
  }
  setSkill(i, name, cdRatio, label) {
    const b = i === 1 ? this.bSkill1 : this.bSkill2;
    if (!name) { b.style.display = 'none'; return; }
    if (this.mode === 'battle') b.style.display = '';
    b.querySelector('.lb').textContent = name.length > 5 ? name.slice(0, 5) : name;
    b.querySelector('small').textContent = label || '';
    b.querySelector('.cd').style.setProperty('--p', (cdRatio * 100).toFixed(1) + '%');
    b.classList.toggle('off', cdRatio > 0);
  }
  setCaptureReady(v) { this.bCapture.classList.toggle('ready', v); this.bCapture.classList.toggle('off', !v); }
  /** 捕獲ボタンのランタン表示（L=null で消す）。3つ以下で赤、0で灰色 */
  setLantern(L, n = 0, total = 0) {
    this.lanOn = !!L;
    this.lanBadge.style.display = L && this.mode === 'battle' ? '' : 'none';
    if (!L) return;
    const key = L.id + ':' + n + ':' + total;
    if (this._lanKey === key) return;
    this._lanKey = key;
    this.lanBadge.style.setProperty('--c', L.color || '#3FD38A');
    this.lanBadge.querySelector('b').textContent = total ? `${L.short || L.name}×${n}` : '工房で買えます';
    this.lanBadge.classList.toggle('low', total > 0 && n <= 3);
    this.lanBadge.classList.toggle('empty', !total);
    this._lan = L;
  }
  toggleLanternPicker() {
    if (this.lanPick) { this.closeLanternPicker(); return; }
    if (!this.onLanternList) return;
    const list = this.onLanternList();
    if (!list.length) { this.toast('ランタンがない！ ランタン工房で買えます', 2); return; }
    const box = h('div', { class: 'lanpick parch' }, h('div', { class: 'lt' }, 'つかうランタン'));
    for (const it of list) {
      const b = h('button', { class: 'pill ' + (it.on ? 'gold' : 'ghost'), style: `--c:${it.color}` }, h('i'), `${it.name}`, h('small', {}, `×${it.n}`));
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('select'); this.onLanternPick && this.onLanternPick(it.id); this.closeLanternPicker(); });
      box.appendChild(b);
    }
    if (list.length === 1) box.appendChild(h('div', { class: 'lt2' }, 'ほかの種類はランタン工房で'));
    this.acts.appendChild(box);
    this.lanPick = box;
    clearTimeout(this._lpT); this._lpT = setTimeout(() => this.closeLanternPicker(), 6000);
  }
  closeLanternPicker() { if (this.lanPick) { this.lanPick.remove(); this.lanPick = null; } }
  setDodgeCd(r) { this.bDodge.querySelector('.cd').style.setProperty('--p', (r * 100).toFixed(1) + '%'); }
  /** 罠のボタン（n = 持っている罠の数） */
  setTrapButton(on, n = 0) {
    this.trapOn = !!on;
    if (!this.bTrap) return;
    this.bTrap.style.display = on && this.mode === 'explore' ? '' : 'none';
    this.bTrap.querySelector('small').textContent = n ? String(n) : '';
  }
  setInteract(label) {
    this.interactLabel = label;
    if (label && this.mode === 'explore') { this.bInteract.style.display = ''; this.bInteract.querySelector('.lb').textContent = label; }
    else this.bInteract.style.display = 'none';
  }
  showSkip(v) { this.skipOn = v; this.skipBtn.style.display = v && this.mode === 'explore' ? '' : 'none'; }
  showFlee(v) { this.canFlee = v; this.fleeBtn.style.display = v && this.mode === 'battle' ? '' : 'none'; }
  /** 目的地の印（画面座標 or null） */
  setMarker(s, label = '') {
    if (!s) { this.markerEl.style.display = 'none'; return; }
    this.markerEl.style.display = '';
    this.markerEl.style.left = s.x + 'px'; this.markerEl.style.top = s.y + 'px';
    this.markerEl.classList.toggle('edge', !!s.edge);
    this.markerEl.style.transform = s.edge ? `rotate(${s.rot || 0}rad)` : '';
    this.markerEl.querySelector('.d').textContent = label;
  }

  hint(text, sec = 4) {
    clearTimeout(this._ht);
    this.hintEl.innerHTML = text;
    this.hintEl.classList.add('show');
    this._ht = setTimeout(() => this.hintEl.classList.remove('show'), sec * 1000);
  }
  toast(text, sec = 1.6) {
    clearTimeout(this._tt);
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    this._tt = setTimeout(() => this.toastEl.classList.remove('show'), sec * 1000);
  }

  /** 会話：lines は文字列 or {who, text, face, choices}。
   *  タップで進む・長押しのあいだ早送り・前に読んだ会話は「スキップ」・「ログ」で読み返せる */
  async talk(lines, def = {}) {
    if (!Array.isArray(lines)) lines = [lines];
    const key = hashLines(lines);
    const box = h('div', { class: 'talk parch' });
    const face = h('div', { class: 'face' }), who = h('div', { class: 'who' }), msg = h('div', { class: 'msg' }), next = h('div', { class: 'next' }, '▼');
    const tools = h('div', { class: 'talktools' });
    const logB = h('button', { class: 'tt' }, 'ログ');
    tools.appendChild(logB);
    const st = { tap: null, fast: false, skip: false };
    if (wasRead(key) && lines.length > 1) {
      const skipB = h('button', { class: 'tt skip' }, 'スキップ ▶▶');
      skipB.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('select'); st.skip = true; st.tap && st.tap(); skipB.remove(); });
      tools.appendChild(skipB);
    }
    for (const b of tools.children) b.addEventListener('pointerdown', (e) => e.stopPropagation());
    logB.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('open'); openTalkLog(); });
    box.append(face, who, msg, next, tools);
    box.appendChild(h('div', { class: 'holdhint' }, '長押しで早送り'));
    // 長押しで早送り（はなすと止まる）。短いタップはふつうに進む
    let holdT = 0;
    const stopFast = () => { clearTimeout(holdT); holdT = 0; if (st.fast) { st.fast = false; box.classList.remove('fast'); return true; } return false; };
    box.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.talktools,.choices')) return;
      e.stopPropagation();
      clearTimeout(holdT);
      holdT = setTimeout(() => { holdT = 0; st.fast = true; box.classList.add('fast'); st.tap && st.tap(); }, 330);
    });
    const onUp = (e) => {
      const wasHold = !holdT && st.fast;
      const pending = !!holdT;
      stopFast();
      if (!wasHold && pending && box.contains(e.target) && !e.target.closest('.talktools,.choices')) st.tap && st.tap();
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stopFast);
    document.getElementById('ui').appendChild(box);
    // 版7.4：会話が重なっても、ぜんぶ閉じるまで「会話中」（前は先に閉じた会話が false にしていた）
    this._talking = (this._talking || 0) + 1;
    const prevMode = this.mode;
    input.clearEdges();
    try {
      for (const ln of lines) {
        if (this.dead || !box.isConnected) break;
        const L = typeof ln === 'string' ? { text: ln } : ln;
        const name = L.who ?? def.who ?? '';
        if (st.skip && !L.choices) { logLine(name, L.text); continue; }
        const f = L.face ?? def.face ?? null;
        who.textContent = name; who.style.display = name ? '' : 'none';
        face.innerHTML = '';
        if (f) { face.style.display = ''; if (typeof f === 'string' && f.startsWith('data:')) face.appendChild(h('img', { src: f })); else face.textContent = f; }
        else face.style.display = 'none';
        box.style.paddingLeft = f ? '' : '1.2em';
        await this._type(msg, L.text, st);
        logLine(name, L.text);
        if (L.choices) {
          next.style.display = 'none';
          stopFast();
          const r = await this._choices(box, L.choices);
          talkLog.push({ who: '', text: '→ ' + L.choices[r], choice: true });
          markRead(key);
          return r;
        }
        if (st.skip) continue;
        next.style.display = '';
        await this._waitTap(box, st);
        if (!st.fast) audio.sfx('click');
      }
      markRead(key);
    } finally {
      clearTimeout(holdT);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stopFast);
      box.remove();
      this._talking = Math.max(0, (this._talking || 0) - 1);
      // 画面に会話の箱がひとつも残っていなければ、数のずれがあっても「会話中」をやめる（戦いが止まったままにならないように）
      if (this._talking && !document.querySelector('#ui > .talk')) this._talking = 0;
      if (this.mode !== prevMode) this.setMode(this.mode);
    }
    return null;
  }
  _type(el, text, st) {
    return new Promise((res) => {
      let i = 0, done = false, iv = 0;
      el.textContent = '';
      const kd = (e) => { if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyE') finish(); };
      const finish = () => { if (done) return; done = true; el.textContent = text; clearInterval(iv); window.removeEventListener('keydown', kd); st.tap = null; res(); };
      if (st.fast || st.skip) { finish(); return; }
      st.tap = finish;
      window.addEventListener('keydown', kd);
      iv = setInterval(() => { if (st.fast || st.skip) { finish(); return; } i += 2; el.textContent = text.slice(0, i); if (i >= text.length) finish(); }, 28);
    });
  }
  _waitTap(box, st) {
    return new Promise((res) => {
      let done = false;
      const t0 = performance.now();
      const go = () => { if (done) return; done = true; clearInterval(iv); window.removeEventListener('keydown', kd); st.tap = null; res(); };
      const iv = setInterval(() => { if (!box.isConnected || st.skip || (st.fast && performance.now() - t0 > 110)) go(); }, 40);
      const kd = (e) => { if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyE') go(); };
      setTimeout(() => { if (!done) { st.tap = go; window.addEventListener('keydown', kd); } }, 120);
    });
  }
  _choices(box, options) {
    return new Promise((res) => {
      const row = h('div', { class: 'choices' });
      options.forEach((o, i) => {
        const b = h('button', { class: 'pill ' + (i === 0 ? 'gold' : 'ghost') }, o);
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        b.addEventListener('click', (e) => { e.stopPropagation(); audio.sfx('select'); row.remove(); res(i); });
        row.appendChild(b);
      });
      box.appendChild(row);
    });
  }
  get talking() { return this._talking > 0; }

  destroy() {
    this.root.remove(); clearTimeout(this._ht); clearTimeout(this._tt);
    // 画面を切り替えたら、出しっぱなしの会話や札も片づける
    for (const sel of ['.talk', '.idcard', '.starter', '.capture', '.grade', '.bigword', '.banner', '.flashv']) document.querySelectorAll(sel).forEach((e) => e.remove());
    document.body.classList.remove('letterbox');
    this._talking = 0;
    this.dead = true;
  }
}

/** 画面いっぱいの文字（「捕まえた！」など） */
export function bigWord(text, color) {
  const el = h('div', { class: 'bigword' }, text);
  if (color) el.style.color = color;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1700);
}
export function flashScreen() {
  const el = h('div', { class: 'flashv' });
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 550);
}
export function banner(sub, title, sec = 3) {
  const el = h('div', { class: 'banner' }, h('div', { class: 's' }, sub), h('div', { class: 't' }, title));
  document.body.appendChild(el);
  return wait(sec * 1000).then(() => el.remove());
}
