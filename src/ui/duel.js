// 戦いの画面（よける箱）：黒い背景に、上に相手の魔獣（3D）と名前・HP、まん中に白い箱（灯をよける）、下に手持ちの3体とチームのHP。
//   3D は自分の THREE.Scene を engine.overlay で描く（そのあいだ世界は描かない）。箱の中は 2D の canvas。
//   動き（tween）は update(dt) で進むので、隠れた画面で update をくり返し呼ぶ試験でも進む。
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { engine } from '../core/engine.js';
import { loadGLB, Model3D } from '../core/assets.js';
import { CAVE } from '../core/toon.js';
import { DB, ELEMENTS, ROLE3, modelUrl } from '../game/data.js';
import { makeLantern } from '../game/actors.js';
import { ELHEX, BOX } from '../game/patterns.js';
import { h, clamp } from '../core/util.js';

const TAU = Math.PI * 2;
const SOUL = '#ffd36a';

export class DuelView {
  /** opt：{ giveUp：ボタンの文字（null で出さない）, onAttack, onGiveUp, side：右の参加者の表を出す } */
  constructor(opt = {}) {
    this.opt = opt;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x6a6a80, 1.15));
    const d = new THREE.DirectionalLight(0xffffff, 1.7); d.position.set(2, 5, 7); this.scene.add(d);
    const rim = new THREE.DirectionalLight(0xa8d8ff, 0.7); rim.position.set(-5, 3, -4); this.scene.add(rim);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 120);
    this.camera.position.set(0, 0.9, 18); this.camera.lookAt(0, 0.3, 0);
    this.enemy = null; this.members = []; this.tweens = []; this.shots = []; this.nums = []; this.parts = [];
    this.discTex = makeDiscTex();
    // ---- 画面の部品
    const btn = (cls, text, fn) => { const b = h('button', { class: cls }, text); b.addEventListener('pointerdown', (e) => e.stopPropagation()); b.addEventListener('click', (e) => { e.stopPropagation(); fn && fn(); }); return b; };
    this.root = h('div', { class: 'duel' },
      h('div', { class: 'd-top' },
        this.eName = h('div', { class: 'd-name' }),
        h('div', { class: 'd-hp' }, this.eFill = h('i'), this.eLag = h('u'), this.eTxt = h('span'))),
      this.round = h('div', { class: 'd-round' }),
      this.msg = h('div', { class: 'd-msg' }),
      this.boxWrap = h('div', { class: 'd-boxw' }, this.box = h('canvas', { class: 'd-box' }), this.chips = h('div', { class: 'd-chips' })),
      this.memRow = h('div', { class: 'd-mems' }),
      h('div', { class: 'd-team' }, h('b', {}, 'チームのHP'), h('div', { class: 'd-thp' }, this.tFill = h('i'), this.tLag = h('u'), this.tTxt = h('span'))),
      this.side = h('div', { class: 'd-side' }),
      this.atkBtn = btn('d-atk', 'こうげき', () => this.opt.onAttack && this.opt.onAttack()),
      this.giveBtn = opt.giveUp ? btn('d-give', opt.giveUp, () => this.opt.onGiveUp && this.opt.onGiveUp()) : h('span'),
      this.numLayer = h('div', { class: 'd-nums' }));
    const ui = document.getElementById('ui') || document.body;
    ui.prepend(this.root);
    this.g = this.box.getContext('2d');
    this.setTurn('wait');
    engine.overlay = this;
    document.body.classList.add('in-duel');      // 世界の印（Zz・名前など）を隠す
    this.alive = true;
  }

  // ---------------------------------------------------------------- 3D の魔獣
  async loadModel(mon, outline = 0.012) {
    const sp = DB.species[mon.species];
    const gltf = await loadGLB(modelUrl(mon.species));
    const root = SkeletonUtils.clone(gltf.scene);
    const m = new Model3D(root, gltf.animations, { outline });
    m.setAppearance({ ...mon.appearance, scale: 1 }, sp);
    m.play('idle', { fade: 0 });
    if (m.current) m.current.time = Math.random() * 1.5;
    m.group.updateMatrixWorld(true);
    m.mixer.update(0.01);
    const box = new THREE.Box3().setFromObject(m.group);
    return { m, sp, mon, box, size: box.getSize(new THREE.Vector3()) };
  }
  /** 手持ち（下にならぶ3体）。team：[{ mon, role }] */
  async setParty(team) {
    const tok = (this._ptok = (this._ptok || 0) + 1);
    const loaded = await Promise.all(team.map((t) => this.loadModel(t.mon).catch(() => null)));
    if (tok !== this._ptok || !this.alive) { for (const L of loaded) L && L.m.dispose(); return; }
    for (const M of this.members) { this.scene.remove(M.m.group); M.disc && this.scene.remove(M.disc); M.m.dispose(); }
    this.members = loaded.map((L, i) => L && { ...L, role: team[i].role, i });
    for (const M of this.members) if (M) { this.scene.add(M.m.group); M.disc = this.makeDisc(); this.scene.add(M.disc); }
    this.memRow.innerHTML = '';
    this.memEls = team.map((t, i) => {
      const r = ROLE3[t.role] || ROLE3.attacker, el = ELEMENTS[DB.species[t.mon.species].element];
      const e = h('div', { class: 'd-mem' }, h('div', { class: 'nm' }, h('i', { style: `--c:${r.color}` }, r.mark), t.name), h('small', {}, `${r.name}　${el ? el.name : ''}　Lv.${t.mon.stats.level}`));
      this.memRow.appendChild(e);
      return e;
    });
    this.layout(true);
  }
  /** 相手の魔獣。foe：{ mon, sp, level, isBoss, title } */
  async setEnemy(foe) {
    const tok = (this._etok = (this._etok || 0) + 1);
    const L = await this.loadModel(foe.mon, foe.isBoss ? 0.016 : 0.012).catch(() => null);
    if (tok !== this._etok || !this.alive) { L && L.m.dispose(); return; }
    this.clearEnemy();
    if (!L) return;
    this.enemy = { ...L, foe };
    this.scene.add(L.m.group);
    this.enemy.disc = this.makeDisc(1.3); this.scene.add(this.enemy.disc);
    const el = ELEMENTS[foe.sp.element];
    this.eName.innerHTML = '';
    this.eName.append(
      h('span', { class: 'el', style: `--c:${el ? el.color : '#888'}` }, el ? el.name : '無'),
      (foe.title ? foe.title + ' ' : '') + foe.sp.name + (foe.mon.appearance.shiny ? ' ✦' : ''),
      h('small', {}, ` Lv.${foe.level}`),
      foe.owner ? h('small', { class: 'own' }, `（${foe.owner}）`) : '');
    this.setEnemyHp(foe.hp, foe.maxHp, true);
    this.layout(true);
    // 登場：下から少しせり上がる
    const g = L.m.group, y1 = g.position.y;
    g.position.y = y1 - 0.8;
    L.m.flash(0xffffff, 1, 3);
    this.tween(0.45, (k) => { g.position.y = y1 - 0.8 * (1 - k) * (1 - k); });
  }
  clearEnemy() {
    if (!this.enemy) return;
    this.scene.remove(this.enemy.m.group);
    if (this.enemy.disc) this.scene.remove(this.enemy.disc);
    this.enemy.m.dispose();
    this.enemy = null;
  }
  makeDisc(s = 1) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.discTex, transparent: true, depthWrite: false, opacity: 0.85 }));
    m.rotation.x = -Math.PI / 2; m.userData.s = s;
    return m;
  }

  /** 画面のわりあい（NDC）→ 奥行き0の面の上の点 */
  toWorld(nx, ny) {
    const v = new THREE.Vector3(nx, ny, 0.5).unproject(this.camera);
    const dir = v.sub(this.camera.position).normalize();
    const t = -this.camera.position.z / dir.z;
    return this.camera.position.clone().addScaledVector(dir, t);
  }
  /** 相手は上（足もとが画面の 34%）、手持ちは下（足もとが 93%）。モデルの大きさは画面に合わせる */
  layout(force = false) {
    const c = engine.renderer.domElement, w = c.clientWidth || 1, hh = c.clientHeight || 1;
    if (!force && w === this._w && hh === this._h) return;
    this._w = w; this._h = hh;
    this.camera.aspect = w / hh; this.camera.updateProjectionMatrix();
    const upn = (this.toWorld(0, 0.5).y - this.toWorld(0, -0.5).y);    // 画面の高さの半分あたりの長さ
    const fit = (M, nx, nyFeet, hFrac, wFrac, rotY) => {
      const p = this.toWorld(nx, nyFeet);
      const tH = hFrac * 2 * upn / 2 * 2, tW = wFrac * upn * 2 * (w / hh);
      const s = Math.min(tH / Math.max(0.05, M.size.y), tW / Math.max(0.05, Math.max(M.size.x, M.size.z)));
      const g = M.m.group;
      g.scale.setScalar(s);
      g.position.set(p.x, p.y - M.box.min.y * s, 0);
      g.rotation.y = rotY;
      M.baseY = g.position.y; M.s = s; M.h = M.size.y * s;
      if (M.disc) { const ds = Math.max(M.size.x, M.size.z) * s * 1.15 * M.disc.userData.s; M.disc.scale.set(ds, ds, 1); M.disc.position.set(p.x, p.y + 0.01, 0); }
    };
    if (this.enemy) fit(this.enemy, 0, 1 - 2 * 0.345, 0.235 * (this.enemy.foe.isBoss ? 1.12 : 1), 0.2, 0);
    const n = this.members.length, xs = n === 1 ? [0] : n === 2 ? [-0.2, 0.2] : [-0.4, 0, 0.4];
    this.members.forEach((M, i) => { if (M) { fit(M, xs[i], 1 - 2 * 0.895, 0.165, 0.085, xs[i] < 0 ? 0.35 : xs[i] > 0 ? -0.35 : 0); M.nx = xs[i]; } });
    (this.memEls || []).forEach((e, i) => { e.style.left = `${(xs[i] + 1) * 50}%`; });
    // 箱の解像度
    const bw = this.box.clientWidth, bh = this.box.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (bw && (this.box.width !== Math.round(bw * dpr))) { this.box.width = Math.round(bw * dpr); this.box.height = Math.round(bh * dpr); }
  }
  /** 3D の点 → 画面の px */
  screenOf(v) {
    const p = v.clone().project(this.camera), c = engine.renderer.domElement;
    return [(p.x + 1) / 2 * c.clientWidth, (1 - p.y) / 2 * c.clientHeight];
  }
  headOf(who) {
    const M = who === 'enemy' ? this.enemy : this.members[who];
    if (!M) return new THREE.Vector3(0, who === 'enemy' ? 2 : -2.5, 0);
    const g = M.m.group;
    return new THREE.Vector3(g.position.x, g.position.y + M.h * 0.75, 0.5);
  }
  centerOf(who) {
    const M = who === 'enemy' ? this.enemy : this.members[who];
    if (!M) return new THREE.Vector3(0, 0, 0);
    const g = M.m.group;
    return new THREE.Vector3(g.position.x, g.position.y + M.h * 0.45, 0.5);
  }

  // ---------------------------------------------------------------- 毎フレーム
  tween(sec, fn) { return new Promise((res) => this.tweens.push({ t: 0, dur: Math.max(0.001, sec), fn, res })); }
  sleep(sec) { return this.tween(sec, () => {}); }
  update(dt) {
    if (!this.alive) return;
    this.layout();
    for (const T of this.tweens.slice()) {
      T.t += dt;
      const k = clamp(T.t / T.dur);
      try { T.fn(k); } catch (e) { console.error(e); }
      if (k >= 1) { this.tweens.splice(this.tweens.indexOf(T), 1); T.res(); }
    }
    this.time = (this.time || 0) + dt;
    if (this.boxShake > 0) this.boxShake = Math.max(0, this.boxShake - dt);
    if (this.enemy) {
      this.enemy.m.update(dt);
      if (this.enemy.foe.isBoss && !this.enemyGone) this.enemy.m.group.position.y = this.enemy.baseY + Math.sin(this.time * 1.4) * 0.04;
    }
    for (const M of this.members) if (M) M.m.update(dt);
    // こっちの攻撃の光の玉
    for (const s of this.shots) {
      s.t += dt;
      const k = clamp(s.t / s.dur);
      s.mesh.position.lerpVectors(s.from, s.to, k);
      s.mesh.position.y += Math.sin(k * Math.PI) * s.arc;
      s.mesh.scale.setScalar(s.size * (0.7 + 0.3 * Math.sin(s.t * 30)));
      if (k >= 1) { this.scene.remove(s.mesh); s.mesh.material.dispose(); s.done = true; s.onHit && s.onHit(); }
    }
    this.shots = this.shots.filter((s) => !s.done);
    // 光の粒
    for (const p of this.parts) {
      p.t += dt;
      p.mesh.position.addScaledVector(p.v, dt);
      p.v.y -= p.g * dt;
      p.mesh.material.opacity = Math.max(0, 1 - p.t / p.life);
      if (p.t >= p.life) { this.scene.remove(p.mesh); p.mesh.material.dispose(); p.done = true; }
    }
    this.parts = this.parts.filter((p) => !p.done);
    // 数字
    for (const n of this.nums) { n.t += dt; if (n.t > n.life) { n.el.remove(); n.done = true; } }
    this.nums = this.nums.filter((n) => !n.done);
  }
  render(renderer) {
    if (!this.alive) return;
    this.layout();
    const dk = CAVE.uCaveDark.value; CAVE.uCaveDark.value = 0;      // 地底洞の暗さは戦いの画面には入れない
    renderer.render(this.scene, this.camera);
    CAVE.uCaveDark.value = dk;
  }

  // ---------------------------------------------------------------- 表示
  setEnemyHp(hp, max, snap = false) {
    const k = clamp(hp / Math.max(1, max));
    this.eFill.style.width = (k * 100).toFixed(1) + '%';
    if (snap) this.eLag.style.width = this.eFill.style.width; else setTimeout(() => { this.eLag.style.width = (k * 100).toFixed(1) + '%'; }, 380);
    this.eTxt.textContent = `${Math.max(0, Math.ceil(hp)).toLocaleString()} / ${Math.round(max).toLocaleString()}`;
    this.eFill.style.background = k > 0.5 ? '' : k > 0.25 ? '#e8c23a' : '#e2503e';
  }
  setTeamHp(hp, max, snap = false) {
    const k = clamp(hp / Math.max(1, max));
    this.tFill.style.width = (k * 100).toFixed(1) + '%';
    if (snap) this.tLag.style.width = this.tFill.style.width; else setTimeout(() => { this.tLag.style.width = (k * 100).toFixed(1) + '%'; }, 380);
    this.tTxt.textContent = `${Math.max(0, Math.ceil(hp)).toLocaleString()} / ${Math.round(max).toLocaleString()}`;
    this.tFill.style.background = k > 0.5 ? '' : k > 0.25 ? '#e8c23a' : '#e2503e';
  }
  setMsg(text, cls = '') { this.msg.textContent = text || ''; this.msg.className = 'd-msg' + (cls ? ' m-' + cls : ''); this.msg.style.display = text ? '' : 'none'; }
  setRound(n, extra = '') { this.round.textContent = n ? `ラウンド ${n}${extra ? '　' + extra : ''}` : ''; }
  /** 対戦：このラウンドのHP（箱の上。v=null で消す）。foe があれば相手の分も */
  setRoundHp(v, max = 1000, foe = null) {
    if (!this.rhp) {
      this.rhp = h('div', { class: 'd-rhp' }, h('b', {}, 'ラウンドHP'), h('div', { class: 'bar' }, this.rhpFill = h('i')), this.rhpTxt = h('span'), this.rhpFoe = h('em'));
      this.boxWrap.appendChild(this.rhp);
    }
    if (v == null) { this.rhp.style.display = 'none'; return; }
    this.rhp.style.display = '';
    const k = clamp(v / Math.max(1, max));
    this.rhpFill.style.width = (k * 100).toFixed(1) + '%';
    this.rhpFill.style.background = k > 0.5 ? '' : k > 0.25 ? '#e8c23a' : '#e2503e';
    this.rhpTxt.textContent = `${Math.max(0, Math.round(v))} / ${max}`;
    this.rhpFoe.textContent = foe == null ? '' : `相手 ${Math.round(foe * 100)}%`;
  }
  /** 上の名前の行を、文字だけで出す（対戦の相手の名前など） */
  setEnemyLabel(text, sub = '') { this.eName.innerHTML = ''; this.eName.append(text, sub ? h('small', {}, ' ' + sub) : ''); }
  /** 'enemy'（相手の番：箱が光る）・'player'（こっちの番：こうげきボタン）・'wait' */
  setTurn(t) {
    this.turn = t;
    this.root.classList.toggle('t-enemy', t === 'enemy');
    this.root.classList.toggle('t-player', t === 'player');
    this.atkBtn.disabled = t !== 'player';
  }
  showGiveUp(on) { this.giveBtn.style.display = on ? '' : 'none'; }
  setChips(list) {
    const key = list.map((c) => c[0]).join();
    if (key === this._chips) return;
    this._chips = key;
    this.chips.innerHTML = '';
    for (const [t, c] of list) this.chips.appendChild(h('span', { style: `--c:${c}` }, t));
  }
  /** 右の参加者の表（マルチボス・レイド・対戦）：[{ name, hp(0-1), down, me, dmg }] */
  setSide(list, title = '') {
    if (!list) { this.side.style.display = 'none'; return; }
    this.side.style.display = '';
    this.side.innerHTML = '';
    if (title) this.side.appendChild(h('div', { class: 'tt' }, title));
    for (const p of list) this.side.appendChild(h('div', { class: 'p' + (p.me ? ' me' : '') + (p.down ? ' down' : '') },
      h('div', { class: 'nm' }, p.name, p.tag ? h('small', {}, ' ' + p.tag) : ''), p.nobar ? '' : h('div', { class: 'bar' }, h('i', { style: `width:${(clamp(p.hp) * 100).toFixed(0)}%` }))));
  }
  /** 数字・言葉をうかべる。who：'enemy'・'team'・手持ちの番号 */
  num(who, text, cls = '') {
    let x, y;
    if (who === 'team') { const r = this.tFill.parentElement.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top - 8; }
    else if (who === 'box') { const r = this.box.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height * 0.3; }
    else [x, y] = this.screenOf(this.headOf(who));
    const el = h('div', { class: 'd-num ' + cls, style: `left:${x + (Math.random() - 0.5) * 30}px;top:${y}px` }, String(text));
    this.numLayer.appendChild(el);
    this.nums.push({ el, t: 0, life: 1.1 });
  }

  // ---------------------------------------------------------------- 動き
  anim(who, name, back = 'idle') {
    const M = who === 'enemy' ? this.enemy : this.members[who];
    if (!M) return;
    const m = M.m, n = m.has(name) ? name : name === 'attack2' && m.has('attack1') ? 'attack1' : name === 'skill' && m.has('attack1') ? 'attack1' : null;
    if (!n) return;
    m.play(n, { loop: false, force: true, fade: 0.08, onEnd: () => m.has(back) && m.play(back, { fade: 0.2 }) });
  }
  flash(who, color = 0xffffff, amt = 1) { const M = who === 'enemy' ? this.enemy : this.members[who]; if (M) M.m.flash(color, amt, 3); }
  /** 手持ちの子から相手へ光の玉 */
  shot(i, el, onHit, big = false) { this.shotTo(i, 'enemy', el, onHit, big); }
  /** from から to へ光の玉（'enemy'・手持ちの番号） */
  shotTo(fromWho, toWho, el, onHit, big = false) {
    const col = new THREE.Color(ELHEX[el] || '#ffffff');
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
    const from = this.centerOf(fromWho), to = this.centerOf(toWho);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.shots.push({ mesh, from, to, t: 0, dur: 0.32, arc: 0.6, size: big ? 2.2 : 1.3, onHit });
  }
  burst(at, color = 0xffffff, n = 14, speed = 2.4, size = 0.08) {
    const c = new THREE.Color(color);
    for (let k = 0; k < n; k++) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 6, 5), new THREE.MeshBasicMaterial({ color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.position.copy(at);
      const a = Math.random() * TAU, u = Math.random() * 2 - 1, s = speed * (0.5 + Math.random() * 0.7);
      const v = new THREE.Vector3(Math.cos(a) * Math.sqrt(1 - u * u), u, Math.sin(a) * Math.sqrt(1 - u * u)).multiplyScalar(s);
      this.scene.add(mesh);
      this.parts.push({ mesh, v, t: 0, life: 0.5 + Math.random() * 0.4, g: 1.5 });
    }
  }
  /** 箱にダメージを受けた揺れ */
  hitBox() {
    // 版7.4：前は箱の枠を CSS の transform でゆらしていたが、iPad の Safari ではそのあと箱の絵（canvas）が
    // 描き直されなくなることがあった（弾が来ているのに見えない）。ゆれは箱の絵の中で描き、枠は色だけ変える。
    this.boxShake = 0.3;
    this.boxWrap.classList.add('d-hit');
    clearTimeout(this._hitT); this._hitT = setTimeout(() => this.boxWrap.classList.remove('d-hit'), 320);
  }
  /** 相手がたおれた */
  async enemyDown() {
    const E = this.enemy;
    if (!E) return;
    this.anim('enemy', E.m.has('down') ? 'down' : 'hit', E.m.has('down') ? null : 'idle');
    E.m.flash(0xffffff, 1, 2);
    this.burst(this.centerOf('enemy'), 0xfff3dd, 18, 2);
    await this.sleep(0.9);
  }
  /** 相手が光になって消える（逃げた・いなくなった） */
  async enemyLeave() {
    const E = this.enemy;
    if (!E) return;
    this.enemyGone = true;
    const g = E.m.group, s0 = g.scale.x;
    this.burst(this.centerOf('enemy'), 0xfff3dd, 22, 1.6);
    await this.tween(0.5, (k) => { g.scale.setScalar(s0 * (1 - k * 0.6)); for (const mt of E.m.mats) { if (mt.userData.u && mt.userData.u.uFade) mt.userData.u.uFade.value = k; } g.position.y = E.baseY + k * 0.6; });
    g.visible = false;
    if (E.disc) E.disc.visible = false;
  }
  /** 捕獲：ランタンが飛んで、吸いこんで、ゆれる。success なら光って成功、ちがえば飛び出す */
  async captureAnim(success, shakes, color = '#3FD38A') {
    const E = this.enemy;
    if (!E) { await this.sleep(1); return; }
    this.enemyGone = false;
    const L = makeLantern(color);
    L.scale.setScalar(2.2);
    this.scene.add(L);
    const from = this.toWorld(0, -1.15).setZ(1.5), to = this.centerOf('enemy');
    await this.tween(0.55, (k) => { L.position.lerpVectors(from, to, k); L.position.y += Math.sin(k * Math.PI) * 1.8; L.rotation.x = k * 8; L.rotation.z = k * 3; });
    // 吸いこむ
    const g = E.m.group, s0 = g.scale.x;
    this.burst(to, 0xbfffd8, 16, 2);
    await this.tween(0.45, (k) => { g.scale.setScalar(s0 * (1 - k) + 0.001); E.m.flash(0xbfffd8, k, 0); });
    g.visible = false;
    // 落ちる
    const top = L.position.clone(), ground = E.baseY + 0.32;
    await this.tween(0.35, (k) => { L.position.y = top.y + (ground - top.y) * k * k; L.rotation.x *= 0.85; L.rotation.z *= 0.85; });
    L.rotation.set(0, 0, 0);
    for (let i = 0; i < shakes; i++) {
      await this.sleep(0.38);
      this.onShake && this.onShake(i);
      await this.tween(0.36, (k) => { L.rotation.z = Math.sin(k * TAU) * 0.45; });
      L.rotation.z = 0;
    }
    await this.sleep(0.32);
    if (success) {
      this.burst(L.position, 0xfff3b0, 40, 3.4, 0.1);
      this.scene.remove(L);
      g.visible = true; g.scale.setScalar(s0); E.m.flash(0xffffff, 0, 6);
      this.anim('enemy', 'joy');
    } else {
      this.burst(L.position, 0xffffff, 24, 2.6);
      this.scene.remove(L);
      g.visible = true; g.scale.setScalar(s0); E.m.flash(0xffffff, 1, 4);
      this.anim('enemy', 'resist');
    }
    return true;
  }

  // ---------------------------------------------------------------- 箱の中を描く
  drawBox(f, extra = {}) {
    const cv = this.box;
    // 版7.5：iPad の Safari は、メモリが足りなくなると 2D の絵（canvas）をこわすことがある。こわれていたら作り直す
    if (!this.g || (this.g.isContextLost && this.g.isContextLost())) this.remakeBox();
    const g = this.g;
    if (!g || !cv.width) return;
    const W = cv.width, H = cv.height, k = W / BOX.W;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1; g.setLineDash([]);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    const T = this.time || 0;
    // 当たったときのゆれ（箱の中身だけをずらす）
    let sx = 0;
    if (this.boxShake > 0) { const s = this.boxShake / 0.3; sx = Math.sin(this.boxShake * 70) * 6 * s; }
    if (!Number.isFinite(sx)) sx = 0;
    g.setTransform(k, 0, 0, k, sx * k, 0);
    if (f && f.pattern) {
      // 予告（ビーム・爆弾・柱）を先に、弾をあとに。1つの弾の描き方でエラーが出ても、ほかの弾と灯は描く
      for (const pass of [true, false]) for (const b of f.bullets) { try { drawBullet(g, b, T, pass); } catch (e) { g.globalAlpha = 1; g.setLineDash([]); } }
    }
    const S0 = f ? f.soul : null;
    const S = S0 && Number.isFinite(S0.x) && Number.isFinite(S0.y) ? S0 : { x: BOX.W / 2, y: BOX.H * 0.72, r: 6 };
    // 暗さ（地底洞・目くらまし）：灯のまわりだけ見える
    const dark = f ? Math.max(f.dark || 0, f.eff && f.eff.blind > 0 ? 55 : 0) : 0;
    if (dark && f && f.pattern) {
      const gr = g.createRadialGradient(S.x, S.y, dark * 0.55, S.x, S.y, dark);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.96)');
      g.fillStyle = gr; g.fillRect(0, 0, BOX.W, BOX.H);
      // 予告だけはうすく見える
      g.globalAlpha = 0.35;
      for (const b of f.bullets) if (b.t === 'beam' || b.t === 'zone') { try { drawBullet(g, b, T, true); } catch (e) { g.setLineDash([]); } }
      g.globalAlpha = 1;
    }
    g.globalAlpha = 1;
    if (!extra.hideSoul) drawSoul(g, S, T, f && !extra.still ? f.iframe > 0 : false, f ? f.eff : null);
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
  /** 箱の絵（canvas）を新しく作り直す（こわれたとき） */
  remakeBox() {
    const old = this.box;
    const cv = h('canvas', { class: 'd-box' });
    cv.width = old.width; cv.height = old.height;
    if (old.parentNode) old.parentNode.replaceChild(cv, old);
    this.box = cv;
    this.g = cv.getContext('2d');
    this._remade = (this._remade || 0) + 1;
  }

  dispose() {
    this.alive = false;
    if (engine.overlay === this) { engine.overlay = null; document.body.classList.remove('in-duel'); }
    for (const T of this.tweens) T.res();
    this.tweens = [];
    this.clearEnemy();
    for (const M of this.members) if (M) { this.scene.remove(M.m.group); M.m.dispose(); }
    this.members = [];
    for (const s of this.shots) s.mesh.material.dispose();
    for (const p of this.parts) p.mesh.material.dispose();
    this.discTex.dispose();
    this.root.remove();
  }
}

// ---------------------------------------------------------------- 2D の描き方
function makeDiscTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  gr.addColorStop(0, 'rgba(255,240,200,0.5)'); gr.addColorStop(0.55, 'rgba(255,230,170,0.18)'); gr.addColorStop(1, 'rgba(255,230,170,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function glowBall(g, x, y, r, col, alpha = 1) {
  g.globalAlpha = alpha * 0.32; g.fillStyle = col; g.beginPath(); g.arc(x, y, r * 1.8, 0, TAU); g.fill();
  g.globalAlpha = alpha; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  g.fillStyle = '#ffffff'; g.globalAlpha = alpha * 0.85; g.beginPath(); g.arc(x - r * 0.2, y - r * 0.2, r * 0.45, 0, TAU); g.fill();
  g.globalAlpha = 1;
}
function drawBullet(g, b, T, warnPass) {
  const col = b.col || '#fff';
  if (b.hide) return;   // 見えない合図用の弾（噴き上げのきっかけなど）
  switch (b.t) {
    case 'ball': {
      if (warnPass) return;
      if (b.warnT && b.age < b.warnT) { const bl = Math.sin(b.age * 40) > 0 ? 1 : 0.4; glowBall(g, b.x, b.y, b.r, col, bl); return; }
      glowBall(g, b.x, b.y, b.r, col, b.fake ? 0.3 : 1);
      if (b.roll) { g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 2; g.beginPath(); g.arc(b.x, b.y, b.r * 0.7, b.spin || 0, (b.spin || 0) + 2); g.stroke(); }
      return;
    }
    case 'beam': {
      const on = b.age >= b.warn && b.age < b.warn + b.on;
      if (warnPass) {
        if (b.age < b.warn) { g.globalAlpha = 0.35 + 0.35 * (Math.sin(b.age * 30) > 0 ? 1 : 0); g.strokeStyle = col; g.lineWidth = b.slash ? 1.5 : 2; g.setLineDash([6, 5]); g.beginPath(); g.moveTo(b.x1, b.y1); g.lineTo(b.x2, b.y2); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; }
        return;
      }
      if (on || (b.age >= b.warn + b.on && b.age < b.warn + b.on + 0.15)) {
        const fade = on ? 1 : 1 - (b.age - b.warn - b.on) / 0.15;
        g.globalAlpha = 0.45 * fade; g.strokeStyle = col; g.lineWidth = b.w * 1.6; g.lineCap = 'round';
        g.beginPath(); g.moveTo(b.x1, b.y1); g.lineTo(b.x2, b.y2); g.stroke();
        g.globalAlpha = fade; g.lineWidth = b.w * 0.75; g.stroke();
        g.strokeStyle = '#fff'; g.lineWidth = b.w * 0.3; g.stroke();
        g.globalAlpha = 1; g.lineCap = 'butt';
      }
      return;
    }
    case 'rect': {
      if (b.pillar) {
        if (warnPass && !b.active && b.age < b.warn) { g.globalAlpha = 0.25 + 0.25 * (Math.sin(b.age * 26) > 0 ? 1 : 0); g.fillStyle = col; g.fillRect(b.x, b.y, b.w, b.h); g.globalAlpha = 1; }
        if (!warnPass && b.active) { g.fillStyle = col; g.fillRect(b.x, b.y, b.w, b.h); g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(b.x + b.w * 0.35, b.y, b.w * 0.3, b.h); }
        return;
      }
      if (warnPass) return;
      g.fillStyle = col;
      if (b.gap) { g.fillRect(b.x, b.y, b.w, b.gap[0] - b.y); g.fillRect(b.x, b.gap[1], b.w, b.y + b.h - b.gap[1]); }
      else g.fillRect(b.x, b.y, b.w, b.h);
      g.fillStyle = 'rgba(255,255,255,0.55)';
      if (b.gap) { g.fillRect(b.x + b.w * 0.4, b.y, b.w * 0.2, b.gap[0] - b.y); g.fillRect(b.x + b.w * 0.4, b.gap[1], b.w * 0.2, b.y + b.h - b.gap[1]); }
      return;
    }
    case 'ring': {
      if (warnPass) return;
      g.strokeStyle = col; g.lineWidth = b.th; g.globalAlpha = 0.95;
      g.beginPath();
      if (b.gap) g.arc(b.x, b.y, Math.max(0.1, b.R), b.gap[0] + b.gap[1], b.gap[0] + TAU); else g.arc(b.x, b.y, Math.max(0.1, b.R), 0, TAU);
      g.stroke(); g.globalAlpha = 1;
      return;
    }
    case 'zone': {
      const warn = b.warn || 0, live = b.age >= warn && (b.on == null || b.age < warn + b.on);
      if (warnPass) {
        if (b.age < warn) {
          g.globalAlpha = 0.14; g.fillStyle = b.shadow ? '#000' : col; g.beginPath(); g.arc(b.x, b.y, b.r, 0, TAU); g.fill();
          g.globalAlpha = 0.5 + 0.4 * (Math.sin(b.age * 24) > 0 ? 1 : 0); g.strokeStyle = b.shadow ? '#888' : col; g.lineWidth = 1.6; g.setLineDash([5, 4]);
          g.beginPath(); g.arc(b.x, b.y, b.r * (0.4 + 0.6 * b.age / warn), 0, TAU); g.stroke(); g.setLineDash([]);
          g.beginPath(); g.arc(b.x, b.y, b.r, 0, TAU); g.stroke(); g.globalAlpha = 1;
        }
        return;
      }
      if (live) {
        g.globalAlpha = b.pool || b.fire ? 0.6 : 0.88; g.fillStyle = col; g.beginPath(); g.arc(b.x, b.y, b.r, 0, TAU); g.fill();
        g.globalAlpha = 0.6; g.fillStyle = '#fff'; g.beginPath(); g.arc(b.x, b.y, b.r * 0.45, 0, TAU); g.fill(); g.globalAlpha = 1;
      } else if (b.on != null && b.age >= warn + b.on && b.age < warn + b.on + 0.2) {
        g.globalAlpha = 1 - (b.age - warn - b.on) / 0.2; g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.arc(b.x, b.y, b.r * 1.2, 0, TAU); g.stroke(); g.globalAlpha = 1;
      }
      return;
    }
  }
}
function drawSoul(g, S, T, blink, eff) {
  if (blink && Math.sin(T * 40) > 0.2) return;
  const x = S.x, y = S.y, r = S.r * 1.25;
  let col = SOUL;
  if (eff) { if (eff.stun > 0) col = '#e0a04a'; else if (eff.slow > 0) col = '#9fe6ff'; else if (eff.confuse > 0) col = '#c49aff'; }
  g.globalAlpha = 0.28; g.fillStyle = col; g.beginPath(); g.arc(x, y, r * 2.1, 0, TAU); g.fill();
  g.globalAlpha = 1;
  // ともしび（しずくの形の炎）
  const fl = Math.sin(T * 18) * 0.12;
  g.fillStyle = col;
  g.beginPath();
  g.moveTo(x, y - r * (1.75 + fl));
  g.bezierCurveTo(x + r * 0.95, y - r * 0.6, x + r * 1.05, y + r * 0.85, x, y + r);
  g.bezierCurveTo(x - r * 1.05, y + r * 0.85, x - r * 0.95, y - r * 0.6, x, y - r * (1.75 + fl));
  g.fill();
  g.fillStyle = '#fffbe8';
  g.beginPath(); g.ellipse(x, y + r * 0.2, r * 0.42, r * 0.55, 0, 0, TAU); g.fill();
}
