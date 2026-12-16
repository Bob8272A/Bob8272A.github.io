// =============================================================================
// BuildBox CONFIG — every tunable number lives here.
//
// Units: 1 world unit = 1 metre. Battle-royale style numbers are written in
// centimetres through cm() so they map 1:1 (512 cm tile, 384 cm level, ...).
// Speeds are metres / second, times are seconds, angles are radians.
// =============================================================================
export const SCALE = 0.01;               // cm -> world units
export const cm = v => v * SCALE;

export const CONFIG = {
  grid: {
    tile: cm(512),            // horizontal cell size
    level: cm(384),           // vertical level height
    wallThickness: cm(24),
    floorThickness: cm(20),
    rampThickness: cm(24),
    coneHeight: cm(192),      // cone peak above its base
    frameBeam: cm(30),        // visual frame beam width (no gameplay effect)
  },

  player: {
    height: cm(185),
    crouchHeight: cm(120),
    slideHeight: cm(100),
    radius: cm(38),
    stepUp: cm(45),           // max ledge you walk up without jumping
  },

  move: {
    walkSpeed: 4.5,           // m/s
    sprintMultiplier: 1.3,
    crouchMultiplier: 0.6,
    adsMultiplier: 0.6,
    groundAccel: 45,          // higher = snappier start/stop (near-instant like the BR builder)
    airAccel: 3.5,            // air control
    jumpHeight: 1.5,          // m (about 40% of a wall)
    gravityUp: 26,            // gravity while rising (quick rise)
    gravityDown: 20,          // gravity while falling (slightly floatier)
    maxFallSpeed: 45,
    groundSnap: 0.5,          // keeps you glued to ramps when running down
    slideMinSpeed: 5.0,       // need at least this speed to start a slide
    slideBoost: 1.12,
    slideDuration: 0.9,
    slideFriction: 3.0,
    slideSteer: 2.0,
    mantleMinRise: 0.5,
    mantleMaxRise: 2.3,       // ledges up to ~ 0.6 walls above your feet
    mantleDuration: 0.22,
    mantleReach: 0.45,
    fallSafeLevels: 3,        // no fall damage under 3 levels
    fallDamagePerLevel: 25,
  },

  camera: {
    distance: 2.6,
    shoulder: 0.65,           // + = camera right of the player (player shows left of centre)
    pivotHeight: 1.55,
    crouchPivotHeight: 1.1,
    crouchDistance: 2.35,
    adsDistance: 1.25,
    adsShoulder: 0.5,
    adsFovMultiplier: 0.82,
    sprintFovAdd: 3,
    collisionPadding: 0.25,
    minDistance: 0.4,
    pitchLimit: 1.45,
    recoilRecover: 0.11,      // view-kick recovery time constant (s)
    turnTime: 0.035,          // character turn smoothing (~0.1 s to 95%)
    adsTime: 0.15,            // time to zoom in/out
    springOut: 0.12,          // camera arm eases back out after a collision (snaps in instantly)
    landLagTime: 0.12, landLagMax: 0.18, landLagPerSpeed: 0.012,
  },

  build: {
    pieceCost: 10,
    turboInterval: 0.05,
    // pitch thresholds (radians, + = looking up) that decide the target level/cell
    wallLookUp: 0.62,
    wallLookDown: -0.75,
    floorLookDown: -0.55,
    floorLookUp: 0.62,
    rampLookDown: -0.35,
    edgeHug: cm(12),          // closer than this to the facing edge -> next edge
    editRangeTiles: 1.5,
    equipTime: 0.15,
    repairTime: 1.0,
    repairCostFull: 10,       // materials to repair a piece from 0 to full
    collapseDelay: 0.15,      // unsupported pieces fall this long after losing support
  },

  // [startHP, maxHP, secondsToFull] per material: wood, stone, metal
  pieceHealth: {
    wall:  [[90, 150, 4.0], [99, 300, 11.5], [110, 500, 24.5]],
    other: [[84, 140, 3.5], [93, 280, 12.0], [100, 460, 25.0]],
  },

  combat: {
    health: 100,
    shield: 100,
    adsSpreadMultiplier: 0.45,
    crouchSpreadMultiplier: 0.75,
    airSpreadMultiplier: 2.0,
    moveSpreadAdd: 0.012,
    pickaxe: { buildDamage: 50, playerDamage: 20, interval: 0.55, reach: 2.4 },
    weapons: {
      ar:   { name: 'Assault Rifle', mag: 30, interval: 0.18, damage: 32, headMult: 1.5, pellets: 1,
              spread: 0.0, bloomPerShot: 0.0065, maxBloom: 0.045, bloomRecovery: 0.08, firstShotReset: 0.35,
              reload: 2.3, auto: true, buildDamage: 32, falloffStart: 40, falloffEnd: 120, falloffMin: 0.7, range: 250, shake: 0.002 },
      pump: { name: 'Pump Shotgun', mag: 5, interval: 0.9, damage: 9.5, headMult: 2.0, pellets: 10,
              spread: 0.055, bloomPerShot: 0, maxBloom: 0, bloomRecovery: 1, firstShotReset: 0,
              reload: 2.8, auto: false, buildDamage: 10, falloffStart: 6, falloffEnd: 25, falloffMin: 0.35, range: 60, shake: 0.018 },
      smg:  { name: 'SMG', mag: 30, interval: 0.075, damage: 16, headMult: 1.75, pellets: 1,
              spread: 0.012, bloomPerShot: 0.003, maxBloom: 0.04, bloomRecovery: 0.1, firstShotReset: 0.3,
              reload: 2.0, auto: true, buildDamage: 26, falloffStart: 15, falloffEnd: 60, falloffMin: 0.6, range: 150, shake: 0.0015 },
    },
    loadout: ['ar', 'pump', 'smg', null, null],   // hotbar slots 1-5
  },

  versus: {
    respawnDelay: 3,
    spawnTilesApart: 3,
    arenaTiles: 8,            // arena is arenaTiles x arenaTiles cells, centred on origin
    arenaLevels: 2,
    randomSpawnRadiusTiles: 3.5,
  },

  net: {
    sendHz: 30,
    interpDelay: 0.1,         // seconds of interpolation buffer for the opponent
    pingInterval: 1.0,
    timeout: 15,              // seconds without any message before the opponent counts as disconnected
  },

  gfx: {
    arenaRadius: 110,         // flat, buildable ground; hills start outside this
    sunDir: [0.45, 0.62, 0.35],
    sunIntensity: 3.0, hemiIntensity: 0.6, envIntensity: 0.7,
    fogColor: 0xd3e6f6, fogNear: 180, fogFar: 900,
    grassTile: 6, grassTint: 0xe2f2c6,
    treeCount: 190, rockCount: 120, bushCount: 240,
    grassMax: 70000, grassField: 72,
    csmFar: 180, aoIntensity: 0.9,
    bloomStrength: 0.32, bloomThreshold: 0.95,
    gradeSaturation: 1.28, gradeContrast: 1.07, gradeWarmth: 0.04, vignette: 0.35,
  },

  audio: { master: 0.9, stepEvery: 2.2 },   // stepEvery: metres between footsteps

  fx: {
    damageNumberTime: 0.8,
    muzzleFlashTime: 0.05,
    tracerTime: 0.08,
    shakeDecay: 10,
  },
};

// -----------------------------------------------------------------------------
// Graphics quality presets (Settings -> Graphics). shadows: off | basic | csm
// -----------------------------------------------------------------------------
CONFIG.presets = {
  low:    { renderScale: 0.8, maxDpr: 1,    shadows: 'off',   shadowRes: 1024, cascades: 2, ao: false, bloom: false, smaa: false, grade: false, vignette: false, grass: 0.2,  post: false },
  medium: { renderScale: 1,   maxDpr: 1.25, shadows: 'basic', shadowRes: 2048, cascades: 2, ao: false, bloom: true,  smaa: true,  grade: true,  vignette: true,  grass: 0.35, post: true },
  high:   { renderScale: 1,   maxDpr: 1.5,  shadows: 'csm',   shadowRes: 2048, cascades: 2, ao: true,  bloom: true,  smaa: true,  grade: true,  vignette: true,  grass: 0.7,  post: true },
  epic:   { renderScale: 1,   maxDpr: 2,    shadows: 'csm',   shadowRes: 2048, cascades: 3, ao: true,  bloom: true,  smaa: true,  grade: true,  vignette: true,  grass: 1,    post: true },
};
// first-launch benchmark: ms per frame measured at High picks the preset
CONFIG.benchmark = { epicMs: 6, highMs: 11, mediumMs: 20 };

// -----------------------------------------------------------------------------
// Default keybinds: [id, label, group, primary, secondary]
// A common PC layout: Q wall, F floor (Mouse 4 too), C ramp, V cone,
// E edit (G too), T reset edit, R rotate/reload, X pickaxe, 1-5 weapons.
// -----------------------------------------------------------------------------
export const ACTIONS = [
  ['forward', 'Move forward', 'Movement', 'KeyW', null],
  ['back', 'Move backward', 'Movement', 'KeyS', null],
  ['left', 'Move left', 'Movement', 'KeyA', null],
  ['right', 'Move right', 'Movement', 'KeyD', null],
  ['jump', 'Jump', 'Movement', 'Space', null],
  ['sprint', 'Sprint (walk if sprint-by-default is on)', 'Movement', 'ShiftLeft', null],
  ['crouch', 'Crouch / slide', 'Movement', 'ControlLeft', null],

  ['fire', 'Fire / place / select edit tiles', 'Combat', 'Mouse0', null],
  ['aim', 'Aim down sights / change material in build mode', 'Combat', 'Mouse2', null],
  ['reload', 'Reload / rotate ramp in build mode', 'Combat', 'KeyR', null],
  ['pickaxe', 'Pickaxe', 'Combat', 'KeyX', null],
  ['slot1', 'Weapon slot 1', 'Combat', 'Digit1', null],
  ['slot2', 'Weapon slot 2', 'Combat', 'Digit2', null],
  ['slot3', 'Weapon slot 3', 'Combat', 'Digit3', null],
  ['slot4', 'Weapon slot 4', 'Combat', 'Digit4', null],
  ['slot5', 'Weapon slot 5', 'Combat', 'Digit5', null],

  ['wall', 'Wall', 'Building', 'KeyQ', 'F1'],
  ['floor', 'Floor', 'Building', 'KeyF', 'Mouse3'],
  ['stairs', 'Ramp', 'Building', 'KeyC', 'F3'],
  ['roof', 'Cone', 'Building', 'KeyV', 'F4'],
  ['build', 'Toggle build mode / last weapon', 'Building', null, null],
  ['edit', 'Edit / confirm edit', 'Building', 'KeyE', 'KeyG'],
  ['resetEdit', 'Reset edit / reset building', 'Building', 'KeyT', null],
  ['repair', 'Repair building', 'Building', 'KeyH', null],
  ['cycleMat', 'Change material', 'Building', null, null],
  ['wood', 'Wood', 'Building', 'F5', null],
  ['brick', 'Stone', 'Building', 'F6', null],
  ['metal', 'Metal', 'Building', 'F7', null],

  ['respawn', 'Respawn (solo)', 'Other', 'KeyP', null],
  ['debugGrid', 'Toggle debug grid', 'Other', 'F8', null],
];

// -----------------------------------------------------------------------------
// Settings schema: [section, key, label, type, default, extra]
// type: toggle | range ([min,max,step]) | select ([[value,label], ...])
// -----------------------------------------------------------------------------
export const SETTINGS_SCHEMA = [
  ['Building', 'turbo', 'Turbo building', 'toggle', true],
  ['Building', 'buildImmediately', 'Place piece on key press (build immediately)', 'toggle', false],
  ['Building', 'editRelease', 'Confirm edit on release', 'select', 'select', [['off', 'Off'], ['select', 'On (release Select)'], ['edit', 'On (release Edit key)']]],
  ['Building', 'resetChoice', 'Reset building choice (back to Wall after placing)', 'toggle', false],
  ['Building', 'disablePreEdit', 'Disable pre-edit', 'toggle', false],
  ['Building', 'buildSens', 'Build mode sensitivity multiplier', 'range', 1, [0.2, 3, 0.05]],
  ['Building', 'editSens', 'Edit mode sensitivity multiplier', 'range', 0.8, [0.2, 3, 0.05]],
  ['Building', 'showGrid', 'Show build grid', 'toggle', false],
  ['Building', 'showBuildHp', 'Show structure HP', 'toggle', true],

  ['Mouse', 'sensX', 'Sensitivity X', 'range', 1, [0.1, 4, 0.05]],
  ['Mouse', 'sensY', 'Sensitivity Y', 'range', 1, [0.1, 4, 0.05]],
  ['Mouse', 'adsSens', 'ADS sensitivity multiplier', 'range', 0.65, [0.1, 2, 0.05]],
  ['Mouse', 'invertY', 'Invert Y', 'toggle', false],
  ['Mouse', 'rawInput', 'Raw input (unadjusted movement, if supported)', 'toggle', true],
  ['Mouse', 'wheelCycle', 'Mouse wheel cycles weapons', 'toggle', true],

  ['Game', 'sprintDefault', 'Sprint by default', 'toggle', true],
  ['Game', 'fallDamage', 'Fall damage', 'toggle', false],
  ['Game', 'maxMats', 'Max materials', 'select', '999', [['500', '500'], ['999', '999'], ['inf', 'Infinite']]],
  ['Game', 'mantle', 'Mantling', 'toggle', true],
  ['Game', 'slide', 'Sliding', 'toggle', true],
  ['Game', 'roundsToWin', 'Rounds to win (1v1, host decides)', 'select', '5', [['1', '1'], ['3', '3'], ['5', '5'], ['7', '7'], ['10', '10']]],
  ['Game', 'spawnMode', '1v1 spawns (host decides)', 'select', 'facing', [['facing', 'Facing each other, 3 tiles apart'], ['random', 'Random']]],
  ['Game', 'simLatency', 'Simulated network latency, ms (testing)', 'range', 0, [0, 300, 10]],

  ['Graphics', 'preset', 'Quality preset', 'select', 'auto', [['auto', 'Auto (benchmark)'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['epic', 'Epic'], ['custom', 'Custom']]],
  ['Graphics', 'fov', 'Field of view', 'range', 80, [60, 110, 1]],
  ['Graphics', 'renderScale', 'Render scale', 'range', 1, [0.5, 1, 0.05]],
  ['Graphics', 'shadowMode', 'Shadows', 'select', 'csm', [['off', 'Off'], ['basic', 'Basic'], ['csm', 'Cascaded']]],
  ['Graphics', 'ao', 'Ambient occlusion (GTAO)', 'toggle', true],
  ['Graphics', 'bloom', 'Bloom', 'toggle', true],
  ['Graphics', 'smaa', 'Anti-aliasing (SMAA)', 'toggle', true],
  ['Graphics', 'grade', 'Colour grading', 'toggle', true],
  ['Graphics', 'vignette', 'Vignette', 'toggle', true],
  ['Graphics', 'grass', 'Grass density', 'range', 0.7, [0, 1, 0.05]],
  ['Graphics', 'fpsCap', 'FPS cap', 'select', '0', [['30', '30'], ['60', '60'], ['120', '120'], ['144', '144'], ['240', '240'], ['0', 'Unlocked']]],
  ['Graphics', 'showFps', 'FPS / frame-time counter', 'toggle', true],
];
