// 世界3「サブラの砂海」：砂の港・揺らめく砂丘・オアシスの泉・風化の柱廊・毒沼の窪地・太陽の大階段・王墓の祭壇
// 蜃気楼（暑い昼に幻の泉と分身）、砂嵐（視界がせまく地図が乱れる）、昼と夜（石像の子猫が夜に動く）、
// 罠（砂の港の探検家ザハルに教わる）、太陽の石版3つ＋世界3の魔獣5種で王墓の扉が開く。ボス：王墓の黄金蠍スコルレクス
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { FieldScene } from './field.js';
import { Sky, periodOf } from '../world/sky.js';
import { setupStatic, PropField } from '../world/props.js';
import { Heightfield, Water } from '../world/terrain.js';
import { MonsterActor, HumanActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB, WORLDS, worldSpecies, charUrl } from '../game/data.js';
import { S, partyMons, save, itemCount, addItem, restList, worldCleared, totalLanterns, activeMon, setActive, addTitle, bossBeaten, currentLantern } from '../game/state.js';
import { createMonster, healFull, curHp, maxHp } from '../game/monster.js';
import { refreshQuest, KANJI_NUM } from '../game/story.js';
import { portraits } from '../ui/portrait.js';
import { bigWord, banner, flashScreen } from '../ui/hud.js';
import { clamp, rand, pick, wait, angleDiff } from '../core/util.js';
import { go } from '../main.js';

let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/world3/layout.json', { cache: 'no-cache' }).then((r) => r.json()));
const zaharFace = () => portraits.get('face:zahar', charUrl('zahar'), { frame: 'face', size: 192, yaw: 0.25 });

export class DesertScene extends FieldScene {
  async enter(params = {}) {
    this.params = params;
    this.worldNo = 3;
    this.W = WORLDS[3];
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.bounds, boundsShape: 'square' });
    this.rig.maxDist = 16;
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather, fogNear: 62, fogFar: 190, palette: 'desert', rain: false, leaves: false, sand: true, fireflies: false });
    const [wg, pg3, pg1, pg2] = await Promise.all([loadGLB('assets/models/env/world3.glb'), loadGLB('assets/models/env/props3.glb'), loadGLB('assets/models/env/props.glb'), loadGLB('assets/models/env/props2.glb')]);
    this.pg3 = pg3;
    this.root = wg.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.poisonMat = this.makePoisonMaterial();
    this.mirageMat = this.makeMirageMaterial();
    this.doorMeshes = []; this.socketMeshes = []; this.tabletGlows = []; this.mirageMeshes = []; this.camBlockers = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      if (n === 'w3_oasis_trans') { o.material = this.oasisMaterial(); this.oasisMesh = o; }
      else if (n === 'w3_poison_trans') { o.material = this.poisonMat; this.poisonMesh = o; }
      else if (/^w3_mirage\d_trans/.test(n)) { o.material = this.mirageMat; o.renderOrder = 3; this.mirageMeshes[+n[9] - 1] = o; }
      if (n === 'w3_door' || n === 'w3_door_ol') this.doorMeshes.push(o);   // 輪郭（_ol）もいっしょに動かす
      if (/^w3_socket\d_glow/.test(n)) this.socketMeshes[+n[9] - 1] = o;
      if (/^w3_tablet\d_glow/.test(n)) this.tabletGlows[+n[9] - 1] = o;
      if (['w3_sanctuary', 'w3_doorframe', 'w3_door'].includes(n)) this.camBlockers.push(o);
    });
    this.ground = new Heightfield(L);
    this.water = new Water({ pools: L.pools });
    this.rests = (this.W.rest || []).map((r) => ({ ...r, y: this.ground.height(r.pos[0], r.pos[2]) }));
    const all = { scene: { traverse: (fn) => { pg3.scene.traverse(fn); pg1.scene.traverse(fn); pg2.scene.traverse(fn); } } };
    this.props = new PropField(all, L.instances, { chunk: 26, nearSmall: 46, far: 170, outlineDist: 60 });
    this.scene.add(this.props.group);
    for (const c of L.colliders) this.colliders.add(c[0], c[1], c[2]);
    // 台座の上の石の猫像（本物のスフィネが昼にいる台座だけ、像を隠す）
    this.catDecoys = [];
    const cat = pg3.scene.getObjectByName('p_catstatue');
    if (cat) for (const p of L.statues) {
      const o = new THREE.Group(), m = cat.clone(true);
      m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
      o.add(m);
      setupStatic(o, { outline: 0.025 });
      o.position.set(p[0], p[1], p[2]);
      o.rotation.y = Math.atan2(L.tomb.center[0] - p[0], L.tomb.center[1] - p[2]);
      this.scene.add(o); this.catDecoys.push(o);
    }
    this.pts = L.points;
    const P = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    this.warpPos = P(L.points.warp);
    this.bossPos = P(L.points.boss);
    // 王墓の扉・太陽の石版
    this.doorLine = [];
    if (!S.flags.w3door) this.doorLine = this.colliders.addLine(L.doorLine[0], L.doorLine[1], 0.7, 'door');
    this.setDoorOpen(!!S.flags.w3door);
    S.flags.w3tablets ||= [0, 0, 0];
    this.tabletGlows.forEach((g, i) => { if (g) g.visible = !S.flags.w3tablets[i]; });
    // 蜃気楼の泉（暑い昼だけ）
    this.mirageK = 0; this.mirageGone = [0, 0, 0];
    for (const m of this.mirageMeshes) if (m) m.visible = false;
    // 砂の港の探検家ザハル
    this.spawnZahar();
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
    this.oasisT = 0; this.poisonT = 0; this.ambT = 0; this.touchT = 0;
    this.pits = [];
    this.statueUsed = new Set();
    this.setupInteracts();
    this.makeFieldMap();
    this.lastPeriod = periodOf(S.world.hour);
    this.lastWeather = S.world.weather;
    audio.bgm(this.fieldBgm());
    this.onWeather = (w) => this.weatherHint(w);
    this.bossState = 'none';
    if (!S.flags.boss3Caught) this.spawnBoss();
    refreshQuest(this);
    if (params.from === 'gate') { this.fx.pillar(this.warpPos, { color: 0xffd45a, height: 9, radius: 2.4, life: 1.6 }); audio.sfx('warp'); }
    if (startRest) { this.fx.pillar(this.player.pos.clone(), { color: 0xa8f5c8, height: 7, radius: 1.4, life: 1.4 }); audio.sfx('warp'); }
    setTimeout(() => this.areaBanner(), 900);
    if (!S.flags.w3intro) setTimeout(() => this.introTalk(), 2600);
  }

  areaBanner() { banner('世界3', 'サブラの砂海', 2.6); }
  fieldBgm() { return periodOf(S.world.hour) === 'night' ? 'desert_night' : 'desert_day'; }
  weatherTable() { return [{ w: 5, v: 'sunny' }, { w: 1.6, v: 'wind' }, { w: 2.0, v: 'sand' }]; }
  hintOnce(k) { if (S.flags.hints['w3_' + k]) return false; S.flags.hints['w3_' + k] = true; return true; }
  /** 暑い昼（蜃気楼が出る） */
  hotNoon() { const h = S.world.hour; return S.world.weather === 'sunny' && h >= 10.5 && h < 15.5; }
  /** 蜃気楼ランタンを選んでいるか（かかげると幻が消える） */
  dispelOn() { return currentLantern().id === 'lantern_w3' && itemCount('lantern_w3') > 0; }

  async introTalk() {
    if (this.battle || this.cinema || S.flags.w3intro) return;
    S.flags.w3intro = true; save();
    await this.hud.talk([
      '照りつける日ざしと、どこまでも続く金色の砂。足もとの砂が、風でさらさらと流れていく。',
      'ここは世界3「サブラの砂海」。北西の王墓の奥に、黄金のさそりが眠っているという。',
      `王墓の扉を開けるには、世界3の魔獣を${this.W.doorSpecies || 5}種類倒して、太陽の石版を3つ集めること。`,
      '港に探検家がいるみたいだ。砂漠の歩き方を聞いてみよう。',
    ]);
    const z = this.pts.zahar;
    this.setGoal(new THREE.Vector3(z[0], 0, z[2]), '探検家ザハル');
  }

  // ---------------------------------------------------------------- 材質
  oasisMaterial() {
    const m = this.waterMaterial();
    m.uniforms.uDeep.value.set('#2a9cb8'); m.uniforms.uShal.value.set('#9ae8e0');
    return m;
  }
  makePoisonMaterial() {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 } },
      vertexShader: ['varying vec3 vW;', '#include <fog_pars_vertex>',
        'void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;', '#include <fog_vertex>', '}'].join('\n'),
      fragmentShader: /* glsl */`uniform float uT; varying vec3 vW;
        #include <fog_pars_fragment>
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){
          float w = sin(vW.x * 1.3 + uT * 0.9) * sin(vW.z * 1.1 - uT * 0.7);
          vec2 cell = floor(vW.xz * 1.6 + vec2(0.0, uT * 0.3));
          float bub = step(0.93, h(cell)) * (0.5 + 0.5 * sin(uT * 3.0 + h(cell) * 20.0));
          vec3 c = mix(vec3(0.36, 0.2, 0.55), vec3(0.45, 0.62, 0.25), 0.5 + 0.35 * w);
          c += vec3(0.6, 0.9, 0.4) * bub * 0.35;
          gl_FragColor = vec4(c, 0.86);
          #include <fog_fragment>
        }`,
    });
  }
  makeMirageMaterial() {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uT: { value: 0 }, uA: { value: 0 } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */`uniform float uT, uA; varying vec3 vW;
        void main(){
          float w = sin(vW.x * 2.1 + uT * 2.0) * sin(vW.z * 1.7 - uT * 1.6) + sin((vW.x + vW.z) * 3.3 + uT * 3.1) * 0.4;
          vec3 c = mix(vec3(0.62, 0.86, 0.95), vec3(0.98, 0.96, 0.88), 0.5 + 0.4 * w);
          gl_FragColor = vec4(c, uA * (0.55 + 0.25 * w));
          #include <colorspace_fragment>
        }`,
    });
  }

  // ---------------------------------------------------------------- 地面と当たり
  groundAt(x, z) { return this.ground ? this.ground.height(x, z) : 0; }
  extraCollide(p, r) {
    // 王墓の聖域：扉の道からしか入れない（壁の当たりは配置の当たりにある）
    const T = this.L.tomb;
    const d = Math.hypot(p.x - T.center[0], p.z - T.center[1]);
    if (!S.flags.w3door && d < T.r - 1.2) {
      const k = (T.r + 0.8) / Math.max(d, 0.01);
      p.x = T.center[0] + (p.x - T.center[0]) * k; p.z = T.center[1] + (p.z - T.center[1]) * k;
    }
  }
  inPoison(x, z) { return this.L.poison.some((q) => Math.hypot(x - q.center[0], z - q.center[1]) < q.r); }

  // ---------------------------------------------------------------- 探検家ザハル（罠を教えてくれる）
  async spawnZahar() {
    const z = this.pts.zahar;
    const a = await HumanActor.create('zahar', {});
    if (!this.scene) { a.dispose(); return; }
    a.setPos(z[0], z[2], this);
    const yaw = Math.atan2(this.pts.spawn[0] - z[0], this.pts.spawn[2] - z[2]);
    a.face(yaw, true); a.homeYaw = yaw;
    a.addTo(this.scene);
    this.npcs.push(a);
    this.colliders.add(z[0], z[2], 0.45);
    this.zahar = a;
    zaharFace();
  }
  async talkZahar() {
    const face = await zaharFace();
    const Z = this.zahar;
    if (Z) { Z.faceTo(this.player.pos.x, this.player.pos.z); Z.once(Z.model.has('talk') ? 'talk' : 'idle'); }
    const who = 'ザハル';
    if (!S.flags.trapLearned) {
      await this.hud.talk([
        { who, face, text: 'やあ、旅の魔獣使い！ おれはザハル。この砂の海を何十年も歩いてる探検家さ。' },
        { who, face, text: '砂漠の魔獣は、すばしこくて用心深い。正面から追いかけても、なかなか捕まらないぞ。' },
        { who, face, text: 'そこで、こいつの出番だ。「罠」！ 足もとに置いておけば、魔獣のほうから引っかかってくれる。' },
      ]);
      if (Z && Z.model.has('place')) Z.once('place');
      await this.hud.talk([
        { who, face, text: 'しびれ罠は、ふんだ魔獣をしばらくしびれさせる。ねむり香は、まわりの魔獣を眠らせる。好物の箱は、においで魔獣を呼び寄せる。' },
        { who, face, text: '罠にかかった魔獣と戦うと、しびれたまま・眠ったまま戦いが始まる。捕まえるのがぐっと楽になるぞ。' },
        { who, face, text: '最初の分はおれのおごりだ。画面の「罠」のボタンで置いてみな！' },
      ]);
      S.flags.trapLearned = true;
      addItem('trap_shock', 3); addItem('trap_sleep', 1); addItem('trap_box', 2);
      save();
      audio.sfx('success');
      this.hud.toast('しびれ罠×3・ねむり香×1・好物の箱×2 をもらった！', 2.6);
      if (Z && Z.model.has('point')) Z.once('point');
      await this.hud.talk([
        { who, face, text: '足りなくなったら、おれから買えばいい。街のよろず屋にも置いてもらったよ。' },
        { who, face, text: 'それと……王墓の扉は、太陽の石版が3つないと開かないって話だ。柱廊と、毒沼と、大階段にあるらしいぜ。' },
        { who, face, text: '暑い昼には蜃気楼に気をつけな。泉が見えても、近づくと消えちまう。足もとに影のないやつは、幻だ。' },
      ]);
      this.setGoal(null);
      refreshQuest(this);
      return;
    }
    const r = await this.hud.talk([{ who, face, text: 'おう、調子はどうだ？', choices: ['罠を買う', '砂漠の話を聞く', 'さようなら'] }]);
    if (r === 0) {
      this.menuOpen = true;
      const { openMenu } = await import('../ui/menu.js');
      openMenu(this, 'shop', 'zahar', () => { this.menuOpen = false; });
    } else if (r === 1) {
      const tips = [
        '夜になると、柱廊の石像の子猫が台座から降りて歩きだす。昼のうちは、ただの像さ。',
        '砂の上に背びれが見えたら、立ち止まるな。止まったとたん、真下から跳びかかってくる。',
        'すりばちの穴には近づきすぎるなよ。引きずりこまれて、大あごのお出迎えだ。',
        '絨毯みたいなエイは、ふだんは高いところを飛んでる。ときどき低くすべり降りてくるから、そこをねらえ。',
        'らくだのキャラバンは、最後の1頭に後ろから近づくのがコツだ。前にまわりこむと、みんな逃げちまう。',
        '毒沼の水にはさわるなよ。魔獣の体力がどんどん減っていく。',
        '蜃気楼ランタンをかかげると、幻の泉も、狐の分身も消えちまう。ランタン工房で手に入るはずだ。',
      ];
      await this.hud.talk([{ who, face, text: pick(tips) }]);
    }
  }

  // ---------------------------------------------------------------- 調べる
  setupInteracts() {
    const p = this.pts;
    this.addInteract({ x: p.warp[0], z: p.warp[2], r: 3.2, label: '街へ', action: () => this.useWarp() });
    for (const r of this.rests) this.addInteract({ x: r.pos[0], z: r.pos[2], r: 2.8, label: '休む', action: () => this.rest(r) });
    this.addInteract({ x: p.zahar[0], z: p.zahar[2], r: 2.8, label: '話す', action: () => this.talkZahar() });
    p.tablets.forEach((t, i) => this.addInteract({ x: t[0], z: t[2], r: 2.6, label: '石版をとる', show: () => !S.flags.w3tablets[i], action: () => this.takeTablet(i) }));
    this.addInteract({ x: p.doorFront[0], z: p.doorFront[2], r: 3.8, label: '調べる', show: () => !S.flags.w3door, action: () => this.checkDoor(true) });
  }

  // ---------------------------------------------------------------- 休み場とひとっとび移動
  mapTitle() { return `世界3　${this.W.name}`; }
  mapView() { return { cx: 0, cz: 0, half: 106 }; }
  mapDestinations() {
    const L = this.L, p = this.player.pos, out = [];
    const here = (x, z) => Math.hypot(p.x - x, p.z - z) < 5;
    const sp = L.points.spawn;
    out.push({ key: 'w3:entrance', name: this.W.entrance || '世界の入口', short: '入口', icon: '◎', color: '#ffd45a', x: sp[0], z: sp[2], yaw: L.points.spawnRot, here: here(sp[0], sp[2]), desc: 'ワープ台のそば。砂の港。' });
    const regs = restList(this.worldNo);
    for (const r of this.rests) {
      const ok = r.always || regs.includes(r.id);
      out.push({ key: 'w3:' + r.id, name: ok ? r.name : '？？？（休み場）', short: ok ? r.name : '？', icon: '✺', color: '#9AE8E0', x: r.spawn[0], z: r.spawn[2], spawn: r.spawn, yaw: r.rot || 0,
        here: here(r.spawn[0], r.spawn[2]), locked: !ok, lockText: '一度ふれると、ここへ来られるようになる', desc: ok ? 'オアシスの灯り。休むと魔獣たちが元気になり、時間が進む。' : '' });
    }
    const f = L.points.doorFront, g = L.points.door;
    out.push({ key: 'w3:bossdoor', name: this.W.bossDoor || 'ボスの扉の前', short: 'ボス', icon: '★', color: '#A774FF', x: f[0], z: f[2], yaw: Math.atan2(g[0] - f[0], g[2] - f[2]), here: here(f[0], f[2]),
      locked: !S.flags.w3door, lockText: '王墓の扉が開くと来られる', desc: S.flags.boss3Caught ? '王墓の扉の前。' : '王墓の扉の前。この奥の祭壇で、黄金の大さそりが眠っている。' });
    return out;
  }
  canReturnTown() { return !this.battle; }
  returnLabel() { return '街のワープ装置3の前'; }
  doReturnTown() { go('town', { from: 'gate', gate: 3, fadeColor: 'white' }); }
  async useWarp() {
    audio.sfx('warp');
    this.cinema = true;
    this.fx.pillar(this.warpPos, { color: 0xffd45a, height: 9, radius: 2.4, life: 1.4 });
    this.fx.rise(this.player.pos, { color: 0xfff0b0, count: 50, radius: 1.2, speed: 4 });
    save();
    setTimeout(() => go('town', { from: 'gate', gate: 3, fadeColor: 'white' }), 700);
  }

  // ---------------------------------------------------------------- 太陽の石版と王墓の扉
  w3Caught() { return this.beatenIn(3); }   // 倒した種類（捕まえた種もふくむ）
  tabletsN() { return (S.flags.w3tablets || []).filter(Boolean).length; }
  doorReady() { return this.w3Caught() >= (this.W.doorSpecies || 5) && this.tabletsN() >= 3; }
  takeTablet(i) {
    const F = (S.flags.w3tablets ||= [0, 0, 0]);
    if (F[i]) return;
    F[i] = 1;
    addItem('sun_tablet', 1);
    const t = this.pts.tablets[i];
    const pos = new THREE.Vector3(t[0], t[1] + 1.6, t[2]);
    audio.sfx('unlock');
    this.fx.burst(pos, { color: 0xffd45a, color2: 0xffffff, count: 30, speed: 4, up: 3, size: 0.4, life: 0.8, shape: 2 });
    this.fx.suck(pos, this.player.pos.clone().setY(this.player.pos.y + 1), { color: 0xffd45a, count: 24 });
    if (this.tabletGlows[i]) this.tabletGlows[i].visible = false;
    const n = this.tabletsN();
    this.hud.hint(`太陽の石版を手に入れた！（${n}/3）` + (n >= 3 ? ' 王墓の<b>扉</b>へ持っていこう' : ''), 4);
    save();
    refreshQuest(this);
    if (n >= 3 && this.doorReady()) this.setGoal(new THREE.Vector3(this.pts.doorFront[0], 0, this.pts.doorFront[2]), '王墓の扉');
  }
  checkDoor(byTalk = false) {
    if (S.flags.w3door) return;
    if (this.doorReady()) { this.openDoor(); return; }
    if (byTalk) this.hud.talk(['太陽の模様を刻んだ、砂岩の大きな扉。三つの丸いくぼみが、光を待つように口を開けている。',
      `「${KANJI_NUM[this.W.doorSpecies || 5]}の砂の魂と、三つの太陽をそろえし者に、王の眠りの扉は開かれん」……倒した世界3の魔獣 ${this.w3Caught()}/${this.W.doorSpecies || 5}、太陽の石版 ${this.tabletsN()}/3`]);
  }
  async openDoor() {
    if (S.flags.w3door || this.opening) return;
    this.opening = true;
    S.flags.w3door = true; save();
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
      this.fx.burst(new THREE.Vector3(s[0], s[1], s[2]), { color: 0xffd45a, color2: 0xffffff, count: 22, speed: 3, up: 1.5, size: 0.35, life: 0.6, shape: 2 });
      await wait(550);
    }
    audio.sfx('unlock');
    flashScreen();
    audio.sfx('rumble'); engine.shake(0.3, 2.0);
    const t0 = performance.now();
    await new Promise((res) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 2000);
        for (const m of [...this.doorMeshes, ...this.socketMeshes]) if (m) m.position.y = -7.2 * k * k;
        if (Math.random() < 0.5) this.fx.burst(new THREE.Vector3(d[0] + rand(-2.5, 2.5), d[1], d[2] + rand(-2.5, 2.5)), { color: 0xd8b880, count: 3, speed: 2, up: 1.5, size: 0.6, life: 0.8 });
        if (k < 1) setTimeout(step, 16); else res();
      };
      step();
    });
    for (const col of this.doorLine) col.on = false;
    this.setDoorOpen(true);
    bigWord('王墓の扉が開いた！');
    await wait(1600);
    this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore'); this.opening = false;
    refreshQuest(this);
    this.setGoal(this.bossPos.clone(), '王墓の祭壇');
  }
  setDoorOpen(open) {
    for (const m of this.doorMeshes) { m.position.y = open ? -7.2 : 0; m.visible = !open; }
    this.socketMeshes.forEach((m) => { if (m) { m.visible = false; m.position.y = open ? -7.2 : 0; } });
  }

  // ---------------------------------------------------------------- 野生の出現と動き
  /** 港（ワープ台・ザハルの店）のまわりは安全。待ち伏せする魔獣はもっと遠くにしか出ない */
  safeAt(x, z, extra = 0) {
    const w = this.warpPos, zh = this.pts.zahar;
    return Math.hypot(x - w.x, z - w.z) < 16 + extra || Math.hypot(x - zh[0], z - zh[2]) < 16 + extra;
  }
  busyNow() { return !!(this.cinema || this.menuOpen || this.hud.talking); }
  noSpawnAt(x, z, id) {
    const T = this.L.tomb;
    if (Math.hypot(x - T.center[0], z - T.center[1]) < T.r + 3) return true;
    if (this.inPoison(x, z)) return true;
    const s = DB.species[id];
    if (this.safeAt(x, z, s.behavior === 'pit' || s.behavior === 'fin_circle' ? 18 : 0)) return true;
    if (s.behavior === 'pit' || s.behavior === 'fin_circle') {
      // すりばち・砂ザメは道から少し離れた砂の上だけ
      const q = { x, z };
      if (this.colliders.resolve(q, 2.5)) return true;
    }
    return false;
  }
  spawnMult(s) {
    if (s.id === 'kagerougitsune') return this.hotNoon() ? 1.5 : 0.25;
    if (s.id === 'jutanei' && this.sandEndT > 0) return 2.5;
    return 1;
  }
  onWildSpawn(wl) {
    const a = wl.actor, b = wl.sp.behavior;
    if (b === 'statue') this.statueSetup(wl);
    else if (b === 'coffin') this.coffinSetup(wl);
    else if (b === 'pit') this.pitSetup(wl);
    else if (b === 'fin_circle') { wl.state = 'circle'; wl.under = true; wl.noEngage = true; a.yOffset = -0.48; wl.ang = Math.random() * 6.28; wl.t = rand(14, 22); }
    else if (b === 'high_flyer') { wl.state = 'high'; wl.noEngage = true; a.yOffset = 4.2; wl.t = rand(8, 16); wl.ang = Math.random() * 6.28; }
    else if (b === 'mirage') this.mirageSetup(wl);
    else if (b === 'caravan' && !wl.follower && !this.spawningFollower) this.caravanSetup(wl);
  }

  // スフィネ：昼は台座の上の石像（さわれない）、夜は見回り
  statueSetup(wl) {
    const st = this.L.statues;
    let best = -1, bd = 1e9;
    st.forEach((p, i) => { if (this.statueUsed.has(i)) return; const d = Math.hypot(p[0] - wl.actor.pos.x, p[2] - wl.actor.pos.z); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) { wl.pedestal = best; this.statueUsed.add(best); }
    if (periodOf(S.world.hour) !== 'night' && best >= 0) this.toStatue(wl, true);
  }
  toStatue(wl, instant = false) {
    const p = this.L.statues[wl.pedestal], a = wl.actor;
    if (this.catDecoys[wl.pedestal]) this.catDecoys[wl.pedestal].visible = false;
    a.setPos(p[0], p[2], this);
    a.yOffset = p[1] - this.groundAt(p[0], p[2]);
    a.face(Math.atan2(this.L.tomb.center[0] - p[0], this.L.tomb.center[1] - p[2]) + Math.PI * 0.0, true);
    wl.state = 'statue'; wl.noEngage = true;
    if (a.model.has('curl')) a.model.play('curl', { loop: true, fade: instant ? 0 : 0.3, force: true });
    a.lockT = 1e9;
    for (const m of a.model.mats) { m.userData.u.uDim.value = 0.85; }
  }
  fromStatue(wl) {
    const a = wl.actor;
    a.lockT = 0; a.yOffset = 0; wl.state = 'wander'; wl.noEngage = false; wl.t = rand(2, 4);
    const p = this.L.statues[wl.pedestal];
    a.setPos(p[0] + rand(-1.6, 1.6), p[2] + rand(-1.6, 1.6), this);
    wl.home.copy(a.pos);
    if (a.model.has('joy')) a.once('joy');
    for (const m of a.model.mats) { m.userData.u.uDim.value = 1; }
  }
  // マキマキ：棺のそばでうとうと。走って近づくと棺に隠れる
  coffinSetup(wl) {
    const cs = this.L.coffins;
    let best = null, bd = 1e9;
    for (const c of cs) { const d = Math.hypot(c[0] - wl.actor.pos.x, c[2] - wl.actor.pos.z); if (d < bd) { bd = d; best = c; } }
    if (best) { wl.coffin = best; wl.actor.setPos(best[0] + 1.4, best[2] + 0.6, this); wl.home.copy(wl.actor.pos); }
    wl.state = 'doze';
  }
  // スナアギト：すりばちの底にひそむ
  pitSetup(wl) {
    const a = wl.actor;
    const src = this.pg3.scene.getObjectByName('p_pit_nol');
    if (src) {
      const pit = src.clone(true);
      setupStatic(pit, { outline: 0 });
      pit.position.set(a.pos.x, this.groundAt(a.pos.x, a.pos.z) + 0.04, a.pos.z);
      this.scene.add(pit);
      wl.pit = pit; this.pits.push(pit);
    }
    a.yOffset = -0.38; wl.state = 'lurk'; wl.t = 0;
  }
  // カゲロウギツネ：暑い昼は分身を2体つれて歩く（分身には影がない）
  mirageSetup(wl) {
    if (!this.hotNoon() || this.dispelOn()) return;
    wl.clones = [];
    for (let i = 0; i < 2; i++) {
      MonsterActor.create(wl.mon).then((c) => {
        if (!this.scene || wl.gone) { c.dispose(); return; }
        c.setPos(wl.actor.pos.x + rand(-3, 3), wl.actor.pos.z + rand(-3, 3), this);
        this.scene.add(c.obj);                // 影は入れない
        c.cloneAng = (i + 0.5) * Math.PI;
        wl.clones.push(c);
      });
    }
  }
  popClone(wl, c, quiet = false) {
    this.fx.burst(c.centerPos(), { color: 0xffe7a8, color2: 0xfff6d8, count: quiet ? 8 : 20, speed: 3, up: 2, size: 0.35, life: 0.6, shape: 2 });
    this.scene.remove(c.obj); c.dispose();
    wl.clones = wl.clones.filter((x) => x !== c);
    if (!quiet) { audio.sfx('dodge', { pitch: 1.4 }); this.fx.number(c.headPos(), 'まぼろし！', 'miss'); }
  }
  // コブミズ：2〜3頭のキャラバンで歩く
  async caravanSetup(wl) {
    wl.caravan = [wl]; wl.dir = Math.random() * 6.28; wl.state = 'lead';
    const n = Math.random() < 0.5 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      this.spawningFollower = (this.spawningFollower || 0) + 1;
      const f = await this.spawnWild('kobumizu').finally(() => { this.spawningFollower--; });
      if (!f || wl.gone) { if (f) this.despawn(f); continue; }
      f.follower = true; f.leader = wl; f.state = 'follow';
      f.actor.setPos(wl.actor.pos.x - Math.sin(wl.dir) * 2.4 * (i + 1), wl.actor.pos.z - Math.cos(wl.dir) * 2.4 * (i + 1), this);
      wl.caravan.push(f);
    }
  }

  /** 戦いが始まるときは、分身を消して、止めていた動きを戻す */
  async startBattle(wls, opt = {}) {
    for (const wl of wls) {
      if (wl.clones) for (const c of wl.clones.slice()) this.popClone(wl, c, true);
      if (wl.actor.model.current) wl.actor.model.current.paused = false;
      if (wl.sp.behavior === 'high_flyer' || wl.sp.behavior === 'fin_circle' || wl.sp.behavior === 'pit') wl.actor.yOffset = 0;
    }
    return super.startBattle(wls, opt);
  }

  despawn(wl) {
    if (wl.pit) { this.scene && this.scene.remove(wl.pit); this.pits = this.pits.filter((p) => p !== wl.pit); wl.pit = null; }
    if (wl.clones) { for (const c of wl.clones.slice()) this.popClone(wl, c, true); }
    if (wl.pedestal != null) { this.statueUsed.delete(wl.pedestal); if (this.catDecoys[wl.pedestal]) this.catDecoys[wl.pedestal].visible = true; wl.pedestal = null; }
    super.despawn(wl);
  }

  wildBehavior(wl, dt, { d, running }) {
    const a = wl.actor, s = wl.sp, P = this.player;
    const night = periodOf(S.world.hour) === 'night';
    switch (s.behavior) {
      case 'statue': {
        if (wl.state === 'statue') {
          if (night) this.fromStatue(wl);
          else if (d < 6 && this.hintOnce('statue')) this.hud.hint('ただの石像……？ 頭の布の模様が、ほかの像とちがう。<b>夜になると動きだす</b>らしい', 4);
          return true;
        }
        if (!night && wl.pedestal != null && wl.state !== 'flee') { this.toStatue(wl); return true; }
        return false;
      }
      case 'coffin': {
        if (wl.state === 'doze') {
          a.yOffset = 0.15 + Math.sin(engine.time * 1.6 + a.pos.x) * 0.06;
          if (running && d < 9) {
            this.alertMark(wl);
            this.fx.burst(a.centerPos(), { color: 0xefe4cc, count: 14, speed: 2, up: 1.5, size: 0.35, life: 0.5 });
            if (this.hintOnce('coffin')) this.hud.hint('マキマキは驚いて棺に隠れてしまった！ <b>足音を立てずに</b>近づこう', 4);
            this.despawn(wl);
            return true;
          }
          if (Math.random() < dt * 0.3 && a.lockT <= 0) a.once('idle2');
          return true;
        }
        return false;
      }
      case 'pit': {
        if (wl.state === 'lurk') {
          const food = itemCount('nut') > 0 || itemCount('trap_box') > 0;
          a.yOffset += ((food && d < 9 ? 0.0 : -0.38) - a.yOffset) * Math.min(1, dt * 3);
          if (Math.random() < dt * 1.5) this.fx.burst(a.pos.clone().setY(a.pos.y + 0.1), { color: 0xd8b880, count: 1, speed: 1, up: 1.2, size: 0.3, life: 0.4 });
          if (d < 3.4 + a.radius && !this.busyNow() && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 6) && !(food && d < 9)) {
            // すりばちに引きずりこまれる
            P.move(a.pos.x - P.pos.x, a.pos.z - P.pos.z, 2.2, dt, this);
            wl.t += dt;
            if (wl.t > 0.7) { a.yOffset = 0; this.alertMark(wl); this.startBattle([wl], { surprise: 'すりばちに引きずりこまれた！ <b>スナアギト</b>だ！' }); }
            else if (this.hintOnce('pit')) this.hud.hint('足もとの砂が流れていく……！ <b>すりばち</b>だ！', 2.5);
          } else wl.t = 0;
          wl.noEngage = !(food && d < 9);
          return true;
        }
        return false;
      }
      case 'fin_circle': {
        if (wl.state === 'circle') {
          // 背びれだけ出して、プレイヤーのまわりを回る（港の中や会話中は、自分の縄張りへもどる）
          wl.ang += dt * 0.5;
          const R = 7.5;
          const safe = this.safeAt(P.pos.x, P.pos.z) || this.busyNow();
          const cx = safe ? wl.home.x : P.pos.x, cz = safe ? wl.home.z : P.pos.z;
          const tx = cx + Math.cos(wl.ang) * R, tz = cz + Math.sin(wl.ang) * R;
          if (d < 34 || safe) a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed * 1.4, dt, this);
          if (Math.random() < dt * 4) this.fx.burst(a.pos.clone().setY(a.pos.y + 0.05), { color: 0xd8b880, count: 1, speed: 0.8, up: 0.6, size: 0.28, life: 0.4 });
          if (d < 12 && !safe && this.hintOnce('fin')) this.hud.hint('砂の上に<b>背びれ</b>……！ 止まると真下から跳びかかってくる', 4);
          if (!safe && d < 10 && this.stillT > 1.6 && this.partnerOk() && !this.nearRest(P.pos.x, P.pos.z, 6)) {
            a.yOffset = 0; wl.under = false; wl.noEngage = false;
            this.alertMark(wl);
            this.startBattle([wl], { ambush: true });
            return true;
          }
          if (wl.t <= 0) { wl.state = 'surface'; wl.t = 5; wl.noEngage = false; if (a.lockT <= 0) a.once('skill'); this.fx.burst(a.pos, { color: 0xd8b880, color2: 0xc9a46a, count: 16, speed: 3, up: 3, size: 0.4, life: 0.6 }); }
          return true;
        }
        if (wl.state === 'surface') {
          a.yOffset += (0 - a.yOffset) * Math.min(1, dt * 4);
          a.faceTo(P.pos.x, P.pos.z);
          if (wl.t <= 0) { wl.state = 'circle'; wl.noEngage = true; wl.t = rand(14, 22); a.yOffset = -0.48; if (a.model.has('dig')) a.once('dig'); }
          return true;
        }
        return false;
      }
      case 'high_flyer': {
        if (wl.state === 'high') {
          wl.ang += dt * 0.25;
          const tx = wl.home.x + Math.cos(wl.ang) * 9, tz = wl.home.z + Math.sin(wl.ang) * 9;
          a.move(tx - a.pos.x, tz - a.pos.z, a.walkSpeed * 0.8, dt, this);
          a.yOffset += (4.2 + Math.sin(engine.time + a.pos.x) * 0.4 - a.yOffset) * Math.min(1, dt * 1.5);
          if (S.world.weather === 'sand') wl.t = Math.max(wl.t, 3);
          if (d < 20 && this.hintOnce('jutan')) this.hud.hint('空に絨毯のようなエイが飛んでいる。<b>高すぎて届かない</b>……低く降りてくるのを待とう', 4);
          if (wl.t <= 0) { wl.state = 'low'; wl.t = rand(6, 8); wl.noEngage = false; }
          return true;
        }
        if (wl.state === 'low') {
          a.yOffset += (0.0 - a.yOffset) * Math.min(1, dt * 1.8);
          if (running && d < 7) { wl.state = 'high'; wl.noEngage = true; wl.t = rand(10, 16); this.alertMark(wl); return true; }
          if (wl.t <= 0) { wl.state = 'high'; wl.noEngage = true; wl.t = rand(12, 20); }
          return false;
        }
        return false;
      }
      case 'slider': {
        if (wl.state === 'slide') {
          a.move(wl.slideDir.x, wl.slideDir.z, a.runSpeed * 1.35, dt, this);
          if (Math.random() < 0.7) this.fx.burst(a.pos.clone().setY(a.pos.y + 0.1), { color: 0xe8c890, color2: 0xc9a46a, count: 2, speed: 1.2, up: 0.8, size: 0.3, life: 0.5 });
          if (wl.t <= 0) { wl.state = 'pause'; wl.t = 3.2; a.speedNow = 0; if (a.model.has('frill')) a.once('frill'); }
          return true;
        }
        if (wl.state === 'pause') {
          a.faceTo(P.pos.x, P.pos.z);
          if (wl.t <= 0) { wl.state = 'wander'; wl.t = rand(2, 4); }
          return true;
        }
        if (d < 10 && (running || d < 5) && wl.state !== 'flee') {
          const dx = a.pos.x - P.pos.x, dz = a.pos.z - P.pos.z, l = Math.hypot(dx, dz) || 1;
          wl.slideDir = new THREE.Vector3(dx / l, 0, dz / l);
          wl.state = 'slide'; wl.t = 1.6; this.alertMark(wl);
          if (a.model.has('skill')) a.once('skill', { speed: 1.4 });
          if (this.hintOnce('slide')) this.hud.hint('スナスベリはおなかで<b>すべって逃げる</b>。止まったところをねらおう', 4);
          return true;
        }
        return false;
      }
      case 'ball_roller': {
        // 玉の通り道（正面）に立つと止まる。横や後ろから近づくと転がして逃げる
        const toP = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
        const front = Math.abs(angleDiff(a.yaw, toP)) < 0.6;
        if (d < 4.5 && front) { a.speedNow = 0; wl.state = 'blocked'; if (a.lockT <= 0 && Math.random() < dt) a.once('idle2'); if (this.hintOnce('ball')) this.hud.hint('玉の前に立ったら、コガネダマがあわてて止まった！', 3); return true; }
        if (d < 6 && !front && wl.state !== 'flee') { wl.state = 'flee'; wl.t = 2.4; this.alertMark(wl); return false; }
        if (wl.state === 'blocked') wl.state = 'wander';
        return false;
      }
      case 'mirage': {
        const cl = wl.clones || [];
        cl.forEach((c, i) => {
          c.cloneAng += dt * 0.5;
          const tx = a.pos.x + Math.cos(c.cloneAng) * 3.2, tz = a.pos.z + Math.sin(c.cloneAng) * 3.2;
          c.move(tx - c.pos.x, tz - c.pos.z, a.runSpeed * 0.6, dt, this);
          c.update(dt, this);
          c.shadow.visible = false;
          if (c.dist(P) < 2.4 + c.radius || this.dispelOn() && c.dist(P) < 14) {
            this.popClone(wl, c, false);
            if (this.dispelOn()) { if (this.hintOnce('dispel')) this.hud.hint('蜃気楼ランタンの光で、分身が消えた！', 3); }
            else if (this.hintOnce('clone')) this.hud.hint('分身だった！ <b>足もとに影がある1体</b>が本物', 4);
          }
        });
        if (cl.length && !this.hotNoon()) for (const c of cl.slice()) this.popClone(wl, c, true);
        return false;
      }
      case 'caravan': {
        if (wl.follower) {
          const L = wl.leader;
          if (!L || L.gone || L.state === 'battle') { wl.follower = false; wl.state = 'wander'; return false; }
          const idx = L.caravan.indexOf(wl);
          const prev = L.caravan[idx - 1] || L;
          const dx = prev.actor.pos.x - a.pos.x, dz = prev.actor.pos.z - a.pos.z, dd = Math.hypot(dx, dz);
          if (L.state === 'flee') { a.move(a.pos.x - P.pos.x, a.pos.z - P.pos.z, a.runSpeed, dt, this); return true; }
          if (dd > 2.4) a.move(dx, dz, a.walkSpeed * (dd > 4 ? 1.3 : 0.6), dt, this); else a.speedNow = 0;
          return true;
        }
        if (wl.state === 'lead') {
          if (Math.random() < dt * 0.2) wl.dir += rand(-0.6, 0.6);
          a.move(Math.sin(wl.dir), Math.cos(wl.dir), a.walkSpeed * 0.45, dt, this);
          const back = wl.caravan[wl.caravan.length - 1];
          // 前の方の魔獣に近づくと、みんな逃げる（最後尾にうしろから近づけばよい）
          for (const m of wl.caravan) {
            if (m === back && wl.caravan.length > 1) continue;
            if (m.gone || m.actor.dist(P) > 6.5) continue;
            const toP = Math.atan2(P.pos.x - wl.actor.pos.x, P.pos.z - wl.actor.pos.z);
            if (Math.abs(angleDiff(wl.dir, toP)) < 2.0) { wl.state = 'flee'; wl.t = 4; this.alertMark(wl); if (this.hintOnce('caravan')) this.hud.hint('キャラバンが逃げてしまった！ <b>最後の1頭にうしろから</b>近づこう', 4); break; }
          }
          return true;
        }
        return false;
      }
      case 'freeze_watched': {
        // 見られていると、ただのサボテンのふり（しばらくすると、がまんできずに動く）
        const cf = new THREE.Vector3(); this.camera.getWorldDirection(cf);
        const vx = a.pos.x - this.camera.position.x, vz = a.pos.z - this.camera.position.z, vl = Math.hypot(vx, vz) || 1;
        const watched = d < 16 && (vx * cf.x + vz * cf.z) / vl > 0.93;
        if (watched && wl.holdT == null) wl.holdT = 4.5;
        if (!watched) wl.holdT = null;
        if (watched && wl.holdT > 0) {
          wl.holdT -= dt;
          wl.noEngage = true; a.speedNow = 0;
          if (a.model.current) a.model.current.paused = true;
          if (d < 9 && this.hintOnce('cactus')) this.hud.hint('ただのサボテン……？ じっと見ていると、<b>がまんできずに動きだす</b>かも', 4);
          return true;
        }
        if (a.model.current) a.model.current.paused = false;
        if (watched && wl.holdT <= 0 && !wl.wiggled) { wl.wiggled = true; this.alertMark(wl, '！'); if (a.lockT <= 0) a.once('idle2'); }
        wl.noEngage = false;
        return false;
      }
      default: return false;
    }
  }

  // ---------------------------------------------------------------- 戦闘まわり
  /** 暑い昼は水の技が弱く火の技が強い。夜の冷えこみは水の技が強く火の技が弱い */
  elemBoost(elem) {
    const per = periodOf(S.world.hour);
    if (this.hotNoon()) return elem === 'fire' ? 1.1 : elem === 'water' ? 0.9 : 1;
    if (per === 'night') return elem === 'water' ? 1.1 : elem === 'fire' ? 0.9 : 1;
    return 1;
  }
  nearSpring(pos) { return this.L.pools.some((P) => Math.hypot(pos.x - P.center[0], pos.z - P.center[1]) < P.r + 3.5); }

  onCaptured(mon, target, battle) {
    const wl = this.battleWilds?.find((x) => x.actor === target.actor);
    if (wl) { wl.gone = true; this.wilds = this.wilds.filter((x) => x !== wl); this.actors = this.actors.filter((a) => a !== wl.actor); if (wl.pit) { this.scene.remove(wl.pit); wl.pit = null; } }
    refreshQuest(this);
    if (!S.flags.w3clear && worldCleared(3)) {
      S.flags.w3clear = true;
      addItem('lantern_w3', 5);
      addTitle('砂海の旅人');
      save();
      setTimeout(() => this.hud.hint('サブラの砂海の魔獣を<b>ぜんぶ</b>捕まえた！ 記念に<b>蜃気楼ランタン</b>を5つもらった（称号「砂海の旅人」）', 6), 3200);
    }
    this.speciesHint();
  }
  /** 扉に要る種類がそろったら知らせる（捕まえたとき・野生を倒したとき） */
  speciesHint() {
    const need = this.W.doorSpecies || 5;
    if (this.w3Caught() >= need && !S.flags.hints.w3gate) {
      S.flags.hints.w3gate = true;
      setTimeout(() => this.hud.hint(this.tabletsN() >= 3 ? `${need}種類そろった！ <b>王墓の扉</b>が開くはず…` : `世界3の魔獣を${need}種類倒した！ あとは<b>太陽の石版</b>（${this.tabletsN()}/3）`, 5), 2500);
    }
  }

  weatherHint(w) {
    const msgs = { sunny: 'じりじりと日ざしが照りつける。昼すぎには蜃気楼が出るかも…', wind: '乾いた風が吹いてきた。空のエイが風に乗って集まってくる。', sand: '砂嵐だ！ 前がよく見えない。砂の中を泳ぐ背びれに気をつけて。' };
    if (!this.battle && msgs[w]) this.hud.hint(msgs[w], 4);
  }

  // ---------------------------------------------------------------- 蜃気楼・オアシス・毒沼
  updateMirage(dt) {
    const on = this.hotNoon() && !this.dispelOn();
    this.mirageK += ((on ? 1 : 0) - this.mirageK) * Math.min(1, dt * 0.6);
    this.mirageMat.uniforms.uA.value = this.mirageK;
    const P = this.player.pos;
    this.L.mirages.forEach((M, i) => {
      const m = this.mirageMeshes[i];
      if (!m) return;
      const d = Math.hypot(P.x - M.center[0], P.z - M.center[1]);
      if (d < M.r + 4 && this.mirageK > 0.3 && !this.mirageGone[i]) {
        this.mirageGone[i] = 1;
        if (this.hintOnce('mirage')) this.hud.hint('泉……？ 近づいたら消えてしまった。<b>蜃気楼</b>だ！', 3.5);
      }
      if (d > 40) this.mirageGone[i] = 0;
      const want = this.mirageK > 0.02 && !this.mirageGone[i];
      m.visible = want;
      if (want) m.scale.setScalar(1 + Math.sin(engine.time * 1.3 + i) * 0.03);
    });
    this.hud.mini.classList.toggle('storm', S.world.weather === 'sand');
  }
  /** オアシスの水につかると、魔獣たちが少しずつ元気になる。毒沼にふれると体力が減る */
  updateWaters(rdt) {
    const P = this.player;
    const w = P.inWater;
    if (w && w.pool) {
      this.oasisT += rdt;
      if (this.oasisT >= 1) {
        this.oasisT = 0;
        let any = false;
        for (const m of partyMons()) {
          const mx = maxHp(m), c = curHp(m);
          if (c >= mx) continue;
          const n = Math.min(mx, c + mx * 0.05);
          m.hp = n >= mx ? null : Math.round(n);
          any = true;
        }
        if (any) { this.refreshPartnerHud(); if (this.partner) this.fx.rise(this.partner.pos, { color: 0xb6ff7a, count: 6, radius: 0.6 }); if (this.hintOnce('oasis')) this.hud.hint('ひんやり……。オアシスの水につかっていると、<b>魔獣たちが少しずつ元気になる</b>', 4); }
      }
    } else this.oasisT = 0;
    if (this.inPoison(P.pos.x, P.pos.z)) {
      this.poisonT += rdt;
      if (Math.random() < 0.3) this.fx.burst(P.pos.clone().setY(P.pos.y + 0.2), { color: 0x8ad04a, color2: 0xb07cff, count: 1, speed: 0.8, up: 1.2, size: 0.3, life: 0.5 });
      if (this.poisonT >= 1) {
        this.poisonT = 0;
        const m = activeMon();
        if (m && curHp(m) > 1) {
          const dmg = Math.max(1, Math.round(maxHp(m) * 0.04));
          m.hp = Math.max(1, curHp(m) - dmg);
          this.refreshPartnerHud();
          if (this.partner) { this.partner.model.flash(0x8ad04a, 0.8, 6); this.fx.number(this.partner.headPos(), String(dmg), 'resist'); }
        }
        if (this.hintOnce('poison')) this.hud.hint('毒沼だ！ <b>魔獣の体力が減っていく</b>。早く出よう', 3.5);
      }
    } else this.poisonT = 0;
  }
  updateAmbient(rdt) {
    this.ambT -= rdt;
    if (this.ambT > 0) return;
    this.ambT = 0.15;
    const P = this.player.pos;
    for (const Q of this.L.poison) {
      if (Math.hypot(P.x - Q.center[0], P.z - Q.center[1]) > 50 || Math.random() > 0.5) continue;
      const a = Math.random() * 6.28, r = Math.random() * Q.r;
      this.fx.rise(new THREE.Vector3(Q.center[0] + Math.cos(a) * r, Q.level, Q.center[1] + Math.sin(a) * r), { color: Math.random() < 0.5 ? 0x9a6ad0 : 0x8ad04a, count: 1, radius: 0.2, size: 0.6, life: 1.6, speed: 0.6 });
    }
    // 熱気のゆらめき（暑い昼）・砂ぼこり（風の日）
    if (this.hotNoon() && Math.random() < 0.5) {
      const a = Math.random() * 6.28, r = rand(8, 26);
      this.fx.rise(new THREE.Vector3(P.x + Math.cos(a) * r, this.groundAt(P.x + Math.cos(a) * r, P.z + Math.sin(a) * r) + 0.2, P.z + Math.sin(a) * r), { color: 0xfff4d8, count: 1, radius: 0.3, size: 1.2, life: 1.4, speed: 0.9 });
    }
  }

  // ---------------------------------------------------------------- ボス：王墓の黄金蠍スコルレクス
  async spawnBoss() {
    const lv = this.W.bossLv || 24;
    const mon = createMonster('scorlex', { level: lv, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species.scorlex.skills.slice(1);
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.setPos(this.bossPos.x, this.bossPos.z, this);
    a.face(this.pts.bossRot, true);
    a.addTo(this.scene);
    a.model.play('sleep', { fade: 0 });
    a.lockT = 1e9;
    this.actors.push(a);
    this.boss = { actor: a, mon };
    a.model.root.traverse((o) => { if (o.isMesh && o.name === 'scorlex_disk_glow') this.diskMesh = o; });
    this.bossCol = this.colliders.addDyn(this.bossPos.x, this.bossPos.z, 2.8, 'boss');
    this.bossZz = this.fx.mark(() => a.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
  }
  async bossIntro() {
    if (this.bossState !== 'sleep') return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。オアシスで休んでから来よう', 3.5);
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
        // 暗い王墓：天井から砂がさらさらと落ちる
        const k = Math.min(1, t / 2.6);
        cam.position.set(C.x + fwd.x * (15 - k * 4) + side.x * 3, C.y + 3.6 - k * 1.2, C.z + fwd.z * (15 - k * 4) + side.z * 3);
        cam.lookAt(C.x, C.y + 0.8, C.z);
        if (Math.random() < 0.3) this.fx.burst(new THREE.Vector3(C.x + rand(-6, 6), C.y + 8, C.z + rand(-6, 6)), { color: 0xd8b880, count: 3, speed: 0.4, up: -2, size: 0.3, life: 1.6, gravity: 2 });
      } else if (cut === 2) {
        cam.position.set(C.x + fwd.x * 4.6 + side.x * 0.4, C.y + 1.4, C.z + fwd.z * 4.6 + side.z * 0.4);
        cam.lookAt(C.x + fwd.x * 1.2, C.y + 0.9, C.z + fwd.z * 1.2);
      } else if (cut === 3) {
        cam.position.set(C.x + fwd.x * 12 - side.x * 4, C.y + 1.6, C.z + fwd.z * 12 - side.z * 4);
        cam.lookAt(C.x, C.y + 1.8, C.z);
      } else {
        const a = A.yaw + t * 0.4;
        cam.position.set(C.x + Math.sin(a) * 14, C.y + 4.2, C.z + Math.cos(a) * 14);
        cam.lookAt(C.x, C.y + 1.6, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('rumble');
    await W(2600);
    if (!skip.on) {
      // 紫の目が4つ、順番に光る
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      for (let i = 0; i < 4; i++) setTimeout(() => { audio.sfx('seal', { pitch: 0.7 + i * 0.1 }); this.fx.burst(A.headPos().setY(A.pos.y + 1.0), { color: 0xa774ff, count: 8, speed: 1.5, up: 0.5, size: 0.3, life: 0.5 }); }, 250 + i * 380);
      await W(1900);
    }
    if (!skip.on) {
      // 砂の中から立ち上がり、旗布が広がる。しっぽの円盤が輝く
      cut = 3; t = 0;
      A.model.play('wake', { loop: false, force: true });
      this.fx.burst(A.pos.clone().setY(A.pos.y + 0.4), { color: 0xd8b880, color2: 0xc9a46a, count: 50, speed: 7, up: 5, size: 0.6, life: 1.2 });
      await W(600);
      audio.sfx('roar', { pitch: 0.8 }); engine.shake(0.5, 1.2);
      await W(1400);
    }
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    audio.bgm('boss3');
    banner('王墓の黄金蠍', 'スコルレクス', 2.4);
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
    const T = this.L.tomb;
    const center = new THREE.Vector3(T.center[0], 0, T.center[1]);
    const b = new Battle(this, { kind: 'boss', center, radius: T.arenaR, enemies: [{ actor: A, mon: this.boss.mon }], canCapture: false, canFlee: true, bgm: 'boss3', onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    this.battleWilds = [];
    const e = this.pts.doorIn;
    this.player.setPos(e[0], e[2], this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos((e[0] * 2 + A.pos.x) / 3, (e[2] * 2 + A.pos.z) / 3, this);
    this.bossPoisoned = false; this.bossStops = 0;
    this.prevWeather = null;
    await b.start();
    this.hud.hint('はさみと毒針に注意！ <b>しっぽの円盤が紫に光ったら、3回攻撃</b>して大技を止めよう', 4.5);
  }
  onBossPhase2() {
    // 砂嵐（視界がせまくなる）
    this.prevWeather = S.world.weather;
    this.sky.setWeather('sand');
    audio.sfx('rumble');
  }
  onWeakPoint(b, f, on) {
    if (this.diskMesh) this.diskMesh.scale.setScalar(on ? 1.35 : 1);
    for (const m of f.actor.model.mats) { m.userData.u.uRim.value = on ? 0.9 : 0.32; m.userData.u.uRimColor.value.set(on ? '#c8a0ff' : '#ffffff'); }
  }
  onWeakStop() { this.bossStops = (this.bossStops || 0) + 1; S.flags.w3stops = (S.flags.w3stops || 0) + 1; }

  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.onWeakPoint(battle, f, false);
    this.hud.setMode('cinema');
    A.model.play('down', { loop: false, force: true }); A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.7 });
    await wait(900);
    bigWord('黄金蠍が砂に伏した！');
    const firstWin = !bossBeaten(3);
    (S.flags.bossWorld ||= {})[3] = true;
    S.flags.multiBoard3 = true;
    battle.giveRewards();
    const titles = [];
    if (addTitle('王墓を開いた者')) titles.push('王墓を開いた者');
    if (!this.bossPoisoned && addTitle('毒に染まらぬ者')) titles.push('毒に染まらぬ者');
    if ((S.flags.w3stops || 0) >= 3 && addTitle('日蝕を止めた者')) titles.push('日蝕を止めた者');
    save();
    await wait(1800);
    this.hud.setMode('none');
    if (firstWin) await this.hud.talk(['王墓の奥で、古い封印がほどける音がした。', '──街の世界4のワープ装置の封印がとけた！', '──街の掲示板に「幻の都」のうわさが張り出された！（2〜4人で挑むマルチボス）', '──闘技場で「銀ランク」の昇格戦に挑めるようになった！']);
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '弱った黄金蠍が、じっとこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const { runCapture } = C;
      const res = await runCapture(this, battle, f);
      caught = res.success;
      if (caught) { S.flags.boss3Caught = true; res.mon.appearance.scale = 0.42; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!caught) {
      await this.hud.talk(['スコルレクスは砂の中へもぐり、王墓の底へと消えていった……。', '（また祭壇に来れば、何度でも挑戦できます）']);
      this.fx.rise(A.pos, { color: 0xffd45a, count: 40, radius: 2.4 });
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
    if (this.prevWeather) { this.sky.setWeather(S.world.weather); this.prevWeather = null; }
    const sleepAgain = () => {
      const A = this.boss.actor;
      A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.pts.bossRot, true);
      A.model.play('sleep', { fade: 0.3, force: true }); A.lockT = 1e9;
      for (const m of A.model.mats) { m.userData.u.uRim.value = 0.32; m.userData.u.uRimColor.value.set('#ffffff'); }
      if (this.diskMesh) this.diskMesh.scale.setScalar(1);
      this.bossCol.on = true; this.bossState = 'sleep';
      if (this.bossZz) this.bossZz.remove();
      this.bossZz = this.fx.mark(() => A.headPos(), 'Zz', 'zz');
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
    if (res === 'boss' || (!this.boss && res !== 'lose')) this.bossState = 'none';
    this.refreshPartnerHud();
    refreshQuest(this);
    this.setGoal(null);
  }
  async onBossDefeat(origActive) {
    this.cinema = true;
    this.hud.setMode('cinema');
    await wait(600);
    bigWord('目の前が真っ暗になった…');
    await wait(1400);
    const r = await this.hud.talk([{ who: '', text: '王墓の黄金蠍に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して祭壇の前から）', '休み場へもどる'] }]);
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
    audio.bgm('boss3');
    audio.sfx('roar', { pitch: 0.8 });
    banner('もう一度', '王墓の黄金蠍スコルレクス', 1.6);
    await wait(1000);
    this.bossState = 'battle';
    this.startBossBattle();
  }

  // ---------------------------------------------------------------- 地図
  makeFieldMap() {
    const L = this.L;
    const half = 120, size = 1024;
    const top = this.renderTopMap({ cx: 0, cz: 0, half, size, bg: '#d8b880' });
    this.makeMinimap((g, P, s, hasTop) => {
      const ring = (p, col, r) => { g.strokeStyle = col; g.beginPath(); g.arc(...P(p[0], p[2]), r * s, 0, Math.PI * 2); g.stroke(); };
      if (hasTop) {
        g.lineWidth = 0.9 * s;
        ring(L.points.warp, '#ffd45a', 3.4);
        ring(L.points.door, '#a774ff', 3.0);
        return;
      }
      g.fillStyle = '#e2b878'; g.fillRect(0, 0, 512, 512);
      g.strokeStyle = '#b8905a'; g.lineWidth = 4 * s; g.lineJoin = 'round'; g.beginPath();
      L.route.forEach((p, i) => (i ? g.lineTo(...P(p[0], p[1])) : g.moveTo(...P(p[0], p[1])))); g.stroke();
      g.fillStyle = '#6ac8d8'; for (const Q of L.pools) { g.beginPath(); g.arc(...P(Q.center[0], Q.center[1]), Q.r * s, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#8a5ac0'; for (const Q of L.poison) { g.beginPath(); g.arc(...P(Q.center[0], Q.center[1]), Q.r * s, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#c9a274'; g.beginPath(); g.arc(...P(L.tomb.center[0], L.tomb.center[1]), L.tomb.r * s, 0, Math.PI * 2); g.fill();
    }, top ? size : 512, (top ? size : 512) / (half * 2), { top });
    this.miniDots = () => {
      if (S.world.weather === 'sand') return [];          // 砂嵐で地図が乱れる
      const regs = restList(this.worldNo);
      const d = this.rests.map((r) => ({ x: r.pos[0], z: r.pos[2], c: r.always || regs.includes(r.id) ? '#9ae8e0' : '#8a8a80', r: 2.6 }));
      this.pts.tablets.forEach((t, i) => { if (!S.flags.w3tablets[i]) d.push({ x: t[0], z: t[2], c: '#ffd45a', r: 2.4 }); });
      for (const w of this.wilds) if (!w.gone && !w.hidden && !w.under && w.actor.dist(this.player) < 40) d.push({ x: w.actor.pos.x, z: w.actor.pos.z, c: '#ff6a5a', r: 2.2 });
      return d;
    };
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    const P = this.player;
    if (P.speedNow < 0.1 && !this.battle && !this.busyNow()) this.stillT += rdt; else this.stillT = 0;
    if (this.lastWeather === 'sand' && S.world.weather !== 'sand') this.sandEndT = 40;
    this.lastWeather = S.world.weather;
    if (this.sandEndT > 0) this.sandEndT -= rdt;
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
      if (!S.flags.w3door && this.doorReady()) {
        const f = this.pts.doorFront;
        if (Math.hypot(P.pos.x - f[0], P.pos.z - f[2]) < 12) this.openDoor();
      }
      if (this.boss && this.bossState === 'sleep' && S.flags.w3door && P.dist(this.boss.actor) < 15) this.bossIntro();
      this.updateWaters(rdt);
    }
    // ボス戦：一度でも「どく」になったか（称号「毒に染まらぬ者」）
    if (this.battle && this.bossState === 'battle') { for (const a of this.battle.allies) if (a.hasStatus('poison')) this.bossPoisoned = true; }
    this.fieldTick(dt);
    this.updateMirage(dt);
    this.updateAmbient(rdt);
    if (P.inWater && P.speedNow > 0.5 && Math.random() < 0.25) this.fx.burst(P.pos.clone().setY(P.inWater.level), { color: 0xcfefff, count: 2, speed: 1.2, up: 1.5, size: 0.18, life: 0.4 });
    const per = periodOf(S.world.hour);
    if (per !== this.lastPeriod) {
      this.lastPeriod = per;
      if (!this.battle && this.bossState !== 'battle' && this.bossState !== 'intro') audio.bgm(this.fieldBgm());
      if (per === 'night' && this.hintOnce('night')) this.hud.hint('夜になった。冷えこむ砂の上を、石像の子猫が歩きだす……', 4);
    }
    this.sky.setTime(S.world.hour);
    if (!this.prevWeather) this.sky.setWeather(S.world.weather);
    this.sky.update(dt, engine.time, this.player.pos);
    this.props.update(this.camera.position, this.player.pos);
    const dim = 0.8 + this.sky.night * 0.45;
    if (this.props.mats.glow.userData.u.uDim) this.props.mats.glow.userData.u.uDim.value = dim;
    if (this.mats.glow.userData.u.uDim) this.mats.glow.userData.u.uDim.value = dim;
    if (this.waterU) { this.waterU.uT.value = engine.time; this.waterU.uNight.value = this.sky.night * 0.6; }
    this.poisonMat.uniforms.uT.value = engine.time;
    this.mirageMat.uniforms.uT.value = engine.time;
    this.wind = this.sky.windK;
  }

  async exit() {
    for (const wl of this.wilds) { if (wl.zz) wl.zz.remove(); if (wl.alert) wl.alert.remove(); if (wl.clones) for (const c of wl.clones) { this.scene.remove(c.obj); c.dispose(); } }
    for (const p of this.pits) this.scene.remove(p);
    this.clearTraps();
    if (this.bossZz) this.bossZz.remove();
    this.hud.mini.classList.remove('storm');
    this.poisonMat.dispose(); this.mirageMat.dispose();
    document.body.classList.remove('letterbox');
    this.baseExit();
  }
}
