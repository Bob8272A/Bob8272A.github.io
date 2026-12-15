import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* =====================================================================
   CONSTANTS
   Tile is 5 wide x 3.75 tall (a 36.9 degree ramp, same ratio as the
   big battle-royale builder).
   ===================================================================== */
const W = 5, HH = 3.75, TH = 0.3, R = 0.35, E = 0.001;
const STAND_H = 1.8, CROUCH_H = 1.2;
const FULL = 511;
const PIECE_HP = [150, 300, 500];
const $ = s => document.querySelector(s);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* =====================================================================
   SETTINGS + KEYBINDS
   ===================================================================== */
const ACTIONS = [
  ['forward', 'Move forward', 'Movement', 'KeyW'], ['back', 'Move backward', 'Movement', 'KeyS'],
  ['left', 'Move left', 'Movement', 'KeyA'], ['right', 'Move right', 'Movement', 'KeyD'],
  ['jump', 'Jump', 'Movement', 'Space'], ['sprint', 'Sprint', 'Movement', 'ShiftLeft'], ['crouch', 'Crouch', 'Movement', 'ControlLeft'],
  ['fire', 'Fire / Place / Harvest / Paint edit', 'Combat', 'Mouse0'], ['aim', 'Aim down sights', 'Combat', 'Mouse2'],
  ['reload', 'Reload (rotate ramp in build mode)', 'Combat', 'KeyR'],
  ['slot1', 'Pickaxe', 'Combat', 'Digit1'], ['slot2', 'Assault rifle', 'Combat', 'Digit2'], ['slot3', 'Pump shotgun', 'Combat', 'Digit3'],
  ['build', 'Toggle build mode', 'Building', 'KeyQ'], ['wall', 'Wall', 'Building', 'KeyZ'], ['floor', 'Floor', 'Building', 'KeyX'],
  ['stairs', 'Ramp', 'Building', 'KeyC'], ['roof', 'Cone (roof)', 'Building', 'KeyV'],
  ['edit', 'Edit / Confirm edit', 'Building', 'KeyG'], ['resetEdit', 'Reset edit', 'Building', 'KeyH'],
  ['wood', 'Wood', 'Building', 'F5'], ['brick', 'Brick', 'Building', 'F6'], ['metal', 'Metal', 'Building', 'F7'],
  ['respawn', 'Respawn (solo)', 'Other', 'KeyP']
];
function defaultBinds() { const d = {}; ACTIONS.forEach(a => d[a[0]] = a[3]); return d; }
function loadBinds() {
  const d = defaultBinds();
  try { const s = JSON.parse(localStorage.getItem('buildbox-binds')); if (s) for (const k in s) if (k in d) d[k] = s[k]; } catch (e) {}
  return d;
}
const binds = loadBinds();
const saveBinds = () => { try { localStorage.setItem('buildbox-binds', JSON.stringify(binds)); } catch (e) {} };
const settings = Object.assign({ sens: 1, fov: 96, quality: 'high', invertY: false, autoSprint: false },
  (() => { try { return JSON.parse(localStorage.getItem('buildbox-settings')) || {}; } catch (e) { return {}; } })());
const saveSettings = () => { try { localStorage.setItem('buildbox-settings', JSON.stringify(settings)); } catch (e) {} };

function keyLabel(code) {
  if (!code) return '—';
  if (code.startsWith('Mouse')) return ['LMB', 'MMB', 'RMB', 'Mouse 4', 'Mouse 5'][+code.slice(5)] || code;
  return code.replace(/^Key|^Digit/, '').replace('Numpad', 'Num ').replace('Left', '').replace('Right', ' R').replace('Control', 'Ctrl').replace('Arrow', '↕').replace('Backquote', '`');
}

/* =====================================================================
   RENDERER / SCENE / POST
   ===================================================================== */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.prepend(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe6f5, 150, 560);
const camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.1, 800);
camera.rotation.order = 'YXZ';

let composer = null, bloom = null, useComposer = false;
function buildComposer() {
  const dpr = renderer.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(innerWidth * dpr, innerHeight * dpr, { type: THREE.HalfFloatType, samples: 4 });
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(dpr); composer.setSize(innerWidth, innerHeight);
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.25, 0.7, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
}
function applyQuality() {
  const q = settings.quality;
  renderer.setPixelRatio(q === 'low' ? 1 : q === 'medium' ? Math.min(devicePixelRatio, 1.5) : Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  sun.castShadow = q !== 'low';
  sun.shadow.map?.dispose(); sun.shadow.map = null;
  sun.shadow.mapSize.set(q === 'high' ? 2048 : 1024, q === 'high' ? 2048 : 1024);
  useComposer = q === 'high';
  if (useComposer) buildComposer(); else { composer = null; }
}

/* ---------- sky ---------- */
const SUN_DIR = new THREE.Vector3(0.5, 0.62, 0.38).normalize();
const sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { sunDir: { value: SUN_DIR } },
  vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `varying vec3 vP;uniform vec3 sunDir;
    void main(){vec3 d=normalize(vP);float h=clamp(d.y,0.,1.);
      vec3 hor=vec3(.80,.91,1.),mid=vec3(.42,.68,.97),top=vec3(.16,.42,.88);
      vec3 c=mix(hor,mid,smoothstep(0.,.25,h));c=mix(c,top,smoothstep(.2,.9,h));
      float s=max(dot(d,sunDir),0.);c+=vec3(1.,.9,.65)*(pow(s,900.)*3.+pow(s,10.)*.22);
      if(d.y<0.)c=hor;gl_FragColor=vec4(c,1.);}`
}));
sky.renderOrder = -2;
scene.add(sky);

(function clouds() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const x = 40 + Math.random() * 176, y = 60 + Math.random() * 20, r = 22 + Math.random() * 26;
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.SpriteMaterial({ map: t, fog: false, depthWrite: false, transparent: true, opacity: 0.9 });
  for (let i = 0; i < 16; i++) {
    const s = new THREE.Sprite(m), a = Math.random() * 6.283, d = 380 + Math.random() * 120;
    s.position.set(Math.cos(a) * d, 70 + Math.random() * 90, Math.sin(a) * d); s.scale.set(190 + Math.random() * 120, 80 + Math.random() * 40, 1);
    sky.add(s);
  }
})();

const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x7fae5a, 1.05);
const sun = new THREE.DirectionalLight(0xfff0cf, 2.5);
sun.castShadow = true;
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 160 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(hemi, sun, sun.target);

/* =====================================================================
   TEXTURES  (one full panel per piece face, with frame + bevel)
   ===================================================================== */
function tex(draw, size = 256) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function bevel(g, s, b, light = 'rgba(255,255,255,.35)', dark = 'rgba(0,0,0,.35)') {
  g.fillStyle = light; g.fillRect(0, 0, s, b); g.fillRect(0, 0, b, s);
  g.fillStyle = dark; g.fillRect(0, s - b, s, b); g.fillRect(s - b, 0, b, s);
}
const woodTex = tex((g, s) => {
  g.fillStyle = '#e0b072'; g.fillRect(0, 0, s, s);
  const n = 5, pw = s / n;
  for (let i = 0; i < n; i++) {
    const gr = g.createLinearGradient(i * pw, 0, (i + 1) * pw, 0); gr.addColorStop(0, '#dca867'); gr.addColorStop(.5, '#e8bb80'); gr.addColorStop(1, '#d49c5c');
    g.fillStyle = gr; g.fillRect(i * pw, 0, pw, s);
    g.fillStyle = 'rgba(110,60,20,.55)'; g.fillRect(i * pw, 0, 3, s);
    for (let k = 0; k < 8; k++) { g.fillStyle = 'rgba(120,70,25,.16)'; g.fillRect(i * pw + rnd(4, pw - 4), rnd(0, s), 1.5, rnd(20, 90)); }
  }
  g.strokeStyle = '#8a5528'; g.lineWidth = 22; g.strokeRect(0, 0, s, s);
  g.strokeStyle = '#a56c35'; g.lineWidth = 10; g.strokeRect(11, 11, s - 22, s - 22);
  g.fillStyle = '#5a3516'; for (const [x, y] of [[14, 14], [s - 14, 14], [14, s - 14], [s - 14, s - 14]]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
  bevel(g, s, 4);
});
const brickTex = tex((g, s) => {
  g.fillStyle = '#d6c7b2'; g.fillRect(0, 0, s, s);
  const rows = 8, bh = s / rows, bw = s / 4;
  for (let r = 0; r < rows; r++) for (let c = -1; c < 5; c++) {
    const x = c * bw + (r % 2 ? bw / 2 : 0);
    g.fillStyle = `hsl(${rnd(6, 14)},${rnd(52, 62)}%,${rnd(38, 48)}%)`; g.fillRect(x + 2, r * bh + 2, bw - 4, bh - 4);
    g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(x + 2, r * bh + 2, bw - 4, 3);
  }
  g.strokeStyle = '#6e2f20'; g.lineWidth = 22; g.strokeRect(0, 0, s, s);
  g.strokeStyle = '#8c3e2b'; g.lineWidth = 8; g.strokeRect(11, 11, s - 22, s - 22);
  bevel(g, s, 4);
});
const metalTex = tex((g, s) => {
  const gr = g.createLinearGradient(0, 0, s, s); gr.addColorStop(0, '#b4c0cc'); gr.addColorStop(1, '#8896a5');
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 60; i++) { g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(0, rnd(0, s), s, 1); }
  g.strokeStyle = 'rgba(60,72,86,.7)'; g.lineWidth = 8;
  g.beginPath(); g.moveTo(20, 20); g.lineTo(s - 20, s - 20); g.moveTo(s - 20, 20); g.lineTo(20, s - 20); g.stroke();
  g.strokeStyle = '#566472'; g.lineWidth = 22; g.strokeRect(0, 0, s, s);
  g.strokeStyle = '#6b7a89'; g.lineWidth = 8; g.strokeRect(11, 11, s - 22, s - 22);
  g.fillStyle = '#39434e'; for (const [x, y] of [[14, 14], [s - 14, 14], [14, s - 14], [s - 14, s - 14], [s / 2, 14], [s / 2, s - 14], [14, s / 2], [s - 14, s / 2]]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
  bevel(g, s, 4);
});
const MAT_TEX = [woodTex, brickTex, metalTex];
const MAT_ROUGH = [0.8, 0.85, 0.45], MAT_METAL = [0, 0, 0.55];
const matSets = MAT_TEX.map((t, i) => [1, 0.82, 0.62].map(m => new THREE.MeshStandardMaterial({
  map: t, roughness: MAT_ROUGH[i], metalness: MAT_METAL[i], color: new THREE.Color(m, m, m)
})));
const ghostOK = new THREE.MeshBasicMaterial({ color: 0x4db8ff, transparent: true, opacity: 0.5, depthWrite: false });
const ghostBad = new THREE.MeshBasicMaterial({ color: 0xff4455, transparent: true, opacity: 0.5, depthWrite: false });
document.querySelectorAll('.mat').forEach((el, i) => el.style.backgroundImage = `url(${MAT_TEX[i].image.toDataURL()})`);

/* =====================================================================
   WORLD DECOR
   ===================================================================== */
const groundTex = tex((g, s) => {
  g.fillStyle = '#69bd45'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 70; i++) {
    const x = rnd(0, s), y = rnd(0, s), r = rnd(30, 110);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const l = rnd(38, 56); gr.addColorStop(0, `hsla(${rnd(88, 112)},55%,${l}%,.35)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 3500; i++) { g.fillStyle = `hsla(${rnd(90, 115)},55%,${rnd(30, 60)}%,.35)`; g.fillRect(rnd(0, s), rnd(0, s), 1.5, rnd(3, 7)); }
}, 512);
groundTex.repeat.set(60, 60);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true;
scene.add(ground);

(function decor() {
  let s = 987654; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  // distant hills + mountains
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * 6.283 + r() * 0.2, d = 280 + r() * 120, rad = 70 + r() * 90;
    const m = new THREE.Mesh(new THREE.SphereGeometry(rad, 24, 12), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.27 + r() * 0.05, 0.5, 0.36 + r() * 0.1), roughness: 1 }));
    m.scale.y = 0.3 + r() * 0.2; m.position.set(Math.cos(a) * d, -rad * 0.1, Math.sin(a) * d); scene.add(m);
  }
  for (let i = 0; i < 12; i++) {
    const a = r() * 6.283, d = 430 + r() * 60;
    const m = new THREE.Mesh(new THREE.ConeGeometry(90 + r() * 60, 170 + r() * 120, 7), new THREE.MeshStandardMaterial({ color: 0x8aa0b6, roughness: 1, flatShading: true }));
    m.position.set(Math.cos(a) * d, 70, Math.sin(a) * d); scene.add(m);
  }
  // trees
  const trunkG = new THREE.CylinderGeometry(0.3, 0.5, 4, 7), trunkM = new THREE.MeshStandardMaterial({ color: 0x7a5232 });
  const pineG = new THREE.ConeGeometry(2.4, 5, 8), pineM = new THREE.MeshStandardMaterial({ color: 0x2f8a46, flatShading: true });
  const oakG = new THREE.IcosahedronGeometry(2.6, 1), oakM = new THREE.MeshStandardMaterial({ color: 0x5cb344, flatShading: true });
  for (let n = 0; n < 110; n++) {
    const a = r() * 6.283, d = 40 + r() * 190, sc = 0.8 + r() * 0.9, t = new THREE.Group(), pine = r() < 0.5;
    const tr = new THREE.Mesh(trunkG, trunkM); tr.position.y = 2;
    const lf = new THREE.Mesh(pine ? pineG : oakG, pine ? pineM : oakM); lf.position.y = pine ? 6 : 5.6;
    tr.castShadow = lf.castShadow = true; t.add(tr, lf);
    if (pine) { const l2 = new THREE.Mesh(pineG, pineM); l2.scale.setScalar(0.7); l2.position.y = 8.2; l2.castShadow = true; t.add(l2); }
    t.scale.setScalar(sc); t.position.set(Math.cos(a) * d, 0, Math.sin(a) * d); scene.add(t);
  }
  // bushes + rocks
  const bushG = new THREE.IcosahedronGeometry(1, 1), bushM = new THREE.MeshStandardMaterial({ color: 0x4fa83d, flatShading: true });
  const rockG = new THREE.DodecahedronGeometry(1, 0), rockM = new THREE.MeshStandardMaterial({ color: 0x9aa3ab, flatShading: true, roughness: 1 });
  for (let n = 0; n < 160; n++) {
    const a = r() * 6.283, d = 16 + r() * 150, isRock = r() < 0.3;
    const m = new THREE.Mesh(isRock ? rockG : bushG, isRock ? rockM : bushM), sc = 0.5 + r() * 1.1;
    m.scale.set(sc * 1.3, sc * (isRock ? 0.8 : 0.9), sc * 1.2); m.position.set(Math.cos(a) * d, sc * 0.4, Math.sin(a) * d); m.rotation.y = r() * 6; m.castShadow = true; scene.add(m);
  }
})();

/* =====================================================================
   PIECE GEOMETRY
   ===================================================================== */
function collBoxes(kind, v) {
  const B = [];
  if (kind === 'floor') B.push([0, -TH, 0, W, 0, W]);
  else if (kind === 'wall') B.push(v === 'x' ? [0, 0, -TH / 2, W, HH - 0.01, TH / 2] : [-TH / 2, 0, 0, TH / 2, HH - 0.01, W]);
  else if (kind === 'stairs') {
    const n = 32, st = W / n;
    for (let i = 0; i < n; i++) {
      const a0 = i * st, a1 = a0 + st, top = (i + 1) * HH / n, y0 = top - 0.35;
      B.push([[0, y0, a0, W, top, a1], [a0, y0, 0, a1, top, W], [0, y0, W - a1, W, top, W - a0], [W - a1, y0, 0, W - a0, top, W]][v]);
    }
  } else if (kind === 'roof') {
    const n = 25, dy = 2.6 / n, di = (W / 2) / n;
    for (let l = 0; l < n; l++) { const i = l * di; B.push([i, l * dy, i, W - i, (l + 1) * dy, W - i]); }
  }
  return B;
}
function clipBoxes(boxes, kind, v, mask) {
  const out = [], ax = kind === 'wall' ? (v === 'x' ? [0, 1] : [2, 1]) : [0, 2], len = [W, kind === 'wall' ? HH : W];
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) {
    if (!(mask & (1 << (r * 3 + c)))) continue;
    const a0 = c * len[0] / 3, a1 = a0 + len[0] / 3, b0 = r * len[1] / 3, b1 = b0 + len[1] / 3;
    for (const b of boxes) {
      const lo0 = Math.max(b[ax[0]], a0), hi0 = Math.min(b[ax[0] + 3], a1), lo1 = Math.max(b[ax[1]], b0), hi1 = Math.min(b[ax[1] + 3], b1);
      if (hi0 - lo0 > 1e-4 && hi1 - lo1 > 1e-4) { const n = b.slice(); n[ax[0]] = lo0; n[ax[0] + 3] = hi0; n[ax[1]] = lo1; n[ax[1] + 3] = hi1; out.push(n); }
    }
  }
  return out;
}
function projUV(g) {
  const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = x / W; v = z / W; } else if (ax >= az) { u = z / W; v = y / HH; } else { u = x / W; v = y / HH; }
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
function mergeBoxList(boxes) {
  const gs = boxes.map(b => {
    const g = new THREE.BoxGeometry(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    g.translate((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
    return g.toNonIndexed();
  });
  return mergeGeometries(gs);
}
function rampPart(rot, thick, z0, len) {
  const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(W, HH); sh.lineTo(W, HH - thick); sh.lineTo(0, -thick); sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false });
  g.translate(0, 0, z0);
  g.rotateY(-Math.PI / 2); g.translate(W, 0, 0);
  g.translate(-W / 2, 0, -W / 2); g.rotateY(rot * Math.PI / 2); g.translate(W / 2, 0, W / 2);
  return g;
}
function rampGeo(rot) { // planked slab + two chunky side rails
  const bt = 0.32;
  return mergeGeometries([rampPart(rot, 0.22, 0, W), rampPart(rot, 0.6, 0, bt), rampPart(rot, 0.6, W - bt, bt)]);
}
function frameBoxes(kind, v) { // visual only: panel + chunky perimeter beams
  const bt = 0.3, B = [];
  if (kind === 'wall') {
    const h = HH - 0.01, t = 0.07, bw = 0.17;
    if (v === 'x') B.push([0, 0, -t, W, h, t], [0, 0, -bw, W, bt, bw], [0, h - bt, -bw, W, h, bw], [0, 0, -bw, bt, h, bw], [W - bt, 0, -bw, W, h, bw]);
    else B.push([-t, 0, 0, t, h, W], [-bw, 0, 0, bw, bt, W], [-bw, h - bt, 0, bw, h, W], [-bw, 0, 0, bw, h, bt], [-bw, 0, W - bt, bw, h, W]);
  } else if (kind === 'floor') {
    B.push([0, -0.14, 0, W, 0, W], [0, -0.36, 0, W, 0.03, bt], [0, -0.36, W - bt, W, 0.03, W], [0, -0.36, 0, bt, 0.03, W], [W - bt, -0.36, 0, W, 0.03, W]);
  }
  return B;
}
function pyramidGeo() {
  const rise = 2.6, c = [[0, 0, 0], [W, 0, 0], [W, 0, W], [0, 0, W]], ap = [W / 2, rise, W / 2], pos = [];
  for (let i = 0; i < 4; i++) pos.push(...c[i], ...ap, ...c[(i + 1) % 4]);
  pos.push(...c[0], ...c[1], ...c[2], ...c[0], ...c[2], ...c[3]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}
const geoCache = new Map();
function getGeo(kind, v, mask = FULL) {
  const key = `${kind}|${v}|${mask}`;
  if (geoCache.has(key)) return geoCache.get(key);
  let boxes = collBoxes(kind, v), geo;
  const full = mask === FULL;
  if (!full) boxes = clipBoxes(boxes, kind, v, mask);
  if (full && kind === 'stairs') geo = rampGeo(v);
  else if (full && kind === 'roof') geo = pyramidGeo();
  else if (full && (kind === 'wall' || kind === 'floor')) geo = mergeBoxList(frameBoxes(kind, v));
  else geo = mergeBoxList(boxes);
  projUV(geo);
  const res = { geo, boxes };
  geoCache.set(key, res);
  return res;
}

/* =====================================================================
   PIECES
   ===================================================================== */
const pieces = new Map(), meshList = [], cellIndex = new Map(), building = [];
const buildMat = new THREE.MeshStandardMaterial({ color: 0x66b2ff, emissive: 0x1a4a99, emissiveIntensity: 0.6, transparent: true, opacity: 0.62, roughness: 0.4 });
const keyOf = d => d.kind === 'wall' ? `w${d.orient},${d.i},${d.k},${d.j}` : d.kind === 'floor' ? `f,${d.i},${d.k},${d.j}` : `t,${d.i},${d.k},${d.j}`;
const variant = d => d.kind === 'wall' ? d.orient : d.rot || 0;
const cellKey = (x, z) => x + ',' + z;

function setStage(p) {
  const r = p.hp / p.maxHp, st = r > 0.66 ? 0 : r > 0.33 ? 1 : 2;
  p.mesh.material = matSets[p.d.mat][st];
}
function placePiece(d, remoteOrigin = false, instant = false) {
  d = { ...d, m: d.m ?? FULL };
  const key = keyOf(d);
  if (pieces.has(key)) return false;
  const { geo, boxes } = getGeo(d.kind, variant(d), d.m);
  const ox = d.i * W, oy = d.k * HH, oz = d.j * W;
  const mesh = new THREE.Mesh(geo, matSets[d.mat][0]);
  mesh.position.set(ox, oy, oz); mesh.castShadow = mesh.receiveShadow = true; mesh.userData.key = key;
  scene.add(mesh); mesh.updateMatrixWorld(true);
  const wb = boxes.map(b => [b[0] + ox, b[1] + oy, b[2] + oz, b[3] + ox, b[4] + oy, b[5] + oz]);
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  wb.forEach(b => { minx = Math.min(minx, b[0]); maxx = Math.max(maxx, b[3]); minz = Math.min(minz, b[2]); maxz = Math.max(maxz, b[5]); });
  const cells = [];
  for (let cx = Math.floor(minx / W); cx <= Math.floor((maxx - 1e-4) / W); cx++)
    for (let cz = Math.floor(minz / W); cz <= Math.floor((maxz - 1e-4) / W); cz++) cells.push(cellKey(cx, cz));
  const piece = { d, key, mesh, boxes: wb, cells, hp: PIECE_HP[d.mat], maxHp: PIECE_HP[d.mat] };
  cells.forEach(c => { if (!cellIndex.has(c)) cellIndex.set(c, new Set()); cellIndex.get(c).add(piece); });
  pieces.set(key, piece); meshList.push(mesh);
  if (!instant) { mesh.material = buildMat; building.push({ piece, t: 0.4 }); }
  if (!remoteOrigin) { net.send({ t: 'p', d }); sfx(260, 120, 0.09, 'square'); scheduleSave(); }
  return true;
}
function destroyPiece(key) {
  const p = pieces.get(key); if (!p) return null;
  scene.remove(p.mesh); meshList.splice(meshList.indexOf(p.mesh), 1);
  p.cells.forEach(c => cellIndex.get(c)?.delete(p));
  pieces.delete(key);
  if (edit && edit.piece === p) cancelEdit();
  return p;
}
function removePiece(key, remoteOrigin = false) {
  const p = destroyPiece(key); if (!p) return;
  debris(p.mesh.position.clone().add(new THREE.Vector3(W / 2, HH / 2, W / 2)), p.d.mat, 14);
  sfx(140, 40, 0.2, 'sawtooth');
  if (!remoteOrigin) { net.send({ t: 'x', key }); scheduleSave(); }
}
function damagePiece(p, dmg, remoteOrigin = false, hpOverride) {
  p.hp = hpOverride ?? p.hp - dmg;
  if (p.hp <= 0) { removePiece(p.key, remoteOrigin); return; }
  setStage(p);
  debris(p.mesh.position.clone().add(new THREE.Vector3(W / 2, HH / 2, W / 2)), p.d.mat, 3);
  if (!remoteOrigin) net.send({ t: 'd', key: p.key, hp: p.hp });
}
function applyMask(p, mask, remoteOrigin = false) {
  if (mask === 0) { removePiece(p.key, remoteOrigin); return; }
  const d = { ...p.d, m: mask }, hp = p.hp, key = p.key;
  destroyPiece(key); placePiece(d, true, true);
  const np = pieces.get(key); if (np) { np.hp = hp; setStage(np); }
  if (!remoteOrigin) { net.send({ t: 'e', key, m: mask }); scheduleSave(); }
  sfx(420, 300, 0.06, 'triangle');
}
function clearAll() { pieces.forEach(p => scene.remove(p.mesh)); pieces.clear(); meshList.length = 0; cellIndex.clear(); cancelEdit(); }

/* ---------- persistence (solo) ---------- */
let saveT = 0;
function scheduleSave() { if (versus) return; clearTimeout(saveT); saveT = setTimeout(saveNow, 400); }
function saveNow() { if (versus) return; try { localStorage.setItem('buildbox-v2', JSON.stringify([...pieces.values()].map(p => p.d))); } catch (e) {} }
function loadSolo() { try { (JSON.parse(localStorage.getItem('buildbox-v2')) || []).forEach(d => placePiece(d, true, true)); } catch (e) {} }

/* =====================================================================
   AUDIO + EFFECTS
   ===================================================================== */
let actx;
function sfx(f0, f1, dur, type = 'square', vol = 0.07) {
  try {
    actx = actx || new AudioContext();
    const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
  } catch (e) {}
}
const fx = [];
const debrisG = new THREE.BoxGeometry(0.22, 0.22, 0.22);
const MAT_COL = [0xd9a566, 0xb0513c, 0x9aa7b4];
function debris(pos, m, n = 10) {
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(debrisG, new THREE.MeshStandardMaterial({ color: MAT_COL[m], transparent: true }));
    mesh.position.copy(pos).add(new THREE.Vector3(rnd(-1.5, 1.5), rnd(-1, 1), rnd(-1.5, 1.5)));
    scene.add(mesh); fx.push({ mesh, v: new THREE.Vector3(rnd(-4, 4), rnd(2, 7), rnd(-4, 4)), life: 0.7, grav: true });
  }
}
const tracerG = new THREE.BoxGeometry(0.04, 0.04, 1);
function tracer(a, b) {
  const m = new THREE.Mesh(tracerG, new THREE.MeshBasicMaterial({ color: 0xfff0a0, transparent: true }));
  m.scale.z = a.distanceTo(b); m.position.copy(a).lerp(b, 0.5); m.lookAt(b); scene.add(m);
  fx.push({ mesh: m, v: new THREE.Vector3(), life: 0.1, grav: false });
}

/* =====================================================================
   CHARACTERS  (original stylised capsule people)
   ===================================================================== */
function makeChar(o) {
  const g = new THREE.Group(), M = (c, r = 0.6) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const mesh = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; };
  const skin = M(0xf0c29a), shirt = M(o.shirt), pants = M(o.pants), hair = M(o.hair), dark = M(0x1c1c22, 0.5), steel = M(0x8b95a1, 0.35);
  g.add(mesh(new THREE.CapsuleGeometry(0.27, 0.42, 6, 12), shirt, 0, 1.2, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.27, 0.25, 0.22, 12), pants, 0, 0.84, 0));
  const head = mesh(new THREE.SphereGeometry(0.24, 20, 16), skin, 0, 1.72, 0); g.add(head);
  head.add(mesh(new THREE.SphereGeometry(0.03, 8, 8), dark, -0.09, 0.03, -0.21), mesh(new THREE.SphereGeometry(0.03, 8, 8), dark, 0.09, 0.03, -0.21));
  const cap = mesh(new THREE.SphereGeometry(0.265, 20, 12, 0, 6.283, 0, Math.PI / 2), hair, 0, 0.01, 0); head.add(cap);
  head.add(mesh(new THREE.BoxGeometry(0.34, 0.04, 0.2), hair, 0, 0.03, -0.27));
  g.add(mesh(new THREE.BoxGeometry(0.4, 0.5, 0.2), M(o.pack), 0, 1.25, 0.28));
  const limb = (x, y, geo, mat, oy) => { const p = new THREE.Group(); p.position.set(x, y, 0); p.add(mesh(geo, mat, 0, oy, 0)); g.add(p); return p; };
  const legG = new THREE.CapsuleGeometry(0.11, 0.55, 4, 8), armG = new THREE.CapsuleGeometry(0.085, 0.42, 4, 8);
  const legL = limb(-0.15, 0.78, legG, pants, -0.4), legR = limb(0.15, 0.78, legG, pants, -0.4);
  const armL = limb(-0.38, 1.42, armG, shirt, -0.28), armR = limb(0.38, 1.42, armG, shirt, -0.28);
  const tool = new THREE.Group(); tool.position.set(0, -0.58, -0.05); tool.rotation.x = 1.3;
  tool.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), M(0x8a5a2b), 0, 0.1, 0), mesh(new THREE.BoxGeometry(0.55, 0.08, 0.08), steel, 0, 0.55, 0));
  armR.add(tool);
  const ar = new THREE.Group(); ar.position.set(0.3, 1.2, -0.4);
  ar.add(mesh(new THREE.BoxGeometry(0.1, 0.16, 0.7), dark, 0, 0, -0.15), mesh(new THREE.BoxGeometry(0.08, 0.2, 0.1), dark, 0, -0.16, 0.0),
    mesh(new THREE.BoxGeometry(0.07, 0.07, 0.35), steel, 0, 0.02, -0.65), mesh(new THREE.BoxGeometry(0.08, 0.26, 0.12), M(0xd0a020), 0, -0.2, -0.2), mesh(new THREE.BoxGeometry(0.06, 0.08, 0.2), dark, 0, 0.12, -0.1));
  const sg = new THREE.Group(); sg.position.set(0.3, 1.2, -0.4);
  sg.add(mesh(new THREE.BoxGeometry(0.09, 0.14, 0.55), M(0x5a3a22), 0, -0.02, 0.05), mesh(new THREE.BoxGeometry(0.07, 0.07, 0.8), steel, 0, 0.03, -0.55), mesh(new THREE.BoxGeometry(0.11, 0.1, 0.22), dark, 0, -0.04, -0.4));
  g.add(ar, sg);
  const ch = { g, legL, legR, armL, armR, tool, ar, sg, phase: 0, swing: 0, armBase: 0, item: 'pickaxe', crouch: false };
  setHeld(ch, 'pickaxe');
  return ch;
}
function setHeld(ch, item) {
  ch.item = item; ch.tool.visible = item === 'pickaxe'; ch.ar.visible = item === 'ar'; ch.sg.visible = item === 'sg';
  ch.armBase = item === 'pickaxe' ? -0.5 : (item === 'ar' || item === 'sg') ? -1.45 : 0;
}
function animChar(ch, speed, dt) {
  ch.phase += speed * dt * 1.2; ch.swing = Math.max(0, ch.swing - dt * 4);
  const s = Math.sin(ch.phase) * Math.min(speed / 6, 1) * 0.9, gun = ch.item === 'ar' || ch.item === 'sg';
  ch.legL.rotation.x = s; ch.legR.rotation.x = -s;
  ch.armR.rotation.x = ch.armBase - Math.sin(ch.swing * Math.PI) * 1.3 + (gun || ch.item === 'build' ? 0 : -s * 0.6);
  ch.armL.rotation.x = gun ? -1.2 : -s;
  ch.g.scale.y += ((ch.crouch ? 0.72 : 1) - ch.g.scale.y) * Math.min(1, dt * 14);
}
const me = makeChar({ shirt: 0x2aa6a0, pants: 0x2d3a5a, hair: 0x3a2618, pack: 0xe08a2e }); scene.add(me.g);
let remote = null;

/* =====================================================================
   STATE + INPUT
   ===================================================================== */
const down = new Set();
let locked = false, fallbackLock = false, yaw = 0, pitch = -0.15;
let mode = 'combat', slot = 'pickaxe', piece = 'wall', matIdx = 0, rotOff = 0;
const P = { x: 0, y: 0, z: 8, vx: 0, vz: 0, vy: 0, ground: true, hp: 100, sh: 100, dead: false, deadT: 0 };
let charYaw = 0, camDist = 2.5, camDistT = 2.5, act = 0, roundOver = false, Hcur = STAND_H, firePress = false;
let versus = false, isHost = false, myScore = 0, oppScore = 0;
const WIN = 5;
const lookDir = new THREE.Vector3(), rightV = new THREE.Vector3();
const isDown = a => !!binds[a] && down.has(binds[a]);

const WEAPONS = {
  ar: { name: 'Assault Rifle', mag: 30, rate: 0.11, dmg: 18, head: 1.5, spread: 0.012, reload: 2.0, auto: true, pellets: 1, pieceDmg: 10 },
  sg: { name: 'Pump Shotgun', mag: 5, rate: 0.95, dmg: 11, head: 1.5, spread: 0.055, reload: 2.4, auto: false, pellets: 8, pieceDmg: 8 }
};
const ammo = { ar: 30, sg: 5 };
let reloadT = 0;

const ICONS = {
  pickaxe: '<svg viewBox="0 0 36 36"><path d="M6 12 Q18 2 30 12" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M18 8 L18 32" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>',
  ar: '<svg viewBox="0 0 36 36"><path d="M2 15h24l4-2v5H17l-2 8h-5l2-8H2z" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  sg: '<svg viewBox="0 0 36 36"><path d="M2 16h26v4H11l-2 6H5l2-6H2z" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  wall: '<svg viewBox="0 0 36 36"><rect x="7" y="4" width="22" height="28" fill="none" stroke="#fff" stroke-width="3"/></svg>',
  floor: '<svg viewBox="0 0 36 36"><path d="M3 22 L18 13 L33 22 L18 31Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>',
  stairs: '<svg viewBox="0 0 36 36"><path d="M4 30 L32 8 V30Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>',
  roof: '<svg viewBox="0 0 36 36"><path d="M18 5 L33 28 H3Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 36 36"><rect x="5" y="5" width="26" height="26" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M15 5v26M25 5v26M5 15h26M5 25h26" stroke="#fff" stroke-width="2"/><rect x="15" y="15" width="10" height="10" fill="#fff"/></svg>'
};
function renderHotbar() {
  const items = mode === 'build'
    ? [['wall', 'Wall'], ['floor', 'Floor'], ['stairs', 'Ramp'], ['roof', 'Cone'], ['edit', 'Edit']]
    : [['slot1', 'Pickaxe', 'pickaxe'], ['slot2', 'Rifle', 'ar'], ['slot3', 'Shotgun', 'sg']];
  $('#hotbar').innerHTML = items.map(([a, label, id]) => {
    const icon = id || a, sel = mode === 'build' ? (a === 'edit' ? !!edit : a === piece && !edit) : id === slot;
    return `<div class="slot${sel ? ' sel' : ''}"><b>${keyLabel(binds[a])}</b>${ICONS[icon]}<span>${label}</span></div>`;
  }).join('');
  document.querySelectorAll('.mat').forEach((el, i) => { el.classList.toggle('sel', i === matIdx); el.querySelector('b').textContent = keyLabel(binds[['wood', 'brick', 'metal'][i]]); });
  $('#mats').style.opacity = mode === 'build' ? 1 : 0.55;
  $('#hint').textContent = `Esc – menu  ·  ${keyLabel(binds.build)} – build mode  ·  ${keyLabel(binds.edit)} – edit`;
  updateAmmo();
}
function updateAmmo() {
  const el = $('#ammo'), w = WEAPONS[slot];
  if (mode === 'combat' && w) { el.style.display = 'block'; el.innerHTML = reloadT > 0 ? '<small>RELOADING…</small>' : `${ammo[slot]} <small>| ∞</small>`; } else el.style.display = 'none';
}
function heldItem() { return mode === 'build' ? 'build' : slot; }
function syncHeld() { setHeld(me, heldItem()); renderHotbar(); }
function setMode(m) { if (edit) cancelEdit(); mode = m; syncHeld(); ghost.visible = m === 'build'; }
function setSlot(s) { slot = s; reloadT = 0; setMode('combat'); }
function setMat(i) { matIdx = i; renderHotbar(); }

function trigger(a) {
  if (!locked) return;
  switch (a) {
    case 'slot1': setSlot('pickaxe'); break; case 'slot2': setSlot('ar'); break; case 'slot3': setSlot('sg'); break;
    case 'build': setMode(mode === 'build' ? 'combat' : 'build'); break;
    case 'wall': case 'floor': case 'stairs': case 'roof': piece = a; if (mode !== 'build') setMode('build'); else { if (edit) cancelEdit(); renderHotbar(); } break;
    case 'wood': setMat(0); break; case 'brick': setMat(1); break; case 'metal': setMat(2); break;
    case 'edit': if (!P.dead) toggleEdit(); break;
    case 'resetEdit': if (edit) edit.sel.fill(false); break;
    case 'reload': if (mode === 'build') { rotOff = (rotOff + 1) % 4; } else startReload(); break;
    case 'respawn': if (!versus) respawn(); break;
    case 'fire': firePress = true; break;
  }
}
function press(code) { for (const [a] of ACTIONS) if (binds[a] === code) trigger(a); }

let listening = null;
addEventListener('keydown', e => {
  if (listening) {
    e.preventDefault(); e.stopPropagation();
    if (e.code !== 'Escape') setBind(listening.action, e.code); endListen(); return;
  }
  if (e.target.tagName === 'INPUT') return;
  down.add(e.code);
  if (!locked) return;
  if (Object.values(binds).includes(e.code) || e.code === 'Tab') e.preventDefault();
  if (!e.repeat) press(e.code);
}, true);
addEventListener('keyup', e => down.delete(e.code));
addEventListener('blur', () => down.clear());
addEventListener('mousemove', e => {
  if (!locked) return;
  const s = 0.0022 * settings.sens * (aimingNow ? 0.65 : 1);
  yaw -= e.movementX * s; pitch = clamp(pitch - e.movementY * s * (settings.invertY ? -1 : 1), -1.4, 1.4);
});
addEventListener('mousedown', e => {
  if (listening) {
    e.preventDefault(); e.stopPropagation();
    if (e.button >= 2 || e.button === 1) setBind(listening.action, 'Mouse' + e.button);
    endListen(); return;
  }
  if (!locked) return;
  e.preventDefault(); down.add('Mouse' + e.button); press('Mouse' + e.button);
}, true);
addEventListener('mouseup', e => { down.delete('Mouse' + e.button); });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
  if (composer) { composer.setSize(innerWidth, innerHeight); }
});

const overlay = $('#overlay');
function setLocked(v) { locked = v; overlay.classList.toggle('hidden', v); if (!v) { down.clear(); cancelEdit(); } }
document.addEventListener('pointerlockchange', () => { if (!fallbackLock) setLocked(document.pointerLockElement === canvas); });
document.addEventListener('pointerlockerror', () => lockFail());
const lockFail = () => { fallbackLock = true; setLocked(true); toast('Pointer lock unavailable – plain mouse look (Esc for menu)'); };
$('#playBtn').addEventListener('click', () => {
  fallbackLock = false;
  try { const p = canvas.requestPointerLock?.(); if (p && p.catch) p.catch(lockFail); } catch (e) { lockFail(); }
});
addEventListener('keydown', e => { if (e.code === 'Escape' && fallbackLock && !listening) { setLocked(false); fallbackLock = false; } });
let toastT = 0;
function toast(msg, ms = 2200) { const t = $('#toast'); t.textContent = msg; t.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => t.style.opacity = 0, ms); }

/* =====================================================================
   PHYSICS
   ===================================================================== */
let near = [];
function gatherNear() {
  const s = new Set();
  for (let cx = Math.floor((P.x - 1) / W); cx <= Math.floor((P.x + 1) / W); cx++)
    for (let cz = Math.floor((P.z - 1) / W); cz <= Math.floor((P.z + 1) / W); cz++) cellIndex.get(cellKey(cx, cz))?.forEach(p => s.add(p));
  near = []; s.forEach(p => near.push(...p.boxes));
}
function collides(x, y, z, h = Hcur) {
  for (const b of near) if (x + R > b[0] + E && x - R < b[3] - E && y + h > b[1] + E && y < b[4] - E && z + R > b[2] + E && z - R < b[5] - E) return true;
  return false;
}
function unstick() { for (let n = 0; n < 80 && collides(P.x, P.y, P.z); n++) P.y += 0.1; }
function moveAxis(dx, dz) {
  const nx = P.x + dx, nz = P.z + dz;
  if (!collides(nx, P.y, nz)) { P.x = nx; P.z = nz; return; }
  if (P.ground) for (let l = 0.05; l <= 0.7; l += 0.05) if (!collides(nx, P.y + l, nz)) { P.x = nx; P.z = nz; P.y += l; return; }
  if (dx) P.vx = 0;
  if (dz) P.vz = 0;
}
let aimingNow = false;
function updatePlayer(dt) {
  gatherNear();
  if (isDown('crouch') && !P.dead) Hcur = CROUCH_H; else if (Hcur !== STAND_H && !collides(P.x, P.y, P.z, STAND_H)) Hcur = STAND_H;
  unstick();
  let wx = 0, wz = 0, sprinting = false;
  if (locked && !P.dead) {
    const f = [-Math.sin(yaw), -Math.cos(yaw)], r = [Math.cos(yaw), -Math.sin(yaw)];
    const mz = (isDown('forward') ? 1 : 0) - (isDown('back') ? 1 : 0), mx = (isDown('right') ? 1 : 0) - (isDown('left') ? 1 : 0);
    wx = f[0] * mz + r[0] * mx; wz = f[1] * mz + r[1] * mx;
    const l = Math.hypot(wx, wz);
    if (l > 0) {
      sprinting = (isDown('sprint') || (settings.autoSprint && mz > 0)) && Hcur === STAND_H && !aimingNow;
      const sp = Hcur === CROUCH_H ? 3 : aimingNow ? 3.6 : sprinting ? 9.5 : 6;
      wx = wx / l * sp; wz = wz / l * sp;
    }
    if (isDown('jump') && P.ground && Hcur === STAND_H) { P.vy = 8.6; P.ground = false; }
  }
  P.sprinting = sprinting;
  const k = Math.min(1, dt * (P.ground ? 14 : 4));
  P.vx += (wx - P.vx) * k; P.vz += (wz - P.vz) * k;
  moveAxis(P.vx * dt, 0); moveAxis(0, P.vz * dt);
  const wasGround = P.ground;
  P.vy = Math.max(P.vy - 24 * dt, -45);
  const ny = P.y + P.vy * dt; P.ground = false;
  const ov = b => P.x + R > b[0] + E && P.x - R < b[3] - E && P.z + R > b[2] + E && P.z - R < b[5] - E;
  if (P.vy <= 0) {
    const snap = wasGround ? 0.45 : 0; let land = -Infinity;
    for (const b of near) if (ov(b) && b[4] <= P.y + 0.05 && b[4] > ny - snap) land = Math.max(land, b[4]);
    if (0 <= P.y + 0.05 && 0 > ny - snap) land = Math.max(land, 0);
    if (land > -Infinity) { P.y = land; P.vy = 0; P.ground = true; } else P.y = ny;
  } else {
    let cap = Infinity;
    for (const b of near) if (ov(b) && b[1] >= P.y + Hcur - 0.05 && b[1] < ny + Hcur) cap = Math.min(cap, b[1] - Hcur);
    if (cap < Infinity) { P.y = cap; P.vy = 0; } else P.y = ny;
  }
  if (P.y < -40) respawn();
  return Math.hypot(P.vx, P.vz);
}

/* =====================================================================
   TARGETING / PLACEMENT
   ===================================================================== */
const raycaster = new THREE.Raycaster();
function getHit(range, airDist, dir = lookDir) {
  raycaster.set(camera.position, dir); raycaster.far = range;
  const hits = raycaster.intersectObjects(meshList, false);
  let best = null;
  if (hits.length) { const h = hits[0]; best = { point: h.point.clone(), normal: h.face.normal.clone(), dist: h.distance, piece: pieces.get(h.object.userData.key) }; }
  if (dir.y < -1e-4) {
    const t = -(camera.position.y + 0.02) / dir.y;
    if (t > 0 && t <= range && (!best || t < best.dist)) best = { point: camera.position.clone().addScaledVector(dir, t), normal: new THREE.Vector3(0, 1, 0), dist: t, piece: null };
  }
  if (!best) { const d = airDist ?? camDist + 9; best = { point: camera.position.clone().addScaledVector(dir, d), normal: new THREE.Vector3(0, 1, 0), dist: d, piece: null, air: true }; }
  return best;
}
const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // [dx,dz]: rot 0:+z 1:+x 2:-z 3:-x
function facing() {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  return Math.abs(fz) >= Math.abs(fx) ? (fz > 0 ? 0 : 2) : (fx > 0 ? 1 : 3);
}
function planPlacement(kind, hit) {
  const T = hit.point, n = hit.normal, fc = facing();
  const d = { kind, i: 0, k: 0, j: 0, rot: (fc + (kind === 'stairs' ? rotOff : 0)) % 4, orient: 'x', mat: matIdx, m: FULL };
  if (kind === 'wall') {
    d.k = Math.floor(T.y / HH + 0.02);
    const i = Math.floor(T.x / W), j = Math.floor(T.z / W), u = T.x - i * W, v = T.z - j * W;
    const o = [[v, 'x', i, j], [W - v, 'x', i, j + 1], [u, 'z', i, j], [W - u, 'z', i + 1, j]].sort((a, b) => a[0] - b[0])[0];
    d.orient = o[1]; d.i = o[2]; d.j = o[3];
    for (let t = 0; t < 8 && pieces.has(keyOf(d)); t++) d.k++;
  } else {
    let px = T.x, pz = T.z;
    if (Math.abs(n.y) < 0.5) { px += n.x * W / 2; pz += n.z * W / 2; }
    d.i = Math.floor(px / W); d.j = Math.floor(pz / W);
    d.k = kind === 'floor' ? Math.round(T.y / HH) : Math.floor(T.y / HH + 0.02);
    const hp = hit.piece?.d;
    if (kind === 'stairs' && hp && hp.kind === 'stairs' && n.y > 0.5) { d.i = hp.i + DIRS[hp.rot][0]; d.j = hp.j + DIRS[hp.rot][1]; d.k = hp.k + 1; d.rot = hp.rot; }
    for (let t = 0; t < 3 && pieces.has(keyOf(d)); t++) { d.i += DIRS[fc][0]; d.j += DIRS[fc][1]; }
  }
  return d;
}
const ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), ghostOK);
ghost.visible = false; ghost.renderOrder = 5; scene.add(ghost);
let plan = null;
function updateGhost() {
  plan = null;
  if (!locked || P.dead || mode !== 'build' || edit) { ghost.visible = false; return; }
  plan = planPlacement(piece, getHit(camDist + 14));
  ghost.geometry = getGeo(plan.kind, variant(plan)).geo;
  ghost.position.set(plan.i * W, plan.k * HH, plan.j * W);
  ghost.material = pieces.has(keyOf(plan)) ? ghostBad : ghostOK; ghost.visible = true;
}

/* =====================================================================
   EDIT MODE  (3x3 grid: select tiles to cut out doors / windows / arches)
   ===================================================================== */
let edit = null;
const editMats = {
  base: new THREE.MeshBasicMaterial({ color: 0x4db8ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }),
  sel: new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }),
  hov: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
};
function toggleEdit() {
  if (edit) { finishEdit(); return; }
  const h = getHit(camDist + 12), p = h.piece;
  if (!p) { toast('Aim at a piece to edit it'); return; }
  const sel = []; for (let i = 0; i < 9; i++) sel[i] = !(p.d.m & (1 << i));
  const group = new THREE.Group(), meshes = [], d = p.d, ox = d.i * W, oy = d.k * HH, oz = d.j * W;
  for (let i = 0; i < 9; i++) {
    const c = i % 3, r = Math.floor(i / 3), wall = d.kind === 'wall';
    const mh = wall ? HH / 3 : W / 3, m = new THREE.Mesh(new THREE.PlaneGeometry(W / 3 - 0.1, mh - 0.1), editMats.base);
    if (wall) {
      const along = (c + 0.5) * W / 3, y = oy + (r + 0.5) * HH / 3;
      if (d.orient === 'x') { const s = camera.position.z >= oz ? 1 : -1; m.position.set(ox + along, y, oz + s * 0.2); }
      else { const s = camera.position.x >= ox ? 1 : -1; m.position.set(ox + s * 0.2, y, oz + along); m.rotation.y = Math.PI / 2; }
    } else {
      m.rotation.x = -Math.PI / 2;
      const y = oy + (d.kind === 'floor' ? 0.04 : d.kind === 'stairs' ? HH * 0.5 : 1.3);
      m.position.set(ox + (c + 0.5) * W / 3, y, oz + (r + 0.5) * W / 3);
    }
    m.userData.cell = i; m.renderOrder = 6; group.add(m); meshes.push(m);
  }
  scene.add(group);
  edit = { piece: p, sel, group, meshes, hover: -1, paint: null };
  ghost.visible = false; renderHotbar();
  $('#editHint').style.display = 'block';
  $('#editHint').textContent = `EDIT: click tiles to cut out · ${keyLabel(binds.edit)} confirm · ${keyLabel(binds.resetEdit)} reset`;
}
function cancelEdit() {
  if (!edit) return;
  scene.remove(edit.group); edit = null; $('#editHint').style.display = 'none'; renderHotbar();
}
function finishEdit() {
  const e = edit; if (!e) return;
  let mask = 0; for (let i = 0; i < 9; i++) if (!e.sel[i]) mask |= 1 << i;
  const p = e.piece; cancelEdit();
  if (mask !== p.d.m) applyMask(p, mask);
}
function updateEdit() {
  if (!edit) return;
  raycaster.set(camera.position, lookDir); raycaster.far = 40;
  const hits = raycaster.intersectObjects(edit.meshes, false);
  edit.hover = hits.length ? hits[0].object.userData.cell : -1;
  const fireDown = isDown('fire');
  if (edit.hover >= 0) {
    if (firePress) { edit.paint = !edit.sel[edit.hover]; edit.sel[edit.hover] = edit.paint; sfx(600, 500, 0.04, 'triangle'); }
    else if (fireDown && edit.paint !== null && edit.sel[edit.hover] !== edit.paint) { edit.sel[edit.hover] = edit.paint; sfx(600, 500, 0.04, 'triangle'); }
  }
  if (!fireDown) edit.paint = null;
  edit.meshes.forEach((m, i) => m.material = i === edit.hover ? editMats.hov : edit.sel[i] ? editMats.sel : editMats.base);
}

/* =====================================================================
   COMBAT
   ===================================================================== */
function rayBox(o, dir, min, max) {
  let t0 = 0, t1 = Infinity;
  for (const a of ['x', 'y', 'z']) {
    if (Math.abs(dir[a]) < 1e-8) { if (o[a] < min[a] || o[a] > max[a]) return null; continue; }
    let a0 = (min[a] - o[a]) / dir[a], a1 = (max[a] - o[a]) / dir[a]; if (a0 > a1) [a0, a1] = [a1, a0];
    t0 = Math.max(t0, a0); t1 = Math.min(t1, a1); if (t0 > t1) return null;
  }
  return t0;
}
function startReload() {
  const w = WEAPONS[slot]; if (!w || reloadT > 0 || ammo[slot] >= w.mag) return;
  reloadT = w.reload; updateAmmo(); sfx(200, 300, 0.15, 'triangle');
}
function fireGun() {
  const w = WEAPONS[slot];
  if (ammo[slot] <= 0) { startReload(); return; }
  ammo[slot]--; updateAmmo();
  const moving = Math.hypot(P.vx, P.vz) > 1, spread = w.spread * (moving ? 1.7 : 1) * (aimingNow ? 0.4 : 1) * (Hcur === CROUCH_H ? 0.7 : 1);
  const muzzle = new THREE.Vector3(P.x, P.y + 1.3, P.z).addScaledVector(rightV, 0.35).add(new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).multiplyScalar(0.6));
  let total = 0; const ends = [];
  for (let p = 0; p < w.pellets; p++) {
    const dir = lookDir.clone().add(new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(spread)).normalize();
    const hit = getHit(220, 220, dir); let dist = hit.dist;
    if (versus && remote && !remote.dead) {
      const c = remote.g.position;
      const t = rayBox(camera.position, dir, { x: c.x - 0.4, y: c.y, z: c.z - 0.4 }, { x: c.x + 0.4, y: c.y + STAND_H, z: c.z + 0.4 });
      if (t !== null && t < dist) { dist = t; const hy = camera.position.y + dir.y * t - c.y; total += Math.round(w.dmg * (hy > 1.5 ? w.head : 1)); }
      else if (hit.piece) damagePiece(hit.piece, w.pieceDmg);
    } else if (hit.piece) damagePiece(hit.piece, w.pieceDmg);
    const end = camera.position.clone().addScaledVector(dir, dist); ends.push(end); tracer(muzzle, end);
  }
  if (total > 0) { net.send({ t: 'hit', dmg: total }); $('#hitm').style.opacity = 1; setTimeout(() => $('#hitm').style.opacity = 0, 120); sfx(900, 600, 0.06, 'triangle', 0.1); }
  sfx(slot === 'sg' ? 160 : 520, 80, slot === 'sg' ? 0.25 : 0.09, 'sawtooth', 0.07);
  net.send({ t: 'shot', a: muzzle.toArray(), b: ends.map(e => e.toArray()) });
  me.swing = 0.25; pitch += w.pellets > 1 ? 0.03 : 0.008;
  if (ammo[slot] <= 0) startReload();
}
function takeDamage(dmg) {
  if (P.dead || roundOver) return;
  if (P.sh > 0) { const a = Math.min(P.sh, dmg); P.sh -= a; dmg -= a; }
  P.hp -= dmg; $('#flash').style.opacity = 0.5; setTimeout(() => $('#flash').style.opacity = 0, 150); updateHud();
  if (P.hp <= 0) { P.dead = true; P.deadT = 3; oppScore++; net.send({ t: 'dead' }); toast('You were eliminated', 2500); cancelEdit(); updateHud(); checkWin(); }
}
function checkWin() {
  if (myScore >= WIN || oppScore >= WIN) {
    roundOver = true; $('#banner').textContent = myScore >= WIN ? 'VICTORY ROYALE!' : 'DEFEAT'; $('#banner').style.opacity = 1;
    setTimeout(newRound, 4500);
  }
}
function newRound() {
  if (!versus) return;
  clearAll(); buildArena(); myScore = oppScore = 0; roundOver = false; $('#banner').style.opacity = 0; respawn(); updateHud();
}

/* =====================================================================
   VERSUS + NETWORK
   ===================================================================== */
function buildArena() {
  const P_ = (d, m = FULL) => placePiece({ m, mat: 2, ...d }, true, true);
  for (let k = 0; k < 2; k++) for (let t = -2; t < 2; t++) {
    P_({ kind: 'wall', orient: 'x', i: t, k, j: -2 }); P_({ kind: 'wall', orient: 'x', i: t, k, j: 2 });
    P_({ kind: 'wall', orient: 'z', i: -2, k, j: t }); P_({ kind: 'wall', orient: 'z', i: 2, k, j: t });
  }
  const door = FULL & ~(1 << 1) & ~(1 << 4);
  // host spawn box (tile -2,-2) and guest spawn box (tile 1,1), each with a door cut by edit
  P_({ kind: 'wall', orient: 'x', i: -2, k: 0, j: -1, mat: 0 }); P_({ kind: 'wall', orient: 'z', i: -1, k: 0, j: -2, mat: 0 }, door);
  P_({ kind: 'floor', i: -2, k: 1, j: -2, mat: 0 });
  P_({ kind: 'wall', orient: 'x', i: 1, k: 0, j: 1, mat: 0 }); P_({ kind: 'wall', orient: 'z', i: 1, k: 0, j: 1, mat: 0 }, door);
  P_({ kind: 'floor', i: 1, k: 1, j: 1, mat: 0 });
}
function respawn() {
  if (versus) { const s = isHost ? -7.5 : 7.5; P.x = s; P.z = s; yaw = isHost ? -3 * Math.PI / 4 : Math.PI / 4; }
  else { P.x = 0; P.z = 10; yaw = 0; }
  P.y = 0; P.vx = P.vz = P.vy = 0; P.hp = 100; P.sh = 100; P.dead = false; pitch = -0.15; Hcur = STAND_H;
  ammo.ar = WEAPONS.ar.mag; ammo.sg = WEAPONS.sg.mag; reloadT = 0; updateHud(); updateAmmo();
}
function updateHud() {
  $('#vs').style.display = versus ? 'block' : 'none';
  $('#hpFill').style.width = Math.max(0, P.hp) + '%'; $('#hpText').textContent = Math.max(0, Math.ceil(P.hp));
  $('#shFill').style.width = Math.max(0, P.sh) + '%'; $('#shText').textContent = Math.max(0, Math.ceil(P.sh));
  $('#score').textContent = `YOU ${myScore}  –  ${oppScore} OPP`;
}
const net = {
  peer: null, conn: null,
  send(o) { if (this.conn && this.conn.open) this.conn.send(o); },
  close() { try { this.conn?.close(); this.peer?.destroy(); } catch (e) {} this.conn = this.peer = null; }
};
const status = h => $('#status').innerHTML = h;
function genCode() { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; return Array.from({ length: 5 }, () => a[Math.floor(Math.random() * a.length)]).join(''); }
function host() {
  if (typeof Peer === 'undefined') return status('Multiplayer library failed to load (check your connection).');
  leaveMatch(); const code = genCode();
  const peer = net.peer = new Peer('buildbox-' + code);
  peer.on('open', () => status(`Room code: <span class="code">${code}</span> – send it to your friend and wait…`));
  peer.on('error', e => { if (e.type === 'unavailable-id') host(); else status('Network error: ' + e.type); });
  peer.on('connection', c => { if (net.conn) { c.close(); return; } attach(c, true); });
}
function join(code) {
  if (typeof Peer === 'undefined') return status('Multiplayer library failed to load (check your connection).');
  code = code.trim().toUpperCase(); if (!code) return status('Enter a room code first.');
  leaveMatch(); status('Connecting…');
  const peer = net.peer = new Peer();
  peer.on('open', () => attach(peer.connect('buildbox-' + code, { reliable: true }), false));
  peer.on('error', e => status(e.type === 'peer-unavailable' ? 'No room with that code.' : 'Network error: ' + e.type));
}
function attach(c, asHost) {
  net.conn = c;
  const go = () => startVersus(asHost);
  c.open ? go() : c.on('open', go);
  c.on('data', onData);
  c.on('close', () => { if (versus && net.conn === c) { toast('Opponent left the match', 3500); leaveMatch(); status('Opponent left.'); } });
}
function startVersus(asHost) {
  saveNow(); versus = true; isHost = asHost; clearAll(); buildArena(); myScore = oppScore = 0; roundOver = false;
  remote = makeChar({ shirt: 0xd9553a, pants: 0x4a3a30, hair: 0x1c1c22, pack: 0x444b55 }); remote.dead = false; remote.target = new THREE.Vector3(); remote.yaw = 0; scene.add(remote.g);
  respawn(); setSlot('ar'); setLocked(false); if (document.pointerLockElement) document.exitPointerLock();
  $('#playBtn').textContent = 'FIGHT!'; $('#leaveBtn').style.display = 'inline-block';
  status('Connected! First to 5 eliminations wins. Press FIGHT!');
}
function leaveMatch() {
  const was = versus; net.close();
  if (was) {
    versus = false; if (remote) { scene.remove(remote.g); remote = null; }
    clearAll(); loadSolo(); respawn(); setSlot('pickaxe'); $('#banner').style.opacity = 0; roundOver = false;
  }
  $('#playBtn').textContent = 'PLAY SOLO'; $('#leaveBtn').style.display = 'none'; updateHud();
}
function onData(m) {
  if (!versus || !remote) return;
  switch (m.t) {
    case 's': remote.target.set(...m.p); remote.yaw = m.yaw; remote.dead = m.dead; remote.crouch = m.cr; if (m.item !== remote.item) setHeld(remote, m.item); break;
    case 'p': placePiece(m.d, true); break;
    case 'x': removePiece(m.key, true); break;
    case 'd': { const p = pieces.get(m.key); if (p) damagePiece(p, 0, true, m.hp); break; }
    case 'e': { const p = pieces.get(m.key); if (p) applyMask(p, m.m, true); break; }
    case 'swing': remote.swing = 1; break;
    case 'shot': { const a = new THREE.Vector3(...m.a); m.b.forEach(b => tracer(a, new THREE.Vector3(...b))); sfx(400, 90, 0.1, 'sawtooth', 0.03); break; }
    case 'hit': takeDamage(m.dmg); break;
    case 'dead': myScore++; toast('Eliminated opponent!', 2000); updateHud(); checkWin(); break;
  }
}
$('#hostBtn').addEventListener('click', host);
$('#joinBtn').addEventListener('click', () => join($('#joinCode').value));
$('#joinCode').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') join($('#joinCode').value); });
$('#leaveBtn').addEventListener('click', () => { leaveMatch(); status('Left the match.'); });
$('#clearBtn').addEventListener('click', () => { if (versus) return status('Not available during a match.'); clearAll(); saveNow(); status('Cleared.'); });

/* =====================================================================
   SETTINGS UI
   ===================================================================== */
function setBind(action, code) {
  for (const a in binds) if (a !== action && binds[a] === code) binds[a] = binds[action];
  binds[action] = code; saveBinds(); buildKeysUI(); renderHotbar(); quickHelp();
}
function endListen() { listening = null; buildKeysUI(); }
function buildKeysUI() {
  const el = $('#tabKeys'); let html = '', grp = '';
  for (const [a, label, g] of ACTIONS) {
    if (g !== grp) { grp = g; html += `<div class="grp">${g}</div>`; }
    const on = listening && listening.action === a;
    html += `<div class="krow"><span>${label}</span><button class="kb${on ? ' listening' : ''}" data-a="${a}">${on ? 'Press a key…' : keyLabel(binds[a])}</button></div>`;
  }
  el.innerHTML = html;
  el.querySelectorAll('.kb').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); if (listening) { endListen(); return; } listening = { action: b.dataset.a }; buildKeysUI(); }));
}
function buildGameUI() {
  const el = $('#tabGame');
  el.innerHTML = `
    <div class="opt"><span>Mouse sensitivity <b id="sensV">${settings.sens.toFixed(2)}</b></span><input type="range" id="sens" min="0.2" max="3" step="0.05" value="${settings.sens}"></div>
    <div class="opt"><span>Field of view <b id="fovV">${settings.fov}</b></span><input type="range" id="fov" min="60" max="110" step="1" value="${settings.fov}"></div>
    <div class="opt"><span>Graphics quality</span><select id="qual"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High (bloom + shadows)</option></select></div>
    <div class="opt"><span>Invert Y axis</span><input type="checkbox" id="invY" ${settings.invertY ? 'checked' : ''}></div>
    <div class="opt"><span>Auto-sprint</span><input type="checkbox" id="autoS" ${settings.autoSprint ? 'checked' : ''}></div>`;
  $('#qual').value = settings.quality;
  $('#sens').oninput = e => { settings.sens = +e.target.value; $('#sensV').textContent = settings.sens.toFixed(2); saveSettings(); };
  $('#fov').oninput = e => { settings.fov = +e.target.value; $('#fovV').textContent = settings.fov; saveSettings(); };
  $('#qual').onchange = e => { settings.quality = e.target.value; saveSettings(); applyQuality(); };
  $('#invY').onchange = e => { settings.invertY = e.target.checked; saveSettings(); };
  $('#autoS').onchange = e => { settings.autoSprint = e.target.checked; saveSettings(); };
}
document.querySelectorAll('#settings .tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('#settings .tab').forEach(x => x.classList.toggle('on', x === t));
  $('#tabKeys').style.display = t.dataset.t === 'keys' ? 'block' : 'none'; $('#tabGame').style.display = t.dataset.t === 'game' ? 'block' : 'none';
}));
$('#settingsBtn').addEventListener('click', () => { buildKeysUI(); buildGameUI(); $('#settings').classList.add('open'); });
$('#closeSettings').addEventListener('click', () => { listening = null; $('#settings').classList.remove('open'); });
$('#resetKeys').addEventListener('click', () => { Object.assign(binds, defaultBinds()); saveBinds(); buildKeysUI(); renderHotbar(); quickHelp(); });
function quickHelp() {
  $('#quick').innerHTML = `<kbd>${keyLabel(binds.forward)}</kbd><kbd>${keyLabel(binds.left)}</kbd><kbd>${keyLabel(binds.back)}</kbd><kbd>${keyLabel(binds.right)}</kbd> move · <kbd>${keyLabel(binds.build)}</kbd> build mode · `
    + `<kbd>${keyLabel(binds.wall)}</kbd> wall <kbd>${keyLabel(binds.floor)}</kbd> floor <kbd>${keyLabel(binds.stairs)}</kbd> ramp <kbd>${keyLabel(binds.roof)}</kbd> cone · <kbd>${keyLabel(binds.edit)}</kbd> edit · `
    + `<kbd>${keyLabel(binds.slot1)}</kbd><kbd>${keyLabel(binds.slot2)}</kbd><kbd>${keyLabel(binds.slot3)}</kbd> weapons`;
}

/* =====================================================================
   MAIN LOOP
   ===================================================================== */
let last = performance.now(), sendT = 0, fpsT = 0, fpsN = 0, fps = 60;
const tmp = new THREE.Vector3();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05); last = now;
  fpsT += dt; fpsN++; if (fpsT > 0.5) { fps = Math.round(fpsN / fpsT); fpsT = fpsN = 0; }

  aimingNow = locked && !P.dead && mode === 'combat' && !!WEAPONS[slot] && isDown('aim');
  const speed = updatePlayer(dt);
  if (P.dead) { P.deadT -= dt; if (P.deadT <= 0 && !roundOver) respawn(); }
  if (reloadT > 0) { reloadT -= dt; if (reloadT <= 0) { reloadT = 0; ammo[slot] = WEAPONS[slot]?.mag ?? 0; updateAmmo(); } }

  // camera
  camDistT = aimingNow ? 1.3 : Hcur === CROUCH_H ? 2.2 : 2.5; camDist += (camDistT - camDist) * Math.min(1, dt * 12);
  const fovT = aimingNow ? 58 : settings.fov + (P.sprinting ? 6 : 0);
  if (Math.abs(camera.fov - fovT) > 0.05) { camera.fov += (fovT - camera.fov) * Math.min(1, dt * 10); camera.updateProjectionMatrix(); }
  lookDir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  rightV.set(Math.cos(yaw), 0, -Math.sin(yaw));
  const head = new THREE.Vector3(P.x, P.y + (Hcur === CROUCH_H ? 1.1 : 1.55), P.z);
  const want = head.clone().addScaledVector(lookDir, -camDist).addScaledVector(rightV, aimingNow ? 0.4 : 0.55);
  const toCam = want.clone().sub(head), dl = toCam.length(); toCam.normalize();
  raycaster.set(head, toCam); raycaster.far = dl;
  const ch = raycaster.intersectObjects(meshList, false);
  const use = ch.length ? Math.max(0.5, ch[0].distance - 0.3) : dl;
  camera.position.copy(head).addScaledVector(toCam, use); camera.position.y = Math.max(camera.position.y, 0.3);
  camera.rotation.set(pitch, yaw, 0);
  $('#crosshair').classList.toggle('ads', aimingNow);

  // character
  const moving = Math.hypot(P.vx, P.vz) > 0.5;
  let target = yaw;
  if (mode === 'combat' && slot === 'pickaxe' && moving && !isDown('fire')) target = Math.atan2(-P.vx, -P.vz);
  { let df = target - charYaw; df = Math.atan2(Math.sin(df), Math.cos(df)); charYaw += df * Math.min(1, dt * 12); }
  me.crouch = Hcur === CROUCH_H;
  me.g.position.set(P.x, P.y, P.z); me.g.rotation.y = charYaw; me.g.visible = !P.dead;
  animChar(me, speed, dt);

  // remote
  if (remote) {
    tmp.copy(remote.target).sub(remote.g.position); const rs = tmp.length() / Math.max(dt, 0.001) * 0.2;
    remote.g.position.lerp(remote.target, Math.min(1, dt * 14));
    let df = remote.yaw - remote.g.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df)); remote.g.rotation.y += df * Math.min(1, dt * 14);
    remote.g.visible = !remote.dead; animChar(remote, Math.min(rs, 11), dt);
  }

  // actions
  act -= dt; updateGhost(); updateEdit();
  if (locked && !P.dead && !roundOver && !edit) {
    const fireDown = isDown('fire'), want = fireDown || firePress;
    if (mode === 'build') {
      if (want && act <= 0 && plan && placePiece(plan)) { act = 0.07; gatherNear(); unstick(); }
    } else if (slot === 'pickaxe') {
      if (want && act <= 0) {
        me.swing = 1; net.send({ t: 'swing' }); act = 0.4; sfx(300, 200, 0.08, 'triangle', 0.04);
        const h = getHit(camDist + 3.4); if (h.piece && !h.air) damagePiece(h.piece, 50);
      }
    } else {
      const w = WEAPONS[slot];
      if (reloadT <= 0 && act <= 0 && (w.auto ? want : firePress)) { fireGun(); act = w.rate; }
    }
  }
  firePress = false;

  for (let i = building.length - 1; i >= 0; i--) { const b = building[i]; b.t -= dt; if (b.t <= 0) { if (pieces.get(b.piece.key) === b.piece) setStage(b.piece); building.splice(i, 1); } }

  // fx
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.life -= dt;
    if (f.grav) { f.v.y -= 20 * dt; f.mesh.position.addScaledVector(f.v, dt); f.mesh.rotation.x += dt * 6; }
    f.mesh.material.opacity = clamp(f.life * 3, 0, 1);
    if (f.life <= 0) { scene.remove(f.mesh); f.mesh.material.dispose(); fx.splice(i, 1); }
  }

  // net state
  sendT -= dt;
  if (versus && sendT <= 0) { sendT = 0.05; net.send({ t: 's', p: [P.x, P.y, P.z], yaw: charYaw, item: heldItem(), dead: P.dead, cr: me.crouch }); }

  // world follow
  ground.position.x = Math.round(P.x / 26.6666) * 26.6666; ground.position.z = Math.round(P.z / 26.6666) * 26.6666;
  sky.position.copy(camera.position);
  sun.position.set(P.x + SUN_DIR.x * 70, SUN_DIR.y * 70, P.z + SUN_DIR.z * 70); sun.target.position.set(P.x, 0, P.z);
  $('#info').textContent = `${pieces.size} pieces · ${fps} fps`;
  if (useComposer && composer) composer.render(); else renderer.render(scene, camera);
}

/* =====================================================================
   BOOT
   ===================================================================== */
applyQuality(); setMat(0); loadSolo(); respawn(); syncHeld(); quickHelp(); updateHud();
requestAnimationFrame(frame);

