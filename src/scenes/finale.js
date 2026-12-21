// 版7.6 ラスボス「蝕の神殿」：蝕の魔皇ノクスヴァルト（世界8のボスをたおすと、世界8の嘆きの尖塔の台に「蝕の門」が開く）
//   ・戦場は tools/blender/build_finale.py（assets/models/env/finale.glb・worlds/finale/layout.json）、魔皇は species/noxvald.py
//   ・戦いはふつうのボス戦（Battle kind 'boss'・Lv100）。段階は場面が体力を見て進める：
//       HP 2/3 以下 → 第2段階「光輪が燃える」（弾が速く・多く、次の技は固有の「蝕滅の大剣」）
//       HP 1/3 以下 → 第3段階「蝕」（空が闇にのまれ、箱の中は灯のまわりしか見えない duelDark。次の技は「黒日の星落とし」）
//   ・勝つと黒い太陽が晴れる（はじめての勝ちはエンディングの会話と称号「蝕を祓いし者」）→ 捕獲の問いかけ
//   ・負けたら「もう一度挑む」か「門の外へもどる」。魔皇は場面に入るたびに、また眠っている（何度でも挑める）
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { makeToon } from '../core/toon.js';
import { WorldScene } from '../game/world.js';
import { Sky } from '../world/sky.js';
import { setupStatic } from '../world/props.js';
import { FlatGround } from '../world/terrain.js';
import { MonsterActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB } from '../game/data.js';
import { S, partyMons, save, addTitle, totalLanterns, setActive } from '../game/state.js';
import { createMonster, healFull } from '../game/monster.js';
import { banner, bigWord } from '../ui/hud.js';
import { wait } from '../core/util.js';
import { go } from '../main.js';
import { refreshQuest } from '../game/story.js';

const BOSS_ID = 'noxvald';
const BOSS_LV = 100;
const HP_MULT = 1.05;        // 性格・成長・個体差を固定した上で、世界8のボス（平均）の約1.15倍の体力・約1.1倍の攻撃（ボットの試験で調整）
const NAME = 'ノクスヴァルト';
const TITLE = '蝕の魔皇';
const WIN_TITLE = '蝕を祓いし者';
const WAKE_R = 10.5;         // ここまで近づくと目をさます
let layoutP = null;
const getLayout = () => (layoutP ||= fetch('worlds/finale/layout.json', { cache: 'no-cache' }).then((r) => r.json()));

export class FinaleScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    const L = await getLayout();
    this.L = L;
    await this.baseEnter({ bounds: L.play, boundsShape: 'circle', timeFlow: false });
    this.sky = new Sky(this.scene, { hour: 22, weather: 'calm', fogNear: 90, fogFar: 330, palette: 'abyss', violet: true, embers: true, rain: false, leaves: false, fireflies: false });
    this.sky.bloodTarget = 0.75;
    const g = await loadGLB('assets/models/env/finale.glb');
    if (!this.scene) return;
    this.root = g.scene.clone(true);
    this.mats = setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    // 光る物と、動かす物は自分の材質に
    this.fallMat = this.makeFallMaterial();
    this.ringMat = makeToon({ glow: 1, rim: 0 });
    this.sunMat = makeToon({ glow: 1, rim: 0 }); this.sunMat.fog = false;
    this.sunDiskMat = makeToon({ rim: 0 }); this.sunDiskMat.fog = false;
    this.crackMat = makeToon({ glow: 1, rim: 0 });
    this.rocks = [];
    this.sunParts = [];
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const n = o.name;
      if (n === 'fin_falls_trans') { o.material = this.fallMat; o.renderOrder = 1; o.frustumCulled = false; }
      else if (/^fin_ring_glow/.test(n)) o.material = this.ringMat;
      else if (/^fin_cracks_glow/.test(n)) o.material = this.crackMat;
      else if (/^fin_sun_glow/.test(n)) { o.material = this.sunMat; o.frustumCulled = false; this.sunParts.push(o); }
      else if (/^fin_sun_nol/.test(n)) { o.material = this.sunDiskMat; o.frustumCulled = false; this.sunParts.push(o); }
      const m = /^fin_rock(\d)/.exec(n);
      if (m) this.rocks.push({ o, y0: o.position.y, ph: +m[1] * 1.7, amp: 0.5 + (+m[1] % 3) * 0.25 });
    });
    for (const c of L.colliders || []) this.colliders.add(c[0], c[1], c[2]);
    this.ground = new FlatGround((x, z) => (Math.hypot(x, z) < L.r + 0.3 ? 0 : -8));
    this.bossPos = new THREE.Vector3(L.boss[0], 0, L.boss[1]);
    this.player.setPos(L.pad[0], L.pad[1] - 1.8, this);
    this.player.face(Math.PI, true);
    this.placePartner();
    this.rig.yaw = 0; this.rig.pitch = 0.26; this.rig.maxDist = 13; this.rig.dist = 10; this.rig.snap(this.player.pos);
    this.camRadius = 32;          // ふちの外は空：カメラは外へ出てよい
    this.showClock = false;
    this.hud.setClock('');
    this.miniBg = '#241a2e';
    this.addInteract({ x: L.pad[0], z: L.pad[1], r: 2.2, label: '門の外へもどる', action: () => this.leave() });
    this.phase = 1; this.eclipse = 0; this.clear = 0; this.flare = 0;
    this.bossState = 'none';
    audio.bgm('temple');
    await this.spawnBoss();
    if (!this.scene) return;
    this.fx.pillar(this.player.pos.clone(), { color: 0xc8a0ff, height: 8, radius: 1.8, life: 1.4 });
    audio.sfx('warp');
    setTimeout(() => this.scene && banner('ラスボス', '蝕の神殿', 2.6), 700);
    if (!S.flags.finaleSeen) setTimeout(() => this.firstTalk(), 2400);
  }

  /** 滝：上から下へ流れるすじ（下ほど消える） */
  makeFallMaterial() {
    return new THREE.ShaderMaterial({
      fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uT: { value: 0 } },
      vertexShader: /* glsl */`varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`uniform float uT; varying vec3 vW;
        #include <fog_pars_fragment>
        void main(){
          float a = atan(vW.z, vW.x) * 60.0;
          float lane = sin(a * 1.7 + sin(a * 0.31) * 2.0) * 0.5 + 0.5;
          float f = fract((vW.y + uT * 8.0) * 0.06 + lane * 0.4);
          float streak = smoothstep(0.6, 1.0, f) * 0.7 + lane * 0.25;
          float bot = smoothstep(-34.0, -6.0, vW.y);
          vec3 col = mix(vec3(0.58, 0.66, 0.92), vec3(1.0), streak);
          gl_FragColor = vec4(col, (0.42 + streak * 0.45) * bot);
          #include <fog_fragment>
        }`,
    });
  }

  async firstTalk() {
    if (!this.scene || this.battle || this.cinema || this.bossState !== 'sleep') return;
    S.flags.finaleSeen = true; save();
    await this.hud.talk([
      'くずれた石のアーチにかこまれた、宙に浮かぶ神殿。空には、紅い光の輪をまとった黒い太陽が浮かんでいる。',
      '神殿のまんなかで、大剣を地につき立てた鎧の魔皇が、ひざをついて眠っている……。',
      { who: '', text: '（近づくと戦いが始まる。入口の光の輪で、門の外へもどれる）' },
    ]);
  }

  // ---------------------------------------------------------------- 魔皇
  async spawnBoss() {
    const mon = createMonster(BOSS_ID, { level: BOSS_LV, grade: 'S', kind: 'boss', shiny: false, mutation: false, app: { hue: 0, scale: 1, pattern: 0, parts: {}, shiny: false, mutation: false } });
    mon.stats.learned = DB.species[BOSS_ID].skills.slice(1);
    // ラスボスは毎回同じ強さに（性格・成長のちがいで体力が最大1.4倍ほどぶれるので、ふつうの値に固定）
    mon.stats.nature = 'plain'; mon.stats.growth = 'normal'; mon.stats.iv = { hp: 12, atk: 12 };
    const a = await MonsterActor.create(mon);
    if (!this.scene) { a.dispose(); return; }
    a.addTo(this.scene);
    this.actors.push(a);
    this.boss = { actor: a, mon };
    this.haloMat = null;
    a.model.root.traverse((o) => { if (o.isMesh && /^noxvald_halo_glow/.test(o.name)) this.haloMat = o.material; });
    this.bossSleep();
  }
  bossSleep() {
    const A = this.boss.actor;
    A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.L.bossRot || 0, true);
    A.yOffset = 0; A.baseAnim = 'idle';
    if (A.model.has('sleep')) A.model.play('sleep', { loop: true, fade: 0.3, force: true }); else A.model.play('down', { loop: false, force: true });
    A.lockT = 1e9;
    if (this.bossZz) this.bossZz.remove();
    this.bossZz = this.fx.mark(() => A.headPos(), 'Zz', 'zz');
    this.bossState = 'sleep';
  }
  async bossIntro(short = false) {
    if (this.bossState !== 'sleep' && !short) return;
    this.bossState = 'intro';
    if (!(await this.ensureHealthyPartner())) {
      this.bossState = 'sleep';
      this.hud.hint('魔獣たちがみんなたおれている。門の外の浄火台で休んでから来よう', 3.5);
      return;
    }
    if (!this.scene || !this.boss) return;
    const A = this.boss.actor;
    this.cinema = true; this.hud.setMode('cinema');
    document.body.classList.add('letterbox');
    const skip = { on: false };
    const onTap = () => { skip.on = true; };
    window.addEventListener('pointerdown', onTap);
    const C = A.pos.clone();
    let t = 0, cut = 1;
    this.cineUpdate = (dt) => {
      t += dt;
      const cam = this.camera;
      if (cut === 1) {
        // 入口から：黒い太陽の下で眠る魔皇へ、ゆっくり近づく
        const k = Math.min(1, t / 3.2);
        cam.position.set(Math.sin(0.5 - k * 0.5) * 6, 3.2 + (1 - k) * 4, C.z + 26 - k * 10);
        cam.lookAt(C.x, C.y + 6 + (1 - k) * 8, C.z - 20 * (1 - k));
      } else if (cut === 2) {
        cam.position.set(C.x + 2.6, C.y + 2.4, C.z + 6.2);
        cam.lookAt(C.x, C.y + 3.0, C.z);
      } else if (cut === 3) {
        cam.position.set(C.x - 3.2, C.y + 1.0, C.z + 11);
        cam.lookAt(C.x, C.y + 4.4, C.z);
      } else {
        const ang = t * 0.28 - 0.4;
        cam.position.set(C.x + Math.sin(ang) * 17, C.y + 5.2, C.z + Math.cos(ang) * 17);
        cam.lookAt(C.x, C.y + 3, C.z);
      }
    };
    const W = async (ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (skip.on || !this.scene) return; await wait(50); } };
    audio.bgm(null);
    audio.sfx('rumble');
    if (!short) await W(3200);
    if (!skip.on) {
      cut = 2; t = 0;
      if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
      if (A.model.has('wake')) A.model.play('wake', { loop: false, force: true });
      audio.sfx('shake', { pitch: 0.45 });
      this.flare = 1;
      await W(2400);
    }
    if (!skip.on) {
      cut = 3; t = 0;
      if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
      audio.sfx('roar', { pitch: 0.5 }); engine.shake(0.55, 1.3);
      this.fx.burst(C.clone().setY(C.y + 4), { color: 0xb070ff, color2: 0xff3a4a, count: 90, speed: 11, up: 3, size: 0.6, life: 1.6, gravity: -1 });
      this.fx.ring(C, { color: 0xff4a3a, radius: 15, life: 1.0, width: 0.5 });
      this.sky.lightning();
      await W(2000);
    }
    window.removeEventListener('pointerdown', onTap);
    if (!this.scene) return;
    cut = 4; t = 0;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    audio.bgm('final');
    banner(TITLE, NAME, 2.4);
    await W(1600);
    document.body.classList.remove('letterbox');
    if (!this.scene) return;
    this.hud.setMode('none');
    await this.hud.talk(short ? [{ who: NAME, text: 'まだ立ち上がるか……。よかろう、何度でも来るがいい！' }] : [
      { who: NAME, text: '……八つの門をこえて来たか。小さき魔獣使いよ。' },
      { who: NAME, text: '魔竜王ネザリオンを闇へさそったのは、このわたしだ。黒い太陽「蝕」は、やがて八つの世界の昼を食べつくす。' },
      { who: NAME, text: 'おまえと魔獣たちの絆とやらで、この蝕を晴らせるか……ためしてみよ！' },
    ]);
    if (!this.scene) return;
    this.cineUpdate = null; this.cinema = false;
    this.hud.setMode('explore');
    this.bossState = 'battle';
    this.startBossBattle();
  }
  async startBossBattle() {
    const A = this.boss.actor;
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    A.lockT = 0; A.yOffset = 0; A.baseAnim = 'idle';
    A.setPos(this.bossPos.x, this.bossPos.z, this); A.face(this.L.bossRot || 0, true);
    A.model.play('idle', { fade: 0.3, force: true });
    this.phase = 1; this.eclipse = 0; this.flare = 0;
    const b = new Battle(this, { kind: 'boss', center: new THREE.Vector3(0, 0, 0), radius: this.L.play - 2, enemies: [{ actor: A, mon: this.boss.mon }],
      canCapture: false, canFlee: true, bgm: 'final', enemyHpMult: HP_MULT, onEnd: (res) => this.onBossBattleEnd(res, b) });
    this.battle = b;
    const e = this.L.pad;
    this.player.setPos(e[0], e[1] - 5, this);
    this.player.faceTo(A.pos.x, A.pos.z, true);
    this.partner.setPos(e[0] + 1.6, e[1] - 6.5, this);
    await b.start();
    if (!this.scene || this.battle !== b) return;
    this.hud.hint('大剣（衝撃）・黒翼の羽根（雨）・ルーンの光輪（光の線）に注意！ HPが減ると、魔皇はさらに本気になる', 5);
  }
  /** 体力を見て段階を進める（battle には段階のしくみがないので、場面が見る） */
  watchPhase() {
    const b = this.battle, f = b && b.enemies && b.enemies[0];
    if (!f || !f.alive || f.hp <= 0) return;
    const r = f.hpRatio();
    if (this.phase === 1 && r <= 2 / 3) {
      this.phase = 2;
      f.nextSkill = 'shokumetsunotaiken';
      this.flare = 1;
      this.sky.lightning();
      audio.sfx('roar', { pitch: 0.55 }); audio.sfx('boom', { pitch: 0.8 });
      this.fx.burst(f.actor.centerPos().setY(f.actor.pos.y + 4.4), { color: 0xffe2a0, color2: 0xff6a3a, count: 60, speed: 9, up: 2, size: 0.5, life: 1.3, gravity: -0.5 });
      this.hud.hint('背中の光輪が燃えあがった！ 魔皇の攻撃が速くなる', 3.5);
    } else if (this.phase === 2 && r <= 1 / 3) {
      this.phase = 3;
      f.nextSkill = 'kokujitsunohoshi';
      this.sky.doomTarget = 1;
      audio.sfx('rumble'); audio.sfx('thunder', { pitch: 0.6 });
      this.fx.ring(f.actor.pos, { color: 0x6a2a9a, radius: this.L.play, life: 1.4, width: 0.6 });
      this.hud.hint('黒い太陽が空をおおった！ 箱の中は、灯のまわりしか見えない', 4);
    }
  }
  // 戦いの場面フック（battle.js が呼ぶ）
  duelDiff() { return this.phase >= 3 ? { spd: 1.12, cnt: 1.16 } : this.phase === 2 ? { spd: 1.08, cnt: 1.12 } : { spd: 1.04, cnt: 1.06 }; }
  duelDark() { return this.phase >= 3 && this.battle ? 110 : 0; }

  async onBossDefeated(battle, f) {
    const A = this.boss.actor;
    this.hud.setMode('cinema');
    this.phase = 1;
    A.yOffset = 0; A.baseAnim = 'idle';
    if (A.model.has('stun')) A.model.play('stun', { loop: true, force: true }); else A.model.play('down', { loop: false, force: true });
    A.lockT = 1e9;
    audio.sfx('roar', { pitch: 0.65 });
    audio.bgm(null);
    await wait(900);
    if (!this.scene) return;
    bigWord('蝕の魔皇をたおした！');
    const firstWin = !S.flags.finalWin;
    S.flags.finalWin = true;
    S.flags.finalWins = (S.flags.finalWins || 0) + 1;
    battle.giveRewards();
    const titles = [];
    if (addTitle(WIN_TITLE)) titles.push(WIN_TITLE);
    if ((battle.stat?.hits || 0) === 0 && addTitle('蝕を見きった者')) titles.push('蝕を見きった者');
    save();
    // 黒い太陽が晴れる
    this.sky.doomTarget = 0; this.sky.bloodTarget = 0;
    this.clearing = true;
    audio.sfx('rainbow');
    await wait(2200);
    if (!this.scene) return;
    audio.bgm('ending');
    this.hud.setMode('none');
    if (firstWin) {
      await this.hud.talk([
        '黒い太陽のまわりの紅い光が、ゆっくりと消えていく。床のひびの光も、静かにさめていった。',
        '蝕がとけ、黒い太陽のうしろから、まぶしい本物の太陽があらわれた。八つの世界の空に、朝の光がもどっていく……。',
        { who: NAME, text: '……見事だ、魔獣使いよ。おまえと魔獣たちの絆は、蝕の闇よりも強かった。' },
        { who: NAME, text: 'わたしは長いあいだ、だれにも負けぬ強さだけを求めてきた。……ともに戦う者がいる強さを、はじめて知ったぞ。' },
        '──テイマーズ・オンライン 第2部、クリア！ おめでとう！',
        '（このあとも、ランク戦・マルチボス・レイド・図鑑あつめを楽しもう。蝕の魔皇には、蝕の門から何度でも挑めます）',
      ]);
    } else {
      await this.hud.talk(['黒い太陽が晴れ、神殿にまぶしい光がさしこんだ。']);
    }
    if (!this.scene) return;
    if (titles.length) await this.hud.talk([`称号「${titles.join('」「')}」を手に入れた！`]);
    if (!this.scene) return;
    const C = await import('../game/capture.js');
    const r = await this.hud.talk([{ who: '', text: '魔皇は大剣をおろし、しずかにこちらを見ている。捕獲に挑戦する？（ランタンは1回だけ。' + C.oddsText(this, battle, f) + '）', choices: ['挑戦する', 'やめておく'] }]);
    if (!this.scene) return;
    battle.canCapture = true;
    let caught = false;
    if (r === 0 && totalLanterns() > 0) {
      f.defeated = false; f.hp = Math.max(1, Math.round(f.maxHp * 0.08)); f.state = 'down'; f.downT = 99; f.ko = 1;
      const res = await C.runCapture(this, battle, f);
      if (!this.scene) return;
      caught = res.success;
      if (caught) { S.flags.finalCaught = true; res.mon.appearance.scale = 0.34; save(); }
    } else if (r === 0) {
      await this.hud.talk(['ランタンがない！ 街のランタン工房で買ってこよう。']);
    }
    if (!this.scene) return;
    if (!caught) {
      await this.hud.talk([{ who: NAME, text: 'また会おう、魔獣使い。……次は、もっと強くなって来い。' }, '（蝕の門から入りなおせば、何度でも挑めます）']);
      if (!this.scene) return;
      this.fx.burst(A.pos.clone().setY(A.pos.y + 3), { color: 0xb070ff, color2: 0xffe0a0, count: 60, speed: 8, up: 6, size: 0.6, life: 1.4, gravity: -1 });
      audio.sfx('gust');
      if (A.model.has('roar')) A.model.play('roar', { loop: false, force: true });
      const t0 = performance.now();
      await new Promise((res) => { const step = () => { const k = (performance.now() - t0) / 1100; A.yOffset = k * k * 22; if (k < 1 && this.scene) requestAnimationFrame(step); else res(); }; step(); });
      if (!this.scene) return;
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
    this.phase = 1;
    if (!this.clearing) { this.sky.doomTarget = 0; }
    audio.bgm(this.clearing ? 'ending' : 'temple');
    if (res === 'flee' && this.boss) {
      this.bossSleep();
      const e = this.L.pad;
      this.player.setPos(e[0], e[1] - 1.8, this);
      this.player.face(Math.PI, true);
      this.placePartner();
      this.bossState = 'calm';           // 入口の近くまでもどるまで起こさない
    }
    if (res === 'lose') {
      if (this.boss) this.bossSleep(); else this.bossState = 'none';
      this.onBossDefeat(b.origActive);
    }
    if (res === 'boss' || (!this.boss && res !== 'lose')) this.bossState = 'none';
    this.refreshPartnerHud();
    refreshQuest(this);
  }
  async onBossDefeat(origActive) {
    this.cinema = true;
    this.hud.setMode('cinema');
    await wait(600);
    if (!this.scene) return;
    bigWord('目の前が真っ暗になった…');
    await wait(1400);
    if (!this.scene) return;
    const r = await this.hud.talk([{ who: '', text: '蝕の魔皇に負けてしまった…。どうする？', choices: ['もう一度挑む（回復して）', '門の外へもどる'] }]);
    if (!this.scene) return;
    for (const m of partyMons()) healFull(m);
    if (origActive && S.monsters[origActive] && S.active !== origActive) { setActive(origActive); await this.spawnPartner(); }
    save();
    if (r !== 0 || !this.boss) { await engine.fade(true); this.cinema = false; go('world8', { from: 'finale' }); return; }
    await engine.fade(true);
    if (!this.scene) return;
    const e = this.L.pad;
    this.player.setPos(e[0], e[1] - 5, this);
    this.player.faceTo(this.bossPos.x, this.bossPos.z, true);
    this.placePartner();
    this.rig.yaw = 0;
    this.rig.snap(this.player.pos);
    await wait(200);
    await engine.fade(false);
    if (!this.scene) return;
    this.cinema = false;
    this.refreshPartnerHud();
    this.bossState = 'sleep';
    this.bossIntro(true);
  }

  leave() {
    if (this.battle || this.cinema) return;
    audio.sfx('warp');
    save();
    this.cinema = true;
    this.fx.pillar(this.player.pos.clone(), { color: 0xc8a0ff, height: 8, radius: 1.8, life: 1.2 });
    setTimeout(() => go('world8', { from: 'finale' }), 500);
  }

  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    if (!this.scene) return;
    const T = engine.time;
    this.sky.update(dt, T, this.player.pos);
    this.fallMat.uniforms.uT.value = T;
    for (const r of this.rocks) r.o.position.y = r.y0 + Math.sin(T * 0.6 + r.ph) * r.amp;
    // 紋の輪・床のひび・黒い太陽の光（段階と、晴れたあと）
    const busy = this.cinema || this.menuOpen || this.hud.talking;
    if (this.battle) this.watchPhase();
    this.flare = Math.max(0, this.flare - dt * 0.35);
    const ph = this.battle ? this.phase : 1;
    const eTarget = this.clearing ? 0 : ph >= 3 ? 1 : 0;
    this.eclipse += (eTarget - this.eclipse) * Math.min(1, dt * 0.8);
    if (this.clearing) this.clear = Math.min(1, this.clear + dt * 0.25);
    const pulse = 0.5 + 0.5 * Math.sin(T * (ph >= 2 ? 3.2 : 1.6));
    this.ringMat.userData.u.uDim.value = (0.7 + 0.5 * pulse + this.flare * 0.8 + (ph >= 2 ? 0.3 : 0)) * (1 - this.clear * 0.6);
    this.crackMat.userData.u.uDim.value = (0.85 + 0.25 * pulse + this.eclipse * 0.4) * (1 - this.clear * 0.75);
    // 黒い太陽：晴れると金色の太陽に
    const su = this.sunMat.userData.u, sd = this.sunDiskMat.userData.u;
    su.uDim.value = (1 + this.eclipse * 0.5 + this.flare * 0.4) * (1 + this.clear * 0.6);
    su.uTint.value.setRGB(1, 1 - this.eclipse * 0.4 + this.clear * 0.2, 1 - this.eclipse * 0.5 + this.clear * 0.4);
    sd.uFlashColor.value.set('#fff2c0'); sd.uFlash.value = this.clear;
    for (const o of this.sunParts) o.scale.setScalar(1 + this.eclipse * 0.18);
    if (this.clear > 0) this.sky.setTime(22 + this.clear * 10.5);     // 夜 → 朝（8時半）
    // 魔皇の光輪（第2段階から燃える）
    if (this.haloMat && this.boss) {
      const hu = this.haloMat.userData.u;
      hu.uDim.value = 1 + (ph >= 2 ? 0.6 + 0.3 * pulse : 0) + this.flare * 0.8;
      hu.uTint.value.set(ph >= 2 ? '#ffb070' : '#ffffff');
    }
    // 第3段階：足もとから黒いもや・ときどき紫の稲光
    this._fxT = (this._fxT || 0) - dt;
    if (this.battle && ph >= 3 && this._fxT <= 0) {
      this._fxT = 0.3;
      for (let k = 0; k < 2; k++) {
        const an = Math.random() * 6.28, r = Math.sqrt(Math.random()) * (this.L.play - 1);
        this.fx.rise(new THREE.Vector3(Math.cos(an) * r, 0.1, Math.sin(an) * r), { color: 0x3a1a52, count: 1, radius: 0.5, size: 0.9, life: 1.8, speed: 0.8 });
      }
      if (Math.random() < 0.05) { this.sky.lightning(); audio.sfx('thunder', { pitch: 0.7 }); }
    }
    // 近づくと目をさます
    if (this.boss && !this.battle && !busy) {
      const P = this.player.pos, d = Math.hypot(P.x - this.bossPos.x, P.z - this.bossPos.z);
      if (this.bossState === 'sleep' && d < WAKE_R) this.bossIntro();
      else if (this.bossState === 'calm' && Math.hypot(P.x - this.L.pad[0], P.z - this.L.pad[1]) < 4.5) this.bossState = 'sleep';
    }
  }

  async exit() {
    document.body.classList.remove('letterbox');
    if (this.bossZz) { this.bossZz.remove(); this.bossZz = null; }
    this.baseExit();
  }
}
