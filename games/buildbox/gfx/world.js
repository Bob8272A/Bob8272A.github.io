// =============================================================================
// gfx/world.js — environment, terrain, grass, props, shadows and post FX.
// Textures/HDRI are CC0 (Poly Haven, see assets/CREDITS.md); everything else is
// generated here.
// =============================================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { CONFIG } from '../config.js';

const G = CONFIG.gfx;
export const ARENA_R = G.arenaRadius;

/* ------------------------------------------------------------------ terrain height */
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function hash(x, z) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi, u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z) { let s = 0, a = 1, f = 1, t = 0; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, z * f); t += a; a *= 0.5; f *= 2.03; } return s / t; }
/** Ground height in metres. Flat (0) inside the arena so builds snap cleanly. */
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  if (r < ARENA_R) return 0;
  const hill = smooth(ARENA_R, ARENA_R + 80, r), mount = smooth(330, 560, r);
  return hill * fbm(x * 0.011, z * 0.011) * 22 + mount * (fbm(x * 0.0035 + 7, z * 0.0035) * 160 + 30);
}

/* ------------------------------------------------------------------ shared GLSL */
const NOISE = /* glsl */`
float w_hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float w_noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(w_hash(i), w_hash(i + vec2(1, 0)), u.x), mix(w_hash(i + vec2(0, 1)), w_hash(i + vec2(1, 1)), u.x), u.y); }`;

export class World {
  constructor(renderer, scene, camera, manager) {
    Object.assign(this, { renderer, scene, camera, manager });
    this.time = 0; this.csm = null; this.csmMats = new Set(); this.receivers = new Set(); this.quality = null;
    this.sunDir = new THREE.Vector3(...G.sunDir).normalize();
    this.windUniform = { value: 0 };
    this.buildSky(); this.buildLights(); this.buildTerrain(); this.buildProps(); this.buildGrass(); this.loadEnv();
  }

  /* ---------------- sky: painted gradient dome + soft clouds, sun matched to the light */
  buildSky() {
    const sky = this.sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { sunDir: { value: this.sunDir }, uTime: this.windUniform },
      vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w;}',
      fragmentShader: `varying vec3 vP;uniform vec3 sunDir;uniform float uTime;${NOISE}
        void main(){vec3 d=normalize(vP);float h=clamp(d.y,0.,1.);
          vec3 hor=vec3(.86,.93,1.),mid=vec3(.47,.71,.98),top=vec3(.2,.45,.9);
          vec3 c=mix(hor,mid,smoothstep(0.,.22,h));c=mix(c,top,smoothstep(.2,.95,h));
          vec2 cuv=d.xz/(d.y+.25)*1.6+vec2(uTime*.004,0.);
          float cl=smoothstep(.55,.85,w_noise(cuv*2.)*.6+w_noise(cuv*5.3)*.3+w_noise(cuv*11.)*.1)*smoothstep(.02,.25,d.y);
          c=mix(c,vec3(1.),cl*.85);
          float s=max(dot(d,sunDir),0.);c+=vec3(1.,.9,.7)*(pow(s,1200.)*4.+pow(s,14.)*.25);
          if(d.y<0.)c=hor;gl_FragColor=vec4(c,1.);}`
    }));
    sky.renderOrder = -2; sky.frustumCulled = false; this.scene.add(sky);
    this.scene.fog = new THREE.Fog(G.fogColor, G.fogNear, G.fogFar);
  }
  buildLights() {
    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x86a35a, G.hemiIntensity);
    this.sun = new THREE.DirectionalLight(0xfff0d4, G.sunIntensity);
    Object.assign(this.sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 220 });
    this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.hemi, this.sun, this.sun.target);
  }
  loadEnv() {
    const pm = new THREE.PMREMGenerator(this.renderer);
    new RGBELoader(this.manager).load('assets/hdri/sky_1k.hdr', t => {
      this.scene.environment = pm.fromEquirectangular(t).texture; this.scene.environmentIntensity = G.envIntensity;
      t.dispose(); pm.dispose();
    });
  }

  /* ---------------- terrain */
  tex(url, srgb, rep = 1) {
    const t = new THREE.TextureLoader(this.manager).load(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(rep, rep);
    return t;
  }
  buildTerrain() {
    const S = 1800, N = 200, geo = new THREE.PlaneGeometry(S, S, N, N); geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, terrainHeight(x, z) - 0.02); uv.setXY(i, x / G.grassTile, z / G.grassTile); }
    geo.computeVertexNormals();
    const T = 'assets/terrain/';
    const mat = this.terrainMat = new THREE.MeshStandardMaterial({
      map: this.tex(T + 'leafy_grass_diff_1k.jpg', true), normalMap: this.tex(T + 'leafy_grass_nor_gl_1k.jpg'), roughnessMap: this.tex(T + 'leafy_grass_rough_1k.jpg'),
      normalScale: new THREE.Vector2(0.8, 0.8), color: new THREE.Color(G.grassTint),
    });
    const u = { tMud: { value: this.tex(T + 'brown_mud_leaves_01_diff_1k.jpg', true) }, tRock: { value: this.tex(T + 'rocky_terrain_02_diff_1k.jpg', true) }, uArena: { value: ARENA_R } };
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWP; varying vec3 vWN; uniform sampler2D tMud; uniform sampler2D tRock; uniform float uArena;${NOISE}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          float slope = 1. - clamp(vWN.y, 0., 1.);
          float n = w_noise(vWP.xz * .025) * .7 + w_noise(vWP.xz * .11) * .3;
          float r = length(vWP.xz);
          float mudW = smoothstep(.58, .78, n) * mix(.35, 1., smoothstep(uArena - 20., uArena + 20., r));
          float rockW = clamp(smoothstep(.22, .45, slope) + smoothstep(70., 130., vWP.y), 0., 1.);
          vec3 mud = texture2D(tMud, vMapUv * .6).rgb, rock = texture2D(tRock, vMapUv * .35).rgb;
          // stylize: remap the photo grass to a bright painted green ramp, keep its detail as value variation
          float gl = dot(diffuseColor.rgb, vec3(.3, .59, .11));
          vec3 paint = mix(vec3(.16, .42, .1), vec3(.52, .8, .26), smoothstep(.12, .55, gl)) * (.9 + n * .2);
          vec3 grassC = mix(diffuseColor.rgb, paint, .72);
          diffuseColor.rgb = mix(mix(grassC, mix(mud, vec3(.55, .42, .26), .4), mudW * .8), rock * vec3(.95, .93, .9), rockW);`);
    };
    const m = this.terrain = new THREE.Mesh(geo, mat); m.receiveShadow = true; this.scene.add(m); this.receivers.add(mat);
  }

  /* ---------------- props: instanced trees, rocks, bushes with wind sway */
  windMaterial(params, amount) {
    const mat = new THREE.MeshStandardMaterial(params);
    mat.onBeforeCompile = sh => {
      sh.uniforms.uTime = this.windUniform;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz; float sway = sin(uTime * 1.4 + ip.x * .07 + ip.z * .05) * ${amount.toFixed(3)} * max(0., position.y);
            transformed.x += sway; transformed.z += sway * .6;
          #endif`);
    };
    mat.customProgramCacheKey = () => 'wind' + amount;
    return mat;
  }
  buildProps() {
    let s = 4242; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const blob = (n, rad, seed) => {
      const parts = []; let q = seed; const rr = () => (q = (q * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < n; i++) { const g = new THREE.IcosahedronGeometry(rad * (0.7 + rr() * 0.5), 1); g.translate((rr() - .5) * rad * 1.3, rr() * rad * .9, (rr() - .5) * rad * 1.3); parts.push(g); }
      const g = mergeGeometries(parts); const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const k = 1 + (Math.sin(p.getX(i) * 3.1 + p.getY(i) * 2.3) * .06); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
      g.computeVertexNormals(); return g;
    };
    const place = (count, rMin, rMax, avoidArena) => {
      const out = [];
      for (let n = 0; n < count; n++) {
        const a = r() * Math.PI * 2, d = rMin + r() * (rMax - rMin), x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (avoidArena && Math.hypot(x, z) < ARENA_R * 0.82) continue;
        out.push([x, terrainHeight(x, z), z, 0.75 + r() * 0.7, r() * Math.PI * 2]);
      }
      return out;
    };
    const inst = (geo, mat, list, yOff = 0, harvest = null) => {
      const m = new THREE.InstancedMesh(geo, mat, list.length), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3();
      list.forEach(([x, y, z, sc, rot], i) => { Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot); M.compose(V.set(x, y + yOff * sc, z), Q, new THREE.Vector3(sc, sc, sc)); m.setMatrixAt(i, M); });
      m.castShadow = true; m.receiveShadow = true; m.userData.harvest = harvest; this.scene.add(m); m.computeBoundingSphere(); return m;
    };
    const trees = place(G.treeCount, ARENA_R * 0.75, 330, true);
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.5, 4.2, 7); trunkGeo.translate(0, 2.1, 0);
    const canopyGeo = blob(5, 2.1, 77); canopyGeo.translate(0, 5.4, 0);
    const pineGeo = mergeGeometries([new THREE.ConeGeometry(2.6, 4.2, 8).translate(0, 4.6, 0), new THREE.ConeGeometry(2.0, 3.4, 8).translate(0, 6.6, 0), new THREE.ConeGeometry(1.3, 2.6, 8).translate(0, 8.3, 0)]);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6e4a2e, roughness: 0.95 });
    const leafMat = this.windMaterial({ color: 0x5fae42, roughness: 0.8, flatShading: true }, 0.035);
    const pineMat = this.windMaterial({ color: 0x2f8b4d, roughness: 0.85, flatShading: true }, 0.025);
    const half = Math.floor(trees.length / 2);
    this.harvestables = [
      inst(trunkGeo, trunkMat, trees, 0, { mat: 0 }),
      inst(canopyGeo, leafMat, trees.slice(0, half), 0, { mat: 0 }),
      inst(pineGeo, pineMat, trees.slice(half), 0, { mat: 0 }),
    ];
    const rockGeo = new THREE.DodecahedronGeometry(1, 1), rp = rockGeo.attributes.position;
    for (let i = 0; i < rp.count; i++) { const k = 0.8 + vnoise(rp.getX(i) * 2.3 + 5, rp.getZ(i) * 2.3 + rp.getY(i)) * 0.4; rp.setXYZ(i, rp.getX(i) * k * 1.3, rp.getY(i) * k * 0.75, rp.getZ(i) * k); }
    rockGeo.computeVertexNormals();
    const rockMat = new THREE.MeshStandardMaterial({ map: this.tex('assets/terrain/rocky_terrain_02_diff_1k.jpg', true, 0.5), color: 0xb9b2a8, roughness: 0.95, flatShading: true });
    this.harvestables.push(inst(rockGeo, rockMat, place(G.rockCount, 30, 320, true), 0.25, { mat: 1 }));
    inst(blob(3, 0.9, 13), this.windMaterial({ color: 0x4f9f3b, roughness: 0.85, flatShading: true }, 0.05), place(G.bushCount, 20, 300, true), 0.2);
    [trunkMat, leafMat, pineMat, rockMat].forEach(m => this.receivers.add(m));
  }

  /* ---------------- grass: wrapped instanced field around the camera, wind + distance fade */
  buildGrass() {
    const max = G.grassMax, S = G.grassField;
    const blade = new THREE.InstancedBufferGeometry();
    const segs = 4, pos = [], idx = [];
    for (let i = 0; i <= segs; i++) { const t = i / segs, w = 0.055 * (1 - t) ** 0.7 + 0.004; pos.push(-w, t, 0, w, t, 0); }
    for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    blade.setIndex(idx); blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const off = new Float32Array(max * 2), rnd = new Float32Array(max * 2);
    for (let i = 0; i < max; i++) { off[i * 2] = Math.random() * S; off[i * 2 + 1] = Math.random() * S; rnd[i * 2] = Math.random(); rnd[i * 2 + 1] = Math.random(); }
    blade.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 2)); blade.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 2));
    blade.instanceCount = 0;
    this.occ = new THREE.DataTexture(new Uint8Array(128 * 128), 128, 128, THREE.RedFormat, THREE.UnsignedByteType); this.occ.needsUpdate = true;
    const fog = this.scene.fog;
    this.grassMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uCenter: { value: new THREE.Vector2() }, uS: { value: S }, uTime: this.windUniform, uOcc: { value: this.occ }, uTile: { value: CONFIG.grid.tile },
        uSun: { value: this.sunDir }, uFogColor: { value: fog.color }, uFogNear: { value: fog.near }, uFogFar: { value: fog.far }, uArena: { value: ARENA_R } },
      vertexShader: `attribute vec2 aOffset; attribute vec2 aRand; uniform vec2 uCenter; uniform float uS; uniform float uTime; uniform sampler2D uOcc; uniform float uTile; uniform float uArena;
        varying float vH; varying float vFog; varying float vShade;
        void main(){
          vec2 base = uCenter - uS * .5; vec2 wp = base + mod(aOffset - base, uS);
          vec2 cell = floor(wp / uTile) + 64.;
          float occ = (cell.x < 0. || cell.y < 0. || cell.x > 127. || cell.y > 127.) ? 0. : texture2D(uOcc, (cell + .5) / 128.).r;
          float d = length(wp - uCenter);
          float k = (1. - smoothstep(uS * .32, uS * .5, d)) * smoothstep(1.2, 2.6, d) * (1. - step(.5, occ)) * (1. - smoothstep(uArena - 6., uArena + 4., length(wp)));
          float h = (.16 + aRand.x * .22) * k, a = aRand.y * 6.2832;
          vec3 p = position; p.y *= h;
          float c = cos(a), s = sin(a); p.xz = vec2(p.x * c, p.x * s);
          float bend = p.y * p.y * (1.6 * sin(uTime * 1.9 + wp.x * .35 + wp.y * .21) + 1.0);
          p.x += bend * .55; p.z += bend * .3;
          vH = position.y; vShade = .75 + aRand.x * .35;
          vec4 mv = viewMatrix * vec4(wp.x + p.x, p.y, wp.y + p.z, 1.);
          vFog = -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; varying float vH; varying float vFog; varying float vShade;
        void main(){ vec3 base = vec3(.14, .38, .08), tip = vec3(.56, .86, .28);
          vec3 c = mix(base, tip, vH) * vShade * 1.05;
          c = mix(c, uFogColor, smoothstep(uFogNear, uFogFar, vFog));
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    });
    this.grass = new THREE.Mesh(blade, this.grassMat); this.grass.frustumCulled = false; this.scene.add(this.grass);
  }
  /** Mark cells covered by ground-level floors/ramps/cones so grass doesn't grow through builds. */
  setOccupancy(cells) {
    const d = this.occ.image.data; d.fill(0);
    for (const [i, j] of cells) { const x = i + 64, y = j + 64; if (x >= 0 && y >= 0 && x < 128 && y < 128) d[y * 128 + x] = 255; }
    this.occ.needsUpdate = true;
  }

  /* ---------------- quality */
  setQuality(q, extraReceivers = []) {
    this.quality = q;
    const pr = Math.min(devicePixelRatio, q.maxDpr) * q.renderScale;
    this.renderer.setPixelRatio(pr); this.renderer.setSize(innerWidth, innerHeight);
    this.grass.geometry.instanceCount = Math.floor(G.grassMax * q.grass); this.grass.visible = q.grass > 0;
    // shadows (keep existing cascades if nothing about them changed)
    const csmKey = q.shadows === 'csm' ? `${q.cascades}|${q.shadowRes}` : null;
    const keepCsm = this.csm && this.csmKey === csmKey;
    if (keepCsm) { this.buildPost(q); return; }
    if (this.csm) { this.csm.remove(); this.csm.dispose(); this.csm = null; }
    this.csmKey = csmKey;
    for (const m of this.csmMats) {
      delete m.defines.USE_CSM; delete m.defines.CSM_CASCADES; m.onBeforeCompile = m.userData.ownOBC || (() => {});
      const ok = m.userData.ownKey; m.customProgramCacheKey = () => ok; m.dispose(); m.needsUpdate = true;   // drop cached programs
    }
    this.csmMats.clear();
    this.renderer.shadowMap.enabled = q.shadows !== 'off';
    this.sun.castShadow = q.shadows === 'basic'; this.sun.visible = q.shadows !== 'csm';
    this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; this.sun.shadow.mapSize.set(q.shadowRes, q.shadowRes);
    if (q.shadows === 'csm') {
      this.csm = new CSM({ maxFar: G.csmFar, cascades: q.cascades, mode: 'practical', parent: this.scene, shadowMapSize: q.shadowRes,
        lightDirection: this.sunDir.clone().negate(), camera: this.camera, lightIntensity: G.sunIntensity, lightMargin: 120 });
      this.csm.fade = true;
      this.csm.lights.forEach(l => { l.color.set(0xfff0d4); l.shadow.bias = -0.0002; l.shadow.normalBias = 0.04; });
      for (const m of [...this.receivers, ...extraReceivers]) {
        if (m.userData.ownOBC === undefined) {
          m.userData.ownOBC = m.onBeforeCompile;
          // the base-class key is the hook's source text, which is identical for every chained hook -> use a per-material id
          m.userData.ownKey = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey() : m.uuid;
        }
        const own = m.userData.ownOBC; this.csm.setupMaterial(m); const csmOBC = m.onBeforeCompile;
        m.onBeforeCompile = (sh, r) => { csmOBC(sh, r); own && own(sh, r); };
        const k = 'csm' + q.cascades + '|' + m.userData.ownKey; m.customProgramCacheKey = () => k;   // chained hooks must not share programs
        m.dispose(); m.needsUpdate = true; this.csmMats.add(m);
      }
    }
    this.buildPost(q);
  }
  buildPost(q) {
    this.composer?.dispose?.(); this.composer = null; this.gtao = null;
    if (!q.post) return;
    const pr = this.renderer.getPixelRatio(), w = innerWidth, h = innerHeight;
    const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: q.smaa ? 0 : 4 });
    const c = this.composer = new EffectComposer(this.renderer, rt);
    c.setPixelRatio(pr); c.setSize(w, h);
    c.addPass(new RenderPass(this.scene, this.camera));
    if (q.ao) {
      const g = this.gtao = new GTAOPass(this.scene, this.camera, w, h);
      g.blendIntensity = G.aoIntensity; g.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1 });
      const orig = g.render.bind(g);
      g.render = (...a) => { const gv = this.grass.visible, sv = this.sky.visible; this.grass.visible = false; this.sky.visible = false; orig(...a); this.grass.visible = gv; this.sky.visible = sv; };
      c.addPass(g);
    }
    if (q.bloom) c.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), G.bloomStrength, 0.45, G.bloomThreshold));
    c.addPass(new OutputPass());
    if (q.grade) c.addPass(this.gradePass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uSat: { value: G.gradeSaturation }, uCon: { value: G.gradeContrast }, uWarm: { value: G.gradeWarmth }, uVig: { value: q.vignette ? G.vignette : 0 } },
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uSat, uCon, uWarm, uVig; varying vec2 vUv;
        void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 x = c.rgb;
          float l = dot(x, vec3(.2126, .7152, .0722)); x = mix(vec3(l), x, uSat);
          x = (x - .5) * uCon + .5; x *= vec3(1. + uWarm, 1. + uWarm * .35, 1. - uWarm * .6);
          float v = smoothstep(.85, .25, length(vUv - .5) * 1.25); x *= mix(1., v, uVig);
          gl_FragColor = vec4(clamp(x, 0., 1.), c.a); }`,
    }));
    if (q.smaa) c.addPass(new SMAAPass(w * pr, h * pr));
  }
  resize() { if (this.quality) this.setQuality(this.quality); }

  /* ---------------- per frame */
  update(dt, focus) {
    this.time += dt; this.windUniform.value = this.time;
    this.sky.position.copy(this.camera.position);
    this.grassMat.uniforms.uCenter.value.set(this.camera.position.x, this.camera.position.z);
    if (this.csm) this.csm.update();
    else { this.sun.position.copy(focus).addScaledVector(this.sunDir, 90); this.sun.target.position.copy(focus); }
  }
  render() { if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera); }
}
