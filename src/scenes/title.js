// タイトル：夕暮れの丘に相棒候補の3体、地平線に闘技場と8つのワープ装置の光
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { h } from '../core/util.js';
import { Sky } from '../world/sky.js';
import { buildTown, setGateState, MeshGround } from './backdrop.js';
import { MonsterActor } from '../game/actors.js';
import { createMonster } from '../game/monster.js';
import { STARTERS } from '../game/data.js';
import { hasSave, deleteSave, load, SAVE_KEY } from '../game/state.js';
import { cloud, ownsLocal, afterRegister, logout } from '../game/cloud.js';
import { normName, nameError, passError, NAME_MAX } from '../net/account.js';
import { go, VERSION } from '../main.js';

// 丘の場所（Blender の角度で南から少し東）
const A = -Math.PI / 2 + 0.24;
const at = (r, side = 0) => {
  const dx = -Math.cos(A), dz = Math.sin(A);          // 街の中心へ向かう向き
  const rx = -dz, rz = dx;                             // 右
  return { x: r * Math.cos(A) + rx * side, z: -r * Math.sin(A) + rz * side, dx, dz };
};

export class TitleScene {
  async enter() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, engine.width / engine.height, 0.2, 900);
    this.sky = new Sky(this.scene, { hour: 17.7, weather: 'sunny', fogNear: 70, fogFar: 260, petals: true, rain: false });
    const c0 = at(96), c1 = at(56);
    const corridor = (x, z) => {
      const vx = c1.x - c0.x, vz = c1.z - c0.z, L2 = vx * vx + vz * vz;
      const t = Math.max(0, Math.min(1, ((x - c0.x) * vx + (z - c0.z) * vz) / L2));
      return Math.hypot(x - (c0.x + vx * t), z - (c0.z + vz * t)) < 5 + t * 12;
    };
    this.town = await buildTown(this.scene, { exclude: (x, z, k) => (k.startsWith('fol_tree') || k.startsWith('fol_bush')) && corridor(x, z) });
    this.ground = new MeshGround(this.town.ground);
    for (const g of this.town.gates) setGateState(g, 'open');
    this.mons = [];
    const spots = [[-1.9, 85.7, 0.35], [0, 86.3, 0.12], [1.9, 85.7, -0.35]];
    for (let i = 0; i < 3; i++) {
      const mon = createMonster(STARTERS[i], { level: 5, grade: 'A', kind: 'starter', app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
      const a = await MonsterActor.create(mon);
      const p = at(spots[i][1], spots[i][0]);
      a.setPos(p.x, p.z, null);
      a.pos.y = this.ground.height(p.x, p.z);
      a.face(Math.atan2(-p.dx, -p.dz) + spots[i][2], true);
      a.addTo(this.scene);
      a.update(0, null);
      this.mons.push(a);
    }
    const cp = at(91.2);
    this.camBase = { x: cp.x, z: cp.z, y: Math.max(this.ground.height(cp.x, cp.z) + 0.7, this.mons[1].pos.y + 1.45) };
    this.look = { x: at(30).x, z: at(30).z };
    this.t = 0;
    this.ui = this.buildUI();
    document.getElementById('ui').appendChild(this.ui);
    input.showStickHome(false);
    audio.bgm('title');
  }

  buildUI() {
    const ui = h('div', { class: 'title' },
      h('div', { class: 'logo' },
        h('div', { class: 'en' }, 'TAMERS ONLINE'),
        h('div', { class: 'jp' }, 'テイマーズ・オンライン'),
        h('div', { class: 'sub' }, '〜 八門の魔獣使い 〜'),
        h('div', { class: 'gems' }, ['#C13D4B', '#E8892A', '#E8C36A', '#7FCBE8', '#3A6EC2', '#2A9866', '#9EC8F5', '#7C51C0'].map((c) => h('i', { style: `--c:${c}` })))));
    this.btns = h('div', { class: 'titlebtns' });
    ui.appendChild(this.btns);
    ui.appendChild(h('div', { class: 'version' }, VERSION));
    this.titleUi = ui;
    this.offline = false;
    this.fillButtons();
    return ui;
  }

  /** タイトルのボタン（Firebase のときは、ログインのようすで変わる） */
  fillButtons() {
    const box = this.btns;
    box.innerHTML = '';
    const click = (f) => () => { audio.unlock(); audio.sfx('select'); f(); };
    const note = h('div', { class: 'note' }, 'iPadは横向きで遊んでね　🔊 音が出ます');
    const can = hasSave();
    const cont = () => { load(); go('town', { from: 'continue' }); };
    const startNew = (msg) => {
      if (hasSave() && !confirm(msg || 'セーブデータがあります。消して、はじめからにしますか？')) return;
      if (hasSave()) deleteSave();
      go('create');
    };
    // ひとり用（Firebase を使わない・ログインしないで遊ぶ）
    if (!cloud.enabled || this.offline || cloud.error) {
      if (can) box.appendChild(h('button', { class: 'pill gold', onclick: click(cont) }, 'つづきから'));
      box.appendChild(h('button', { class: can ? 'pill ghost' : 'pill gold', onclick: click(() => startNew()) }, 'はじめから'));
      if (cloud.enabled && cloud.error) box.appendChild(h('div', { class: 'note warnline' }, 'オンラインにつながらないので、ひとり用で遊びます（' + cloud.error + '）'));
      else if (cloud.enabled) box.appendChild(h('button', { class: 'linkbtn', onclick: click(() => { this.offline = false; this.fillButtons(); }) }, '← ログインの画面にもどる'));
      box.appendChild(note);
      return;
    }
    const u = cloud.user;
    if (!u) {
      box.appendChild(h('button', { class: 'pill gold', onclick: click(() => this.accountForm('login')) }, 'ログイン'));
      box.appendChild(h('button', { class: 'pill green', onclick: click(() => this.accountForm('register')) }, '新しく登録'));
      box.appendChild(h('div', { class: 'note' }, 'プレイヤー名とパスワードでログインすると、ほかの端末でもつづきから遊べます'));
      box.appendChild(h('button', { class: 'linkbtn', onclick: click(() => { this.offline = true; this.fillButtons(); }) }, 'ログインしないで遊ぶ（オンラインの機能は使えません）'));
      return;
    }
    // ログインしている
    box.appendChild(h('div', { class: 'acctchip' }, h('span', {}, `${u.name} でログイン中`),
      h('button', { class: 'pill ghost sm', onclick: click(() => this.doLogout()) }, 'ログアウト')));
    if (can && ownsLocal()) {
      box.appendChild(h('button', { class: 'pill gold', onclick: click(cont) }, 'つづきから'));
      box.appendChild(h('button', { class: 'pill ghost', onclick: click(() => startNew('いまのセーブを消して、はじめからにしますか？（クラウドのセーブも、はじめからのものに置きかわります）')) }, 'はじめから'));
    } else {
      if (can) box.appendChild(h('button', { class: 'pill gold', onclick: click(async () => { await afterRegister(true); location.reload(); }) }, 'この端末のセーブを引きつぐ'));
      box.appendChild(h('button', { class: can ? 'pill ghost' : 'pill gold', onclick: click(() => { if (hasSave() && !confirm('この端末のセーブは使わずに、はじめからにしますか？（この端末のセーブは予備に残します）')) return; afterRegister(false).then(() => go('create')); }) }, 'はじめから'));
    }
    if (cloud.status) box.appendChild(h('div', { class: 'note' }, cloud.status));
    box.appendChild(note);
  }

  /** ログイン・新しく登録の画面 */
  accountForm(mode) {
    const reg = mode === 'register';
    const stop = (el) => { el.addEventListener('pointerdown', (e) => e.stopPropagation()); el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };
    const name = stop(h('input', { class: 'nameinput', maxlength: String(NAME_MAX), placeholder: `プレイヤー名（${NAME_MAX}文字まで）`, autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false' }));
    const pw = stop(h('input', { class: 'nameinput', type: 'password', maxlength: '64', placeholder: 'パスワード（6文字以上）', autocomplete: reg ? 'new-password' : 'current-password' }));
    const pw2 = reg ? stop(h('input', { class: 'nameinput', type: 'password', maxlength: '64', placeholder: 'パスワード（もう一度）', autocomplete: 'new-password' })) : null;
    const err = h('div', { class: 'accterr' });
    const carryOk = reg && hasSave();
    let carryName = '';
    if (carryOk) { try { carryName = JSON.parse(localStorage.getItem(SAVE_KEY)).player.name; } catch (_) { /* */ } }
    const carry = carryOk ? h('input', { type: 'checkbox', checked: true }) : null;
    const ok = h('button', { class: 'pill gold' }, reg ? '登録する' : 'ログイン');
    const back = h('button', { class: 'pill ghost' }, 'もどる');
    const panel = h('div', { class: 'acctform' },
      h('div', { class: 'accthead' }, reg ? '新しく登録' : 'ログイン'),
      h('label', {}, 'プレイヤー名', name),
      h('label', {}, 'パスワード', pw),
      pw2 ? h('label', {}, 'パスワード（確認）', pw2) : '',
      carry ? h('label', { class: 'acctcarry' }, carry, `この端末のセーブ（${carryName || '名前なし'}）を引きつぐ`) : '',
      h('div', { class: 'acctnote' }, reg
        ? 'プレイヤー名はゲームの中の名前になり、あとから変えられません。パスワードは、運営にも見えないように守られます。忘れないようにメモしておいてね。'
        : 'パスワードを忘れたときは、運営に連絡してください。'),
      err,
      h('div', { class: 'acctbtns' }, back, ok));
    const wrap = h('div', { class: 'acctwrap' }, panel);
    wrap.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.titleUi.appendChild(wrap);
    setTimeout(() => name.focus(), 50);
    back.onclick = () => { audio.sfx('close'); wrap.remove(); };
    const submit = async () => {
      err.textContent = '';
      const n = normName(name.value), p = pw.value;
      const e0 = nameError(n) || (reg ? passError(p) : (!p ? 'パスワードを入れてください' : null)) || (reg && p !== pw2.value ? 'パスワードが、確認のものと合っていません' : null);
      if (e0) { err.textContent = e0; audio.sfx('error'); return; }
      ok.disabled = back.disabled = true;
      ok.textContent = reg ? '登録しています…' : 'ログインしています…';
      const r = reg ? await cloud.acc.register(n, p) : await cloud.acc.login(n, p);
      if (!r.ok) { err.textContent = r.msg; audio.sfx('error'); ok.disabled = back.disabled = false; ok.textContent = reg ? '登録する' : 'ログイン'; return; }
      audio.sfx('open');
      if (reg) await afterRegister(!!(carry && carry.checked));
      ok.textContent = '読みこんでいます…';
      location.reload();         // 通信のしくみをオンラインで作りなおすため、読みなおす
    };
    ok.onclick = submit;
    for (const el of [name, pw, pw2]) if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  }

  async doLogout() {
    if (!confirm('ログアウトしますか？（セーブはクラウドに保存して、この端末からは消します）')) return;
    this.btns.innerHTML = '';
    this.btns.appendChild(h('div', { class: 'note' }, 'クラウドに保存しています…（少しかかります）'));
    const ok = await logout();
    if (!ok) alert('クラウドに保存できなかったので、この端末のセーブは残しました。');
    location.reload();
  }

  update(dt) {
    this.t += dt;
    const t = this.t, c = this.camBase;
    const sway = Math.sin(t * 0.09) * 0.9;
    const p = at(0, 0);
    const rx = -p.dz, rz = p.dx;
    this.camera.position.set(c.x + rx * sway, c.y + Math.sin(t * 0.13) * 0.06, c.z + rz * sway);
    this.camera.lookAt(this.look.x + rx * sway * 3, c.y - 2.4, this.look.z + rz * sway * 3);
    this.sky.update(dt, t, this.camera.position);
    if (this.town.props) this.town.props.update(this.camera.position);
    for (const [i, a] of this.mons.entries()) {
      a.update(dt, null);
      a.nextT = (a.nextT ?? 3 + i * 2.5) - dt;
      if (a.nextT <= 0) { a.nextT = 5 + Math.random() * 5; a.once(Math.random() < 0.5 ? 'joy' : 'idle2'); }
    }
  }

  async exit() {
    this.ui.remove();
    this.sky.dispose();
    for (const a of this.mons) { a.removeFrom(this.scene); a.dispose(); }
    if (this.town.props) this.town.props.dispose();
    this.scene = null;
  }
}
