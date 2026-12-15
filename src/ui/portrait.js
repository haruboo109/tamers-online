// 魔獣・人物の「顔写真」を別の小さな描画で作って画像にする（メニュー・会話・HUD用）
import * as THREE from 'three';
import { loadGLB, Model3D } from '../core/assets.js';
import { CAVE } from '../core/toon.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

class PortraitMaker {
  constructor() { this.cache = new Map(); this.queue = Promise.resolve(); }
  _init() {
    if (this.renderer) return;
    const c = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas: c, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(1);
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x8a7a60, 1.05));
    const d = new THREE.DirectionalLight(0xffffff, 1.75); d.position.set(2, 3, 4); this.scene.add(d);
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.05, 50);
  }
  /** key が同じなら前に作った画像を返す */
  get(key, url, opts = {}) {
    if (this.cache.has(key)) return this.cache.get(key);
    const p = (this.queue = this.queue.then(() => this._make(url, opts)).catch((e) => { console.warn(e); return ''; }));
    this.cache.set(key, p);
    return p;
  }
  async _make(url, { appearance = null, sp = null, frame = 'body', size = 256, clip = 'idle', t = 0.4, hair = null, colors = null, yaw = 0.55 } = {}) {
    this._init();
    const gltf = await loadGLB(url);
    const root = SkeletonUtils.clone(gltf.scene);
    const m = new Model3D(root, gltf.animations, { outline: 0.012 });
    if (appearance) m.setAppearance({ ...appearance, scale: 1 }, sp);
    if (hair != null) m.setAppearance({ parts: { hair } });
    if (colors) applyHumanColors(m, colors);
    m.play(clip, { fade: 0 });
    m.mixer.update(t);
    m.group.rotation.y = yaw;
    this.scene.add(m.group);
    m.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m.group);
    const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
    let target, dist;
    const head = frame === 'face' ? m.bone('head') : null;
    if (head) {
      // 人物の顔：頭の骨の位置で合わせる（帽子や髪が高くても顔が真ん中に来る）
      target = head.getWorldPosition(new THREE.Vector3());
      target.y += 0.16 * (sz.y / 1.6 > 0.7 ? 1 : sz.y / 1.6);
      dist = 1.5;
    } else if (frame === 'face') {
      target = new THREE.Vector3(c.x, box.max.y - sz.y * 0.16, c.z);
      dist = sz.y * 0.95;
    } else {
      target = c.clone();
      dist = Math.max(sz.x, sz.y, sz.z) * 2.25;
    }
    this.camera.position.set(target.x, target.y + dist * 0.12, target.z + dist);
    this.camera.lookAt(target);
    this.renderer.setSize(size, size, false);
    this.renderer.setClearColor(0x000000, 0);
    const dk = CAVE.uCaveDark.value; CAVE.uCaveDark.value = 0;     // 地底洞の暗さは顔写真には入れない
    this.renderer.render(this.scene, this.camera);
    CAVE.uCaveDark.value = dk;
    const url2 = this.renderer.domElement.toDataURL('image/png');
    this.scene.remove(m.group);
    m.dispose();
    return url2;
  }
}

/** 人物の髪・服の色を差し替える（色違いの仕組みを使う） */
export function applyHumanColors(model, { cloth, hair, clothDef = '#2F4F9A', hairDef = '#6B4226' }) {
  for (const mt of model.mats) {
    const u = mt.userData.u;
    u.uShiny.value = 1;
    u.uDefMain.value.set(clothDef); u.uShinyMain.value.set(cloth || clothDef);
    u.uDefSub.value.set(hairDef); u.uShinySub.value.set(hair || hairDef);
    u.uDefAcc.value.set('#ffffff'); u.uShinyAcc.value.set('#ffffff');
  }
}

export const portraits = new PortraitMaker();
/** 見た目が変わったら顔写真を作り直すための印（色合い・模様・部品・色違い・変異） */
export function appKey(ap = {}) { return [ap.hue || 0, ap.pattern || 0, JSON.stringify(ap.parts || {}), ap.shiny ? 1 : 0, ap.mutation ? 1 : 0].join(':'); }
