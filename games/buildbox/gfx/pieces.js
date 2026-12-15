// =============================================================================
// gfx/pieces.js — batched build-piece rendering.
//
// Pieces are merged into one mesh per (chunk, material). Per-piece state lives in
// a float data texture the shader reads by slot index, so build-up, damage cracks,
// hit shake, completion flash and colour variation never force a re-merge:
//   texel 0: (buildFill 0..1, damage 0..1, shake 0..1, variation 0..1)
//   texel 1: (flash 0..1, 0, 0, 0)
// All textures here are original and generated in code.
// =============================================================================
import * as THREE from 'three';
import { getShape, T } from '../shapes.js';

const SLOTS = 4096, TEX_W = 2048, TEX_H = (SLOTS * 2) / TEX_W, CHUNK = 3;   // chunk = 3x3 cells

/* ------------------------------------------------------------------ textures */
function canvasTex(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size); return c;
}
/** Height canvas -> tangent-space normal map (Sobel). */
function normalFromHeight(hc, strength = 2) {
  const s = hc.width, src = hc.getContext('2d').getImageData(0, 0, s, s).data;
  const out = document.createElement('canvas'); out.width = out.height = s;
  const og = out.getContext('2d'), img = og.createImageData(s, s), d = img.data;
  const h = (x, y) => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * s + x) * 4;
    d[i] = (-dx / l * 0.5 + 0.5) * 255; d[i + 1] = (dy / l * 0.5 + 0.5) * 255; d[i + 2] = (1 / l * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  og.putImageData(img, 0, 0); return out;
}
function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
const toTex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };

function woodMaps(S = 512) {
  const r = seeded(11), planks = 5, pw = S / planks;
  const height = canvasTex(S, g => {
    g.fillStyle = '#888'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < planks; i++) {
      for (let k = 0; k < 70; k++) { const x = i * pw + r() * pw, w = 1 + r() * 2; g.fillStyle = `rgba(${r() < .5 ? 60 : 200},${r() < .5 ? 60 : 200},${r() < .5 ? 60 : 200},.18)`; g.fillRect(x, 0, w, S); }
      g.fillStyle = '#222'; g.fillRect(i * pw, 0, 3, S);                          // gaps between planks
      for (let k = 0; k < 2; k++) { const y = r() * S; g.fillStyle = '#333'; g.beginPath(); g.ellipse(i * pw + pw * (.3 + r() * .4), y, 6, 10, 0, 0, 7); g.fill(); }  // knots
    }
  });
  const color = canvasTex(S, g => {
    for (let i = 0; i < planks; i++) {
      const l = 52 + r() * 8, hue = 28 + r() * 6;
      const gr = g.createLinearGradient(i * pw, 0, (i + 1) * pw, 0);
      gr.addColorStop(0, `hsl(${hue},48%,${l - 6}%)`); gr.addColorStop(.5, `hsl(${hue},52%,${l + 3}%)`); gr.addColorStop(1, `hsl(${hue},46%,${l - 8}%)`);
      g.fillStyle = gr; g.fillRect(i * pw, 0, pw, S);
      for (let k = 0; k < 60; k++) { g.fillStyle = `hsla(${hue - 6},45%,${30 + r() * 15}%,.18)`; g.fillRect(i * pw + r() * pw, 0, 1 + r() * 1.5, S); }
      g.fillStyle = 'rgba(70,35,12,.8)'; g.fillRect(i * pw, 0, 3, S);
    }
    g.globalCompositeOperation = 'multiply'; g.drawImage(height, 0, 0); g.globalCompositeOperation = 'source-over';
  });
  return { map: toTex(color, true), normalMap: toTex(normalFromHeight(height, 3)), roughness: 0.78, metalness: 0 };
}
function stoneMaps(S = 512) {
  const r = seeded(23), rows = 6, bh = S / rows;
  const blocks = [];
  for (let row = 0; row < rows; row++) { let x = -(row % 2) * bh * 0.7; while (x < S) { const w = bh * (1.2 + r() * 0.9); blocks.push([x, row * bh, w, bh, r()]); x += w; } }
  const height = canvasTex(S, g => {
    g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, S, S);                               // mortar
    for (const [x, y, w, h, n] of blocks) {
      const gr = g.createRadialGradient(x + w / 2, y + h / 2, 2, x + w / 2, y + h / 2, w * 0.7);
      gr.addColorStop(0, `rgb(${200 + n * 40},${200 + n * 40},${200 + n * 40})`); gr.addColorStop(1, '#6a6a6a');
      g.fillStyle = gr; g.fillRect(x + 4, y + 4, w - 8, h - 8);
      for (let k = 0; k < 25; k++) { g.fillStyle = `rgba(0,0,0,${r() * .25})`; g.fillRect(x + 4 + r() * (w - 12), y + 4 + r() * (h - 12), 3 + r() * 6, 2 + r() * 4); }
    }
  });
  const color = canvasTex(S, g => {
    g.fillStyle = '#8b8478'; g.fillRect(0, 0, S, S);
    for (const [x, y, w, h, n] of blocks) { const l = 58 + n * 14; g.fillStyle = `hsl(${210 + n * 25},${6 + n * 6}%,${l}%)`; g.fillRect(x + 4, y + 4, w - 8, h - 8); }
    g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.5; g.drawImage(height, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  });
  return { map: toTex(color, true), normalMap: toTex(normalFromHeight(height, 4)), roughness: 0.92, metalness: 0 };
}
function metalMaps(S = 512) {
  const r = seeded(37);
  const height = canvasTex(S, g => {
    for (let x = 0; x < S; x++) { const v = 128 + Math.sin(x / S * Math.PI * 2 * 14) * 70; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, S); }   // corrugation
    g.fillStyle = '#222'; g.fillRect(0, S / 2 - 3, S, 6);                                                                                                     // panel seam
    for (let i = 0; i < 9; i++) for (const y of [14, S / 2 - 14, S / 2 + 14, S - 14]) { g.fillStyle = '#fff'; g.beginPath(); g.arc(14 + i * (S - 28) / 8, y, 5, 0, 7); g.fill(); }
  });
  const color = canvasTex(S, g => {
    const gr = g.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, '#a9b5c1'); gr.addColorStop(1, '#8a97a5'); g.fillStyle = gr; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(120,80,50,${r() * .08})`; g.beginPath(); g.ellipse(r() * S, r() * S, 10 + r() * 30, 4 + r() * 10, r() * 3, 0, 7); g.fill(); }   // light weathering
    g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.35; g.drawImage(height, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  });
  return { map: toTex(color, true), normalMap: toTex(normalFromHeight(height, 2.5)), roughness: 0.42, metalness: 0.6 };
}

/* ------------------------------------------------------------------ shader */
const COMMON = /* glsl */`
uniform sampler2D pieceParams; uniform float uTime;
varying vec4 vPP; varying float vFlash; varying float vFrac;
float bb_bayer(vec2 p){ ivec2 q = ivec2(mod(p, 4.)); int i = q.x + q.y * 4;
  int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return float(m[i]) / 16.; }
vec2 bb_hash(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float bb_crack(vec2 uv){ vec2 i = floor(uv), f = fract(uv); float d1 = 8., d2 = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(x, y), r = o + bb_hash(i + o) - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
  return sqrt(d2) - sqrt(d1); }
`;
function patchMaterial(mat, uniforms) {
  mat.vertexColors = true;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aSlot; attribute float aFrac;\n${COMMON}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        int bb_s = int(aSlot) * 2; ivec2 bb_c = ivec2(bb_s % ${TEX_W}, bb_s / ${TEX_W});
        vPP = texelFetch(pieceParams, bb_c, 0); vFlash = texelFetch(pieceParams, bb_c + ivec2(1, 0), 0).x; vFrac = aFrac;
        transformed.x += sin(uTime * 75. + aSlot) * 0.03 * vPP.z; transformed.z += cos(uTime * 63. + aSlot) * 0.03 * vPP.z;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        bool bb_holo = vFrac > vPP.x + 0.002;
        if (bb_holo) { if (bb_bayer(gl_FragCoord.xy) > 0.3) discard; }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb *= mix(0.9, 1.1, vPP.w);
        #ifdef USE_MAP
          if (vPP.y > 0.02) { float bb_c = bb_crack(vMapUv * 5.0 + vPP.w * 13.);
            diffuseColor.rgb *= 1.0 - smoothstep(0.06 * vPP.y, 0.0, bb_c) * 0.75; }
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float bb_band = smoothstep(0.035, 0.0, abs(vFrac - vPP.x)) * step(vPP.x, 0.999);
        if (bb_holo) totalEmissiveRadiance += vec3(0.25, 0.65, 1.6) * 1.6;
        totalEmissiveRadiance += vec3(0.5, 0.85, 1.8) * (bb_band * 2.5 + vFlash * 1.2);`);
  };
  mat.customProgramCacheKey = () => 'bb-piece';
  return mat;
}

/* ------------------------------------------------------------------ renderer */
export class PieceRenderer {
  constructor(scene) {
    this.scene = scene;
    this.data = new Float32Array(TEX_W * TEX_H * 4);
    this.params = new THREE.DataTexture(this.data, TEX_W, TEX_H, THREE.RGBAFormat, THREE.FloatType);
    this.params.needsUpdate = true;
    this.uniforms = { pieceParams: { value: this.params }, uTime: { value: 0 } };
    const maps = [woodMaps(), stoneMaps(), metalMaps()];
    this.materials = maps.map(m => patchMaterial(new THREE.MeshStandardMaterial({ map: m.map, normalMap: m.normalMap, roughness: m.roughness, metalness: m.metalness, normalScale: new THREE.Vector2(0.9, 0.9) }), this.uniforms));
    this.swatches = maps.map(m => m.map.image);
    this.chunks = new Map(); this.dirty = new Set(); this.free = []; this.nextSlot = 1; this.meshes = [];
    this.flashes = new Set();
  }
  chunkKey(p) { return `${Math.floor(p.d.i / CHUNK)},${Math.floor(p.d.j / CHUNK)}`; }
  add(p) {
    p.slot = this.free.pop() || this.nextSlot++;
    p.variation = Math.random(); p.shake = 0; p.flash = 0;
    p.chunk = this.chunkKey(p);
    if (!this.chunks.has(p.chunk)) this.chunks.set(p.chunk, { set: new Set(), meshes: [] });
    this.chunks.get(p.chunk).set.add(p); this.dirty.add(p.chunk);
    this.write(p);
  }
  remove(p) {
    const c = this.chunks.get(p.chunk); if (!c) return;
    c.set.delete(p); this.dirty.add(p.chunk); this.free.push(p.slot);
    this.flashes.delete(p);
  }
  changed(p) { this.dirty.add(p.chunk); this.write(p); }
  hit(p) { p.shake = 1; this.flashes.add(p); }
  completed(p) { p.flash = 1; this.flashes.add(p); }
  write(p) {
    const o = p.slot * 8, d = this.data;
    d[o] = p.world ? 1 : (p.gainTotal > 0 && p.gain > 0 ? 1 - p.gain / p.gainTotal : 1);
    d[o + 1] = p.world ? 0 : Math.max(0, Math.min(1, 1 - p.hp / p.maxHp));
    d[o + 2] = p.shake || 0; d[o + 3] = p.variation; d[o + 4] = p.flash || 0;
    this.params.needsUpdate = true;
  }
  /** Per-frame: animate shakes / flashes, rebuild dirty chunks. */
  update(dt, time) {
    this.uniforms.uTime.value = time;
    for (const p of this.flashes) {
      p.shake = Math.max(0, p.shake - dt * 6); p.flash = Math.max(0, p.flash - dt * 3);
      this.write(p); if (!p.shake && !p.flash) this.flashes.delete(p);
    }
    this.flush();
  }
  flush() {
    for (const key of this.dirty) this.rebuild(key);
    this.dirty.clear();
  }
  rebuild(key) {
    const c = this.chunks.get(key); if (!c) return;
    c.meshes.forEach(m => { this.scene.remove(m); m.geometry.dispose(); this.meshes.splice(this.meshes.indexOf(m), 1); });
    c.meshes = [];
    for (let mat = 0; mat < 3; mat++) {
      const list = [...c.set].filter(p => p.d.mat === mat);
      if (!list.length) continue;
      let n = 0; for (const p of list) n += getShape(p.d).geo.attributes.position.count;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), slot = new Float32Array(n), frac = new Float32Array(n);
      const ranges = []; let v = 0;
      for (const p of list) {
        const g = getShape(p.d).geo, a = g.attributes, cnt = a.position.count, ox = p.d.i * T, oy = p.d.k * 3.84, oz = p.d.j * T;
        const ps = a.position.array;
        for (let i = 0; i < cnt; i++) { pos[(v + i) * 3] = ps[i * 3] + ox; pos[(v + i) * 3 + 1] = ps[i * 3 + 1] + oy; pos[(v + i) * 3 + 2] = ps[i * 3 + 2] + oz; }
        nor.set(a.normal.array, v * 3); uv.set(a.uv.array, v * 2); col.set(a.color.array, v * 3); frac.set(a.aFrac.array, v);
        slot.fill(p.slot, v, v + cnt);
        ranges.push([v / 3, (v + cnt) / 3, p]); v += cnt;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1)); geo.setAttribute('aFrac', new THREE.BufferAttribute(frac, 1));
      geo.computeBoundingSphere(); geo.computeBoundingBox();
      const m = new THREE.Mesh(geo, this.materials[mat]);
      m.castShadow = m.receiveShadow = true; m.userData.ranges = ranges; m.matrixAutoUpdate = false; m.updateMatrixWorld(true);
      this.scene.add(m); c.meshes.push(m); this.meshes.push(m);
    }
  }
  /** Piece for a raycast intersection on a chunk mesh. */
  pieceAt(hit) {
    const r = hit.object.userData.ranges; if (!r) return null;
    let lo = 0, hi = r.length - 1; const f = hit.faceIndex;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (f < r[mid][0]) hi = mid - 1; else if (f >= r[mid][1]) lo = mid + 1; else return r[mid][2]; }
    return null;
  }
  clear() {
    for (const c of this.chunks.values()) c.meshes.forEach(m => { this.scene.remove(m); m.geometry.dispose(); });
    this.chunks.clear(); this.dirty.clear(); this.meshes.length = 0; this.free = []; this.nextSlot = 1; this.flashes.clear();
    this.data.fill(0); this.params.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ preview hologram */
export function hologramMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uColor: { value: new THREE.Color(0x58c4ff) }, uTime: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz);
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){ float fr = pow(1. - abs(dot(normalize(vN), normalize(vV))), 2.5);
        float scan = 0.85 + 0.15 * sin(vW.y * 18. - uTime * 6.);
        gl_FragColor = vec4(uColor * (0.6 + fr * 2.2) * scan, 0.22 + fr * 0.55); }`,
  });
}
