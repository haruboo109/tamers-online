// .glb の読み込みとモデルの複製（骨付き）、トゥーン＋輪郭線の付け替え、動きの再生
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { makeToon, makeOutline, makeStatic, makeFoliage } from './toon.js';

const loader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
draco.preload();
loader.setDRACOLoader(draco);
const cache = new Map();
let onProgress = null;
export function setProgressHandler(fn) { onProgress = fn; }

export function loadGLB(url) {
  if (!cache.has(url)) {
    cache.set(url, new Promise((res, rej) => loader.load(url, (g) => { onProgress && onProgress(url); res(g); }, undefined, (e) => { cache.delete(url); rej(e); })));
  }
  return cache.get(url);
}

export function preload(urls) { return Promise.all(urls.map(loadGLB)); }

/** 骨付きキャラ（魔獣・人物）を1体ぶん作る */
export async function spawnCharacter(url, opts = {}) {
  const gltf = await loadGLB(url);
  const root = SkeletonUtils.clone(gltf.scene);
  return new Model3D(root, gltf.animations, opts);
}

/** 動かない小物・建物（同じ形を何度も置く場合は instanced を使う） */
export async function spawnStatic(url, opts = {}) {
  const gltf = await loadGLB(url);
  const root = gltf.scene.clone(true);
  const mats = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const kind = (o.name.startsWith('fol_') || opts.foliage) ? 'fol' : 'st';
    if (!mats.has(kind)) mats.set(kind, kind === 'fol' ? makeFoliage(opts) : makeStatic(opts));
    o.material = mats.get(kind);
    if (opts.outline) addOutline(o, opts.outline);
  });
  return root;
}

export function addOutline(mesh, width) {
  const om = makeOutline(width);
  let ol;
  if (mesh.isSkinnedMesh) {
    ol = new THREE.SkinnedMesh(mesh.geometry, om);
    ol.bind(mesh.skeleton, mesh.bindMatrix);
    ol.bindMode = mesh.bindMode;
  } else {
    ol = new THREE.Mesh(mesh.geometry, om);
  }
  ol.name = mesh.name + '_ol';
  ol.position.copy(mesh.position); ol.quaternion.copy(mesh.quaternion); ol.scale.copy(mesh.scale);
  ol.frustumCulled = false;
  ol.renderOrder = mesh.renderOrder;
  ol.userData.outlineOf = mesh;
  mesh.parent.add(ol);
  return ol;
}

export class Model3D {
  constructor(root, animations, opts = {}) {
    this.root = root;
    this.group = new THREE.Group();
    this.group.add(root);
    this.mats = [];
    this.outlines = [];
    this.meshes = [];
    const meshes = [];
    root.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const o of meshes) {
      const n = o.name;
      const glow = /glow/.test(n);
      const trans = /trans/.test(n);
      const m = makeToon({ ...opts, glow: glow ? 1 : 0 });
      if (trans) { m.transparent = true; m.opacity = 0.72; m.depthWrite = false; o.renderOrder = 2; }
      o.material = m;
      o.frustumCulled = false;
      this.mats.push(m);
      this.meshes.push(o);
      const noOutline = /_nol|glow|trans/.test(n);
      if (opts.outline !== 0 && !noOutline) this.outlines.push(addOutline(o, opts.outline ?? 0.012));
    }
    this.mixer = new THREE.AnimationMixer(root);
    this.clips = {};
    for (const c of animations) this.clips[c.name] = c;
    this.current = null;
    this.currentName = '';
    this._flash = 0;
    this._flashDecay = 6;
    this.baseScale = 1;
  }

  has(name) { return !!this.clips[name]; }

  /** 動きを切り替える。once=true なら1回だけ再生して終わったら onEnd */
  play(name, { fade = 0.18, loop = true, speed = 1, force = false, onEnd = null } = {}) {
    const clip = this.clips[name];
    if (!clip) return null;
    if (!force && this.currentName === name && this.current && this.current.isRunning() && loop) return this.current;
    const act = this.mixer.clipAction(clip);
    act.reset();
    act.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    act.clampWhenFinished = !loop;
    act.setEffectiveTimeScale(speed);
    act.setEffectiveWeight(1);
    if (this.current && this.current !== act) {
      act.crossFadeFrom(this.current, fade, false);
    } else {
      act.fadeIn(Math.min(fade, 0.05));
    }
    act.play();
    this.current = act;
    this.currentName = name;
    if (this._onEnd) { this.mixer.removeEventListener('finished', this._onEnd); this._onEnd = null; }
    if (!loop && onEnd) {
      this._onEnd = (e) => {
        if (e.action === act) {
          this.mixer.removeEventListener('finished', this._onEnd); this._onEnd = null; onEnd();
        }
      };
      this.mixer.addEventListener('finished', this._onEnd);
    }
    return act;
  }

  clipLength(name) { return this.clips[name] ? this.clips[name].duration : 0; }

  update(dt) {
    this.mixer.update(dt);
    if (this._flash > 0) {
      this._flash = Math.max(0, this._flash - dt * this._flashDecay);
      for (const m of this.mats) m.userData.u.uFlash.value = this._flash;
    }
  }

  flash(color = 0xffffff, amount = 0.85, decay = 6) {
    this._flash = amount; this._flashDecay = decay;
    for (const m of this.mats) { m.userData.u.uFlashColor.value.set(color); m.userData.u.uFlash.value = amount; }
  }

  /** 見た目（個体差）を反映：hue(度), pattern(0-3), shiny, mutation, scale, parts:{名前:表示} */
  setAppearance(app = {}, sp = null) {
    for (const m of this.mats) {
      const u = m.userData.u;
      u.uHue.value = THREE.MathUtils.degToRad(app.hue || 0);
      u.uPattern.value = app.pattern || 0;
      u.uMut.value = app.mutation ? 1 : 0;
      u.uShiny.value = app.shiny ? 1 : 0;
      if (sp) {
        u.uDefMain.value.set(sp.colors.main); u.uDefSub.value.set(sp.colors.sub); u.uDefAcc.value.set(sp.colors.acc);
        if (sp.shiny) { u.uShinyMain.value.set(sp.shiny.main); u.uShinySub.value.set(sp.shiny.sub); u.uShinyAcc.value.set(sp.shiny.acc); }
        if (sp.patScale) u.uPatScale.value = sp.patScale;
      }
      // Color.set は sRGB の16進を線形に直して持つので、頂点カラー（線形）とそのまま比べられる
    }
    const s = (app.scale || 1) * this.baseScale;
    this.root.scale.setScalar(s);
    // パーツの出し分け：名前が var_<グループ>_<番号> のメッシュ
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const name = o.userData.outlineOf ? o.userData.outlineOf.name : o.name;
      const mm = /var_([a-z]+)_(\d)/.exec(name);
      if (mm) {
        const want = (app.parts && app.parts[mm[1]] != null) ? app.parts[mm[1]] : 0;
        o.visible = (+mm[2] === want);
      }
      if (/_mut/.test(name)) o.visible = !!app.mutation;
    });
  }

  setDim(v) { for (const m of this.mats) m.userData.u.uDim.value = v; }
  setOutlineVisible(v) { for (const o of this.outlines) o.visible = v; }
  setOutlineWidth(w) { for (const o of this.outlines) o.material.userData.u.uOutline.value = w; }

  bone(name) {
    let found = null;
    this.root.traverse((o) => { if (!found && o.isBone && o.name === name) found = o; });
    return found;
  }

  dispose() {
    this.mixer.stopAllAction();
    for (const m of this.mats) m.dispose();
    for (const o of this.outlines) o.material.dispose();
  }
}
