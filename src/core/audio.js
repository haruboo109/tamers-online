// 音：効果音もBGMも Web Audio でその場で作る（音声ファイルなし）
import { rng } from './util.js';

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

// 曲の設計：テンポ・調・和音進行（度数）・楽器の組み合わせ
const TRACKS = {
  title: { bpm: 80, root: 62, scale: MAJOR, prog: [0, 5, 3, 4, 0, 5, 3, 4], seed: 11, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.9 },
  town: { bpm: 104, root: 65, scale: MAJOR, prog: [0, 4, 5, 3, 0, 4, 3, 4], seed: 23, lead: 'flute', pad: true, bass: true, drums: 1, swing: 0.12, vol: 0.85 },
  field_day: { bpm: 96, root: 67, scale: MAJOR, prog: [0, 3, 4, 3, 5, 3, 0, 4], seed: 37, lead: 'flute', pad: true, bass: true, drums: 1, swing: 0.1, vol: 0.8 },
  field_night: { bpm: 70, root: 64, scale: MINOR, prog: [0, 5, 3, 4, 0, 5, 6, 4], seed: 41, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.75 },
  battle: { bpm: 144, root: 62, scale: MINOR, prog: [0, 5, 6, 4, 0, 5, 3, 4], seed: 53, lead: 'square', pad: true, bass: true, drums: 2, swing: 0, vol: 0.85 },
  boss: { bpm: 152, root: 60, scale: MINOR, prog: [0, 0, 5, 5, 3, 3, 4, 4], seed: 67, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.9 },
  arena: { bpm: 128, root: 65, scale: MAJOR, prog: [0, 4, 5, 3, 0, 4, 3, 4], seed: 71, lead: 'square', pad: true, bass: true, drums: 2, swing: 0, vol: 0.85 },
  // 世界2：太鼓と低い金管（昼）／溶岩の泡の音と弦（夜）／火口のボス
  volcano_day: { bpm: 90, root: 62, scale: [0, 1, 4, 5, 7, 8, 10], prog: [0, 1, 0, 6, 0, 1, 3, 4], seed: 83, lead: 'saw', pad: true, bass: true, drums: 1, swing: 0, vol: 0.78, taiko: true },
  volcano_night: { bpm: 64, root: 57, scale: MINOR, prog: [0, 5, 0, 6, 3, 5, 4, 4], seed: 89, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.72, bubble: true },
  boss2: { bpm: 156, root: 59, scale: [0, 1, 4, 5, 7, 8, 10], prog: [0, 0, 1, 1, 6, 6, 4, 4], seed: 97, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.9, taiko: true },
  multi: { bpm: 140, root: 57, scale: MINOR, prog: [0, 6, 5, 6, 0, 6, 3, 4], seed: 101, lead: 'square', pad: true, bass: true, drums: 3, swing: 0, vol: 0.88, taiko: true },
  // 世界3：手拍子と笛（昼）／鈴と笛の静かな夜／王墓のボス
  desert_day: { bpm: 100, root: 62, scale: [0, 1, 4, 5, 7, 8, 10], prog: [0, 0, 6, 0, 3, 1, 0, 4], seed: 107, lead: 'flute', pad: true, bass: true, drums: 1, swing: 0.08, vol: 0.8, clap: true },
  desert_night: { bpm: 66, root: 59, scale: [0, 2, 3, 5, 7, 8, 11], prog: [0, 5, 3, 4, 0, 5, 1, 4], seed: 109, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.72, chime: true },
  boss3: { bpm: 150, root: 61, scale: [0, 1, 4, 5, 7, 8, 10], prog: [0, 0, 1, 1, 6, 6, 4, 4], seed: 113, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.9, clap: true },
  // 世界4：鐘（昼）／オーロラの夜の合唱／白銀の神殿のボス
  snow_day: { bpm: 84, root: 64, scale: MAJOR, prog: [0, 5, 3, 4, 0, 5, 3, 4], seed: 127, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.78, chime: true },
  snow_night: { bpm: 60, root: 61, scale: MINOR, prog: [0, 5, 6, 3, 0, 5, 3, 4], seed: 131, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.74, choir: true },
  boss4: { bpm: 158, root: 64, scale: MINOR, prog: [0, 6, 5, 4, 0, 6, 3, 4], seed: 137, lead: 'square', pad: true, bass: true, drums: 3, swing: 0, vol: 0.9, chime: true },
  // 世界5：スチールドラムと波（昼）／波の静かな夜／くぐもった鐘の水中の都／嵐の太鼓／深淵の大聖堂のボス
  sea_day: { bpm: 108, root: 67, scale: MAJOR, prog: [0, 4, 5, 3, 0, 4, 1, 4], seed: 149, lead: 'flute', pad: true, bass: true, drums: 1, swing: 0.16, vol: 0.8, steel: true, waves: true },
  sea_night: { bpm: 70, root: 62, scale: MAJOR, prog: [0, 5, 3, 4, 0, 3, 1, 4], seed: 151, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.74, waves: true },
  undersea: { bpm: 62, root: 60, scale: MINOR, prog: [0, 5, 3, 6, 0, 5, 4, 4], seed: 157, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.72, bubble: true, choir: true },
  sea_storm: { bpm: 120, root: 62, scale: MINOR, prog: [0, 5, 6, 4, 0, 5, 3, 4], seed: 167, lead: 'square', pad: true, bass: true, drums: 1, swing: 0, vol: 0.8, taiko: true, waves: true },
  boss5: { bpm: 154, root: 62, scale: MINOR, prog: [0, 6, 5, 6, 3, 4, 0, 4], seed: 163, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.9, chime: true, waves: true },
  // 世界6：しずくと鈴の地底（灯りの下）／深い闇の合唱／鉱脈の心臓のボス
  cave_day: { bpm: 76, root: 59, scale: MINOR, prog: [0, 5, 3, 4, 0, 6, 3, 4], seed: 173, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.74, drip: true, chime: true },
  cave_night: { bpm: 60, root: 55, scale: MINOR, prog: [0, 5, 6, 3, 0, 5, 4, 4], seed: 179, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.7, drip: true, choir: true },
  boss6: { bpm: 160, root: 57, scale: [0, 1, 3, 5, 7, 8, 10], prog: [0, 1, 0, 6, 0, 1, 3, 4], seed: 181, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.9, taiko: true, drip: true },
  // 世界7：風の笛と鈴の明るい空（昼）／星空の合唱（夜）／雷雨の太鼓／天空の王のボス
  sky_day: { bpm: 100, root: 69, scale: [0, 2, 4, 6, 7, 9, 11], prog: [0, 4, 5, 3, 0, 4, 1, 4], seed: 191, lead: 'flute', pad: true, bass: true, drums: 1, swing: 0.06, vol: 0.8, chime: true },
  sky_night: { bpm: 66, root: 64, scale: MAJOR, prog: [0, 5, 3, 4, 0, 3, 4, 4], seed: 193, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.74, choir: true, chime: true },
  sky_storm: { bpm: 124, root: 62, scale: MINOR, prog: [0, 5, 6, 4, 0, 5, 3, 4], seed: 197, lead: 'square', pad: true, bass: true, drums: 1, swing: 0, vol: 0.8, taiko: true },
  boss7: { bpm: 162, root: 64, scale: [0, 2, 4, 6, 7, 9, 10], prog: [0, 6, 5, 4, 0, 6, 3, 4], seed: 199, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.9, chime: true, taiko: true },
  // 世界8：低いオルガンと合唱・遠くの鐘（ふだん）／鎖のきしむ夜／赤い月の速い合唱／最後のボス（8つの世界の旋律が少しずつ混ざる）
  abyss_day: { bpm: 72, root: 57, scale: [0, 2, 3, 5, 7, 8, 11], prog: [0, 5, 3, 4, 0, 5, 1, 4], seed: 211, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.76, organ: true, toll: true },
  abyss_night: { bpm: 58, root: 54, scale: MINOR, prog: [0, 5, 6, 3, 0, 5, 1, 4], seed: 223, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.72, organ: true, choir: true, chainc: true },
  abyss_blood: { bpm: 112, root: 56, scale: [0, 1, 3, 5, 7, 8, 11], prog: [0, 1, 0, 6, 0, 1, 3, 4], seed: 227, lead: 'saw', pad: true, bass: true, drums: 1, swing: 0, vol: 0.8, organ: true, choir: true, taiko: true },
  boss8: { bpm: 168, root: 57, scale: [0, 1, 3, 5, 7, 8, 11], prog: [0, 6, 5, 4, 0, 1, 3, 4], seed: 229, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.92, organ: true, choir: true, taiko: true, toll: true, medley: true },
  // マルチボス：嵐の双頭竜（風の鈴と太鼓）／四腕の魔将（オルガンと太鼓）
  multi7: { bpm: 148, root: 66, scale: [0, 2, 4, 6, 7, 9, 10], prog: [0, 6, 5, 4, 0, 6, 3, 4], seed: 233, lead: 'square', pad: true, bass: true, drums: 3, swing: 0, vol: 0.88, chime: true, taiko: true },
  raid: { bpm: 150, root: 62, scale: MINOR, prog: [0, 5, 3, 4, 0, 6, 4, 4], seed: 307, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.88, taiko: true },
  multi8: { bpm: 138, root: 55, scale: [0, 2, 3, 5, 7, 8, 11], prog: [0, 5, 0, 6, 3, 5, 4, 4], seed: 239, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.88, organ: true, taiko: true, chainc: true },
  // 版7.6 ラスボス：蝕の神殿（静かな合唱と遠い鐘）／蝕の魔皇（いちばん速い・8つの世界のボス曲の旋律）／黒い太陽が晴れたあと（明るい鐘と合唱）
  temple: { bpm: 56, root: 52, scale: [0, 1, 3, 5, 7, 8, 10], prog: [0, 5, 6, 3, 0, 1, 4, 4], seed: 241, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.72, organ: true, choir: true, toll: true },
  final: { bpm: 176, root: 52, scale: [0, 1, 3, 5, 7, 8, 11], prog: [0, 1, 6, 5, 0, 1, 3, 4], seed: 251, lead: 'saw', pad: true, bass: true, drums: 3, swing: 0, vol: 0.94, organ: true, choir: true, taiko: true, toll: true, medley: true },
  ending: { bpm: 80, root: 64, scale: MAJOR, prog: [0, 4, 5, 3, 0, 4, 3, 4], seed: 257, lead: 'bell', pad: true, bass: true, drums: 0, swing: 0, vol: 0.78, choir: true, chime: true },
};
// 最後のボスの曲にまぜる、これまでの世界のボス曲の旋律
const MEDLEY = ['boss', 'boss2', 'boss3', 'boss4', 'boss5', 'boss6', 'boss7'];
const MEDLEY_FINAL = [...MEDLEY, 'boss8'];

class GameAudio {
  constructor() { this.ctx = null; this.bgmName = ''; this.vol = { bgm: 0.6, sfx: 0.8 }; this._timer = null; }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = 0.9;
      this.comp = c.createDynamicsCompressor(); this.comp.threshold.value = -14; this.comp.ratio.value = 4;
      this.master.connect(this.comp); this.comp.connect(c.destination);
      this.sfxGain = c.createGain(); this.sfxGain.gain.value = this.vol.sfx; this.sfxGain.connect(this.master);
      this.bgmBus = c.createGain(); this.bgmBus.gain.value = this.vol.bgm; this.bgmBus.connect(this.master);
      // 小さな残響
      this.verb = c.createConvolver();
      const len = c.sampleRate * 1.6, buf = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
      this.verb.buffer = buf;
      this.verbGain = c.createGain(); this.verbGain.gain.value = 0.28;
      this.verb.connect(this.verbGain); this.verbGain.connect(this.master);
      this.noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const nd = this.noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      if (this._pendingBgm) { const n = this._pendingBgm; this._pendingBgm = null; this.bgm(n); }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setVolume(kind, v) {
    this.vol[kind] = v;
    if (!this.ctx) return;
    if (kind === 'bgm') this.bgmBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1);
    else this.sfxGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  // ---------------------------------------------------------------- 音の部品
  _env(g, t, a, peak, d, sus, r, end) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * sus), t + a + d);
    g.gain.setValueAtTime(Math.max(0.0001, peak * sus), end);
    g.gain.exponentialRampToValueAtTime(0.0001, end + r);
  }
  tone(freq, dur, { type = 'sine', vol = 0.3, a = 0.005, d = 0.08, sus = 0.4, r = 0.12, at = 0, slide = 0, dest = null, verb = 0, detune = 0, vib = 0 } = {}) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + at;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (detune) o.detune.value = detune;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    if (vib) { const l = c.createOscillator(); const lg = c.createGain(); l.frequency.value = 5.5; lg.gain.value = freq * vib; l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(t + dur + r + 0.05); }
    const g = c.createGain();
    this._env(g, t, a, vol, d, sus, r, t + dur);
    o.connect(g); g.connect(dest || this.sfxGain);
    if (verb) { const vg = c.createGain(); vg.gain.value = verb; g.connect(vg); vg.connect(this.verb); }
    o.start(t); o.stop(t + dur + r + 0.05);
  }
  noise(dur, { vol = 0.3, at = 0, filter = 'bandpass', f0 = 1200, f1 = 0, q = 1, a = 0.003, r = 0.08, dest = null, verb = 0 } = {}) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + at;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = filter; f.frequency.setValueAtTime(f0, t); f.Q.value = q;
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + r);
    s.connect(f); f.connect(g); g.connect(dest || this.sfxGain);
    if (verb) { const vg = c.createGain(); vg.gain.value = verb; g.connect(vg); vg.connect(this.verb); }
    s.start(t, Math.random()); s.stop(t + dur + r + 0.05);
  }

  /** 効果音 */
  sfx(name, opt = {}) {
    if (!this.ctx) return;
    const p = opt.pitch || 1;
    switch (name) {
      case 'click': this.tone(880 * p, 0.04, { type: 'triangle', vol: 0.18, r: 0.05 }); this.tone(1320 * p, 0.05, { type: 'sine', vol: 0.12, at: 0.03 }); break;
      case 'open': this.tone(660, 0.06, { type: 'triangle', vol: 0.16 }); this.tone(990, 0.08, { type: 'triangle', vol: 0.14, at: 0.05, verb: 0.3 }); break;
      case 'close': this.tone(880, 0.05, { type: 'triangle', vol: 0.14 }); this.tone(587, 0.07, { type: 'triangle', vol: 0.12, at: 0.04 }); break;
      case 'select': this.tone(1046, 0.05, { type: 'sine', vol: 0.16, verb: 0.2 }); break;
      case 'error': this.tone(180, 0.15, { type: 'square', vol: 0.08, slide: 0.8 }); break;
      case 'swing': this.noise(0.12, { vol: 0.22, filter: 'bandpass', f0: 800 * p, f1: 3000 * p, q: 1.2 }); break;
      case 'hit':
        this.noise(0.07, { vol: 0.42, filter: 'bandpass', f0: 1500 * p, q: 0.8 });
        this.tone(150 * p, 0.09, { type: 'sine', vol: 0.5, slide: 0.4, d: 0.05, sus: 0.2 }); break;
      case 'crit':
        this.noise(0.1, { vol: 0.5, filter: 'bandpass', f0: 2200, q: 0.7 });
        this.tone(120, 0.14, { type: 'sine', vol: 0.6, slide: 0.35 });
        this.tone(1760, 0.18, { type: 'triangle', vol: 0.15, at: 0.02, verb: 0.4 }); break;
      case 'weak': this.tone(1318, 0.1, { type: 'sine', vol: 0.14, verb: 0.3 }); this.tone(1760, 0.14, { type: 'sine', vol: 0.12, at: 0.06, verb: 0.3 }); break;
      case 'skill':
        [0, 4, 7, 12].forEach((s, i) => this.tone(NOTE(72 + s) * p, 0.08, { type: 'sawtooth', vol: 0.08, at: i * 0.04, verb: 0.3 }));
        this.noise(0.35, { vol: 0.12, filter: 'highpass', f0: 3000, at: 0.05, verb: 0.3 }); break;
      case 'unique':
        [0, 7, 12, 16, 19, 24].forEach((s, i) => this.tone(NOTE(67 + s), 0.12, { type: 'triangle', vol: 0.12, at: i * 0.05, verb: 0.5 }));
        this.tone(NOTE(43), 0.6, { type: 'sawtooth', vol: 0.12, slide: 2, verb: 0.3 }); break;
      case 'dodge': this.noise(0.18, { vol: 0.2, filter: 'highpass', f0: 1200, f1: 5000, q: 0.7 }); break;
      case 'perfect':
        this.tone(NOTE(84), 0.25, { type: 'sine', vol: 0.18, verb: 0.6 }); this.tone(NOTE(91), 0.3, { type: 'sine', vol: 0.14, at: 0.06, verb: 0.6 });
        this.noise(0.3, { vol: 0.15, filter: 'highpass', f0: 6000, f1: 1500 }); break;
      case 'windup': this.tone(220, 0.35, { type: 'sawtooth', vol: 0.06, slide: 2.2 }); break;
      case 'charge': this.tone(110, 0.5, { type: 'sawtooth', vol: 0.1, slide: 3 }); this.noise(0.5, { vol: 0.1, filter: 'bandpass', f0: 400, f1: 2400 }); break;
      case 'stomp': this.tone(70, 0.25, { type: 'sine', vol: 0.7, slide: 0.5 }); this.noise(0.25, { vol: 0.3, filter: 'lowpass', f0: 600 }); break;
      case 'fire': this.noise(0.5 * p, { vol: 0.2, filter: 'bandpass', f0: 420, f1: 1600, q: 0.7, a: 0.04, r: 0.3 }); this.noise(0.4, { vol: 0.06, filter: 'highpass', f0: 4000, at: 0.05 }); break;
      case 'boom': this.tone(52, 0.55, { type: 'sine', vol: 0.65, slide: 0.45 }); this.noise(0.6, { vol: 0.32, filter: 'lowpass', f0: 1100, f1: 120, r: 0.3 }); break;
      case 'rumble': this.noise(1.6, { vol: 0.28, filter: 'lowpass', f0: 160, f1: 90, a: 0.4, r: 0.6 }); this.tone(38, 1.6, { type: 'sine', vol: 0.3, a: 0.4, r: 0.5, vib: 0.05 }); break;
      case 'roar':
        this.tone(95, 1.1, { type: 'sawtooth', vol: 0.22, vib: 0.06, slide: 0.7, a: 0.08, verb: 0.5 });
        this.tone(142, 1.0, { type: 'sawtooth', vol: 0.12, vib: 0.08, slide: 0.75, a: 0.1 });
        this.noise(1.1, { vol: 0.25, filter: 'bandpass', f0: 500, f1: 220, q: 0.6, a: 0.1, verb: 0.4 }); break;
      case 'growl': this.tone(130 * p, 0.35, { type: 'sawtooth', vol: 0.1, vib: 0.1, slide: 0.8 }); break;
      case 'cry': // 魔獣の鳴き声（種ごとに pitch を変える）
        this.tone(700 * p, 0.12, { type: 'triangle', vol: 0.16, slide: 1.4 }); this.tone(900 * p, 0.14, { type: 'triangle', vol: 0.12, at: 0.1, slide: 0.8 }); break;
      case 'heal': [0, 4, 7, 11, 14].forEach((s, i) => this.tone(NOTE(76 + s), 0.12, { type: 'sine', vol: 0.12, at: i * 0.06, verb: 0.6 })); break;
      case 'buff': [0, 5, 9].forEach((s, i) => this.tone(NOTE(70 + s), 0.1, { type: 'triangle', vol: 0.12, at: i * 0.05, verb: 0.4 })); break;
      case 'debuff': [0, -3, -6].forEach((s, i) => this.tone(NOTE(70 + s), 0.12, { type: 'square', vol: 0.06, at: i * 0.06, verb: 0.3 })); break;
      case 'sleep': this.tone(NOTE(76), 0.4, { type: 'sine', vol: 0.12, slide: 0.7, verb: 0.6 }); break;
      case 'wind': this.noise(0.5, { vol: 0.18, filter: 'bandpass', f0: 600, f1: 2200, q: 2 }); break;
      case 'splash': this.noise(0.25, { vol: 0.3, filter: 'lowpass', f0: 1800, f1: 400 }); this.tone(400, 0.08, { type: 'sine', vol: 0.15, slide: 2 }); break;
      case 'tick': this.tone(1600, 0.02, { type: 'square', vol: 0.05 }); break;
      case 'aim': this.tone(440, 0.6, { type: 'sine', vol: 0.06, slide: 2, a: 0.05 }); break;
      case 'throw': this.noise(0.25, { vol: 0.18, filter: 'bandpass', f0: 500, f1: 2600, q: 1.4 }); this.tone(500, 0.2, { type: 'sine', vol: 0.06, slide: 2 }); break;
      case 'absorb': this.tone(300, 0.5, { type: 'sine', vol: 0.12, slide: 4, verb: 0.5 }); this.noise(0.5, { vol: 0.1, filter: 'highpass', f0: 2000, f1: 8000, verb: 0.4 }); break;
      case 'shake': this.noise(0.05, { vol: 0.3, filter: 'bandpass', f0: 900, q: 3 }); this.tone(320, 0.06, { type: 'triangle', vol: 0.15 }); break;
      case 'grade': {
        const g = opt.grade || 'B';
        const base = g === 'S' ? 79 : g === 'A' ? 76 : 72;
        [0, 4, 7].forEach((s, i) => this.tone(NOTE(base + s), 0.14, { type: 'triangle', vol: 0.14, at: i * 0.04, verb: 0.5 }));
        if (g === 'S') this.tone(NOTE(base + 12), 0.5, { type: 'sine', vol: 0.16, at: 0.12, verb: 0.7 });
        break;
      }
      case 'success':
        [[72, 0], [76, 0.1], [79, 0.2], [84, 0.32]].forEach(([n, t]) => this.tone(NOTE(n), 0.16, { type: 'triangle', vol: 0.16, at: t, verb: 0.5 }));
        [72, 76, 79, 84].forEach((n) => this.tone(NOTE(n), 0.8, { type: 'sine', vol: 0.08, at: 0.45, verb: 0.6, a: 0.02 })); break;
      case 'fail': this.tone(392, 0.12, { type: 'square', vol: 0.08 }); this.tone(330, 0.14, { type: 'square', vol: 0.08, at: 0.12 }); this.tone(262, 0.3, { type: 'square', vol: 0.08, at: 0.26, slide: 0.8 }); break;
      case 'burst': this.noise(0.4, { vol: 0.25, filter: 'highpass', f0: 2500, f1: 800, verb: 0.5 }); this.tone(NOTE(88), 0.3, { type: 'sine', vol: 0.12, verb: 0.6 }); break;
      case 'levelup': [0, 4, 7, 12, 16].forEach((s, i) => this.tone(NOTE(72 + s), 0.1, { type: 'square', vol: 0.07, at: i * 0.07, verb: 0.4 })); this.tone(NOTE(96), 0.4, { type: 'sine', vol: 0.1, at: 0.36, verb: 0.6 }); break;
      case 'coin': this.tone(1975, 0.05, { type: 'square', vol: 0.06 }); this.tone(2637, 0.12, { type: 'square', vol: 0.06, at: 0.05 }); break;
      // ガチャ：ハンドルのカチカチ・カプセルが落ちる／開く・虹・伝説
      case 'ratchet': for (let i = 0; i < 7; i++) this.noise(0.03, { vol: 0.2, filter: 'bandpass', f0: 1700 + i * 60, q: 4, at: i * 0.085 }); break;
      case 'capdrop': this.tone(300 * p, 0.12, { type: 'sine', vol: 0.18, slide: 0.6 }); this.tone(420 * p, 0.06, { type: 'triangle', vol: 0.1, at: 0.14, slide: 0.7 }); this.tone(380 * p, 0.05, { type: 'triangle', vol: 0.06, at: 0.24, slide: 0.7 }); break;
      case 'capopen': this.noise(0.1, { vol: 0.24, filter: 'bandpass', f0: 2600 * p, q: 1.4 }); this.tone(660 * p, 0.1, { type: 'triangle', vol: 0.14, slide: 1.8, at: 0.02 }); break;
      case 'rainbow': [0, 4, 7, 11, 14, 19, 23, 26].forEach((s, i) => this.tone(NOTE(72 + s), 0.22, { type: 'sine', vol: 0.11, at: i * 0.07, verb: 0.7 })); this.noise(1.2, { vol: 0.07, filter: 'highpass', f0: 5000, at: 0.1, verb: 0.6 }); break;
      case 'legend':
        [[0, 0], [7, 0.18], [12, 0.36], [16, 0.54], [19, 0.72]].forEach(([s, t]) => { this.tone(NOTE(55 + s), 0.6, { type: 'sawtooth', vol: 0.05, at: t, verb: 0.6 }); this.tone(NOTE(67 + s), 0.6, { type: 'square', vol: 0.04, at: t, verb: 0.6 }); });
        this.tone(NOTE(79), 1.6, { type: 'sine', vol: 0.13, at: 0.95, verb: 0.8, vib: 0.03 }); this.tone(NOTE(43), 1.6, { type: 'sine', vol: 0.3, at: 0.95, verb: 0.6 });
        this.noise(1.8, { vol: 0.09, filter: 'highpass', f0: 3000, at: 0.8, verb: 0.7 }); break;
      case 'warp':
        this.tone(220, 1.2, { type: 'sine', vol: 0.15, slide: 6, a: 0.2, verb: 0.6 }); this.tone(330, 1.2, { type: 'triangle', vol: 0.08, slide: 5, a: 0.3, verb: 0.6 });
        this.noise(1.2, { vol: 0.12, filter: 'bandpass', f0: 300, f1: 6000, q: 3, a: 0.3, verb: 0.5 }); break;
      case 'totsu':
        this.tone(NOTE(48), 1.4, { type: 'sine', vol: 0.4, d: 0.3, sus: 0.3, verb: 0.7 }); this.tone(NOTE(60), 1.2, { type: 'triangle', vol: 0.12, verb: 0.7 });
        [0, 7, 12, 16, 19, 24].forEach((s, i) => this.tone(NOTE(84 + s), 0.15, { type: 'sine', vol: 0.08, at: 0.2 + i * 0.07, verb: 0.7 })); break;
      case 'faint': this.tone(600, 0.6, { type: 'triangle', vol: 0.12, slide: 0.3 }); break;
      case 'eat': for (let i = 0; i < 3; i++) this.noise(0.05, { vol: 0.2, filter: 'bandpass', f0: 2500, q: 2, at: i * 0.16 }); this.tone(880, 0.1, { type: 'sine', vol: 0.08, at: 0.5, slide: 1.3 }); break;
      case 'happy': this.tone(NOTE(81), 0.08, { type: 'sine', vol: 0.12 }); this.tone(NOTE(86), 0.12, { type: 'sine', vol: 0.12, at: 0.08, verb: 0.4 }); break;
      case 'cheer': this.noise(1.4, { vol: 0.18, filter: 'bandpass', f0: 1100, q: 0.5, a: 0.2, r: 0.6 }); this.noise(1.2, { vol: 0.08, filter: 'bandpass', f0: 2600, q: 1, a: 0.3, r: 0.5, at: 0.1 }); break;
      case 'seal': this.tone(NOTE(55), 0.6, { type: 'sine', vol: 0.15, verb: 0.6 }); this.tone(NOTE(62), 0.5, { type: 'sine', vol: 0.1, at: 0.1, verb: 0.6 }); break;
      case 'unlock':
        this.noise(0.15, { vol: 0.25, filter: 'bandpass', f0: 3000, q: 2 });
        [0, 4, 7, 12, 16, 19].forEach((s, i) => this.tone(NOTE(67 + s), 0.18, { type: 'triangle', vol: 0.12, at: 0.15 + i * 0.07, verb: 0.6 })); break;
      case 'step': this.noise(0.03, { vol: 0.05 * (opt.vol || 1), filter: 'lowpass', f0: 500 }); break;
      // 第2部 世界5・6
      case 'bell': {      // 大きな鐘：低い音と、少しずれた高い音が長く響く
        const f0 = 196 * p;
        this.tone(f0, 2.0, { type: 'sine', vol: 0.24, a: 0.002, d: 0.5, sus: 0.4, r: 1.8, verb: 0.9 });
        this.tone(f0 * 2.76, 1.3, { type: 'sine', vol: 0.08, a: 0.002, d: 0.3, sus: 0.3, r: 1.2, verb: 0.8 });
        this.tone(f0 * 5.4, 0.7, { type: 'sine', vol: 0.04, a: 0.002, d: 0.2, sus: 0.2, r: 0.8, verb: 0.7 });
        this.tone(f0 * 0.5, 1.6, { type: 'triangle', vol: 0.08, a: 0.01, d: 0.4, sus: 0.4, r: 1.2 });
        break;
      }
      case 'wave': this.noise(1.3, { vol: 0.16, filter: 'lowpass', f0: 360, f1: 1500, a: 0.5, r: 0.7 }); this.noise(0.7, { vol: 0.05, filter: 'highpass', f0: 3200, at: 0.55, r: 0.4 }); break;
      case 'whistle': this.tone(1350 * p, 0.18, { type: 'sine', vol: 0.13, slide: 1.25, a: 0.02 }); this.tone(1700 * p, 0.3, { type: 'sine', vol: 0.13, at: 0.24, slide: 1.3, a: 0.02, vib: 0.02 }); break;
      case 'bubble': for (let i = 0; i < 4; i++) this.tone(260 + i * 70 * p, 0.06, { type: 'sine', vol: 0.09, slide: 2.2, a: 0.003, d: 0.04, sus: 0.1, r: 0.04, at: i * 0.06 }); break;
      case 'thunder':
        this.noise(0.12, { vol: 0.35, filter: 'highpass', f0: 1500 });
        this.noise(2.2, { vol: 0.34, filter: 'lowpass', f0: 320, f1: 70, a: 0.05, r: 1.0, at: 0.08 });
        this.tone(42, 2.0, { type: 'sine', vol: 0.28, a: 0.1, r: 1.2, vib: 0.08, at: 0.08 });
        break;
      case 'drip': this.tone(1150 * p, 0.07, { type: 'sine', vol: 0.09, slide: 0.55, a: 0.002, d: 0.05, sus: 0.1, r: 0.25, verb: 0.7 }); break;
      case 'mine': this.noise(0.05, { vol: 0.26, filter: 'bandpass', f0: 3200 * p, q: 3 }); this.tone(2100 * p, 0.12, { type: 'triangle', vol: 0.1, a: 0.002, d: 0.08, sus: 0.2, r: 0.15, verb: 0.4 }); break;
      case 'flash': this.tone(1700, 0.5, { type: 'sine', vol: 0.12, slide: 0.45, verb: 0.6 }); this.noise(0.5, { vol: 0.12, filter: 'highpass', f0: 4000, f1: 1500, verb: 0.5 }); break;
      // 第2部 世界7
      case 'gust': this.noise(1.4, { vol: 0.2 * (opt.vol || 1), filter: 'bandpass', f0: 380, f1: 1700, q: 1.6, a: 0.45, r: 0.7 }); this.noise(1.0, { vol: 0.06 * (opt.vol || 1), filter: 'highpass', f0: 2600, f1: 5200, a: 0.4, r: 0.5, at: 0.2 }); break;
      case 'chime':      // 鈴：高い音がいくつか、少しずつずれて鳴る
        [0, 0.09, 0.2, 0.33].forEach((at, i) => this.tone([2093, 2637, 3136, 2349][i] * p, 0.5, { type: 'sine', vol: 0.09, a: 0.002, d: 0.12, sus: 0.3, r: 0.9, at, verb: 0.8 }));
        this.tone(1568 * p, 0.8, { type: 'triangle', vol: 0.05, a: 0.003, d: 0.2, sus: 0.3, r: 1.0, verb: 0.8 }); break;
      case 'updraft':
        this.noise(1.6, { vol: 0.24, filter: 'bandpass', f0: 260, f1: 2400, q: 1.1, a: 0.15, r: 0.8 });
        this.tone(330 * p, 1.2, { type: 'sine', vol: 0.1, slide: 2.4, a: 0.1, verb: 0.6 }); this.tone(495 * p, 1.0, { type: 'triangle', vol: 0.05, slide: 2.2, a: 0.2, at: 0.1, verb: 0.6 }); break;
      case 'zap':
        for (let i = 0; i < 5; i++) this.noise(0.03, { vol: 0.22, filter: 'highpass', f0: 2500 + Math.random() * 3000, at: i * 0.045 + Math.random() * 0.02 });
        this.tone(140 * p, 0.25, { type: 'square', vol: 0.07, slide: 0.6, at: 0.02 }); break;
      default: break;
    }
  }

  // ---------------------------------------------------------------- BGM
  bgm(name) {
    if (!this.ctx) { this._pendingBgm = name; return; }
    if (this.bgmName === name) return;
    this.bgmName = name;
    const c = this.ctx;
    const old = this._track;
    if (old) { old.gain.gain.setTargetAtTime(0.0001, c.currentTime, 0.4); setTimeout(() => { try { old.gain.disconnect(); } catch (_) { /* */ } }, 2500); old.dead = true; }
    this._track = null;
    if (!name || !TRACKS[name]) return;
    const T = TRACKS[name];
    const g = c.createGain(); g.gain.value = 0.0001; g.connect(this.bgmBus);
    g.gain.setTargetAtTime(0.22 * T.vol, c.currentTime + 0.05, 0.5);
    const vg = c.createGain(); vg.gain.value = 0.5; g.connect(vg); vg.connect(this.verb);
    const tr = { def: T, gain: g, next: c.currentTime + 0.1, step: 0, song: this._compose(T), dead: false };
    this._track = tr;
    if (!this._timer) this._timer = setInterval(() => this._schedule(), 30);
  }

  _compose(T) {
    const R = rng(T.seed);
    const bars = T.prog.length;
    const mel = [];   // 1小節=8分音符×8
    let prev = 4;
    for (let b = 0; b < bars; b++) {
      const chord = T.prog[b];
      const tones = [chord, chord + 2, chord + 4];
      const bar = [];
      const rhythm = [[1, 0, 1, 0, 1, 1, 1, 0], [1, 0, 0, 1, 1, 0, 1, 0], [1, 1, 1, 0, 1, 0, 0, 0], [1, 0, 1, 1, 1, 0, 1, 1]][Math.floor(R() * 4)];
      for (let s = 0; s < 8; s++) {
        if (!rhythm[s] || (b % 4 === 3 && s > 4)) { bar.push(null); continue; }
        let deg;
        if (s === 0 || R() < 0.45) deg = tones[Math.floor(R() * 3)] + (R() < 0.3 ? 7 : 0);
        else deg = prev + (R() < 0.5 ? 1 : -1) * (R() < 0.75 ? 1 : 2);
        deg = Math.max(-1, Math.min(11, deg));
        prev = deg;
        bar.push(deg);
      }
      if (b % 4 === 3) bar[0] = tones[0] + 7;
      mel.push(bar);
    }
    return mel;
  }

  _degToMidi(T, deg, oct = 0) {
    const sc = T.scale;
    const o = Math.floor(deg / 7), i = ((deg % 7) + 7) % 7;
    return T.root + sc[i] + 12 * (o + oct);
  }

  _schedule() {
    const tr = this._track; if (!tr || tr.dead) return;
    const c = this.ctx, T = tr.def;
    const s8 = 60 / T.bpm / 2;
    while (tr.next < c.currentTime + 0.15) {
      const step = tr.step;
      const bar = Math.floor(step / 8) % T.prog.length, s = step % 8;
      const loop = Math.floor(step / (8 * T.prog.length));
      let t = tr.next;
      if (T.swing && s % 2 === 1) t += s8 * T.swing;
      const at = t - c.currentTime;
      const chord = T.prog[bar];
      const dest = tr.gain;
      // パッド（小節の頭で和音）
      if (T.pad && s === 0) {
        [0, 2, 4].forEach((k) => {
          const f = NOTE(this._degToMidi(T, chord + k, -1));
          this.tone(f, s8 * 7.5, { type: 'triangle', vol: 0.055, a: 0.25, d: 0.4, sus: 0.7, r: 0.5, at, dest, detune: k * 3 });
        });
      }
      // ベース
      if (T.bass && (s === 0 || s === 4 || (T.drums >= 2 && (s === 3 || s === 6)))) {
        const deg = s === 4 && T.drums < 2 ? chord + 4 : chord;
        this.tone(NOTE(this._degToMidi(T, deg, -2)), s8 * (T.drums >= 2 ? 0.9 : 1.8), { type: T.drums >= 3 ? 'sawtooth' : 'triangle', vol: T.drums >= 3 ? 0.07 : 0.14, a: 0.01, d: 0.15, sus: 0.5, r: 0.08, at, dest });
      }
      // パイプオルガン（世界8）：低い和音を、倍音を重ねた音で長くのばす
      if (T.organ && s === 0) {
        [0, 2, 4].forEach((k) => {
          const f = NOTE(this._degToMidi(T, chord + k, -2));
          this.tone(f, s8 * 7.8, { type: 'square', vol: 0.016, a: 0.18, d: 0.3, sus: 0.85, r: 0.6, at, dest, detune: k * 2 });
          this.tone(f * 2, s8 * 7.8, { type: 'sine', vol: 0.03, a: 0.22, d: 0.3, sus: 0.85, r: 0.6, at, dest });
          this.tone(f * 3, s8 * 7.8, { type: 'sine', vol: 0.012, a: 0.25, d: 0.3, sus: 0.8, r: 0.6, at, dest });
        });
      }
      // 遠くの鐘（世界8）：4小節に1回、低くごーんと
      if (T.toll && s === 0 && bar % 4 === 0) {
        const f = NOTE(this._degToMidi(T, chord, -1));
        this.tone(f, 2.6, { type: 'sine', vol: 0.09, a: 0.004, d: 1.6, sus: 0.15, r: 1.4, at, dest });
        this.tone(f * 2.76, 1.6, { type: 'sine', vol: 0.03, a: 0.004, d: 0.9, sus: 0.1, r: 1.0, at, dest });
        this.tone(f * 5.4, 0.9, { type: 'sine', vol: 0.012, a: 0.003, d: 0.5, sus: 0.05, r: 0.6, at, dest });
      }
      // 鎖のきしみ（世界8の夜）：ときどき、ぎいっと
      if (T.chainc && s === 6 && ((step * 3 + loop) % 7 === 0)) this.noise(0.35, { vol: 0.03, filter: 'bandpass', f0: 900, f1: 1500, q: 6, at, dest });
      // 最後のボス：2周目からは、これまでのボス曲の旋律を1小節ずつ、オクターブ上でかさねる
      if (T.medley && loop >= 1 && s % 2 === 0) {
        const ML = T === TRACKS.final ? MEDLEY_FINAL : MEDLEY;      // ラスボスは世界8のボス曲もまぜる
        const id = ML[(loop - 1 + Math.floor(bar / 2)) % ML.length];
        const md = TRACKS[id];
        tr.medley ||= {};
        const song = (tr.medley[id] ||= this._compose(md));
        const d2 = song[bar % song.length][s];
        if (d2 != null) this.tone(NOTE(this._degToMidi(T, d2, 1)), s8 * 0.7, { type: 'triangle', vol: 0.03, a: 0.01, d: 0.1, sus: 0.6, r: 0.1, at, dest });
      }
      // メロディ（2周目以降は1オクターブ上の飾りも）
      const deg = tr.song[bar][s];
      if (deg != null && !(loop % 4 === 3 && bar < 2)) {
        const m = this._degToMidi(T, deg, T.lead === 'bell' ? 1 : 0);
        const f = NOTE(m);
        if (T.lead === 'bell') { this.tone(f, s8 * 0.5, { type: 'sine', vol: 0.09, a: 0.003, d: 0.3, sus: 0.2, r: 0.5, at, dest }); this.tone(f * 2, s8 * 0.3, { type: 'sine', vol: 0.03, a: 0.003, d: 0.15, sus: 0.1, r: 0.3, at, dest }); }
        else if (T.lead === 'flute') this.tone(f, s8 * 0.9, { type: 'triangle', vol: 0.085, a: 0.03, d: 0.1, sus: 0.7, r: 0.12, at, dest, vib: 0.008 });
        else if (T.lead === 'square') this.tone(f, s8 * 0.7, { type: 'square', vol: 0.04, a: 0.005, d: 0.08, sus: 0.6, r: 0.06, at, dest });
        else this.tone(f, s8 * 0.8, { type: 'sawtooth', vol: 0.04, a: 0.005, d: 0.1, sus: 0.6, r: 0.08, at, dest });
      }
      // アルペジオ（静かな曲）
      if (!T.drums && s % 2 === 1) {
        const k = [0, 2, 4, 2][(s >> 1) % 4];
        this.tone(NOTE(this._degToMidi(T, chord + k, 0)), s8 * 0.6, { type: 'sine', vol: 0.035, a: 0.005, d: 0.2, sus: 0.2, r: 0.3, at, dest });
      }
      // 太鼓（火山の曲）・溶岩の泡（夜の火山）
      if (T.taiko && (s === 0 || s === 3 || s === 6)) {
        this.tone(68, 0.24, { type: 'sine', vol: s === 0 ? 0.3 : 0.2, slide: 0.55, a: 0.002, d: 0.12, sus: 0.3, r: 0.1, at, dest });
        this.noise(0.1, { vol: 0.06, filter: 'lowpass', f0: 420, at, dest });
      }
      if (T.bubble && s === 5 && ((step * 7) % 3 === 0)) this.tone(180 + ((step * 13) % 5) * 30, 0.08, { type: 'sine', vol: 0.05, slide: 1.8, a: 0.004, d: 0.05, sus: 0.1, r: 0.05, at, dest });
      // 手拍子（砂漠）：2拍目と4拍目に、少しずらして2回
      if (T.clap && (s === 2 || s === 6)) {
        this.noise(0.05, { vol: 0.09, filter: 'bandpass', f0: 1300, q: 1.2, at, dest });
        this.noise(0.04, { vol: 0.06, filter: 'bandpass', f0: 1500, q: 1.2, at: at + 0.018, dest });
      }
      // 鈴（砂漠の夜・雪原）：ときどき高い音がちりんと鳴る
      if (T.chime && s % 2 === 1 && ((step * 5 + loop) % 3 === 0)) {
        const f = NOTE(this._degToMidi(T, chord + [4, 7, 9][step % 3], 2));
        this.tone(f, 0.25, { type: 'sine', vol: 0.03, a: 0.002, d: 0.18, sus: 0.1, r: 0.35, at, dest });
        this.noise(0.03, { vol: 0.015, filter: 'highpass', f0: 6500, at, dest });
      }
      // 合唱（オーロラの夜）：和音の上で「あー」とのびる声
      if (T.choir && s === 0) {
        [0, 4].forEach((k) => this.tone(NOTE(this._degToMidi(T, chord + k, 1)), s8 * 7.6, { type: 'sine', vol: 0.03, a: 0.6, d: 0.5, sus: 0.8, r: 0.8, at, dest, vib: 0.012 }));
      }
      // スチールドラム（群島の昼）：うらの拍に、和音の音をぽんと鳴らす
      if (T.steel && (s === 1 || s === 3 || s === 6)) {
        const f = NOTE(this._degToMidi(T, chord + [0, 2, 4][(step + loop) % 3], 1));
        this.tone(f, 0.18, { type: 'sine', vol: 0.05, a: 0.002, d: 0.12, sus: 0.15, r: 0.2, at, dest });
        this.tone(f * 2.01, 0.1, { type: 'triangle', vol: 0.018, a: 0.002, d: 0.06, sus: 0.1, r: 0.1, at, dest });
      }
      // 波の音：2小節に1回、ざあっと寄せて返す
      if (T.waves && s === 0 && bar % 2 === 0) this.noise(s8 * 7, { vol: 0.05, filter: 'lowpass', f0: 380, f1: 1200, a: s8 * 3, r: s8 * 3, at, dest });
      // しずく（地底）：ときどき、ぴちょんと高い音
      if (T.drip && s % 4 === 2 && ((step * 11 + loop * 3) % 5 === 0)) this.tone(1100 + ((step * 37) % 7) * 90, 0.07, { type: 'sine', vol: 0.045, slide: 0.55, a: 0.002, d: 0.05, sus: 0.1, r: 0.25, at, dest });
      // 打楽器
      if (T.drums) {
        const kick = T.drums >= 2 ? (s === 0 || s === 4 || (T.drums >= 3 && s === 6)) : (s === 0 || s === 4);
        if (kick) { this.tone(140, 0.08, { type: 'sine', vol: T.drums >= 2 ? 0.32 : 0.18, slide: 0.35, a: 0.002, d: 0.06, sus: 0.2, r: 0.05, at, dest }); }
        if ((T.drums >= 2 && (s === 2 || s === 6)) || (T.drums === 1 && s === 4)) this.noise(0.06, { vol: T.drums >= 2 ? 0.14 : 0.06, filter: 'bandpass', f0: 1800, q: 0.7, at, dest });
        if (T.drums >= 2 || s % 2 === 0) this.noise(0.02, { vol: 0.035, filter: 'highpass', f0: 7000, at, dest });
      }
      tr.step++;
      tr.next += s8;
    }
  }

  /** 短いジングル（勝利など） */
  jingle(kind) {
    if (!this.ctx) return;
    const seq = kind === 'win' ? [[72, 0], [76, 0.12], [79, 0.24], [84, 0.36], [83, 0.6], [84, 0.75]] : [[67, 0], [72, 0.15], [76, 0.3], [79, 0.45]];
    seq.forEach(([n, t]) => this.tone(NOTE(n), 0.18, { type: 'square', vol: 0.06, at: t, verb: 0.4 }));
    this.tone(NOTE(seq[seq.length - 1][0] - 12), 0.8, { type: 'triangle', vol: 0.1, at: seq[seq.length - 1][1], verb: 0.5 });
  }
}

export const audio = new GameAudio();
