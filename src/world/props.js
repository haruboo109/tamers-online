// 草木・岩・小物をまとめて描く（区画ごとのインスタンス描画＋距離で出し入れ）
import * as THREE from 'three';
import { makeFoliage, makeStatic, makeToon, makeOutline } from '../core/toon.js';

const SMALL = /^(fol_grass|fol_flower|fol_reed|fol_ashgrass|fol_mossgrass|fol_dunegrass|fol_snowgrass|fol_nethergrass|fol_thorn|p_lily|p_mush|p_gmush|p_poolrock|p_pebble|p_snowtuft|p_feather|p_bonepile|p_brokenchain)/;
const THIN = /^(fol_grass|fol_flower|fol_reed|fol_ashgrass|fol_mossgrass|fol_dunegrass|fol_snowgrass|fol_nethergrass|p_lily)/;
// カメラのすぐ前に来たら点々に透かす大きな小物（世界6の大きなきのこ・水晶の柱・石筍／世界7の光る岩・風見の柱・風の柱／世界8の尖塔の石・逆さの家）
const FADE = /^(p_bigshroom|p_crysp|p_stalag|p_rodrock|p_vanepost|p_wcolumn|p_spirerock|p_invhouse|p_ruinhouse)/;
const OUTLINED = /^(fol_tree|fol_bush|fol_palm|fol_pine|p_rock|p_menhir|p_log|p_stump|p_lamp|p_bench|p_barrel|p_crate|p_flowerbed|p_sign|p_fence|p_waystone|p_spire|p_basalt|p_lavarock|p_deadtree|p_vent|p_cart|p_springlamp|p_cactus|p_column|p_arch|p_ruin|p_obelisk|p_srock|p_tent|p_jar|p_boat|p_pedestal|p_coffin|p_oasislamp|p_icerock|p_snowman|p_bonfire|p_sled|p_iglu|p_icepillar|p_cabin|p_fencepost|p_bigshroom|p_stalag|p_crysp|p_ore|p_lampost|p_minecart|p_cavrock|p_antmound|p_skyrock|p_vanehouse|p_vanepost|p_wcolumn|p_birdstatue|p_rodrock|p_thunderc|fol_feathertree|p_grave|p_crystal8|p_invhouse|p_purefire|fol_banner8)/;

export class PropField {
  constructor(gltf, instances, opt = {}) {
    this.group = new THREE.Group();
    this.chunk = opt.chunk || 26;
    this.nearSmall = opt.nearSmall ?? 44;
    this.far = opt.far ?? 170;
    this.outlineDist = opt.outlineDist ?? 60;
    this.chunks = [];
    this.mats = {
      tree: makeFoliage({ sway: 0.05, nearFade: 4.5 }),
      small: makeFoliage({ sway: 0.11, nearFade: 1.6 }),
      st: makeStatic({ grad: 0.12 }),
      stFade: makeStatic({ grad: 0.12, nearFade: 4.2 }),
      glow: makeToon({ glow: 1, rim: 0, nearFade: 3.6 }),
      outline: makeOutline(0.03),
    };
    this.mats.small.side = THREE.DoubleSide;
    this.mats.outline.userData.u.uOutline.value = 0.022;
    this.mats.outline.userData.u.uNearFade.value = 4.5;
    const geos = {};
    gltf.scene.traverse((o) => { if (o.isMesh) geos[o.name] = o.geometry; });
    this.geos = geos;
    const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
    for (const [kind, list] of Object.entries(instances)) {
      if (!geos[kind]) continue;
      const parts = [kind, kind + '_glow'].filter((n) => geos[n]);
      const buckets = new Map();
      for (const it of list) {
        const key = Math.floor(it[0] / this.chunk) + ',' + Math.floor(it[2] / this.chunk);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(it);
      }
      const small = SMALL.test(kind);
      for (const [, items] of buckets) {
        let cx = 0, cz = 0;
        for (const it of items) { cx += it[0]; cz += it[2]; }
        cx /= items.length; cz /= items.length;
        const ch = { cx, cz, small, meshes: [], outlines: [] };
        for (const pn of parts) {
          const glow = pn.endsWith('_glow');
          const mat = glow ? this.mats.glow : (pn.startsWith('fol_') ? (THIN.test(pn) || small ? this.mats.small : this.mats.tree) : FADE.test(pn) ? this.mats.stFade : this.mats.st);
          const im = new THREE.InstancedMesh(geos[pn], mat, items.length);
          items.forEach((it, i) => {
            _p.set(it[0], it[1], it[2]); _q.setFromAxisAngle(_up, it[3]); _s.setScalar(it[4]);
            _m.compose(_p, _q, _s); im.setMatrixAt(i, _m);
          });
          im.instanceMatrix.needsUpdate = true;
          im.computeBoundingSphere();
          im.name = pn;
          this.group.add(im);
          ch.meshes.push(im);
          if (!glow && OUTLINED.test(pn)) {
            const ol = new THREE.InstancedMesh(geos[pn], this.mats.outline, items.length);
            ol.instanceMatrix = im.instanceMatrix;
            ol.boundingSphere = im.boundingSphere;
            this.group.add(ol);
            ch.outlines.push(ol);
          }
        }
        this.chunks.push(ch);
      }
    }
  }

  update(camPos, focus) {
    const fx = focus ? focus.x : camPos.x, fz = focus ? focus.z : camPos.z;
    for (const ch of this.chunks) {
      const d = Math.hypot(ch.cx - fx, ch.cz - fz);
      const vis = d < (ch.small ? this.nearSmall : this.far) + this.chunk * 0.6;
      for (const m of ch.meshes) m.visible = vis;
      const ov = vis && d < this.outlineDist;
      for (const o of ch.outlines) o.visible = ov;
    }
  }

  setTint(color) {
    for (const k of ['tree', 'small', 'st', 'stFade']) this.mats[k].userData.u.uTint.value.copy(color);
  }
  dispose() {
    for (const ch of this.chunks) for (const m of [...ch.meshes, ...ch.outlines]) m.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
  }
}

/** 建物などの動かないモデル：名前で材質を決める（_nol 輪郭なし／glow 光る／trans 半透明） */
export function setupStatic(root, { outline = 0.02 } = {}) {
  const mats = { st: makeStatic({ grad: 0.1, nearFade: 3.4 }), glow: makeToon({ glow: 1, rim: 0 }), trans: makeToon({ rim: 0.2 }), ground: makeStatic({ grad: 0.0 }) };
  mats.trans.transparent = true; mats.trans.opacity = 0.62; mats.trans.depthWrite = false;
  const ol = makeOutline(outline);
  ol.userData.u.uNearFade.value = 3.4;
  const meshes = [];
  root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const o of meshes) {
    const n = o.name;
    if (/glow/.test(n)) { o.material = mats.glow; }
    else if (/trans/.test(n)) { o.material = mats.trans; o.renderOrder = 2; }
    else if (/terrain|ground|floor/.test(n)) { o.material = mats.ground; }
    else o.material = mats.st;
    if (!/_nol|glow|trans/.test(n) && outline) {
      const m = new THREE.Mesh(o.geometry, ol);
      m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale);
      m.name = n + '_ol';
      o.parent.add(m);
    }
  }
  return mats;
}
