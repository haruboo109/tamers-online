// 街のモデル一式（タイトル・キャラ作成・街で共通）
import * as THREE from 'three';
import { loadGLB } from '../core/assets.js';
import { setupStatic, PropField } from '../world/props.js';
import { makeToon } from '../core/toon.js';

let layoutCache = null;
export async function townLayout() {
  if (!layoutCache) layoutCache = await (await fetch('worlds/town/layout.json', { cache: 'no-cache' })).json();
  return layoutCache;
}

export const WORLD_COLORS = ['#5DBB46', '#E8642E', '#E8C36A', '#7FCBE8', '#4FA6E8', '#A88A6A', '#9EC8F5', '#8A5AD8'];
export const WORLD_NAMES = ['フェルンの野', '火山', '砂漠', '氷雪', '海', '洞窟', '空', '魔界'];

export async function buildTown(scene, { props = true, gates = true, exclude = null } = {}) {
  const [gltf, L] = await Promise.all([loadGLB('assets/models/env/town.glb'), townLayout()]);
  const root = gltf.scene.clone(true);
  const mats = setupStatic(root, { outline: 0.03 });
  scene.add(root);
  let ground = null;
  root.traverse((o) => { if (o.isMesh && o.name === 'town_ground_nol') ground = o; });
  let pf = null;
  if (props) {
    const pg = await loadGLB('assets/models/env/props.glb');
    let inst = L.instances;
    if (exclude) { inst = {}; for (const [k, v] of Object.entries(L.instances)) inst[k] = v.filter((it) => !exclude(it[0], it[2], k)); }
    pf = new PropField(pg, inst, { nearSmall: 50, far: 200, outlineDist: 70 });
    scene.add(pf.group);
  }
  const gateObjs = [];
  if (gates) {
    const gg = await loadGLB('assets/models/env/gate.glb');
    for (const g of L.gates) {
      const grp = new THREE.Group();
      const src = gg.scene.clone(true);
      const gm = setupStatic(src, { outline: 0.03 });
      // ゲートごとに色（水晶と光の幕）
      const col = new THREE.Color(WORLD_COLORS[g.world - 1]);
      const glow = makeToon({ glow: 1, rim: 0 }); glow.userData.u.uTint.value.copy(col);
      const portal = makeToon({ glow: 1, rim: 0 }); portal.userData.u.uTint.value.copy(col).lerp(new THREE.Color('#ffffff'), 0.25); portal.transparent = true; portal.opacity = 0.55; portal.depthWrite = false;
      let seal = null, portalMesh = null;
      src.traverse((o) => {
        if (!o.isMesh) return;
        if (o.name === 'gate_crystal_glow') o.material = glow;
        if (o.name === 'gate_portal_trans_glow') { o.material = portal; portalMesh = o; o.renderOrder = 3; }
        if (o.name.startsWith('gate_seal')) seal = seal || [];
        if (o.name.startsWith('gate_seal')) seal.push(o);
      });
      grp.add(src);
      grp.position.set(g.pos[0], g.pos[1], g.pos[2]);
      grp.rotation.y = g.rotY;
      scene.add(grp);
      gateObjs.push({ def: g, group: grp, seal, portal: portalMesh, glowMat: glow, portalMat: portal, color: col });
    }
  }
  // ガチャの機械と交換機（東の通り）。ハンドルと金貨は回すので、輪郭（_ol）といっしょに持っておく
  let machines = null;
  if (L.machines) {
    const mg = await loadGLB('assets/models/env/machines.glb');
    const grp = new THREE.Group();
    const src = mg.scene.clone(true);
    setupStatic(src, { outline: 0.03 });
    grp.add(src);
    grp.position.set(L.machines.pos[0], L.machines.pos[1], L.machines.pos[2]);
    grp.rotation.y = L.machines.rotY;
    scene.add(grp);
    const parts = (name) => { const a = []; src.traverse((o) => { if (o.isMesh && (o.name === name || o.name === name + '_ol')) a.push(o); }); return a; };
    machines = { group: grp, handle: parts('mach_gacha_handle'), coin: parts('mach_trade_coin'), caps: parts('mach_gacha_caps') };
    for (const o of machines.caps) o.userData.base = o.position.clone();
  }
  // 取引所と殿堂（北の通り）。1つのファイルに2つの建物が入っているので、名前の頭で分けて置く
  let market = null;
  if (L.market && L.hall) {
    const kg = await loadGLB('assets/models/env/market.glb');
    const src = kg.scene.clone(true);
    const gm = new THREE.Group(), gh = new THREE.Group();
    for (const o of [...src.children]) (o.name.startsWith('hall_') ? gh : gm).add(o);
    for (const [g, d] of [[gm, L.market], [gh, L.hall]]) {
      setupStatic(g, { outline: 0.03 });
      g.position.set(d.pos[0], d.pos[1], d.pos[2]);
      g.rotation.y = d.rotY;
      scene.add(g);
    }
    const find = (g, name) => { let m = null; g.traverse((o) => { if (o.isMesh && o.name === name) m = o; }); return m; };
    market = { market: gm, hall: gh, plaque: find(gh, 'hall_plaque'), blockers: [find(gm, 'mk_hall'), find(gh, 'hall_tower')].filter(Boolean) };
  }
  return { root, layout: L, ground, props: pf, gates: gateObjs, mats, machines, market };
}

/** ゲートの見た目：open=光の幕、sealed=石板と鎖、soon=幕はあるが近日公開 */
export function setGateState(g, state) {
  const sealed = state === 'sealed';
  if (g.seal) for (const o of g.seal) o.visible = sealed;
  // 輪郭線も合わせる
  g.group.traverse((o) => { if (o.name && o.name.startsWith('gate_seal') && o.name.endsWith('_ol')) o.visible = sealed; });
  if (g.portal) g.portal.visible = !sealed;
  g.glowMat.userData.u.uDim.value = sealed ? 0.35 : 1;
  if (state === 'soon') { g.portalMat.opacity = 0.3; g.portalMat.userData.u.uTint.value.set('#c8d0e8'); }
  g.state = state;
}

/** 地面の高さを光線で調べる（街の外側の丘など） */
export class MeshGround {
  constructor(mesh, flatR = 59) {
    this.mesh = mesh; this.flatR = flatR;
    this.ray = new THREE.Raycaster();
    this.down = new THREE.Vector3(0, -1, 0);
    this.o = new THREE.Vector3();
  }
  height(x, z) {
    if (Math.hypot(x, z) < this.flatR) return 0;
    this.o.set(x, 50, z);
    this.ray.set(this.o, this.down);
    const hit = this.ray.intersectObject(this.mesh, false)[0];
    return hit ? hit.point.y : 0;
  }
  ground(x, z) { return this.height(x, z); }
}
