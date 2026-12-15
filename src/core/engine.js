// 描画・時間・画面切り替え・画質の自動調整
import * as THREE from 'three';
import { tickShared } from './toon.js';
import { clamp } from './util.js';

class Engine {
  init(canvas) {
    this.canvas = canvas;
    const isTouch = matchMedia('(pointer: coarse)').matches;
    this.isTouch = isTouch;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false, stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.maxDpr = Math.min(window.devicePixelRatio || 1, isTouch ? 1.75 : 1.5);
    this.dpr = Math.min(this.maxDpr, isTouch ? 1.5 : 1.25);
    this.quality = 'auto';
    this.renderer.setPixelRatio(this.dpr);
    this.clock = new THREE.Clock();
    this.time = 0;          // 実時間
    this.gameTime = 0;      // 時間の流れ（スロー・ヒットストップ込み）
    this.timeScale = 1;
    this._slow = { t: 0, scale: 1 };
    this._stop = 0;
    this._shake = { t: 0, dur: 0, amp: 0 };
    this.shakeOffset = new THREE.Vector3();
    this.scene = null;
    this._ft = []; this._lastAdj = 0;
    this.width = 1; this.height = 1;
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    this.resize();
    this.fadeEl = document.createElement('div');
    this.fadeEl.className = 'fade on';
    document.body.appendChild(this.fadeEl);
    document.addEventListener('visibilitychange', () => { this.clock.getDelta(); });
    this.renderer.setAnimationLoop(() => this.frame());
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.width = w; this.height = h;
    this.renderer.setSize(w, h, false);
    if (this.scene && this.scene.camera) {
      this.scene.camera.aspect = w / h;
      this.scene.camera.updateProjectionMatrix();
    }
    if (this.scene && this.scene.onResize) this.scene.onResize(w, h);
  }

  setQuality(q) {
    this.quality = q;
    if (q === 'high') this.dpr = this.maxDpr;
    else if (q === 'low') this.dpr = 1;
    else this.dpr = Math.min(this.maxDpr, 1.5);
    this.renderer.setPixelRatio(this.dpr);
    this.resize();
  }

  /** 画面を切り替える（暗転つき） */
  async go(scene, params = {}) {
    if (this._going) return;
    this._going = true;
    await this.fade(true, params.fadeColor);
    if (this.scene) { try { await this.scene.exit(); } catch (e) { console.error(e); } }
    this.scene = null;
    this.renderer.renderLists.dispose();
    await scene.enter(params);
    this.scene = scene;
    this.resize();
    this.clock.getDelta();
    this._going = false;
    await this.fade(false);
  }

  fade(on, color) {
    return new Promise((res) => {
      this.fadeEl.classList.toggle('white', color === 'white');
      requestAnimationFrame(() => {
        this.fadeEl.classList.toggle('on', on);
        setTimeout(res, 470);
      });
    });
  }

  /** ヒットストップ（一瞬止める） */
  hitStop(sec = 0.07) { this._stop = Math.max(this._stop, sec); }
  /** スローモーション */
  slowMo(sec = 0.6, scale = 0.25) { this._slow.t = sec; this._slow.scale = scale; }
  /** 画面のゆれ */
  shake(amp = 0.15, dur = 0.3) { if (amp >= this._shake.amp * (this._shake.t / Math.max(this._shake.dur, 1e-3))) { this._shake.amp = amp; this._shake.dur = dur; this._shake.t = dur; } }

  frame() {
    let dt = this.clock.getDelta();
    if (dt > 0.1) dt = 0.1;
    this.time += dt;
    // 画質の自動調整（重いときは解像度を下げる）
    if (this.quality === 'auto' && this.scene && !this._going) {
      this._ft.push(dt);
      if (this._ft.length > 90) {
        const avg = this._ft.reduce((a, b) => a + b, 0) / this._ft.length;
        this._ft.length = 0;
        if (this.time - this._lastAdj > 2.5) {
          if (avg > 1 / 50 && this.dpr > 0.85) { this.dpr = Math.max(0.85, this.dpr - 0.2); this.renderer.setPixelRatio(this.dpr); this.resize(); this._lastAdj = this.time; }
          else if (avg < 1 / 58 && this.dpr < this.maxDpr - 0.05 && this.time - this._lastAdj > 8) { this.dpr = Math.min(this.maxDpr, this.dpr + 0.1); this.renderer.setPixelRatio(this.dpr); this.resize(); this._lastAdj = this.time; }
        }
      }
    }
    let scale = this.timeScale;
    if (this._stop > 0) { this._stop -= dt; scale = 0; }
    else if (this._slow.t > 0) { this._slow.t -= dt; scale *= this._slow.scale; }
    const gdt = dt * scale;
    this.gameTime += gdt;
    // ゆれ
    if (this._shake.t > 0) {
      this._shake.t -= dt;
      const k = clamp(this._shake.t / this._shake.dur) * this._shake.amp;
      this.shakeOffset.set((Math.random() - 0.5) * 2 * k, (Math.random() - 0.5) * 2 * k, (Math.random() - 0.5) * k);
    } else this.shakeOffset.set(0, 0, 0);
    if (this.scene) {
      tickShared(this.gameTime, this.scene.wind ?? 1);
      try { this.scene.update(gdt, dt); } catch (e) { console.error(e); }
      // 戦いの画面（src/ui/duel.js）が出ているあいだは、世界ではなくそちらを描く
      if (this.overlay) { try { this.overlay.render(this.renderer, dt); } catch (e) { console.error(e); } }
      else if (this.scene && this.scene.scene && this.scene.camera) {
        const cam = this.scene.camera;
        cam.position.add(this.shakeOffset);
        this.renderer.render(this.scene.scene, cam);
        cam.position.sub(this.shakeOffset);
      }
      if (this.scene && this.scene.afterRender) this.scene.afterRender(dt);
    }
  }
}

export const engine = new Engine();
