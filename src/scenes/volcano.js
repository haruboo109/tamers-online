// 世界2「ヴァルカ火山」：灰の降る麓・黒曜の林・溶岩の川（飛び石）・温泉の谷・鍛冶跡の坑道・火口への登り道・火口の玉座
// 噴火（約3分ごと：地鳴り→火山弾→溶岩が満ちる→引くと近道）、温泉で回復、3つの炉の火種で火口の大扉が開く。
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { FieldScene } from './field.js';
import { Sky, periodOf } from '../world/sky.js';
import { setupStatic, PropField } from '../world/props.js';
import { Heightfield, Water } from '../world/terrain.js';
import { MonsterActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB, WORLDS, worldSpecies } from '../game/data.js';
import { S, partyMons, save, itemCount, addItem, restList, worldCleared, totalLanterns, activeMon, setActive, addTitle, bossBeaten } from '../game/state.js';
import { createMonster, healFull, curHp, maxHp } from '../game/monster.js';
import { refreshQuest, KANJI_NUM } from '../game/story.js';
import { bigWord, banner, flashScreen } from '../ui/hud.js';
import { clamp, rand, pick, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world2/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

const ERUPT_EVERY = 180;   // 噴火の間かく（秒）
const ERUPT_WARN = 6;      // 地鳴りから噴火まで
const ERUPT_BOMBS = 9;     // 火山弾が降る時間
const LAVA_HIGH = 30;      // 溶岩が満ちている時間
const SHORTCUT_T = 60;     // 近道の飛び石が出ている時間

export class VolcanoScene extends FieldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 2;
    this.W = WORLDS[2];
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 16;
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 50, fogFar: 170, palette: 'volcano', rain: false, leaves: false, ash: true, embers: true, fireflies: false });
    const [wg, pg2, pg1] = await Promise.all([loadGLB('assets/models/env/world2.glb'), loadGLB('assets/models/env/props2.glb'), loadGLB('assets/models/env/props.glb')]);
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.lavaMat = this.makeLavaMaterial();
    this.stonesA = []; this.stonesB = []; this.doorMeshes = []; this.socketMeshes = []; this.forgeGlows = []; this.camBlockers = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      if (n === 'w2_lava_nol') { o.material = this.lavaMat; this.lavaMesh = o; }
      else if (n === 'w2_craterlava_nol') { o.material = this.lavaMat; this.craterLava = o; }
      else if (n === 'w2_bosspool_nol') { o.material = this.lavaMat; this.bossPool = o; }
      else if (n === 'w2_spring_trans') { o.material = this.springMaterial(); this.springMesh = o; }
      if (n.startsWith('w2_stonesA')) this.stonesA.push(o);
      if (n.startsWith('w2_stonesB')) this.stonesB.push(o);
      if (n.startsWith('w2_door') && !n.startsWith('w2_doorframe')) this.doorMeshes.push(o);
      if (/^w2_socket\d_glow/.test(n)) this.socketMeshes[+n[9] - 1] = o;
      if (/^w2_forge\d_glow/.test(n)) this.forgeGlows[+n[8] - 1] = o;
      if (['w2_rim', 'w2_doorframe', 'w2_door', 'w2_mine'].includes(n)) this.camBlockers.push(o);
    });
    this.ground = new Heightfield(L);
    this.water = new Water({ pools: L.pools });
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.ground.height(r.pos[0], r.pos[2]) }));
    const both = { scene: { traverse: (fn) => { pg2.scene.traverse(fn); pg1.scene.traverse(fn); } } };
    this.props = new PropField(both, L.instances, { chunk: 26, nearSmall: 46, far: 165, outlineDist: 60 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    this.pts = L.points;
    const P = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P(L.points.warp);
    this.bossPos = P(L.points.boss);
    this.lava = L.lava;
    this.crossings = L.crossings;
    // 溶岩・飛び石・噴火
    this.lavaRise = 0; this.lavaTarget = 0;
    this.stoneA = 0; this.stoneB = -1.8; this.shortcutT = 0;
    this.erupt = { phase: 'calm', t: S.world.eruptT ?? 80, k: 0, bombT: 0 };
    this.bombs = [];
    this.bombGeo = new THREE.IcosahedronGeometry(0.6, 0);
    this.bombMat = new THREE.MeshBasicMaterial({ color: 0xff7a2b });
    // 大扉・炉
    this.doorLine = [];
    if (!S.flags.w2door) this.doorLine = this.colliders.addLine(L.doorLine[0], L.doorLine[1], 0.7, 'door');
    this.setDoorOpen(!!S.flags.w2door);
    S.flags.w2forges ||= [0, 0, 0];
    this.forgeGlows.forEach((g, i) => { if (g) g.visible = !S.flags.w2forges[i]; });
    // 出る場所（休み場から始めることもできる）
    let sp = L.points.spawn, rot = L.points.spawnRot;
    const startRest = params.from === 'rest' && this.rests.find((r) => r.id === params.rest);
    if (startRest) { sp = startRest.spawn; rot = startRest.rot || 0; }
    this.player.setPos(sp[0], sp[2], this);
    this.player.face(rot, true);
    this.placePartner();
    this.rig.yaw = rot + Math.PI; this.rig.snap(this.player.pos);
    // 野生の魔獣
    this.wilds = [];
    this.spawnT = 0.5;
    this.wary = new Map();
    this.stillT = 0;
    this.springT = 0; this.digT = 30; this.ambT = 0; this.touchT = 0;
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    audio.bgm(this.fieldBgm());
    this.onWeather = (w) => this.weatherHint(w);
    this.bossState = 'none';
    this.spawnBoss();   // 版7.6：捕まえたあとも、また出てくる（再挑戦できる）
    refreshQuest(this);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0xffb86a, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xa8f5c8, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => this.areaBanner(), 900);
    if (!S.flags.w2intro) setTimeout(() => this.introTalk(), 2600);
  }

  areaBanner() { banner('世界2', 'ヴァルカ火山', 2.6); }
  fieldBgm() { return periodOf(S.world.hour) === 'night' ? 'volcano_night' : 'volcano_day'; }

  async introTalk() {
    if (this.battle || this.cinema || S.flags.w2intro) return;
    S.flags.w2intro = true; save();
    await this.hud.talk([
      '熱い風が頬をなでる。足もとの灰が、雪のようにさらさらと舞った。',
      'ここは世界2「ヴァルカ火山」。北西の火口のてっぺんに、熔岩の鎧竜が眠っているという。',
      `火口の大扉を開けるには、世界2の魔獣を${this.W.doorSpecies || 5}種類倒して、坑道の3つの炉から火種を集めること。`,
      '溶岩の川は飛び石でしか渡れない。ときどき山が噴火するから、赤い円に気をつけよう。温泉につかると、魔獣たちが元気になる。',
    ]);
    this.setGoal(new THREE.Vector3(this.pts.forest[0], 0, this.pts.forest[2]), '黒曜の林');
  }

  hintOnce(k) { if (S.flags.hints['w2_' + k]) return false; S.flags.hints['w2_' + k] = true; return true; }

  // ---------------------------------------------------------------- 材質
  makeLavaMaterial() {
    const m = new THREE.ShaderMaterial({
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 }, uHot: { value: 1 } },
      vertexShader: [
        'varying vec2 vUv; varying vec3 vW;',
        '#include <fog_pars_vertex>',
        'void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;',
        '#include <fog_vertex>',
        '}'].join('\n'),
      fragmentShader: /* glsl */`uniform float uT, uHot; varying vec2 vUv; varying vec3 vW;
        #include <fog_pars_fragment>
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        void main(){
          vec2 p = vec2(vUv.x * 3.0, vUv.y * 1.3 - uT * 0.16);
          float a = n(p * 2.0) * 0.6 + n(p * 5.0 + vec2(uT * 0.08, 0.0)) * 0.4;
          float crust = smoothstep(0.56, 0.78, a);
          float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
          vec3 hot = mix(vec3(1.0, 0.3, 0.05), vec3(1.0, 0.8, 0.32), n(p * 3.0 + uT * 0.05));
          vec3 c = mix(hot * (1.1 * uHot), vec3(0.2, 0.06, 0.05), crust * 0.85);
          c = mix(vec3(0.28, 0.07, 0.04), c, 0.4 + 0.6 * edge);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    return m;
  }
  springMaterial() {
    const m = this.waterMaterial();
    m.uniforms.uDeep.value.set('#3aa0b0'); m.uniforms.uShal.value.set('#b0ece4');
    return m;
  }

  // ---------------------------------------------------------------- 地面・溶岩・当たり
  groundAt(x, z) {
    let y = this.ground ? this.ground.height(x, z) : 0;
    const c = this.inCrossing(x, z);
    if (c) y = Math.max(y, c.top + c.off);
    return y;
  }
  /** 飛び石の上か（沈んでいる飛び石は渡れない） */
  inCrossing(x, z, pad = 0) {
    if (!this.crossings) return null;
    for (const k of ['A', 'B']) {
      const C = this.crossings[k];
      if (!C) continue;
      const off = k === 'A' ? this.stoneA : this.stoneB;
      if (off < -0.6) continue;
      const ax = C.a[0], az = C.a[1], vx = C.b[0] - ax, vz = C.b[1] - az, L2 = vx * vx + vz * vz;
      const t = clamp(((x - ax) * vx + (z - az) * vz) / L2, 0, 1);
      if (Math.hypot(x - (ax + vx * t), z - (az + vz * t)) < C.halfW + pad) return { top: C.top, off, key: k };
    }
    return null;
  }
  /** 溶岩の川にいちばん近い点 */
  lavaDist(x, z) {
    const Lv = this.lava;
    let best = { d: 1e9, px: x, pz: z, level: 0, tx: 1, tz: 0 };
    for (let i = 0; i < Lv.length - 1; i++) {
      const a = Lv[i], b = Lv[i + 1];
      const vx = b[0] - a[0], vz = b[1] - a[1], L2 = vx * vx + vz * vz;
      const t = clamp(((x - a[0]) * vx + (z - a[1]) * vz) / L2, 0, 1);
      const px = a[0] + vx * t, pz = a[1] + vz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) { const l = Math.sqrt(L2) || 1; best = { d, px, pz, level: a[2] + (b[2] - a[2]) * t, tx: vx / l, tz: vz / l }; }
    }
    return best;
  }
  inDoorPath(x, z) {
    const C = this.L.crater, a = C.doorAng;
    const dx = x - C.center[0], dz = z - C.center[1];
    const along = dx * Math.cos(a) + dz * Math.sin(a);
    const lat = Math.abs(-dx * Math.sin(a) + dz * Math.cos(a));
    return along > 8 && lat < 3.3;
  }
  extraCollide(p, r, who) {
    if (who && who.lavaSwimmer) {
      const q = this.lavaDist(p.x, p.z), lim = this.L.lavaHalf * 0.72;
      if (q.d > lim) { const k = lim / q.d; p.x = q.px + (p.x - q.px) * k; p.z = q.pz + (p.z - q.pz) * k; }
      return;
    }
    // 溶岩の川（飛び石の上だけ通れる）
    const half = this.L.lavaHalf + this.lavaRise;
    const q = this.lavaDist(p.x, p.z);
    if (q.d < half + r && !this.inCrossing(p.x, p.z, 0.25)) {
      const d = Math.max(q.d, 0.001);
      p.x = q.px + (p.x - q.px) / d * (half + r); p.z = q.pz + (p.z - q.pz) / d * (half + r);
      if (who === this.player) this.lavaTouch();
    }
    // 火口の中の溝（大扉からの道はとおれる）
    const C = this.L.crater;
    const dc = Math.hypot(p.x - C.center[0], p.z - C.center[1]);
    if (dc < C.r - 1 && dc > 12.6 - r && !this.inDoorPath(p.x, p.z)) {
      const k = (12.6 - r) / dc; p.x = C.center[0] + (p.x - C.center[0]) * k; p.z = C.center[1] + (p.z - C.center[1]) * k;
    }
  }
  lavaTouch() {
    if (engine.time - this.touchT < 4) return;
    this.touchT = engine.time;
    this.hud.hint(this.erupt.phase === 'high' ? '溶岩が満ちて飛び石が沈んでいる。<b>しばらく待とう</b>' : 'あつい！ 溶岩には入れない。<b>飛び石</b>をわたろう', 2.6);
  }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.2, label: '街へ', action: () => this.useWarp() });
    for (const r of this.rests) this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    p.forges.forEach((f, i) => this.addInteract({ x: f[0], z: f[2], r: 2.6, label: '火種をとる', show: () => !S.flags.w2forges[i], action: () => this.takeEmber(i) }));
    this.addInteract({ x: p.doorFront[0], z: p.doorFront[2], r: 3.8, label: '調べる', show: () => !S.flags.w2door, action: () => this.checkDoor(true) });
    this.addInteract({ x: p.tunnel[0], z: p.tunnel[2], r: 3.2, label: '調べる', action: () => this.lookTunnel() });
  }

  async lookTunnel() {
    if (bossBeaten(2)) await this.hud.talk(['坑道の奥から、ふいごの音がかすかに聞こえる……。', '街の掲示板に、坑道の奥の「たたら場」のうわさが張り出されている。（マルチボス）']);
    else await this.hud.talk(['崩れた坑道の入口。奥は暗く、熱い風が吹き出している。', 'まだ奥へは進めない。火口の主が目をさましているかぎり……。']);
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  mapTitle() { return `世界2　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w2:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#ffb86a', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。灰の降る麓。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = r.always || regs.includes(r.id);
      out.push({ key: 'w2:' + r.id, name: ok ? r.name : '？？？（休み場）', short: ok ? r.name : '？', icon: '♨', color: '#8FD8E0', x: r.spawn[0], z: r.spawn[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? '温泉の灯籠。休むと魔獣たちが元気になり、時間が進む。' : '' });
    }
    const f = L.points.doorFront, g = L.points.door;
    out.push({ key: 'w2:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#E87A2E', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.w2door, lockText: '火口の大扉が開くと来られる', desc: '火口の大扉の前。この先の玉座で、熔岩の鎧竜が眠っている。' });
    return out;
  }
  canReturnTown() { return !this.battle; }
  returnLabel() { return '街のワープ装置2の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 2, fadeColor: 'white' }); }
  async useWarp() {
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0xffb86a, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xffd8a0, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', gate: 2, fadeColor: 'white' }), 700);
  }

  // ---------------------------------------------------------------- 炉の火種と大扉
  w2Caught() { return this.beatenIn(2); }   // 倒した種類（捕まえた種もふくむ）
  embersN() { return (S.flags.w2forges || []).filter(Boolean).length; }
  doorReady() { return this.w2Caught() >= (this.W.doorSpecies || 5) && this.embersN() >= 3; }

  takeEmber(i) {
    const F = (S.flags.w2forges ||= [0, 0, 0]);
    if (F[i]) return;
    F[i] = 1;
    addItem('forge_ember', 1);
    const f = this.pts.forges[i];
    const pos = new THREE.Vector3(f[0], f[1] + 1, f[2]);
    audio.sfx('unlock');
    this.fx.burst(pos, { color: 0xffb24a, color2: 0xff6a2b, count: 30, speed: 4, up: 3, size: 0.4, life: 0.8 });
    this.fx.suck(pos, this.player.centerPos ? this.player.centerPos() : this.player.pos.clone().setY(this.player.pos.y + 1), { color: 0xffb24a, count: 24 });
    if (this.forgeGlows[i]) this.forgeGlows[i].visible = false;
    const n = this.embersN();
    this.hud.hint(`炉の火種を手に入れた！（${n}/3）` + (n >= 3 ? ' 火口の<b>大扉</b>へ持っていこう' : ''), 4);
    save();
    refreshQuest(this);
    if (n >= 3 && this.doorReady()) this.setGoal(new THREE.Vector3(this.pts.doorFront[0], 0, this.pts.doorFront[2]), '火口の大扉');
  }

  checkDoor(byTalk = false) {
    if (S.flags.w2door) return;
    if (this.doorReady()) { this.openDoor(); return; }
    if (byTalk) this.hud.talk(['黒い石の大扉。三つのくぼみが、火を待つように冷たく口を開けている。',
      `「${KANJI_NUM[this.W.doorSpecies || 5]}の火の魂と、三つの炉の火をそろえし者に、扉は開かれん」……倒した世界2の魔獣 ${this.w2Caught()}/${this.W.doorSpecies || 5}、炉の火種 ${this.embersN()}/3`]);
  }

  async openDoor() {
    if (S.flags.w2door || this.opening) return;
    this.opening = true;
    S.flags.w2door = true; save();
    this.cinema = true; this.hud.setMode('cinema');
    const d = this.pts.door, f = this.pts.doorFront;
    const c = new THREE.Vector3(d[0], d[1], d[2]);
    this.cineUpdate = () => {
      this.camera.position.set(f[0] + (f[0] - d[0]) * 2.2, f[1] + 3.2, f[2] + (f[2] - d[2]) * 2.2);
      this.camera.lookAt(c.x, c.y + 3.5, c.z);
    };
    await wait(700);
    for (let i = 0; i < 3; i++) {
      const s = this.pts.sockets[i];
      if (this.socketMeshes[i]) this.socketMeshes[i].visible = true;
      audio.sfx('seal');
      this.fx.burst(new THREE.Vector3(s[0], s[1], s[2]), { color: 0xffb24a, color2: 0xffffff, count: 22, speed: 3, up: 1.5, size: 0.35, life: 0.6 });
      await wait(550);
    }
    audio.sfx('unlock');
    flashScreen();
    audio.sfx('rumble'); engine.shake(0.3, 2.0);
    const t0 = performance.now();
    await new Promise((res) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 2000);
        for (const m of [...this.doorMeshes, ...this.socketMeshes]) if (m) m.position.y = -6.8 * k * k;
        if (Math.random() < 0.5) this.fx.burst(new THREE.Vector3(d[0] + rand(-2.5, 2.5), d[1], d[2] + rand(-2.5, 2.5)), { color: 0x8a7a70, count: 3, speed: 2, up: 1.5, size: 0.6, life: 0.8 });
        if (k < 1) requestAnimationFrame(step); else res();
      };
      step();
    });
    for (const col of this.doorLine) col.on = false;
    this.setDoorOpen(true);
    bigWord('火口の大扉が開いた！');
    await wait(1600);
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore'); this.opening = false;
    refreshQuest(this);
    this.setGoal(this.bossPos.clone(), '火口の玉座');
  }
  setDoorOpen(open) {
    for (const m of this.doorMeshes) { m.position.y = open ? -6.8 : 0; m.visible = !open; }
    this.socketMeshes.forEach((m) => { if (m) { m.visible = open; m.position.y = open ? -6.8 : 0; } });
    if (open) this.socketMeshes.forEach((m) => m && (m.visible = false));
  }

  // ---------------------------------------------------------------- 野生の出現と動き
  noSpawnAt(x, z, id) {
    const s = DB.species[id];
    const q = this.lavaDist(x, z), half = this.L.lavaHalf;
    if (s.behavior === 'lava_diver') return q.d > half * 0.7;
    if (q.d < half + 1.8) return true;
    const C = this.L.crater;
    if (Math.hypot(x - C.center[0], z - C.center[1]) < C.r + 3) return true;
    if (s.behavior === 'bather') return !this.water.at(x, z, this.ground.ground(x, z));
    return false;
  }
  spawnMult(s) {
    const E = this.erupt;
    return (E.phase === 'bombs' || E.phase === 'high') && s.spawn?.erupt ? s.spawn.erupt : 1;
  }
  onWildSpawn(wl) {
    const a = wl.actor, b = wl.sp.behavior;
    if (b === 'mimic') { wl.state = 'still'; if (a.model.has('curl')) a.model.play('curl', { loop: true, fade: 0 }); a.lockT = 1e9; }
    else if (b === 'burrower') { this.digUnder(wl, true); }
    else if (b === 'lava_diver') { a.lavaSwimmer = true; a.yOffset = -0.32; wl.hidden = true; wl.state = 'swim'; wl.dir = Math.random() < 0.5 ? 1 : -1; wl.t = rand(5, 9); }
    else if (b === 'bather') {
      let best = null, bd = 1e9;
      for (const P of this.L.pools) { const d = Math.hypot(a.pos.x - P.center[0], a.pos.z - P.center[1]); if (d < bd) { bd = d; best = P; } }
      wl.pool = best;
    }
  }
  digUnder(wl, instant = false) {
    const a = wl.actor;
    wl.state = 'under'; wl.hidden = true; a.obj.visible = false; a.visible = false;
    wl.t = rand(5, 9); wl.ang = Math.random() * 6.28;
    if (!instant) this.fx.burst(a.pos, { color: 0x8a6a40, color2: 0xc9a46a, count: 12, speed: 2.5, up: 2.5, size: 0.4, life: 0.5 });
  }
  sparkTrail(a) { if (Math.random() < 0.6) this.fx.burst(a.pos.clone().setY(a.pos.y + 0.1), { color: 0xffc94a, color2: 0xff6a2b, count: 2, speed: 0.6, up: 0.8, size: 0.25, life: 0.6, gravity: 1 }); }

  wildBehavior(wl, dt, { d, running }) {
    const a = wl.actor, s = wl.sp, P = this.player;
    switch (s.behavior) {
      case 'bather': {
        const pool = wl.pool;
        if (running && d < 8 && wl.state !== 'flee') {
          wl.state = 'flee'; wl.t = 2.5; this.alertMark(wl); audio.sfx('splash');
          if (this.hintOnce('bather')) this.hud.hint('ユゲザルは<b>走って近づくと</b>逃げてしまう。そっと歩こう', 4);
          return false;
        }
        if (wl.state === 'flee') return false;
        if (pool && (!wl.target || wl.t <= 0)) {
          wl.t = rand(3, 6);
          const an = Math.random() * 6.28, r = Math.random() * pool.r * 0.6;
          wl.target = new THREE.Vector3(pool.center[0] + Math.cos(an) * r, 0, pool.center[1] + Math.sin(an) * r);
          if (Math.random() < 0.4 && a.lockT <= 0) a.once('idle2');
        }
        if (P.inWater && P.inWater.pool === pool && d > 2.2 && d < 12) {
          a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 0.5, dt, this);
          if (this.hintOnce('bathe')) this.hud.hint('いっしょにお湯につかったら、ユゲザルが寄ってきた！', 3.5);
        } else if (wl.target) {
          const dx = wl.target.x - a.pos.x, dz = wl.target.z - a.pos.z;
          if (Math.hypot(dx, dz) > 0.4) a.move(dx, dz, a.walkSpeed * 0.4, dt, this); else wl.target = null;
        }
        if (Math.random() < dt * 0.8) this.fx.rise(a.pos, { color: 0xffffff, count: 1, radius: 0.5, size: 0.7, life: 1.6, speed: 0.7 });
        return true;
      }
      case 'spark_run': {
        if (running && d < 11 && wl.state !== 'flee') { wl.state = 'flee'; wl.t = 3; this.alertMark(wl); if (this.hintOnce('spark')) this.hud.hint('ヒバナギツネは足音にびんかん。<b>歩いて</b>近づこう', 3.5); return false; }
        this.sparkTrail(a);
        if (wl.state === 'flee') return false;
        wl.ang = (wl.ang ?? Math.random() * 6.28) + dt * 1.1;
        const tx = wl.home.x + Math.cos(wl.ang) * 5, tz = wl.home.z + Math.sin(wl.ang) * 5;
        if (P.speedNow < 0.1 && d < 7) { a.speedNow = 0; a.faceTo(P.pos.x, P.pos.z); return true; }   // じっとしていると、ふしぎそうにこちらを見る
        a.move(tx - a.pos.x, tz - a.pos.z, a.runSpeed * 0.7, dt, this);
        return true;
      }
      case 'cliff_jump': {
        if (wl.state !== 'flee' && d < 12) {
          const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
          if (Math.abs(angleDiff(a.yaw, toP)) < 1.0 && d < (running ? 14 : 9)) {
            wl.state = 'flee'; wl.t = 3.5; this.alertMark(wl); if (a.lockT <= 0) a.once('skill', { speed: 1.1 });
            if (this.hintOnce('cliff')) this.hud.hint('ガケヤギは<b>目が合うと</b>跳んで逃げる。後ろから近づこう', 4);
          }
        }
        if (wl.state === 'wander' && Math.random() < dt * 0.25) a.face(a.yaw + rand(-2.5, 2.5));
        return false;
      }
      case 'mimic': {
        if (wl.state !== 'still') return false;
        if (d < 3.4 && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 5)) {
          a.lockT = 0; this.alertMark(wl);
          this.startBattle([wl], { surprise: '岩の柱が動き出した！ <b>ハシライワ</b>だ！' });
        } else if (d < 10 && this.hintOnce('mimic')) this.hud.hint('あの岩の柱……光る目のようなすじがある。そっと近づいてみよう', 3.5);
        return true;
      }
      case 'burrower': {
        if (wl.state === 'under') {
          wl.ang += dt * 0.6;
          const tx = P.pos.x + Math.cos(wl.ang) * 7, tz = P.pos.z + Math.sin(wl.ang) * 7;
          if (d < 30) a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed * 1.2, dt, this);
          if (Math.random() < 0.4 && d < 40) this.fx.burst(a.pos, { color: 0x8a6a40, count: 1, speed: 0.8, up: 1, size: 0.3, life: 0.4 });
          if (wl.t <= 0) {
            wl.state = 'wander'; wl.hidden = false; a.obj.visible = true; a.visible = true; a.once('skill', { speed: 1.1 });
            wl.t = rand(7, 11); wl.home.copy(a.pos); wl.target = null;
            this.fx.burst(a.pos, { color: 0x8a6a40, color2: 0xc9a46a, count: 14, speed: 3, up: 3, size: 0.4, life: 0.6 }); audio.sfx('stomp', { pitch: 1.3 });
            if (d < 20 && this.hintOnce('burrow')) this.hud.hint('地面からツルモグが顔を出した！ <b>もぐる前に</b>近づこう', 3.5);
          }
          return true;
        }
        if (wl.state === 'diving') { if (wl.t <= 0) this.digUnder(wl); return true; }
        if ((wl.state === 'wander' && wl.t <= 0 && d > 3) || (running && d < 7 && wl.state === 'wander')) { wl.state = 'diving'; a.once(a.model.has('dig') ? 'dig' : 'down'); wl.t = 0.8; return true; }
        return false;
      }
      case 'lava_diver': {
        if (wl.state === 'swim') {
          const q = this.lavaDist(a.pos.x, a.pos.z);
          if (wl.t <= 0) { wl.t = rand(5, 9); if (Math.random() < 0.4) wl.dir = -wl.dir; }
          const cx = (q.px - a.pos.x) * 0.3, cz = (q.pz - a.pos.z) * 0.3;
          a.move(q.tx * wl.dir + cx, q.tz * wl.dir + cz, a.walkSpeed * 0.55, dt, this);
          a.yOffset = -0.32 + Math.sin(engine.time * 2 + a.pos.x) * 0.06 + this.lavaRise * 0.8;
          if (Math.random() < dt * (this.lavaRise > 0.3 ? 0.5 : 0.12) && a.lockT <= 0 && d < 60) {
            a.once('leap'); audio.sfx('fire', { pitch: 1.2 });
            this.fx.burst(a.pos.clone().setY(q.level + this.lavaRise * 0.8), { color: 0xff7a2b, color2: 0xffd27a, count: 10, speed: 2.5, up: 3, size: 0.35, life: 0.6 });
          }
          if (Math.random() < dt * 0.3) this.fx.burst(a.pos.clone().setY(q.level + this.lavaRise * 0.8 + 0.1), { color: 0xff7a2b, count: 1, speed: 0.4, up: 1, size: 0.3, life: 0.5 });
          const m = activeMon();
          const water = m && DB.species[m.species].element === 'water';
          if (d < 9 && (water || this.stillT > 1.6)) this.diverAshore(wl, water);
          return true;
        }
        if (wl.state === 'ashore') {
          a.faceTo(P.pos.x, P.pos.z);
          if (wl.t <= 0 && d > 5) this.diverBack(wl);
          return true;
        }
        this.diverBack(wl);
        return true;
      }
      case 'moth': {
        if (s.id !== 'susumori') return false;
        a.yOffset = 0.3 + Math.sin(engine.time * 2.2 + a.pos.x) * 0.2;
        if (running && d < 9 && wl.state !== 'flee') { wl.state = 'flee'; wl.t = 3; this.alertMark(wl); if (this.hintOnce('susu')) this.hud.hint('ススモリは<b>走ってくる灯り</b>がきらい。そっと近づこう', 3.5); return false; }
        if (itemCount('glassball') > 0 && d < 15 && d > 2.2 && wl.state !== 'flee') {
          a.move(P.pos.x - a.pos.x, P.pos.z - a.pos.z, a.walkSpeed * 0.7, dt, this);
          if (this.hintOnce('susuball')) this.hud.hint('ガラス玉の光に、ススモリが寄ってきた！', 3);
          return true;
        }
        return false;
      }
      default: return false;
    }
  }
  diverAshore(wl, water) {
    const a = wl.actor, P = this.player;
    const q = this.lavaDist(a.pos.x, a.pos.z);
    const dx = P.pos.x - q.px, dz = P.pos.z - q.pz, l = Math.hypot(dx, dz) || 1;
    const half = this.L.lavaHalf + this.lavaRise;
    this.fx.burst(a.pos.clone().setY(q.level), { color: 0xff7a2b, color2: 0xffd27a, count: 16, speed: 3, up: 3, size: 0.4, life: 0.6 });
    audio.sfx('fire');
    a.lavaSwimmer = false;
    a.setPos(q.px + dx / l * (half + 1.2), q.pz + dz / l * (half + 1.2), this);
    a.yOffset = 0; wl.hidden = false; wl.state = 'ashore'; wl.t = 10;
    if (a.lockT <= 0) a.once('idle2');
    if (this.hintOnce('diver')) this.hud.hint(water ? '水の魔獣の気配で溶岩が冷えた！ <b>マグナギが岸に上がってきた</b>' : 'じっと待っていたら、<b>マグナギが岸に上がってきた</b>！', 4);
  }
  diverBack(wl) {
    const a = wl.actor;
    const q = this.lavaDist(a.pos.x, a.pos.z);
    a.lavaSwimmer = true; a.setPos(q.px, q.pz, this);
    a.yOffset = -0.32; wl.hidden = true; wl.state = 'swim'; wl.t = rand(5, 9);
    this.fx.burst(a.pos.clone().setY(q.level), { color: 0xff7a2b, count: 10, speed: 2, up: 2.5, size: 0.35, life: 0.5 });
  }

  // ---------------------------------------------------------------- 戦闘まわり
  /** 世界2の熱気：火の技が強く、氷の技が弱い */
  elemBoost(elem) {
    const heat = (S.world.weather === 'sunny' || S.world.weather === 'wind') && periodOf(S.world.hour) !== 'night';
    if (!heat) return 1;
    return elem === 'fire' ? 1.1 : elem === 'ice' ? 0.9 : 1;
  }
  nearSpring(pos) { return this.L.pools.some((P) => Math.hypot(pos.x - P.center[0], pos.z - P.center[1]) < P.r + 3.5); }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { wl.gone = true; this.wilds = this.wilds.filter((x) => x !== wl); this.actors = this.actors.filter((a) => a !== wl.actor); }
    refreshQuest(this);
    if (!S.flags.w2clear && worldCleared(2)) {
      S.flags.w2clear = true;
      addItem('lantern_w2', 5);
      addTitle('溶岩を渡る者');
      save();
      setTimeout(() => this.hud.hint('ヴァルカ火山の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>熔岩ランタン</b>を5つもらった（称号「溶岩を渡る者」）', 6), 3200);
    }
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    const need = this.W.doorSpecies || 5;
    if (this.w2Caught() >= need && !S.flags.hints.w2gate) {
      S.flags.hints.w2gate = true;
      setTimeout(() => this.hud.hint(this.embersN() >= 3 ? `${need}種類そろった！ <b>火口の大扉</b>が開くはず…` : `世界2の魔獣を${need}種類倒した！ あとは<b>坑道の炉の火種</b>（${this.embersN()}/3）`, 5), 2500);
    }
  }

  weatherHint(w) {
    const msgs = { sunny: '熱気がたちこめる。火の技が少し強くなる天気だ。', rain: '灰が降ってきた。ススモリが飛び回る天気だ。', fog: '灰の霧が出てきた。柱のふりをした魔獣がまぎれているかも…', wind: '熱い風が吹いている。崖の上にガケヤギの影が見える。' };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4);
  }

  // ---------------------------------------------------------------- 噴火・溶岩・温泉
  updateErupt(dt) {
    const E = this.erupt;
    if (!(this.bossState === 'intro' || this.bossState === 'battle')) E.t -= dt;
    switch (E.phase) {
      case 'calm':
        if (E.t <= 0) {
          E.phase = 'warn'; E.t = ERUPT_WARN;
          audio.sfx('rumble'); engine.shake(0.12, ERUPT_WARN);
          if (!this.battle && !this.cinema) this.hud.hint('地鳴りがする……！ <b>火口が噴火する！</b> 赤い円から離れよう', 4);
        }
        break;
      case 'warn':
        if (E.t <= 0) {
          E.phase = 'bombs'; E.t = ERUPT_BOMBS; E.bombT = 0.4;
          audio.sfx('boom'); engine.shake(0.4, 1.2); this.lavaTarget = 1;
          if (!this.battle && !this.cinema) this.hud.toast('噴火だ！', 1.4);
        }
        break;
      case 'bombs':
        E.bombT -= dt;
        if (E.bombT <= 0) { E.bombT = rand(0.35, 0.8); this.dropBomb(); }
        if (E.t <= 0) { E.phase = 'high'; E.t = LAVA_HIGH; if (!this.battle && !this.cinema) this.hud.hint('溶岩が満ちてきた！ <b>飛び石が沈んで</b>しばらく渡れない', 4); }
        break;
      case 'high':
        if (E.t <= 0) {
          E.phase = 'calm'; E.t = ERUPT_EVERY; this.lavaTarget = 0; this.shortcutT = SHORTCUT_T;
          if (!this.battle && !this.cinema) this.hud.hint('溶岩が引いた！ 東の川に<b>近道の飛び石</b>が現れた（しばらくのあいだ）', 4.5);
        }
        break;
    }
    const want = E.phase === 'bombs' ? 1 : E.phase === 'warn' ? 0.35 : E.phase === 'high' ? 0.22 : 0;
    E.k += (want - E.k) * Math.min(1, dt * 0.8);
    this.sky.eruptK = E.k;
    this.lavaRise += (this.lavaTarget - this.lavaRise) * Math.min(1, dt * 0.5);
    if (this.shortcutT > 0) this.shortcutT -= dt;
    S.world.eruptT = E.phase === 'calm' ? E.t : 20;
  }

  /** 火山弾：赤い円の場所に空から落ちる（当たると相棒がやけど） */
  dropBomb() {
    if (this.battle || this.cinema || this.bossState === 'battle') return;
    const P = this.player.pos;
    const C = this.L.crater;
    if (Math.hypot(P.x - C.center[0], P.z - C.center[1]) < C.r) return;
    const near = Math.random() < 0.35;
    const a = Math.random() * 6.28, r = near ? rand(0, 3) : rand(5, 16);
    const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
    const y = this.groundAt(x, z);
    const dur = 1.5;
    this.fx.telegraph(new THREE.Vector3(x, y, z), { shape: 'circle', radius: 2.2, dur, color: 0xff4a3a });
    const m = new THREE.Mesh(this.bombGeo, this.bombMat);
    const from = new THREE.Vector3(x + rand(-8, 8), y + 26, z + rand(-8, 8));
    m.position.copy(from);
    this.scene.add(m);
    this.bombs.push({ m, from, to: new THREE.Vector3(x, y, z), t: 0, dur });
  }
  updateBombs(dt) {
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const B = this.bombs[i];
      B.t += dt;
      const k = Math.min(1, B.t / B.dur);
      B.m.position.lerpVectors(B.from, B.to, k * k);
      B.m.rotation.x += dt * 5; B.m.rotation.y += dt * 3;
      if (Math.random() < 0.7) this.fx.burst(B.m.position, { color: 0xff8a3d, color2: 0x554444, count: 1, speed: 0.3, up: 0.3, size: 0.5, life: 0.5, gravity: 1 });
      if (k >= 1) {
        this.scene.remove(B.m);
        this.bombs.splice(i, 1);
        const p = B.to;
        this.fx.burst(p.clone().setY(p.y + 0.3), { color: 0xff7a2b, color2: 0xffd27a, count: 22, speed: 6, up: 3, size: 0.45, life: 0.7, gravity: -5 });
        this.fx.ring(p, { color: 0xff7a2b, radius: 2.4, life: 0.4 });
        const dpl = Math.hypot(this.player.pos.x - p.x, this.player.pos.z - p.z);
        audio.sfx('boom', { pitch: 0.9 + Math.random() * 0.3 });
        if (dpl < 12) engine.shake(0.15 * (1 - dpl / 12), 0.25);
        if (dpl < 2.6 && !this.battle && !this.cinema) this.bombHit();
      }
    }
  }
  bombHit() {
    const m = activeMon();
    if (!m || curHp(m) <= 1) return;
    const mx = maxHp(m), dmg = Math.max(1, Math.round(mx * 0.07));
    m.hp = Math.max(1, curHp(m) - dmg);
    this.refreshPartnerHud();
    if (this.partner) { this.partner.model.flash(0xff8a3d, 0.9, 6); this.fx.number(this.partner.headPos(), String(dmg), 'resist'); }
    this.hud.hint('火山弾が当たった！ <b>やけど</b>で体力が減った（温泉で治そう）', 3);
  }

  updateLavaVisuals(dt) {
    if (this.lavaMesh) this.lavaMesh.position.y = this.lavaRise * 0.8;
    const wantA = this.erupt.phase === 'high' || this.lavaRise > 0.5 ? -1.5 : 0;
    const wantB = this.shortcutT > 0 && this.lavaRise < 0.4 ? 0 : -1.8;
    this.stoneA += (wantA - this.stoneA) * Math.min(1, dt * 1.2);
    this.stoneB += (wantB - this.stoneB) * Math.min(1, dt * 1.2);
    for (const m of this.stonesA) m.position.y = this.stoneA;
    for (const m of this.stonesB) { m.position.y = this.stoneB; m.visible = this.stoneB > -1.75; }
    if (this.craterRise) {
      const R = this.craterRise;
      R.t += dt;
      const k = Math.min(1, R.t / 3);
      const C = this.L.crater;
      if (this.craterLava) this.craterLava.position.y = k * (C.lavaHigh - C.lavaLow);
      if (R.b && !R.b.over) {
        R.b.radius = C.arenaR - 3.9 * k;
        if (R.b.fenceMesh) R.b.fenceMesh.scale.set(R.b.radius / C.arenaR, 1, R.b.radius / C.arenaR);
      }
    }
    if (this.poolSink) {
      this.poolSink.t += dt;
      if (this.bossPool) this.bossPool.position.y = -1.2 * Math.min(1, this.poolSink.t / 1.2);
      if (this.poolSink.t > 1.3 && this.bossPool) { this.bossPool.visible = false; this.poolSink = null; }
    }
  }
  resetCraterLava() {
    this.craterRise = null;
    if (this.craterLava) this.craterLava.position.y = 0;
  }

  /** 温泉：つかっているあいだ、パーティの魔獣が少しずつ回復する */
  updateSpring(rdt) {
    const w = this.player.inWater;
    if (!(w && w.pool)) { this.springT = 0; return; }
    this.springT += rdt;
    if (this.springT < 1) return;
    this.springT = 0;
    let any = false;
    for (const m of partyMons()) {
      const mx = maxHp(m), c = curHp(m);
      if (c >= mx) continue;
      const n = Math.min(mx, c + mx * 0.05);
      m.hp = n >= mx ? null : Math.round(n);
      any = true;
    }
    if (any) {
      this.refreshPartnerHud();
      if (this.partner) this.fx.rise(this.partner.pos, { color: 0xb6ff7a, count: 6, radius: 0.6 });
      if (this.hintOnce('spring')) this.hud.hint('ぽかぽか……。温泉につかっているあいだ、<b>魔獣たちが少しずつ元気になる</b>', 4);
    }
  }

  /** ツルモグが相棒だと、坑道のあたりで何かを掘り当てることがある */
  updateDigger(rdt) {
    const m = activeMon();
    if (!m || m.species !== 'tsurumogu' || !this.partner) return;
    const mine = this.pts.mine;
    if (Math.hypot(this.player.pos.x - mine[0], this.player.pos.z - mine[2]) > 30) return;
    this.digT -= rdt;
    if (this.digT > 0) return;
    this.digT = rand(35, 55);
    if (Math.random() > 0.4) return;
    const item = pick(['obsidian_shard', 'lava_orb', 'forge_ember', 'obsidian_shard']);
    addItem(item, 1);
    this.partner.once(this.partner.model.has('dig') ? 'dig' : 'eat');
    this.fx.burst(this.partner.pos, { color: 0x8a6a40, color2: 0xc9a46a, count: 14, speed: 3, up: 3, size: 0.4, life: 0.6 });
    audio.sfx('coin');
    this.hud.hint(`ツルモグが<b>${DB.items[item].name}</b>を掘り当てた！`, 3);
  }

  /** 湯気・噴気孔の煙・溶岩の火の粉 */
  updateAmbient(rdt) {
    this.ambT -= rdt;
    if (this.ambT > 0) return;
    this.ambT = 0.12;
    const P = this.player.pos;
    for (const Q of this.L.pools) {
      if (Math.hypot(P.x - Q.center[0], P.z - Q.center[1]) > 55 || Math.random() > 0.5) continue;
      const a = Math.random() * 6.28, r = Math.random() * Q.r;
      this.fx.rise(new THREE.Vector3(Q.center[0] + Math.cos(a) * r, Q.level, Q.center[1] + Math.sin(a) * r), { color: 0xe8e8e8, count: 1, radius: 0.3, size: 1.0, life: 2.4, speed: 0.6 });
    }
    const vs = this.L.vents;
    if (vs.length) {
      const v = vs[Math.floor(Math.random() * vs.length)];
      if (Math.hypot(P.x - v[0], P.z - v[1]) < 60) this.fx.rise(new THREE.Vector3(v[0], v[2], v[1]), { color: Math.random() < 0.5 ? 0xffa060 : 0xd0c8c0, count: 1, radius: 0.2, size: 0.8, life: 1.8, speed: 1.2 });
    }
    if (Math.random() < 0.6) {
      const a = Math.random() * 6.28, r = rand(6, 30);
      const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
      const q = this.lavaDist(x, z);
      if (q.d < 3) this.fx.burst(new THREE.Vector3(q.px, q.level + this.lavaRise * 0.8 + 0.1, q.pz), { color: 0xffb24a, color2: 0xff6a2b, count: 2, speed: 0.6, up: 1.6, size: 0.3, life: 0.8, gravity: 1.5 });
    }
  }

  // ---------------------------------------------------------------- ボス：熔岩の鎧竜カルデロス
  async spawnBoss() {
    const lv = this.W.bossLv || 18;
    const mon = createMonster('calderos', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.calderos.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.boss = { actor: a, mon };
    this.bossCol = this.colliders.addDyn(this.bossPos.x, this.bossPos.z, 3.0, 'boss');
    this.bossZz = this.fx.mark(() => a.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
    if (this.bossPool) { this.bossPool.visible = true; this.bossPool.position.y = 0; }
  }

  /** 火口の正面の位置（ボスの前方 dist m） */
  bossFront(dist, up = 0) {
    const A = this.boss.actor;
    return new THREE.Vector3(A.pos.x + Math.sin(A.yaw) * dist, A.pos.y + up, A.pos.z + Math.cos(A.yaw) * dist);
  }
  craterFx() {
    if (!this.boss) return;
    const A = this.boss.actor, s = Math.sin(A.yaw), c = Math.cos(A.yaw);
    for (const [fz, h] of [[0.12, 2.35], [-0.45, 2.34], [-0.98, 2.14]]) {
      const p = new THREE.Vector3(A.pos.x + s * fz, A.pos.y + h, A.pos.z + c * fz);
      this.fx.jet(p, new THREE.Vector3(0, 1, 0).add(new THREE.Vector3(rand(-0.2, 0.2), 0, rand(-0.2, 0.2))), { count: 10, speed: 7, spread: 0.6, size: 0.8, life: 0.9, gravity: -3 });
    }
  }

  async bossIntro() {
    if (this.bossState !== 'sleep') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。温泉で休んでから来よう', 3.5);
      const e = this.pts.doorFront;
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
    const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let t = 0, cut = 1;
    this.cineUpdate = (dt) => {
      t += dt;
      const cam = this.camera;
      if (cut === 1) {
        const k = Math.min(1, t / 2.6);
        cam.position.set(C.x + fwd.x * (13 - k * 4) + side.x * 3, C.y + 3.2 - k * 1.2, C.z + fwd.z * (13 - k * 4) + side.z * 3);
        cam.lookAt(C.x, C.y + 0.8, C.z);
        if (Math.random() < 0.25) this.fx.burst(new THREE.Vector3(C.x + rand(-4, 4), C.y + 0.9, C.z + rand(-4, 4)), { color: 0xff7a2b, color2: 0xffd27a, count: 4, speed: 1.2, up: 2, size: 0.35, life: 0.5 });
      } else if (cut === 2) {
        cam.position.set(C.x + fwd.x * 4.2 + side.x * 0.6, C.y + 2.3, C.z + fwd.z * 4.2 + side.z * 0.6);
        cam.lookAt(C.x + fwd.x * 1.2, C.y + 1.8, C.z + fwd.z * 1.2);
      } else if (cut === 3) {
        cam.position.set(C.x + fwd.x * 11 - side.x * 3, C.y + 1.4, C.z + fwd.z * 11 - side.z * 3);
        cam.lookAt(C.x, C.y + 2.6, C.z);
      } else {
        const a = A.yaw + t * 0.4;
        cam.position.set(C.x + Math.sin(a) * 13, C.y + 3.6, C.z + Math.cos(a) * 13);
        cam.lookAt(C.x, C.y + 1.8, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('rumble');
    await W(2600);
    if (!skip.on) {
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      A.model.play('wake', { loop: false, force: true });
      audio.sfx('seal');
      setTimeout(() => this.fx.burst(this.bossFront(1.1, 1.35), { color: 0xffd27a, color2: 0xffffff, count: 30, speed: 3, up: 1.5, size: 0.4, life: 0.7, shape: 2 }), 700);
      await W(1800);
    }
    if (!skip.on) {
      cut = 3; t = 0;
      this.poolSink = { t: 0 };
      await W(500);
      audio.sfx('roar'); engine.shake(0.5, 1.2);
      this.craterFx(); setTimeout(() => this.craterFx(), 300); setTimeout(() => this.craterFx(), 600);
      await W(1400);
    }
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    if (!this.poolSink && this.bossPool && this.bossPool.visible) this.poolSink = { t: 0 };
    audio.bgm('boss2');
    banner('熔岩の鎧竜', 'カルデロス', 2.4);
    if (!skip.on) await W(2400); else await wait(300);
    window.removeEventListener('pointerdown', onTap);
    document.body.classList.remove('letterbox');
    this.cineUpdate = null; this.cinema = false;
    this.bossState = 'battle';
    this.startBossBattle();
  }

  async startBossBattle() {
    const A = this.boss.actor;
    A.lockT = 0;
    A.model.play('idle', { fade: 0.3, force: true });
    this.bossCol.on = false;
    const C = this.L.crater;
    const center = new THREE.Vector3(C.center[0], 0, C.center[1]);
    const b = new Battle(this, { kind: 'boss', center, radius: C.arenaR, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, bgm: 'boss2', onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    const e = this.pts.doorIn;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos((e[0] * 2 + A.pos.x) / 3, (e[2] * 2 + A.pos.z) / 3, this);
    this.bossHurt = false; this.bossAllyRef = null;
    await b.start();
    this.hud.hint('しっぽのなぎ払いと叩きつけに注意！ <b>火の息を吐き終わると、胸の炉心が開く</b>', 4.5);
  }

  onBossPhase2(f, b) {
    this.craterRise = { t: 0, b };
    audio.sfx('rumble');
    for (const m of f.actor.model.mats) { m.userData.u.uRim.value = 0.6; m.userData.u.uRimColor.value.set('#ff8a3d'); }
  }
  onCoreOpen(b, f, on) {
    if (on) {
      if (this.coreMark) this.coreMark.remove();
      this.coreMark = this.fx.mark(() => (this.boss && f.alive ? this.bossFront(1.2, 1.7) : null), '炉心をねらえ！', 'weak');
      for (const m of f.actor.model.mats) { m.userData.u.uRim.value = 0.9; m.userData.u.uRimColor.value.set('#ffd27a'); }
      if (this.hintOnce('core')) this.hud.hint('胸の格子が開いた！ <b>正面から炉心を攻撃</b>しよう（水の技はさらに効く）', 4);
    } else {
      if (this.coreMark) { this.coreMark.remove(); this.coreMark = null; }
      for (const m of f.actor.model.mats) { m.userData.u.uRim.value = f.flags.phase === 2 ? 0.6 : 0.32; m.userData.u.uRimColor.value.set(f.flags.phase === 2 ? '#ff8a3d' : '#ffffff'); }
    }
  }
  onCoreFlinch() { S.flags.w2flinch = (S.flags.w2flinch || 0) + 1; }

  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onCoreOpen(battle, f, false);
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.7 });
    await wait(900);
    bigWord('熔岩の鎧竜が膝をついた！');
    const firstWin = !bossBeaten(2);
    (S.flags.bossWorld ||= {})[2] = true;
    S.flags.multiBoard = true;
    battle.giveRewards();
    const titles = [];
    if (addTitle('火口を越えた者')) titles.push('火口を越えた者');
    if (!this.bossHurt && addTitle('無傷の鎧砕き')) titles.push('無傷の鎧砕き');
    if ((S.flags.w2flinch || 0) >= 5 && addTitle('炉心の勇者')) titles.push('炉心の勇者');
    save();
    await wait(1800);
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk(['火口の溶岩が静まり、山の奥で何かがほどける音がした。', '──街の世界3のワープ装置の封印がとけた！（世界3「サブラの砂海」へ行けるようになった）', '──街の掲示板に「たたら場」のうわさが張り出された！（2〜4人で挑むマルチボス）']);
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '弱った鎧竜が、じっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.boss2Caught = true; res.mon.appearance.scale = 0.45; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['カルデロスは溶岩の中へ身をしずめ、火口の底へと消えていった……。', '（また火口に来れば、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0xff8a3d, count: 40, radius: 2.4 });
      A.removeFrom(this.scene);
      this.actors = this.actors.filter((x) => x !== A);
    }
    this.boss = null;
    battle.over = false;
    battle.end('boss');
  }

  onBossBattleEnd(res, b) {
    this.battle = null;
    b.destroy();
    this.hud.setMode('explore');
    audio.bgm(this.fieldBgm());
    if (this.coreMark) { this.coreMark.remove(); this.coreMark = null; }
    this.resetCraterLava();
    const sleepAgain = () => {
      const A = this.boss.actor;
      A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
      A.model.play('sleep', { fade: 0.3, force: true }); A.lockT = 1e9;
      for (const m of A.model.mats) { m.userData.u.uRim.value = 0.32; m.userData.u.uRimColor.value.set('#ffffff'); }
      this.bossCol.on = true; this.bossState = 'sleep';
      if (this.bossZz) this.bossZz.remove();
      this.bossZz = this.fx.mark(() => A.headPos(), 'Zz', 'zz');
      if (this.bossPool) { this.bossPool.visible = true; this.bossPool.position.y = 0; }
    };
    if (res === 'flee' && this.boss) {
      sleepAgain();
      const e = this.pts.doorFront;
      this.player.setPos(e[0], e[2], this);
      this.partner && this.partner.setPos(e[0] + 1, e[2], this);
    }
    if (res === 'lose') {
      if (this.boss) sleepAgain(); else this.bossState = 'none';
      this.onBossDefeat(b.origActive);
    }
    if (res === 'boss' || (!this.boss && res !== 'lose')) {
      this.bossState = 'none';
      if (this.bossPool) this.bossPool.visible = false;
    }
    this.refreshPartnerHud();
    refreshQuest(this);
    this.setGoal(null);
  }

  /** ボスに負けたとき：「もう一度挑む」なら回復して扉の内側から、そうでなければ休み場へ */
  async onBossDefeat(origActive) {
    this.cinema = true;
    this.hud.setMode('cinema');
    await wait(600);
    bigWord('目の前が真っ暗になった…');
    await wait(1400);
    const r = await this.hud.talk([{ who: '', text: '熔岩の鎧竜に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して火口の中から）', '休み場へもどる'] }]);
    await engine.fade(true);
    if (!this.scene) return;
    if (r !== 0 || !this.boss) { await this.wakeAtRest(origActive); return; }
    for (const m of partyMons()) healFull(m);
    if (origActive && S.monsters[origActive] && S.active !== origActive) { setActive(origActive); await this.spawnPartner(); }
    if (!this.scene) return;
    const e = this.pts.doorIn, A = this.boss.actor;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.placePartner();
    this.rig.yaw = this.player.yaw + Math.PI;
    this.rig.snap(this.player.pos);
    await wait(200);
    await engine.fade(false);
    this.cinema = false;
    this.refreshPartnerHud();
    this.bossState = 'intro';
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    A.model.play('wake', { loop: false, force: true });
    this.poolSink = { t: 0 };
    audio.bgm('boss2');
    audio.sfx('roar');
    banner('もう一度', '熔岩の鎧竜カルデロス', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- 地図
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#3a3032' });
    this.makeMinimap((g, P, s, hasTop) => {
      const ring = (p, col, r) => { g.strokeStyle = col; g.beginPath(); g.arc(...P(p[0], p[2]), r * s, 0, Math.PI * 2); g.stroke(); };
      if (hasTop) {
        g.lineWidth = 0.9 * s;
        ring(L.points.warp, '#ffb86a', 3.4);
        ring(L.points.door, '#ff6a2b', 3.0);
        return;
      }
      g.fillStyle = '#5a4e4c'; g.fillRect(0, 0, 512, 512);
      g.strokeStyle = '#b8a088'; g.lineWidth = 4 * s; g.lineJoin = 'round'; g.beginPath();
      L.route.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.strokeStyle = '#ff6a2b'; g.lineWidth = 8 * s; g.beginPath();
      L.lava.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.fillStyle = '#8fd8e0'; for (const Q of L.pools) { g.beginPath(); g.arc(...P(Q.center[0], Q.center[1]), Q.r * s, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#2a2226'; g.beginPath(); g.arc(...P(L.crater.center[0], L.crater.center[1]), L.crater.r * s, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ff6a2b'; g.beginPath(); g.arc(...P(L.crater.center[0], L.crater.center[1]), 6 * s, 0, Math.PI * 2); g.fill();
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: r.always || regs.includes(r.id) ? '#8fd8e0' : '#8a8a80', r: 2.6 }));
      this.pts.forges.forEach((f, i) => { if (!S.flags.w2forges[i]) d.push({ x: f[0], z: f[2], c: '#ffb24a', r: 2.4 }); });
      for (const w of this.wilds) if (!w.gone && !w.hidden && w.actor.dist(this.player) < 40) d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      return d;
    };
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    this.fieldTick(dt);   // 版7.6：世界2でも罠のボタンとボスの再挑戦（前は呼ばれていなかった）
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle) this.stillT += rdt; else this.stillT = 0;
    if (!this.battle && !this.cinema) {
      for (const wl of [...this.wilds]) {
        if (wl.gone) continue;
        this.updateWild(wl, dt);
        if (wl.actor.dist(P) > 95) this.despawn(wl);
      }
      this.spawnT -= rdt;
      if (this.spawnT <= 0) {
        this.spawnT = this.wilds.length < 6 ? 0.6 : 2.5;
        if (this.wilds.length < DB.bal.wildMax) this.spawnWild();
      }
      this.checkRests();
      if (!S.flags.w2door && this.doorReady()) {
        const f = this.pts.doorFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 12) this.openDoor();
      }
      if (this.boss && this.bossState === 'sleep' && S.flags.w2door && P.dist(this.boss.actor) < 14) this.bossIntro();
      this.updateSpring(rdt);
      this.updateDigger(rdt);
    }
    // ボス戦で一度でもダメージを受けたか（称号「無傷の鎧砕き」）
    if (this.battle && this.bossState === 'battle') {
      const A = this.battle.ally;
      if (A) {
        if (this.bossAllyRef !== A) { this.bossAllyRef = A; this.bossAllyHp = A.hp; }
        else { if (A.hp < this.bossAllyHp - 0.5) this.bossHurt = true; this.bossAllyHp = A.hp; }
      }
    }
    this.updateErupt(dt);
    this.updateLavaVisuals(dt);
    this.updateBombs(dt);
    this.updateAmbient(rdt);
    if (P.inWater && P.speedNow > 0.5 && Math.random() < 0.25) this.fx.burst(P.pos.clone().setY(P.inWater.level), { color: 0xcfefff, count: 2, speed: 1.2, up: 1.5, size: 0.18, life: 0.4 });
    const per = periodOf(S.world.hour);
    if (per !== this.lastPeriod) {
      this.lastPeriod = per;
      if (!this.battle && this.bossState !== 'battle' && this.bossState !== 'intro') audio.bgm(this.fieldBgm());
      if (per === 'night' && this.hintOnce('night')) this.hud.hint('夜になった。溶岩の光の中を、火花の足あとが走っていく…', 4);
    }
    this.sky.setTime(S.world.hour); this.sky.setWeather(S.world.weather);
    this.sky.update(dt, engine.time, this.player.pos);
    this.props.update(this.camera.position, this.player.pos);
    const dim = 0.8 + this.sky.night * 0.45;
    if (this.props.mats.glow.userData.u.uDim) this.props.mats.glow.userData.u.uDim.value = dim;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = dim;
    if (this.waterU) { this.waterU.uT.value = engine.time; this.waterU.uNight.value = this.sky.night * 0.6; }
    this.lavaMat.uniforms.uT.value = engine.time;
    this.lavaMat.uniforms.uHot.value = 1 + this.erupt.k * 0.25;
    this.wind = this.sky.windK;
  }

  async exit() {
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); }
    if (this.bossZz) this.bossZz.remove();
    if (this.coreMark) this.coreMark.remove();
    for (const B of this.bombs) this.scene && this.scene.remove(B.m);
    this.bombs = [];
    this.bombGeo.dispose(); this.bombMat.dispose(); this.lavaMat.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
