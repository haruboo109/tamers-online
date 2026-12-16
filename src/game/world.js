// 街・世界1・闘技場で共通の仕組み：カメラ、移動、話しかける、相棒の追従、時間と天気、ミニマップ
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { input } from '../core/input.js';
import { audio } from '../core/audio.js';
import { HUD } from '../ui/hud.js';
import { FX } from '../world/fx.js';
import { Colliders } from '../world/terrain.js';
import { HumanActor, MonsterActor } from './actors.js';
import { S, activeMon, partyMons, save, currentLantern, lanternCount, setLantern } from './state.js';
import { DB, TIME_NAMES, WEATHER_NAMES, WEATHER_ICONS, lanternTypes } from './data.js';
import { periodOf } from '../world/sky.js';
import { clamp, damp, dampAngle, angleDiff, weighted, wait, h } from '../core/util.js';
import { calcStats } from './balance.js';
import { curHp, monName } from './monster.js';
import { portraits, appKey } from '../ui/portrait.js';
import { modelUrl } from './data.js';

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.yaw = Math.PI; this.pitch = 0.42; this.dist = 8.5;
    this.minDist = 4.5; this.maxDist = 15;
    this.focus = new THREE.Vector3();
    this.goal = new THREE.Vector3();
    this.lookH = 1.0;
    this.autoYaw = null;
    this.ray = new THREE.Raycaster();
    this.curLen = null;
  }
  snap(p) { this.focus.copy(p); this.goal.copy(p); }
  update(dt, world, look) {
    if (look) {
      const sens = (S?.settings?.camSens ?? 1) * 0.006;
      this.yaw -= look.dx * sens;
      this.pitch = clamp(this.pitch + look.dy * sens * 0.6, 0.12, 1.15);
      this.dist = clamp(this.dist + look.zoom * 0.6, this.minDist, this.maxDist);
    }
    if (this.autoYaw != null) this.yaw = dampAngle(this.yaw, this.autoYaw, 2.5, dt);
    this.focus.x = damp(this.focus.x, this.goal.x, 8, dt);
    this.focus.z = damp(this.focus.z, this.goal.z, 8, dt);
    this.focus.y = damp(this.focus.y, this.goal.y, 5, dt);
    const d = this.dist;
    const cp = Math.cos(this.pitch), spch = Math.sin(this.pitch);
    let x = this.focus.x + Math.sin(this.yaw) * d * cp;
    let z = this.focus.z + Math.cos(this.yaw) * d * cp;
    let y = this.focus.y + this.lookH + d * spch;
    // 大樹や建物が主人公とカメラの間に入ったら、その手前までカメラを寄せる（洞窟の壁＝地形も camTerrain で）
    const hasBlk = world && world.camBlockers && world.camBlockers.length;
    if (hasBlk || (world && world.camTerrain)) {
      const ox = this.focus.x, oy = this.focus.y + this.lookH, oz = this.focus.z;
      const dir = new THREE.Vector3(x - ox, y - oy, z - oz);
      const len = dir.length();
      dir.divideScalar(len || 1);
      let want = len;
      if (hasBlk) {
        this.ray.set(new THREE.Vector3(ox, oy, oz), dir);
        this.ray.far = len;
        const hit = this.ray.intersectObjects(world.camBlockers, false)[0];
        if (hit) want = Math.max(2.0, hit.distance - 0.5);
      }
      if (world.camTerrain) {
        for (let i = 1; i <= 14; i++) {
          const t = i / 14;
          if (world.groundAt(ox + (x - ox) * t, oz + (z - oz) * t) + 0.5 > oy + (y - oy) * t) { want = Math.min(want, Math.max(1.6, len * (i - 1) / 14 - 0.4)); break; }
        }
      }
      this.curLen = this.curLen == null || want < this.curLen ? want : damp(this.curLen, want, 3, dt);
      const k = Math.min(1, this.curLen / (len || 1));
      x = ox + (x - ox) * k; y = oy + (y - oy) * k; z = oz + (z - oz) * k;
    }
    // 闘技場など：カメラが決まった円（観客席の内側）から出ないように、相手のほうへ寄せる
    if (world && world.camRadius) {
      const R = world.camRadius, ox = this.focus.x, oz = this.focus.z, oy = this.focus.y + this.lookH;
      if (Math.hypot(x, z) > R && Math.hypot(ox, oz) < R) {
        const dx = x - ox, dz = z - oz;
        const a = dx * dx + dz * dz, b = 2 * (ox * dx + oz * dz), c = ox * ox + oz * oz - R * R;
        const disc = b * b - 4 * a * c;
        if (disc > 0 && a > 1e-6) {
          const k = Math.max(0.2, Math.min(1, (-b + Math.sqrt(disc)) / (2 * a)));
          x = ox + dx * k; z = oz + dz * k; y = oy + (y - oy) * Math.max(k, 0.75);
        }
      }
    }
    if (world) { const g = world.groundAt(x, z) + 0.6; if (y < g) y = g; }
    this.cam.position.set(x, y, z);
    this.cam.lookAt(this.focus.x, this.focus.y + this.lookH, this.focus.z);
  }
  /** スティックの入力をカメラの向きで世界の向きに直す */
  toWorld(mx, my) {
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    return { x: rx * mx + fx * my, z: rz * mx + fz * my };
  }
}

export class WorldScene {
  constructor() { this.wind = 1; }

  async baseEnter(opt = {}) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(opt.fov ?? 50, engine.width / engine.height, 0.15, 900);
    this.rig = new CameraRig(this.camera);
    this.fx = new FX(this.scene, this.camera);
    this.hud = new HUD(document.getElementById('ui'));
    this.colliders = new Colliders([], 6);
    this.interactables = [];
    this.actors = [];
    this.npcs = [];
    this.cinema = false;
    this.menuOpen = false;
    this.battle = null;
    this.timeFlow = opt.timeFlow ?? true;
    if (S && S.world) this.ensureWeather();
    this.bounds = opt.bounds ?? 100;
    this.boundsShape = opt.boundsShape || 'circle';
    this._idleT = 0;
    this.hud.onMenu = () => this.openMenu('main');
    this.hud.onDex = () => this.openMenu('dex');
    this.hud.onMonsters = () => this.openMenu('monsters');
    this.hud.onPlate = () => this.openMenu('monsters');
    this.hud.onMap = (focus) => this.openMap(focus);
    this.hud.onPeople = () => this.openPeople();
    if (!this.mapDestinations) { this.hud.btnMap.style.display = 'none'; this.hud.mini.querySelector('.tap')?.remove(); }
    this.hud.onLanternList = () => lanternTypes().filter((l) => lanternCount(l.id) > 0).map((l) => ({ id: l.id, name: l.name, color: l.color, n: lanternCount(l.id), on: currentLantern().id === l.id }));
    this.hud.onLanternPick = (id) => { setLantern(id); this.hud._lanKey = null; const L = DB.items[id]; this.hud.toast(`${L.name}をつかう`, 1.2); };
    this.travelSec = DB.bal.travelSec || 2;
    this.chantSec = DB.bal.chantSec || 3;
    this._saveT = DB.bal.autosaveSec || 300;
    // 人物
    const P = S.player;
    this.player = await HumanActor.create('player', { hair: P.hair, colors: { cloth: P.clothColor, hair: P.hairColor } });
    this.player.addTo(this.scene);
    this.actors.push(this.player);
    await this.spawnPartner();
  }

  async spawnPartner() {
    if (!this.scene) return;
    if (this.partner) { this.partner.removeFrom(this.scene); this.actors = this.actors.filter((a) => a !== this.partner); this.partner.dispose(); this.partner = null; }
    const mon = activeMon();
    if (!mon) return;
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }   // 読みこむあいだに場面を出た
    this.partner = a;
    this.partner.addTo(this.scene);
    this.actors.push(this.partner);
    const p = this.player.pos;
    this.partner.setPos(p.x - Math.sin(this.player.yaw) * 1.5 + 0.8, p.z - Math.cos(this.player.yaw) * 1.5, this);
    this.partner.face(this.player.yaw, true);
    this.refreshPartnerHud();
  }

  /** 相棒がたおれていたら、元気な仲間に交代する（だれもいなければ false） */
  async ensureHealthyPartner() {
    const mon = activeMon();
    if (mon && curHp(mon) > 0) return true;
    const next = partyMons().find((m) => curHp(m) > 0);
    if (!next) return false;
    S.active = next.id;
    await this.spawnPartner();
    this.hud.toast(`${monName(next)}が相棒になった`, 1.6);
    return true;
  }

  refreshPartnerHud() {
    const mon = activeMon();
    if (!mon) { this.hud.setPartner('', '', null); return; }
    const st = calcStats(mon);
    const totsu = mon.stats.totsu ? `／${mon.stats.totsu}凸` : '';
    this.hud.setPartner(monName(mon), `Lv.${mon.stats.level}${totsu}`, undefined, DB.species[mon.species].element);
    const key = 'p:' + mon.id + ':' + mon.species + ':' + appKey(mon.appearance);
    portraits.get(key, modelUrl(mon.species), { appearance: mon.appearance, sp: DB.species[mon.species] }).then((img) => { if (activeMon() === mon) this.hud.setPartner(monName(mon), `Lv.${mon.stats.level}${totsu}`, img); });
    this.hud.setBars(curHp(mon), st.hp, this.battle ? this.battle.allySp() : 0);
  }

  // ---------------------------------------------------------------- 地面・当たり
  groundAt(x, z) { return this.ground ? this.ground.height(x, z) : 0; }
  waterAt() { return null; }
  collide(p, r, who) {
    this.colliders.resolve(p, r);
    // 世界の外に出ない
    if (this.boundsShape === 'circle') {
      const d = Math.hypot(p.x - (this.boundsCenter?.x || 0), p.z - (this.boundsCenter?.z || 0));
      if (d > this.bounds) { const k = this.bounds / d; p.x = (this.boundsCenter?.x || 0) + (p.x - (this.boundsCenter?.x || 0)) * k; p.z = (this.boundsCenter?.z || 0) + (p.z - (this.boundsCenter?.z || 0)) * k; }
    } else {
      p.x = clamp(p.x, -this.bounds, this.bounds); p.z = clamp(p.z, -this.bounds, this.bounds);
    }
    if (this.battle && who && this.battle.fenceFor(who)) this.battle.fence(p, r);
    if (this.extraCollide) this.extraCollide(p, r, who);
  }

  // ---------------------------------------------------------------- 話しかける・調べる
  addInteract(o) { this.interactables.push(o); return o; }
  nearestInteract() {
    let best = null, bd = 1e9;
    const p = this.player.pos;
    for (const it of this.interactables) {
      if (it.enabled === false || (it.show && !it.show())) continue;
      const d = Math.hypot(p.x - it.x, p.z - it.z);
      if (d < (it.r || 2.2) && d < bd) { bd = d; best = it; }
    }
    return best;
  }

  // ---------------------------------------------------------------- 時間と天気
  advanceTime(dt) {
    if (!this.timeFlow || this.cinema || this.menuOpen) return;
    const W = S.world;
    W.hour = (W.hour + dt * 24 / (DB.bal.dayMinutes * 60)) % 24;
    W.weatherLeft -= dt;
    if (W.weatherLeft <= 0) this.rollWeather();
    S.playSec += dt;
  }
  /** その場面の天気の表（世界3は砂嵐、世界4は雪・吹雪。場面が weatherTable を用意する） */
  weatherList(per) {
    if (this.weatherTable) return this.weatherTable(per);
    return [{ w: 5, v: 'sunny' }, { w: 2, v: 'rain' }, { w: per === 'night' || per === 'morning' ? 2.4 : 0.8, v: 'fog' }, { w: 1.6, v: 'wind' }];
  }
  /** いまの天気がこの場面にない天気なら（砂漠から街へ帰ったときなど）引き直す */
  ensureWeather() {
    const list = this.weatherList(periodOf(S.world.hour));
    if (!list.some((x) => x.v === S.world.weather)) this.rollWeather();
  }
  rollWeather(force) {
    const W = S.world;
    const per = periodOf(W.hour);
    const w = force || weighted(this.weatherList(per));
    W.weather = w;
    W.weatherLeft = 150 + Math.random() * 180;
    if (this.sky) this.sky.setWeather(w);
    this.onWeather && this.onWeather(w);
  }
  clockText() {
    const W = S.world;
    const hh = Math.floor(W.hour), mm = Math.floor((W.hour - hh) * 60);
    const per = periodOf(W.hour);
    return { text: `${TIME_NAMES[per]}・${WEATHER_NAMES[W.weather]}　${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, icon: per === 'night' ? '☾' : WEATHER_ICONS[W.weather] };
  }

  // ---------------------------------------------------------------- 毎フレーム
  baseUpdate(dt, rdt) {
    const look = input.consumeLook();
    const busy = this.cinema || this.menuOpen || this.hud.talking;
    if (!busy) this.advanceTime(rdt);
    // 操作
    const mv = input.getMove();
    if (this.battle) {
      this.battle.update(dt, mv, busy);
    } else if (!busy && !this.lockMove) {
      this.explore(dt, mv);
    } else {
      this.player.speedNow = 0;
    }
    if (!this.battle && !this.cinema) this.updatePartnerFollow(dt);
    for (const a of this.actors) {
      a.update(dt, this);
      // 色違いはキラキラ、突然変異は緑の光の粒
      const ap = a.mon && a.mon.appearance;
      if (ap && (ap.shiny || ap.mutation) && a.obj.visible) {
        a.sparkT = (a.sparkT || 0) - dt;
        if (a.sparkT <= 0) {
          a.sparkT = ap.shiny ? 0.28 + Math.random() * 0.3 : 0.5;
          const p = a.centerPos();
          p.x += (Math.random() - 0.5) * a.radius * 2.4; p.y += (Math.random() - 0.3) * a.height * 0.8; p.z += (Math.random() - 0.5) * a.radius * 2.4;
          if (ap.shiny) this.fx.burst(p, { color: 0xfff3b0, color2: 0xffffff, count: 1, speed: 0.2, up: 0.2, size: 0.42, life: 0.7, gravity: 0, shape: 2 });
          else this.fx.rise(p, { color: 0xb6ff7a, count: 1, radius: 0.1, size: 0.25, life: 1, speed: 0.8 });
        }
      }
    }
    for (const n of this.npcs) n.update(dt, this);
    // 世界の部屋：同じ世界にいるほかのプレイヤー（街は TownCrowd）。チュートリアルが終わってから
    if (this.worldNo) {
      if (this.peers) this.peers.update(dt);
      else if (!this._peersP && (S.flags.tutorialDone || S.flags.tutorial >= 4)) this.startPeers();
    }
    this.updateMore && this.updateMore(dt, rdt, busy);
    // カメラ
    if (!this.cinema) {
      const f = this.battle ? this.battle.cameraFocus() : this.player.pos;
      this.rig.goal.copy(f);
      if (this.battle) { this.rig.dist = damp(this.rig.dist, Math.min(this.battle.cameraDist(), this.rig.maxDist), 2, dt); }
      this.rig.update(rdt, this, busy ? null : look);
    } else if (this.cineUpdate) this.cineUpdate(rdt);
    this.fx.update(dt);
    // HUD
    this._hudT = (this._hudT || 0) - rdt;
    if (this._hudT <= 0) {
      this._hudT = 0.25;
      const c = this.clockText();
      if (this.showClock !== false) this.hud.setClock(c.text, c.icon);
      if (!this.battle) {
        const mon = activeMon();
        if (mon) this.hud.setBars(curHp(mon), calcStats(mon).hp, 0);
      }
      this.updateMinimap && this.updateMinimap();
      const pc = this.peerCrowd();
      this.hud.setPeople(pc ? pc.count() : null);
    }
    if (!busy && !this.battle) {
      const it = this.nearestInteract();
      this.hud.setInteract(it ? it.label : null);
      if (it && input.pressed('interact')) { audio.sfx('click'); it.action(); }
    } else this.hud.setInteract(null);
    if (input.pressed('menu') && !busy && !this.battle) this.openMenu('main');
    if (input.pressed('map') && !busy && !this.battle) this.openMap();
    this.updateMarker();
    this.updateChant(rdt);
    // 5分ごとの自動セーブ（場所が変わるときもセーブする）
    this._saveT -= rdt;
    if (this._saveT <= 0 && !this.battle && !this.cinema) { this._saveT = DB.bal.autosaveSec || 300; save(); }
    input.clearEdges();
  }

  // ---------------------------------------------------------------- ほかのプレイヤー
  startPeers() {
    this._peersP = import('./peers.js').then((m) => {
      if (!this.scene || this.peers) return;
      this.peers = new m.PeerCrowd(this, 'world' + this.worldNo);
      this.peers.start().catch((e) => console.warn('peers', e));
    });
  }
  /** この場面のほかのプレイヤーの係（街は TownCrowd、世界は PeerCrowd。ほかの場面は null） */
  peerCrowd() { const c = this.crowd; return c && typeof c.members === 'function' ? c : this.peers || null; }   // レイドの crowd は配列なので使わない
  /** 人数のボタン → この世界のプレイヤーの一覧 */
  openPeople() {
    if (this.menuOpen || this.cinema || this.battle || this._chant || !this.peerCrowd()) return;
    this.menuOpen = true;
    import('../ui/people.js').then(({ openPeople }) => openPeople(this, () => { this.menuOpen = false; }));
  }

  // ---------------------------------------------------------------- 地図とひとっとび移動
  openMap(focus = null) {
    if (this.menuOpen || this.cinema || this.battle || this._chant || !this.mapDestinations) return;
    this.menuOpen = true;
    import('../ui/map.js').then(({ openMap }) => openMap(this, focus, () => { this.menuOpen = false; }));
  }

  /** 相棒を主人公の右うしろに置く */
  placePartner() {
    if (!this.partner) return;
    const P = this.player;
    this.partner.setPos(P.pos.x - Math.sin(P.yaw) * 1.5 + Math.cos(P.yaw) * 0.9, P.pos.z - Math.cos(P.yaw) * 1.5 - Math.sin(P.yaw) * 0.9, this);
    this.partner.face(P.yaw, true);
  }

  /** 行き先へひとっとび（光の柱 → 白くフェード → 着いた所で光の柱）。約2秒 */
  async fastTravel(d) {
    if (this.cinema || this.battle || this._traveling) return;
    this._traveling = true;
    this.cinema = true;
    this.hud.setMode('none');
    this.player.speedNow = 0;
    const col = new THREE.Color(d.color || '#9cff8a').getHex();
    audio.sfx('warp');
    this.player.anim('idle');
    this.fx.pillar(this.player.pos.clone(), { color: col, height: 6, radius: 1.3, life: 1.0 });
    this.fx.rise(this.player.pos, { color: col, count: 36, radius: 1.0, speed: 4 });
    if (this.partner) this.fx.rise(this.partner.pos, { color: col, count: 14, radius: 0.6, speed: 3 });
    await wait(420);
    await engine.fade(true, 'white');
    this.player.setPos(d.x, d.z, this);
    this.player.face(d.yaw ?? this.player.yaw, true);
    this.placePartner();
    if (this.onTravel) await this.onTravel(d);
    this.rig.yaw = (d.yaw ?? this.player.yaw) + Math.PI;
    this.rig.curLen = null;
    this.rig.snap(this.player.pos);
    save();
    await wait(200);
    await engine.fade(false);
    audio.sfx('open');
    this.fx.pillar(new THREE.Vector3(d.x, this.groundAt(d.x, d.z), d.z), { color: col, height: 5, radius: 1.2, life: 0.8 });
    this.fx.rise(this.player.pos, { color: col, count: 24, radius: 1.0, speed: 2.5 });
    this.cinema = false;
    this.hud.setMode('explore');
    this._traveling = false;
    this.hud.toast(`${d.name}に着いた`, 1.5);
  }

  /** 「街へ帰る」：数秒の光の詠唱（戦闘になったら中断）のあと doReturnTown() */
  returnTown() {
    if (this.cinema || this.battle || this._chant || !this.doReturnTown) return;
    this._chant = { t: 0, sec: this.chantSec, fxT: 0 };
    this.lockMove = true;
    audio.sfx('aim');
    const ui = h('div', { class: 'chant night' }, h('div', { class: 'ring' }, h('i')), h('div', { class: 'ct' }, h('b', {}, '街へ帰る'), h('span', {}, '光の詠唱中…')), h('button', { class: 'pill ghost' }, 'やめる'));
    ui.querySelector('button').addEventListener('click', () => this.cancelChant('やめた'));
    ui.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.getElementById('ui').appendChild(ui);
    this._chant.ui = ui;
    this.player.anim('idle');
  }
  cancelChant(msg = '詠唱がとぎれた！') {
    if (!this._chant) return;
    this._chant.ui.remove();
    this._chant = null;
    this.lockMove = false;
    this.hud.toast(msg, 1.4);
  }
  updateChant(dt) {
    const c = this._chant;
    if (!c) return;
    if (this.battle) { this.cancelChant('おそわれて、詠唱がとぎれた！'); return; }
    if (this.menuOpen || this.hud.talking) return;
    c.t += dt;
    c.fxT -= dt;
    if (c.fxT <= 0) { c.fxT = 0.12; this.fx.rise(this.player.pos, { color: 0xfff3b0, count: 3, radius: 1.1, size: 0.3, speed: 2 + c.t }); }
    c.ui.querySelector('.ring').style.setProperty('--p', Math.min(100, c.t / c.sec * 100).toFixed(1) + '%');
    if (c.t >= c.sec) {
      c.ui.remove();
      this._chant = null;
      this.lockMove = false;
      this.cinema = true;
      audio.sfx('warp');
      this.fx.pillar(this.player.pos.clone(), { color: 0xfff3b0, height: 9, radius: 1.6, life: 1.2 });
      save();
      setTimeout(() => this.doReturnTown(), 500);
    }
  }

  explore(dt, mv) {
    const P = this.player;
    if (mv.mag > 0.01) {
      const d = this.rig.toWorld(mv.x, mv.y);
      const run = mv.mag > 0.72;
      const v = run ? P.runSpeed * Math.min(1, mv.mag) : P.walkSpeed * Math.max(0.45, mv.mag / 0.72);
      P.move(d.x, d.z, v, dt, this);
      this.playerRunning = run;
      this._idleT = 0;
      // 足音
      this._stepT = (this._stepT || 0) - dt;
      if (this._stepT <= 0) { this._stepT = run ? 0.3 : 0.45; audio.sfx('step', { vol: run ? 1 : 0.6 }); }
    } else { P.speedNow = 0; this.playerRunning = false; this._idleT += dt; }
  }

  updatePartnerFollow(dt) {
    const A = this.partner, P = this.player;
    if (!A || A.lockT > 0 || this.partnerHold) return;
    const back = 1.7, side = 0.9;
    const tx = P.pos.x - Math.sin(P.yaw) * back + Math.cos(P.yaw) * side;
    const tz = P.pos.z - Math.cos(P.yaw) * back - Math.sin(P.yaw) * side;
    const dx = tx - A.pos.x, dz = tz - A.pos.z, d = Math.hypot(dx, dz);
    if (d > 18) { A.setPos(tx, tz, this); return; }
    if (d > 0.5) {
      const v = d > 4 ? A.runSpeed : d > 1.6 ? Math.max(P.speedNow, A.walkSpeed) : A.walkSpeed * 0.7;
      A.move(dx, dz, Math.min(v, d / dt), dt, this);
    } else {
      A.speedNow = 0;
      if (P.speedNow < 0.1) A.face(Math.atan2(P.pos.x - A.pos.x, P.pos.z - A.pos.z) * 0.3 + A.targetYaw * 0.7);
      A.idleT = (A.idleT || 0) + dt;
      if (A.idleT > 7 + Math.random() * 6) { A.idleT = 0; if (A.model.has('idle2')) A.once('idle2'); }
    }
  }

  /** 目的地の印 */
  setGoal(pos, label = '') { this.goal = pos ? { pos, label } : null; }
  updateMarker() {
    if (!this.goal || this.cinema || this.battle) { this.hud.setMarker(null); return; }
    const p = this.goal.pos;
    const v = new THREE.Vector3(p.x, p.y + 2.6, p.z).project(this.camera);
    const W = engine.width, H = engine.height;
    let x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
    const behind = v.z > 1;
    const d = Math.round(Math.hypot(p.x - this.player.pos.x, p.z - this.player.pos.z));
    if (behind || x < 30 || x > W - 30 || y < 60 || y > H - 40) {
      // 画面の外：端に矢印
      const dx = p.x - this.camera.position.x, dz = p.z - this.camera.position.z;
      const ang = angleDiff(Math.atan2(-Math.sin(this.rig.yaw), -Math.cos(this.rig.yaw)), Math.atan2(dx, dz));
      const cx = W / 2, cy = H / 2;
      x = cx + Math.sin(-ang) * W * 0.4; y = cy - Math.cos(ang) * H * 0.38;
      this.hud.setMarker({ x, y, edge: true, rot: -ang }, d + 'm');
    } else this.hud.setMarker({ x, y }, d > 4 ? d + 'm ' + this.goal.label : this.goal.label);
  }

  openMenu(kind, arg) {
    if (this.menuOpen || this.cinema || this.battle) return;
    this.menuOpen = true;
    import('../ui/menu.js').then(({ openMenu }) => openMenu(this, kind, arg, () => { this.menuOpen = false; this.afterMenu && this.afterMenu(); }));
  }

  async swapPartnerModel() { await this.spawnPartner(); }

  // ---------------------------------------------------------------- ミニマップ
  /** 真上から見た景色を地図の絵にする（昼の光・霧なし・小物は全部見せて、人や魔獣は描かずに1回だけ描く） */
  renderTopMap({ cx = 0, cz = 0, half = 60, size = 512, bg = '#5e8e55' } = {}) {
    try {
      const r = engine.renderer;
      const rt = new THREE.WebGLRenderTarget(size, size);
      rt.texture.colorSpace = THREE.SRGBColorSpace;
      const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 900);
      cam.position.set(cx, 420, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz);
      const sky = this.sky;
      const keep = sky ? { hour: sky.hour, weather: sky.weather, wx: { ...sky.wx } } : null;
      const hidden = [], shown = [];
      const hide = (o) => { if (o && o.visible) { o.visible = false; hidden.push(o); } };
      if (sky) {
        sky.setTime(12.5); sky.weather = 'sunny'; sky.wx = { rain: 0, fog: 0, wind: 0, sand: 0, snow: 0, miasma: 0, ember: 0 };
        sky.apply(true); sky.update(0, 0, new THREE.Vector3(cx, 0, cz));
        sky.fog.near = 1e5; sky.fog.far = 2e5;
        hide(sky.dome); for (const p of [sky.rain, sky.petals, sky.leaves, sky.flies, sky.ash, sky.embers, sky.sandP, sky.snowP, sky.spores, sky.feathers, sky.violet, sky.violetRain]) if (p) hide(p.obj);
      }
      if (this.props) for (const ch of this.props.chunks) for (const m of [...ch.meshes, ...ch.outlines]) if (!m.visible) { m.visible = true; shown.push(m); }
      for (const a of [...this.actors, ...this.npcs]) { hide(a.obj); hide(a.shadow); }
      const cc = new THREE.Color(), ca = r.getClearAlpha(); r.getClearColor(cc);
      r.setRenderTarget(rt); r.setClearColor(new THREE.Color(bg), 1); r.clear(); r.render(this.scene, cam); r.setRenderTarget(null);
      r.setClearColor(cc, ca);
      const px = new Uint8Array(size * size * 4);
      r.readRenderTargetPixels(rt, 0, 0, size, size, px);
      for (const o of hidden) o.visible = true;
      for (const m of shown) m.visible = false;
      if (sky) { sky.setTime(keep.hour); sky.weather = keep.weather; sky.wx = keep.wx; sky.apply(true); }
      rt.dispose();
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const g = cv.getContext('2d'), img = g.createImageData(size, size);
      for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
      g.putImageData(img, 0, 0);
      return cv;
    } catch (e) { console.warn('地図の絵を作れなかった', e); return null; }
  }

  makeMinimap(draw, size, scale, { top = null } = {}) {
    // draw(ctx, toPix) で世界の地図を描く（1回だけ）。top があれば真上からの景色を下地にする
    const base = document.createElement('canvas'); base.width = base.height = size;
    const g = base.getContext('2d');
    const toPix = (x, z) => [size / 2 + x * scale, size / 2 + z * scale];
    if (top) {
      // 真上からの景色（範囲は ±size/2/scale）を下地に
      g.drawImage(top, 0, 0, size, size);
      draw(g, toPix, scale, true);
    } else draw(g, toPix, scale, false);
    this.miniBase = base; this.miniScale = scale; this.miniSize = size;
    const view = document.createElement('canvas'); view.width = view.height = 160;
    this.miniView = view;
    this.hud.setMinimap(view);
  }
  /** 小さな地図。元絵は北（−Z）が上・東（+X）が右。
   *  設定の「北が上」（ふつう）では地図は回さず、「進む向きが上」ではカメラの向きが上になるように回す。
   *  どちらでも、方位（北・東・南・西）・カメラの見ている向き（うすい扇）・自分の向き（矢印）を描く */
  updateMinimap() {
    if (!this.miniView) return;
    const g = this.miniView.getContext('2d');
    const V = 160, s = this.miniScale, zoom = (this.miniPxPerM || 3.4) / s;   // 小さな地図は1mあたりの大きさを一定に
    const th = S.settings.miniMode === 'heading' ? this.rig.yaw : 0;
    this.miniRot = th;
    const rot = (dx, dz) => [dx * Math.cos(th) - dz * Math.sin(th), dx * Math.sin(th) + dz * Math.cos(th)];
    g.save();
    g.fillStyle = this.miniBg || '#5e8e55'; g.fillRect(0, 0, V, V);
    g.translate(V / 2, V / 2);
    g.rotate(th);
    g.scale(zoom, zoom);
    const p = this.player.pos;
    g.drawImage(this.miniBase, -this.miniSize / 2 - p.x * s, -this.miniSize / 2 - p.z * s);
    // 目印
    const dot = (x, z, col, r = 3) => { g.fillStyle = col; g.beginPath(); g.arc((x - p.x) * s, (z - p.z) * s, r / zoom * 1.4, 0, Math.PI * 2); g.fill(); };
    if (this.miniDots) for (const d of this.miniDots()) dot(d.x, d.z, d.c, d.r);
    if (this.peers) for (const q of this.peers.list) dot(q.actor.pos.x, q.actor.pos.z, '#7fd8ff', 2.6);   // ほかのプレイヤー（水色）
    if (this.goal) dot(this.goal.pos.x, this.goal.pos.z, '#ff8a3a', 4);
    g.restore();
    // カメラの見ている向き（うすい扇）
    const [cx, cy] = rot(-Math.sin(this.rig.yaw), -Math.cos(this.rig.yaw));
    const ca = Math.atan2(cy, cx);
    g.save(); g.translate(V / 2, V / 2);
    const grad = g.createRadialGradient(0, 0, 6, 0, 0, 60);
    grad.addColorStop(0, 'rgba(255, 248, 200, .6)'); grad.addColorStop(1, 'rgba(255, 248, 200, 0)');
    g.fillStyle = grad; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 60, ca - 0.6, ca + 0.6); g.closePath(); g.fill();
    g.restore();
    // 自分（向いている方を指す矢印）
    const [fx, fy] = rot(Math.sin(this.player.yaw), Math.cos(this.player.yaw));
    g.save(); g.translate(V / 2, V / 2); g.rotate(Math.atan2(fx, -fy));
    g.fillStyle = '#ffe27a'; g.strokeStyle = '#2b1d14'; g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(0, -10); g.lineTo(7, 7); g.lineTo(0, 3.5); g.lineTo(-7, 7); g.closePath(); g.fill(); g.stroke();
    g.restore();
    // 方位：北（赤い丸）・東・南・西。地図といっしょに回る
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [t, dx, dz] of [['北', 0, -1], ['東', 1, 0], ['南', 0, 1], ['西', -1, 0]]) {
      const [x, y] = rot(dx, dz), X = V / 2 + x * 64, Y = V / 2 + y * 64;
      if (t === '北') {
        g.fillStyle = '#d6352b'; g.beginPath(); g.arc(X, Y, 11, 0, Math.PI * 2); g.fill();
        g.lineWidth = 2; g.strokeStyle = '#fff6e0'; g.stroke();
        g.fillStyle = '#fff'; g.font = '900 14px sans-serif'; g.fillText(t, X, Y + 0.5);
      } else {
        g.font = '900 13px sans-serif'; g.lineWidth = 3.5; g.strokeStyle = 'rgba(25, 20, 15, .75)';
        g.strokeText(t, X, Y + 0.5); g.fillStyle = '#fff'; g.fillText(t, X, Y + 0.5);
      }
    }
  }

  baseExit() {
    if (this.peers) { this.peers.stop(); this.peers = null; }
    if (this._chant) { this._chant.ui.remove(); this._chant = null; }
    if (this.battle) { this.battle.destroy(); this.battle = null; }
    for (const a of [...this.actors, ...this.npcs]) { a.removeFrom(this.scene); a.dispose(); }
    this.actors = []; this.npcs = [];
    this.fx.dispose();
    this.hud.destroy();
    if (this.sky) this.sky.dispose();
    if (this.props) this.props.dispose();
    this.scene.traverse((o) => { if (o.isMesh && o.geometry && !o.isInstancedMesh) { /* 共有の形は消さない */ } });
    this.scene = null;
    save();
  }
}
