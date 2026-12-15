// =============================================================================
// shapes.js — pure piece logic: dimensions, shape codes, edit grids + legality,
// visual geometry, colliders and support anchors. No scene state in here.
//
// Piece descriptor d = { kind, i, k, j, orient, rot, mat, shape }
//   kind:   'wall' | 'floor' | 'stairs' (ramp) | 'roof' (cone)
//   i, j:   cell indices (x, z);  k: level index
//   orient: walls only, 'x' = runs along x on the line z = j*T, 'z' = runs along z on x = i*T
//   rot:    ramps: original (unedited) direction it rises toward, 0:+z 1:+x 2:-z 3:-x
//   shape:  wall 9-bit mask of tiles present (511 = full), floor 4-bit mask (15 = full),
//           ramp code = dir*3 + (half+1) (half -1 = full width, 0/1 = which half),
//           cone code 0 pyramid, 1-4 corner peak, 5-8 half cone toward side, 9 flat top
//
// Edit tile indices: wall 3x3 idx = row*3 + col (row 0 = bottom, col along the wall);
// floor / ramp / cone 2x2 idx = row*2 + col (col along +x, row along +z).
// =============================================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from './config.js';

export const T = CONFIG.grid.tile, LV = CONFIG.grid.level;
const WT = CONFIG.grid.wallThickness, FT = CONFIG.grid.floorThickness, RT = CONFIG.grid.rampThickness;
const CH = CONFIG.grid.coneHeight, BW = CONFIG.grid.frameBeam;
export const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]];            // [dx, dz] per direction
export const SIDE_TILES = [[2, 3], [1, 3], [0, 1], [0, 2]];          // 2x2 tiles on side +z, +x, -z, -x

export const rampCode = (dir, half) => dir * 3 + (half + 1);
export const rampDecode = c => ({ dir: Math.floor(c / 3), half: (c % 3) - 1 });
export const gridSize = kind => kind === 'wall' ? 3 : 2;
export function fullShape(d) {
  if (d.kind === 'wall') return 511;
  if (d.kind === 'floor') return 15;
  if (d.kind === 'stairs') return rampCode(d.rot || 0, -1);
  return 0;
}
export const isEdited = d => d.shape !== fullShape(d);
export const rampDir = d => rampDecode(d.shape).dir;

export function keyOf(d) {
  if (d.kind === 'wall') return `w${d.orient},${d.i},${d.k},${d.j}`;
  if (d.kind === 'floor') return `f,${d.i},${d.k},${d.j}`;
  return `t,${d.i},${d.k},${d.j}`;           // ramps and cones share a cell volume
}

/* ------------------------------------------------------------------ edits */
function connected(idx, n) {
  if (idx.length <= 1) return true;
  const set = new Set(idx), seen = new Set([idx[0]]), q = [idx[0]];
  while (q.length) {
    const a = q.pop(), r = Math.floor(a / n), c = a % n;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr, cc = c + dc, b = rr * n + cc;
      if (rr >= 0 && rr < n && cc >= 0 && cc < n && set.has(b) && !seen.has(b)) { seen.add(b); q.push(b); }
    }
  }
  return seen.size === idx.length;
}
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));

/** Which tiles appear selected when edit mode opens on this shape. */
export function selectionFromShape(d) {
  const n = gridSize(d.kind), sel = new Array(n * n).fill(false), s = d.shape;
  if (d.kind === 'wall' || d.kind === 'floor') { for (let i = 0; i < n * n; i++) sel[i] = !(s & (1 << i)); return sel; }
  if (d.kind === 'stairs') {
    const { dir, half } = rampDecode(s);
    if (half >= 0) {
      const along = (dir === 0 || dir === 3) ? 1 : 0;            // high side row/col
      const hi = [1, 1, 0, 0][dir];
      const idx = dir % 2 === 0 ? hi * 2 + half : half * 2 + hi;
      sel[idx] = true; void along;
    } else if (dir !== (d.rot || 0)) SIDE_TILES[dir].forEach(i => sel[i] = true);
    return sel;
  }
  if (s >= 1 && s <= 4) sel[s - 1] = true;
  else if (s >= 5 && s <= 8) SIDE_TILES[s - 5].forEach(i => sel[i] = true);
  else if (s === 9) [0, 1, 2].forEach(i => sel[i] = true);
  return sel;
}

/** Turn an edit selection into a shape. Returns { ok, shape }. */
export function shapeFromSelection(d, sel, baseDir) {
  const n = gridSize(d.kind), idx = [];
  sel.forEach((v, i) => v && idx.push(i));
  const all = n * n;
  if (d.kind === 'wall' || d.kind === 'floor') {
    if (idx.length === all) return { ok: false };
    const rest = []; for (let i = 0; i < all; i++) if (!sel[i]) rest.push(i);
    if (!connected(idx, n) || !connected(rest, n)) return { ok: false };
    let mask = (1 << all) - 1; idx.forEach(i => mask &= ~(1 << i));
    return { ok: true, shape: mask };
  }
  if (d.kind === 'stairs') {
    if (idx.length === 0) return { ok: true, shape: rampCode(d.rot || 0, -1) };
    if (idx.length === 1) {
      const c = idx[0] % 2, r = Math.floor(idx[0] / 2);
      return { ok: true, shape: rampCode(baseDir, baseDir % 2 === 0 ? c : r) };
    }
    if (idx.length === 2) { const s = SIDE_TILES.findIndex(t => sameSet(t, idx)); if (s >= 0) return { ok: true, shape: rampCode(s, -1) }; }
    return { ok: false };
  }
  // cone
  if (idx.length === 0) return { ok: true, shape: 0 };
  if (idx.length === 1) return { ok: true, shape: 1 + idx[0] };
  if (idx.length === 2) { const s = SIDE_TILES.findIndex(t => sameSet(t, idx)); if (s >= 0) return { ok: true, shape: 5 + s }; return { ok: false }; }
  if (idx.length === 3) return { ok: true, shape: 9 };
  return { ok: false };
}

/* ----------------------------------------------------------- height funcs */
export function coneFn(code) {
  const pyr = (u, v) => 1 - 2 * Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5));
  if (code >= 1 && code <= 4) { const cu = (code - 1) % 2, cv = (code - 1) >> 1; return (u, v) => CH * Math.max(0, 1 - Math.max(Math.abs(u - cu), Math.abs(v - cv))); }
  if (code >= 5 && code <= 8) return [(u, v) => CH * v, (u, v) => CH * u, (u, v) => CH * (1 - v), (u, v) => CH * (1 - u)][code - 5];
  if (code === 9) return (u, v) => Math.min(CH * 0.5, CH * pyr(u, v));
  return (u, v) => CH * pyr(u, v);
}
export function rampT(dir, u, v) { return [v, u, 1 - v, 1 - u][dir]; }

/* ---------------------------------------------------------------- geometry */
export function projUV(g) {
  const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = x / T; v = z / T; } else if (ax >= az) { u = z / T; v = y / LV; } else { u = x / T; v = y / LV; }
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
const FRAME = 0.62;                                    // vertex tint for frame beams (darker than panels)
function tint(g, c) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3).fill(c);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
// boxes: [x0,y0,z0,x1,y1,z1, tint?]
function boxList(boxes) {
  return mergeGeometries(boxes.map(b => {
    const g = new THREE.BoxGeometry(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    g.translate((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
    return tint(g.toNonIndexed(), b[6] ?? 1);
  }));
}
// map (along, y, across) boxes to local xyz for a wall orientation
const wallBox = (o, a0, y0, t0, a1, y1, t1) => o === 'x' ? [a0, y0, t0, a1, y1, t1] : [t0, y0, a0, t1, y1, a1];

function wallParts(orient, mask) {
  const vis = [], col = [], s = T / 3, h = LV / 3, top = LV - 0.01;
  const has = (c, r) => c >= 0 && c < 3 && r >= 0 && r < 3 && (mask & (1 << (r * 3 + c)));
  if (mask === 511) col.push(wallBox(orient, 0, 0, -WT / 2, T, top, WT / 2));
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    if (!has(c, r)) continue;
    const a0 = c * s, a1 = a0 + s, y0 = r * h, y1 = Math.min(top, y0 + h), bt = WT / 2 + 0.03;
    if (mask !== 511) col.push(wallBox(orient, a0, y0, -WT / 2, a1, y1, WT / 2));
    vis.push([...wallBox(orient, a0, y0, -WT / 2 + 0.05, a1, y1, WT / 2 - 0.05), 1]);
    if (!has(c - 1, r)) vis.push([...wallBox(orient, a0, y0, -bt, a0 + BW, y1, bt), FRAME]);
    if (!has(c + 1, r)) vis.push([...wallBox(orient, a1 - BW, y0, -bt, a1, y1, bt), FRAME]);
    if (!has(c, r - 1)) vis.push([...wallBox(orient, a0, y0, -bt, a1, y0 + BW, bt), FRAME]);
    if (!has(c, r + 1)) vis.push([...wallBox(orient, a0, y1 - BW, -bt, a1, y1, bt), FRAME]);
  }
  return { geo: boxList(vis), colliders: col.map(b => ({ t: 'box', b })) };
}
function floorParts(mask) {
  const vis = [], col = [], s = T / 2;
  const has = (c, r) => c >= 0 && c < 2 && r >= 0 && r < 2 && (mask & (1 << (r * 2 + c)));
  if (mask === 15) col.push([0, -FT, 0, T, 0, T]);
  for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
    if (!has(c, r)) continue;
    const x0 = c * s, x1 = x0 + s, z0 = r * s, z1 = z0 + s;
    if (mask !== 15) col.push([x0, -FT, z0, x1, 0, z1]);
    vis.push([x0, -FT + 0.04, z0, x1, 0, z1, 1]);
    const yb = -FT - 0.1, yt = 0.03;
    if (!has(c - 1, r)) vis.push([x0, yb, z0, x0 + BW, yt, z1, FRAME]);
    if (!has(c + 1, r)) vis.push([x1 - BW, yb, z0, x1, yt, z1, FRAME]);
    if (!has(c, r - 1)) vis.push([x0, yb, z0, x1, yt, z0 + BW, FRAME]);
    if (!has(c, r + 1)) vis.push([x0, yb, z1 - BW, x1, yt, z1, FRAME]);
  }
  return { geo: boxList(vis), colliders: col.map(b => ({ t: 'box', b })) };
}
// ramp slab rising toward +z, spanning x in [xa, xb]; rotated afterwards
function rampSlab(xa, xb, thick) {
  const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(T, LV); sh.lineTo(T, LV - thick); sh.lineTo(0, -thick); sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: xb - xa, bevelEnabled: false });
  g.translate(0, 0, T - xb); g.rotateY(-Math.PI / 2); g.translate(T, 0, 0);
  return g;
}
function rampParts(code) {
  const { dir, half } = rampDecode(code);
  const w0 = half < 0 ? 0 : half * T / 2, w1 = half < 0 ? T : w0 + T / 2;
  // x-range in the unrotated (+z) frame that ends up at [w0, w1] on the width axis
  const flip = dir === 1 || dir === 2;
  const xa = flip ? T - w1 : w0, xb = flip ? T - w0 : w1;
  const g = mergeGeometries([tint(rampSlab(xa, xb, RT), 1), tint(rampSlab(xa, xa + 0.3, 0.55), FRAME), tint(rampSlab(xb - 0.3, xb, 0.55), FRAME)]);
  g.translate(-T / 2, 0, -T / 2); g.rotateY(dir * Math.PI / 2); g.translate(T / 2, 0, T / 2);
  const wide = dir % 2 === 0 ? { x0: w0, x1: w1, z0: 0, z1: T } : { x0: 0, x1: T, z0: w0, z1: w1 };
  return { geo: g, colliders: [{ t: 'ramp', dir, th: RT, y0: 0, ox: 0, oz: 0, ...wide }] };
}
function coneParts(code) {
  const fn = coneFn(code), N = 8, pos = [], P = (u, v, y) => [u * T, y, v * T];
  const tri = (a, b, c, out) => {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nx = ab[1] * ac[2] - ab[2] * ac[1], ny = ab[2] * ac[0] - ab[0] * ac[2], nz = ab[0] * ac[1] - ab[1] * ac[0];
    if (nx * out[0] + ny * out[1] + nz * out[2] < 0) pos.push(...a, ...c, ...b); else pos.push(...a, ...b, ...c);
  };
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const u0 = i / N, u1 = (i + 1) / N, v0 = j / N, v1 = (j + 1) / N;
    const a = P(u0, v0, fn(u0, v0)), b = P(u1, v0, fn(u1, v0)), c = P(u1, v1, fn(u1, v1)), d = P(u0, v1, fn(u0, v1));
    const mid = fn((u0 + u1) / 2, (v0 + v1) / 2);
    if (Math.abs((a[1] + c[1]) / 2 - mid) <= Math.abs((b[1] + d[1]) / 2 - mid)) { tri(a, c, d, [0, 1, 0]); tri(a, b, c, [0, 1, 0]); }
    else { tri(a, b, d, [0, 1, 0]); tri(b, c, d, [0, 1, 0]); }
  }
  for (let i = 0; i < N; i++) {          // skirts down to the base on each side
    const t0 = i / N, t1 = (i + 1) / N;
    for (const [pu, pv, out] of [[t => t, () => 0, [0, 0, -1]], [() => 1, t => t, [1, 0, 0]], [t => t, () => 1, [0, 0, 1]], [() => 0, t => t, [-1, 0, 0]]]) {
      const u0 = pu(t0), v0 = pv(t0), u1 = pu(t1), v1 = pv(t1), h0 = fn(u0, v0), h1 = fn(u1, v1);
      if (h0 < 1e-3 && h1 < 1e-3) continue;
      tri(P(u0, v0, 0), P(u1, v1, 0), P(u1, v1, h1), out); tri(P(u0, v0, 0), P(u1, v1, h1), P(u0, v0, h0), out);
    }
  }
  tri(P(0, 0, 0), P(1, 0, 0), P(1, 1, 0), [0, -1, 0]); tri(P(0, 0, 0), P(1, 1, 0), P(0, 1, 0), [0, -1, 0]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); tint(g, 1);
  return { geo: g, colliders: [{ t: 'hf', fn, y0: 0, ox: 0, oz: 0, x0: 0, x1: T, z0: 0, z1: T }] };
}

const cache = new Map();
/** Visual geometry (shared, cached) + local colliders for a descriptor's current shape. */
export function getShape(d) {
  const key = d.kind === 'wall' ? `w${d.orient}|${d.shape}` : `${d.kind}|${d.shape}`;
  if (!cache.has(key)) {
    let r;
    if (d.kind === 'wall') r = wallParts(d.orient, d.shape);
    else if (d.kind === 'floor') r = floorParts(d.shape);
    else if (d.kind === 'stairs') r = rampParts(d.shape);
    else r = coneParts(d.shape);
    projUV(r.geo);
    const pos = r.geo.attributes.position, f = new Float32Array(pos.count);
    r.geo.computeBoundingBox(); const y0 = r.geo.boundingBox.min.y, hgt = Math.max(0.01, r.geo.boundingBox.max.y - y0);
    for (let i = 0; i < pos.count; i++) f[i] = (pos.getY(i) - y0) / hgt;
    r.geo.setAttribute('aFrac', new THREE.BufferAttribute(f, 1));
    cache.set(key, r);
  }
  return cache.get(key);
}

/** Colliders translated to world space for the piece at d. */
export function worldColliders(d, piece) {
  const ox = d.i * T, oy = d.k * LV, oz = d.j * T;
  return getShape(d).colliders.map(c => {
    if (c.t === 'box') return { t: 'box', p: piece, b: [c.b[0] + ox, c.b[1] + oy, c.b[2] + oz, c.b[3] + ox, c.b[4] + oy, c.b[5] + oz] };
    return { ...c, p: piece, ox, oz, y0: oy, x0: c.x0 + ox, x1: c.x1 + ox, z0: c.z0 + oz, z1: c.z1 + oz };
  });
}
export function colliderBounds(c) { return c.t === 'box' ? [c.b[0], c.b[3], c.b[2], c.b[5]] : [c.x0, c.x1, c.z0, c.z1]; }
/** Surface height of a ramp/cone collider at world (x, z) (clamped into its bounds). */
export function surfAt(c, x, z) {
  const u = Math.min(1, Math.max(0, (x - c.ox) / T)), v = Math.min(1, Math.max(0, (z - c.oz) / T));
  return c.t === 'ramp' ? c.y0 + rampT(c.dir, u, v) * LV : c.y0 + c.fn(u, v);
}

/* ------------------------------------------------------- edit tile quads */
/** Four corners (local to piece origin) of each edit tile, inset a little, lifted off the surface. */
export function tileQuads(d, side, g = 0.06) {
  const n = gridSize(d.kind), out = [];
  if (d.kind === 'wall') {
    const s = T / 3, h = LV / 3, t = side * (WT / 2 + 0.06);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const a0 = c * s + g, a1 = (c + 1) * s - g, y0 = r * h + g, y1 = (r + 1) * h - g;
      const pt = (a, y) => d.orient === 'x' ? [a, y, t] : [t, y, a];
      out.push([pt(a0, y0), pt(a1, y0), pt(a1, y1), pt(a0, y1)]);
    }
    return out;
  }
  const hf = d.kind === 'floor' ? () => 0.04
    : d.kind === 'stairs' ? (u, v) => rampT(rampDecode(d.shape).dir, u, v) * LV + 0.08
      : (u, v) => coneFn(d.shape)(u, v) + 0.08;
  const s = 1 / n;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const u0 = c * s + g / T, u1 = (c + 1) * s - g / T, v0 = r * s + g / T, v1 = (r + 1) * s - g / T;  // g = inset
    const pt = (u, v) => [u * T, hf(u, v), v * T];
    out.push([pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)]);
  }
  return out;
}

/* --------------------------------------------------------- support graph */
// Anchors are grid edges / corner columns a piece touches. Two pieces sharing an
// anchor are connected. Anything at level 0 touches the ground.
export function anchorsOf(d) {
  const { i, j, k } = d, A = [];
  const hx = (a, b, l) => `x,${a},${b},${l}`, hz = (a, b, l) => `z,${a},${b},${l}`, vc = (a, b, l) => `v,${a},${b},${l}`;
  const base = l => A.push(hx(i, j, l), hx(i, j + 1, l), hz(i, j, l), hz(i + 1, j, l));
  if (d.kind === 'wall') {
    if (d.orient === 'x') A.push(hx(i, j, k), hx(i, j, k + 1), vc(i, j, k), vc(i + 1, j, k));
    else A.push(hz(i, j, k), hz(i, j, k + 1), vc(i, j, k), vc(i, j + 1, k));
  } else if (d.kind === 'stairs') {
    base(k);
    const dir = rampDir(d);
    A.push([hx(i, j + 1, k + 1), hz(i + 1, j, k + 1), hx(i, j, k + 1), hz(i, j, k + 1)][dir]);
  } else base(k);
  return A;
}
export const isGrounded = d => d.k === 0;
