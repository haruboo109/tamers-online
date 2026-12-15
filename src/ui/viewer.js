// メニューの中の小さな3D表示（指でくるくる回せる）
import * as THREE from 'three';
import { loadGLB, Model3D } from '../core/assets.js';
import { CAVE } from '../core/toon.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export class Viewer3D {
  constructor(container) {
    this.el = container;
    this.canvas = document.createElement('canvas');
    container.appendChild(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x8a7a60, 1.05));
    const d = new THREE.DirectionalLight(0xffffff, 1.8); d.position.set(2, 4, 4); this.scene.add(d);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.05, 80);
    this.yaw = 0.5; this.dragging = false; this.auto = true;
    this.model = null;
    this.extra = null;
    this.canvas.addEventListener('pointerdown', (e) => { this.dragging = true; this.lx = e.clientX; this.auto = false; e.stopPropagation(); try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* */ } });
    this.canvas.addEventListener('pointermove', (e) => { if (this.dragging) { this.yaw += (e.clientX - this.lx) * 0.012; this.lx = e.clientX; } });
    this.canvas.addEventListener('pointerup', () => { this.dragging = false; });
    this.clock = new THREE.Clock();
    this.alive = true;
    const loop = () => { if (!this.alive) return; this.frame(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  async show(url, { appearance = null, sp = null, silhouette = false, clip = 'idle' } = {}) {
    const token = (this.token = (this.token || 0) + 1);
    const gltf = await loadGLB(url);
    if (token !== this.token || !this.alive) return;
    if (this.model) { this.scene.remove(this.model.group); this.model.dispose(); this.model = null; }
    const root = SkeletonUtils.clone(gltf.scene);
    const m = new Model3D(root, gltf.animations, { outline: 0.012 });
    if (appearance) m.setAppearance({ ...appearance, scale: 1 }, sp);
    if (silhouette) { for (const mt of m.mats) { mt.userData.u.uDim.value = 0.0; mt.userData.u.uRim.value = 0; } }
    m.play(clip, { fade: 0 });
    this.scene.add(m.group);
    this.model = m;
    m.group.updateMatrixWorld(true);
    m.mixer.update(0.01);
    const box = new THREE.Box3().setFromObject(m.group);
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
    this.center = c;
    this.dist = Math.max(s.x, s.y, s.z) * 2.3;
  }
  play(name, once = true) {
    if (!this.model) return;
    if (once) this.model.play(name, { loop: false, force: true, onEnd: () => this.model && this.model.play('idle', { fade: 0.25 }) });
    else this.model.play(name);
  }
  flash(c = 0xffffff) { if (this.model) this.model.flash(c, 1, 2.5); }
  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const w = this.el.clientWidth, hh = this.el.clientHeight;
    if (!w || !hh) return;
    if (this.canvas.width !== Math.floor(w * this.renderer.getPixelRatio())) { this.renderer.setSize(w, hh, false); this.camera.aspect = w / hh; this.camera.updateProjectionMatrix(); }
    if (this.auto) this.yaw += dt * 0.5;
    if (this.model) {
      this.model.update(dt);
      this.model.group.rotation.y = this.yaw;
      const c = this.center;
      this.camera.position.set(c.x, c.y + this.dist * 0.18, c.z + this.dist);
      this.camera.lookAt(c);
    }
    const dk = CAVE.uCaveDark.value; CAVE.uCaveDark.value = 0;     // 地底洞の暗さはメニューの3D表示には入れない
    this.renderer.render(this.scene, this.camera);
    CAVE.uCaveDark.value = dk;
  }
  dispose() {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    if (this.model) this.model.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.canvas.remove();
  }
}
