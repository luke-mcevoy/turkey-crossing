import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const rand = (a, b) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = arr => arr[Math.floor(Math.random() * arr.length)];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const angleLerp = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

export const unitBox = new THREE.BoxGeometry(1, 1, 1);
const mats = new Map();
export function mat(color, { roughness = 0.78, metalness = 0 } = {}) {
  const key = `${color}|${roughness}|${metalness}`;
  let m = mats.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness, metalness }); mats.set(key, m); }
  return m;
}
// Glossy car paint and tinted glass.
export const paint = color => mat(color, { roughness: 0.28, metalness: 0.35 });
export const glass = () => mat(0x1c2733, { roughness: 0.06, metalness: 0.8 });

// Lights that brighten at night (bloom picks them up). Call setNightLights(n) with n in [0, 1].
export const NIGHT_LIGHTS = {
  head: new THREE.MeshBasicMaterial({ color: 0xfff1c8 }),
  tail: new THREE.MeshBasicMaterial({ color: 0xd62828 }),
  lamp: new THREE.MeshBasicMaterial({ color: 0xffe2a8 }),
};
let nightLit = -1;
export function setNightLights(n) {
  if (Math.abs(n - nightLit) < 0.008) return;
  nightLit = n;
  NIGHT_LIGHTS.head.color.setHex(0xfff1c8).multiplyScalar(1 + n * 5);
  NIGHT_LIGHTS.tail.color.setHex(0xd62828).multiplyScalar(1 + n * 4);
  NIGHT_LIGHTS.lamp.color.setHex(0xffe2a8).multiplyScalar(0.6 + n * 7);
}

// Collapse a model's static parts into one mesh per material. `skip` is a set of
// subtrees that still animate (legs). Meshes with userData.keep stay separate.
const _inv = new THREE.Matrix4(), _rel = new THREE.Matrix4();
export function bakeStatic(root, { skip } = {}) {
  const meshes = [];
  const walk = obj => {
    for (const c of obj.children) {
      if (skip && skip.has(c)) continue;
      if (c.isMesh && !c.userData.keep) meshes.push(c);
      else walk(c);
    }
  };
  walk(root);
  if (!meshes.length) return root;
  root.updateWorldMatrix(true, true);
  _inv.copy(root.matrixWorld).invert();
  const buckets = new Map();
  for (const mesh of meshes) {
    const g = mesh.geometry.clone();
    g.applyMatrix4(_rel.copy(_inv).multiply(mesh.matrixWorld));
    if (mesh.geometry !== unitBox) mesh.geometry.dispose();
    let bucket = buckets.get(mesh.material);
    if (!bucket) buckets.set(mesh.material, bucket = { geos: [], cast: false });
    bucket.geos.push(g);
    bucket.cast = bucket.cast || mesh.castShadow;
    mesh.removeFromParent();
  }
  const prune = obj => {
    for (const c of [...obj.children]) prune(c);
    if (obj !== root && !obj.isMesh && obj.children.length === 0 && !(skip && skip.has(obj))) obj.removeFromParent();
  };
  prune(root);
  for (const [material, { geos, cast }] of buckets) {
    const merged = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const m = new THREE.Mesh(merged, material);
    m.castShadow = cast;
    m.matrixAutoUpdate = false;
    root.add(m);
  }
  return root;
}

// Free a baked model. Shared materials (paint, glass, the unit box) stay; canvas signs and
// one-off meshes marked userData.keep (police lights) are released with it.
export function disposeModel(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    o.geometry?.dispose();
    const m = o.material;
    if (m?.map?.isCanvasTexture) { m.map.dispose(); m.dispose(); }
    else if (o.userData.keep && m) m.dispose();
  });
}

// Adds a box to `parent`. y is the bottom of the box, not its centre.
export function box(parent, w, h, d, color, x = 0, y = 0, z = 0, cast = true) {
  const m = new THREE.Mesh(unitBox, color instanceof THREE.Material ? color : mat(color));
  m.scale.set(w, h, d);
  m.position.set(x, y + h / 2, z);
  m.castShadow = cast;
  parent.add(m);
  return m;
}

export function textTexture(text, { bg = '#1f6b3a', fg = '#ffffff', border = '#ffffff', w = 256, h = 64 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  if (border) { g.strokeStyle = border; g.lineWidth = Math.max(3, h / 14); g.strokeRect(h / 10, h / 10, w - h / 5, h - h / 5); }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = Math.floor(h * 0.42);
  const font = s => `${s}px "Press Start 2P", monospace`;
  g.font = font(size);
  while (g.measureText(text).width > w - h * 0.5 && size > 8) g.font = font(--size);
  g.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// A text sign (plane) of w x h metres, facing +z by default.
export function sign(text, w, h, style = {}) {
  const px = 64;
  const tex = textTexture(text, { ...style, w: Math.min(1024, Math.round(px * w / h)), h: px });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: !style.bg, side: THREE.DoubleSide, toneMapped: false }));
  return m;
}

// ---------- 2D geometry helpers (x, z in metres) ----------
export function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function closestOnSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz || 1e-9;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1);
  return [ax + dx * t, az + dz * t, t];
}

export function polyCentroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

export function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return Math.abs(a / 2);
}

export function distToPoly(x, z, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [cx, cz] = closestOnSeg(x, z, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    best = Math.min(best, Math.hypot(x - cx, z - cz));
  }
  return pointInPoly(x, z, poly) ? 0 : best;
}

// Uniform spatial hash of arbitrary items by bounding box.
export class Grid {
  constructor(cell = 16) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return i * 100003 + j; }
  add(item, minX, minZ, maxX, maxZ) {
    const c = this.cell;
    for (let i = Math.floor(minX / c); i <= Math.floor(maxX / c); i++) {
      for (let j = Math.floor(minZ / c); j <= Math.floor(maxZ / c); j++) {
        const k = this.key(i, j);
        let arr = this.map.get(k);
        if (!arr) { arr = []; this.map.set(k, arr); }
        arr.push(item);
      }
    }
  }
  query(x, z, r = 0) {
    const c = this.cell, out = new Set();
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) {
      for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
        const arr = this.map.get(this.key(i, j));
        if (arr) for (const it of arr) out.add(it);
      }
    }
    return out;
  }
}
