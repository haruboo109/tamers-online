// 地面の高さ・当たり判定・水
export class Heightfield {
  constructor(L) {
    this.n = L.n; this.ext = L.ext; this.step = L.step; this.k = L.hscale;
    this.h = L.heights;   // [j][i]：j=z方向、i=x方向
    this.bridge = L.bridge || null;
  }
  ground(x, z) {
    const n = this.n, s = this.step;
    let fx = (x + this.ext) / s, fz = (z + this.ext) / s;
    fx = Math.max(0, Math.min(n - 1.001, fx)); fz = Math.max(0, Math.min(n - 1.001, fz));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const h = this.h;
    const a = h[j][i], b = h[j][i + 1], c = h[j + 1][i], d = h[j + 1][i + 1];
    // メッシュと同じ三角形分割で補間（Blender の四角形の対角線は Three では (i,j+1)-(i+1,j)）
    let y;
    if (u + v <= 1) y = a + (b - a) * u + (c - a) * v;
    else y = d + (c - d) * (1 - u) + (b - d) * (1 - v);
    return y * this.k;
  }
  /** 橋の上なら橋の高さ */
  height(x, z) {
    let y = this.ground(x, z);
    const B = this.bridge;
    if (B) {
      const dx = x - B.center[0], dz = z - B.center[1];
      const t = dx * B.along[0] + dz * B.along[1];
      const s = Math.abs(dx * -B.along[1] + dz * B.along[0]);
      if (Math.abs(t) < B.halfLen && s < B.halfW + 0.3) {
        const by = B.base + B.arch * (1 - (t / 6.5) ** 2) + 0.1;
        if (by > y - 0.2) y = Math.max(y, by);
      }
    }
    return y;
  }
  normalY(x, z) {
    const e = 0.8;
    const dx = this.ground(x + e, z) - this.ground(x - e, z);
    const dz = this.ground(x, z + e) - this.ground(x, z - e);
    return 1 / Math.sqrt(1 + (dx / (2 * e)) ** 2 + (dz / (2 * e)) ** 2);
  }
}

export class FlatGround {
  constructor(fn) { this.fn = fn || (() => 0); }
  height(x, z) { return this.fn(x, z); }
  ground(x, z) { return this.fn(x, z); }
}

/** 円の当たり判定を格子に入れて速く調べる */
export class Colliders {
  constructor(list = [], cell = 6) {
    this.cell = cell;
    this.map = new Map();
    this.dyn = [];
    for (const c of list) this.add(c[0], c[1], c[2]);
  }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(x, z, r, tag = null) {
    const c = { x, z, r, tag, on: true };
    const s = this.cell;
    const i0 = Math.floor((x - r) / s), i1 = Math.floor((x + r) / s);
    const j0 = Math.floor((z - r) / s), j1 = Math.floor((z + r) / s);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j);
      if (!this.map.has(k)) this.map.set(k, []);
      this.map.get(k).push(c);
    }
    return c;
  }
  /** pos {x,z} を押し出す。押し出したら true */
  resolve(pos, r) {
    const s = this.cell;
    const i = Math.floor(pos.x / s), j = Math.floor(pos.z / s);
    let hit = false;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const arr = this.map.get(this.key(i + di, j + dj));
      if (!arr) continue;
      for (const c of arr) {
        if (!c.on) continue;
        const dx = pos.x - c.x, dz = pos.z - c.z, rr = r + c.r;
        const d2 = dx * dx + dz * dz;
        if (d2 < rr * rr && d2 > 1e-8) {
          const d = Math.sqrt(d2), push = rr - d;
          pos.x += dx / d * push; pos.z += dz / d * push;
          hit = true;
        }
      }
    }
    for (const c of this.dyn) {
      if (!c.on) continue;
      const dx = pos.x - c.x, dz = pos.z - c.z, rr = r + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-8) { const d = Math.sqrt(d2), push = rr - d; pos.x += dx / d * push; pos.z += dz / d * push; hit = true; }
    }
    return hit;
  }
  /** 線分の当たり（根の門の封印など） */
  addLine(a, b, r, tag) {
    const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (r * 1.2)));
    const out = [];
    for (let k = 0; k <= n; k++) { const t = k / n; out.push(this.addDyn(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r, tag)); }
    return out;
  }
  addDyn(x, z, r, tag) { const c = { x, z, r, tag, on: true }; this.dyn.push(c); return c; }
  /** 見通しを木などがさえぎるか（ゆるく） */
  blocked(ax, az, bx, bz, r = 0.2) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / 1.5);
    for (let k = 1; k < n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const arr = this.map.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
      if (!arr) continue;
      for (const c of arr) if (c.r > 0.5 && (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + r) ** 2) return true;
    }
    return false;
  }
}

/** 世界1の水（小川・池）：水面の高さと深さ */
export class Water {
  constructor(L) {
    this.stream = L.stream || [];   // [x, z, level]
    this.pond = L.pond || null;
    this.pools = L.pools || [];     // 温泉など：{ center:[x,z], level, r }
  }
  /** 水の中なら { level, depth } */
  at(x, z, ground) {
    let best = null;
    const P = this.pond;
    if (P) {
      const d = Math.hypot(x - P.center[0], z - P.center[1]);
      if (d < P.r && P.level > ground) best = { level: P.level, depth: P.level - ground, pond: true };
    }
    for (const Q of this.pools) {
      const d = Math.hypot(x - Q.center[0], z - Q.center[1]);
      if (d < Q.r && Q.level > ground && (!best || Q.level - ground > best.depth)) best = { level: Q.level, depth: Q.level - ground, pool: Q };
    }
    const S = this.stream;
    for (let i = 0; i < S.length - 1; i++) {
      const a = S[i], b = S[i + 1];
      const vx = b[0] - a[0], vz = b[1] - a[1];
      const wx = x - a[0], wz = z - a[1];
      const L2 = vx * vx + vz * vz;
      const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / L2));
      const px = a[0] + vx * t, pz = a[1] + vz * t;
      const d2 = (x - px) ** 2 + (z - pz) ** 2;
      if (d2 < 4.4 * 4.4) {
        const lvl = a[2] + (b[2] - a[2]) * t;
        if (lvl > ground && (!best || lvl - ground > best.depth)) best = { level: lvl, depth: lvl - ground, stream: true };
      }
    }
    return best;
  }
  nearStream(x, z, r = 7) {
    const S = this.stream;
    for (let i = 0; i < S.length - 1; i++) {
      const a = S[i], b = S[i + 1];
      const vx = b[0] - a[0], vz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / (vx * vx + vz * vz)));
      if ((x - a[0] - vx * t) ** 2 + (z - a[1] - vz * t) ** 2 < r * r) return true;
    }
    return false;
  }
}
