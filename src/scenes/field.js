// 世界1「フェルンの野」：草原・森・小川・花の丘・風の尾根、昼夜と天気で変わる魔獣、根の門と大樹の広場のボス
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { loadGLB } from '../core/assets.js';
import { WorldScene } from '../game/world.js';
import { Sky, periodOf } from '../world/sky.js';
import { setupStatic, PropField } from '../world/props.js';
import { Heightfield, Water } from '../world/terrain.js';
import { MonsterActor, HumanActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB, DEX_ORDER, TIME_NAMES, WEATHER_NAMES, WORLDS } from '../game/data.js';
import { S, partyMons, save, markDex, markDefeated, worldBeatenCount, dexCaughtCount, wildCaughtCount, itemCount, useItem, activeMon, setActive, addItem, restList, registerRest, worldCleared, totalLanterns } from '../game/state.js';
import { createMonster, healFull, curHp, monName } from '../game/monster.js';
import { wildLevel } from '../game/balance.js';
import { refreshQuest, fieldStory, fina } from '../game/story.js';
import { bigWord, banner, flashScreen } from '../ui/hud.js';
import { clamp, rand, pick, weighted, wait, angleDiff, chance } from '../core/util.js';
import { go } from '../main.js';

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world1/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

export class FieldScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 1;
    this.W = WORLDS[1];
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 16;
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 55, fogFar: 175, petals: false });
    const [wg, pg] = await Promise.all([loadGLB('assets/models/env/world1.glb'), loadGLB('assets/models/env/props.glb')]);
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.name === 'w1_water_trans') { o.material = this.waterMaterial(); this.waterMesh = o; }
      if (o.name.startsWith('w1_rootgate_seal')) (this.sealMeshes ||= []).push(o);
      if (o.name === 'w1_glow') this.glowMesh = o;
      if (['w1_bigtree', 'w1_rootwall', 'w1_rootgate'].includes(o.name)) (this.camBlockers ||= []).push(o);
    });
    this.ground = new Heightfield(L);
    this.water = new Water(L);
    // 休み場（キャンプ以外は休み石を置く）
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.ground.height(r.pos[0], r.pos[2]) }));
    const inst = { ...L.instances, p_waystone: this.rests.filter((r) => r.marker === 'waystone').map((r) => [r.pos[0], r.y, r.pos[2], r.rot || 0, 1]) };
    this.props = new PropField(pg, inst, { chunk: 26, nearSmall: 46, far: 165, outlineDist: 60 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    for (const r of this.rests) if (r.marker === 'waystone') this.colliders.add(r.pos[0], r.pos[2], 1.05);
    this.gateLine = [];
    if (!S.flags.rootGate) this.gateLine = this.colliders.addLine(L.rootgateLine[0], L.rootgateLine[1], 0.7, 'seal');
    else this.openSealVisual(true);
    this.pts = L.points;
    const P = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P(L.points.warp);
    this.campPos = P(L.points.camp);
    this.bossPos = P(L.points.boss);
    this.plazaC = new THREE.Vector3(L.plaza.center[0], L.points.boss[1], L.plaza.center[1]);
    // 出る場所（休み場から始めることもできる）
    let sp = L.points.spawn, rot = L.points.spawnRot;
    const startRest = params.from === 'rest' && this.rests.find((r) => r.id === params.rest);
    if (params.from === 'camp') { sp = L.points.campRest; rot = 0; }
    else if (startRest) { sp = startRest.spawn; rot = startRest.rot || 0; }
    this.player.setPos(sp[0], sp[2], this);
    this.player.face(rot, true);
    this.placePartner();
    this.rig.yaw = rot + Math.PI; this.rig.snap(this.player.pos);
    // 野生の魔獣
    this.wilds = [];
    this.spawnT = 0.5;
    this.wary = new Map();
    this.stillT = 0;
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    audio.bgm(this.fieldBgm());
    this.onWeather = (w) => this.weatherHint(w);
    this.bossState = 'none';
    this.spawnBoss();   // 版7.6：捕まえたあとも、また出てくる（再挑戦できる）
    refreshQuest(this);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0x9cff8a, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xa8f5c8, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => fieldStory(this, params), 500);
    if (S.flags.tutorialDone) setTimeout(() => this.areaBanner(), 900);
  }

  areaBanner() { banner('世界1', 'フェルンの野', 2.6); }

  waterMaterial() {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uDeep: { value: new THREE.Color('#3f8fc8') }, uShal: { value: new THREE.Color('#8fd8f0') }, uNight: { value: 0 } },
      vertexShader: [
        'varying vec2 vUv; varying vec3 vW;',
        '#include <fog_pars_vertex>',
        'void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;',
        '#include <fog_vertex>',
        '}'].join('\n'),
      fragmentShader: /* glsl */`uniform float uT, uNight; uniform vec3 uDeep, uShal; varying vec2 vUv; varying vec3 vW;
        #include <fog_pars_fragment>
        void main(){
          float w = sin(vW.x * 0.9 + uT * 1.3) * sin(vW.z * 0.7 - uT * 1.1) + sin((vW.x + vW.z) * 2.1 + uT * 2.4) * 0.35;
          vec3 c = mix(uShal, uDeep, vUv.y * 0.85);
          float sparkle = smoothstep(0.9, 1.25, w) * (1.0 - uNight * 0.7);
          c += vec3(1.0) * sparkle * 0.35;
          c *= 1.0 - uNight * 0.55;
          gl_FragColor = vec4(c, 0.78);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.waterU = m.uniforms;
    return m;
  }

  // ---------------------------------------------------------------- 地面・水・当たり
  waterAt(x, z, ground) { return this.water.at(x, z, ground); }
  extraCollide(p, r, who) {
    // 深い池には入らない
    const g = this.ground.ground(p.x, p.z);
    const w = this.water.at(p.x, p.z, g);
    if (w && w.depth > 0.85 && who && !who.swimmer) {
      const dx = p.x - this.L.pond.center[0], dz = p.z - this.L.pond.center[1], d = Math.hypot(dx, dz) || 1;
      const R = this.L.pond.r * 0.62;
      if (d < R) { p.x = this.L.pond.center[0] + dx / d * R; p.z = this.L.pond.center[1] + dz / d * R; }
    }
  }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.2, label: '街へ', action: () => this.useWarp() });
    this.addInteract({ x: p.camp[0], z: p.camp[2], r: 3.6, label: '休む', action: () => this.rest() });
    for (const r of this.rests) if (r.marker === 'waystone') this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    this.addInteract({ x: p.rootgateFront[0], z: p.rootgateFront[2], r: 3.6, label: '調べる', show: () => !S.flags.rootGate, action: () => this.checkRootGate(true) });
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  /** 休み場に近づくと登録（ひとっとび移動の行き先になる） */
  checkRests() {
    const p = this.player.pos;
    for (const r of this.rests) {
      const R = r.marker === 'camp' ? 5 : DB.bal.restTouchR;
      if (Math.hypot(p.x - r.pos[0], p.z - r.pos[2]) < R && registerRest(this.worldNo, r.id)) {
        save();
        audio.sfx('unlock');
        this.fx.pillar(new THREE.Vector3(r.pos[0], r.y, r.pos[2]), { color: 0xa8f5c8, height: 6, radius: 1.1, life: 1.2 });
        this.hud.hint(`休み場「<b>${r.name}</b>」を登録した！ 地図からひとっとびで来られます`, 4.5);
      }
    }
  }
  nearRest(x, z, R = DB.bal.restSafeR) {
    if (Math.hypot(x - this.warpPos.x, z - this.warpPos.z) < R) return true;
    return this.rests.some((r) => Math.hypot(x - r.pos[0], z - r.pos[2]) < R);
  }
  mapTitle() { return `世界1　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w1:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#9cff8a', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。街へもどる光の柱がある。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = regs.includes(r.id);
      out.push({ key: 'w1:' + r.id, name: ok ? r.name : '？？？（休み場）', short: ok ? r.name : '？', icon: r.marker === 'camp' ? '⛺' : '◆', color: '#A8F5C8', x: r.pos[0], z: r.pos[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? '休むと魔獣たちが元気になり、時間が進む。' : '' });
    }
    const f = L.points.rootgateFront, g = L.points.rootgate;
    out.push({ key: 'w1:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#E87A2E', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.rootGate, lockText: '根の門が開くと来られる', desc: '根の門の前。この先の大樹の広場で、花冠の獅子王が眠っている。' });
    // 休み場は spawn の位置に着く
    for (const d of out) if (d.spawn) { d.x = d.spawn[0]; d.z = d.spawn[2]; }
    return out;
  }
  onTravel(d) {
    // 着いた所のまわりの野生は、いったん離れてもらう（いきなり戦闘にならないように）
    for (const wl of [...this.wilds]) if (!wl.tutorial && wl.actor.dist(this.player) < 16) this.despawn(wl);
    this.spawnT = 3;
  }
  canReturnTown() {
    if (this.battle) return false;
    if (!S.flags.tutorialDone && (S.flags.tutorial === 2 || (S.flags.tutorial === 3 && !S.flags.fedOnce))) return false;
    return true;
  }
  returnLabel() { return '街のワープ装置1の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 1, fadeColor: 'white' }); }

  nearestInteract() {
    // 野生が近くにいれば最優先で「戦う」（罠にかかっていれば、しびれたまま・食べるのに夢中のまま始まる）
    const t = this.engageTarget();
    if (t) return { label: '戦う', action: () => this.startBattle([t], this.trapStartFor(t)) };
    let best = null, bd = 1e9;
    const p = this.player.pos;
    for (const it of this.interactables) {
      if (it.label === '戦う') continue;
      if (it.enabled === false || (it.show && !it.show())) continue;
      const d = Math.hypot(p.x - it.x, p.z - it.z);
      if (d < (it.r || 2.2) && d < bd) { bd = d; best = it; }
    }
    return best;
  }

  partnerOk() { const m = activeMon(); return !!(this.partner && m && curHp(m) > 0); }

  engageTarget() {
    if (!this.partnerOk()) return null;
    let best = null, bd = 1e9;
    for (const wl of this.wilds) {
      if (wl.gone || wl.hidden || wl.noEngage) continue;
      const d = Math.min(wl.actor.dist(this.player), wl.actor.dist(this.partner));
      const lim = 2.6 + wl.actor.radius + (wl.engageBonus || 0);   // engageBonus：桟橋の先のナミノリルカなど、少し遠くても届く
      if (d < lim && d < bd) { bd = d; best = wl; }
    }
    return best;
  }

  async useWarp() {
    if (!S.flags.tutorialDone && S.flags.tutorial === 2) { this.hud.hint('まずはマメポンを捕まえよう！', 2.5); return; }
    if (!S.flags.tutorialDone && S.flags.tutorial === 3 && !S.flags.fedOnce) { this.hud.hint('メニューの「魔獣」から、えさをあげてみよう', 3); return; }
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0x9cff8a, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xc8ffb0, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', fadeColor: 'white' }), 700);
  }

  async rest(spot = null) {
    const where = spot ? `休み場「${spot.name}」` : 'キャンプ';
    const r = await this.hud.talk([{ who: '', text: `${where}で休む？ 魔獣たちが元気になり、時間が進みます。`, choices: ['朝まで', '昼まで', '夕方まで', '夜まで', 'やめる'] }]);
    if (r == null || r === 4) return;
    const hour = [6.2, 11, 16.6, 20.5][r];
    this.cinema = true;
    await engine.fade(true);
    S.world.hour = hour;
    this.rollWeather();
    for (const m of partyMons()) healFull(m);
    for (const wl of [...this.wilds]) this.despawn(wl);
    this.sky.setTime(hour); this.sky.apply(true);
    this.refreshPartnerHud();
    save();
    await wait(300);
    await engine.fade(false);
    this.cinema = false;
    audio.sfx('heal');
    this.hud.toast(`${TIME_NAMES[periodOf(hour)]}になった。魔獣たちは元気いっぱい！`, 2.2);
  }

  // ---------------------------------------------------------------- 根の門
  checkRootGate(byTalk = false) {
    const n = this.beatenIn(1), need = DB.bal.rootGateSpecies;
    if (S.flags.rootGate) return;
    if (n >= need) { this.openRootGate(); return; }
    if (byTalk) this.hud.talk([`太い根がからみあった門。つるが光る錠のように固く閉ざしている。`, `「五つの魂と戦いし者に、道は開かれん」……倒した世界1の魔獣 ${n}/${need}種類`]);
  }

  async openRootGate() {
    S.flags.rootGate = true; save();
    this.cinema = true; this.hud.setMode('cinema');
    const p = this.pts.rootgate;
    const c = new THREE.Vector3(p[0], p[1], p[2]);
    const f = this.pts.rootgateFront;
    let t = 0;
    this.cineUpdate = (dt) => {
      t += dt;
      this.camera.position.set(f[0] + (f[0] - p[0]) * 1.6, f[1] + 3.5, f[2] + (f[2] - p[2]) * 1.6);
      this.camera.lookAt(c.x, c.y + 3, c.z);
    };
    audio.sfx('unlock');
    await wait(900);
    flashScreen();
    this.fx.burst(new THREE.Vector3(c.x, c.y + 3, c.z), { color: 0xb6ff7a, color2: 0xffffff, count: 60, speed: 8, up: 3, size: 0.45, life: 1.2, shape: 2 });
    this.openSealVisual(false);
    for (const col of this.gateLine) col.on = false;
    bigWord('根の門が開いた！');
    await wait(1800);
    this.cinema = false; this.cineUpdate = null; this.hud.setMode('explore');
    refreshQuest(this);
    this.setGoal(this.bossPos.clone(), '大樹の広場');
  }

  openSealVisual(instant) {
    const meshes = this.sealMeshes || [];
    const outl = [];
    this.root.traverse((o) => { if (o.name && o.name.startsWith('w1_rootgate_seal') && o.name.endsWith('_ol')) outl.push(o); });
    if (instant) { for (const m of [...meshes, ...outl]) m.visible = false; return; }
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 900);
      for (const m of [...meshes, ...outl]) { m.scale.setScalar(1 - k * 0.98); m.visible = k < 1; }
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  }

  // ---------------------------------------------------------------- 野生の出現
  async spawnWild(force = null) {
    const L = this.L, W = S.world;
    const per = periodOf(W.hour);
    const p = this.player.pos;
    const cand = [];
    for (const id of DEX_ORDER) {
      const s = DB.species[id];
      if (!s.spawn) continue;
      if ((s.world || 1) !== this.worldNo) continue;
      if (force && force !== id) continue;
      let w = s.spawn.rate * (s.spawn.time[per] ?? 0) * (s.spawn.weather[W.weather] ?? 1);
      if (id === 'tsukiyoga' && W.weather !== 'sunny' && per === 'night') w *= 0.4;
      if (id === 'mitsumofu' && itemCount('honey') > 0) w *= 1.6;
      if (id === 'sesera' && itemCount('glassball') > 0) w *= 1.6;
      if (this.spawnMult) w *= this.spawnMult(s);
      const zones = s.spawn.zones.flatMap((z) => (L.zones[z] || []).map((c) => ({ c, z })));
      const near = zones.filter(({ c }) => { const d = Math.hypot(c[0] - p.x, c[1] - p.z); return d < 80 + c[2]; });
      if (!near.length || w <= 0) continue;
      cand.push({ w, v: { id, near } });
    }
    const pickd = weighted(cand);
    if (!pickd) return;
    const { c } = pick(pickd.near);
    let x = 0, z = 0, ok = false;
    const cf = new THREE.Vector3(); this.camera.getWorldDirection(cf);
    for (let k = 0; k < 16; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * c[2];
      x = c[0] + Math.cos(a) * r; z = c[1] + Math.sin(a) * r;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < 10 || d > 80 || Math.abs(x) > 100 || Math.abs(z) > 100) continue;
      // 近くに出すときは、カメラに映っていない場所だけ（目の前に急に出てこないように）
      if (d < 26 && ((x - this.camera.position.x) * cf.x + (z - this.camera.position.z) * cf.z) > 0) continue;
      const g = this.ground.ground(x, z);
      const wtr = this.water.at(x, z, g);
      if (wtr && wtr.depth > 0.5 && pickd.id !== 'sesera' && !DB.species[pickd.id].aquatic && DB.species[pickd.id].behavior !== 'bather') continue;
      if (this.noSpawnAt(x, z, pickd.id)) continue;
      if (this.nearRest(x, z)) continue;
      const q = { x, z };
      if (this.colliders.resolve(q, 0.6)) continue;
      ok = true; break;
    }
    if (!ok) return;
    const s = DB.species[pickd.id];
    const lv = wildLevel(s.spawn.lv, activeMon()?.stats.level || 1, this.W?.rec?.[1]);
    const mon = createMonster(pickd.id, { level: lv, grade: 'B', kind: 'wild' });
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(x, z, this);
    a.face(Math.random() * Math.PI * 2, true);
    a.addTo(this.scene);
    this.actors.push(a);
    const wl = { actor: a, mon, sp: s, state: 'wander', t: rand(1, 3), home: new THREE.Vector3(x, 0, z), target: null, alertT: 0 };
    if (s.behavior === 'timid_run' && per === 'night') this.sleepWild(wl);
    if (s.behavior === 'curl_still') { wl.state = 'still'; if (a.model.has('curl')) a.model.play('curl'); }
    if (this.onWildSpawn) this.onWildSpawn(wl);
    this.wilds.push(wl);
    return wl;
  }

  /** ここには野生を出さない（世界1はボスの広場） */
  noSpawnAt(x, z) { return !!this.plazaC && Math.hypot(x - this.plazaC.x, z - this.plazaC.z) < 19; }
  /** その世界の曲（昼・夜） */
  fieldBgm() { return periodOf(S.world.hour) === 'night' ? 'field_night' : 'field_day'; }

  sleepWild(wl) {
    wl.state = 'sleep';
    wl.actor.model.play('down', { loop: false, fade: 0.3, force: true });
    wl.actor.lockT = 1e9;
    wl.zz = this.fx.mark(() => wl.actor.headPos(), 'Zz', 'zz');
  }

  despawn(wl) {
    wl.gone = true;
    if (wl.zz) wl.zz.remove();
    if (wl.alert) wl.alert.remove();
    wl.actor.removeFrom(this.scene);
    this.actors = this.actors.filter((a) => a !== wl.actor);
    wl.actor.dispose();
    this.wilds = this.wilds.filter((x) => x !== wl);
  }

  alertMark(wl, text = '！') {
    if (wl.alert) wl.alert.remove();
    wl.alert = this.fx.mark(() => wl.actor.headPos(), text, 'alert');
    setTimeout(() => { if (wl.alert) { wl.alert.remove(); wl.alert = null; } }, 900);
  }

  /** 野生の動き（種ごとの警戒のしかた） */
  updateWild(wl, dt) {
    const a = wl.actor, s = wl.sp, P = this.player;
    const d = a.dist(P);
    const per = periodOf(S.world.hour);
    wl.t -= dt;
    // 図鑑の「発見」
    if (d < 16 && !S.dex[s.id]?.seen) {
      markDex(s.id, 'seen');
      this.alertMark(wl, '？');
      this.hud.hint(`<b>${s.name}</b>を見つけた！ ${s.tips}`, 5);
      audio.sfx('cry', { pitch: s.cry });
    }
    if (wl.state === 'battle') return;
    // 罠：しびれている・好物の箱に夢中・ねむり香で眠っている
    if (this.trapWild(wl, dt, d)) return;
    const running = this.playerRunning && P.speedNow > P.walkSpeed * 1.3;
    const wary = (this.wary.get(wl) || 0) > performance.now();
    // 世界ごとの種の動き（世界2の温泉・溶岩・柱のふりなど）。扱ったら true
    if (this.wildBehavior && this.wildBehavior(wl, dt, { d, running, wary, per })) return;
    switch (s.behavior) {
      case 'timid_run':
        if (wl.state === 'sleep') { if (per !== 'night' && wl.t < -30) { wl.state = 'wander'; a.lockT = 0; if (wl.zz) { wl.zz.remove(); wl.zz = null; } } return; }
        if (running && d < 9 && wl.state !== 'flee') { wl.state = 'flee'; wl.t = 2.6; this.alertMark(wl); audio.sfx('cry', { pitch: s.cry * 1.2 }); if (!S.flags.hints.run) { S.flags.hints.run = true; this.hud.hint('走って近づいたので逃げてしまった！ <b>そっと歩いて</b>近づこう', 4); } }
        break;
      case 'watchful': {
        if (wl.state !== 'flee' && d < 12) {
          const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
          if (Math.abs(angleDiff(a.yaw, toP)) < 1.0 && d < (running ? 14 : 9)) { wl.state = 'flee'; wl.t = 3.5; this.alertMark(wl); if (!S.flags.hints.watch) { S.flags.hints.watch = true; this.hud.hint('ソヨミミは<b>正面から見られると</b>逃げる。後ろから近づこう', 4); } }
        }
        if (wl.state === 'wander' && Math.random() < dt * 0.25) a.face(a.yaw + rand(-2.5, 2.5));
        break;
      }
      case 'charger':
        if (!wary && d < 8.5 && wl.state !== 'flee' && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 6)) { this.alertMark(wl); this.startBattle([wl], { ambush: true }); return; }
        break;
      case 'aggressive':
        if (!wary && d < 10 && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 6)) { this.alertMark(wl); this.startBattle([wl], { ambush: true }); return; }
        break;
      case 'friendly': {
        // 好きなにおい（ミツモフは蜜、ホムヒナは火炎ペッパー）で寄ってくる
        const lure = s.lure === 'food' ? s.food : (s.lure || 'honey');
        const hk = s.id === 'mitsumofu' ? 'honey' : 'lure_' + s.id;
        if (itemCount(lure) > 0 && d < 16 && d > 2.2) {
          a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed, dt, this); wl.state = 'approach';
          if (!S.flags.hints[hk]) { S.flags.hints[hk] = true; this.hud.hint(`${s.id === 'mitsumofu' ? '甘い蜜' : (DB.items[lure]?.name || '好物')}のにおいで、${s.name}が寄ってきた！`, 3); }
          return;
        }
        break;
      }
      case 'diver':
        if (running && d < 8) { this.diveAway(wl); return; }
        if (itemCount('glassball') > 0 && d < 15 && d > 2.2) { a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed, dt, this); return; }
        break;
      case 'moth': case 'shy_light':
        if (P.speedNow < 0.1 && d < 16 && d > 2.4 && this.stillT > 2.2) { a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 0.6, dt, this); if (!S.flags.hints.still) { S.flags.hints.still = true; this.hud.hint('じっとしていると、灯りにひかれて近づいてくる…', 3.5); } return; }
        break;
      case 'curl_still':
        return;
      default: break;
    }
    if (wl.state === 'flee') {
      const dx = a.pos.x - P.pos.x, dz = a.pos.z - P.pos.z;
      a.move(dx, dz, a.runSpeed, dt, this);
      if (wl.t <= 0) { wl.state = 'wander'; wl.t = rand(2, 4); if (d > 30) this.despawn(wl); }
      return;
    }
    // うろうろ
    if (!wl.target || wl.t <= 0) {
      wl.t = rand(2.5, 6);
      if (Math.random() < 0.45) wl.target = null;
      else { const r = 6, an = Math.random() * Math.PI * 2; wl.target = new THREE.Vector3(wl.home.x + Math.cos(an) * r * Math.random(), 0, wl.home.z + Math.sin(an) * r * Math.random()); }
      if (!wl.target && Math.random() < 0.4 && a.lockT <= 0) a.once(Math.random() < 0.5 ? 'idle2' : 'eat');
    }
    if (wl.target) {
      const dx = wl.target.x - a.pos.x, dz = wl.target.z - a.pos.z;
      if (Math.hypot(dx, dz) > 0.5) a.move(dx, dz, a.walkSpeed * (s.behavior === 'moth' ? 0.8 : 0.55), dt, this);
      else wl.target = null;
      if (s.behavior === 'moth') a.yOffset = Math.sin(engine.time * 2 + a.pos.x) * 0.25;
    }
  }

  diveAway(wl) {
    audio.sfx('splash');
    this.fx.burst(wl.actor.pos, { color: 0x9ad6f2, count: 20, speed: 3, up: 3, size: 0.3, life: 0.6 });
    this.alertMark(wl);
    if (!S.flags.hints.dive) { S.flags.hints.dive = true; this.hud.hint('セセラは驚くと水に潜って逃げる。<b>歩いて</b>近づこう', 4); }
    this.despawn(wl);
  }

  // ---------------------------------------------------------------- 戦闘
  async startBattle(wls, opt = {}) {
    if (this.battle || this.cinema || this._starting) return;
    this._starting = true;
    const ok = await this.ensureHealthyPartner();
    this._starting = false;
    const A = this.partner;
    if (!ok || !A) { this.hud.hint('魔獣たちがみんなたおれている。キャンプで休むか、回復薬を使おう', 3.5); return; }
    for (const wl of wls) {
      wl.wasSleep = wl.state === 'sleep';
      wl.state = 'battle';
      wl.actor.lockT = 0;
      if (wl.zz) { wl.zz.remove(); wl.zz = null; }
      if (wl.alert) { wl.alert.remove(); wl.alert = null; }
      markDex(wl.sp.id, 'seen');
    }
    const first = wls[0];
    const center = new THREE.Vector3((A.pos.x + first.actor.pos.x) / 2, 0, (A.pos.z + first.actor.pos.z) / 2);
    const tut = this.tutorialBattle && first.tutorial ? this.tutorialBattle : null;
    const b = new Battle(this, { kind: 'wild', center, radius: DB.bal.battleRadius, enemies: wls.map((w) => ({ actor: w.actor, mon: w.mon })), tutorial: tut, canFlee: !tut,
      enemyStart: opt.enemyStart || null, allyStart: opt.allyStart || (this.allyStartFor ? this.allyStartFor() : null), onEnd: (res) => this.onBattleEnd(res, b, wls) });
    for (const wl of wls) { wl.trapped = 0; wl.lured = null; }
    this.battle = b;
    this.battleWilds = wls;
    await b.start();
    // 寝ていたら「ねむけ」から始まる
    wls.forEach((wl, i) => { if (wl.wasSleep) b.addStatus(b.enemies[i], 'sleep', 6); });
    if (opt.ambush) {
      const f = b.enemies[0];
      const amb = f.sp.ambush;
      if (amb && DB.skills[amb]) b.useSkill(f, amb, b.ally);
      this.hud.hint(`${f.sp.name}がおそいかかってきた！ 先に攻撃してくる！`, 3);
    }
    if (opt.surprise) this.hud.hint(opt.surprise, 3.5);
  }

  // ---------------------------------------------------------------- 罠（世界3で探検家ザハルに教わる。どの世界でも置ける）
  trapIds() { return ['trap_shock', 'trap_sleep', 'trap_box'].filter((id) => itemCount(id) > 0); }
  /** 毎フレーム：罠のボタンと、置いた罠の動き（各場面の update から呼ぶ） */
  fieldTick(dt) {
    this.trapBtnT = (this.trapBtnT || 0) - dt;
    if (this.trapBtnT <= 0) {
      this.trapBtnT = 0.5;
      const n = this.trapIds().reduce((a, id) => a + itemCount(id), 0);
      this.hud.onTrap = () => this.openTrapPicker();
      this.hud.setTrapButton(!!S.flags.trapLearned && n > 0 && !this.battle && !this.cinema, n);
    }
    if (this.traps && this.traps.length) this.updateTraps(dt);
    this.bossRespawnTick();
  }
  /**
   * 版7.6：ボスの再挑戦。ボスが去ったら（勝った・捕まえた）、ボスの場所から十分はなれてもどると、また眠っている。
   * （前は、世界に入りなおさないと出てこず、捕まえたあとは二度と出てこなかった）
   */
  bossRespawnTick() {
    if (!this.bossPos || typeof this.spawnBoss !== 'function' || !this.player) return;
    if (this.boss) { this._bossWas = true; return; }
    if (!this._bossWas || this.battle || this.cinema || this._bossRespawn) return;
    const P = this.player.pos;
    if (Math.hypot(P.x - this.bossPos.x, P.z - this.bossPos.z) < 34) return;
    this._bossWas = false; this._bossRespawn = true;
    Promise.resolve(this.spawnBoss()).catch((e) => console.error('[boss] respawn', e)).finally(() => { this._bossRespawn = false; });
  }
  async openTrapPicker() {
    if (this.battle || this.cinema || this.hud.talking) return;
    const ids = this.trapIds();
    if (!ids.length) return;
    const r = await this.hud.talk([{ who: '', text: 'どの罠を置く？（足もとに置きます）', choices: [...ids.map((id) => `${DB.items[id].name}（${itemCount(id)}こ）`), 'やめる'] }]);
    if (r == null || r >= ids.length) return;
    this.placeTrap(ids[r]);
  }
  async placeTrap(id) {
    const it = DB.items[id];
    if (!it || itemCount(id) <= 0) return;
    useItem(id, 1);
    const P = this.player;
    const x = P.pos.x + Math.sin(P.yaw) * 1.3, z = P.pos.z + Math.cos(P.yaw) * 1.3;
    if (P.model.has('throw')) P.once('throw', { speed: 1.3 });
    audio.sfx('click');
    const g = await loadGLB('assets/models/env/traps.glb');
    if (!this.scene) return;
    const obj = new THREE.Group();
    g.scene.traverse((o) => { if (o.isMesh && o.name.startsWith('trap_' + it.trap)) obj.add(o.clone()); });
    const mats = setupStatic(obj, { outline: 0.02 });
    obj.position.set(x, this.groundAt(x, z), z);
    this.scene.add(obj);
    const T = { id, type: it.trap, obj, mats, x, z, life: it.trap === 'sleep' ? 7 : 90, eat: 0 };
    (this.traps ||= []).push(T);
    this.fx.burst(obj.position.clone().setY(obj.position.y + 0.3), { color: 0xfff3dd, count: 10, speed: 2, up: 1.5, size: 0.3, life: 0.5 });
    if (T.type === 'sleep') this.sleepCloud(T);
    const tips = { shock: 'しびれ罠を置いた。魔獣がふむと、しばらく<b>しびれて動けなくなる</b>。', sleep: 'ねむり香をたいた。甘いけむりで、<b>近くの魔獣が眠りはじめる</b>…', box: '好物の箱を置いた。においにつられて、<b>魔獣が寄ってくる</b>はず。' };
    this.hud.hint(tips[T.type], 3.5);
    save();
  }
  removeTrap(T, burst = true) {
    if (burst) this.fx.burst(T.obj.position.clone().setY(T.obj.position.y + 0.3), { color: 0xd8c8a8, count: 8, speed: 1.5, up: 1.2, size: 0.3, life: 0.5 });
    this.scene && this.scene.remove(T.obj);
    for (const m of Object.values(T.mats || {})) m && m.dispose && m.dispose();
    this.traps = this.traps.filter((x) => x !== T);
  }
  sleepCloud(T) {
    let n = 0;
    for (const wl of this.wilds) {
      if (wl.gone || wl.state === 'battle' || wl.hidden || wl.noEngage) continue;
      if (Math.hypot(wl.actor.pos.x - T.x, wl.actor.pos.z - T.z) > 7.5) continue;
      wl.lured = null; wl.trapped = 0;
      this.sleepWild(wl); wl.trapSleep = 25; n++;
    }
    for (let k = 0; k < 14; k++) setTimeout(() => this.scene && this.fx.rise(new THREE.Vector3(T.x, this.groundAt(T.x, T.z) + 0.4, T.z), { color: 0xc8a8ff, count: 3, radius: 2.5 + k * 0.3, size: 1.1, life: 2.2, speed: 0.8 }), k * 180);
    if (n) setTimeout(() => this.hud.hint(`甘いけむりで、近くの魔獣が<b>${n}体</b>眠った！ そっと近づいて戦おう`, 3.5), 900);
  }
  updateTraps(dt) {
    for (const T of this.traps.slice()) {
      T.life -= dt;
      if (T.type === 'shock') {
        if (Math.random() < dt * 2) this.fx.burst(T.obj.position.clone().setY(T.obj.position.y + 0.2), { color: 0xfff27a, count: 1, speed: 1.2, up: 0.8, size: 0.18, life: 0.25, gravity: 0 });
        for (const wl of this.wilds) {
          if (wl.gone || wl.state === 'battle' || wl.hidden || wl.trapped || wl.noEngage) continue;
          if (Math.hypot(wl.actor.pos.x - T.x, wl.actor.pos.z - T.z) < 0.9 + wl.actor.radius) { this.trapCatch(wl, T); break; }
        }
      } else if (T.type === 'box') {
        for (const wl of this.wilds) {
          if (wl.gone || wl.state === 'battle' || wl.hidden || wl.trapped || wl.lured || wl.state === 'sleep' || wl.noEngage) continue;
          if (Math.hypot(wl.actor.pos.x - T.x, wl.actor.pos.z - T.z) < 14) { wl.lured = T; wl.state = 'lured'; this.alertMark(wl, '♪'); }
        }
        if (T.eat > 14) T.life = 0;
      }
      if (T.life <= 0) this.removeTrap(T);
    }
  }
  trapCatch(wl, T) {
    wl.trapped = 7; wl.state = 'trapped'; wl.lured = null; wl.actor.speedNow = 0;
    if (wl.actor.model.has('hit')) wl.actor.once('hit', { hold: 1.0 });
    audio.sfx('debuff', { pitch: 1.8 });
    this.fx.burst(wl.actor.centerPos(), { color: 0xfff27a, color2: 0xffffff, count: 24, speed: 5, up: 2, size: 0.32, life: 0.5, gravity: 0 });
    this.alertMark(wl, '⚡');
    this.removeTrap(T, false);
    this.hud.hint(`${wl.sp.name}が<b>しびれ罠</b>にかかった！ いまのうちに近づいて「戦う」と、しびれたまま戦いが始まる`, 4);
  }
  /** 罠にかかった野生の動き（しびれ・好物の箱・ねむり香）。扱ったら true */
  trapWild(wl, dt) {
    const a = wl.actor;
    if (wl.trapped > 0) {
      wl.trapped -= dt;
      a.speedNow = 0;
      if (Math.random() < dt * 6) this.fx.burst(a.centerPos(), { color: 0xfff27a, color2: 0xffffff, count: 2, speed: 2.5, up: 1, size: 0.22, life: 0.25, gravity: 0 });
      if (wl.trapped <= 0) { wl.trapped = 0; wl.state = 'wander'; wl.t = rand(1, 2); }
      return true;
    }
    if (wl.state === 'sleep' && wl.trapSleep > 0) {
      wl.trapSleep -= dt;
      if (wl.trapSleep <= 0) { wl.trapSleep = 0; wl.state = 'wander'; a.lockT = 0; if (wl.zz) { wl.zz.remove(); wl.zz = null; } }
      return true;
    }
    const L = wl.lured;
    if (L) {
      if (!this.traps || !this.traps.includes(L)) { wl.lured = null; wl.state = 'wander'; wl.calmT = 6; return true; }
      const dx = L.x - a.pos.x, dz = L.z - a.pos.z, dd = Math.hypot(dx, dz);
      if (dd > 1.0 + a.radius) { a.move(dx, dz, a.walkSpeed * 0.8, dt, this); if (wl.state !== 'eating') wl.state = 'lured'; }
      else { a.speedNow = 0; a.faceTo(L.x, L.z); if (a.lockT <= 0) a.once(a.model.has('eat') ? 'eat' : 'idle2'); L.eat += dt; wl.state = 'eating'; }
      return true;
    }
    if (wl.calmT > 0) wl.calmT -= dt;
    return false;
  }
  /** 戦いを始めるときの罠の効果 */
  trapStartFor(wl) {
    if (wl.trapped > 0) return { enemyStart: { status: 'para', dur: 3.5, dmg: 0.08, label: 'しびれている！' } };
    if (wl.state === 'eating') return { enemyStart: { calm: true, label: '夢中で食べている！' } };
    return {};
  }
  clearTraps() { for (const T of (this.traps || []).slice()) this.removeTrap(T, false); }

  callFriend(battle, f) {
    this.spawnWild(f.sp.id).then((wl) => {
      if (!wl || battle.over) { if (wl) this.despawn(wl); return; }
      wl.state = 'battle';
      wl.actor.setPos(f.pos.x + rand(-2, 2), f.pos.z + rand(-2, 2), this);
      this.fx.pillar(wl.actor.pos, { color: 0xffe27a, height: 3, life: 0.6 });
      battle.addEnemy(wl.actor, wl.mon);
      this.battleWilds.push(wl);
    });
  }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { wl.gone = true; this.wilds = this.wilds.filter((x) => x !== wl); this.actors = this.actors.filter((a) => a !== wl.actor); }
    refreshQuest(this);
    // フィールド制覇：野生の10種をぜんぶ捕まえたら、限定ランタンがもらえて工房に並ぶ
    if (!S.flags.w1clear && worldCleared(1)) {
      S.flags.w1clear = true;
      addItem('lantern_w1', 3);
      save();
      setTimeout(() => this.hud.hint('フェルンの野の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>フェルン灯</b>を3つもらった（ランタン工房にも並ぶ）', 6), 3200);
    }
    if (this.onCapturedTutorial && wl && wl.tutorial) { /* チュートリアルは戦闘が終わってから */ this._tutCaught = true; }
    this.speciesHint();
  }
  /** その世界の魔獣を n 種類倒したか（捕まえた種もふくむ。ボスの扉の条件） */
  beatenIn(n) { return worldBeatenCount(n); }
  /** 野生をたおしたとき（battle の foeDown から）：はじめて倒した種なら図鑑に印をつけ、扉の知らせ */
  onFoeDefeated(f) {
    if (!f || !f.sp || f.isBoss || ['boss', 'gacha', 'raid'].includes(f.sp.kind)) return;
    if (!markDefeated(f.sp.id)) return;
    refreshQuest(this);
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    if (this.beatenIn(1) >= DB.bal.rootGateSpecies && !S.flags.rootGate && !S.flags.hints.gateReady) {
      S.flags.hints.gateReady = true;
      setTimeout(() => this.hud.hint(`世界1の魔獣を${DB.bal.rootGateSpecies}種類倒した！ <b>根の門</b>が開くはず…`, 5), 2500);
      this.setGoal(new THREE.Vector3(this.pts.rootgateFront[0], 0, this.pts.rootgateFront[2]), '根の門');
    }
  }
  onFled(target) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { wl.fledAfter = true; }
  }

  async onBattleEnd(res, b, wls) {
    this.battle = null;
    b.destroy();
    this.hud.setMode('explore');
    audio.bgm(this.fieldBgm());
    for (const wl of wls) {
      if (wl.gone) continue;
      const f = b.enemies.find((e) => e.actor === wl.actor);
      if (!f || f.defeated || f.fled) {
        // 倒れた・逃げた魔獣は光になって消える
        this.fx.rise(wl.actor.pos, { color: 0xfff3dd, count: 18 });
        this.despawn(wl);
      } else {
        wl.state = 'flee'; wl.t = 3; wl.actor.lockT = 0;
        this.wary.set(wl, performance.now() + 6000);
      }
    }
    if (res === 'lose') return this.onDefeat(b.origActive);
    // 途中で交代していたら、元の相棒に戻す（元気なら）
    if (b.origActive && S.active !== b.origActive && S.monsters[b.origActive] && curHp(S.monsters[b.origActive]) > 0) { setActive(b.origActive); await this.spawnPartner(); }
    this.refreshPartnerHud();
    refreshQuest(this);
    if (this._tutCaught && this.onCapturedTutorial) { this._tutCaught = false; this.onCapturedTutorial(); }
  }

  async onDefeat(origActive) {
    this.cinema = true;
    this.hud.setMode('cinema');
    await wait(600);
    if (!this.scene) return;
    bigWord('目の前が真っ暗になった…');
    await wait(1500);
    if (!this.scene) return;
    await engine.fade(true);
    if (!this.scene) return;
    await this.wakeAtRest(origActive);
  }

  /** いちばん近い休み場（登録ずみ。なければキャンプ）で目をさます。暗転中に呼ぶ */
  async wakeAtRest(origActive) {
    for (const m of partyMons()) healFull(m);
    if (origActive && S.monsters[origActive] && S.active !== origActive) { setActive(origActive); await this.spawnPartner(); }
    if (!this.scene) return;
    const regs = restList(this.worldNo);
    const p = this.player.pos;
    const cands = this.rests.filter((r) => r.marker === 'camp' || r.always || regs.includes(r.id));
    const best = cands.sort((a, b) => Math.hypot(p.x - a.pos[0], p.z - a.pos[2]) - Math.hypot(p.x - b.pos[0], p.z - b.pos[2]))[0];
    const sp = best ? best.spawn : (this.pts.campRest || this.pts.spawn);
    this.player.setPos(sp[0], sp[2], this);
    this.player.face(best ? best.rot || 0 : 0, true);
    this.placePartner();
    for (const wl of [...this.wilds]) if (!wl.tutorial && wl.actor.dist(this.player) < 16) this.despawn(wl);
    this.rig.yaw = this.player.yaw + Math.PI;
    this.rig.snap(this.player.pos);
    save();
    await wait(200);
    await engine.fade(false);
    this.cinema = false; this.hud.setMode('explore');
    this.refreshPartnerHud();
    this.hud.talk([`${best ? best.name : (this.W.entrance || 'キャンプ')}で目をさました。魔獣たちは元気をとりもどした。`]);
  }

  /** ボスに負けたとき：「もう一度挑む」なら回復してボスの前から、そうでなければ休み場へ */
  async onBossDefeat(origActive) {
    this.cinema = true;
    this.hud.setMode('cinema');
    await wait(600);
    bigWord('目の前が真っ暗になった…');
    await wait(1400);
    const r = await this.hud.talk([{ who: '', text: '花冠の獅子王に負けてしまった…。どうする？', choices: ['もう一度挑む（回復してボスの前から）', '休み場へもどる'] }]);
    await engine.fade(true);
    if (!this.scene) return;
    if (r !== 0 || !this.boss) { await this.wakeAtRest(origActive); return; }
    for (const m of partyMons()) healFull(m);
    if (origActive && S.monsters[origActive] && S.active !== origActive) { setActive(origActive); await this.spawnPartner(); }
    if (!this.scene) return;
    const e = this.pts.plazaEntry, A = this.boss.actor;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.placePartner();
    this.rig.yaw = this.player.yaw + Math.PI;
    this.rig.snap(this.player.pos);
    await wait(200);
    await engine.fade(false);
    this.cinema = false;
    this.refreshPartnerHud();
    // 登場ムービーは省いて、すぐに戦う
    this.bossState = 'intro';
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    A.model.play('wake', { loop: false, force: true });
    this.setBossRunes(1);
    audio.bgm('boss');
    audio.sfx('roar');
    banner('もう一度', '花冠の獅子王ヴェルダリオン', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- チュートリアル用
  async spawnGuide() {
    if (this.guide) return this.guide;
    const g = await HumanActor.create('fina', {});
    const p = this.player.pos;
    g.setPos(p.x + 1.8, p.z - 1.2, this);
    g.faceTo(p.x, p.z, true);
    g.addTo(this.scene);
    this.actors.push(g);
    this.guide = g;
    g.once('wave');
    return g;
  }
  async spawnTutorialMamepon() {
    const p = this.player.pos;
    const yaw = this.player.yaw;
    const x = p.x + Math.sin(yaw) * 11, z = p.z + Math.cos(yaw) * 11;
    const mon = createMonster('mamepon', { level: 3, grade: 'B', kind: 'wild' });
    const a = await MonsterActor.create(mon);
    a.setPos(x, z, this);
    a.faceTo(p.x, p.z, true);
    a.addTo(this.scene);
    this.actors.push(a);
    const wl = { actor: a, mon, sp: DB.species.mamepon, state: 'wander', t: 2, home: new THREE.Vector3(x, 0, z), target: null, tutorial: true };
    this.wilds.push(wl);
    this.fx.pillar(a.pos, { color: 0xb6ff7a, height: 3, life: 0.8 });
    return a;
  }

  // ---------------------------------------------------------------- ボス
  async spawnBoss() {
    const lv = this.W.bossLv || 13;
    const mon = createMonster('verdarion', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.verdarion.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.boss = { actor: a, mon };
    this.bossCol = this.colliders.addDyn(this.bossPos.x, this.bossPos.z, 1.6, 'boss');
    this.bossZz = this.fx.mark(() => a.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
  }

  async bossIntro() {
    if (this.bossState !== 'sleep') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。キャンプで休んでから来よう', 3.5);
      const e = this.pts.plazaEntry;
      this.player.setPos(e[0], e[2], this);
      return;
    }
    const A = this.boss.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    const skip = { on: false };
    const onTap = () => { skip.on = true; };
    window.addEventListener('pointerdown', onTap);
    const C = A.pos.clone();
    const fwd = new THREE.Vector3(Math.sin(A.yaw), 0, Math.cos(A.yaw));
    let t = 0, cut = 1;
    this.cineUpdate = (dt) => {
      t += dt;
      const cam = this.camera;
      if (cut === 1) { const k = Math.min(1, t / 2.5); const side = new THREE.Vector3(-fwd.z, 0, fwd.x); cam.position.set(C.x + fwd.x * (11 - k * 3.5) + side.x * 2.5, C.y + 2.4 - k * 0.7, C.z + fwd.z * (11 - k * 3.5) + side.z * 2.5); cam.lookAt(C.x, C.y + 1.5, C.z); if (Math.random() < 0.3) this.fx.rise(C, { color: 0xf6c9d6, count: 1, radius: 6, size: 0.4, speed: 0.6 }); }
      else if (cut === 2) { cam.position.set(C.x + fwd.x * 3.2, C.y + 2.0, C.z + fwd.z * 3.2); cam.lookAt(C.x + fwd.x * 0.6, C.y + 1.7, C.z + fwd.z * 0.6); }
      else if (cut === 3) { cam.position.set(C.x + fwd.x * 9 - 2, C.y + 1.0, C.z + fwd.z * 9); cam.lookAt(C.x, C.y + 2.2, C.z); }
      else { const a = A.yaw + t * 0.45; cam.position.set(C.x + Math.sin(a) * 11, C.y + 3, C.z + Math.cos(a) * 11); cam.lookAt(C.x, C.y + 1.6, C.z); }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    await W(2600);
    if (!skip.on) {
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      A.model.play('wake', { loop: false, force: true });
      audio.sfx('seal');
      this.setBossRunes(1);
      await W(1700);
    }
    if (!skip.on) {
      cut = 3; t = 0;
      A.model.play('skill', { loop: false, force: true });
      await W(500);
      audio.sfx('roar'); engine.shake(0.45, 1.0);
      this.fx.burst(A.centerPos(), { color: 0xf6c9d6, color2: 0xffffff, count: 80, speed: 9, up: 3, size: 0.5, life: 1.4, gravity: -1, shape: 1 });
      await W(1500);
    }
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    audio.bgm('boss');
    const bn = banner('花冠の獅子王', 'ヴェルダリオン', 2.4);
    if (!skip.on) await W(2400); else await wait(300);
    window.removeEventListener('pointerdown', onTap);
    document.body.classList.remove('letterbox');
    void bn;
    this.cineUpdate = null; this.cinema = false;
    this.setBossRunes(1);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  setBossRunes(v) {
    if (!this.boss) return;
    for (const m of this.boss.actor.model.mats) m.userData.u.uRim.value = 0.32 + v * 0.25;
  }

  async startBossBattle() {
    const A = this.boss.actor;
    A.lockT = 0;
    this.bossCol.on = false;
    const b = new Battle(this, { kind: 'boss', center: this.plazaC.clone(), radius: 12.5, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    // 相棒を広場の入口側に
    const e = this.pts.plazaEntry;
    this.partner.setPos((e[0] + A.pos.x) / 2, (e[2] + A.pos.z) / 2, this);
    await b.start();
    this.hud.hint('白い箱の中で<b>灯</b>を動かして、獅子王の攻撃をよけよう！', 4);
  }

  onBossPhase2(f) {
    for (const m of f.actor.model.mats) { m.userData.u.uTint.value.set('#fff0f4'); m.userData.u.uRim.value = 0.7; m.userData.u.uRimColor.value.set('#ffd0e0'); }
  }
  onBossRune(f, on) {
    if (on) {
      const geo = new THREE.OctahedronGeometry(0.45, 0);
      const mat = new THREE.MeshBasicMaterial({ color: 0x9dff7a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
      this.rune = new THREE.Mesh(geo, mat);
      this.scene.add(this.rune);
      this.runeMark = this.fx.mark(() => this.rune && this.rune.position, 'ルーンを攻撃！', 'weak');
    } else {
      if (this.rune) { this.scene.remove(this.rune); this.rune.geometry.dispose(); this.rune.material.dispose(); this.rune = null; }
      if (this.runeMark) { this.runeMark.remove(); this.runeMark = null; }
    }
  }

  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onBossRune(f, false);
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.7 });
    await wait(900);
    bigWord('花冠の獅子王が膝をついた！');
    const firstWin = !S.flags.bossDefeated;
    S.flags.bossDefeated = true; S.flags.world2Gate = true;
    battle.giveRewards();
    save();
    await wait(1800);
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk(['大樹がざわめき、遠くで何かがほどける音がした。', '──街の世界2のワープ装置の封印がとけた！ 北東のワープ装置2から、世界2「ヴァルカ火山」へ行ける！']);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '弱った獅子王が、じっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.bossCaught = true; res.mon.appearance.scale = 0.62; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['ヴェルダリオンは身をひるがえし、大樹の奥へと去っていった……。', '（また広場に来れば、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0xf6c9d6, count: 40, radius: 2 });
      A.removeFrom(this.scene);
      this.actors = this.actors.filter((x) => x !== A);
      this.boss = null;
    } else {
      this.boss = null;
    }
    battle.over = false;
    battle.end('boss');
  }

  onBossBattleEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.hud.setMode('explore');
    audio.bgm(this.fieldBgm());
    if (res === 'flee' && this.boss) {
      // 逃げたらまた眠る
      const A = this.boss.actor;
      A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
      A.model.play('sleep', { fade: 0.3, force: true }); A.lockT = 1e9;
      this.bossCol.on = true; this.bossState = 'sleep';
      this.bossZz = this.fx.mark(() => A.headPos(), 'Zz', 'zz');
      const e = this.pts.plazaEntry;
      this.player.setPos(e[0], e[2], this);
      this.partner && this.partner.setPos(e[0] + 1, e[2], this);
    }
    if (res === 'lose') {
      if (this.boss) { const A = this.boss.actor; A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true); A.model.play('sleep', { force: true }); A.lockT = 1e9; this.bossState = 'sleep'; this.bossCol.on = true; this.onBossRune(null, false); }
      else this.bossState = 'none';
      this.onBossDefeat(b.origActive);
    }
    this.refreshPartnerHud();
    refreshQuest(this);
    this.setGoal(null);
  }

  // ---------------------------------------------------------------- 天気のヒント
  weatherHint(w) {
    const msgs = { rain: '雨が降ってきた。コケダンゴやセセラが元気になる天気だ。', fog: '霧が出てきた。霧の夜には、ふしぎな灯りが見えるという…', wind: '風が強くなってきた。ソヨミミや、尾根のカザキリが現れるかも。', sunny: '晴れてきた！' };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4);
  }

  // ---------------------------------------------------------------- ミニマップ
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#5e8e46' });
    this.makeMinimap((g, P, s, hasTop) => {
      if (hasTop) {
        // 真上からの景色に、ワープ台とキャンプの印だけ重ねる
        g.lineWidth = 0.9 * s;
        g.strokeStyle = '#9cff8a'; g.beginPath(); g.arc(...P(L.points.warp[0], L.points.warp[2]), 3.4 * s, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = '#ffb84a'; g.beginPath(); g.arc(...P(L.points.camp[0], L.points.camp[2]), 3.4 * s, 0, Math.PI * 2); g.stroke();
        return;
      }
      g.fillStyle = '#86b860'; g.fillRect(0, 0, 512, 512);
      g.fillStyle = '#5e8e46';
      for (const z of L.zones.forest) { g.beginPath(); g.arc(...P(z[0], z[1]), z[2] * s * 1.3, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#bcd77a'; for (const z of L.zones.flower) { g.beginPath(); g.arc(...P(z[0], z[1]), z[2] * s, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#a7b48a'; for (const z of L.zones.ridge) { g.beginPath(); g.arc(...P(z[0], z[1]), z[2] * s * 1.2, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = '#d9c49a'; g.lineWidth = 4 * s; g.lineJoin = 'round'; g.beginPath();
      L.route.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.strokeStyle = '#5fb4e0'; g.lineWidth = 6 * s; g.beginPath();
      L.stream.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.fillStyle = '#5fb4e0'; g.beginPath(); g.arc(...P(L.pond.center[0], L.pond.center[1]), 8 * s, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#4a7a3e'; g.beginPath(); g.arc(...P(L.plaza.center[0], L.plaza.center[1]), 18 * s, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#a9c47a'; g.beginPath(); g.arc(...P(L.plaza.center[0], L.plaza.center[1]), 14 * s, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#9cff8a'; g.beginPath(); g.arc(...P(L.points.warp[0], L.points.warp[2]), 3 * s, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffb84a'; g.beginPath(); g.arc(...P(L.points.camp[0], L.points.camp[2]), 2.5 * s, 0, Math.PI * 2); g.fill();
      for (const r of this.rests) if (r.marker === 'waystone') { g.fillStyle = '#b9ae98'; g.beginPath(); g.arc(...P(r.pos[0], r.pos[2]), 2.2 * s, 0, Math.PI * 2); g.fill(); }
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: regs.includes(r.id) ? '#a8f5c8' : '#8a8a80', r: 2.6 }));
      for (const w of this.wilds) if (!w.gone && w.actor.dist(this.player) < 40) d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      return d;
    };
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    this.fieldTick(dt);   // 版7.6：世界1でも罠のボタンとボスの再挑戦（前は呼ばれていなかった）
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle) this.stillT += rdt; else this.stillT = 0;
    // 野生
    if (!this.battle && !this.cinema) {
      for (const wl of [...this.wilds]) {
        if (wl.gone) continue;
        this.updateWild(wl, dt);
        if (!wl.tutorial && wl.actor.dist(P) > 95) this.despawn(wl);
      }
      this.spawnT -= rdt;
      const maxW = DB.bal.wildMax;
      if (this.spawnT <= 0 && S.flags.tutorial !== 2) {
        this.spawnT = this.wilds.length < 6 ? 0.6 : 2.5;
        if (this.wilds.length < maxW) this.spawnWild();
      }
      this.checkRests();
      // 根の門・ボス
      if (!S.flags.rootGate && this.worldNo === 1 && this.beatenIn(1) >= DB.bal.rootGateSpecies) {
        const f = this.pts.rootgateFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 14) this.openRootGate();
      }
      if (this.boss && this.bossState === 'sleep' && S.flags.rootGate) {
        if (P.dist(this.boss.actor) < 11.5) this.bossIntro();
      }
    }
    if (this.rune && this.boss) { const c = this.boss.actor.centerPos(); this.rune.position.set(c.x, c.y + 0.4, c.z); this.rune.rotation.y += rdt * 2; }
    // 案内役（チュートリアル中のフィナ）
    if (this.guide && !this.battle) {
      const g = this.guide;
      const tx = P.pos.x - Math.sin(P.yaw) * 1.6 - Math.cos(P.yaw) * 1.2, tz = P.pos.z - Math.cos(P.yaw) * 1.6 + Math.sin(P.yaw) * 1.2;
      const d = Math.hypot(tx - g.pos.x, tz - g.pos.z);
      if (d > 0.7) g.move(tx - g.pos.x, tz - g.pos.z, Math.min(d > 4 ? g.runSpeed : g.walkSpeed, d / Math.max(dt, 1e-3)), dt, this); else g.speedNow = 0;
      if (S.flags.tutorialDone || S.flags.tutorial >= 4) { g.removeFrom(this.scene); this.actors = this.actors.filter((x) => x !== g); this.guide = null; }
    }
    // 水しぶき
    if (P.inWater && P.speedNow > 0.5 && Math.random() < 0.25) this.fx.burst(P.pos.clone().setY(P.inWater.level), { color: 0xcfefff, count: 2, speed: 1.2, up: 1.5, size: 0.18, life: 0.4 });
    // 昼夜の音楽
    const per = periodOf(S.world.hour);
    if (per !== this.lastPeriod) {
      this.lastPeriod = per;
      if (!this.battle && this.bossState !== 'battle') audio.bgm(this.fieldBgm());
      if (per === 'night' && !S.flags.hints.night) { S.flags.hints.night = true; this.hud.hint('夜になった。夜にしか現れない魔獣もいる…', 4); }
      if (per === 'night') for (const wl of this.wilds) if (wl.sp.behavior === 'timid_run' && wl.state === 'wander') this.sleepWild(wl);
    }
    this.sky.setTime(S.world.hour); this.sky.setWeather(S.world.weather);
    this.sky.update(dt, engine.time, this.player.pos);
    this.props.update(this.camera.position, this.player.pos);
    this.props.mats.glow.userData.u.uDim.value = 0.45 + this.sky.night * 0.75;
    if (this.waterU) { this.waterU.uT.value = engine.time; this.waterU.uNight.value = this.sky.night; }
    this.wind = this.sky.windK;
  }

  async exit() {
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); }
    if (this.bossZz) this.bossZz.remove();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
