// 闘技場：受付キーナ（ランク戦・昇格戦）、ダンとの練習試合、練習試合（野生の魔獣）
import * as THREE from 'three';
import { engine } from '../core/engine.js';
import { audio } from '../core/audio.js';
import { loadGLB } from '../core/assets.js';
import { WorldScene } from '../game/world.js';
import { Sky } from '../world/sky.js';
import { setupStatic } from '../world/props.js';
import { FlatGround } from '../world/terrain.js';
import { HumanActor, MonsterActor } from '../game/actors.js';
import { Battle } from '../game/battle.js';
import { DB, charUrl } from '../game/data.js';
import { S, partyMons, save, activeMon, setActive, beginSandbox, endSandbox } from '../game/state.js';
import { createMonster, healFull, monName } from '../game/monster.js';
import { arenaDanIntro, arenaDanWin, arenaDanLose, refreshQuest } from '../game/story.js';
import { buildTeam, recordResult, needPoints } from '../game/rank.js';
import * as PV from '../game/pvp.js';
import * as BT from '../game/bet.js';
import { DuelLink } from '../net/pvp.js';
import { PvpBattle } from '../game/duel_pvp.js';
import { banner, bigWord } from '../ui/hud.js';
import { portraits } from '../ui/portrait.js';
import { pick, wait } from '../core/util.js';
import { go } from '../main.js';
import { ELCOL } from '../game/battle.js';

const KINA = { x: 3.6, z: 10.0 };
const FOE = { x: 0, z: -12.6 };
const npcFace = (id) => portraits.get('face:' + id, charUrl(id), { frame: 'face', size: 192, yaw: 0.25 });

export class ArenaScene extends WorldScene {
  async enter(params = {}) {
    this.params = params;
    await this.baseEnter({ bounds: 14.6, boundsShape: 'circle', timeFlow: true });
    this.sky = new Sky(this.scene, { hour: S.world.hour, weather: S.world.weather === 'fog' ? 'sunny' : S.world.weather, fogNear: 80, fogFar: 260, fireflies: false });
    const g = await loadGLB('assets/models/env/arena.glb');
    this.root = g.scene.clone(true);
    setupStatic(this.root, { outline: 0.03 });
    this.scene.add(this.root);
    this.ground = new FlatGround();
    this.dan = await HumanActor.create('dan', {});
    this.dan.setPos(FOE.x, FOE.z, this);
    this.dan.face(0, true);
    this.dan.addTo(this.scene);
    this.npcs.push(this.dan);
    // 受付キーナ（入口の近く・試合表の板を持っている）
    this.kina = await HumanActor.create('kina', {});
    this.kina.setPos(KINA.x, KINA.z, this);
    this.kina.faceTo(0, 0, true);
    this.kina.addTo(this.scene);
    this.npcs.push(this.kina);
    this.colliders.add(KINA.x, KINA.z, 0.45);
    npcFace('kina'); npcFace('dan');
    this.player.setPos(0, 8.6, this);
    this.player.face(Math.PI, true);
    if (this.partner) { this.partner.setPos(0.9, 6.6, this); this.partner.face(Math.PI, true); }
    this.rig.yaw = 0; this.rig.pitch = 0.62; this.rig.maxDist = 9.5; this.rig.minDist = 4.5; this.rig.dist = 7; this.rig.snap(this.player.pos);
    this.camRadius = 13.2;      // カメラは観客席の壁の内側

    this.addInteract({ x: 0, z: 13.6, r: 2.4, label: '出る', action: () => this.leave() });
    this.addInteract({ x: 0, z: -10.5, r: 3.2, label: '話す', action: () => this.danMenu(), show: () => !this.foe });
    this.addInteract({ x: KINA.x, z: KINA.z, r: 2.5, label: '話す', action: () => this.kinaTalk() });
    this.showClock = false;
    this.hud.setClock('');
    audio.bgm('arena');
    audio.sfx('cheer');
    refreshQuest(this);
    setTimeout(() => (params.mode === 'dan' ? this.danMatch(true) : this.menu()), 700);
  }

  /** 入ったとき：チュートリアル中はダン、それ以外は受付のキーナが声をかける */
  menu() {
    if (this.battle) return;
    if (!S.flags.tutorialDone) return this.danMenu();
    return this.kinaTalk();
  }

  async kinaTalk() {
    if (this.battle || this.busyTalk) return;
    this.busyTalk = true;
    try {
      const face = await npcFace('kina');
      const who = 'キーナ';
      this.kina.faceTo(this.player.pos.x, this.player.pos.z);
      this.kina.once('talk');
      // 近くにいたら、主人公の肩ごしにキーナを映す
      if (this.kina.dist(this.player) < 7) {
        const yf = Math.atan2(KINA.x - this.player.pos.x, KINA.z - this.player.pos.z);
        this.player.face(yf);
        this.rig.yaw = yf + Math.PI + 0.42; this.rig.pitch = 0.4; this.rig.dist = 6.4;
      }
      if (!S.flags.hints.kinaIntro) {
        S.flags.hints.kinaIntro = true;
        await this.hud.talk([
          { who, face, text: 'ようこそ闘技場へ！ わたしは受付のキーナ。試合の案内なら、わたしにおまかせ！' },
          { who, face, text: 'ここでは「ランク戦」ができるの。見習い→銅→銀→金→王者。練習相手に勝ってランクポイントを100ためると、門番に挑めるよ！' },
          { who, face, text: '相手の魔獣使いは、魔獣を2〜3体出してくるからね。左上の仲間の顔を押すと交代できるの。眠っちゃった子もすぐ交代！' },
          { who, face, text: '門番に勝つと昇格！ 称号と、すてきなごほうびがもらえるよ。さあ、どの試合にする？' },
        ]);
        refreshQuest(this);
      }
      // はじめて開いたときの案内（対戦・賭け）
      if (PV.friendOpen() && !S.flags.hints.pvpIntro) {
        S.flags.hints.pvpIntro = true;
        await this.hud.talk([
          { who, face, text: 'それと、新しく「プレイヤー対戦」が始まったの！ ほかの魔獣使いと、3体どうしで真剣勝負！' },
          { who, face, text: '試合ではみんなレベル50にそろえるから、育て方と作戦しだい。フレンド対戦は6文字の合言葉で、友だちとすぐ遊べるよ。' },
          { who, face, text: 'ランク戦と週末大会は、闘技王に勝ったら開くの。闘技場杯は、いつでもNPC7人と勝ち抜き戦ができるよ！' },
        ]);
      }
      if (BT.betOpen() && !S.flags.hints.betIntro) {
        S.flags.hints.betIntro = true;
        await this.hud.talk([
          { who, face, text: '観戦席では、だいたい3分ごとにNPCどうしの試合があるの。どっちが勝つか、ゲームのお金で賭けられるよ！' },
          { who, face, text: '倍率はレートと相性と調子から、わたしがその場で計算！ 1回に賭けられるのは、持っているお金の10%か5,000Gの少ないほう。1日20,000Gまでね。' },
        ]);
      }
      const opts = [['rank', 'ランク戦'], PV.friendOpen() && ['pvp', '対戦・大会'], BT.betOpen() && ['bet', '賭け（観戦席）'], ['dan', 'ダンと試合'], ['practice', '練習試合（野生）'], ['leave', '街へ戻る']].filter(Boolean);
      const r = await this.hud.talk([{ who, face, text: pick(['次の試合、どうする？', '今日も試合日和だね！ どれにする？', 'ランク戦、いつでも受け付けてるよ！', '次の試合、あなたはどっちに賭ける？']), choices: opts.map((o) => o[1]) }]);
      this.busyTalk = false;
      const k = opts[r] && opts[r][0];
      if (k === 'rank') this.openRankBoard();
      else if (k === 'pvp') this.openPvpBoard();
      else if (k === 'bet') this.openBetBoard();
      else if (k === 'dan') this.danMatch(false);
      else if (k === 'practice') this.practice();
      else if (k === 'leave') this.leave();
    } finally { this.busyTalk = false; }
  }

  // ---------------------------------------------------------------- プレイヤー対戦・大会
  async openPvpBoard(tab = null) {
    if (this.battle || this.betShow) return;
    this.menuOpen = true;
    const { openPvp } = await import('../ui/pvp.js');
    openPvp(this, { tab, onMatch: (m) => { this.menuOpen = false; this.pvpMatch(m); }, onClose: () => { this.menuOpen = false; } });
  }

  /** 対戦の相手の魔獣の姿（決まった位置・向き） */
  async spawnOpponentAt(mon, x, z, yaw) {
    const a = await MonsterActor.create(mon);
    a.setPos(x, z, this);
    a.face(yaw, true);
    a.addTo(this.scene);
    this.actors.push(a);
    this.fx.pillar(a.pos, { color: 0xffb84a, height: 4, life: 0.8 });
    return a;
  }

  /**
   * 対戦の試合：m = { mode, team, foe, room?, bracket? }
   *  room があれば人との試合（相手の画面とつなぐ）、なければ旅の魔獣使い（AI）・大会の相手
   */
  async pvpMatch(m) {
    if (this.battle) return;
    const copies = m.team.map((id) => S.monsters[id]).filter(Boolean).map((x) => PV.pvpCopy(x));
    if (!copies.length) return;
    const foe = m.foe;
    this.cinema = true;
    this.dan.setPos(-6.2, -10.8, this); this.dan.faceTo(0, 0, true);
    const look = foe.look || {};
    const foeA = await HumanActor.create('player', { hair: look.hair ?? 0, colors: { cloth: look.clothColor || '#4A4A58', hair: look.hairColor || '#2B2220' } });
    foeA.setPos(FOE.x, FOE.z, this); foeA.face(0, true); foeA.addTo(this.scene);
    this.npcs.push(foeA);
    this.foe = foeA;
    this.fx.pillar(foeA.pos, { color: m.room ? 0x9fe8ff : 0xfff3dd, height: 4.5, life: 0.9 });
    beginSandbox(copies);
    await this.spawnPartner();
    this.partner.setPos(0, 5.5, this); this.partner.face(Math.PI, true);
    this.player.setPos(0, 8.6, this); this.player.face(Math.PI, true);
    this.refreshPartnerHud();
    this.foeCam(foeA, true);
    foeA.once('wave');
    const MODE = { rank: 'ランク戦', rankAI: 'ランク戦', friend: 'フレンド対戦', cup: '闘技場杯', tour: '週末大会' };
    const sub = m.bracket ? `${MODE[m.mode]}　${PV.roundName(m.bracket.round)}` : MODE[m.mode];
    await banner(sub, `VS ${foe.title ? foe.title + ' ' : ''}${foe.name}`, 2.0);
    if (!m.room) await this.hud.talk([{ who: foe.name, text: pick(['いい試合にしよう！', 'レベル50どうし、手加減なしだよ！', '旅の途中で鍛えた子たち、見せてあげる！', 'よろしくね。負けないよ！']) }]);
    this.foeCam(foeA, false);
    foeA.once('command');
    const ctx = { m, foeA };
    // 対戦（版7.2〜）：毎ラウンド、おたがいにラウンドHP 1000で同じ攻撃をよける（src/game/duel_pvp.js）
    const link = m.room ? new DuelLink(m.room) : null;
    ctx.link = link;
    const b = new PvpBattle(this, { foe, foeTeam: foe.team, link, onEnd: (res) => this.onPvpEnd(res, b, ctx) });
    this.battle = b;
    this.cinema = false;
    await b.start();
    this.hud.fleeBtn.textContent = '降参';
    setTimeout(() => { if (this.battle === b) this.hud.hint(`毎ラウンド、おたがいに<b>ラウンドHP 1000</b>で同じ攻撃をよける。よけ終わった<b>残りの割合</b>で相手にダメージ！ `+ DB.bal.duel.pvpRounds + `ラウンドで決着しなければ、HPの割合で決まる`, 5); }, 1400);
  }

  async onPvpEnd(res, b, ctx) {
    const { m, foeA } = ctx;
    this.battle = null;
    b.destroy();
    if (ctx.link) { ctx.link.close(); m.room.close(); }
    this.hud.setMode('explore');
    this.hud.fleeBtn.textContent = 'にげる';
    this.hud.setClock('');
    for (const e of b.enemies) this.removeActor(e.actor, false);
    const result = res === 'win' ? 'win' : res === 'draw' ? 'draw' : 'lose';
    // 試合用の写しから、本当のパーティにもどす
    endSandbox();
    for (const x of partyMons()) healFull(x);
    await this.spawnPartner();
    this.partner.setPos(0.9, 6.6, this); this.partner.face(Math.PI, true);
    this.refreshPartnerHud();
    const rec = PV.recordPvp(m.mode, m.foe, result);
    if (result === 'win') { audio.sfx('cheer'); foeA.once('surprise'); this.player.once('cheer'); } else foeA.once('cheer');
    await wait(900);
    const lines = [];
    if (m.mode === 'rank' || m.mode === 'rankAI') lines.push(`レート ${rec.rate}（${rec.d >= 0 ? '+' : ''}${rec.d}）`);
    if (rec.gemUp) lines.push(`「${rec.gemUp.name}の段」に上がった！ 称号「${rec.gemUp.name}の段」を手に入れた！`);
    if (m.bracket) {
      const br = m.bracket;
      const adv = PV.advanceBracket(br, result === 'win' ? 'win' : 'lose');
      save();
      if (adv.next) lines.push(`${PV.roundName(br.round - 1)}を勝ちぬいた！ 次は${PV.roundName(br.round)}（VS ${adv.next.name}）`);
      else {
        const rew = PV.bracketReward(br);
        if (br.place === 1) { audio.jingle('win'); await banner('優勝！', m.mode === 'cup' ? '闘技場杯' : '週末大会', 2.4); }
        lines.push(br.place === 1 ? `優勝！ おめでとう！` : `${br.place === 2 ? '準優勝' : br.place === 4 ? 'ベスト4' : '1回戦で負けてしまった'}。優勝は ${adv.champion.name}。`);
        if (rew.length) lines.push(`ごほうび：${rew.join('・')}`);
      }
    }
    const head = result === 'win' ? `${m.foe.name}に勝った！` : result === 'draw' ? `${m.foe.name}と引き分け！` : `${m.foe.name}に負けてしまった…`;
    await this.hud.talk([{ who: '', text: [head, ...lines].join('\n') }]);
    if (!m.room) await this.hud.talk([{ who: m.foe.name, text: pick(result === 'win' ? ['まいった！ また旅の途中で会おう', 'つよいね…！ もっと鍛えてくるよ', 'いい作戦だった！'] : ['いい試合だったね！', 'また挑戦してね！', 'あと少しだったよ！']) }]);
    save();
    // 相手が帰って、ダンがもどる
    this.npcs = this.npcs.filter((n) => n !== foeA);
    this.removeActor(foeA);
    this.foe = null;
    this.dan.setPos(FOE.x, FOE.z, this); this.dan.face(0, true);
    await wait(400);
    this.openPvpBoard(m.mode === 'rankAI' ? 'rank' : m.mode);
  }

  // ---------------------------------------------------------------- 賭け（観戦席）
  async openBetBoard() {
    if (this.battle || this.betShow) return;
    this.menuOpen = true;
    const { openBet } = await import('../ui/bet.js');
    openBet(this, () => { this.menuOpen = false; });
  }

  /** 観戦：n 番目の試合を、闘技場のまんなかで見る（始まる前なら待つ） */
  async watchBet(n) {
    if (this.battle || this.betShow) return;
    const M = BT.betMatch(n);
    const script = BT.betScript(M);
    const { showBetBars } = await import('../ui/bet.js');
    const mk = (F) => createMonster(F.sp, { level: F.level, grade: 'B', kind: 'tamer', shiny: false, mutation: false });
    const show = { M, script, i: 0, mons: { a: mk(M.a), b: mk(M.b) }, actors: {}, hp: { a: 1, b: 1 }, tamers: [] };
    this.betShow = show;
    this.cinema = true; this.menuOpen = false;
    this.hud.setMode('none');
    // 主人公は観戦席（入口の近く）へ
    this.player.setPos(0, 11.6, this); this.player.face(Math.PI, true);
    if (this.partner) { this.partner.setPos(1.2, 11.2, this); this.partner.face(Math.PI, true); }
    this.dan.setPos(-6.2, -10.8, this); this.dan.faceTo(0, 0, true);
    // 選手（魔獣使い）と魔獣
    for (const [k, F, x] of [['a', M.a, -7.2], ['b', M.b, 7.2]]) {
      const t = await HumanActor.create('player', { hair: F.look.hair, colors: { cloth: F.look.clothColor, hair: F.look.hairColor } });
      t.setPos(x * 1.25, -2, this); t.faceTo(0, 0, true); t.addTo(this.scene);
      this.npcs.push(t); show.tamers.push(t);
      const a = await MonsterActor.create(show.mons[k]);
      a.setPos(x * 0.55, 0, this); a.faceTo(0, 0, true); a.addTo(this.scene);
      this.actors.push(a); show.actors[k] = a;
      a.home = new THREE.Vector3(x * 0.55, 0, 0);
    }
    if (this.betShow !== show) return;
    show.bars = showBetBars(M);
    // 観戦をやめるボタン
    const quit = document.createElement('button');
    quit.className = 'pill ghost betquit'; quit.textContent = '観戦をやめる';
    quit.addEventListener('click', () => this.endBetShow(true));
    document.getElementById('ui')?.appendChild(quit);
    show.quit = quit;
    // カメラ：2体のまんなかを、観戦席の高さから少し寄って映す（ゆっくり左右にゆれる）
    const look = new THREE.Vector3();
    this.cineUpdate = (rdt) => {
      const t = performance.now() / 1000;
      const A = show.actors.a.pos, B = show.actors.b.pos;
      const mx = (A.x + B.x) / 2, mz = (A.z + B.z) / 2, sep = Math.hypot(A.x - B.x, A.z - B.z);
      const back = 5.6 + sep * 0.55;
      look.lerp(new THREE.Vector3(mx, 0.9, mz), Math.min(1, (rdt || 0.016) * 3));
      this.camera.position.set(look.x + Math.sin(t * 0.1) * 1.6, 3.2 + sep * 0.18, look.z + back);
      this.camera.lookAt(look);
    };
    audio.sfx('cheer');
    const left = M.start - Date.now();
    if (left > 0) this.hud.toast(`試合開始まで ${Math.ceil(left / 1000)}秒。観戦席で待とう`, 2.4);
  }

  /** 観戦の毎フレーム：時計で決まった流れを再生する */
  updateBetShow(dt) {
    const S_ = this.betShow;
    if (!S_ || !S_.bars) return;
    const now = Date.now();
    const t = (now - S_.M.start) / 1000;
    const A = S_.actors.a, B = S_.actors.b;
    if (t < 0) {
      // 開始前：おたがい向かい合って待つ（帯のまんなかに残り秒数）
      for (const [x, y] of [[A, B], [B, A]]) x.faceTo(y.pos.x, y.pos.z);
      S_.wait = (S_.wait || 0) - dt;
      if (S_.wait <= 0) { S_.wait = 0.5; S_.bars.mid(`${Math.ceil(-t)}`); }
      return;
    }
    if (!S_.started) { S_.started = true; S_.bars.mid('VS'); audio.sfx('cheer'); bigWord('試合開始！', '#ffe27a'); }
    // 攻撃する側は、当たる少し前に相手のそばへ走る。待つあいだは、ゆっくり回りながら間合いをとる
    const ev = S_.script[S_.i];
    for (const [k, me, other] of [['a', A, B], ['b', B, A]]) {
      if (me.dead) continue;
      const dx0 = other.pos.x - me.pos.x, dz0 = other.pos.z - me.pos.z, d0 = Math.hypot(dx0, dz0) || 1;
      let want = null, spd = me.runSpeed;
      if (ev && ev.t - t < 1.8) {
        if (ev.by === k) {
          const reach = me.radius + other.radius + 0.8;
          want = new THREE.Vector3(other.pos.x - dx0 / d0 * reach, 0, other.pos.z - dz0 / d0 * reach);
          spd = Math.max(me.runSpeed * 1.4, (d0 - reach) / Math.max(0.3, ev.t - 0.45 - t));
        }
      } else {
        const ang = t * 0.18 + (k === 'a' ? Math.PI : 0);
        want = new THREE.Vector3(Math.cos(ang) * 3.4, 0, Math.sin(ang) * 2.2);
        spd = me.runSpeed * 0.7;
      }
      if (want) {
        const dx = want.x - me.pos.x, dz = want.z - me.pos.z, d = Math.hypot(dx, dz);
        if (d > 0.15 && me.lockT <= 0) me.move(dx, dz, Math.min(spd, d * 4), dt, this, { face: false }); else me.speedNow = 0;
      } else me.speedNow = 0;
      if (me.lockT <= 0) me.faceTo(other.pos.x, other.pos.z);
    }
    // できごと：攻撃の動き → 少しして当たる
    if (ev && t >= ev.t - 0.35 && !ev.swung) {
      ev.swung = true;
      const att = ev.by === 'a' ? A : B;
      att.once(att.model.has(ev.anim) ? ev.anim : 'attack1', { speed: 1.1 });
      if (ev.big) { audio.sfx('skill'); this.fx.pillar(att.pos, { color: ELCOL[DB.species[S_.mons[ev.by].species].element], height: 3, life: 0.6 }); } else audio.sfx('swing');
    }
    if (ev && t >= ev.t) {
      S_.i++;
      const att = ev.by === 'a' ? A : B, def = ev.by === 'a' ? B : A;
      const el = DB.species[S_.mons[ev.by].species].element;
      S_.hp.a = ev.hpA; S_.hp.b = ev.hpB;
      S_.bars.set(ev.hpA, ev.hpB);
      const dmg = Math.max(1, Math.round(ev.dmg * 420));
      this.fx.number(def.headPos(), String(dmg), ev.big ? 'crit' : '');
      this.fx.burst(def.centerPos(), { color: ELCOL[el] || 0xffffff, color2: 0xffffff, count: ev.big ? 20 : 12, speed: ev.big ? 6 : 4, up: 1.5, size: 0.32, life: 0.4, gravity: -4 });
      def.model.flash(0xffffff, 0.9, 7);
      audio.sfx(ev.big ? 'crit' : 'hit');
      const dx = def.pos.x - att.pos.x, dz = def.pos.z - att.pos.z, d = Math.hypot(dx, dz) || 1;
      def.setPos(def.pos.x + dx / d * 0.6, def.pos.z + dz / d * 0.6, this);
      const lose = (ev.by === 'a' ? ev.hpB : ev.hpA) <= 0;
      if (lose) {
        def.model.play('down', { loop: false, fade: 0.15, force: true }); def.lockT = 99; def.dead = true;
        att.once(att.model.has('joy') ? 'joy' : 'idle');
        audio.sfx('faint'); audio.sfx('cheer');
        const W = S_.M[S_.M.win];
        setTimeout(() => { if (this.betShow === S_) { banner('決着！', `${W.name}と${DB.species[W.sp].name}の勝ち！`, 2.2); } }, 600);
        setTimeout(() => this.endBetShow(false), 3600);
      } else def.once('hit', { speed: 1.2 });
    }
  }

  async endBetShow(quit) {
    const S_ = this.betShow;
    if (!S_) return;
    this.betShow = null;
    S_.bars && S_.bars.remove();
    S_.quit && S_.quit.remove();
    for (const k of ['a', 'b']) if (S_.actors[k]) this.removeActor(S_.actors[k], !quit);
    for (const t of S_.tamers) { this.npcs = this.npcs.filter((n) => n !== t); this.removeActor(t, false); }
    this.cineUpdate = null; this.cinema = false;
    this.hud.setMode('explore'); this.hud.setClock('');
    this.dan.setPos(FOE.x, FOE.z, this); this.dan.face(0, true);
    this.rig.yaw = 0; this.rig.pitch = 0.52; this.rig.dist = 8; this.rig.snap(this.player.pos);
    const got = BT.settleBets();
    for (const e of got) { audio.sfx(e.win ? 'coin' : 'error'); this.hud.toast(e.win ? `賭けに当たった！ +${e.pay.toLocaleString()}G` : `賭けははずれ…（−${e.amt.toLocaleString()}G）`, 2.6); }
    if (BT.needRest() && got.some((e) => !e.win)) {
      const face = await npcFace('kina');
      await this.hud.talk([{ who: 'キーナ', face, text: '負けが3回続いちゃったね…。少し休みませんか？ 魔獣たちと街を散歩するのもいいよ！' }]);
    }
    if (!quit) setTimeout(() => this.openBetBoard(), 700);
  }

  async openRankBoard() {
    if (this.battle) return;
    this.menuOpen = true;
    const { openRank } = await import('../ui/rank.js');
    openRank(this, { onPick: (opp) => { this.menuOpen = false; this.rankMatch(opp); }, onClose: () => { this.menuOpen = false; } });
  }

  async danMenu() {
    if (this.battle) return;
    const r = await this.hud.talk([{ who: 'ダン', text: 'よう！ どうする？', choices: ['ダンと試合', '練習試合（野生の魔獣）', 'やめる'] }]);
    if (r === 0) this.danMatch(false);
    else if (r === 1) this.practice();
  }

  async spawnOpponent(mon) {
    const a = await MonsterActor.create(mon);
    a.setPos(0, -6.5, this);
    a.face(0, true);
    a.addTo(this.scene);
    this.actors.push(a);
    this.fx.pillar(a.pos, { color: 0xffb84a, height: 4, life: 0.8 });
    return a;
  }
  removeActor(a, fx = true) {
    if (!a || !a.obj.parent) return;
    if (fx) this.fx.pillar(a.pos, { color: 0xffb84a, height: 3.2, life: 0.5 });
    a.removeFrom(this.scene); this.actors = this.actors.filter((x) => x !== a); a.dispose();
  }

  async danMatch(tutorial) {
    const lv = tutorial ? 4 : Math.max(4, (activeMon()?.stats.level || 5) + 1);
    const mon = createMonster('yarikabu', { level: lv, grade: 'A', kind: 'wild', shiny: false, mutation: false });
    mon.appearance.parts = { horn: 0 };
    this.dan.once('fist');
    await arenaDanIntro(this);
    const opp = await this.spawnOpponent(mon);
    await this.fight(opp, mon, { tutorial, dan: true });
  }

  async practice() {
    const pool = ['mamepon', 'soyomimi', 'kokedango', 'yarikabu', 'mitsumofu', 'sesera', 'tsukiyoga'];
    const id = pick(pool);
    const lv = Math.max(2, (activeMon()?.stats.level || 5) + Math.floor(Math.random() * 3) - 1);
    const mon = createMonster(id, { level: lv, grade: 'B', kind: 'wild' });
    await this.hud.talk([{ who: 'ダン', text: `練習相手は${DB.species[id].name}（Lv.${lv}）だ！ 闘技場の魔獣だから、捕まえるのはなしな！` }]);
    const opp = await this.spawnOpponent(mon);
    await this.fight(opp, mon, { tutorial: false, dan: false });
  }

  async fight(opp, mon, { tutorial, dan }) {
    for (const m of partyMons()) healFull(m);   // 試合の前に係の人が元気にしてくれる
    await this.spawnPartner();
    this.partner.setPos(0, 5.5, this);
    this.partner.face(Math.PI, true);
    banner(dan ? '練習試合' : '練習試合', dan ? 'VS ダン＆ヤリカブ' : `VS ${DB.species[mon.species].name}`, 1.8);
    await wait(900);
    // ダンのはじめての試合：相手の番は箱の中で灯を動かしてよける → こっちの番は「こうげき」
    const tut = tutorial ? {
      step: 0,
      onPhase: (b, name) => {
        if (name === 'dodge' && tut.step === 0) { tut.step = 1; this.hud.hint('ヤリカブの攻撃！ スティックで白い箱の中の<b>灯</b>を動かして、弾をよけよう', 4.5); }
        if (name === 'player' && tut.step === 1) { tut.step = 2; this.hud.hint('よけきったら<b>こっちの番</b>！ <b>こうげき</b>を押そう。3回に1回は固有の技で強く出るよ', 4.5); }
      },
    } : null;
    const b = new Battle(this, { kind: 'arena', center: new THREE.Vector3(0, 0, 0), radius: 11.5, enemies: [{ actor: opp, mon }], canCapture: false, canFlee: !tutorial, tutorial: tut, onEnd: (res) => this.onFightEnd(res, b, opp, { tutorial, dan }) });
    this.battle = b;
    await b.start();
    this.hud.fleeBtn.textContent = '降参';
  }

  async onFightEnd(res, b, opp, { tutorial, dan }) {
    this.battle = null;
    b.destroy();
    this.hud.setMode('explore');
    this.hud.fleeBtn.textContent = 'にげる';
    this.removeActor(opp, false);
    if (res === 'win' || res === 'capture') { audio.sfx('cheer'); if (dan) this.dan.once('surprise'); S.flags.arenaWins = (S.flags.arenaWins || 0) + 1; }
    else if (dan) this.dan.once('cheer');
    await this.afterMatchHeal(b);
    await wait(600);
    if (dan) {
      if (res === 'win') {
        await arenaDanWin(this);
        if (tutorial) { await this.hud.talk([{ who: '', text: '（闘技場の係の人が、魔獣たちを元気にしてくれた）' }]); go('town', { from: 'arena' }); return; }
      } else {
        await arenaDanLose(this);
        if (tutorial) { this.danMatch(true); return; }
      }
    } else {
      await this.hud.talk([{ who: '', text: res === 'win' ? '練習試合に勝った！（闘技場の係の人が、魔獣たちを元気にしてくれた）' : '（闘技場の係の人が、魔獣たちを元気にしてくれた）' }]);
    }
    this.menu();
  }

  /** 試合のあと：係の人が回復し、試合の前の相棒にもどす */
  async afterMatchHeal(b) {
    for (const m of partyMons()) healFull(m);
    if (b.origActive && S.active !== b.origActive && S.monsters[b.origActive]) { setActive(b.origActive); await this.spawnPartner(); this.partner.setPos(0.9, 6.6, this); }
    this.refreshPartnerHud();
    save();
  }

  // ---------------------------------------------------------------- ランク戦（練習相手・門番）
  async rankMatch(opp) {
    if (this.battle) return;
    const isKeeper = opp.kind === 'keeper';
    this.cinema = true;
    // ダンは横へよけて、相手の魔獣使いがダンの場所に立つ
    this.dan.setPos(-6.2, -10.8, this); this.dan.faceTo(0, 0, true);
    const foe = isKeeper ? await HumanActor.create(opp.model, {}) : await HumanActor.create('player', { hair: opp.look.hair, colors: { cloth: opp.look.clothColor, hair: opp.look.hairColor } });
    foe.setPos(FOE.x, FOE.z, this); foe.face(0, true); foe.addTo(this.scene);
    this.npcs.push(foe);
    this.foe = foe;
    this.fx.pillar(foe.pos, { color: isKeeper ? 0xffe27a : 0xfff3dd, height: 4.5, life: 0.9 });
    const mons = buildTeam(opp);
    for (const m of partyMons()) healFull(m);
    await this.spawnPartner();
    this.partner.setPos(0, 5.5, this); this.partner.face(Math.PI, true);
    this.player.setPos(0, 8.6, this); this.player.face(Math.PI, true);
    // あいさつの間は、相手の魔獣使いを近くから映す
    this.foeCam(foe, true);
    await wait(300);
    const face = isKeeper ? await npcFace(opp.model) : null;
    const name = opp.name;
    foe.once(isKeeper ? 'talk' : 'wave');
    if (isKeeper) {
      audio.sfx('cheer');
      await banner(`${opp.tier.name}ランク昇格戦`, `VS ${opp.full}`, 2.2);
      await this.hud.talk(opp.intro.map((t) => ({ who: name, face, text: t })));
    } else {
      const q = DB.ranks.practice.quirks[opp.quirk];
      await this.hud.talk([{ who: `${name}（${q.name}）`, text: q.say }]);
    }
    this.foeCam(foe, false);
    if (!isKeeper) banner('ランク戦', `VS ${opp.title} ${name}`, 1.6);
    foe.once('command');
    const first = mons[0];
    const oppA = await this.spawnOpponent(first);
    this.hud.toast(`${name}は${monName(first)}をくり出した！`, 1.6);
    await wait(600);
    const sendLine = (i, mon) => (isKeeper ? (opp.send[Math.min(i, opp.send.length - 1)] || '').replace('{mon}', monName(mon)) : `${name}は${monName(mon)}をくり出した！`);
    let sent = 1;
    const b = new Battle(this, {
      kind: 'arena', center: new THREE.Vector3(0, 0, 0), radius: 11.5,
      enemies: [{ actor: oppA, mon: first }], reserve: mons.slice(1),
      tamer: { name, style: opp.style, skill: opp.skill, keeper: isKeeper, tier: isKeeper ? Math.max(1, DB.ranks.tiers.indexOf(opp.tier)) : (S.rank?.tier || 0), ult: isKeeper ? !!opp.ult : false },
      spawnNext: async (mon, bt) => {
        for (const e of bt.enemies) if (!e.alive && e.actor.obj.parent) this.removeActor(e.actor);
        foe.once('command');
        this.hud.toast(sendLine(sent++, mon), 1.8);
        return this.spawnOpponent(mon);
      },
      withdraw: (actor) => this.removeActor(actor),
      canCapture: false, canFlee: true,
      onEnd: (res) => this.onRankEnd(res, b, opp, foe),
    });
    this.battle = b;
    await b.start();
    this.hud.fleeBtn.textContent = '降参';
    if (isKeeper && opp.lesson) setTimeout(() => { if (this.battle === b) this.hud.hint(opp.lesson, 5.5); }, 1600);
  }

  /** 相手の魔獣使いを近くから映す（on=false で主人公のうしろのカメラにもどす） */
  foeCam(foe, on) {
    if (on) {
      this.cinema = true; this.hud.setMode('none');
      const fp = foe.pos;
      this.cineUpdate = () => { this.camera.position.set(fp.x + 1.9, fp.y + 1.7, fp.z + 4.6); this.camera.lookAt(fp.x - 0.3, fp.y + 1.15, fp.z); };
    } else {
      this.cineUpdate = null; this.cinema = false; this.hud.setMode('explore');
      this.rig.yaw = 0; this.rig.pitch = 0.52; this.rig.dist = 8; this.rig.snap(this.player.pos);
    }
  }

  /** 闘技王の切り札（体力が減った最後の1体） */
  onTamerUlt(f) {
    const k = DB.ranks.keepers.leon;
    if (this.foe) this.foe.once('fist');
    bigWord(k.ult || '切り札！', '#ffe27a');
    audio.sfx('roar');
  }
  onTamerSwitch(f, next) { if (this.battle && this.battle.tamer) this.hud.toast(`${this.battle.tamer.name}は${monName(f.mon)}をもどした！`, 1.4); }

  async onRankEnd(res, b, opp, foe) {
    this.battle = null;
    b.destroy();
    this.hud.setMode('explore');
    this.hud.fleeBtn.textContent = 'にげる';
    for (const e of b.enemies) this.removeActor(e.actor, false);
    const win = res === 'win';
    const isKeeper = opp.kind === 'keeper';
    const r = recordResult(opp, win);
    if (win) { audio.sfx('cheer'); foe.once('surprise'); } else foe.once(isKeeper ? 'cheer' : 'wave');
    await this.afterMatchHeal(b);
    await wait(700);
    const face = isKeeper ? await npcFace(opp.model) : null;
    if (isKeeper) {
      this.foeCam(foe, true);
      await this.hud.talk((win ? opp.win : opp.lose).map((t) => ({ who: opp.name, face, text: t })));
      this.foeCam(foe, false);
      if (r.promoted) {
        audio.jingle('win');
        this.player.once('cheer');
        await banner('昇格！', `${r.promoted.name}ランクの魔獣使い`, 2.6);
        await this.hud.talk([{ who: '', text: `称号「${r.promoted.title}」と「${r.promoted.badge}」を手に入れた！\n${r.promoted.reward}。` }]);
        const kf = await npcFace('kina');
        await this.hud.talk([{ who: 'キーナ', face: kf, text: `おめでとう！ 今日からあなたは${r.promoted.name}ランク！ 名前の下に出す称号は、メニューの「設定」で選べるよ。` }]);
      }
    } else {
      const P = DB.ranks.practice;
      await this.hud.talk([{ who: opp.name, text: pick(win ? P.win : P.lose) }]);
      const need = needPoints();
      const msg = win ? `ランクポイント +${r.points}（いま ${r.pts}/${need}）` : `ランクポイント ${r.points}（いま ${r.pts}/${need}）`;
      this.hud.toast(msg, 2.6);
      if (win && r.pts >= need && !S.flags.hints.keeperReady) { S.flags.hints.keeperReady = true; setTimeout(() => this.hud.hint('ランクポイントが100たまった！ キーナの「ランク戦」から<b>門番に挑める</b>', 5), 900); }
    }
    save();
    refreshQuest(this);
    // 相手が帰って、ダンがもどる
    this.npcs = this.npcs.filter((n) => n !== foe);
    this.removeActor(foe);
    this.foe = null;
    this.dan.setPos(FOE.x, FOE.z, this); this.dan.face(0, true);
    await wait(500);
    this.openRankBoard();
  }

  leave() {
    if (!S.flags.tutorialDone && S.flags.tutorial === 4) { this.danMatch(true); return; }
    audio.sfx('close');
    go('town', { from: 'arena' });
  }

  update(dt, rdt) {
    this.baseUpdate(dt, rdt);
    if (this.betShow) this.updateBetShow(dt);
    if (!this.battle && this.dan && !this.foe && !this.betShow) this.dan.faceTo(this.player.pos.x, this.player.pos.z);
    if (this.kina && !this.battle) {
      const d = this.kina.dist(this.player);
      if (d < 5) this.kina.faceTo(this.player.pos.x, this.player.pos.z); else this.kina.faceTo(0, 0);
      this.kina.qT = (this.kina.qT ?? 4) - rdt;
      if (this.kina.qT <= 0 && this.kina.lockT <= 0) { this.kina.qT = 6 + Math.random() * 6; this.kina.once(d < 6 ? 'wave' : 'command'); }
    }
    if (this.foe && this.battle) {
      const t = this.battle.enemies.find((e) => e.alive);
      if (t) this.foe.faceTo(t.pos.x, t.pos.z);
    }
    // 戦いが壁ぎわに寄ったら、カメラを闘技場のまんなか側へ回して、外から映らないようにする
    if (this.battle) {
      const f = this.rig.focus, hd = this.rig.dist * Math.cos(this.rig.pitch);
      const cx = f.x + Math.sin(this.rig.yaw) * hd, cz = f.z + Math.cos(this.rig.yaw) * hd;
      if (Math.hypot(cx, cz) > this.camRadius - 0.6 && Math.hypot(f.x, f.z) > 2.5) this.rig.autoYaw = Math.atan2(-f.x, -f.z);
      else if (Math.hypot(cx, cz) < this.camRadius - 3) this.rig.autoYaw = null;
    } else this.rig.autoYaw = null;
    this.sky.setTime(S.world.hour);
    this.sky.update(dt, engine.time, this.player.pos);
    this.crowdT = (this.crowdT || 3) - rdt;
    if (this.crowdT <= 0) { this.crowdT = 6 + Math.random() * 8; if (this.battle) audio.sfx('cheer'); }
  }

  async exit() {
    document.querySelectorAll('.betshow,.betquit').forEach((e) => e.remove());
    this.betShow = null;
    endSandbox();
    this.baseExit();
  }
}
