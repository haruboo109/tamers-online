// よける箱（スキルチェック）：箱の中の「灯（ともしび）」をスティックで動かして、相手の攻撃をよける。
//   座標は箱の中の論理の大きさ（W×H、左上が 0,0、下が +y）。描くのは src/ui/duel.js。
//   攻撃の形は技の種類（kind）から選ぶ：近接→斬撃、弾→ねらい撃ち・雨・破裂、突進→壁、ブレス→扇、爆弾→予告の輪 …
//   弾の pw は「技の強さに対する当たりの重さ」（1 ＝ ふつう）。
import { clamp } from '../core/util.js';

export const BOX = { W: 360, H: 180 };
export const ELHEX = { fire: '#ff7a3a', water: '#5fc0ff', leaf: '#8cff6a', wind: '#8ff0d0', earth: '#e0a04a', ice: '#bff0ff', light: '#ffe27a', dark: '#c49aff', none: '#ffffff' };

/** 技の種類 → 使える攻撃の形のなかま（版7.4 で形を11ふやした：cross・boomer・bounce・split・scatter・meteor・closing・wave・geyser・grid・petals） */
const FAMILY = {
  aoe: ['shock', 'closing', 'wave', 'geyser'], dash: ['sweep', 'boomer', 'wave'], charge: ['charge', 'meteor'],
  guard: ['guard', 'petals'], buff: ['guard', 'petals'], heal: ['petals', 'guard'], roll: ['rolls', 'bounce'], trail: ['trail'], dive: ['dive', 'geyser'],
  bombs: ['bombs', 'meteor'], breath: ['breath', 'scatter', 'wave'], leap: ['leap', 'closing'], burrow: ['pillars', 'geyser'],
  zone: ['zones', 'closing'], clone: ['mirror', 'split'], pull: ['vortex', 'closing'], line: ['lasers', 'grid', 'cross'],
};
export function patternFamily(sk) {
  const k = sk?.kind || 'melee';
  if (k === 'melee') return (sk?.hits || 1) > 1 || /claw|爪|連/.test(sk?.name || '') ? ['claws', 'cross', 'boomer'] : ['slash', 'cross', 'boomer', 'claws'];
  if (k === 'proj') return sk.explode ? ['burst', 'split', 'meteor'] : (sk.count || 1) >= 3 ? ['rain', 'scatter', 'meteor'] : ['aimed', 'bounce', 'split', 'scatter'];
  return FAMILY[k] || ['slash'];
}
/** 技 → 箱の中の攻撃の形（なかまの中から技ごとに決まった1つ。同じ技はいつも同じ形。対戦でも両方で同じになる） */
export function patternForSkill(sk) {
  const fam = patternFamily(sk);
  if (fam.length === 1) return fam[0];
  const key = String(sk?.id || sk?.name || '');
  let h = 7; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return fam[h % fam.length];
}

const TAU = Math.PI * 2;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / l2, 0, 1);
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}
/** 箱を横切る直線（角度 a、点 (cx,cy) を通る）の両はし */
function lineThrough(cx, cy, a) {
  const L = 600, dx = Math.cos(a) * L, dy = Math.sin(a) * L;
  return [cx - dx, cy - dy, cx + dx, cy + dy];
}

/**
 * よける場。update(dt, mv) で灯を動かし、攻撃の形を進め、当たりを調べる。
 * opts：{ speed（灯の速さ）, r（灯の当たりの半径）, rnd, onHit(bullet), slow（ひえなどで遅い 0〜1）, dark（暗さ：灯りの輪の半径。0=明るい） }
 */
export class DodgeField {
  constructor(opts = {}) {
    this.W = BOX.W; this.H = BOX.H;
    this.soul = { x: this.W / 2, y: this.H * 0.72, r: opts.r || 6, vx: 0, vy: 0 };
    this.speed = opts.speed || 170;
    this.rnd = opts.rnd || Math.random;
    this.onHit = opts.onHit || null;
    this.slowBase = opts.slow || 0;
    this.dark = opts.dark || 0;
    this.bullets = []; this.fx = [];
    this.t = 0; this.dur = 0; this.iframe = 0; this.iframeLen = opts.iframe ?? 0.9;
    this.eff = { slow: 0, stun: 0, confuse: 0, blind: 0 };
    this.pull = null;
    this.pattern = null;
    this.hits = 0;
  }
  /** 攻撃の形を始める。spec：{ kind, el, pw, count, speed, homing, dur, diff:{spd,cnt} } */
  start(spec) {
    this.bullets = []; this.fx = []; this.t = 0; this.hits = 0; this.pull = null; this.lastAdd = 0;
    this.soul.x = this.W / 2; this.soul.y = this.H * 0.72; this.iframe = 0.6;
    const mk = spec.kind && spec.kind.includes('+') ? combo(...spec.kind.split('+')) : (PATTERNS[spec.kind] || PATTERNS.slash);
    const d = spec.diff || { spd: 1, cnt: 1 };
    const ctx = { f: this, W: this.W, H: this.H, rnd: this.rnd, col: ELHEX[spec.el] || ELHEX.none, el: spec.el || 'none', pw: spec.pw || 1, spd: d.spd || 1, cnt: d.cnt || 1, spec };
    this.pattern = mk(ctx);
    this.dur = spec.dur || this.pattern.dur || 6;
    this.spec = spec;
  }
  add(b) { b.age = 0; this.bullets.push(b); this.lastAdd = this.t; return b; }
  get done() { return this.t >= this.dur; }
  /** 版7.4：攻撃の形が止まっても、しばらく何も来なければ、ねらい撃ちを1つ足す（攻撃がまったく来ないことがないように） */
  keepAlive() {
    const S = this.soul, sp = this.spec || {}, d = sp.diff || {};
    if (this.rnd !== Math.random) return;   // 対戦（同じ乱数で同じ攻撃を出す）では足さない
    if (this.t < 1.2 || this.t > this.dur - 0.8 || this.t - (this.lastAdd ?? 0) < 2.8) return;
    if (this.bullets.some((b) => !b.dead && !b.fake)) return;
    const ex = this.rnd() * this.W, a = Math.atan2(S.y + 8, S.x - ex), v = 170 * (d.spd || 1);
    this.add({ t: 'ball', x: ex, y: -8, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 6.5, col: ELHEX[sp.el] || ELHEX.none, el: sp.el || 'none', pw: (sp.pw || 1) * 0.8, once: true });
  }

  update(dt, mv) {
    if (!this.pattern) return;
    // 版7.5：おかしな数（NaN）が1回でも入ると、灯も弾も見えなくなったまま進まなくなるので、ここで止める
    if (!Number.isFinite(dt) || dt < 0) dt = 1 / 60;
    if (!Number.isFinite(this.t)) this.t = 0;
    this.t += dt;
    const S = this.soul, E = this.eff;
    for (const k in E) if (!(E[k] > 0)) E[k] = 0; else E[k] = Math.max(0, E[k] - dt);
    if (!Number.isFinite(this.iframe)) this.iframe = 0;
    if (this.iframe > 0) this.iframe -= dt;
    // 灯を動かす（しびれ＝止まる・まどわし＝左右が逆・ひえ＝遅い）
    let mx = mv && Number.isFinite(mv.x) ? mv.x : 0, my = mv && Number.isFinite(mv.y) ? -mv.y : 0;
    if (E.confuse > 0) { mx = -mx; my = -my; }
    let sp = this.speed * (1 - Math.max(this.slowBase, E.slow > 0 ? 0.45 : 0));
    if (E.stun > 0) sp = 0;
    S.vx = mx * sp; S.vy = my * sp;
    if (this.pull) { const dx = this.pull.x - S.x, dy = this.pull.y - S.y, l = Math.hypot(dx, dy) || 1; S.vx += dx / l * this.pull.f; S.vy += dy / l * this.pull.f; }
    S.x = clamp(S.x + S.vx * dt, S.r + 2, this.W - S.r - 2);
    S.y = clamp(S.y + S.vy * dt, S.r + 2, this.H - S.r - 2);
    if (!Number.isFinite(S.x) || !Number.isFinite(S.y)) { S.x = this.W / 2; S.y = this.H * 0.72; S.vx = S.vy = 0; }
    if (this.t < this.dur) {
      // 形の動きでエラーが出ても、弾の動き・当たり・時間は進める（攻撃が止まったままにならないように）
      try { this.pattern.update(dt); } catch (e) { if (!this._perr) { this._perr = true; console.error('[dodge] pattern', e); } }
      this.keepAlive();
    }
    // 弾を動かす（数がおかしくなった弾は消す）
    this.bullets = this.bullets.filter((b) => Number.isFinite(b.x ?? b.x1) && Number.isFinite(b.y ?? b.y1));
    for (const b of this.bullets) {
      b.age += dt;
      if (b.update) { try { b.update(b, dt, this); } catch (e) { b.dead = true; } }
      if (b.vx || b.vy) { b.x += (b.vx || 0) * dt; b.y += (b.vy || 0) * dt; }
      if (b.ax || b.ay) { b.vx += (b.ax || 0) * dt; b.vy += (b.ay || 0) * dt; }
      if (b.homing && b.age < (b.homeT || 1.2)) {
        const a = Math.atan2(S.y - b.y, S.x - b.x), sp2 = Math.hypot(b.vx, b.vy);
        const cur = Math.atan2(b.vy, b.vx); let da = a - cur; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
        const na = cur + clamp(da, -b.homing * dt, b.homing * dt);
        b.vx = Math.cos(na) * sp2; b.vy = Math.sin(na) * sp2;
      }
      if (b.t === 'ring') b.R += b.vr * dt;
      if (b.life != null && b.age >= b.life) b.dead = true;
      if (b.t === 'ball' && (b.x < -60 || b.x > this.W + 60 || b.y < -80 || b.y > this.H + 60)) b.dead = true;
      if (b.t === 'rect' && (b.x > this.W + 80 || b.x + b.w < -80 || b.y > this.H + 80 || b.y + b.h < -80)) b.dead = true;
      if (b.t === 'ring' && b.R > 520) b.dead = true;
    }
    // 当たり
    if (this.iframe <= 0) {
      for (const b of this.bullets) {
        if (b.dead || b.fake || !this.hitTest(b)) continue;
        this.hits++;
        this.iframe = this.iframeLen;
        if (b.once) b.dead = true;
        this.onHit && this.onHit(b);
        break;
      }
    }
    this.bullets = this.bullets.filter((b) => !b.dead);
    // 時間が来たら弾は消える
    if (this.t >= this.dur) this.bullets.length = 0;
  }

  /** その弾が今、灯に当たっているか */
  hitTest(b) {
    const S = this.soul, r = S.r;
    switch (b.t) {
      case 'ball': return dist(b.x, b.y, S.x, S.y) < b.r + r * 0.8;
      case 'beam': return b.age >= b.warn && b.age < b.warn + b.on && segDist(S.x, S.y, b.x1, b.y1, b.x2, b.y2) < b.w / 2 + r * 0.7;
      case 'rect': return S.x + r * 0.7 > b.x && S.x - r * 0.7 < b.x + b.w && S.y + r * 0.7 > b.y && S.y - r * 0.7 < b.y + b.h && !(b.gap && S.y - r > b.gap[0] && S.y + r < b.gap[1]) && !(b.gapX && S.x - r > b.gapX[0] && S.x + r < b.gapX[1]);
      case 'ring': {
        const d = dist(b.x, b.y, S.x, S.y);
        if (Math.abs(d - b.R) > b.th / 2 + r * 0.7) return false;
        if (!b.gap) return true;
        // gap：[すきまの始まりの角度, すきまの幅]。すきまの中にいれば当たらない
        let a = Math.atan2(S.y - b.y, S.x - b.x) - b.gap[0]; while (a < 0) a += TAU; while (a > TAU) a -= TAU;
        return a > b.gap[1];
      }
      case 'zone': return b.age >= (b.warn || 0) && (b.on == null || b.age < (b.warn || 0) + b.on) && dist(b.x, b.y, S.x, S.y) < b.r + r * 0.5;
      default: return false;
    }
  }
}

// ---------------------------------------------------------------- 攻撃の形
// 各関数は ctx を受けとり { dur, update(dt) } を返す。ctx.f.add() で弾を出す
const every = (period) => { let acc = period * 0.6; return (dt) => { acc += dt; if (acc >= period) { acc -= period; return true; } return false; }; };
const ball = (x, y, vx, vy, r, c, extra = {}) => ({ t: 'ball', x, y, vx, vy, r, col: c.col, el: c.el, pw: c.pw, once: true, ...extra });

export const PATTERNS = {
  // 上から降る雨（弾の数が多い技）
  rain(c) {
    const tick = every(0.15 / c.cnt), slant = (c.rnd() - 0.5) * 90;
    return { dur: 6, update(dt) { if (tick(dt)) { const x = c.rnd() * (c.W + 60) - 30; c.f.add(ball(x, -10, slant + (c.rnd() - 0.5) * 30, (100 + c.rnd() * 70) * c.spd, 6 + c.rnd() * 2, c)); } } };
  },
  // ねらい撃ち（上の3か所から灯をねらう。ホーミングの技はすこし曲がる）
  aimed(c) {
    const tick = every(0.46 / c.cnt), hom = c.spec.homing ? 1.8 : 0;
    let i = 0;
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const ex = [c.W * 0.2, c.W * 0.5, c.W * 0.8][i % 3], ey = -6, S = c.f.soul, three = i++ % 2 === 1;
      const a = Math.atan2(S.y - ey, S.x - ex) + (c.rnd() - 0.5) * 0.15, sp = 185 * c.spd;
      for (const da of three ? [-0.28, 0, 0.28] : [0]) c.f.add(ball(ex, ey, Math.cos(a + da) * sp, Math.sin(a + da) * sp, 6.5, c, { homing: da ? 0 : hom, homeT: 1.0 }));
    } };
  },
  // 破裂弾：大きな弾が灯の近くまで来て、まわりに割れる
  burst(c) {
    const tick = every(1.35 / Math.sqrt(c.cnt));
    return { dur: 6.4, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, tx = clamp(S.x + (c.rnd() - 0.5) * 80, 30, c.W - 30), ty = clamp(S.y + (c.rnd() - 0.5) * 50, 30, c.H - 30);
      const sx = c.rnd() * c.W, T = 0.75;
      c.f.add({ t: 'ball', x: sx, y: -12, vx: (tx - sx) / T, vy: (ty + 12) / T, r: 11, col: c.col, el: c.el, pw: c.pw, life: T, once: true, big: true,
        update(b, _dt, f) { if (b.age >= T - 0.01 && !b.popped) { b.popped = true; const n = Math.round(8 * Math.sqrt(c.cnt)); for (let k = 0; k < n; k++) { const a = k / n * TAU + c.rnd() * 0.2; f.add(ball(b.x, b.y, Math.cos(a) * 120 * c.spd, Math.sin(a) * 120 * c.spd, 5, c)); } } } });
    } };
  },
  // 斬撃：予告の細い線 → すばやい太い線
  slash(c) {
    const tick = every(0.72 / Math.sqrt(c.cnt));
    return { dur: 5.6, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, a = (c.rnd() < 0.5 ? 0.35 : -0.35) + (c.rnd() - 0.5) * 0.9 + (c.rnd() < 0.3 ? Math.PI / 2 : 0);
      const cx = S.x + (c.rnd() - 0.5) * 24, cy = S.y + (c.rnd() - 0.5) * 18;
      for (const da of c.rnd() < 0.35 ? [0, Math.PI / 2] : [0]) {
        const [x1, y1, x2, y2] = lineThrough(cx, cy, a + da);
        c.f.add({ t: 'beam', x1, y1, x2, y2, w: 13, warn: 0.44 / Math.sqrt(c.spd), on: 0.18, life: 1.0, col: c.col, el: c.el, pw: c.pw, slash: true });
      }
    } };
  },
  // 爪：平行な3本の線が少しずつずれて来る
  claws(c) {
    const tick = every(1.0 / Math.sqrt(c.cnt));
    return { dur: 5.8, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, a = (c.rnd() < 0.5 ? 1 : -1) * (0.6 + c.rnd() * 0.5);
      const nx = -Math.sin(a), ny = Math.cos(a);
      for (let k = -1; k <= 1; k++) {
        const [x1, y1, x2, y2] = lineThrough(S.x + nx * k * 30, S.y + ny * k * 30, a);
        c.f.add({ t: 'beam', x1, y1, x2, y2, w: 10, warn: (0.4 + (k + 1) * 0.09) / Math.sqrt(c.spd), on: 0.16, life: 1.1, col: c.col, el: c.el, pw: c.pw * 0.8, slash: true });
      }
    } };
  },
  // 突進：すきまのある壁が横から来る
  sweep(c) {
    const tick = every(1.25 / Math.sqrt(c.cnt));
    let side = c.rnd() < 0.5 ? -1 : 1;
    return { dur: 6.2, update(dt) {
      if (!tick(dt)) return;
      const g = 44 - Math.min(12, (c.spd - 1) * 20), gy = 12 + c.rnd() * (c.H - g - 24);
      const w = 18, sp = 160 * c.spd * side;
      c.f.add({ t: 'rect', x: side > 0 ? -w : c.W, y: 0, w, h: c.H, vx: sp, vy: 0, gap: [gy, gy + g], col: c.col, el: c.el, pw: c.pw, once: true });
      side = c.rnd() < 0.7 ? -side : side;
    } };
  },
  // 体当たり：大きな玉が光ってから、灯のいた所へ一直線
  charge(c) {
    const tick = every(1.45 / Math.sqrt(c.cnt));
    return { dur: 6.2, update(dt) {
      if (!tick(dt)) return;
      const x = 20 + c.rnd() * (c.W - 40);
      c.f.add({ t: 'ball', x, y: -4, vx: 0, vy: 0, r: 15, col: c.col, el: c.el, pw: c.pw * 1.3, once: true, big: true, warnT: 0.6,
        update(b, _dt, f) {
          if (b.age < 0.6) { b.y = -4 + b.age * 30; return; }
          if (!b.go) { b.go = true; const S = f.soul, a = Math.atan2(S.y - b.y, S.x - b.x), sp = 330 * c.spd; b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp; }
        } });
    } };
  },
  // 衝撃波：すきまのある輪が広がる
  shock(c) {
    const tick = every(1.1 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const x = c.rnd() < 0.5 ? c.W / 2 : 30 + c.rnd() * (c.W - 60), y = c.rnd() < 0.6 ? -10 : c.H * c.rnd();
      const S = c.f.soul, toS = Math.atan2(S.y - y, S.x - x), gw = 0.9 - Math.min(0.3, (c.spd - 1));
      const g0 = toS + (c.rnd() - 0.5) * 1.6 - gw / 2;
      c.f.add({ t: 'ring', x, y, R: 4, vr: 95 * c.spd, th: 7, gap: [g0, gw], col: c.col, el: c.el, pw: c.pw, life: 6 });
    } };
  },
  // 爆弾：予告の輪 → 爆発（いくつかは灯の真上）
  bombs(c) {
    const tick = every(0.4 / c.cnt);
    let i = 0;
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, on = i++ % 3 === 0;
      const x = on ? S.x : 20 + c.rnd() * (c.W - 40), y = on ? S.y : 16 + c.rnd() * (c.H - 32);
      c.f.add({ t: 'zone', x, y, r: 25, warn: 0.75 / Math.sqrt(c.spd), on: 0.22, life: 1.4, col: c.col, el: c.el, pw: c.pw, bomb: true });
    } };
  },
  // ブレス：上から扇のように吹きつける（左右にふれる）
  breath(c) {
    let acc = 0; const ox = c.W * (0.3 + c.rnd() * 0.4);
    return { dur: 6, update(dt) {
      acc += dt * 34 * Math.sqrt(c.cnt);
      const T = c.f.t, base = Math.PI / 2 + Math.sin(T * 1.6) * 1.0;
      while (acc >= 1) { acc -= 1; const a = base + (c.rnd() - 0.5) * 0.32, sp = (150 + c.rnd() * 50) * c.spd; c.f.add(ball(ox, -8, Math.cos(a) * sp, Math.sin(a) * sp, 5, c, { pw: c.pw * 0.6, puff: true })); }
    } };
  },
  // 転がる玉：左右から、高さのちがう玉が転がってくる
  rolls(c) {
    const tick = every(0.7 / c.cnt);
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const left = c.rnd() < 0.5, r = 11 + c.rnd() * 6, y0 = r + c.rnd() * (c.H - r * 2), sp = (110 + c.rnd() * 70) * c.spd * (left ? 1 : -1), amp = c.rnd() < 0.5 ? 0 : 18 + c.rnd() * 18;
      c.f.add({ t: 'ball', x: left ? -r : c.W + r, y: y0, vx: sp, vy: 0, r, col: c.col, el: c.el, pw: c.pw, once: true, big: true, roll: true,
        update(b) { if (amp) b.y = y0 + Math.sin(b.age * 5) * amp; b.spin = (b.spin || 0) + sp * 0.002; } });
    } };
  },
  // 足あとの炎（動く火元が通ったあとに、しばらく燃える床）
  trail(c) {
    const src = { x: c.rnd() * c.W, y: c.rnd() * c.H, a: c.rnd() * TAU };
    let acc = 0;
    return { dur: 6.5, update(dt) {
      const S = c.f.soul, want = Math.atan2(S.y - src.y, S.x - src.x);
      let da = want - src.a; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      src.a += clamp(da, -2.2 * dt, 2.2 * dt);
      src.x = clamp(src.x + Math.cos(src.a) * 125 * c.spd * dt, 8, c.W - 8); src.y = clamp(src.y + Math.sin(src.a) * 125 * c.spd * dt, 8, c.H - 8);
      acc += dt;
      if (acc > 0.09) { acc = 0; c.f.add({ t: 'zone', x: src.x, y: src.y, r: 9, warn: 0.18, life: 2.0, col: c.col, el: c.el, pw: c.pw * 0.7, fire: true }); }
    } };
  },
  // もぐって飛び出す：灯を追う影 → 下から飛び出す
  dive(c) {
    const tick = every(1.0 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      c.f.add({ t: 'zone', x: c.f.soul.x, y: c.f.soul.y, r: 22, warn: 0.78 / Math.sqrt(c.spd), on: 0.3, life: 1.4, col: c.col, el: c.el, pw: c.pw * 1.2, shadow: true,
        update(b, _dt, f) { if (b.age < 0.6) { b.x += (f.soul.x - b.x) * Math.min(1, _dt * 3); b.y += (f.soul.y - b.y) * Math.min(1, _dt * 3); } } });
    } };
  },
  // 大ジャンプ：灯の所に大きな予告 → 着地の衝撃と輪
  leap(c) {
    const tick = every(1.7 / Math.sqrt(c.cnt));
    return { dur: 6.4, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, x = S.x, y = S.y;
      c.f.add({ t: 'zone', x, y, r: 38, warn: 1.0, on: 0.2, life: 1.3, col: c.col, el: c.el, pw: c.pw * 1.4, bomb: true,
        update(b, _dt, f) { if (b.age >= 1.0 && !b.rung) { b.rung = true; f.add({ t: 'ring', x, y, R: 38, vr: 120 * c.spd, th: 6, gap: null, col: c.col, el: c.el, pw: c.pw * 0.6, life: 0.55 }); } } });
    } };
  },
  // 地面から突き出す柱（1本は灯の真下）
  pillars(c) {
    const tick = every(0.85 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const xs = [c.f.soul.x]; const n = 1 + Math.round(c.rnd() * Math.min(2, c.cnt));
      for (let k = 0; k < n; k++) xs.push(16 + c.rnd() * (c.W - 32));
      for (const x of xs) c.f.add({ t: 'rect', x: x - 11, y: 0, w: 22, h: c.H, vx: 0, vy: 0, col: c.col, el: c.el, pw: c.pw, warn: 0.6 / Math.sqrt(c.spd), on: 0.35, life: 1.3, pillar: true,
        update(b) { b.active = b.age >= b.warn && b.age < b.warn + b.on; b.fake = !b.active; } });
    } };
  },
  // 毒や砂のたまり：広がる床＋少しの雨
  zones(c) {
    const tickZ = every(0.7 / Math.sqrt(c.cnt)), tickR = every(0.32 / c.cnt);
    return { dur: 6.2, update(dt) {
      if (tickZ(dt)) c.f.add({ t: 'zone', x: 20 + c.rnd() * (c.W - 40), y: 16 + c.rnd() * (c.H - 32), r: 20 + c.rnd() * 12, warn: 0.6, life: 3.2, col: c.col, el: c.el, pw: c.pw * 0.8, pool: true });
      if (tickR(dt)) c.f.add(ball(c.rnd() * c.W, -8, (c.rnd() - 0.5) * 40, (110 + c.rnd() * 40) * c.spd, 5, c, { pw: c.pw * 0.6 }));
    } };
  },
  // うずまき：まん中に引きこまれながら、回る弾をよける
  vortex(c) {
    const cx = c.W / 2, cy = c.H / 2; let a = 0, acc = 0;
    c.f.pull = { x: cx, y: cy, f: 38 * c.spd };
    return { dur: 6, update(dt) {
      a += dt * 1.6; acc += dt * 8 * Math.sqrt(c.cnt);
      while (acc >= 1) { acc -= 1; for (let k = 0; k < 3; k++) { const aa = a + k * TAU / 3, sp = 95 * c.spd; c.f.add(ball(cx, cy, Math.cos(aa) * sp, Math.sin(aa) * sp, 5.5, c, { pw: c.pw * 0.8 })); } }
    } };
  },
  // 分身：ねらい撃ちのうち半分は「まぼろし」（うすい弾は当たらない）
  mirror(c) {
    const tick = every(0.3 / c.cnt);
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const ex = c.rnd() * c.W, S = c.f.soul, a = Math.atan2(S.y + 8, S.x - ex) + (c.rnd() - 0.5) * 0.3, sp = 170 * c.spd;
      c.f.add(ball(ex, -8, Math.cos(a) * sp, Math.sin(a) * sp, 7, c, { fake: c.rnd() < 0.5 }));
    } };
  },
  // 守り・強化・回復の技を使う番：ゆっくり回る弾と、ときどきのねらい撃ち（短い）
  guard(c) {
    const cx = c.W / 2, cy = c.H / 2; let a = 0; const orbs = [];
    for (let k = 0; k < 6; k++) orbs.push(c.f.add({ t: 'ball', x: cx, y: cy, vx: 0, vy: 0, r: 7, col: c.col, el: c.el, pw: c.pw * 0.7, k, orb: true }));
    const tick = every(0.9 / c.cnt);
    return { dur: 4.6, update(dt) {
      a += dt * 1.3 * c.spd;
      const R = 34 + Math.sin(c.f.t * 1.5) * 26;
      for (const o of orbs) { const aa = a + o.k * TAU / 6; o.x = cx + Math.cos(aa) * R * 1.8; o.y = cy + Math.sin(aa) * R; }
      if (tick(dt)) { const S = c.f.soul, ex = c.rnd() * c.W, aa = Math.atan2(S.y + 8, S.x - ex); c.f.add(ball(ex, -8, Math.cos(aa) * 130 * c.spd, Math.sin(aa) * 130 * c.spd, 5.5, c)); }
    } };
  },
  // レーザー：箱を横切る線（たて・よこ・ななめ）
  lasers(c) {
    const tick = every(0.72 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, v = c.rnd() < 0.5;
      const k = 1 + (c.rnd() < 0.45 ? 1 : 0);
      for (let j = 0; j < k; j++) {
        const off = j ? (c.rnd() - 0.5) * 120 : (c.rnd() - 0.5) * 20;
        const seg = v ? [S.x + off, -10, S.x + off, c.H + 10] : [-10, S.y + off * 0.5, c.W + 10, S.y + off * 0.5];
        c.f.add({ t: 'beam', x1: seg[0], y1: seg[1], x2: seg[2], y2: seg[3], w: 15, warn: 0.6 / Math.sqrt(c.spd), on: 0.32, life: 1.3, col: c.col, el: c.el, pw: c.pw, laser: true });
      }
    } };
  },
  // うずを巻く弾（ボスのつなぎ）
  spiral(c) {
    let a = c.rnd() * TAU, acc = 0; const ox = c.W / 2, oy = -6;
    return { dur: 6, update(dt) {
      a += dt * 2.4; acc += dt * 14 * Math.sqrt(c.cnt);
      while (acc >= 1) { acc -= 1; const aa = Math.PI / 2 + Math.sin(a) * 1.15, sp = 130 * c.spd; c.f.add(ball(ox, oy, Math.cos(aa) * sp, Math.sin(aa) * sp, 5, c, { pw: c.pw * 0.7 })); }
    } };
  },

  // ---------------------------------------------------------------- 版7.4 で足した形
  // 十字斬り：灯のあたりに「＋」と「×」の2本の線が交互に来る（ななめに逃げる）
  cross(c) {
    const tick = every(0.95 / Math.sqrt(c.cnt));
    let i = 0;
    return { dur: 5.8, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, cx = S.x + (c.rnd() - 0.5) * 30, cy = S.y + (c.rnd() - 0.5) * 20, base = i++ % 2 ? Math.PI / 4 : 0;
      for (const a of [base, base + Math.PI / 2]) {
        const [x1, y1, x2, y2] = lineThrough(cx, cy, a);
        c.f.add({ t: 'beam', x1, y1, x2, y2, w: 12, warn: 0.55 / Math.sqrt(c.spd), on: 0.2, life: 1.05, col: c.col, el: c.el, pw: c.pw, slash: true });
      }
    } };
  },
  // ブーメラン：横から投げられた回る刃が、止まってから戻っていく（行きも帰りも当たる）
  boomer(c) {
    const tick = every(1.15 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const left = c.rnd() < 0.5, x0 = left ? -6 : c.W + 6, y0 = 20 + c.rnd() * (c.H - 40), S = c.f.soul;
      // 灯のいる所より少し先まで飛んで（止まるまで T 秒）、もどる
      const a = Math.atan2(S.y - y0, S.x - x0) + (c.rnd() - 0.5) * 0.3, reach = Math.hypot(S.x - x0, S.y - y0) + 30, sp = 270 * c.spd, T = clamp(2 * reach / sp, 0.6, 1.9), dec = sp / T;
      c.f.add(ball(x0, y0, Math.cos(a) * sp, Math.sin(a) * sp, 8, c, { ax: -Math.cos(a) * dec, ay: -Math.sin(a) * dec, life: 2 * T + 0.6, roll: true, once: false, update(b) { b.spin = (b.spin || 0) + 0.45; } }));
    } };
  },
  // はね返る弾：かべで2回はね返る
  bounce(c) {
    const tick = every(0.75 / c.cnt);
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const x = 20 + c.rnd() * (c.W - 40), S = c.f.soul, a = Math.atan2(S.y + 4, S.x - x) + (c.rnd() - 0.5) * 0.9, sp = 150 * c.spd;
      c.f.add(ball(x, 2, Math.cos(a) * sp, Math.abs(Math.sin(a)) * sp + 30, 6, c, { life: 3.4, bn: 2,
        update(b, _dt, f) {
          if (b.bn <= 0) return;
          if ((b.x < b.r && b.vx < 0) || (b.x > f.W - b.r && b.vx > 0)) { b.vx = -b.vx; b.bn--; }
          if ((b.y > f.H - b.r && b.vy > 0) || (b.y < b.r && b.vy < 0 && b.age > 0.3)) { b.vy = -b.vy; b.bn--; }
        } }));
    } };
  },
  // 分裂弾：落ちてきた大きな弾が、とちゅうで灯のほうへ3〜5つに割れる
  split(c) {
    const tick = every(1.05 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const x = 30 + c.rnd() * (c.W - 60), T = 0.5 + c.rnd() * 0.3;
      c.f.add({ t: 'ball', x, y: -10, vx: (c.rnd() - 0.5) * 40, vy: 150 * c.spd, r: 9, col: c.col, el: c.el, pw: c.pw, life: T, once: true, big: true,
        update(b, _dt, f) {
          if (b.age < T - 0.01 || b.popped) return;
          b.popped = true;
          const S = f.soul, a0 = Math.atan2(S.y - b.y, S.x - b.x), n = c.cnt > 1.3 ? 5 : 3;
          for (let k = 0; k < n; k++) { const a = a0 + (k - (n - 1) / 2) * 0.42; f.add(ball(b.x, b.y, Math.cos(a) * 165 * c.spd, Math.sin(a) * 165 * c.spd, 5, c, { pw: c.pw * 0.8 })); }
        } });
    } };
  },
  // 散弾：はしの1か所から、速さのちがう弾がばらばらに飛んでくる
  scatter(c) {
    const tick = every(0.9 / Math.sqrt(c.cnt));
    let i = 0;
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, side = i++ % 3;
      const ex = side === 0 ? -6 : side === 1 ? c.W + 6 : c.W * (0.25 + c.rnd() * 0.5), ey = side === 2 ? -6 : 10 + c.rnd() * (c.H - 20);
      const a0 = Math.atan2(S.y - ey, S.x - ex), n = Math.round(4 + 2 * c.cnt);
      for (let k = 0; k < n; k++) { const a = a0 + (c.rnd() - 0.5) * 0.95, sp = (115 + c.rnd() * 110) * c.spd; c.f.add(ball(ex, ey, Math.cos(a) * sp, Math.sin(a) * sp, 4.5 + c.rnd() * 2, c, { pw: c.pw * 0.7 })); }
    } };
  },
  // 流星：ななめに落ちてくる大きな星。落ちる所に小さな予告の輪
  meteor(c) {
    const tick = every(0.5 / c.cnt), dir = c.rnd() < 0.5 ? 1 : -1;
    let i = 0;
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, near = i++ % 2 === 0, tx = clamp(S.x + (c.rnd() - 0.5) * (near ? 40 : 150), 10, c.W - 10), ty = clamp(S.y + (c.rnd() - 0.5) * (near ? 24 : 70), 10, c.H - 10);
      const sx = tx - dir * 150, sy = -14, T = 0.6 / c.spd + 0.3;
      c.f.add({ t: 'zone', x: tx, y: ty, r: 11, warn: T, on: 0, life: T, col: c.col, el: c.el, pw: 0, fake: true });
      c.f.add(ball(sx, sy, (tx - sx) / T, (ty - sy) / T, 7.5, c, { big: true, life: T + 0.9 }));
    } };
  },
  // 包囲の輪：灯のまわりに弾の輪ができて、まん中へせまる（すきまは1か所。早めに輪の外へぬけてもいい）
  closing(c) {
    const tick = every(1.6 / Math.sqrt(c.cnt));
    return { dur: 6.2, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, cx = S.x, cy = S.y, n = Math.round(13 + 3 * c.cnt), gapAt = Math.floor(c.rnd() * n), R0 = 100, T = 1.45 / c.spd;
      for (let k = 0; k < n; k++) {
        if (k === gapAt || k === (gapAt + 1) % n) continue;
        const a = (k / n) * TAU, x = cx + Math.cos(a) * R0, y = cy + Math.sin(a) * R0 * 0.75;
        c.f.add(ball(x, y, (cx - x) / T, (cy - y) / T, 5, c, { pw: c.pw * 0.8, life: T * 1.5 }));
      }
    } };
  },
  // 大波：横から弾の列が波の形で流れてくる（とちゅうで向きが変わる）
  wave(c) {
    let acc = 0, side = c.rnd() < 0.5 ? 1 : -1, ph = c.rnd() * TAU, flipT = 0;
    const A = 62 + c.rnd() * 14, w = 1.6 * c.spd;
    return { dur: 6, update(dt) {
      flipT += dt; if (flipT > 3) { flipT = 0; side = -side; }
      ph += dt * w; acc += dt * 7 * Math.sqrt(c.cnt);
      while (acc >= 1) { acc -= 1; const y = c.H / 2 + Math.sin(ph) * A; c.f.add(ball(side > 0 ? -8 : c.W + 8, y, side * 150 * c.spd, 0, 5.5, c, { pw: c.pw * 0.75 })); }
    } };
  },
  // 噴き上げ：下に予告 → 弾が噴き上がって、ばらばらに落ちてくる
  geyser(c) {
    const tick = every(0.95 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, x = c.rnd() < 0.5 ? S.x : 16 + c.rnd() * (c.W - 32), warn = 0.6 / Math.sqrt(c.spd);
      c.f.add({ t: 'zone', x, y: c.H - 4, r: 16, warn, on: 0, life: warn, col: c.col, el: c.el, pw: 0, fake: true });
      c.f.add({ t: 'ball', x, y: c.H + 30, vx: 0, vy: 0, r: 0.1, col: c.col, el: c.el, pw: 0, fake: true, hide: true, life: warn + 0.05,
        update(b, _dt, f) {
          if (b.age < warn || b.done) return;
          b.done = true;
          const n = Math.round(6 * Math.sqrt(c.cnt));
          for (let k = 0; k < n; k++) f.add(ball(x + (c.rnd() - 0.5) * 8, c.H + 4, (c.rnd() - 0.5) * 90, -(200 + c.rnd() * 110) * c.spd, 5.5, c, { ay: 260 * c.spd, pw: c.pw * 0.8, life: 2.2 }));
        } });
    } };
  },
  // 舞い散る花びら：ゆらゆら左右にゆれながら、ゆっくり落ちてくる（強化・回復の番の軽い形）
  petals(c) {
    const tick = every(0.22 / c.cnt);
    return { dur: 4.8, update(dt) {
      if (!tick(dt)) return;
      const x0 = c.rnd() * c.W, ph = c.rnd() * TAU, amp = 30 + c.rnd() * 30, w = 2 + c.rnd() * 1.5, vy = (55 + c.rnd() * 40) * c.spd;
      c.f.add(ball(x0, -8, 0, vy, 5, c, { pw: c.pw * 0.7, update(b) { b.x = x0 + Math.sin(ph + b.age * w) * amp; } }));
    } };
  },
  // 格子：たてとよこのレーザーがいっしょに来る（すきまの四角へ）
  grid(c) {
    const tick = every(1.5 / Math.sqrt(c.cnt));
    return { dur: 6, update(dt) {
      if (!tick(dt)) return;
      const S = c.f.soul, nv = 2 + (c.cnt > 1.3 ? 1 : 0), nh = 1 + (c.rnd() < 0.5 ? 1 : 0);
      const xs = [S.x + (c.rnd() - 0.5) * 16], ys = [S.y + (c.rnd() - 0.5) * 12];
      for (let tries = 0; xs.length < nv && tries < 30; tries++) { const x = 20 + c.rnd() * (c.W - 40); if (xs.every((q) => Math.abs(q - x) > 50)) xs.push(x); }
      for (let tries = 0; ys.length < nh && tries < 30; tries++) { const y = 18 + c.rnd() * (c.H - 36); if (ys.every((q) => Math.abs(q - y) > 40)) ys.push(y); }
      const warn = 0.75 / Math.sqrt(c.spd);
      for (const x of xs) c.f.add({ t: 'beam', x1: x, y1: -10, x2: x, y2: c.H + 10, w: 13, warn, on: 0.3, life: warn + 0.5, col: c.col, el: c.el, pw: c.pw, laser: true });
      for (const y of ys) c.f.add({ t: 'beam', x1: -10, y1: y, x2: c.W + 10, y2: y, w: 13, warn, on: 0.3, life: warn + 0.5, col: c.col, el: c.el, pw: c.pw, laser: true });
    } };
  },
};

/** 弾の攻撃の形に「となりの形」をまぜて、2つ同時に出す（ボスの第2段階など） */
export function combo(a, b) {
  return (c) => {
    const p1 = PATTERNS[a](c), c2 = { ...c, pw: c.pw * 0.8, cnt: c.cnt * 0.65 }, p2 = PATTERNS[b](c2);
    return { dur: Math.max(p1.dur, p2.dur), update(dt) { p1.update(dt); p2.update(dt); } };
  };
}
