// キャラクター作成：髪型・髪の色・服の色・名前
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { h, pick } from '../core/util.js';
import { Sky } from '../world/sky.js';
import { buildTown, setGateState } from './backdrop.js';
import { HumanActor } from '../game/actors.js';
import { newGame, save } from '../game/state.js';
import { cloud, claimSave } from '../game/cloud.js';
import { go } from '../main.js';

const HAIRS = ['ショート', 'ポニー', 'ボブ', 'ツンツン', '三つ編み', 'ロング'];
const HAIR_COLORS = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#F2EBDD', '#5A6FB8', '#7FB46A'];
const CLOTH_COLORS = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8', '#8A5A3A', '#4A4A58'];
const NAMES = ['リオ', 'ユウ', 'ソラ', 'ミナ', 'カイ', 'ハル', 'ルカ', 'アオイ', 'ノア', 'ヒナタ'];

export class CreateScene {
  async enter() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, engine.width / engine.height, 0.1, 600);
    this.sky = new Sky(this.scene, { hour: 10.5, weather: 'sunny', fogNear: 60, fogFar: 220, petals: true, rain: false });
    this.town = await buildTown(this.scene);
    for (const g of this.town.gates) setGateState(g, g.def.world === 1 ? 'open' : 'sealed');
    this.look = { hair: 0, hairColor: HAIR_COLORS[0], clothColor: CLOTH_COLORS[0], name: pick(NAMES) };
    this.player = await HumanActor.create('player', { hair: 0, colors: { cloth: this.look.clothColor, hair: this.look.hairColor } });
    this.player.setPos(0, 31.2, null);
    this.player.face(0.25, true);
    this.player.addTo(this.scene);
    this.t = 0;
    this.ui = this.buildUI();
    document.getElementById('ui').appendChild(this.ui);
    input.showStickHome(false);
    audio.bgm('town');
    this.waveT = 1.5;
  }

  apply() {
    this.player.setLook(this.look.hair, { cloth: this.look.clothColor, hair: this.look.hairColor });
  }

  buildUI() {
    const L = this.look;
    const panel = h('div', { class: 'create parch' });
    const acct = cloud.user;         // ログインしているときは、名前はプレイヤー名のまま（変えられない）
    if (acct && acct.name) L.name = acct.name;
    const name = h('input', { class: 'nameinput', value: L.name, maxlength: 8 });
    if (acct && acct.name) { name.disabled = true; name.title = 'プレイヤー名（登録した名前）'; }
    name.addEventListener('input', () => { L.name = name.value; });
    name.addEventListener('pointerdown', (e) => e.stopPropagation());
    const chips = h('div', { class: 'chips' });
    HAIRS.forEach((n, i) => {
      const b = h('button', { class: i === L.hair ? 'on' : '' }, n);
      b.addEventListener('click', () => { audio.sfx('click'); L.hair = i; [...chips.children].forEach((c, k) => c.classList.toggle('on', k === i)); this.apply(); this.player.once('wave'); });
      chips.appendChild(b);
    });
    const sw = (list, key) => {
      const box = h('div', { class: 'swatches' });
      list.forEach((c) => {
        const b = h('button', { class: c === L[key] ? 'on' : '', style: `--c:${c}`, 'aria-label': c });
        b.addEventListener('click', () => { audio.sfx('select'); L[key] = c; [...box.children].forEach((x) => x.classList.toggle('on', x === b)); this.apply(); });
        box.appendChild(b);
      });
      return box;
    };
    const hairSw = sw(HAIR_COLORS, 'hairColor'), clothSw = sw(CLOTH_COLORS, 'clothColor');
    const random = () => {
      audio.sfx('click');
      L.hair = Math.floor(Math.random() * HAIRS.length); L.hairColor = pick(HAIR_COLORS); L.clothColor = pick(CLOTH_COLORS);
      [...chips.children].forEach((c, k) => c.classList.toggle('on', k === L.hair));
      [...hairSw.children].forEach((x, k) => x.classList.toggle('on', HAIR_COLORS[k] === L.hairColor));
      [...clothSw.children].forEach((x, k) => x.classList.toggle('on', CLOTH_COLORS[k] === L.clothColor));
      this.apply(); this.player.once('cheer');
    };
    const ok = () => {
      audio.sfx('select');
      L.name = (acct && acct.name) || (name.value || '').trim() || pick(NAMES);
      newGame({ name: L.name, hair: L.hair, hairColor: L.hairColor, clothColor: L.clothColor });
      save();
      claimSave();            // ログインしているときは、このセーブをアカウントのものにする
      go('town', { from: 'new' });
    };
    panel.append(
      h('h2', {}, 'あなたの姿をきめよう'),
      h('div', { class: 'opt' }, h('b', {}, 'なまえ'), name),
      h('div', { class: 'opt' }, h('b', {}, '髪型'), chips),
      h('div', { class: 'opt' }, h('b', {}, '髪の色'), hairSw),
      h('div', { class: 'opt' }, h('b', {}, '服の色'), clothSw),
      h('div', { class: 'btnrow', style: 'justify-content:space-between;margin-top:1em' }, h('button', { class: 'pill ghost', onclick: random }, 'おまかせ'), h('button', { class: 'pill gold', onclick: ok }, 'この姿ではじめる')));
    return panel;
  }

  update(dt) {
    this.t += dt;
    const p = this.player.pos;
    const W = engine.width, H = engine.height;
    // 右にパネルがあるので、人物は左寄りに映す
    const off = W > H * 1.2 ? -0.62 : 0;
    this.camera.position.set(p.x + off + 1.1, 1.25, p.z + 4.4);
    this.camera.lookAt(p.x + off * 0.98 + 0.25, 0.85, p.z);
    this.sky.update(dt, this.t, this.camera.position);
    if (this.town.props) this.town.props.update(this.camera.position);
    this.player.update(dt, null);
    this.waveT -= dt;
    if (this.waveT <= 0) { this.waveT = 7 + Math.random() * 4; this.player.once(Math.random() < 0.5 ? 'wave' : 'talk'); }
  }

  async exit() {
    this.ui.remove();
    this.sky.dispose();
    this.player.removeFrom(this.scene); this.player.dispose();
    if (this.town.props) this.town.props.dispose();
    this.scene = null;
  }
}
