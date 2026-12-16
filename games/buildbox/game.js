import * as THREE from 'three';
import { CONFIG, ACTIONS, SETTINGS_SCHEMA } from './config.js';
import { PieceRenderer, hologramMaterial } from './gfx/pieces.js';
import { World, terrainHeight } from './gfx/world.js';
import { Hero as Character } from './gfx/hero.js';
import { Effects } from './gfx/fx.js';
import {
  T, LV, DIRS, keyOf, fullShape, isEdited, rampDir, gridSize, selectionFromShape, shapeFromSelection,
  getShape, worldColliders, colliderBounds, surfAt, tileQuads, anchorsOf, isGrounded
} from './shapes.js';

/* =====================================================================
   CONSTANTS + HELPERS
   ===================================================================== */
const PL = CONFIG.player, MV = CONFIG.move, CAM = CONFIG.camera, BLD = CONFIG.build;
const R = PL.radius, STEP = PL.stepUp, E = 0.001;
const $ = s => document.querySelector(s);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DEBUG = /[?&]debug/.test(location.search);

/* =====================================================================
   SETTINGS + KEYBINDS  (defaults live in config.js)
   ===================================================================== */
const BIND_KEY = 'buildbox-binds-v3', SET_KEY = 'buildbox-settings-v3', SAVE_KEY = 'buildbox-builds-v3';
function defaultBinds() { const d = {}; ACTIONS.forEach(a => d[a[0]] = [a[3], a[4]]); return d; }
const binds = (() => {
  const d = defaultBinds();
  try { const s = JSON.parse(localStorage.getItem(BIND_KEY)); if (s) for (const k in s) if (k in d && Array.isArray(s[k])) d[k] = [s[k][0] ?? null, s[k][1] ?? null]; } catch (e) {}
  return d;
})();
const saveBinds = () => { try { localStorage.setItem(BIND_KEY, JSON.stringify(binds)); } catch (e) {} };
const settings = (() => {
  const d = {}; SETTINGS_SCHEMA.forEach(s => d[s[1]] = s[4]);
  try { Object.assign(d, JSON.parse(localStorage.getItem(SET_KEY)) || {}); } catch (e) {}
  return d;
})();
const saveSettings = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) {} };
function keyLabel(code) {
  if (!code) return '—';
  if (code.startsWith('Mouse')) return ['LMB', 'MMB', 'RMB', 'Mouse 4', 'Mouse 5'][+code.slice(5)] || code;
  if (code.startsWith('Wheel')) return code === 'WheelUp' ? 'Wheel ↑' : 'Wheel ↓';
  return code.replace(/^Key|^Digit/, '').replace('Numpad', 'Num ').replace('Left', '').replace('Right', ' R').replace('Control', 'Ctrl').replace('Arrow', '↕').replace('Backquote', '`');
}
const bindLabel = a => keyLabel(binds[a]?.[0] || binds[a]?.[1]);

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
const camera = new THREE.PerspectiveCamera(+settings.fov, innerWidth / innerHeight, 0.1, 2500);
camera.rotation.order = 'YXZ';

// ---------------------------------------------------------------- world + loading
const manager = new THREE.LoadingManager();
manager.onProgress = (url, done, total) => { $('#loadBar').style.width = (100 * done / total) + '%'; };
manager.onLoad = () => { $('#loading').classList.add('done'); };
const world = new World(renderer, scene, camera, manager);
const harvestables = world.harvestables;

// ---------------------------------------------------------------- quality presets
function quality() {
  const base = CONFIG.presets[settings.preset] || CONFIG.presets[settings.preset === 'custom' ? 'high' : 'medium'];
  if (settings.preset !== 'custom') return { ...base };
  return { ...base, renderScale: +settings.renderScale, shadows: settings.shadowMode, ao: !!settings.ao, bloom: !!settings.bloom, smaa: !!settings.smaa,
    grade: !!settings.grade, vignette: !!settings.vignette, grass: +settings.grass, post: !!(settings.ao || settings.bloom || settings.smaa || settings.grade) };
}
function applyGraphics() { world.setQuality(quality(), [...pr.materials]); }
/** First launch: render the arena at High for a moment and pick the preset that fits the GPU. */
function autoBenchmark() {
  const gl = renderer.getContext(), px = new Uint8Array(4);
  world.setQuality({ ...CONFIG.presets.high }, [...pr.materials]);
  for (let i = 0; i < 5; i++) world.render();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const t0 = performance.now(); for (let i = 0; i < 20; i++) { world.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
  const ms = (performance.now() - t0) / 20, B = CONFIG.benchmark;
  const pick = ms < B.epicMs ? 'epic' : ms < B.highMs ? 'high' : ms < B.mediumMs ? 'medium' : 'low';
  settings.preset = pick; settings.benchmarkMs = +ms.toFixed(1); saveSettings();
  toast(`Graphics preset: ${pick.toUpperCase()} (auto, ${ms.toFixed(1)} ms/frame at High)`, 3500);
}

/* =====================================================================
   TEXTURES + MATERIALS  (procedural, original)
   ===================================================================== */
const MAT_NAMES = ['Wood', 'Stone', 'Metal'], MAT_COL = [0xd9a566, 0x9aa3ad, 0x9aa7b4];
const pr = new PieceRenderer(scene);
const ghostMat = hologramMaterial();
const fx = new Effects(scene, pr.swatches, (x, z) => terrainHeight(x, z));
document.querySelectorAll('.mat').forEach((el, i) => el.style.backgroundImage = `url(${pr.swatches[i].toDataURL()})`);

/* =====================================================================
   PIECES  (place / damage / build-up / edit / support / collapse)
   ===================================================================== */
const pieces = new Map();        // slot key -> piece
const byId = new Map();          // id -> piece
const meshList = pr.meshes, cellIndex = new Map(), anchorIndex = new Map(), growing = new Set();
let myId = 'S', pieceSeq = 0, pieceHitPoint = null, occDirty = true;
const mats = [0, 0, 0];
const maxMats = () => settings.maxMats === 'inf' ? Infinity : +settings.maxMats;
const hpSpec = d => CONFIG.pieceHealth[d.kind === 'wall' ? 'wall' : 'other'][d.mat];
const cellKey = (x, z) => x + ',' + z;

function indexPiece(p) {
  p.colliders = worldColliders(p.d, p);
  const cs = new Set();
  for (const c of p.colliders) {
    const [x0, x1, z0, z1] = colliderBounds(c);
    for (let cx = Math.floor(x0 / T - 0.01); cx <= Math.floor(x1 / T + 0.01); cx++)
      for (let cz = Math.floor(z0 / T - 0.01); cz <= Math.floor(z1 / T + 0.01); cz++) cs.add(cellKey(cx, cz));
  }
  p.cells = [...cs]; p.cells.forEach(c => { if (!cellIndex.has(c)) cellIndex.set(c, new Set()); cellIndex.get(c).add(p); });
  p.anchors = anchorsOf(p.d); p.anchors.forEach(a => { if (!anchorIndex.has(a)) anchorIndex.set(a, new Set()); anchorIndex.get(a).add(p); });
}
function unindexPiece(p) {
  p.cells.forEach(c => cellIndex.get(c)?.delete(p)); p.anchors.forEach(a => anchorIndex.get(a)?.delete(p));
  p.cells = []; p.anchors = [];
}
function setLook(p) { pr.write(p); }
/** Create a piece. o: { id, owner, ts, instant, world } — no rule checks here. */
function placePiece(d, o = {}) {
  d = { ...d }; if (d.shape == null) d.shape = fullShape(d);
  const key = keyOf(d);
  if (pieces.has(key)) return null;
  const id = o.id || `${myId}${++pieceSeq}.${Math.random().toString(36).slice(2, 6)}`;
  const [start, max, time] = hpSpec(d);
  const p = { id, key, d, owner: o.owner ?? myId, ts: o.ts ?? netNow(), world: !!o.world, mesh: null, colliders: [], cells: [], anchors: [],
    hp: max, maxHp: max, gain: 0, gainTotal: 1, rate: 0, repair: 0, repairRate: 0 };
  if (o.world) { p.hp = p.maxHp = 1e9; }
  else if (!o.instant) { p.hp = start; p.gain = p.gainTotal = max - start; p.rate = (max - start) / time; growing.add(p); }
  pieces.set(key, p); byId.set(id, p); occDirty = true;
  indexPiece(p); pr.add(p);
  return p;
}
const neighbours = p => { const s = new Set(); p.anchors.forEach(a => anchorIndex.get(a)?.forEach(q => q !== p && s.add(q))); return s; };
const pieceCentre = p => new THREE.Vector3(p.d.i * T + (p.d.kind === 'wall' && p.d.orient === 'z' ? 0 : T / 2), p.d.k * LV + LV / 2, p.d.j * T + (p.d.kind === 'wall' && p.d.orient === 'x' ? 0 : T / 2));
/** Remove a piece. o: { remote, silent (no fx), noCollapse } */
function removePiece(p, o = {}) {
  if (!byId.has(p.id)) return;
  const nb = neighbours(p);
  unindexPiece(p); pr.remove(p);
  pieces.delete(p.key); byId.delete(p.id); growing.delete(p); occDirty = true;
  if (edit && edit.piece === p) closeEdit();
  if (!o.silent) { fx.breakPiece(pieceCentre(p), p.d.mat, 2.5); sfx.break(p.d.mat, o.remote ? pieceCentre(p) : null); }
  if (!o.remote) netSend({ t: 'x', id: p.id });
  if (!o.noCollapse) collapseFrom(nb);
  scheduleSave();
}
/** Structural integrity: every component reachable from `starts` with no grounded piece collapses. */
const collapsing = [];
function tickCollapse(dt) {
  let any = false;
  for (let i = collapsing.length - 1; i >= 0; i--) {
    const c = collapsing[i]; c.t -= dt;
    if (c.t <= 0) { collapsing.splice(i, 1); if (byId.has(c.p.id)) { fallChunks(c.p); removePiece(c.p, { remote: true, silent: true, noCollapse: true }); any = true; } }
  }
  if (any) sfx.collapse();
}
function collapseFrom(starts) {
  const done = new Set();
  for (const s of starts) {
    if (done.has(s) || !byId.has(s.id) || s.collapsing) continue;
    const comp = [s], seen = new Set([s]); let grounded = false;
    for (let q = 0; q < comp.length; q++) {
      const p = comp[q]; if (p.world || groundedD(p.d)) grounded = true;
      neighbours(p).forEach(n => { if (!seen.has(n)) { seen.add(n); comp.push(n); } });
    }
    comp.forEach(p => done.add(p));
    if (!grounded) comp.forEach(p => {
      if (p.collapsing) return;
      p.collapsing = true; p.anchors.forEach(a => anchorIndex.get(a)?.delete(p)); p.anchors = [];
      collapsing.push({ p, t: BLD.collapseDelay });
    });
  }
}
const groundedD = d => isGrounded(d) || d.k * LV <= terrainHeight(d.i * T + T / 2, d.j * T + T / 2) + 0.3;
function supported(d) { return groundedD(d) || anchorsOf(d).some(a => anchorIndex.get(a)?.size > 0); }
/** Damage a piece. o: { remote } */
function damagePiece(p, dmg, o = {}) {
  if (!p || p.world || !byId.has(p.id)) return;
  p.hp -= dmg;
  popDamage(pieceHitPoint || pieceCentre(p), dmg, 'build');
  if (!o.remote) netSend({ t: 'd', id: p.id, dmg });
  if (p.hp <= 0) removePiece(p, { remote: o.remote }); else { pr.write(p); pr.hit(p); }
}
function applyShape(p, shape, o = {}) {
  if (!byId.has(p.id) || p.d.shape === shape) return;
  const nb = neighbours(p);
  unindexPiece(p); p.d.shape = shape; indexPiece(p); pr.changed(p);
  if (!o.remote) { netSend({ t: 'e', id: p.id, shape }); sfx.edit(); }
  nb.add(p); collapseFrom(nb);
  scheduleSave();
}
function tickPieces(dt) {
  for (const p of growing) {
    if (p.gain > 0) { const g = Math.min(p.gain, p.rate * dt); p.hp = Math.min(p.maxHp, p.hp + g); p.gain -= g; if (p.gain < 1e-6) { p.gain = 0; pr.completed(p); } }
    if (p.repair > 0) { const g = Math.min(p.repair, p.repairRate * dt); p.hp = Math.min(p.maxHp, p.hp + g); p.repair -= g; }
    setLook(p);
    if (p.gain <= 0 && p.repair <= 0) growing.delete(p);
  }
}
function clearAll() {
  collapsing.length = 0;
  [...byId.values()].forEach(p => unindexPiece(p)); pr.clear();
  pieces.clear(); byId.clear(); meshList.length = 0; cellIndex.clear(); anchorIndex.clear(); growing.clear(); closeEdit();
}
function resetMats() { const m = maxMats(); for (let i = 0; i < 3; i++) mats[i] = m; updateMatsHud(); }

/* ---------- persistence (solo only) ---------- */
let saveT = 0;
function scheduleSave() { if (versus) return; clearTimeout(saveT); saveT = setTimeout(saveNow, 400); }
function saveNow() { if (versus) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify([...byId.values()].filter(p => !p.world).map(p => p.d))); } catch (e) {} }
function loadSolo() { try { (JSON.parse(localStorage.getItem(SAVE_KEY)) || []).forEach(d => placePiece(d, { instant: true })); } catch (e) {} }

/* =====================================================================
   AUDIO + EFFECTS  (synthesised, original)
   ===================================================================== */
let actx, master;
function ctx() { if (!actx) { actx = new AudioContext(); master = actx.createGain(); master.gain.value = CONFIG.audio.master; master.connect(actx.destination); } return actx; }
/** Output node: plain, or a 3D panner at `pos` (opponent sounds). */
function out(pos) {
  if (!pos) return master;
  const p = actx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 4; p.rolloffFactor = 1.2;
  p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; p.connect(master); return p;
}
function tone(f0, f1, dur, type = 'square', vol = 0.07, delay = 0, pos = null) {
  try {
    ctx();
    const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out(pos)); o.start(t); o.stop(t + dur);
  } catch (e) {}
}
function noise(dur, vol = 0.08, freq = 1200, pos = null, type = 'lowpass', q = 0.7) {
  try {
    ctx();
    const n = Math.floor(actx.sampleRate * dur), b = actx.createBuffer(1, n, actx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
    const s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
    s.buffer = b; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
    s.connect(f).connect(g).connect(out(pos)); s.start();
  } catch (e) {}
}
const MAT_SOUND = [  // wood, stone, metal: [noise freq, filter, thump freq]
  [900, 'lowpass', 140], [2600, 'bandpass', 220], [3200, 'bandpass', 520],
];
const sfx = {
  place: (m = 0, pos) => { const [f, t, th] = MAT_SOUND[m]; noise(0.07, 0.09, f, pos, t, 1.5); tone(th * 1.4, th, 0.08, 'triangle', 0.06, 0, pos); },
  edit: () => tone(820, 640, 0.04, 'triangle', 0.06),
  confirm: () => { tone(620, 900, 0.05, 'triangle', 0.05); },
  tile: () => tone(1100, 1000, 0.02, 'triangle', 0.035),
  error: () => tone(160, 120, 0.12, 'square', 0.05),
  break: (m = 0, pos) => { const [f, t] = MAT_SOUND[m]; noise(0.32, 0.14, f * 0.8, pos, t, 0.8); tone(130, 40, 0.22, 'sawtooth', 0.05, 0, pos); },
  collapse: () => { noise(0.6, 0.12, 500); },
  hit: () => tone(1100, 900, 0.05, 'triangle', 0.08),
  head: () => { tone(1800, 1700, 0.05, 'sine', 0.12); tone(2700, 2600, 0.09, 'sine', 0.09, 0.045); },
  shot: (w, pos) => w === 'pump' ? (noise(0.32, 0.22, 1600, pos), tone(110, 45, 0.28, 'sawtooth', 0.07, 0, pos))
    : w === 'smg' ? (noise(0.05, 0.09, 4200, pos), tone(700, 200, 0.045, 'square', 0.03, 0, pos))
      : (noise(0.08, 0.11, 3000, pos), tone(480, 120, 0.07, 'sawtooth', 0.045, 0, pos)),
  swing: pos => noise(0.08, 0.05, 2200, pos, 'bandpass', 1),
  harvest: () => tone(420, 380, 0.06, 'triangle', 0.06),
  reload: () => { noise(0.04, 0.06, 3000, null, 'bandpass', 4); tone(260, 330, 0.1, 'triangle', 0.04, 0.12); },
  step: (surf, pos) => { const s = surf < 0 ? [600, 'lowpass'] : MAT_SOUND[surf]; noise(0.05, surf < 0 ? 0.035 : 0.05, s[0] * 0.7, pos, s[1], 1.2); },
  land: (surf, pos) => { noise(0.12, 0.09, surf === 2 ? 1800 : 500, pos); tone(90, 50, 0.12, 'sine', 0.08, 0, pos); },
};
// pooled debris + tracers (shared materials, no per-particle allocation)
function debris(pos, m) { fx.breakPiece(pos, m); }
const tracerG = new THREE.BoxGeometry(0.035, 0.035, 1), tracerM = new THREE.MeshBasicMaterial({ color: 0xfff0a0, transparent: true, opacity: 0.85 });
const tracerPool = [], liveTracers = [];
function tracer(a, b) {
  const m = tracerPool.pop() || new THREE.Mesh(tracerG, tracerM);
  m.scale.set(1, 1, a.distanceTo(b)); m.position.copy(a).lerp(b, 0.5); m.lookAt(b); scene.add(m);
  liveTracers.push({ mesh: m, life: CONFIG.fx.tracerTime });
}
function fallChunks(p) { fx.breakPiece(pieceCentre(p), p.d.mat, 2.5); }
function tickFx(dt) {
  fx.update(dt);
  for (let i = liveTracers.length - 1; i >= 0; i--) {
    const f = liveTracers[i]; f.life -= dt;
    if (f.life <= 0) { scene.remove(f.mesh); tracerPool.push(f.mesh); liveTracers.splice(i, 1); }
  }
}
// damage numbers (pooled DOM)
const dmgPool = [], liveDmg = [];
function popDamage(pos, amount, kind) {
  const el = dmgPool.pop() || Object.assign(document.createElement('div'), { className: 'dmgnum' });
  el.textContent = Math.round(amount); el.dataset.kind = kind; document.body.appendChild(el);
  liveDmg.push({ el, pos: pos.clone().add(new THREE.Vector3(rnd(-0.3, 0.3), 0.3, rnd(-0.3, 0.3))), life: CONFIG.fx.damageNumberTime });
}
const projV = new THREE.Vector3();
function tickDamageNumbers(dt) {
  for (let i = liveDmg.length - 1; i >= 0; i--) {
    const d = liveDmg[i]; d.life -= dt; d.pos.y += dt * 0.8;
    projV.copy(d.pos).project(camera);
    const vis = projV.z < 1 && d.life > 0;
    d.el.style.display = vis ? 'block' : 'none';
    if (vis) { d.el.style.left = ((projV.x + 1) / 2 * innerWidth) + 'px'; d.el.style.top = ((1 - projV.y) / 2 * innerHeight) + 'px'; d.el.style.opacity = Math.min(1, d.life * 3); }
    if (d.life <= 0) { d.el.remove(); dmgPool.push(d.el); liveDmg.splice(i, 1); }
  }
}

/* =====================================================================
   CHARACTERS  (original stylised capsule people)
   ===================================================================== */
function makeChar(colors) { const c = new Character(colors); c.crouch = 1; return c; }
function setHeld(ch, item) { ch.setItem(item); }
/** Drive a character's animation from movement. vx/vz world velocity, yaw = facing. */
function animChar(ch, speed, dt, heightFrac, x = {}) {
  ch.crouch = heightFrac;
  const fy = x.yaw ?? 0, vx = x.vx ?? 0, vz = x.vz ?? 0, sp = Math.max(1e-3, Math.hypot(vx, vz));
  const forward = (vx * -Math.sin(fy) + vz * -Math.cos(fy)) / sp, strafe = (vx * Math.cos(fy) - vz * Math.sin(fy)) / sp;
  ch.update(dt, { speed, crouch: heightFrac, forward, strafe, grounded: x.grounded ?? true, vy: x.vy ?? 0, sliding: !!x.sliding, mantling: !!x.mantling, pitch: x.pitch ?? 0, dead: !!x.dead, firing: !!x.firing });
}
const me = makeChar({ main: 0x1fa6c9, trim: 0xf3f3f3, pants: 0x2c3550, hair: 0x3b2416 }); scene.add(me.g);
let remote = null;

/* =====================================================================
   STATE + INPUT
   ===================================================================== */
const down = new Set();
let locked = false, gameStarted = false, yaw = 0, pitch = -0.15;
let mode = 'combat';             // 'combat' | 'build'
let slot = 'pickaxe';            // 'pickaxe' | weapon id
let lastWeapon = 'pickaxe', piece = 'wall', matIdx = 0, rotOff = 0, equipT = 0;
const P = { x: 0, y: 0, z: 10, vx: 0, vz: 0, vy: 0, ground: true, groundPiece: null, hp: 100, sh: 100, dead: false, deadT: 0, fallTop: 0, sprinting: false };
let Hcur = PL.height, slideT = 0, mantle = null, aimingNow = false;
let recoilV = 0, menuOrbit = 0, hudHp = 100, hudSh = 100, stepT = 0, firingT = 0, lastActionT = 0, camLag = 0, charYaw = 0, camDist = CAM.distance, act = 0, roundOver = false, firePress = false, crouchPress = false;
let versus = false, isHost = false, myScore = 0, oppScore = 0;
let edit = null;
const lookDir = new THREE.Vector3(), rightV = new THREE.Vector3();
const isDown = a => !!binds[a] && ((binds[a][0] && down.has(binds[a][0])) || (binds[a][1] && down.has(binds[a][1])));
const actionsFor = code => ACTIONS.filter(([a]) => binds[a][0] === code || binds[a][1] === code).map(a => a[0]);

const WEAPONS = CONFIG.combat.weapons;
const ammo = {}; for (const k in WEAPONS) ammo[k] = WEAPONS[k].mag;
let reloadT = 0, bloom = 0, lastShot = 0;
const preShape = { wall: null, floor: null, roof: null };

function heldItem() { return mode === 'build' ? 'build' : slot; }
function syncHeld() { setHeld(me, heldItem()); renderHotbar(); }
function setMode(m) {
  if (edit) closeEdit();
  if (m === 'combat' && mode !== 'combat') equipT = BLD.equipTime;
  mode = m; syncHeld();
}
function setSlot(s) {
  if (s !== 'pickaxe' && !WEAPONS[s]) return;
  if (s !== slot || mode !== 'combat') { equipT = BLD.equipTime; reloadT = 0; act = 0; }   // swap is gated by equip time, not the old gun's cooldown
  slot = s; lastWeapon = s; setMode('combat');
}
function setPiece(k) { piece = k; if (mode !== 'build') setMode('build'); else { if (edit) closeEdit(); renderHotbar(); } updateGhost(); }
function setMat(i) { matIdx = i; updateMatsHud(); }

function trigger(a) {
  if (!locked) return;
  switch (a) {
    case 'pickaxe': setSlot('pickaxe'); break;
    case 'slot1': case 'slot2': case 'slot3': case 'slot4': case 'slot5': {
      const w = CONFIG.combat.loadout[+a.slice(4) - 1]; if (w) setSlot(w); break;
    }
    case 'build': if (mode === 'build') setSlot(lastWeapon); else setPiece(piece); break;
    case 'wall': case 'floor': case 'stairs': case 'roof':
      setPiece(a);
      if (settings.buildImmediately) { updateGhost(); tryPlace(); }
      break;
    case 'wood': setMat(0); break; case 'brick': setMat(1); break; case 'metal': setMat(2); break;
    case 'cycleMat': setMat((matIdx + 1) % 3); break;
    case 'aim': if (mode === 'build' && !edit) setMat((matIdx + 1) % 3); break;
    case 'edit': if (!P.dead) { if (edit) confirmEdit(); else openEdit(); } break;
    case 'resetEdit': resetEdit(); break;
    case 'repair': tryRepair(); break;
    case 'reload': if (mode === 'build') rotOff = (rotOff + 1) % 4; else startReload(); break;
    case 'respawn': if (!versus) respawn(); break;
    case 'debugGrid': settings.showGrid = !settings.showGrid; saveSettings(); toast(settings.showGrid ? 'Grid on' : 'Grid off'); break;
    case 'fire': firePress = true; break;
    case 'crouch': crouchPress = true; break;
  }
}
function release(a) {
  if (a === 'fire' && edit && settings.editRelease === 'select' && edit.painted) confirmEdit();
  if (a === 'edit' && edit && settings.editRelease === 'edit' && edit.painted) confirmEdit();
}
function press(code) { actionsFor(code).forEach(trigger); }

let listening = null;
addEventListener('keydown', e => {
  if (listening) { e.preventDefault(); e.stopPropagation(); if (e.code !== 'Escape') setBind(listening.action, listening.slot, e.code); endListen(); return; }
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (locked && (actionsFor(e.code).length || e.code === 'Tab')) e.preventDefault();
  if (e.repeat) return;
  down.add(e.code);
  if (locked) press(e.code);
}, true);
addEventListener('keyup', e => { if (down.delete(e.code)) actionsFor(e.code).forEach(release); });
addEventListener('blur', () => down.clear());
addEventListener('mousemove', e => {
  if (!locked) return;
  const mult = aimingNow ? settings.adsSens : edit ? settings.editSens : mode === 'build' ? settings.buildSens : 1;
  if (Math.abs(e.movementX) > 300 || Math.abs(e.movementY) > 300) return;   // browser pointer-lock spike
  const k = 0.0022 * mult;
  yaw -= e.movementX * k * settings.sensX;
  pitch = clamp(pitch - e.movementY * k * settings.sensY * (settings.invertY ? -1 : 1), -CAM.pitchLimit, CAM.pitchLimit);
});
addEventListener('mousedown', e => {
  if (listening) {
    e.preventDefault(); e.stopPropagation();
    if (e.button >= 1) setBind(listening.action, listening.slot, 'Mouse' + e.button);
    endListen(); return;
  }
  if (!locked) return;
  e.preventDefault(); down.add('Mouse' + e.button); press('Mouse' + e.button);
}, true);
addEventListener('mouseup', e => { const c = 'Mouse' + e.button; if (down.delete(c)) actionsFor(c).forEach(release); });
addEventListener('wheel', e => {
  if (!locked) return;
  const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
  if (actionsFor(code).length) { press(code); return; }
  if (settings.wheelCycle && mode === 'combat') {
    const list = ['pickaxe', ...CONFIG.combat.loadout.filter(Boolean)], i = list.indexOf(slot);
    setSlot(list[(i + (e.deltaY > 0 ? 1 : -1) + list.length) % list.length]);
  }
}, { passive: true });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
  world.resize();
});

const overlay = $('#overlay');
function setLocked(v) { locked = v; overlay.classList.toggle('hidden', v); if (!v) { down.clear(); if (edit) closeEdit(); } }
document.addEventListener('pointerlockchange', () => {
  const on = document.pointerLockElement === canvas;
  setLocked(on);
  if (on) { gameStarted = true; $('#lockMsg').textContent = ''; }
  else if (gameStarted) { $('#lockMsg').textContent = 'Mouse released – click RESUME to lock the mouse and keep playing.'; $('#playBtn').textContent = versus ? 'FIGHT!' : 'RESUME'; }
});
const lockFail = () => { $('#lockMsg').textContent = 'Your browser refused to lock the mouse. Click RESUME again (click inside the game window first if it keeps failing).'; setLocked(false); };
document.addEventListener('pointerlockerror', () => lockFail());
function requestLock() {
  down.clear(); firePress = false;
  const plain = () => { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(lockFail); } catch (e) { lockFail(); } };
  if (settings.rawInput) {
    try { const p = canvas.requestPointerLock({ unadjustedMovement: true }); if (p && p.catch) p.catch(plain); } catch (e) { plain(); }
  } else plain();
}
$('#playBtn').addEventListener('click', requestLock);
let toastT = 0;
function toast(msg, ms = 2200) { const t = $('#toast'); t.textContent = msg; t.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => t.style.opacity = 0, ms); }

/* =====================================================================
   PHYSICS  (capsule ~ AABB vs boxes, analytic ramp + cone surfaces)
   ===================================================================== */
let near = [];
function gatherNear(x = P.x, z = P.z, m = 2) {
  const s = new Set();
  for (let cx = Math.floor((x - m) / T); cx <= Math.floor((x + m) / T); cx++)
    for (let cz = Math.floor((z - m) / T); cz <= Math.floor((z + m) / T); cz++) cellIndex.get(cellKey(cx, cz))?.forEach(p => s.add(p));
  near = []; s.forEach(p => near.push(...p.colliders));
}
const SAMPLES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7]];
const overlapXZ = (c, x, z) => x + R > c.x0 && x - R < c.x1 && z + R > c.z0 && z - R < c.z1;
function footSurf(c, x, z, wantMin) {
  let m = wantMin ? Infinity : -Infinity, any = false;
  for (const [dx, dz] of SAMPLES) {
    const sx = x + dx * R, sz = z + dz * R;
    if (sx < c.x0 || sx > c.x1 || sz < c.z0 || sz > c.z1) continue;
    const h = surfAt(c, sx, sz); any = true; m = wantMin ? Math.min(m, h) : Math.max(m, h);
  }
  return any ? m : surfAt(c, clamp(x, c.x0, c.x1), clamp(z, c.z0, c.z1));
}
function collides(x, y, z, h = Hcur) {
  for (const c of near) {
    if (c.t === 'box') {
      const b = c.b;
      if (x + R > b[0] + E && x - R < b[3] - E && y + h > b[1] + E && y < b[4] - E && z + R > b[2] + E && z - R < b[5] - E) return true;
      continue;
    }
    if (!overlapXZ(c, x, z)) continue;
    const s = footSurf(c, x, z);
    const bottom = c.t === 'ramp' ? footSurf(c, x, z, true) - c.th : c.y0;
    if (y < s - STEP && y + h > bottom + E) return true;
  }
  return false;
}
/** Highest walkable surface under (x,z) between (ny - snap) and (y + allowance). */
function groundAt(x, y, z, ny, snap, allowance = 0.05) {
  let best = -Infinity, bp = null;
  for (const c of near) {
    if (c.t === 'box') {
      const b = c.b;
      if (x + R > b[0] + E && x - R < b[3] - E && z + R > b[2] + E && z - R < b[5] - E && b[4] <= y + allowance && b[4] > ny - snap && b[4] > best) { best = b[4]; bp = c.p; }
    } else if (overlapXZ(c, x, z)) {
      const s = footSurf(c, x, z);
      if (s <= y + Math.max(allowance, STEP) && s > ny - snap && s > best) { best = s; bp = c.p; }
    }
  }
  const tg = terrainHeight(x, z); if (tg <= y + Math.max(allowance, STEP) && tg > ny - snap && tg > best) { best = tg; bp = null; }
  return { h: best, p: bp };
}
function ceilingAt(x, y, z, ny, h) {
  let cap = Infinity;
  for (const c of near) {
    if (c.t === 'box') {
      const b = c.b;
      if (x + R > b[0] + E && x - R < b[3] - E && z + R > b[2] + E && z - R < b[5] - E && b[1] >= y + h - 0.05 && b[1] < ny + h) cap = Math.min(cap, b[1] - h);
    } else if (overlapXZ(c, x, z)) {
      const bottom = c.t === 'ramp' ? footSurf(c, x, z, true) - c.th : c.y0;
      if (bottom >= y + h - 0.05 && bottom < ny + h) cap = Math.min(cap, bottom - h);
    }
  }
  return cap;
}
/** Push the player out of anything built on top of them (smallest move wins, up preferred). */
function unstick() {
  if (!collides(P.x, P.y, P.z)) return;
  for (let d = 0.05; d <= 1.3; d += 0.05)
    for (const [ux, uy, uz] of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
      const x = P.x + ux * d, y = P.y + uy * d, z = P.z + uz * d;
      if (!collides(x, y, z)) { P.x = x; P.y = y; P.z = z; return; }
    }
  for (let n = 0; n < 100 && collides(P.x, P.y, P.z); n++) P.y += 0.1;
}
function tryMantle(dx, dz) {
  const len = Math.hypot(dx, dz) || 1, fx = dx / len, fz = dz / len;
  const tx = P.x + fx * (R + MV.mantleReach), tz = P.z + fz * (R + MV.mantleReach);
  const saved = near; gatherNear(P.x, P.z, 3);
  try {
    for (let rise = MV.mantleMinRise; rise <= MV.mantleMaxRise; rise += 0.05) {
      if (collides(P.x, P.y + rise, P.z, PL.height)) return false;
      if (!collides(tx, P.y + rise, tz, PL.height)) {
        const g = groundAt(tx, P.y + rise, tz, P.y + rise - 0.35, 0, 0.01);
        if (g.h > P.y + rise - 0.35) { mantle = { t: 0, from: new THREE.Vector3(P.x, P.y, P.z), to: new THREE.Vector3(tx, g.h, tz) }; P.vy = 0; return true; }
        return false;
      }
    }
    return false;
  } finally { near = saved; }
}
function moveAxis(dx, dz) {
  const nx = P.x + dx, nz = P.z + dz;
  if (!collides(nx, P.y, nz)) { P.x = nx; P.z = nz; return; }
  if (P.ground) for (let l = 0.05; l <= STEP + 1e-6; l += 0.05) if (!collides(nx, P.y + l, nz)) { P.x = nx; P.z = nz; P.y += l; return; }
  if (settings.mantle && !P.ground && !mantle && isDown('forward') && tryMantle(dx, dz)) return;
  if (dx) P.vx = 0;
  if (dz) P.vz = 0;
}
function updatePlayer(dt) {
  gatherNear();
  if (mantle) {
    mantle.t += dt / MV.mantleDuration;
    const t = Math.min(1, mantle.t), up = Math.min(1, t * 1.8);
    P.x = mantle.from.x + (mantle.to.x - mantle.from.x) * t; P.z = mantle.from.z + (mantle.to.z - mantle.from.z) * t;
    P.y = mantle.from.y + (mantle.to.y - mantle.from.y) * up;
    if (t >= 1) { mantle = null; P.ground = true; P.fallTop = P.y; }
    return 3;
  }
  // height: stand / crouch / slide
  const wantH = slideT > 0 ? PL.slideHeight : (isDown('crouch') && !P.dead) ? PL.crouchHeight : PL.height;
  if (wantH < Hcur || !collides(P.x, P.y, P.z, wantH)) Hcur = wantH;
  unstick();

  let wx = 0, wz = 0;
  P.sprinting = false;
  if (locked && !P.dead) {
    const f = [-Math.sin(yaw), -Math.cos(yaw)], r = [Math.cos(yaw), -Math.sin(yaw)];
    const mz = (isDown('forward') ? 1 : 0) - (isDown('back') ? 1 : 0), mx = (isDown('right') ? 1 : 0) - (isDown('left') ? 1 : 0);
    wx = f[0] * mz + r[0] * mx; wz = f[1] * mz + r[1] * mx;
    const l = Math.hypot(wx, wz), sprintKey = isDown('sprint');
    P.sprinting = l > 0 && mz > 0 && (settings.sprintDefault ? !sprintKey : sprintKey) && Hcur === PL.height && !aimingNow;
    let sp = MV.walkSpeed * (P.sprinting ? MV.sprintMultiplier : 1);
    if (Hcur < PL.height) sp *= MV.crouchMultiplier;
    if (aimingNow) sp *= MV.adsMultiplier;
    if (l > 0) { wx = wx / l * sp; wz = wz / l * sp; }
    const speed = Math.hypot(P.vx, P.vz);
    if (crouchPress && settings.slide && P.ground && slideT <= 0 && speed >= MV.slideMinSpeed) {
      slideT = MV.slideDuration; P.vx *= MV.slideBoost; P.vz *= MV.slideBoost; Hcur = PL.slideHeight;
    }
    if (isDown('jump') && P.ground) {
      if (Hcur < PL.height && !collides(P.x, P.y, P.z, PL.height)) Hcur = PL.height;
      P.vy = Math.sqrt(2 * MV.gravityUp * MV.jumpHeight); P.ground = false; slideT = 0;
    }
  }
  if (slideT > 0) {
    slideT -= dt;
    const sp = Math.hypot(P.vx, P.vz), ns = Math.max(0, sp - MV.slideFriction * dt);
    if (sp > 0) { P.vx *= ns / sp; P.vz *= ns / sp; }
    if (wx || wz) { const l = Math.hypot(wx, wz); P.vx += (wx / l) * MV.slideSteer * dt; P.vz += (wz / l) * MV.slideSteer * dt; }
    if (ns < MV.walkSpeed * MV.crouchMultiplier) slideT = 0;
  } else {
    const k = Math.min(1, dt * (P.ground ? MV.groundAccel : MV.airAccel));
    P.vx += (wx - P.vx) * k; P.vz += (wz - P.vz) * k;
  }
  moveAxis(P.vx * dt, 0); moveAxis(0, P.vz * dt);
  if (mantle) return 3;

  const wasGround = P.ground;
  P.vy = Math.max(P.vy - (P.vy > 0 ? MV.gravityUp : MV.gravityDown) * dt, -MV.maxFallSpeed);
  const ny = P.y + P.vy * dt; P.ground = false;
  if (P.vy <= 0) {
    const g = groundAt(P.x, P.y, P.z, ny, wasGround ? MV.groundSnap : 0);
    if (g.h > -Infinity) {
      if (!wasGround) {
        const drop = P.fallTop - g.h;
        if (-P.vy > 6) camLag = Math.min(CAM.landLagMax, -P.vy * CAM.landLagPerSpeed);
        if (settings.fallDamage && drop > MV.fallSafeLevels * LV) takeDamage(Math.round((drop - MV.fallSafeLevels * LV) / LV * MV.fallDamagePerLevel), 'fall');
      }
      if (!wasGround && -P.vy > 5) sfx.land(g.p ? g.p.d.mat : -1);
      P.y = g.h; P.vy = 0; P.ground = true; P.groundPiece = g.p; P.fallTop = P.y;
    } else P.y = ny;
  } else {
    const cap = ceilingAt(P.x, P.y, P.z, ny, Hcur);
    if (cap < Infinity) { P.y = cap; P.vy = 0; } else P.y = ny;
  }
  if (!P.ground) { P.fallTop = Math.max(P.fallTop, P.y); P.groundPiece = null; }
  if (P.y < -40) respawn();
  return Math.hypot(P.vx, P.vz);
}

/* =====================================================================
   PLACEMENT TARGETING  (player cell + camera yaw/pitch, not a ray hit)
   ===================================================================== */
const raycaster = new THREE.Raycaster();
function facing4() { const fx = -Math.sin(yaw), fz = -Math.cos(yaw); return Math.abs(fz) >= Math.abs(fx) ? (fz > 0 ? 0 : 2) : (fx > 0 ? 1 : 3); }
/** The cell/level the player builds from. On a ramp facing up it, that's the next cell up the ramp. */
function baseCell() {
  const i = Math.floor(P.x / T), j = Math.floor(P.z / T);
  let k = Math.max(0, Math.floor((P.y + 0.15) / LV));
  const gp = P.groundPiece;
  if (gp && byId.has(gp.id) && gp.d.kind === 'stairs') {
    const r = rampDir(gp.d);
    if (facing4() === r) return { i: gp.d.i + DIRS[r][0], j: gp.d.j + DIRS[r][1], k: gp.d.k + 1, ramp: true };
    k = gp.d.k;
  }
  return { i, j, k };
}
function targetFor(kind) {
  const b = baseCell(), f = facing4(), fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const d = { kind, i: b.i, j: b.j, k: b.k, orient: 'x', rot: (f + rotOff) % 4, mat: matIdx };
  if (kind === 'wall') {
    const edges = [{ o: 'x', i: b.i, j: b.j + 1, n: [0, 1] }, { o: 'z', i: b.i + 1, j: b.j, n: [1, 0] }, { o: 'x', i: b.i, j: b.j, n: [0, -1] }, { o: 'z', i: b.i, j: b.j, n: [-1, 0] }];
    const e = edges.reduce((a, c) => (c.n[0] * fx + c.n[1] * fz > a.n[0] * fx + a.n[1] * fz ? c : a));
    d.orient = e.o; d.i = e.i; d.j = e.j;
    d.k = b.k + (pitch > BLD.wallLookUp ? 1 : pitch < BLD.wallLookDown ? -1 : 0);
    const dist = e.o === 'x' ? Math.abs(P.z - e.j * T) : Math.abs(P.x - e.i * T);
    if (!b.ramp && dist < BLD.edgeHug) { if (e.o === 'x') d.j += e.n[1]; else d.i += e.n[0]; }
  } else if (kind === 'stairs') {
    // ramp: own cell at foot level rising away; in the air, the cell under your feet; blocked -> cell in front
    if (!b.ramp && !P.ground) { d.i = Math.floor(P.x / T); d.j = Math.floor(P.z / T); d.k = Math.floor(Math.max(0, P.y) / LV); }
    if (!b.ramp && pieces.has(keyOf({ ...d, shape: 0 }))) { d.i += DIRS[f][0]; d.j += DIRS[f][1]; }
  } else {
    const look = pitch < BLD.floorLookDown ? 'here' : pitch > BLD.floorLookUp ? 'up' : 'front';
    if (look === 'front' && !b.ramp) { d.i += DIRS[f][0]; d.j += DIRS[f][1]; }
    if (look === 'up') d.k += 1;
  }
  d.k = Math.max(0, d.k);
  d.shape = (kind !== 'stairs' && !settings.disablePreEdit && preShape[kind] != null) ? preShape[kind] : fullShape(d);
  return d;
}
function placeCheck(d) {
  if (pieces.has(keyOf(d))) return 'occupied';
  if (!supported(d)) return 'unsupported';
  if (mats[d.mat] < BLD.pieceCost) return 'materials';
  return null;
}
const ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), ghostMat);
ghost.visible = false; ghost.renderOrder = 5; scene.add(ghost);
let plan = null, planBad = null;
function updateGhost() {
  plan = null;
  if (!locked || P.dead || mode !== 'build' || (edit && !edit.pre)) { ghost.visible = false; return; }
  plan = edit && edit.pre ? edit.d : targetFor(piece);
  planBad = placeCheck(plan);
  ghost.geometry = getShape(plan).geo;
  ghost.position.set(plan.i * T, plan.k * LV, plan.j * T);
  ghostMat.uniforms.uColor.value.setHex(planBad ? 0xff4a5a : 0x58c4ff); ghost.visible = true;
}
function tryPlace() {
  if (edit && edit.pre) return false;
  if (mode !== 'build' || !locked || P.dead) return false;
  plan = targetFor(piece); planBad = placeCheck(plan);          // always the selected piece, this frame
  if (planBad) return false;
  mats[plan.mat] -= BLD.pieceCost;
  const p = placePiece(plan);
  if (!p) return false;
  netSend({ t: 'p', id: p.id, d: p.d, ts: p.ts, owner: p.owner });
  me.gesture('build'); netSend({ t: 'gest', k: 'build' });
  sfx.place(p.d.mat); updateMatsHud(); scheduleSave();
  gatherNear(); unstick();
  if (settings.resetChoice) { piece = 'wall'; renderHotbar(); }
  return true;
}
function tryRepair() {
  const h = aimHit(camDist + BLD.editRangeTiles * T); const p = h?.piece;
  if (!p || p.world || p.gain > 0 || p.hp >= p.maxHp || (versus && p.owner !== myId)) return;
  const cost = Math.max(1, Math.ceil((p.maxHp - p.hp) / p.maxHp * BLD.repairCostFull));
  if (mats[p.d.mat] < cost) { sfx.error(); return; }
  mats[p.d.mat] -= cost; updateMatsHud();
  p.repair = p.maxHp - p.hp; p.repairRate = p.repair / BLD.repairTime; growing.add(p); sfx.place(p.d.mat);
}

/* ---------- debug grid ---------- */
const gridHelper = new THREE.GridHelper(T * 24, 24, 0xffffff, 0xffffff);
gridHelper.material.transparent = true; gridHelper.material.opacity = 0.35; gridHelper.material.depthWrite = false;
gridHelper.visible = false; scene.add(gridHelper);
const targetCell = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(T, LV, T)), new THREE.LineBasicMaterial({ color: 0xffd23f }));
targetCell.visible = false; scene.add(targetCell);
function updateDebugGrid() {
  gridHelper.visible = !!settings.showGrid; targetCell.visible = !!settings.showGrid && !!plan;
  if (!settings.showGrid) return;
  const lvl = Math.max(0, Math.floor((P.y + 0.15) / LV));
  gridHelper.position.set(Math.round(P.x / T) * T, lvl * LV + 0.03, Math.round(P.z / T) * T);
  if (plan) targetCell.position.set(plan.i * T + T / 2, plan.k * LV + LV / 2, plan.j * T + T / 2);
}

/* =====================================================================
   EDIT MODE  (3x3 walls, 2x2 floors / ramps / cones; drag-select; legality)
   ===================================================================== */
const tileMats = {
  base: new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }),
  hov: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }),
  sel: new THREE.MeshBasicMaterial({ color: 0x1f6fff, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false }),
  bad: new THREE.MeshBasicMaterial({ color: 0xff3048, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false }),
  pick: new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
  line: new THREE.LineBasicMaterial({ color: 0x9fe0ff, transparent: true, opacity: 0.95 }),
};
/** Distance along the aim ray where the player is; hits closer than this are behind the player. */
function aimStart(dir = lookDir) { return Math.max(0, tmpV.set(P.x, P.y + 1.4, P.z).sub(camera.position).dot(dir) - R); }
const tmpV = new THREE.Vector3();
function aimHit(range) {
  raycaster.set(camera.position, lookDir); raycaster.far = range; raycaster.near = aimStart();
  pr.flush(); const h = raycaster.intersectObjects(meshList, false)[0];
  raycaster.near = 0;
  if (!h) return null;
  return { piece: pr.pieceAt(h), point: h.point, dist: h.distance };
}
/** Full (unedited) outline of a piece, so aiming through a window/door still targets it. */
function pieceBox(d) {
  const x0 = d.i * T, y0 = d.k * LV, z0 = d.j * T, wt = CONFIG.grid.wallThickness / 2 + 0.05;
  if (d.kind === 'wall') return d.orient === 'x'
    ? [{ x: x0, y: y0, z: z0 - wt }, { x: x0 + T, y: y0 + LV, z: z0 + wt }]
    : [{ x: x0 - wt, y: y0, z: z0 }, { x: x0 + wt, y: y0 + LV, z: z0 + T }];
  if (d.kind === 'floor') return [{ x: x0, y: y0 - 0.25, z: z0 }, { x: x0 + T, y: y0 + 0.05, z: z0 + T }];
  return [{ x: x0, y: y0, z: z0 }, { x: x0 + T, y: y0 + (d.kind === 'stairs' ? LV : CONFIG.grid.coneHeight), z: z0 + T }];
}
function editTarget() {
  const range = camDist + BLD.editRangeTiles * T + 1, chest = new THREE.Vector3(P.x, P.y + 1.2, P.z);
  const h = aimHit(range), tMin = aimStart();
  let best = h ? { p: h.piece, t: h.dist } : null;
  const seen = new Set(), ci = Math.floor(P.x / T), cj = Math.floor(P.z / T);
  for (let x = ci - 2; x <= ci + 2; x++) for (let z = cj - 2; z <= cj + 2; z++) cellIndex.get(cellKey(x, z))?.forEach(p => {
    if (seen.has(p)) return; seen.add(p);
    const [mn, mx] = pieceBox(p.d), t = rayBox(camera.position, lookDir, mn, mx);
    if (t !== null && t >= tMin && t < range && (!best || t < best.t - 0.01)) best = { p, t };
  });
  if (!best) return null;
  const point = camera.position.clone().addScaledVector(lookDir, best.t);
  if (chest.distanceTo(point) > BLD.editRangeTiles * T) return null;
  const p = best.p;
  if (p.world || (versus && p.owner !== myId)) return null;
  return p;
}
function openEdit() {
  const p = editTarget();
  if (p) return startEdit(p.d, p);
  if (mode === 'build' && !settings.disablePreEdit && piece !== 'stairs') {
    const d = targetFor(piece); d.shape = preShape[piece] ?? fullShape(d);
    return startEdit(d, null);
  }
}
function startEdit(d, p) {
  const n = gridSize(d.kind), sel = selectionFromShape(d);
  const side = d.kind !== 'wall' ? 1 : d.orient === 'x' ? (camera.position.z >= d.j * T ? 1 : -1) : (camera.position.x >= d.i * T ? 1 : -1);
  const group = new THREE.Group(); group.position.set(d.i * T, d.k * LV, d.j * T);
  const quad = q => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]], 3)); return g; };
  // visible tiles are inset; picking uses gap-free quads on the piece's plane so the crosshair always hits a tile
  const tiles = tileQuads(d, side, 0.07).map((q, i) => { const m = new THREE.Mesh(quad(q), tileMats.base); m.renderOrder = 7; group.add(m); return m; });
  const picks = tileQuads(d, side, 0).map((q, i) => { const m = new THREE.Mesh(quad(q), tileMats.pick); m.userData.tile = i; group.add(m); return m; });
  const lp = []; tileQuads(d, side, 0.02).forEach(q => { for (let k = 0; k < 4; k++) lp.push(...q[k], ...q[(k + 1) % 4]); });
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)), tileMats.line);
  lines.renderOrder = 8; group.add(lines);
  scene.add(group); group.updateMatrixWorld(true);
  if (p) { me.gesture('edit'); netSend({ t: 'gest', k: 'edit' }); }
  edit = { piece: p, pre: !p, d: { ...d }, n, sel, painted: false, paint: null, hover: -1, group, tiles, picks, legal: true,
    baseDir: d.kind === 'stairs' ? rampDir(d) : 0 };
  edit.legal = shapeFromSelection(edit.d, sel, edit.baseDir).ok;
  renderHotbar(); $('#editHint').style.display = 'block';
  const how = settings.editRelease === 'off' ? `${bindLabel('edit')} to confirm` : settings.editRelease === 'select' ? 'release to confirm' : `release ${bindLabel('edit')} to confirm`;
  $('#editHint').textContent = `${edit.pre ? 'PRE-EDIT' : 'EDIT'} · drag to select · ${how} · ${bindLabel('resetEdit')} reset`;
}
function closeEdit() {
  if (!edit) return;
  scene.remove(edit.group); edit.group.traverse(o => o.geometry?.dispose()); edit = null;
  $('#editHint').style.display = 'none'; renderHotbar();
}
let flashT = 0;
function confirmEdit() {
  if (!edit) return false;
  const res = shapeFromSelection(edit.d, edit.sel, edit.baseDir);
  if (!res.ok) { sfx.error(); flashT = 0.25; return false; }
  if (edit.pre) preShape[edit.d.kind] = res.shape === fullShape(edit.d) ? null : res.shape;
  else if (edit.piece && res.shape !== edit.piece.d.shape) applyShape(edit.piece, res.shape);
  sfx.confirm();
  closeEdit();
  return true;
}
function resetEdit() {
  if (edit) {
    if (edit.pre) preShape[edit.d.kind] = null;
    else applyShape(edit.piece, fullShape(edit.piece.d));
    closeEdit(); return;
  }
  const p = editTarget();
  if (p && isEdited(p.d)) { applyShape(p, fullShape(p.d)); return; }
  if (mode === 'build' && preShape[piece] != null) { preShape[piece] = null; sfx.edit(); renderHotbar(); }
}
function updateEdit(dt) {
  if (!edit) return;
  if (edit.piece && !byId.has(edit.piece.id)) { closeEdit(); return; }
  if (edit.pre) {
    const d = targetFor(edit.d.kind); d.shape = edit.d.shape;
    if (keyOf(d) !== keyOf(edit.d)) { edit.d = { ...d }; edit.group.position.set(d.i * T, d.k * LV, d.j * T); edit.group.updateMatrixWorld(true); }
  }
  raycaster.set(camera.position, lookDir); raycaster.far = 60;
  const h = raycaster.intersectObjects(edit.picks, false)[0];
  edit.hover = h ? h.object.userData.tile : -1;
  const fireDown = isDown('fire');
  if (edit.hover >= 0) {
    if (firePress) { edit.paint = !edit.sel[edit.hover]; edit.sel[edit.hover] = edit.paint; edit.painted = true; sfx.tile(); }
    else if (fireDown && edit.paint !== null && edit.sel[edit.hover] !== edit.paint) { edit.sel[edit.hover] = edit.paint; edit.painted = true; sfx.tile(); }
  }
  if (!fireDown) edit.paint = null;
  edit.legal = shapeFromSelection(edit.d, edit.sel, edit.baseDir).ok;
  flashT -= dt;
  edit.tiles.forEach((m, i) => m.material = edit.sel[i] ? (!edit.legal || flashT > 0 ? tileMats.bad : tileMats.sel) : i === edit.hover ? tileMats.hov : tileMats.base);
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
  reloadT = w.reload; sfx.reload(); updateAmmo();
}
function worldHit(dir, range) {
  raycaster.set(camera.position, dir); raycaster.far = range; raycaster.near = aimStart(dir);
  pr.flush(); const h = raycaster.intersectObjects(meshList, false)[0]; raycaster.near = 0;
  let best = h ? { dist: h.distance, piece: pr.pieceAt(h), point: h.point } : null;
  if (dir.y < -1e-4) { const t = -(camera.position.y + 0.02) / dir.y; if (t > 0 && t < range && (!best || t < best.dist)) best = { dist: t, piece: null, point: camera.position.clone().addScaledVector(dir, t) }; }
  return best;
}
let shake = 0;
function fireGun() {
  const id = slot, w = WEAPONS[id];
  if (ammo[id] <= 0) { startReload(); return; }
  ammo[id]--; updateAmmo();
  const now = performance.now() / 1000;
  if (now - lastShot > w.firstShotReset) bloom = 0;
  lastShot = now;
  const moving = Math.hypot(P.vx, P.vz) > 1;
  const spread = (w.spread + bloom + (moving ? CONFIG.combat.moveSpreadAdd : 0)) * (aimingNow ? CONFIG.combat.adsSpreadMultiplier : 1)
    * (Hcur < PL.height ? CONFIG.combat.crouchSpreadMultiplier : 1) * (P.ground ? 1 : CONFIG.combat.airSpreadMultiplier);
  bloom = Math.min(w.maxBloom, bloom + w.bloomPerShot);
  const muzzle = new THREE.Vector3(P.x, P.y + 1.3, P.z).addScaledVector(rightV, 0.35).add(new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).multiplyScalar(0.6));
  const fall = d => d <= w.falloffStart ? 1 : d >= w.falloffEnd ? w.falloffMin : 1 - (1 - w.falloffMin) * (d - w.falloffStart) / (w.falloffEnd - w.falloffStart);
  let total = 0, head = false; const ends = [], pieceDmg = new Map();
  for (let n = 0; n < w.pellets; n++) {
    const dir = lookDir.clone().add(new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(spread)).normalize();
    const hit = worldHit(dir, w.range); let dist = hit ? hit.dist : w.range, hitPlayer = false;
    if (versus && remote && !remote.dead) {
      const c = remote.g.position, hh = PL.height * remote.crouch;
      const t = rayBox(camera.position, dir, { x: c.x - R, y: c.y, z: c.z - R }, { x: c.x + R, y: c.y + hh, z: c.z + R });
      if (t !== null && t < dist) {
        dist = t; hitPlayer = true;
        const isHead = (camera.position.y + dir.y * t - c.y) / hh > 0.83;
        total += w.damage * (isHead ? w.headMult : 1) * fall(t); head = head || isHead;
      }
    }
    if (!hitPlayer && hit && hit.piece) { pieceDmg.set(hit.piece, (pieceDmg.get(hit.piece) || 0) + w.buildDamage * fall(dist)); pieceHitPoint = hit.point; if (n < 3) fx.impact(hit.point, hit.piece.d.mat); }
    else if (!hitPlayer && hit && n < 2) fx.impact(hit.point, -1);
    const end = camera.position.clone().addScaledVector(dir, dist); ends.push(end); tracer(muzzle, end);
  }
  pieceDmg.forEach((d, p) => damagePiece(p, d));
  pieceHitPoint = null;
  if (total > 0) {
    total = Math.round(total);
    netSend({ t: 'hit', dmg: total, head }); remote.hit();
    popDamage(remote.g.position.clone().add(new THREE.Vector3(0, PL.height + 0.2, 0)), total, head ? 'head' : remote.sh > 0 ? 'shield' : 'body');
    $('#hitm').classList.toggle('head', head); $('#hitm').style.opacity = 1; setTimeout(() => $('#hitm').style.opacity = 0, 120);
    head ? sfx.head() : sfx.hit();
  }
  sfx.shot(id); muzzleFlash(muzzle, id === 'pump'); fx.shell(muzzle.clone().addScaledVector(rightV, -0.15), rightV);
  shake = Math.max(shake, w.shake);
  netSend({ t: 'shot', w: id, a: muzzle.toArray(), b: ends.map(e => e.toArray()) });
  firingT = 0.15; recoilV += w.kick ?? (w.pellets > 1 ? 0.045 : 0.012);
  if (ammo[id] <= 0) startReload();
}
const flash = new THREE.PointLight(0xffd27a, 0, 6); scene.add(flash);
let flashLife = 0;
function muzzleFlash(pos, big) { flash.position.copy(pos); flash.intensity = 6; flashLife = CONFIG.fx.muzzleFlashTime; fx.flash(pos, big ? 0.9 : 0.55); }
function swingPickaxe() {
  me.gesture('swing'); netSend({ t: 'gest', k: 'swing' }); sfx.swing();
  const reach = camDist + CONFIG.combat.pickaxe.reach;
  if (versus && remote && !remote.dead) {
    const c = remote.g.position, t = rayBox(camera.position, lookDir, { x: c.x - R, y: c.y, z: c.z - R }, { x: c.x + R, y: c.y + PL.height, z: c.z + R });
    if (t !== null && t < reach) {
      const dmg = CONFIG.combat.pickaxe.playerDamage; netSend({ t: 'hit', dmg, head: false });
      popDamage(c.clone().add(new THREE.Vector3(0, PL.height + 0.2, 0)), dmg, remote.sh > 0 ? 'shield' : 'body'); sfx.hit(); return;
    }
  }
  raycaster.set(camera.position, lookDir); raycaster.far = reach;
  pr.flush(); const h = raycaster.intersectObjects([...meshList, ...harvestables], false)[0];
  if (!h) return;
  const hp = h.object.userData.ranges ? pr.pieceAt(h) : null;
  if (hp) { pieceHitPoint = h.point; damagePiece(hp, CONFIG.combat.pickaxe.buildDamage); pieceHitPoint = null; }
  else if (h.object.userData.harvest) {
    const hv = h.object.userData.harvest, amt = hv.mat === 0 ? 8 : 6;
    mats[hv.mat] = Math.min(maxMats(), mats[hv.mat] + amt);
    updateMatsHud(); sfx.harvest(); popDamage(h.point, amt, 'mat');
  }
}
function takeDamage(dmg, kind = 'hit') {
  if (P.dead || roundOver) return;
  if (P.sh > 0 && kind !== 'fall') { const a = Math.min(P.sh, dmg); P.sh -= a; dmg -= a; }
  P.hp -= dmg; me.hit(); $('#flash').style.opacity = 0.5; setTimeout(() => $('#flash').style.opacity = 0, 150); updateHud();
  if (P.hp <= 0) {
    P.dead = true; P.deadT = CONFIG.versus.respawnDelay; if (edit) closeEdit();
    if (versus) { netSend({ t: 'dead' }); onElimination(false); } else toast('You were eliminated', 2000);
  }
}

/* =====================================================================
   VERSUS + NETWORK  (PeerJS, public broker)
   ===================================================================== */
const net = {
  peer: null, conn: null, rtt: 0, offset: 0, pingT: 0, snaps: [], rounds: 5, spawn: 'facing',
  close() { try { this.conn?.close(); this.peer?.destroy(); } catch (e) {} this.conn = this.peer = null; }
};
function netSend(o) {
  if (!net.conn || !net.conn.open) return;
  const c = net.conn, lat = +settings.simLatency;
  if (lat > 0) setTimeout(() => c.open && c.send(o), lat / 2); else c.send(o);
}
const netNow = () => Date.now();
const toLocal = ts => ts - net.offset;   // remote clock -> local clock
const status = h => $('#status').innerHTML = h;
function genCode() { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; return Array.from({ length: 5 }, () => a[Math.floor(Math.random() * a.length)]).join(''); }
function host() {
  if (typeof Peer === 'undefined') return status('Multiplayer library failed to load (check your connection).');
  leaveMatch(); const code = genCode();
  const peer = net.peer = new Peer('buildbox-' + code);
  peer.on('open', () => {
    const link = location.origin + location.pathname + '?join=' + code;
    status(`Room code: <span class="code">${code}</span> <button class="clear" id="copyLink">Copy invite link</button><br><small>Waiting for your friend…</small>`);
    $('#copyLink').onclick = () => { navigator.clipboard?.writeText(link).then(() => toast('Invite link copied')).catch(() => prompt('Copy this link:', link)); };
  });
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
  c.on('data', m => { net.lastRx = Date.now(); const lat = +settings.simLatency; if (lat > 0) setTimeout(() => onData(m), lat / 2); else onData(m); });
  c.on('close', () => { if (net.conn === c) dropOpponent(); });
  net.lastRx = Date.now();
}
function dropOpponent() {
  if (!versus) return;
  toast('Opponent disconnected', 3500); leaveMatch(); status('Opponent disconnected.');
  setLocked(false); if (document.pointerLockElement) document.exitPointerLock();
}
// heartbeat on a timer (keeps running while the tab is in the background)
setInterval(() => {
  if (!versus || !net.conn) return;
  netSend({ t: 'ping', c: Date.now() });
  if (Date.now() - net.lastRx > CONFIG.net.timeout * 1000) dropOpponent();
}, CONFIG.net.pingInterval * 1000);
function buildArena() {
  const n = CONFIG.versus.arenaTiles / 2, w = { world: true, owner: 'W' };
  for (let k = 0; k < CONFIG.versus.arenaLevels; k++) for (let t = -n; t < n; t++) {
    placePiece({ kind: 'wall', orient: 'x', i: t, k, j: -n, mat: 2 }, { ...w, id: `W-xa-${t}-${k}` });
    placePiece({ kind: 'wall', orient: 'x', i: t, k, j: n, mat: 2 }, { ...w, id: `W-xb-${t}-${k}` });
    placePiece({ kind: 'wall', orient: 'z', i: -n, k, j: t, mat: 2 }, { ...w, id: `W-za-${t}-${k}` });
    placePiece({ kind: 'wall', orient: 'z', i: n, k, j: t, mat: 2 }, { ...w, id: `W-zb-${t}-${k}` });
  }
}
let spawnSeed = 0;
function respawn() {
  if (versus) {
    if (net.spawn === 'random' && spawnSeed) {
      let s = spawnSeed + (isHost ? 0 : 7919); const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
      const a = r() * 6.283, d = r() * CONFIG.versus.randomSpawnRadiusTiles * T;
      P.x = Math.floor(Math.cos(a) * d / T) * T + T / 2; P.z = Math.floor(Math.sin(a) * d / T) * T + T / 2; yaw = Math.atan2(P.x, P.z);
    } else { P.x = (isHost ? -1 : 1) * CONFIG.versus.spawnTilesApart / 2 * T; P.z = T / 2; yaw = isHost ? -Math.PI / 2 : Math.PI / 2; }
  } else { P.x = T / 2; P.z = T * 2.5; yaw = 0; }
  P.y = terrainHeight(P.x, P.z); P.vx = P.vz = P.vy = 0; P.hp = CONFIG.combat.health; P.sh = CONFIG.combat.shield; P.dead = false; pitch = -0.1; Hcur = PL.height; P.fallTop = 0;
  for (const k in WEAPONS) ammo[k] = WEAPONS[k].mag;
  reloadT = 0; slideT = 0; mantle = null; updateHud(); updateAmmo();
}
function updateHud() {
  $('#vs').style.display = versus ? 'block' : 'none';
  $('#hpFill').style.width = Math.max(0, P.hp) + '%'; $('#shFill').style.width = Math.max(0, P.sh) + '%';
  $('#score').textContent = `YOU ${myScore}  –  ${oppScore} OPP`;
}
function onElimination(iWon) {
  if (roundOver) return;
  if (iWon) myScore++; else oppScore++;
  roundOver = true; updateHud();
  const target = net.rounds, matchOver = myScore >= target || oppScore >= target;
  $('#banner').textContent = matchOver ? (myScore >= target ? 'VICTORY!' : 'DEFEAT') : iWon ? 'ROUND WON' : 'ROUND LOST';
  $('#banner').style.opacity = 1;
  if (isHost) setTimeout(() => {
    if (!versus) return;
    spawnSeed = 1 + Math.floor(Math.random() * 1e9);
    netSend({ t: 'round', reset: matchOver, seed: spawnSeed }); newRound(matchOver);
  }, matchOver ? 4500 : 2500);
}
function newRound(resetScore) {
  if (!versus) return;
  if (resetScore) myScore = oppScore = 0;
  clearAll(); buildArena(); resetMats(); roundOver = false; $('#banner').style.opacity = 0; respawn(); updateHud();
}
function startVersus(asHost) {
  saveNow(); versus = true; isHost = asHost; myId = asHost ? 'H' : 'G';
  clearAll(); buildArena(); resetMats(); myScore = oppScore = 0; roundOver = false;
  remote = makeChar({ main: 0xe2543a, trim: 0x22252b, pants: 0x3b3027, hair: 0x15151a, skin: 0xc68d63 });
  Object.assign(remote, { dead: false, target: new THREE.Vector3(), yaw: 0, sh: 100, hFrac: 1 }); scene.add(remote.g);
  net.snaps = []; net.rounds = +settings.roundsToWin; net.spawn = settings.spawnMode; spawnSeed = 0;
  if (asHost) { spawnSeed = 1 + Math.floor(Math.random() * 1e9); netSend({ t: 'cfg', rounds: net.rounds, spawn: net.spawn, seed: spawnSeed }); }
  respawn(); setSlot(CONFIG.combat.loadout[0]); setLocked(false); if (document.pointerLockElement) document.exitPointerLock();
  $('#playBtn').textContent = 'FIGHT!'; $('#leaveBtn').style.display = 'inline-block';
  status(`Connected! First to ${net.rounds} wins. Press FIGHT!`);
}
function leaveMatch() {
  const was = versus; net.close();
  if (was) {
    versus = false; myId = 'S'; if (remote) { scene.remove(remote.g); remote = null; }
    clearAll(); loadSolo(); resetMats(); respawn(); setSlot('pickaxe'); $('#banner').style.opacity = 0; roundOver = false;
  }
  $('#playBtn').textContent = 'PLAY SOLO'; $('#leaveBtn').style.display = 'none'; updateHud();
}
function onData(m) {
  if (!versus || !remote) return;
  switch (m.t) {
    case 'ping': netSend({ t: 'pong', c: m.c, s: Date.now() }); break;
    case 'pong': { const now = Date.now(); net.rtt = now - m.c; net.offset = m.s - (m.c + net.rtt / 2); $('#ping').textContent = `${Math.round(net.rtt)} ms`; break; }
    case 'cfg': net.rounds = m.rounds; net.spawn = m.spawn; spawnSeed = m.seed; respawn(); status(`Connected! First to ${net.rounds} wins. Press FIGHT!`); break;
    case 'round': spawnSeed = m.seed; newRound(m.reset); break;
    case 's':
      net.snaps.push({ t: toLocal(m.ts), p: m.p, yaw: m.yaw }); if (net.snaps.length > 40) net.snaps.shift();
      remote.target.set(...m.p); remote.yaw = m.yaw; remote.dead = m.dead; remote.hFrac = m.h; remote.sh = m.sh; Object.assign(remote, { gnd: m.g, vy: m.vy, sl: m.sl, mt: m.mt, pt: m.pt, fi: m.fi }); if (m.item !== remote.item) setHeld(remote, m.item); break;
    case 'p': {
      const ex = pieces.get(keyOf(m.d));
      const ts = toLocal(m.ts);
      if (ex) { if (ex.world || ex.ts < ts || (ex.ts === ts && ex.owner < m.owner)) break; removePiece(ex, { remote: true, silent: true, noCollapse: true }); }
      placePiece(m.d, { id: m.id, owner: m.owner, ts }); sfx.place(m.d.mat, new THREE.Vector3(m.d.i * T + T / 2, m.d.k * LV + 1, m.d.j * T + T / 2));
      break;
    }
    case 'x': { const p = byId.get(m.id); if (p) removePiece(p, { remote: true }); break; }
    case 'd': { const p = byId.get(m.id); if (p) damagePiece(p, m.dmg, { remote: true }); break; }
    case 'e': { const p = byId.get(m.id); if (p) applyShape(p, m.shape, { remote: true }); break; }
    case 'gest': remote.gesture(m.k); break;
    case 'shot': { const a = new THREE.Vector3(...m.a); m.b.forEach(b => tracer(a, new THREE.Vector3(...b))); sfx.shot(m.w, a); fx.flash(a, m.w === 'pump' ? 0.9 : 0.55); break; }
    case 'hit': takeDamage(m.dmg); break;
    case 'dead': onElimination(true); break;
  }
}
$('#hostBtn').addEventListener('click', host);
$('#joinBtn').addEventListener('click', () => join($('#joinCode').value));
$('#joinCode').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') join($('#joinCode').value); });
$('#leaveBtn').addEventListener('click', () => { leaveMatch(); status('Left the match.'); });
$('#clearBtn').addEventListener('click', () => { if (versus) return status('Not available during a match.'); clearAll(); saveNow(); status('Cleared.'); });

/* =====================================================================
   HUD
   ===================================================================== */
const ICONS = {
  pickaxe: '<svg viewBox="0 0 36 36"><path d="M6 12 Q18 2 30 12" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M18 8 L18 32" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>',
  ar: '<svg viewBox="0 0 36 36"><path d="M2 15h24l4-2v5H17l-2 8h-5l2-8H2z" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  pump: '<svg viewBox="0 0 36 36"><path d="M2 16h26v4H11l-2 6H5l2-6H2z" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  smg: '<svg viewBox="0 0 36 36"><path d="M6 14h20v6H18l-1 8h-4l1-8H6z M10 20v6" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  wall: '<svg viewBox="0 0 36 36"><rect x="7" y="4" width="22" height="28" fill="none" stroke="#fff" stroke-width="3"/></svg>',
  floor: '<svg viewBox="0 0 36 36"><path d="M3 22 L18 13 L33 22 L18 31Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>',
  stairs: '<svg viewBox="0 0 36 36"><path d="M4 30 L32 8 V30Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>',
  roof: '<svg viewBox="0 0 36 36"><path d="M18 5 L33 28 H3Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>',
};
function renderHotbar() {
  const weapons = [['pickaxe', 'pickaxe', 'Pickaxe'], ...CONFIG.combat.loadout.map((w, i) => [`slot${i + 1}`, w, w ? WEAPONS[w].name : ''])];
  $('#hotbar').innerHTML = weapons.map(([a, id, label]) => {
    const sel = mode === 'combat' && id && id === slot;
    const am = id && WEAPONS[id] ? `<i>${ammo[id]}</i>` : '';
    return `<div class="slot${sel ? ' sel' : ''}${id ? '' : ' empty'}"><b>${bindLabel(a)}</b>${id ? ICONS[id] : ''}${am}<span>${label}</span></div>`;
  }).join('');
  $('#buildbar').innerHTML = [['wall', 'Wall'], ['floor', 'Floor'], ['stairs', 'Ramp'], ['roof', 'Cone']].map(([a, label]) =>
    `<div class="slot small${mode === 'build' && piece === a ? ' sel' : ''}${preShape[a] != null ? ' pre' : ''}"><b>${bindLabel(a)}</b>${ICONS[a]}<span>${label}</span></div>`).join('');
  $('#buildbar').classList.toggle('active', mode === 'build');
  $('#crosshair').dataset.kind = edit ? 'edit' : mode === 'build' ? 'build' : slot;
  $('#hint').textContent = `Esc – menu  ·  ${bindLabel('wall')}/${bindLabel('floor')}/${bindLabel('stairs')}/${bindLabel('roof')} build  ·  ${bindLabel('edit')} edit  ·  ${bindLabel('resetEdit')} reset`;
  updateAmmo(); updateMatsHud();
}
function updateMatsHud() {
  document.querySelectorAll('.mat').forEach((el, i) => {
    el.classList.toggle('sel', i === matIdx);
    el.querySelector('b').textContent = MAT_NAMES[i];
    el.querySelector('span').textContent = mats[i] === Infinity ? '∞' : Math.floor(mats[i]);
  });
}
function updateAmmo() {
  const el = $('#ammo'), w = WEAPONS[slot];
  if (mode === 'combat' && w) { el.style.display = 'block'; el.innerHTML = reloadT > 0 ? '<small>RELOADING…</small>' : `${ammo[slot]} <small>/ ${w.mag}</small>`; } else el.style.display = 'none';
  document.querySelectorAll('#hotbar .slot i').forEach(e => { const id = e.parentElement && CONFIG.combat.loadout.find(x => x && e.previousElementSibling); void id; });
  const items = document.querySelectorAll('#hotbar .slot');
  CONFIG.combat.loadout.forEach((id, n) => { const i = items[n + 1]?.querySelector('i'); if (i && id) i.textContent = ammo[id]; });
}
function updateBuildHp() {
  const el = $('#bhp');
  if (!settings.showBuildHp || !locked) { el.style.display = 'none'; return; }
  const h = aimHit(camDist + 2 * T);
  if (!h || h.piece.world) { el.style.display = 'none'; return; }
  const p = h.piece;
  el.style.display = 'block';
  el.querySelector('i').style.width = (100 * clamp(p.hp / p.maxHp, 0, 1)) + '%';
  el.querySelector('span').textContent = `${Math.max(0, Math.min(p.maxHp, Math.round(p.hp)))} / ${p.maxHp}${p.gain > 0 ? ' ▲' : ''}`;
}

/* =====================================================================
   SETTINGS UI  (generated from config.js)
   ===================================================================== */
function setBind(action, slotIdx, code) {
  const old = binds[action][slotIdx];
  for (const a in binds) for (let s = 0; s < 2; s++) if ((a !== action || s !== slotIdx) && binds[a][s] === code) binds[a][s] = old;
  binds[action][slotIdx] = code; saveBinds(); renderHotbar(); quickHelp();
}
function endListen() { listening = null; buildSettingsUI(); }
let settingsTab = 'Keybinds';
function buildSettingsUI() {
  const tabs = ['Keybinds', ...new Set(SETTINGS_SCHEMA.map(s => s[0]))];
  $('#setTabs').innerHTML = tabs.map(t => `<div class="tab${t === settingsTab ? ' on' : ''}" data-t="${t}">${t}</div>`).join('');
  $('#setTabs').querySelectorAll('.tab').forEach(el => el.onclick = () => { settingsTab = el.dataset.t; listening = null; buildSettingsUI(); });
  const body = $('#setBody');
  if (settingsTab === 'Keybinds') {
    let html = '<div class="krow head"><span></span><span>Primary</span><span>Secondary</span><span></span></div>', grp = '';
    for (const [a, label, g] of ACTIONS) {
      if (g !== grp) { grp = g; html += `<div class="grp">${g}</div>`; }
      html += `<div class="krow"><span>${label}</span>` + [0, 1].map(s => {
        const on = listening && listening.action === a && listening.slot === s;
        return `<button class="kb${on ? ' listening' : ''}" data-a="${a}" data-s="${s}">${on ? 'Press a key…' : keyLabel(binds[a][s])}</button>`;
      }).join('') + `<button class="kx" data-a="${a}" title="Clear secondary">×</button></div>`;
    }
    body.innerHTML = html;
    body.querySelectorAll('.kb').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); if (listening) { endListen(); return; } listening = { action: b.dataset.a, slot: +b.dataset.s }; buildSettingsUI(); }));
    body.querySelectorAll('.kx').forEach(b => b.addEventListener('click', () => { binds[b.dataset.a][1] = null; saveBinds(); buildSettingsUI(); renderHotbar(); }));
    $('#resetKeys').style.display = 'inline-block';
    return;
  }
  $('#resetKeys').style.display = 'none';
  body.innerHTML = SETTINGS_SCHEMA.filter(s => s[0] === settingsTab).map(([, key, label, type, , extra]) => {
    const v = settings[key];
    if (type === 'toggle') return `<label class="opt"><span>${label}</span><input type="checkbox" data-k="${key}" ${v ? 'checked' : ''}></label>`;
    if (type === 'range') return `<label class="opt"><span>${label} <b data-v="${key}">${(+v).toFixed(extra[2] < 1 ? 2 : 0)}</b></span><input type="range" data-k="${key}" min="${extra[0]}" max="${extra[1]}" step="${extra[2]}" value="${v}"></label>`;
    return `<label class="opt"><span>${label}</span><select data-k="${key}">${extra.map(([val, l]) => `<option value="${val}" ${String(v) === val ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  }).join('');
  body.querySelectorAll('[data-k]').forEach(el => {
    const key = el.dataset.k, sch = SETTINGS_SCHEMA.find(s => s[1] === key);
    el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
      settings[key] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
      if (el.type === 'range') body.querySelector(`[data-v="${key}"]`).textContent = (+el.value).toFixed(sch[5][2] < 1 ? 2 : 0);
      saveSettings(); applySetting(key);
    });
  });
}
function applySetting(key) {
  if (key === 'preset' && CONFIG.presets[settings.preset]) {           // copy preset values into the custom fields
    const q = CONFIG.presets[settings.preset];
    Object.assign(settings, { renderScale: q.renderScale, shadowMode: q.shadows, ao: q.ao, bloom: q.bloom, smaa: q.smaa, grade: q.grade, vignette: q.vignette, grass: q.grass });
    saveSettings(); buildSettingsUI();
  }
  if (['renderScale', 'shadowMode', 'ao', 'bloom', 'smaa', 'grade', 'vignette', 'grass'].includes(key) && settings.preset !== 'custom') { settings.preset = 'custom'; saveSettings(); buildSettingsUI(); }
  if (['preset', 'renderScale', 'shadowMode', 'ao', 'bloom', 'smaa', 'grade', 'vignette', 'grass'].includes(key)) applyGraphics();
  if (key === 'maxMats') resetMats();
  if (key === 'showFps') $('#info').style.display = settings.showFps ? 'block' : 'none';
  if (key === 'editRelease' && edit) closeEdit();
}
$('#settingsBtn').addEventListener('click', () => { buildSettingsUI(); $('#settings').classList.add('open'); });
$('#closeSettings').addEventListener('click', () => { listening = null; $('#settings').classList.remove('open'); });
$('#resetKeys').addEventListener('click', () => { Object.assign(binds, defaultBinds()); saveBinds(); buildSettingsUI(); renderHotbar(); quickHelp(); });
function quickHelp() {
  const k = a => `<kbd>${bindLabel(a)}</kbd>`;
  $('#quick').innerHTML = `${k('wall')} wall ${k('floor')} floor ${k('stairs')} ramp ${k('roof')} cone · ${k('edit')} edit ${k('resetEdit')} reset · ${k('pickaxe')} pickaxe · ${k('slot1')}–${k('slot5')} weapons · ${k('reload')} reload / rotate`;
}

/* =====================================================================
   MAIN LOOP
   ===================================================================== */
let last = performance.now(), lastFrame = 0, sendT = 0, fpsT = 0, fpsN = 0, fps = 0;
const tmp = new THREE.Vector3();
function frame(now) {
  requestAnimationFrame(frame);
  const cap = +settings.fpsCap;
  if (cap > 0 && now - lastFrame < 1000 / cap - 1) return;
  lastFrame = now;
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.05)); last = now;   // rAF time can precede script start
  fpsT += dt; fpsN++; if (fpsT > 0.5) { fps = Math.round(fpsN / fpsT); fpsT = fpsN = 0; }
  if (!paused) step(dt);
}
let paused = false, armLen = CAM.distance, simTime = 0;
/** One simulation + render step. The rAF loop calls this; ?debug tests can call it directly via __bb.tick(). */
function step(dt, draw = true) {

  aimingNow = locked && !P.dead && mode === 'combat' && !!WEAPONS[slot] && isDown('aim') && equipT <= 0;
  const speed = updatePlayer(dt);
  if (P.dead) { P.deadT -= dt; if (P.deadT <= 0 && !versus) respawn(); }
  if (reloadT > 0) { reloadT -= dt; if (reloadT <= 0) { reloadT = 0; if (WEAPONS[slot]) ammo[slot] = WEAPONS[slot].mag; updateAmmo(); } }
  if (equipT > 0) equipT -= dt;
  bloom = Math.max(0, bloom - (WEAPONS[slot]?.bloomRecovery || 0.1) * dt);
  tickPieces(dt); tickCollapse(dt);

  // camera
  const camT = aimingNow ? CAM.adsDistance : Hcur < PL.height ? CAM.crouchDistance : CAM.distance;
  camDist += (camT - camDist) * (1 - Math.exp(-dt / (CAM.adsTime / 3)));
  const fovT = +settings.fov * (aimingNow ? CAM.adsFovMultiplier : 1) + (P.sprinting ? CAM.sprintFovAdd : 0);
  if (Math.abs(camera.fov - fovT) > 0.05) { camera.fov += (fovT - camera.fov) * Math.min(1, dt * 12); camera.updateProjectionMatrix(); }
  recoilV *= Math.exp(-dt / CAM.recoilRecover);
  const ap = clamp(pitch + recoilV, -CAM.pitchLimit, CAM.pitchLimit);            // aim pitch incl. view kick
  lookDir.set(-Math.sin(yaw) * Math.cos(ap), Math.sin(ap), -Math.cos(yaw) * Math.cos(ap));
  { const w = WEAPONS[slot], kind = edit ? 'edit' : mode === 'build' ? 'build' : slot;
    if (w && mode === 'combat') { const sp = (w.spread + bloom + (Math.hypot(P.vx, P.vz) > 1 ? CONFIG.combat.moveSpreadAdd : 0)) * (aimingNow ? CONFIG.combat.adsSpreadMultiplier : 1) * (P.ground ? 1 : CONFIG.combat.airSpreadMultiplier);
      $('#crosshair').style.setProperty('--gap', (4 + sp / Math.tan(camera.fov * Math.PI / 360) * innerHeight / 2).toFixed(1) + 'px'); }
    void kind; }
  rightV.set(Math.cos(yaw), 0, -Math.sin(yaw));
  camLag *= Math.exp(-dt / CAM.landLagTime);
  const pivot = new THREE.Vector3(P.x, P.y + (Hcur < PL.height ? CAM.crouchPivotHeight : CAM.pivotHeight) - camLag, P.z);
  const want = pivot.clone().addScaledVector(lookDir, -camDist).addScaledVector(rightV, aimingNow ? CAM.adsShoulder : CAM.shoulder);
  const toCam = want.clone().sub(pivot), dl = toCam.length(); toCam.normalize();
  raycaster.set(pivot, toCam); raycaster.far = dl + CAM.collisionPadding;
  const ch = raycaster.intersectObjects(meshList, false);
  const hitD = ch.length ? Math.max(CAM.minDistance, ch[0].distance - CAM.collisionPadding) : dl;
  armLen = hitD < armLen ? hitD : armLen + (hitD - armLen) * (1 - Math.exp(-dt / CAM.springOut));   // snap in, ease out
  const use = Math.min(armLen, dl);
  camera.position.copy(pivot).addScaledVector(toCam, use); camera.position.y = Math.max(camera.position.y, terrainHeight(camera.position.x, camera.position.z) + 0.3);
  if (!locked) {                                                   // menu: slow orbit around the player
    menuOrbit += dt * 0.12;
    camera.position.set(P.x + Math.cos(menuOrbit) * 17, P.y + 7, P.z + Math.sin(menuOrbit) * 17);
    camera.lookAt(P.x, P.y + 2, P.z); camera.rotation.order = 'YXZ'; pitch = clamp(pitch, -CAM.pitchLimit, CAM.pitchLimit);
  }
  shake = Math.max(0, shake - shake * CONFIG.fx.shakeDecay * dt);
  if (locked) camera.rotation.set(ap + rnd(-shake, shake), yaw + rnd(-shake, shake), 0);

  // character
  const moving = Math.hypot(P.vx, P.vz) > 0.5;
  // face the camera while building / aiming / shooting / editing, otherwise the movement direction
  if (isDown('fire') || aimingNow) lastActionT = 0.6; else lastActionT -= dt;
  const faceCam = mode === 'build' || !!edit || aimingNow || lastActionT > 0;
  let target = faceCam || !moving ? (faceCam ? yaw : charYaw) : Math.atan2(-P.vx, -P.vz);
  { let df = target - charYaw; df = Math.atan2(Math.sin(df), Math.cos(df)); charYaw += df * (1 - Math.exp(-dt / CAM.turnTime)); }
  me.g.position.set(P.x, P.y, P.z); me.g.rotation.y = charYaw; me.g.visible = use > 0.8;
  firingT = Math.max(0, firingT - dt);
  stepT -= dt * speed; if (P.ground && speed > 1.5 && stepT <= 0) { stepT = CONFIG.audio.stepEvery; sfx.step(P.groundPiece ? P.groundPiece.d.mat : -1); }
  if (actx) { const L = actx.listener, c = camera.position; if (L.positionX) { L.positionX.value = c.x; L.positionY.value = c.y; L.positionZ.value = c.z; L.forwardX.value = lookDir.x; L.forwardY.value = lookDir.y; L.forwardZ.value = lookDir.z; } }
  animChar(me, speed, dt, Hcur / PL.height, { yaw: charYaw, vx: P.vx, vz: P.vz, grounded: P.ground, vy: P.vy, sliding: slideT > 0, mantling: !!mantle, pitch, dead: P.dead, firing: firingT > 0 });

  // remote
  if (remote) {
    const prev = remote.g.position.clone(), rt = Date.now() - CONFIG.net.interpDelay * 1000, S = net.snaps;
    let a = null, bb = null;
    for (let i = S.length - 1; i > 0; i--) if (S[i - 1].t <= rt && S[i].t >= rt) { a = S[i - 1]; bb = S[i]; break; }
    if (a) {
      const f = (rt - a.t) / Math.max(1, bb.t - a.t);
      remote.g.position.set(a.p[0] + (bb.p[0] - a.p[0]) * f, a.p[1] + (bb.p[1] - a.p[1]) * f, a.p[2] + (bb.p[2] - a.p[2]) * f);
      let dy = bb.yaw - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); remote.g.rotation.y = a.yaw + dy * f;
    } else if (S.length) { const l = S[S.length - 1]; remote.g.position.lerp(new THREE.Vector3(...l.p), Math.min(1, dt * 10)); remote.g.rotation.y = l.yaw; }
    const rs = prev.distanceTo(remote.g.position) / Math.max(dt, 0.001);
    const rv = remote.g.position.clone().sub(prev).divideScalar(Math.max(dt, 1e-3));
    animChar(remote, Math.min(rs, 11), dt, remote.hFrac || 1, { yaw: remote.g.rotation.y, vx: rv.x, vz: rv.z, grounded: remote.gnd ?? true, vy: remote.vy, sliding: remote.sl, mantling: remote.mt, pitch: remote.pt || 0, dead: remote.dead, firing: remote.fi });
  }

  // actions
  act -= dt; updateGhost(); updateEdit(dt); updateDebugGrid();
  if (locked && !P.dead && !roundOver && !edit) {
    const fireDown = isDown('fire');
    if (mode === 'build') {
      if (firePress) { if (tryPlace()) act = BLD.turboInterval; else if (planBad) sfx.error(); }
      else if ((fireDown || (settings.buildImmediately && isDown(piece))) && settings.turbo && act <= 0) { if (tryPlace()) act = BLD.turboInterval; }
    } else if (equipT <= 0) {
      if (slot === 'pickaxe') { if ((fireDown || firePress) && act <= 0) { swingPickaxe(); act = CONFIG.combat.pickaxe.interval; } }
      else {
        const w = WEAPONS[slot];
        if (reloadT <= 0 && act <= 0 && (w.auto ? (fireDown || firePress) : firePress)) { fireGun(); act = w.interval; }
      }
    }
  }
  firePress = false; crouchPress = false;
  tickFx(dt); tickDamageNumbers(dt);
  if (flashLife > 0) { flashLife -= dt; if (flashLife <= 0) flash.intensity = 0; }

  // net state
  sendT -= dt;
  if (versus && sendT <= 0) { sendT = 1 / CONFIG.net.sendHz; netSend({ t: 's', ts: Date.now(), p: [P.x, P.y, P.z], yaw: charYaw, item: heldItem(), dead: P.dead, h: Hcur / PL.height, sh: P.sh, g: P.ground, vy: P.vy, sl: slideT > 0, mt: !!mantle, pt: pitch, fi: firingT > 0 }); }

  // world follow + HUD
  world.update(dt, tmpV.set(P.x, P.y, P.z));
  if (occDirty) { occDirty = false; world.setOccupancy([...byId.values()].filter(p => p.d.k === 0 && p.d.kind !== 'wall').map(p => [p.d.i, p.d.j])); }
  updateBuildHp();
  hudHp += (Math.max(0, P.hp) - hudHp) * Math.min(1, dt * 10); hudSh += (Math.max(0, P.sh) - hudSh) * Math.min(1, dt * 10);
  $('#hpText').textContent = Math.round(hudHp); $('#shText').textContent = Math.round(hudSh);
  simTime += dt; pr.update(dt, simTime); ghostMat.uniforms.uTime.value = simTime;
  $('#info').textContent = `${byId.size} pieces · ${fps} fps`;
  if (draw) world.render();
}

/* =====================================================================
   BOOT
   ===================================================================== */
if (DEBUG && (!settings.preset || settings.preset === 'auto')) settings.preset = 'low';   // tests: no benchmark
if (!settings.preset || settings.preset === 'auto') {
  settings.preset = 'medium';                                   // safe default until the benchmark has run
  const run = manager.onLoad; manager.onLoad = () => { run(); setTimeout(() => { autoBenchmark(); applyGraphics(); }, 300); };
}
applyGraphics(); resetMats(); setMat(0); loadSolo(); respawn(); syncHeld(); quickHelp(); updateHud();
$('#info').style.display = settings.showFps ? 'block' : 'none';
{ const j = new URLSearchParams(location.search).get('join'); if (j) { $('#joinCode').value = j; join(j); } }
if (DEBUG) {
  // ---------------------------------------------------------------------------
  // Automation API for tests (only with ?debug). Lets tests drive the game
  // deterministically without pointer lock: pause the real-time loop, then tick.
  // ---------------------------------------------------------------------------
  const codeFor = a => binds[a]?.[0] || binds[a]?.[1] || `__${a}`;
  window.__bb = {
    CONFIG, settings, binds, scene, renderer, camera, world, me,
    start() { gameStarted = true; setLocked(true); },
    pause(v = true) { paused = v; },
    tick(n = 1, dt = 1 / 60) { for (let i = 0; i < n; i++) step(dt, i === n - 1); return this.state(); },
    setLook(y, p) { yaw = y; pitch = p; },
    teleport(x, y, z) { P.x = x; P.y = y; P.z = z; P.vx = P.vz = P.vy = 0; P.ground = false; },
    press(a) { const c = codeFor(a); if (!down.has(c)) { down.add(c); trigger(a); } },
    release(a) { const c = codeFor(a); if (down.delete(c)) release(a); },
    tap(a) { this.press(a); this.release(a); },
    set(key, v) { settings[key] = v; applySetting(key); },
    clear() { clearAll(); resetMats(); },
    place: (d, o = {}) => !!placePiece(d, o),
    damage(id, n) { damagePiece(byId.get(id), n); },
    remove(id) { removePiece(byId.get(id)); },
    shape(id, s) { applyShape(byId.get(id), s); },
    setSel(s) { if (edit) edit.sel = s.slice(); },
    /** Average ms per step and draw calls per frame for the current settings (forces a GPU sync each frame). */
    profile(frames = 60) {
      const gl = renderer.getContext(), px = new Uint8Array(4);
      renderer.info.autoReset = false;
      step(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      renderer.info.reset();
      const t0 = performance.now();
      for (let i = 0; i < frames; i++) { step(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      const ms = (performance.now() - t0) / frames, info = renderer.info.render;
      const r = { ms: +ms.toFixed(2), calls: Math.round(info.calls / frames), tris: Math.round(info.triangles / frames), w: innerWidth, h: innerHeight, pr: renderer.getPixelRatio() };
      renderer.info.autoReset = true; return r;
    },
    netSend, takeDamage, keyOf,
    state() {
      return {
        pos: [P.x, P.y, P.z], vel: [P.vx, P.vy, P.vz], grounded: P.ground, height: Hcur, sliding: slideT > 0, mantling: !!mantle,
        yaw, pitch, mode, piece, slot, mats: [...mats], hp: P.hp, shield: P.sh, dead: P.dead, equip: equipT, ammo: { ...ammo },
        camDist, camPos: camera.position.toArray(), fov: camera.fov,
        plan: plan && { ...plan, key: keyOf(plan), bad: planBad },
        pieces: [...byId.values()].filter(p => !p.world).map(p => ({ id: p.id, key: p.key, kind: p.d.kind, cell: [p.d.i, p.d.k, p.d.j], orient: p.d.orient, rot: p.d.rot,
          mat: p.d.mat, hp: p.hp, maxHp: p.maxHp, building: p.gain > 0, shape: p.d.shape, owner: p.owner })),
        edit: edit && { kind: edit.d.kind, pre: edit.pre, target: edit.piece?.id, sel: [...edit.sel], legal: edit.legal, hover: edit.hover },
        versus, score: [myScore, oppScore], roundOver, ping: net.rtt, collapsing: collapsing.length,
        render: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures },
        fps,
      };
    },
  };
}
requestAnimationFrame(frame);
