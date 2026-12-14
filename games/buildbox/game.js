import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const CELL = 4, R = 0.35, H = 1.8, E = 0.001;
const $ = s => document.querySelector(s);
const rnd = (a, b) => a + Math.random() * (b - a);

/* ---------- renderer / scene ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbfe0f5, 90, 280);
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 600);
camera.rotation.order = 'YXZ';

const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'varying vec3 vP;void main(){float h=normalize(vP).y;vec3 top=vec3(.25,.55,.95),hor=vec3(.75,.88,.98);gl_FragColor=vec4(mix(hor,top,pow(clamp(h,0.,1.),.5)),1.);}'
}));
sky.renderOrder = -1;
scene.add(sky);

scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x6b8f4e, 0.75));
const sun = new THREE.DirectionalLight(0xfff2d6, 1.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: 1, far: 150 });
sun.shadow.bias = -0.0004;
scene.add(sun, sun.target);

/* ---------- textures & materials ---------- */
function tex(draw, size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const woodTex = tex((g, s) => {
  g.fillStyle = '#b07d46'; g.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 32) {
    g.fillStyle = `hsl(30,${rnd(35, 45)}%,${rnd(40, 48)}%)`; g.fillRect(0, y, s, 32);
    g.fillStyle = 'rgba(60,30,10,.55)'; g.fillRect(0, y, s, 2);
    for (let i = 0; i < 10; i++) { g.fillStyle = 'rgba(70,40,15,.18)'; g.fillRect(rnd(0, s), y + rnd(3, 29), rnd(10, 50), 1); }
  }
});
const brickTex = tex((g, s) => {
  g.fillStyle = '#cdbfae'; g.fillRect(0, 0, s, s);
  for (let r = 0; r < 8; r++) for (let c = -1; c < 4; c++) {
    const x = c * 32 + (r % 2 ? 16 : 0);
    g.fillStyle = `hsl(10,${rnd(40, 55)}%,${rnd(36, 46)}%)`; g.fillRect(x + 1, r * 16 + 1, 30, 14);
  }
});
const metalTex = tex((g, s) => {
  g.fillStyle = '#8795a6'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, rnd(0, s), s, 1); }
  g.strokeStyle = '#5b6674'; g.lineWidth = 4; g.strokeRect(2, 2, s - 4, s - 4);
  g.fillStyle = '#4b5460';
  for (const [x, y] of [[12, 12], [s - 12, 12], [12, s - 12], [s - 12, s - 12]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
});
const MAT_TEX = [woodTex, brickTex, metalTex];
const mats = MAT_TEX.map(t => new THREE.MeshStandardMaterial({ map: t, roughness: 0.85 }));
const ghostOK = new THREE.MeshBasicMaterial({ color: 0x55ccff, transparent: true, opacity: 0.45, depthWrite: false });
const ghostBad = new THREE.MeshBasicMaterial({ color: 0xff4455, transparent: true, opacity: 0.45, depthWrite: false });
document.querySelectorAll('.mat').forEach((el, i) => el.style.backgroundImage = `url(${MAT_TEX[i].image.toDataURL()})`);

/* ---------- ground & decor ---------- */
const groundTex = tex((g, s) => {
  g.fillStyle = '#5fa046'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 900; i++) { g.fillStyle = `hsla(${rnd(90, 110)},45%,${rnd(30, 48)}%,.35)`; g.fillRect(rnd(0, s), rnd(0, s), 2, 2); }
  g.strokeStyle = 'rgba(0,0,0,.14)'; g.lineWidth = 2;
  g.strokeRect(0, 0, s / 2, s / 2); g.strokeRect(s / 2, 0, s / 2, s / 2); g.strokeRect(0, s / 2, s / 2, s / 2); g.strokeRect(s / 2, s / 2, s / 2, s / 2);
}, 256);
groundTex.repeat.set(150, 150);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true;
scene.add(ground);

(function trees() {
  let s = 12345; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const trunkG = new THREE.CylinderGeometry(0.35, 0.5, 4, 6), leafG = new THREE.ConeGeometry(2.6, 5, 7);
  const trunkM = new THREE.MeshStandardMaterial({ color: 0x6b4a2b }), leafM = new THREE.MeshStandardMaterial({ color: 0x2f7d3a, flatShading: true });
  for (let n = 0; n < 90; n++) {
    const a = r() * 6.283, d = 30 + r() * 150, sc = 0.8 + r() * 0.9;
    const t = new THREE.Group();
    const tr = new THREE.Mesh(trunkG, trunkM); tr.position.y = 2; const lf = new THREE.Mesh(leafG, leafM); lf.position.y = 6.2;
    tr.castShadow = lf.castShadow = true; t.add(tr, lf);
    t.scale.setScalar(sc); t.position.set(Math.cos(a) * d, 0, Math.sin(a) * d); scene.add(t);
  }
})();

/* ---------- build pieces ---------- */
function boxGeo(x0, y0, z0, x1, y1, z1) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const uv = g.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
    const i = f * 4 + v; uv.setXY(i, uv.getX(i) * dims[f][0] / 2, uv.getY(i) * dims[f][1] / 2);
  }
  return g;
}
function localBoxes(kind, v) {
  const B = [];
  if (kind === 'floor') B.push([0, -0.3, 0, 4, 0, 4]);
  else if (kind === 'wall') B.push(v === 'x' ? [0, 0, -0.15, 4, 3.99, 0.15] : [-0.15, 0, 0, 0.15, 3.99, 4]);
  else if (kind === 'stairs') {
    for (let s = 0; s < 8; s++) {
      const a0 = s * 0.5, a1 = a0 + 0.5, h = (s + 1) * 0.5;
      B.push([[0, 0, a0, 4, h, a1], [a0, 0, 0, a1, h, 4], [0, 0, 4 - a1, 4, h, 4 - a0], [4 - a1, 0, 0, 4 - a0, h, 4]][v]);
    }
  } else if (kind === 'roof') {
    for (let l = 0; l < 8; l++) { const i = l * 0.25; B.push([i, l * 0.25, i, 4 - i, l * 0.25 + 0.25, 4 - i]); }
  }
  return B;
}
const geoCache = new Map();
function getGeo(kind, v) {
  const k = kind + '|' + v;
  if (!geoCache.has(k)) {
    const boxes = localBoxes(kind, v);
    geoCache.set(k, { boxes, geo: mergeGeometries(boxes.map(b => boxGeo(...b))) });
  }
  return geoCache.get(k);
}
const pieces = new Map(), meshList = [], cellIndex = new Map();
const keyOf = d => d.kind === 'wall' ? `w${d.orient},${d.i},${d.k},${d.j}` : d.kind === 'floor' ? `f,${d.i},${d.k},${d.j}` : `t,${d.i},${d.k},${d.j}`;
const variant = d => d.kind === 'wall' ? d.orient : d.rot || 0;
const cellKey = (x, z) => x + ',' + z;

function placePiece(d, remoteOrigin = false) {
  const key = keyOf(d);
  if (pieces.has(key)) return false;
  const { geo, boxes } = getGeo(d.kind, variant(d));
  const ox = d.i * CELL, oy = d.k * CELL, oz = d.j * CELL;
  const mesh = new THREE.Mesh(geo, mats[d.mat]);
  mesh.position.set(ox, oy, oz); mesh.castShadow = mesh.receiveShadow = true; mesh.userData.key = key;
  scene.add(mesh); mesh.updateMatrixWorld(true);
  const wb = boxes.map(b => [b[0] + ox, b[1] + oy, b[2] + oz, b[3] + ox, b[4] + oy, b[5] + oz]);
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  wb.forEach(b => { minx = Math.min(minx, b[0]); maxx = Math.max(maxx, b[3]); minz = Math.min(minz, b[2]); maxz = Math.max(maxz, b[5]); });
  const cells = [];
  for (let cx = Math.floor(minx / CELL); cx <= Math.floor((maxx - 1e-4) / CELL); cx++)
    for (let cz = Math.floor(minz / CELL); cz <= Math.floor((maxz - 1e-4) / CELL); cz++) cells.push(cellKey(cx, cz));
  const piece = { d: { ...d }, key, mesh, boxes: wb, cells };
  cells.forEach(c => { if (!cellIndex.has(c)) cellIndex.set(c, new Set()); cellIndex.get(c).add(piece); });
  pieces.set(key, piece); meshList.push(mesh);
  if (!remoteOrigin) { net.send({ t: 'p', d }); sfx(220, 110, 0.08, 'square'); scheduleSave(); }
  return true;
}
function removePiece(key, remoteOrigin = false) {
  const p = pieces.get(key); if (!p) return;
  scene.remove(p.mesh); meshList.splice(meshList.indexOf(p.mesh), 1);
  p.cells.forEach(c => cellIndex.get(c)?.delete(p));
  pieces.delete(key);
  debris(p.mesh.position.clone().add(new THREE.Vector3(2, 2, 2)), p.d.mat);
  sfx(130, 40, 0.18, 'sawtooth');
  if (!remoteOrigin) { net.send({ t: 'x', key }); scheduleSave(); }
}
function clearAll() { pieces.forEach(p => scene.remove(p.mesh)); pieces.clear(); meshList.length = 0; cellIndex.clear(); }

/* ---------- persistence (solo only) ---------- */
let saveT = 0;
function scheduleSave() { if (versus) return; clearTimeout(saveT); saveT = setTimeout(saveNow, 400); }
function saveNow() { if (versus) return; try { localStorage.setItem('buildbox-v1', JSON.stringify([...pieces.values()].map(p => p.d))); } catch (e) {} }
function loadSolo() { try { (JSON.parse(localStorage.getItem('buildbox-v1')) || []).forEach(d => placePiece(d, true)); } catch (e) {} }

/* ---------- audio / fx ---------- */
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
const debrisG = new THREE.BoxGeometry(0.25, 0.25, 0.25);
const MAT_COL = [0xb07d46, 0xb0513c, 0x8795a6];
function debris(pos, m) {
  for (let i = 0; i < 10; i++) {
    const mesh = new THREE.Mesh(debrisG, new THREE.MeshStandardMaterial({ color: MAT_COL[m], transparent: true }));
    mesh.position.copy(pos).add(new THREE.Vector3(rnd(-1.5, 1.5), rnd(-1, 1), rnd(-1.5, 1.5)));
    scene.add(mesh); fx.push({ mesh, v: new THREE.Vector3(rnd(-4, 4), rnd(2, 7), rnd(-4, 4)), life: 0.7, grav: true });
  }
}
const tracerG = new THREE.BoxGeometry(0.05, 0.05, 1);
function tracer(a, b) {
  const m = new THREE.Mesh(tracerG, new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true }));
  const len = a.distanceTo(b); m.scale.z = len; m.position.copy(a).lerp(b, 0.5); m.lookAt(b); scene.add(m);
  fx.push({ mesh: m, v: new THREE.Vector3(), life: 0.1, grav: false });
}

/* ---------- characters ---------- */
function makeChar(shirt, pants) {
  const g = new THREE.Group(), m = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 });
  const box = (w, h, d, mat, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); b.position.set(x, y, z); b.castShadow = true; return b; };
  const skin = m(0xf2c9a0), sh = m(shirt), pa = m(pants), dark = m(0x222222);
  const head = box(.46, .46, .46, skin, 0, 1.73, 0);
  head.add(box(.08, .08, .02, dark, -.1, .04, -.235), box(.08, .08, .02, dark, .1, .04, -.235));
  g.add(box(.7, .7, .4, sh, 0, 1.15, 0), head, box(.5, .14, .5, m(0x3a2a1a), 0, 1.97, 0));
  const pivot = (x, y, mat, w, h, d, oy) => { const p = new THREE.Group(); p.position.set(x, y, 0); p.add(box(w, h, d, mat, 0, oy, 0)); g.add(p); return p; };
  const legL = pivot(-.17, .8, pa, .3, .8, .3, -.4), legR = pivot(.17, .8, pa, .3, .8, .3, -.4);
  const armL = pivot(-.5, 1.45, sh, .25, .7, .25, -.3), armR = pivot(.5, 1.45, sh, .25, .7, .25, -.3);
  const tool = new THREE.Group(); tool.position.set(0, -.6, -.05); tool.rotation.x = 1.3;
  tool.add(box(.06, .9, .06, m(0x8a5a2b), 0, .1, 0), box(.5, .09, .09, m(0xcfd8e3), 0, .55, 0));
  armR.add(tool);
  const gun = new THREE.Group(); gun.position.set(.4, 1.2, -.45);
  gun.add(box(.1, .14, .55, dark, 0, 0, -.1), box(.08, .18, .1, dark, 0, -.14, .08), box(.06, .06, .2, m(0x777777), 0, .02, -.45));
  g.add(gun);
  const ch = { g, legL, legR, armL, armR, tool, gun, phase: 0, swing: 0, armBase: 0, mode: 'pickaxe' };
  setHeld(ch, 'pickaxe');
  return ch;
}
function setHeld(ch, mode) {
  ch.mode = mode; ch.tool.visible = mode === 'pickaxe'; ch.gun.visible = mode === 'gun';
  ch.armBase = mode === 'pickaxe' ? -0.5 : mode === 'gun' ? -1.45 : 0;
}
function animChar(ch, speed, dt) {
  ch.phase += speed * dt * 1.3; ch.swing = Math.max(0, ch.swing - dt * 4);
  const s = Math.sin(ch.phase) * Math.min(speed / 7, 1) * 0.9;
  ch.legL.rotation.x = s; ch.legR.rotation.x = -s;
  ch.armR.rotation.x = ch.armBase - Math.sin(ch.swing * Math.PI) * 1.3 + (ch.mode === 'gun' ? 0 : -s * 0.6);
  ch.armL.rotation.x = ch.mode === 'gun' ? -1.2 : s;
}
const me = makeChar(0x2a9d8f, 0x264653); scene.add(me.g);
let remote = null;

/* ---------- input / state ---------- */
const keys = {}, mouse = { l: false, r: false };
let locked = false, fallbackLock = false, yaw = 0, pitch = -0.15, mode = 'pickaxe', matIdx = 0;
const P = { x: 0, y: 0, z: 8, vx: 0, vz: 0, vy: 0, ground: true, hp: 100, dead: false, deadT: 0 };
let charYaw = 0, camDist = 4.2, act = 0, roundOver = false;
const lookDir = new THREE.Vector3(), rightV = new THREE.Vector3();
let versus = false, isHost = false, myScore = 0, oppScore = 0;
const WIN = 5;

function setMode(m) {
  if (m === 'gun' && !versus) return;
  mode = m; setHeld(me, m);
  document.querySelectorAll('.slot').forEach(s => s.classList.toggle('sel', s.dataset.mode === m));
  ghost.visible = !['pickaxe', 'gun'].includes(m);
}
function setMat(i) { matIdx = i; document.querySelectorAll('.mat').forEach((e, n) => e.classList.toggle('sel', n === i)); }
document.querySelectorAll('.slot').forEach(s => s.addEventListener('click', e => { e.stopPropagation(); setMode(s.dataset.mode); }));
document.querySelectorAll('.mat').forEach((e, n) => e.addEventListener('click', () => setMat(n)));
const MODE_KEYS = { KeyE: 'pickaxe', KeyQ: 'wall', KeyF: 'floor', KeyC: 'stairs', KeyV: 'roof', KeyZ: 'gun' };

addEventListener('keydown', e => {
  keys[e.code] = true;
  if (!locked) return;
  if (['Space', 'Tab'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (MODE_KEYS[e.code]) { const m = MODE_KEYS[e.code]; setMode(m === mode && m !== 'pickaxe' ? 'pickaxe' : m); }
  if (e.code === 'Digit1') setMat(0);
  if (e.code === 'Digit2') setMat(1);
  if (e.code === 'Digit3') setMat(2);
  if (e.code === 'KeyR' && !versus) respawn();
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.l = mouse.r = false; });
addEventListener('mousemove', e => {
  if (!locked) return;
  yaw -= e.movementX * 0.0022; pitch = Math.max(-1.3, Math.min(1.3, pitch - e.movementY * 0.0022));
});
addEventListener('mousedown', e => { if (!locked) return; if (e.button === 0) mouse.l = mouse.lq = true; if (e.button === 2) mouse.r = mouse.rq = true; });
addEventListener('mouseup', e => { if (e.button === 0) mouse.l = false; if (e.button === 2) mouse.r = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const overlay = $('#overlay');
function setLocked(v) { locked = v; overlay.classList.toggle('hidden', v); if (!v) { mouse.l = mouse.r = false; } }
document.addEventListener('pointerlockchange', () => { if (!fallbackLock) setLocked(document.pointerLockElement === canvas); });
document.addEventListener('pointerlockerror', () => { fallbackLock = true; setLocked(true); toast('Pointer lock unavailable – using plain mouse look (Esc for menu)'); });
$('#playBtn').addEventListener('click', () => { fallbackLock = false; canvas.requestPointerLock?.(); });
addEventListener('keydown', e => { if (e.code === 'Escape' && fallbackLock) { setLocked(false); fallbackLock = false; } });

let toastT = 0;
function toast(msg, ms = 2200) { const t = $('#toast'); t.textContent = msg; t.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => t.style.opacity = 0, ms); }

/* ---------- physics ---------- */
let near = [];
function gatherNear() {
  const s = new Set();
  for (let cx = Math.floor((P.x - 1) / CELL); cx <= Math.floor((P.x + 1) / CELL); cx++)
    for (let cz = Math.floor((P.z - 1) / CELL); cz <= Math.floor((P.z + 1) / CELL); cz++) cellIndex.get(cellKey(cx, cz))?.forEach(p => s.add(p));
  near = []; s.forEach(p => near.push(...p.boxes));
}
function collides(x, y, z) {
  for (const b of near) if (x + R > b[0] + E && x - R < b[3] - E && y + H > b[1] + E && y < b[4] - E && z + R > b[2] + E && z - R < b[5] - E) return true;
  return false;
}
function unstick() { for (let n = 0; n < 60 && collides(P.x, P.y, P.z); n++) P.y += 0.1; }
function moveAxis(dx, dz) {
  const nx = P.x + dx, nz = P.z + dz;
  if (!collides(nx, P.y, nz)) { P.x = nx; P.z = nz; return; }
  if (P.ground) for (let l = 0.1; l <= 0.6; l += 0.1) if (!collides(nx, P.y + l, nz)) { P.x = nx; P.z = nz; P.y += l; return; }
  if (dx) P.vx = 0;
  if (dz) P.vz = 0;
}
function updatePlayer(dt) {
  gatherNear(); unstick();
  let wx = 0, wz = 0;
  if (locked && !P.dead) {
    const f = [-Math.sin(yaw), -Math.cos(yaw)], r = [Math.cos(yaw), -Math.sin(yaw)];
    const mz = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), mx = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    wx = f[0] * mz + r[0] * mx; wz = f[1] * mz + r[1] * mx;
    const l = Math.hypot(wx, wz); if (l > 0) { const sp = keys.ShiftLeft || keys.ShiftRight ? 11 : 7; wx = wx / l * sp; wz = wz / l * sp; }
    if (keys.Space && P.ground) { P.vy = 9.5; P.ground = false; }
  }
  const k = Math.min(1, dt * (P.ground ? 14 : 4));
  P.vx += (wx - P.vx) * k; P.vz += (wz - P.vz) * k;
  moveAxis(P.vx * dt, 0); moveAxis(0, P.vz * dt);
  P.vy = Math.max(P.vy - 28 * dt, -45);
  const ny = P.y + P.vy * dt; P.ground = false;
  const ov = b => P.x + R > b[0] + E && P.x - R < b[3] - E && P.z + R > b[2] + E && P.z - R < b[5] - E;
  if (P.vy <= 0) {
    let land = -Infinity;
    for (const b of near) if (ov(b) && b[4] <= P.y + 0.05 && b[4] > ny) land = Math.max(land, b[4]);
    if (ny < 0) land = Math.max(land, 0);
    if (land > -Infinity && land >= ny) { P.y = land; P.vy = 0; P.ground = true; } else P.y = ny;
  } else {
    let cap = Infinity;
    for (const b of near) if (ov(b) && b[1] >= P.y + H - 0.05 && b[1] < ny + H) cap = Math.min(cap, b[1] - H);
    if (cap < Infinity) { P.y = cap; P.vy = 0; } else P.y = ny;
  }
  if (P.y < -40) respawn();
  return Math.hypot(P.vx, P.vz);
}

/* ---------- targeting / building ---------- */
const raycaster = new THREE.Raycaster();
function getHit(range, airDist) {
  raycaster.set(camera.position, lookDir); raycaster.far = range;
  const hits = raycaster.intersectObjects(meshList, false);
  let best = null;
  if (hits.length) { const h = hits[0]; best = { point: h.point.clone(), normal: h.face.normal.clone(), dist: h.distance, piece: pieces.get(h.object.userData.key) }; }
  if (lookDir.y < -1e-4) {
    const t = -(camera.position.y + 0.02) / lookDir.y;
    if (t > 0 && t <= range && (!best || t < best.dist)) best = { point: camera.position.clone().addScaledVector(lookDir, t), normal: new THREE.Vector3(0, 1, 0), dist: t, piece: null };
  }
  if (!best) { const d = airDist ?? camDist + 9; best = { point: camera.position.clone().addScaledVector(lookDir, d), normal: new THREE.Vector3(0, 1, 0), dist: d, piece: null, air: true }; }
  return best;
}
const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // [dx, dz] per rotation: 0:+z 1:+x 2:-z 3:-x
function facing() {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  return Math.abs(fz) >= Math.abs(fx) ? (fz > 0 ? 0 : 2) : (fx > 0 ? 1 : 3);
}
function planPlacement(kind, hit) {
  const T = hit.point, n = hit.normal, fc = facing();
  const d = { kind, i: 0, k: 0, j: 0, rot: fc, orient: 'x', mat: matIdx };
  if (kind === 'wall') {
    d.k = Math.floor(T.y / CELL + 0.02);
    const i = Math.floor(T.x / CELL), j = Math.floor(T.z / CELL), u = T.x - i * CELL, v = T.z - j * CELL;
    const o = [[v, 'x', i, j], [CELL - v, 'x', i, j + 1], [u, 'z', i, j], [CELL - u, 'z', i + 1, j]].sort((a, b) => a[0] - b[0])[0];
    d.orient = o[1]; d.i = o[2]; d.j = o[3];
    for (let t = 0; t < 8 && pieces.has(keyOf(d)); t++) d.k++;
  } else {
    let px = T.x, pz = T.z;
    if (Math.abs(n.y) < 0.5) { px += n.x * 2; pz += n.z * 2; }
    d.i = Math.floor(px / CELL); d.j = Math.floor(pz / CELL);
    d.k = kind === 'floor' ? Math.round(T.y / CELL) : Math.floor(T.y / CELL + 0.02);
    const hp = hit.piece?.d;
    if (kind === 'stairs' && hp && hp.kind === 'stairs' && n.y > 0.5) {
      d.i = hp.i + DIRS[hp.rot][0]; d.j = hp.j + DIRS[hp.rot][1]; d.k = hp.k + 1; d.rot = hp.rot;
    }
    for (let t = 0; t < 3 && pieces.has(keyOf(d)); t++) { d.i += DIRS[fc][0]; d.j += DIRS[fc][1]; }
  }
  return d;
}
const ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), ghostOK);
ghost.visible = false; ghost.renderOrder = 5; scene.add(ghost);
let plan = null;
function updateGhost() {
  plan = null;
  if (!locked || P.dead || ['pickaxe', 'gun'].includes(mode)) { ghost.visible = false; return; }
  plan = planPlacement(mode, getHit(camDist + 14));
  ghost.geometry = getGeo(plan.kind, variant(plan)).geo;
  ghost.position.set(plan.i * CELL, plan.k * CELL, plan.j * CELL);
  ghost.material = pieces.has(keyOf(plan)) ? ghostBad : ghostOK; ghost.visible = true;
}

/* ---------- combat ---------- */
function rayBox(o, dir, min, max) {
  let t0 = 0, t1 = Infinity;
  for (const a of ['x', 'y', 'z']) {
    if (Math.abs(dir[a]) < 1e-8) { if (o[a] < min[a] || o[a] > max[a]) return null; continue; }
    let a0 = (min[a] - o[a]) / dir[a], a1 = (max[a] - o[a]) / dir[a]; if (a0 > a1) [a0, a1] = [a1, a0];
    t0 = Math.max(t0, a0); t1 = Math.min(t1, a1); if (t0 > t1) return null;
  }
  return t0;
}
function fire() {
  const hit = getHit(150, 150);
  let dist = hit.dist;
  if (versus && remote && !remote.dead) {
    const c = remote.g.position;
    const t = rayBox(camera.position, lookDir, { x: c.x - 0.4, y: c.y, z: c.z - 0.4 }, { x: c.x + 0.4, y: c.y + H, z: c.z + 0.4 });
    if (t !== null && t < dist) {
      dist = t; const hy = camera.position.y + lookDir.y * t - c.y, head = hy > 1.45;
      net.send({ t: 'hit', dmg: head ? 35 : 20 });
      $('#hitm').style.opacity = 1; setTimeout(() => $('#hitm').style.opacity = 0, 120);
      sfx(900, 600, 0.06, 'triangle', 0.1);
    }
  }
  const end = camera.position.clone().addScaledVector(lookDir, dist);
  const muzzle = new THREE.Vector3(P.x, P.y + 1.3, P.z).addScaledVector(rightV, 0.4).add(new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).multiplyScalar(0.6));
  tracer(muzzle, end); sfx(500, 90, 0.1, 'sawtooth', 0.06);
  net.send({ t: 'shot', a: muzzle.toArray(), b: end.toArray() });
  me.swing = 0.3;
}
function takeDamage(dmg) {
  if (P.dead || roundOver) return;
  P.hp -= dmg; $('#flash').style.opacity = 0.5; setTimeout(() => $('#flash').style.opacity = 0, 150); updateHud();
  if (P.hp <= 0) {
    P.dead = true; P.deadT = 3; oppScore++; net.send({ t: 'dead' }); toast('You were eliminated', 2500); updateHud(); checkWin();
  }
}
function checkWin() {
  if (myScore >= WIN || oppScore >= WIN) {
    roundOver = true; const w = myScore >= WIN;
    $('#banner').textContent = w ? 'VICTORY!' : 'DEFEAT'; $('#banner').style.opacity = 1;
    setTimeout(newRound, 4500);
  }
}
function newRound() {
  if (!versus) return;
  clearAll(); buildArena(); myScore = oppScore = 0; roundOver = false; $('#banner').style.opacity = 0; respawn(); updateHud();
}

/* ---------- versus ---------- */
function buildArena() {
  for (let k = 0; k < 2; k++) for (let t = -2; t < 2; t++) {
    placePiece({ kind: 'wall', orient: 'x', i: t, k, j: -2, mat: 1 }, true);
    placePiece({ kind: 'wall', orient: 'x', i: t, k, j: 2, mat: 1 }, true);
    placePiece({ kind: 'wall', orient: 'z', i: -2, k, j: t, mat: 1 }, true);
    placePiece({ kind: 'wall', orient: 'z', i: 2, k, j: t, mat: 1 }, true);
  }
}
function respawn() {
  if (versus) { const s = isHost ? -6 : 6; P.x = s; P.z = s; yaw = isHost ? -3 * Math.PI / 4 : Math.PI / 4; }
  else { P.x = 0; P.z = 8; yaw = 0; }
  P.y = 0; P.vx = P.vz = P.vy = 0; P.hp = 100; P.dead = false; pitch = -0.15; updateHud();
}
function updateHud() {
  $('#vs').style.display = versus ? 'block' : 'none';
  $('#gunSlot').style.display = versus ? 'flex' : 'none';
  $('#hpFill').style.width = Math.max(0, P.hp) + '%'; $('#hpText').textContent = Math.max(0, Math.ceil(P.hp));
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
  remote = makeChar(0xe76f51, 0x5a3a2a); remote.dead = false; remote.target = new THREE.Vector3(0, 0, 0); remote.yaw = 0; scene.add(remote.g);
  respawn(); setMode('gun'); setLocked(false); if (document.pointerLockElement) document.exitPointerLock();
  $('#playBtn').textContent = 'FIGHT!'; $('#leaveBtn').style.display = 'inline-block';
  status('Connected! First to 5 eliminations wins. Press FIGHT!');
}
function leaveMatch() {
  const wasVersus = versus;
  net.close();
  if (wasVersus) {
    versus = false; if (remote) { scene.remove(remote.g); remote = null; }
    clearAll(); loadSolo(); respawn(); setMode('pickaxe'); $('#banner').style.opacity = 0; roundOver = false;
  }
  $('#playBtn').textContent = 'PLAY SOLO'; $('#leaveBtn').style.display = 'none'; updateHud();
}
function onData(m) {
  if (!versus || !remote) return;
  switch (m.t) {
    case 's': remote.target.set(...m.p); remote.yaw = m.yaw; remote.dead = m.dead; if (m.mode !== remote.mode) setHeld(remote, m.mode); break;
    case 'p': placePiece(m.d, true); break;
    case 'x': removePiece(m.key, true); break;
    case 'swing': remote.swing = 1; break;
    case 'shot': tracer(new THREE.Vector3(...m.a), new THREE.Vector3(...m.b)); sfx(400, 90, 0.1, 'sawtooth', 0.03); break;
    case 'hit': takeDamage(m.dmg); break;
    case 'dead': myScore++; toast('Eliminated opponent!', 2000); updateHud(); checkWin(); break;
  }
}
$('#hostBtn').addEventListener('click', host);
$('#joinBtn').addEventListener('click', () => join($('#joinCode').value));
$('#joinCode').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') join($('#joinCode').value); });
$('#joinCode').addEventListener('keyup', e => e.stopPropagation());
$('#leaveBtn').addEventListener('click', () => { leaveMatch(); status('Left the match.'); });
$('#clearBtn').addEventListener('click', () => { if (versus) return status('Not available during a match.'); clearAll(); saveNow(); status('Cleared.'); });

/* ---------- main loop ---------- */
let last = performance.now(), sendT = 0;
const tmp = new THREE.Vector3();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05); last = now;

  const speed = updatePlayer(dt);
  if (P.dead) { P.deadT -= dt; if (P.deadT <= 0 && !roundOver) respawn(); }

  // camera
  lookDir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  rightV.set(Math.cos(yaw), 0, -Math.sin(yaw));
  const head = new THREE.Vector3(P.x, P.y + 1.6, P.z);
  const want = head.clone().addScaledVector(lookDir, -camDist).addScaledVector(rightV, 0.8);
  const toCam = want.clone().sub(head), dl = toCam.length(); toCam.normalize();
  raycaster.set(head, toCam); raycaster.far = dl;
  const ch = raycaster.intersectObjects(meshList, false);
  const use = ch.length ? Math.max(0.6, ch[0].distance - 0.3) : dl;
  camera.position.copy(head).addScaledVector(toCam, use); camera.position.y = Math.max(camera.position.y, 0.3);
  camera.rotation.set(pitch, yaw, 0);

  // character
  const moving = Math.hypot(P.vx, P.vz) > 0.5;
  let target = yaw;
  if (mode === 'pickaxe' && moving && !mouse.l) target = Math.atan2(-P.vx, -P.vz);
  if (moving || mode !== 'pickaxe' || mouse.l) { let df = target - charYaw; df = Math.atan2(Math.sin(df), Math.cos(df)); charYaw += df * Math.min(1, dt * 12); }
  me.g.position.set(P.x, P.y, P.z); me.g.rotation.y = charYaw; me.g.visible = !P.dead;
  animChar(me, speed, dt);

  // remote player
  if (remote) {
    tmp.copy(remote.target).sub(remote.g.position); const rs = tmp.length() / Math.max(dt, 0.001) * 0.2;
    remote.g.position.lerp(remote.target, Math.min(1, dt * 14));
    let df = remote.yaw - remote.g.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df)); remote.g.rotation.y += df * Math.min(1, dt * 14);
    remote.g.visible = !remote.dead;
    animChar(remote, Math.min(rs, 11), dt);
  }

  // actions
  act -= dt; updateGhost();
  if (locked && !P.dead && !roundOver) {
    const buildMode = !['pickaxe', 'gun'].includes(mode);
    if ((mouse.l || mouse.lq) && act <= 0) {
      if (mode === 'gun') { fire(); act = 0.22; }
      else if (mode === 'pickaxe') {
        me.swing = 1; net.send({ t: 'swing' }); act = 0.3;
        const h = getHit(camDist + 7); if (h.piece) removePiece(h.piece.key);
      } else if (plan && placePiece(plan)) { act = 0.1; gatherNear(); unstick(); }
    }
    if (buildMode && (mouse.r || mouse.rq) && act <= 0) { const h = getHit(camDist + 9); if (h.piece) removePiece(h.piece.key); act = 0.15; }
  }

  mouse.lq = mouse.rq = false;

  // fx
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.life -= dt;
    if (f.grav) { f.v.y -= 20 * dt; f.mesh.position.addScaledVector(f.v, dt); f.mesh.rotation.x += dt * 6; }
    f.mesh.material.opacity = Math.max(0, Math.min(1, f.life * 3));
    if (f.life <= 0) { scene.remove(f.mesh); f.mesh.material.dispose(); fx.splice(i, 1); }
  }

  // net state
  sendT -= dt;
  if (versus && sendT <= 0) { sendT = 0.05; net.send({ t: 's', p: [P.x, P.y, P.z], yaw: charYaw, mode, dead: P.dead }); }

  // world follow
  ground.position.x = Math.round(P.x / 8) * 8; ground.position.z = Math.round(P.z / 8) * 8;
  sky.position.copy(camera.position);
  sun.position.set(P.x + 30, 50, P.z + 20); sun.target.position.set(P.x, 0, P.z);
  $('#info').textContent = `${pieces.size} pieces`;
  renderer.render(scene, camera);
}

/* ---------- boot ---------- */
setMat(0); setMode('pickaxe'); loadSolo(); respawn(); updateHud();
requestAnimationFrame(frame);
