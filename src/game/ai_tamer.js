// 街を歩く「ほかの魔獣使い」
//  ・ひとりのとき（LocalNet）は AI の「旅の魔獣使い」が歩く。見た目はキャラ作りの組み合わせ、名前は表から作る。
//  ・同じ端末でタブを2つ開くと、BroadcastChannel でおたがいの主人公が見える（Firebase を設定したら、ほかのプレイヤーになる）。
import { HumanActor, MonsterActor } from './actors.js';
import { createMonster } from './monster.js';
import { S, activeMon } from './state.js';
import { DB, worldSpecies } from './data.js';
import { net } from '../net/net.js';
import { rng, rand, pick, dampAngle } from '../core/util.js';
import { audio } from '../core/audio.js';

const NAMES = ['ユウ', 'ハルカ', 'ソラ', 'ミオ', 'レン', 'コハク', 'アオイ', 'ヒナタ', 'カイ', 'ツムギ', 'リク', 'サクラ', 'ナギ', 'ルカ', 'シオン', 'イブキ', 'トワ', 'ミナト', 'スズ', 'カエデ', 'ハヤテ', 'ノア', 'ユキ', 'ヨル'];
const TITLES = ['見習い魔獣使い', '草原の旅人', '捕獲の名人', '闘技場の常連', '図鑑あつめ中', '凸を重ねる者', 'ランタン好き', '夜歩きの探検家', 'のんびり屋', '花冠を見た者'];
const HAIR_COLORS = ['#6B4226', '#2B2220', '#C98A3A', '#E8C66A', '#B5533C', '#F2EBDD', '#5A6FB8', '#7FB46A'];
const CLOTH_COLORS = ['#2F4F9A', '#2A9866', '#C13D4B', '#D9A21E', '#7C51C0', '#3F8FA8', '#8A5A3A', '#4A4A58'];
const LINES = [
  (p) => `こんにちは！ ${p.partnerName}と旅をしてるんだ。`,
  () => 'ランタン工房の金灯ランタン、いつか買ってみたいなあ。',
  () => '休み石に一度さわっておくと、地図からひとっとびで行けるよ。',
  () => '霧の夜のフェルンの野には、ふしぎな灯りが出るらしいよ。',
  () => 'ボスに負けても「もう一度挑む」で、すぐにやり直せるんだって。',
  () => '闘技場のランク戦、ポイントを100ためると門番に挑めるんだって。',
  () => '魔獣工房で合体するなら、相性の星をよく見てね。守りの護符もあると安心だよ。',
  () => '戦いの中で仲間の顔を押すと交代できるの、知ってた？ 眠っちゃった子もすぐ交代できるよ。',
  () => 'ランタンの数、ちゃんと見てる？ 倒した魔獣に投げられるのは1回だけだよ。',
  (p) => `${p.partnerName}の大好物を見つけるのに、ずいぶんかかったんだ。`,
  () => 'ヴァルカ火山の温泉、魔獣もいっしょにつかれるんだって。いいなあ。',
  () => '火山の噴火、赤い円から逃げるのが大変！ 溶岩が引いたあとは近道が出るらしいよ。',
  () => '東の通りのガチャ、虹色のカプセルを見たって人がいるんだ。三つ首の犬が出てきたって！',
  () => 'ガチャのがらくた、交換機で10こ集めるとガチャ券になるんだよ。捨てちゃだめだよ。',
  () => '伝説のカプセル……黄金の竜が、帽子をかぶって出てくるって本当かなあ。',
  () => '絆の星を使うと、同じ魔獣がいなくても凸できるんだって。',
];

/** AIの魔獣使いを1人作る。seed が同じなら同じ人になる */
export function makeTamer(seed) {
  const r = rng(seed);
  const R = (a) => a[Math.floor(r() * a.length)];
  const pool = [...worldSpecies(1), ...(S.flags.bossDefeated ? worldSpecies(2) : [])].filter((id) => DB.species[id].kind !== 'boss');
  const boss = S.flags.bossDefeated && r() < 0.1;
  const species = boss ? 'verdarion' : R(pool);
  const base = activeMon()?.stats.level || 5;
  return {
    id: 'ai' + seed, ai: true,
    name: R(NAMES), title: R(TITLES),
    look: { hair: Math.floor(r() * 6), hairColor: R(HAIR_COLORS), clothColor: R(CLOTH_COLORS) },
    partner: { species, level: Math.max(3, Math.min(DB.bal.levelCap, Math.round(base + r() * 8 - 3))), scale: boss ? 0.62 : +(0.9 + r() * 0.2).toFixed(2), shiny: r() < 0.04 },
    withPartner: boss || r() < 0.65,
    partnerName: DB.species[species].name,
    speed: 2.2 + r() * 0.6,
  };
}

/** 街の道の網（環状の道・十字の道・闘技場のまわり・ワープ装置の前・お店の前） */
function buildGraph(L) {
  const N = [];
  const add = (x, z, hang = false) => { N.push({ id: N.length, x, z, hang, nb: [] }); return N.length - 1; };
  const link = (a, b) => { if (!N[a].nb.includes(b)) { N[a].nb.push(b); N[b].nb.push(a); } };
  const ring = [];
  for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8; ring.push(add(36.5 * Math.cos(a), 36.5 * Math.sin(a), k % 2 === 1)); }
  for (let k = 0; k < 16; k++) link(ring[k], ring[(k + 1) % 16]);
  const inner = [];
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; inner.push(add(17.4 * Math.cos(a), 17.4 * Math.sin(a), k % 2 === 1)); }
  for (let k = 0; k < 8; k++) link(inner[k], inner[(k + 1) % 8]);
  for (let q = 0; q < 4; q++) {
    const a = q * Math.PI / 2, ux = Math.cos(a), uz = Math.sin(a);
    if (q === 1) {   // 南の道は噴水をよけて東がわを通る
      const n1 = add(5.4, 33.0), n2 = add(5.8, 26.0, true), n3 = add(5.2, 19.5);
      link(ring[4], n1); link(n1, n2); link(n2, n3); link(n3, inner[2]);
    } else {
      const n1 = add(ux * 28.5, uz * 28.5, true);
      link(ring[q * 4], n1); link(n1, inner[q * 2]);
    }
  }
  const nearest = (x, z, skip = -1) => { let b = -1, bd = 1e9; for (const n of N) { if (n.id === skip || n.gate) continue; const d = Math.hypot(n.x - x, n.z - z); if (d < bd) { bd = d; b = n.id; } } return b; };
  for (const g of L.gates) {
    const a = Math.atan2(g.front[1], g.front[0]);
    const k = ((Math.round(a / (Math.PI / 8)) % 16) + 16) % 16;
    const id = add(g.front[0] * 0.97, g.front[1] * 0.97, true);
    N[id].gate = true;
    link(id, ring[k]);
  }
  const sp = L.spots || {};
  for (const [key, off] of [['shop', [2.6, 2.4]], ['lantern', [2.6, -0.6]], ['board', [2.4, 2.4]], ['pen', [-2.4, 0.4]], ['gacha', [-1.7, -0.9]], ['trade', [1.7, -0.9]]]) {
    const s = sp[key];
    if (!s) continue;
    const id = add(s[0] + off[0], s[2] + off[1], true);
    link(id, nearest(s[0] + off[0], s[2] + off[1], id));
  }
  return N;
}

function bfs(N, from, to) {
  const prev = new Map([[from, -1]]);
  const q = [from];
  while (q.length) {
    const c = q.shift();
    if (c === to) break;
    for (const n of N[c].nb) if (!prev.has(n)) { prev.set(n, c); q.push(n); }
  }
  if (!prev.has(to)) return [];
  const path = [];
  for (let c = to; c !== -1; c = prev.get(c)) path.unshift(c);
  return path.slice(1);
}

const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class TownCrowd {
  constructor(w) {
    this.w = w;
    this.list = [];
    this.alive = true;
    this.N = buildGraph(w.town.layout);
    this.hangs = this.N.filter((n) => n.hang);
  }

  async start() {
    const api = await net.init();
    if (!this.alive) return;
    this.room = api.joinTown(this.selfInfo());
    this.room.onPeer((ev, p) => this.onPeer(ev, p));
    if (api.useAI) {
      const n = DB.bal.aiTamers ?? 6;
      const hour = Math.floor(Date.now() / 3600000);   // 1時間ごとに顔ぶれが少し変わる
      const used = new Set();
      for (let i = 0; i < n && this.alive; i++) {
        let t = makeTamer(hour * 131 + i * 7919);
        if (used.has(t.name)) t = makeTamer(hour * 131 + i * 7919 + 17);
        used.add(t.name);
        await this.addAI(t);
      }
    }
  }

  selfInfo() {
    const m = activeMon();
    return {
      name: S.player.name, title: S.player.title || (S.flags.bossDefeated ? '花冠を倒した者' : '見習い魔獣使い'),
      look: { hair: S.player.hair, hairColor: S.player.hairColor, clothColor: S.player.clothColor },
      partner: m ? { species: m.species, level: m.stats.level, scale: m.appearance.scale, shiny: m.appearance.shiny } : null,
    };
  }

  async spawnPerson(info, x, z) {
    const w = this.w;
    const a = await HumanActor.create('player', { hair: info.look.hair, colors: { cloth: info.look.clothColor, hair: info.look.hairColor } });
    if (!this.alive || !w.scene) { a.dispose(); return null; }
    a.walkSpeed = info.speed || 2.4;
    a.setPos(x, z, w);
    a.face(Math.random() * Math.PI * 2, true);
    a.addTo(w.scene);
    let partner = null;
    if (info.partner && info.withPartner !== false && DB.species[info.partner.species]) {
      const mon = createMonster(info.partner.species, { level: info.partner.level || 10, grade: 'A', kind: 'wild', shiny: !!info.partner.shiny, mutation: false });
      mon.appearance.scale = info.partner.scale || 1;
      partner = await MonsterActor.create(mon);
      if (!this.alive || !w.scene) { a.dispose(); partner.dispose(); return null; }
      partner.setPos(x + 1.2, z + 0.8, w);
      partner.addTo(w.scene);
    }
    const mark = w.fx.mark(() => (a.obj.visible && a.dist(w.player) < 15 ? a.headPos() : null), '', 'tamer' + (info.ai ? '' : ' peer'));
    mark.el.innerHTML = `<small>${esc(info.title)}</small>${esc(info.name)}`;
    return { actor: a, partner, mark };
  }

  async addAI(t) {
    const start = pick(this.hangs);
    const res = await this.spawnPerson(t, start.x + rand(-1, 1), start.z + rand(-1, 1));
    if (!res) return;
    const p = { ...t, ...res, brain: { state: 'idle', t: rand(1, 8), path: [], at: start.id, waved: false } };
    p.inter = this.w.addInteract({ x: start.x, z: start.z, r: 2.3, label: '話す', action: () => this.talk(p) });
    this.list.push(p);
  }

  async onPeer(ev, peer) {
    if (ev === 'join') {
      if (this.list.some((x) => x.id === peer.id) || !peer.info) return;
      const st = peer.st || { x: 0, z: 30, yaw: 0 };
      const info = { ...peer.info, ai: false, withPartner: true };
      const res = await this.spawnPerson(info, st.x, st.z);
      if (!res) return;
      const p = { id: peer.id, ai: false, name: info.name, title: info.title, ...res, target: { ...st } };
      p.inter = this.w.addInteract({ x: st.x, z: st.z, r: 2.3, label: '話す', action: () => this.talk(p) });
      this.list.push(p);
      this.w.hud.toast(`${info.name}さんが街に来た（${net.mode === 'firebase' ? 'オンライン' : 'となりのタブ'}）`, 2);
    } else if (ev === 'move') {
      const p = this.list.find((x) => x.id === peer.id);
      if (p && peer.st) p.target = { ...peer.st };
    } else if (ev === 'leave') {
      const p = this.list.find((x) => x.id === peer.id);
      if (p) this.removePerson(p);
    }
  }

  removePerson(p) {
    const w = this.w;
    p.mark.remove();
    p.actor.removeFrom(w.scene); p.actor.dispose();
    if (p.partner) { p.partner.removeFrom(w.scene); p.partner.dispose(); }
    w.interactables = w.interactables.filter((x) => x !== p.inter);
    this.list = this.list.filter((x) => x !== p);
  }

  async talk(p) {
    const w = this.w;
    p.actor.faceTo(w.player.pos.x, w.player.pos.z);
    p.actor.once('wave');
    if (p.brain) { p.brain.state = 'idle'; p.brain.t = 6; p.brain.path = []; }
    audio.sfx('click');
    if (p.ai) {
      const line = pick(LINES)(p);
      await w.hud.talk([{ who: `${p.title}　${p.name}`, text: line }, { who: `${p.title}　${p.name}`, text: '（東の通りの交換機で、魔獣使いどうしの交換ができます。対戦の誘いは、もうすぐできるようになります）' }]);
    } else {
      await w.hud.talk([{ who: p.name, text: `となりのタブの${p.name}さんだ。手をふっている。` }, '（タブどうしのフレンド対戦は、みんなの仕組みの段階でできるようになります）']);
    }
  }

  /** AIの動き：たまり場で立ち話 → 道の網をたどって次のたまり場へ */
  brain(p, dt) {
    const b = p.brain, a = p.actor, P = this.w.player;
    const dP = a.dist(P);
    b.t -= dt;
    if (dP < 4.5 && b.state === 'idle') {
      a.faceTo(P.pos.x, P.pos.z);
      if (!b.waved && a.lockT <= 0) { b.waved = true; a.once('wave'); }
    } else if (dP > 9) b.waved = false;
    if (b.state === 'idle') {
      a.speedNow = 0;
      if (b.t <= 0 && dP > 3) {
        const dest = pick(this.hangs.filter((n) => n.id !== b.at));
        b.path = bfs(this.N, b.at, dest.id);
        b.state = b.path.length ? 'walk' : 'idle';
        b.t = rand(5, 14);
      } else if (b.t > 0 && Math.random() < dt * 0.05 && a.lockT <= 0) a.once(pick(['wave', 'cheer', 'command']));
      return;
    }
    const n = this.N[b.path[0]];
    const dx = n.x - a.pos.x, dz = n.z - a.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.8) {
      b.at = b.path.shift();
      if (!b.path.length) { b.state = 'idle'; b.t = rand(6, 16); a.speedNow = 0; }
      return;
    }
    if (dP < 1.3) { a.speedNow = 0; return; }   // 主人公にぶつからないよう、少し待つ
    a.move(dx, dz, a.walkSpeed, dt, this.w);
  }

  followPeer(p, dt) {
    const t = p.target, a = p.actor;
    if (!t) return;
    const dx = t.x - a.pos.x, dz = t.z - a.pos.z, d = Math.hypot(dx, dz);
    if (d > 12) { a.setPos(t.x, t.z, this.w); a.face(t.yaw ?? a.yaw, true); return; }
    if (d > 0.15) {
      const v = Math.min(Math.max(t.spd || 0, d * 3), a.runSpeed);
      a.move(dx, dz, Math.min(v, d / Math.max(dt, 1e-3)), dt, this.w, { face: false });
      a.yaw = dampAngle(a.yaw, t.yaw ?? a.yaw, 10, dt); a.targetYaw = a.yaw;
    } else { a.speedNow = 0; if (t.yaw != null) a.face(t.yaw); }
  }

  followPartner(p, dt) {
    const A = p.partner, H = p.actor;
    if (!A) return;
    const tx = H.pos.x - Math.sin(H.yaw) * 1.6 + Math.cos(H.yaw) * 0.8;
    const tz = H.pos.z - Math.cos(H.yaw) * 1.6 - Math.sin(H.yaw) * 0.8;
    const dx = tx - A.pos.x, dz = tz - A.pos.z, d = Math.hypot(dx, dz);
    if (d > 14) { A.setPos(tx, tz, this.w); return; }
    if (d > 0.5) A.move(dx, dz, Math.min(d > 3 ? A.runSpeed : Math.max(H.speedNow, A.walkSpeed * 0.8), d / Math.max(dt, 1e-3)), dt, this.w);
    else { A.speedNow = 0; if (H.speedNow < 0.1) A.face(H.yaw); }
  }

  update(dt) {
    const w = this.w, P = w.player;
    for (const p of this.list) {
      if (p.ai) this.brain(p, dt); else this.followPeer(p, dt);
      const far = p.actor.dist(P) > 75;
      p.actor.obj.visible = !far;
      p.actor.update(dt, w);
      if (p.partner) { this.followPartner(p, dt); p.partner.obj.visible = !far; p.partner.update(dt, w); }
      p.inter.x = p.actor.pos.x; p.inter.z = p.actor.pos.z;
    }
    if (this.room) this.room.publish({ x: +P.pos.x.toFixed(2), z: +P.pos.z.toFixed(2), yaw: +P.yaw.toFixed(2), spd: +P.speedNow.toFixed(2) });
  }

  stop() {
    this.alive = false;
    if (this.room) { this.room.leave(); this.room = null; }
    for (const p of [...this.list]) this.removePerson(p);
  }
}
