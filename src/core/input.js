// 入力：左の移動スティック（触れた場所に出る）、右側のドラッグでカメラ、ピンチでズーム、キーボード
import { clamp } from './util.js';

const KEYMAP = {
  KeyJ: 'attack', KeyZ: 'attack', KeyK: 'skill1', KeyX: 'skill1', KeyL: 'skill2', KeyC: 'skill2',
  Space: 'dodge', KeyF: 'capture', KeyV: 'capture', KeyU: 'unique', KeyR: 'unique',
  KeyE: 'interact', Enter: 'interact', KeyM: 'map', Tab: 'menu', KeyI: 'menu', Escape: 'back', KeyQ: 'camL', KeyP: 'camR',
  Digit1: 'swap1', Digit2: 'swap2',
};

class Input {
  init(canvas, uiRoot) {
    this.canvas = canvas;
    this.move = { x: 0, y: 0, mag: 0 };
    this.look = { dx: 0, dy: 0 };
    this.zoom = 0;
    this.down = {};
    this._pressed = new Set();
    this._released = new Set();
    this.keys = {};
    this.stickId = null; this.lookIds = new Map();
    this.stickOrigin = { x: 0, y: 0 };
    this.stickEnabled = true;
    this.lookEnabled = true;
    this.tapHandlers = [];
    this.stickEl = document.createElement('div');
    this.stickEl.className = 'stick idle pass';
    this.stickEl.innerHTML = '<i></i>';
    this.stickEl.style.display = 'none';
    uiRoot.appendChild(this.stickEl);
    this.stickR = 56;
    const opt = { passive: false };
    canvas.addEventListener('pointerdown', (e) => this._pd(e), opt);
    window.addEventListener('pointermove', (e) => this._pm(e), opt);
    window.addEventListener('pointerup', (e) => this._pu(e), opt);
    window.addEventListener('pointercancel', (e) => this._pu(e), opt);
    canvas.addEventListener('wheel', (e) => { this.zoom += e.deltaY * 0.01; e.preventDefault(); }, opt);
    window.addEventListener('keydown', (e) => this._kd(e));
    window.addEventListener('keyup', (e) => this._ku(e));
    window.addEventListener('blur', () => { this.keys = {}; this.down = {}; this.stickId = null; this._resetStick(); });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    this.showStickHome(true);
  }

  showStickHome(v) {
    this._home = v;
    if (v && this.stickId == null) {
      const s = this.stickEl;
      s.style.display = this.stickEnabled ? 'block' : 'none';
      s.classList.add('idle');
      s.style.left = (Math.max(110, window.innerWidth * 0.11)) + 'px';
      s.style.top = (window.innerHeight - Math.max(120, window.innerHeight * 0.2)) + 'px';
      s.firstChild.style.transform = '';
    } else if (!v && this.stickId == null) this.stickEl.style.display = 'none';
  }

  setStickEnabled(v) { this.stickEnabled = v; if (!v) { this.stickId = null; this._resetStick(); } this.showStickHome(this._home); }

  _pd(e) {
    e.preventDefault();
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* */ }
    const w = window.innerWidth, hgt = window.innerHeight;
    const isMouse = e.pointerType === 'mouse';
    for (const f of this.tapHandlers) f(e);
    this._downAt = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    if (!isMouse && this.stickEnabled && this.stickId == null && e.clientX < w * 0.46 && e.clientY > hgt * 0.3) {
      this.stickId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      const s = this.stickEl;
      s.style.display = 'block'; s.classList.remove('idle');
      s.style.left = e.clientX + 'px'; s.style.top = e.clientY + 'px';
      s.firstChild.style.transform = '';
      this.stickR = Math.max(44, Math.min(70, hgt * 0.075));
      return;
    }
    if (this.lookEnabled) this.lookIds.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  _pm(e) {
    if (e.pointerId === this.stickId) {
      e.preventDefault();
      let dx = e.clientX - this.stickOrigin.x, dy = e.clientY - this.stickOrigin.y;
      const d = Math.hypot(dx, dy), R = this.stickR;
      if (d > R * 1.6) {   // 指がはみ出したらスティックごとついてくる
        const k = (d - R * 1.6) / d;
        this.stickOrigin.x += dx * k; this.stickOrigin.y += dy * k;
        this.stickEl.style.left = this.stickOrigin.x + 'px'; this.stickEl.style.top = this.stickOrigin.y + 'px';
        dx = e.clientX - this.stickOrigin.x; dy = e.clientY - this.stickOrigin.y;
      }
      const dd = Math.hypot(dx, dy);
      const m = clamp(dd / R, 0, 1);
      const nx = dd > 0 ? dx / dd : 0, ny = dd > 0 ? dy / dd : 0;
      const dead = 0.12;
      const mm = m < dead ? 0 : (m - dead) / (1 - dead);
      this.move.x = nx * mm; this.move.y = -ny * mm; this.move.mag = mm;
      const kx = nx * Math.min(dd, R), ky = ny * Math.min(dd, R);
      this.stickEl.firstChild.style.transform = `translate(${kx}px, ${ky}px)`;
      return;
    }
    const lk = this.lookIds.get(e.pointerId);
    if (lk) {
      if (this.lookIds.size >= 2) {   // ピンチ
        const pts = [...this.lookIds.entries()];
        const other = pts.find(([id]) => id !== e.pointerId)[1];
        const before = Math.hypot(lk.x - other.x, lk.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        this.zoom -= (after - before) * 0.02;
      } else {
        this.look.dx += e.clientX - lk.x; this.look.dy += e.clientY - lk.y;
      }
      lk.x = e.clientX; lk.y = e.clientY;
    }
  }

  _pu(e) {
    if (e.pointerId === this.stickId) { this.stickId = null; this._resetStick(); }
    this.lookIds.delete(e.pointerId);
    if (this._downAt && this._downAt.id === e.pointerId) {
      const moved = Math.hypot(e.clientX - this._downAt.x, e.clientY - this._downAt.y);
      if (moved < 12 && performance.now() - this._downAt.t < 350) this._tapped = true;
      this._downAt = null;
    }
  }

  _resetStick() {
    this.move.x = 0; this.move.y = 0; this.move.mag = 0;
    if (this._home && this.stickEnabled) this.showStickHome(true); else this.stickEl.style.display = 'none';
  }

  _kd(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    this.keys[e.code] = true;
    const b = KEYMAP[e.code];
    if (b) { if (!this.down[b]) this.press(b); e.preventDefault(); }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  }

  _ku(e) {
    this.keys[e.code] = false;
    const b = KEYMAP[e.code];
    if (b) this.release(b);
  }

  press(name) { this.down[name] = true; this._pressed.add(name); }
  release(name) { if (this.down[name]) this._released.add(name); this.down[name] = false; }
  pressed(name) { if (this._pressed.has(name)) { this._pressed.delete(name); return true; } return false; }
  released(name) { if (this._released.has(name)) { this._released.delete(name); return true; } return false; }
  tapped() { const t = this._tapped; this._tapped = false; return t; }
  clearEdges() { this._pressed.clear(); this._released.clear(); this._tapped = false; }

  /** 毎フレーム：キーボードの移動を合成して返す */
  getMove() {
    let x = this.move.x, y = this.move.y, mag = this.move.mag;
    const k = this.keys;
    const kx = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
    const ky = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
    if (kx || ky) {
      const l = Math.hypot(kx, ky);
      const walk = k.ShiftLeft || k.ShiftRight;
      const m = walk ? 0.5 : 1;
      x = kx / l * m; y = ky / l * m; mag = m;
    }
    return { x, y, mag };
  }

  consumeLook() {
    const l = { dx: this.look.dx, dy: this.look.dy, zoom: this.zoom };
    this.look.dx = 0; this.look.dy = 0; this.zoom = 0;
    if (this.keys.KeyQ) l.dx -= 6;
    if (this.keys.KeyP) l.dx += 6;
    return l;
  }

  /** DOM のボタンを入力につなぐ（押している間 down） */
  bindButton(el, name) {
    const dn = (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('pressed'); this.press(name); try { el.setPointerCapture(e.pointerId); } catch (_) { /* */ } };
    const up = (e) => { e.preventDefault(); e.stopPropagation(); el.classList.remove('pressed'); this.release(name); };
    el.addEventListener('pointerdown', dn);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', () => { if (this.down[name]) { el.classList.remove('pressed'); this.release(name); } });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    return el;
  }
}

export const input = new Input();
