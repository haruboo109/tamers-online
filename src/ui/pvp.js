// 対戦の画面（闘技場の受付キーナ）：ランク戦（レート）・フレンド対戦（合言葉）・闘技場杯・週末大会・チーム・記録
import { h } from '../core/util.js';
import { audio } from '../core/audio.js';
import { DB, ELEMENTS, modelUrl } from '../game/data.js';
import { S, save } from '../game/state.js';
import { monName } from '../game/monster.js';
import { gemOf, GEMS, leftText } from '../game/online.js';
import * as PV from '../game/pvp.js';
import * as NP from '../net/pvp.js';
import { net } from '../net/net.js';
import { portraits, appKey } from './portrait.js';

const monImg = (mon) => {
  const img = h('img', { alt: '' });
  portraits.get('pv:' + mon.species + ':' + appKey(mon.appearance), modelUrl(mon.species), { appearance: mon.appearance, sp: DB.species[mon.species] }).then((src) => { if (src) img.src = src; });
  return img;
};
const gemBadge = (rate) => { const g = gemOf(rate); return h('span', { class: 'pgem', style: `--c:${g.color}` }, `${g.name}の段`); };
const teamRow = (mons, cls = '') => h('div', { class: 'pteam ' + cls }, ...mons.map((m) => h('div', { class: 'pmon', style: `--c:${ELEMENTS[DB.species[m.species].element].color}` }, monImg(m), h('small', {}, `${monName(m)}`), h('i', {}, `Lv.${m.stats.level}${m.stats.totsu ? `・${m.stats.totsu}凸` : ''}`))));

let current = null;
/** onMatch({ mode, team: [id], foe, room?, bracket? }) で試合へ */
export function openPvp(world, { onMatch, onClose = () => {}, tab = null } = {}) {
  if (current) current.close(true);
  current = new PvpUI(world, onMatch, onClose, tab);
  return current;
}

class PvpUI {
  constructor(w, onMatch, onClose, tab) {
    this.w = w; this.onMatch = onMatch; this.onClose = onClose;
    this.tab = tab || (PV.rankedOpen() ? 'rank' : 'friend');
    this.team = PV.defaultTeam();
    this.root = h('div', { class: 'modal trade pvpm' });
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root && !this.waiting) this.close(); });
    document.body.appendChild(this.root);
    this.render();
  }
  close(quiet = false) {
    if (this.closed) return;
    this.closed = true; this.stopWait();
    if (!quiet) audio.sfx('close');
    this.root.remove(); current = null;
    if (!quiet) this.onClose();
  }
  stopWait() { if (this.waitObj) { this.waitObj.cancel(); this.waitObj = null; } clearInterval(this.waitIv); this.waiting = false; }

  render() {
    this.root.innerHTML = '';
    const close = h('button', { class: 'close', 'aria-label': 'とじる' }, '✕');
    close.addEventListener('click', () => { if (!this.waiting) this.close(); });
    const tabs = h('div', { class: 'tabs' });
    for (const [k, label] of [['rank', 'ランク戦'], ['friend', 'フレンド対戦'], ['cup', '闘技場杯'], ['tour', '週末大会'], ['team', `チーム（${this.team.length}）`], ['log', '記録']]) {
      const b = h('button', { class: k === this.tab ? 'on' : '' }, label);
      b.addEventListener('click', () => { if (this.tab === k || this.waiting) return; audio.sfx('click'); this.tab = k; this.render(); });
      tabs.appendChild(b);
    }
    const online = net.mode === 'firebase' && net.api && net.api.online;
    const body = h('div', { class: 'body scroll tbody' });
    this.root.appendChild(h('div', { class: 'win parch twin pvpwin' }, h('h2', {}, 'プレイヤー対戦', h('span', { class: 'mnet' + (online ? ' on' : '') }, online ? 'オンライン' : 'ひとり用＋タブどうし')), close, tabs, body));
    this.body = body;
    this[this.tab + 'Tab'](body);
  }

  rules() {
    return h('div', { class: 'sd prule' }, `ルール：手持ちから3体（チームのタブで選ぶ）・レベル${PV.PVP.level}にそろえる（凸と育成値はそのまま）。毎ラウンド、おたがいにラウンドHP 1000で同じ攻撃をよけ、よけ終わった残りの割合×チームのアタック（ヒーラーをのぞく）で相手のHPをけずる。ヒーラーは回復、タンクは受けるダメージをへらす。${DB.bal.duel.pvpRounds}ラウンドで決着しなければ、HPの割合で決まる。試合のあとは元の体力のまま、経験値とお金はありません。`);
  }
  myTeamMons() { return this.team.map((id) => S.monsters[id]).filter(Boolean); }
  teamCheck() {
    if (!this.myTeamMons().length) { audio.sfx('error'); this.w.hud.toast('チームのタブで魔獣を選んでね', 2); this.tab = 'team'; this.render(); return false; }
    return true;
  }

  // ---------------------------------------------------------------- ランク戦
  rankTab(body) {
    const P = S.online.pvp;
    if (!PV.rankedOpen()) {
      body.appendChild(h('div', { class: 'plock' }, h('b', {}, '🔒 ランク戦はまだ開いていません'), h('div', {}, 'キーナのNPCランク戦で、闘技王レオンハルトに勝つと開きます。それまでは「フレンド対戦」と「闘技場杯」で遊べます。')));
      body.appendChild(this.rules());
      return;
    }
    const g = gemOf(P.rate);
    const nextG = GEMS[GEMS.indexOf(g) + 1];
    body.appendChild(h('div', { class: 'phead' },
      h('div', { class: 'prate' }, h('small', {}, 'レート'), h('b', {}, P.rate), gemBadge(P.rate)),
      h('div', { class: 'pst' }, h('div', {}, `${P.wins}勝 ${P.losses}敗${P.draws ? ` ${P.draws}分` : ''}`), h('div', { class: 'sd' }, `いちばん高いレート ${P.best}${nextG ? `　・　${nextG.name}の段まで あと${nextG.min - P.rate}` : ''}`), h('div', { class: 'sd' }, `今週の最高 ${S.online.wk.rateBest || '—'}（ランキングの「闘技場」に出ます）`))));
    body.appendChild(h('div', { class: 'mhead' }, 'あなたのチーム'));
    body.appendChild(teamRow(this.myTeamMons()));
    const area = h('div', { class: 'pwait' });
    const bFind = h('button', { class: 'pill gold big' }, '相手をさがす');
    const bAI = h('button', { class: 'pill ghost' }, '旅の魔獣使い（AI）と戦う');
    bFind.addEventListener('click', () => { if (this.teamCheck()) this.findRanked(area); });
    bAI.addEventListener('click', () => { if (this.teamCheck()) this.vsAI('rankAI'); });
    area.append(h('div', { class: 'btnrow', style: 'gap:.6em;flex-wrap:wrap' }, bFind, bAI), h('div', { class: 'sd' }, 'レートの近い人からさがし、10秒ごとに範囲を広げます（±50→±100→±200）。30秒見つからないときは旅の魔獣使いとの試合をすすめます。同じパソコンで2つのタブ（2つ目は ?slot=2）を開くと、タブどうしでも対戦できます。'));
    body.appendChild(area);
    body.appendChild(this.rules());
  }
  findRanked(area) {
    const team = this.myTeamMons();
    area.innerHTML = '';
    const st = h('div', { class: 'pfind' }, h('div', { class: 'pspin' }), h('b', {}, '相手をさがしています…'), h('div', { class: 'sd' }, ''));
    const bCancel = h('button', { class: 'pill ghost' }, 'やめる');
    const bAI = h('button', { class: 'pill gold' }, '旅の魔獣使い（AI）と戦う');
    bAI.style.display = 'none';
    area.append(st, h('div', { class: 'btnrow', style: 'gap:.6em' }, bCancel, bAI));
    this.waiting = true;
    const online = net.mode === 'firebase';
    const aiAfter = online ? 30 : 8;
    this.waitObj = NP.searchRanked({
      rate: S.online.pvp.rate, band: PV.totsuBand(team), info: PV.myInfo(),
      onState: ({ sec, range, n }) => { st.lastChild.textContent = `${sec}秒　レート ±${range} の人をさがし中${n ? `（さがしている人 ${n}人）` : ''}`; if (sec >= aiAfter) bAI.style.display = ''; },
    });
    bCancel.addEventListener('click', () => { audio.sfx('close'); this.stopWait(); this.render(); });
    bAI.addEventListener('click', () => { this.stopWait(); this.vsAI('rankAI'); });
    this.waitObj.promise.then((m) => { if (!m || this.closed) return; this.waitObj = null; this.paired('rank', m); });
  }

  // ---------------------------------------------------------------- フレンド対戦
  friendTab(body) {
    body.appendChild(h('div', { class: 'sd', style: 'margin:.2em 0 .5em' }, `部屋のパスワード（合言葉）で友だちと対戦します。合言葉は部屋を作る人が決められます（${NP.PASS_MIN}〜${NP.PASS_MAX}文字：英数字・ひらがな・カタカナ・漢字）。レートは変わりません。`));
    body.appendChild(h('div', { class: 'mhead' }, 'あなたのチーム'));
    body.appendChild(teamRow(this.myTeamMons()));
    const area = h('div', { class: 'pwait' });
    const inp = (ph, v = '') => {
      const el = h('input', { class: 'pcode pass', maxlength: String(NP.PASS_MAX + 4), placeholder: ph, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'done' });
      el.value = v;
      return el;
    };
    const pf = S.online.pvp;
    const hostIn = inp('合言葉を決める', pf.lastPass || NP.makeCode());
    const bDice = h('button', { class: 'pill ghost', title: 'でたらめな合言葉にする' }, 'おまかせ');
    const bHost = h('button', { class: 'pill gold big' }, 'この合言葉で部屋を作る');
    const joinIn = inp('友だちの合言葉');
    const bJoin = h('button', { class: 'pill red' }, '入る');
    const check = (el) => { const why = NP.passProblem(el.value); if (why) { audio.sfx('error'); this.w.hud.toast(why, 2.2); el.focus(); return null; } return NP.normPass(el.value); };
    bDice.addEventListener('click', () => { audio.sfx('click'); hostIn.value = NP.makeCode(); });
    bHost.addEventListener('click', () => { if (!this.teamCheck()) return; const p = check(hostIn); if (!p) return; pf.lastPass = p; this.hostRoom(area, p); });
    bJoin.addEventListener('click', () => { if (!this.teamCheck()) return; const p = check(joinIn); if (p) this.joinRoom(area, p); });
    hostIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') bHost.click(); });
    joinIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') bJoin.click(); });
    area.append(
      h('div', { class: 'mhead' }, '部屋を作る'),
      h('div', { class: 'btnrow', style: 'gap:.6em;flex-wrap:wrap;align-items:center' }, hostIn, bDice, bHost),
      h('div', { class: 'mhead' }, '友だちの部屋に入る'),
      h('div', { class: 'btnrow', style: 'gap:.6em;flex-wrap:wrap;align-items:center' }, joinIn, bJoin),
    );
    body.appendChild(area);
    body.appendChild(this.rules());
  }
  hostRoom(area, pass) {
    area.innerHTML = '';
    const ob = NP.hostFriend({ info: PV.myInfo(), code: pass });
    this.waitObj = ob; this.waiting = true;
    const bCancel = h('button', { class: 'pill ghost' }, 'やめる');
    bCancel.addEventListener('click', () => { audio.sfx('close'); this.stopWait(); this.render(); });
    area.append(h('div', { class: 'pfind' }, h('div', { class: 'pspin' }), h('div', {}, '合言葉を友だちに伝えてね'), h('div', { class: 'pbigcode', style: `font-size:${ob.pass.length <= 6 ? 2.4 : ob.pass.length <= 9 ? 1.9 : 1.5}em` }, ob.pass), h('div', { class: 'sd' }, '相手が「友だちの部屋に入る」に同じ合言葉を入れると始まります')), bCancel);
    ob.promise.then((m) => { if (!m || this.closed) return; this.waitObj = null; this.paired('friend', m); });
  }
  joinRoom(area, code) {
    area.innerHTML = '';
    const ob = NP.joinFriend(code, { info: PV.myInfo() });
    this.waitObj = ob; this.waiting = true;
    const bCancel = h('button', { class: 'pill ghost' }, 'やめる');
    bCancel.addEventListener('click', () => { audio.sfx('close'); this.stopWait(); this.render(); });
    area.append(h('div', { class: 'pfind' }, h('div', { class: 'pspin' }), h('b', {}, `合言葉「${code}」の部屋をさがしています…`)), bCancel);
    ob.promise.then((m) => {
      if (this.closed) return;
      this.waitObj = null;
      if (!m) { this.waiting = false; audio.sfx('error'); this.w.hud.toast('部屋が見つかりませんでした', 2.2); this.render(); return; }
      this.paired('friend', m);
    });
  }

  /** 相手が見つかった → チームを見せ合う → 5秒数えて開始 */
  async paired(mode, m) {
    this.waiting = true;
    audio.sfx('success');
    const room = new NP.Room(m.code, m.host);
    const copies = this.myTeamMons().map((x) => PV.pvpCopy(x));
    this.body.innerHTML = '';
    const st = h('div', { class: 'pfind' }, h('div', { class: 'pspin' }), h('b', {}, `${m.foe?.name || '相手'}さんが見つかった！ チームを見せ合っています…`));
    this.body.appendChild(st);
    const foe = await room.exchange(copies, PV.myInfo());
    if (this.closed) { room.leave(); return; }
    if (!foe) { room.leave(); room.close(); this.waiting = false; audio.sfx('error'); this.w.hud.toast('相手との通信がうまくいきませんでした', 2.4); this.render(); return; }
    // 相手の3体は戦う直前に見える
    this.body.innerHTML = '';
    const cnt = h('b', { class: 'pcount' }, '5');
    this.body.append(
      h('div', { class: 'pvs' },
        h('div', { class: 'pside' }, h('div', { class: 'pname' }, S.player.name, mode === 'rank' ? gemBadge(S.online.pvp.rate) : ''), teamRow(copies)),
        h('div', { class: 'pvsmark' }, 'VS', cnt),
        h('div', { class: 'pside foe' }, h('div', { class: 'pname' }, foe.info.name, mode === 'rank' ? gemBadge(foe.info.rate || 1500) : ''), h('div', { class: 'sd' }, foe.info.title || ''), teamRow(foe.team, 'foe'))),
      h('div', { class: 'sd', style: 'text-align:center' }, mode === 'rank' ? `レート ${S.online.pvp.rate} 対 ${foe.info.rate || 1500}` : 'フレンド対戦（レートは変わりません）'));
    audio.sfx('cheer');
    for (let i = 5; i > 0; i--) { cnt.textContent = String(i); audio.sfx('click'); await new Promise((r) => setTimeout(r, 1000)); if (this.closed) { room.leave(); return; } }
    cnt.textContent = '…';
    const ok = await room.ready();
    if (!ok || this.closed) { room.leave(); room.close(); this.waiting = false; if (!this.closed) { audio.sfx('error'); this.w.hud.toast('相手の準備がととのいませんでした', 2.4); this.render(); } return; }
    this.waiting = false;
    S.online.pvp.team = this.team.slice(); save();
    this.close(true);
    this.onMatch({ mode, team: this.team.slice(), foe: { ...foe.info, team: foe.team }, room });
  }

  vsAI(mode) {
    const my = this.myTeamMons().map((x) => PV.pvpCopy(x));
    const rival = PV.aiRival((Math.random() * 1e9) | 0, S.online.pvp.rate, my);
    S.online.pvp.team = this.team.slice(); save();
    this.close(true);
    this.onMatch({ mode, team: this.team.slice(), foe: rival });
  }

  // ---------------------------------------------------------------- 闘技場杯・週末大会
  bracketView(br) {
    const wrap = h('div', { class: 'pbracket' });
    const rounds = [0, 1, 2].map((r) => h('div', { class: 'pround' }, h('div', { class: 'prt' }, PV.roundName(r))));
    const logOf = (r) => br.log.filter((x) => x.round === r);
    for (let r = 0; r < 3; r++) {
      const done = logOf(r);
      const pairs = done.length ? done.map((x) => [x.a, x.b, x.w]) : (r === br.round && !br.done ? br.pairs.map(([a, b]) => [a, b, null]) : []);
      for (const [a, b, w] of pairs) {
        const nm = (i) => h('div', { class: 'pent' + (i === 0 ? ' me' : '') + (w === i ? ' win' : w != null ? ' lose' : '') }, br.ents[i].name, h('small', {}, ` ${br.ents[i].rate}`));
        rounds[r].appendChild(h('div', { class: 'ppair' }, nm(a), nm(b)));
      }
    }
    wrap.append(...rounds);
    if (br.done) wrap.appendChild(h('div', { class: 'pchamp' }, '🏆 優勝：', h('b', {}, br.ents[br.champion].name)));
    return wrap;
  }
  cupTab(body) {
    const C = S.online.cup;
    body.appendChild(h('div', { class: 'sd', style: 'margin:.2em 0 .4em' }, `NPC7人との勝ち抜き戦（3回勝てば優勝）。いつでも遊べます。優勝 3,000G・絆の星・称号「闘技場杯の覇者」。　優勝 ${C.wins || 0}回`));
    const br = C.run;
    if (br && !br.done) {
      const foe = PV.bracketFoe(br);
      body.appendChild(this.bracketView(br));
      const b = h('button', { class: 'pill gold big' }, `${PV.roundName(br.round)}へ（VS ${foe.name}）`);
      b.addEventListener('click', () => { if (!this.teamCheck()) return; this.startBracket(br); });
      const q = h('button', { class: 'pill ghost' }, 'やめる（棄権）');
      q.addEventListener('click', () => { audio.sfx('close'); C.run = null; save(); this.render(); });
      body.appendChild(h('div', { class: 'btnrow', style: 'gap:.6em;margin-top:.6em' }, b, q));
    } else {
      if (br && br.done) body.appendChild(this.bracketView(br));
      const b = h('button', { class: 'pill gold big' }, '闘技場杯に参加する');
      b.addEventListener('click', () => { if (!this.teamCheck()) return; audio.sfx('select'); PV.newCup(); this.render(); });
      body.appendChild(h('div', { class: 'btnrow', style: 'margin-top:.6em' }, b));
    }
    body.appendChild(h('div', { class: 'mhead' }, 'あなたのチーム'));
    body.appendChild(teamRow(this.myTeamMons()));
    body.appendChild(this.rules());
  }
  tourTab(body) {
    const C = S.online.cup;
    const open = PV.tourOpen();
    body.appendChild(h('div', { class: 'sd', style: 'margin:.2em 0 .4em' }, `毎週末（土曜の朝4時〜月曜の朝4時）の8人の勝ち抜き戦。オンラインのときは同じ週に参加した人のチーム（その人のチームをAIが動かす）、足りない分は旅の魔獣使い。優勝 8,000G・ガチャ券・称号「週末大会の覇者」。`));
    if (!PV.rankedOpen()) { body.appendChild(h('div', { class: 'plock' }, h('b', {}, '🔒 闘技王レオンハルトに勝つと参加できます'))); return; }
    const br = C.tourWeek === undefined ? null : C.tour;
    const thisWeek = PV.tourDone();
    if (!open && !(thisWeek && br && !br.done)) {
      body.appendChild(h('div', { class: 'plock' }, h('b', {}, '次の大会は土曜の朝4時から'), h('div', {}, leftText(PV.tourOpensAt() - Date.now()))));
      if (br && br.done) body.appendChild(this.bracketView(br));
      return;
    }
    if (thisWeek && br) {
      body.appendChild(this.bracketView(br));
      if (!br.done) {
        const foe = PV.bracketFoe(br);
        const b = h('button', { class: 'pill gold big' }, `${PV.roundName(br.round)}へ（VS ${foe.name}）`);
        b.addEventListener('click', () => { if (this.teamCheck()) this.startBracket(br); });
        body.appendChild(h('div', { class: 'btnrow', style: 'margin-top:.6em' }, b));
      } else body.appendChild(h('div', { class: 'sd' }, '今週の大会は終わりました。また来週！'));
    } else {
      const b = h('button', { class: 'pill gold big' }, '今週の大会に参加する');
      b.addEventListener('click', async () => { if (!this.teamCheck()) return; audio.sfx('select'); b.disabled = true; await PV.newTour(); this.render(); });
      body.appendChild(h('div', { class: 'btnrow' }, b));
    }
    body.appendChild(h('div', { class: 'mhead' }, 'あなたのチーム'));
    body.appendChild(teamRow(this.myTeamMons()));
  }
  startBracket(br) {
    const my = this.myTeamMons().map((x) => PV.pvpCopy(x));
    const foe = PV.bracketTeam(PV.bracketFoe(br), my);
    S.online.pvp.team = this.team.slice(); save();
    this.close(true);
    this.onMatch({ mode: br.kind, team: this.team.slice(), foe, bracket: br });
  }

  // ---------------------------------------------------------------- チーム
  teamTab(body) {
    body.appendChild(h('div', { class: 'sd', style: 'margin:.2em 0 .4em' }, `対戦に出す3体を選びます（押した順に出ます。1体目が先発）。試合ではレベル${PV.PVP.level}にそろえます。`));
    body.appendChild(teamRow(this.myTeamMons(), 'big'));
    const grid = h('div', { class: 'pgrid' });
    for (const m of PV.teamCandidates()) {
      const i = this.team.indexOf(m.id);
      const c = h('button', { class: 'pcand' + (i >= 0 ? ' on' : ''), style: `--c:${ELEMENTS[DB.species[m.species].element].color}` }, monImg(m), h('b', {}, monName(m)), h('small', {}, `Lv.${m.stats.level}${m.stats.totsu ? `・${m.stats.totsu}凸` : ''}`), i >= 0 ? h('i', { class: 'pord' }, String(i + 1)) : '');
      c.addEventListener('click', () => {
        audio.sfx('click');
        const k = this.team.indexOf(m.id);
        if (k >= 0) this.team.splice(k, 1);
        else if (this.team.length < PV.PVP.team) this.team.push(m.id);
        else { this.team.shift(); this.team.push(m.id); }
        S.online.pvp.team = this.team.slice(); save();
        const keep = this.body.scrollTop; this.render(); this.body.scrollTop = keep;
      });
      grid.appendChild(c);
    }
    body.appendChild(grid);
  }

  // ---------------------------------------------------------------- 記録
  logTab(body) {
    const P = S.online.pvp;
    body.appendChild(h('div', { class: 'phead' }, h('div', { class: 'prate' }, h('small', {}, 'レート'), h('b', {}, P.rate), gemBadge(P.rate)), h('div', { class: 'pst' }, `${P.wins}勝 ${P.losses}敗${P.draws ? ` ${P.draws}分` : ''}　・　闘技場杯の優勝 ${S.online.cup.wins || 0}回　・　週末大会の優勝 ${S.online.cup.tourWins || 0}回`)));
    body.appendChild(h('div', { class: 'mhead' }, '宝石の段'));
    body.appendChild(h('div', { class: 'pgems' }, ...GEMS.map((g) => h('span', { class: 'pgem' + (gemOf(P.rate) === g ? ' on' : ''), style: `--c:${g.color}` }, `${g.name} ${g.min ? g.min + '〜' : '〜1399'}`))));
    body.appendChild(h('div', { class: 'mhead' }, '最近の試合'));
    const M = { rank: 'ランク戦', rankAI: 'ランク戦（旅の魔獣使い）', friend: 'フレンド対戦', cup: '闘技場杯', tour: '週末大会' };
    if (!(P.log || []).length) body.appendChild(h('div', { class: 'sd' }, 'まだ対戦していません。'));
    for (const e of (P.log || []).slice(0, 15)) {
      const d = new Date(e.t);
      body.appendChild(h('div', { class: 'blog' + (e.res === 'win' ? ' w' : '') }, `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}　${M[e.mode] || e.mode}　VS ${e.opp}　${e.res === 'win' ? '勝ち' : e.res === 'lose' ? '負け' : '引き分け'}${e.d ? `　レート ${e.d > 0 ? '+' : ''}${e.d}` : ''}`));
    }
  }
}
