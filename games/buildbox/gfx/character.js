// =============================================================================
// gfx/character.js — animated player character.
// Model: "RobotExpressive" by Tomás Laulhé (Quaternius), CC0 (assets/CREDITS.md).
// Weapons and all procedural layers (aim, crouch, strafe, gestures) are original.
// =============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from '../config.js';

const UPPER = /Abdomen|Torso|Neck|Head|Shoulder|Arm|Palm|Middle|Thumb|Index|Ring/;
let gltf = null;
const waiting = [];
export function loadCharacterAsset(manager) {
  new GLTFLoader(manager).load('assets/models/RobotExpressive.glb', g => { gltf = g; waiting.splice(0).forEach(f => f()); });
}

/* ---------------- original low-poly weapons (attached to the right palm) */
function weapons() {
  const M = (c, r = 0.5, m = 0.2) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const box = (w, h, d, mat, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); b.position.set(x, y, z); b.castShadow = true; return b; };
  const dark = M(0x23262d, 0.45, 0.5), steel = M(0x9aa5b1, 0.3, 0.8), wood = M(0x8a5a2b, 0.8, 0);
  const grp = parts => { const g = new THREE.Group(); parts.forEach(p => g.add(p)); return g; };
  const pickaxe = grp([box(0.06, 0.95, 0.06, wood, 0, 0.1, 0), box(0.62, 0.1, 0.1, steel, 0, 0.55, 0), box(0.12, 0.14, 0.12, M(0xf2b632), 0, 0.55, 0)]);
  const ar = grp([box(0.1, 0.17, 0.72, dark, 0, 0, -0.15), box(0.08, 0.22, 0.1, dark, 0, -0.17, 0.02), box(0.06, 0.06, 0.34, steel, 0, 0.02, -0.66),
    box(0.08, 0.28, 0.12, M(0x2f6fd6), 0, -0.21, -0.22), box(0.05, 0.08, 0.22, M(0xf2b632), 0, 0.13, -0.1)]);
  const pump = grp([box(0.09, 0.15, 0.55, M(0x5a3a22, 0.8, 0), 0, -0.02, 0.05), box(0.07, 0.07, 0.85, steel, 0, 0.03, -0.58), box(0.12, 0.11, 0.24, dark, 0, -0.04, -0.42)]);
  const smg = grp([box(0.1, 0.16, 0.46, M(0x30343c), 0, 0, -0.1), box(0.07, 0.32, 0.08, dark, 0, -0.21, -0.16), box(0.05, 0.05, 0.2, steel, 0, 0.03, -0.42), box(0.05, 0.07, 0.16, M(0x3fd08a), 0, 0.12, -0.05)]);
  return { pickaxe, ar, pump, smg };
}

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), ID = new THREE.Quaternion();
/** Rotate `bone` (world space) so the bone->child direction points along `dir`, blended by w. */
function aimBone(bone, child, dir, w) {
  if (!bone || !child || w <= 0) return;
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(v1); child.getWorldPosition(v2);
  const cur = v2.sub(v1).normalize();
  q1.setFromUnitVectors(cur, dir); q1.slerp(ID, 1 - w);
  bone.getWorldQuaternion(q2); q3.copy(q1).multiply(q2);
  bone.parent.getWorldQuaternion(q1).invert(); bone.quaternion.copy(q1.multiply(q3));
}

export class Character {
  constructor(colors) {
    this.g = new THREE.Group(); this.colors = colors; this.item = 'pickaxe'; this.ready = false;
    this.base = null; this.state = 'idle'; this.dead = false; this.hitT = 0; this.landT = 0; this.wasGround = true;
    this.weapons = weapons();
    if (gltf) this.build(); else waiting.push(() => this.build());
  }
  build() {
    const model = this.model = SkeletonUtils.clone(gltf.scene);
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model, true), h = box.max.y - box.min.y;   // precise: skinned vertices
    model.scale.setScalar(CONFIG.player.height / h); model.rotation.y = Math.PI;
    model.traverse(o => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true;
        if (o.isSkinnedMesh) o.frustumCulled = false;            // bind-pose bounds ignore the rig's internal scale
        o.material = (Array.isArray(o.material) ? o.material : [o.material]).map(m => {
          const c = m.clone();
          if (m.name === 'Main') c.color.set(this.colors.main);
          if (m.name === 'Grey') c.color.set(this.colors.trim);
          c.roughness = 0.55; c.metalness = 0.15; return c;
        });
        if (o.material.length === 1) o.material = o.material[0];
      }
    });
    this.bones = {}; model.traverse(o => { if (o.isBone) this.bones[o.name] = o; });
    this.g.add(model); this.g.updateMatrixWorld(true);
    const palm = this.bones.Palm2R, ws = palm.getWorldScale(new THREE.Vector3()).x;   // the rig has its own internal scale
    for (const k in this.weapons) {
      const w = this.weapons[k]; palm.add(w); w.visible = false;
      w.scale.setScalar(1 / ws);                                   // keep weapons metre-sized
      if (k === 'pickaxe') { w.rotation.set(Math.PI / 2, 0, 0); w.position.set(0, 0, 0); }
      else { w.rotation.set(Math.PI / 2, Math.PI, 0); w.position.set(0, 0.05 / ws, 0.1 / ws); }
    }
    this.mixer = new THREE.AnimationMixer(model);
    const clip = n => gltf.animations.find(a => a.name === n);
    this.actions = {};
    for (const [k, n] of [['idle', 'Idle'], ['walk', 'Walking'], ['run', 'Running'], ['jump', 'Jump'], ['death', 'Death'], ['mantle', 'WalkJump']]) this.actions[k] = this.mixer.clipAction(clip(n));
    for (const k of ['jump', 'death', 'mantle']) { this.actions[k].setLoop(THREE.LoopOnce); this.actions[k].clampWhenFinished = true; }
    // upper-body additive gesture from the punch clip
    const punch = clip('Punch').clone(); punch.tracks = punch.tracks.filter(t => UPPER.test(t.name));
    THREE.AnimationUtils.makeClipAdditive(punch);
    this.gestureAct = this.mixer.clipAction(punch); this.gestureAct.blendMode = THREE.AdditiveAnimationBlendMode;
    this.gestureAct.setLoop(THREE.LoopOnce); this.gestureAct.clampWhenFinished = false;
    this.play('idle', 0); this.ready = true; this.setItem(this.item);
  }
  play(name, fade = 0.15) {
    const next = this.actions[name]; if (!next || this.base === next) return;
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (this.base) this.base.fadeOut(fade);
    this.base = next; this.state = name;
  }
  setItem(item) {
    this.item = item;
    for (const k in this.weapons) this.weapons[k].visible = item === k;
  }
  gesture(kind) { if (!this.ready || this.dead) return; const a = this.gestureAct; a.reset(); a.timeScale = kind === 'build' ? 2.2 : kind === 'edit' ? 2.6 : 1.4; a.setEffectiveWeight(kind === 'swing' ? 1 : 0.6).play(); }
  hit() { this.hitT = 0.25; }
  /**
   * s: { speed, forward (-1..1 move dir vs facing), strafe (-1..1), grounded, vy, crouch (0..1 height frac), sliding, mantling,
   *      aim (0..1), pitch, dead, firing }
   */
  update(dt, s) {
    if (!this.ready) return;
    if (s.dead) { if (!this.dead) { this.dead = true; this.play('death', 0.1); } this.mixer.update(dt); return; }
    if (this.dead) { this.dead = false; this.actions.death.stop(); this.base = null; this.play('idle', 0); }
    // locomotion state
    let target = 'idle';
    if (s.mantling) target = 'mantle';
    else if (!s.grounded && (s.vy > 1 || !this.wasGround)) target = 'jump';
    else if (s.speed > 4.9) target = 'run';
    else if (s.speed > 0.4) target = 'walk';
    if (target === 'jump' && this.state !== 'jump' && s.grounded) target = 'idle';
    this.play(target);
    if (target === 'walk') this.actions.walk.timeScale = Math.sign(s.forward || 1) * Math.max(0.6, s.speed / 2.4);
    if (target === 'run') this.actions.run.timeScale = Math.sign(s.forward || 1) * Math.max(0.8, s.speed / 6.2);
    if (!this.wasGround && s.grounded) this.landT = 0.18;
    this.wasGround = s.grounded;
    this.mixer.update(dt);

    // procedural layers (after the mixer)
    const B = this.bones, m = this.model;
    const crouch = 1 - s.crouch, k = crouch / 0.36;                       // 0 standing .. ~1 crouched
    m.position.y = -(crouch * 0.55 + (this.landT > 0 ? this.landT * 0.4 : 0));
    this.landT = Math.max(0, this.landT - dt);
    if (k > 0.05) for (const side of ['L', 'R']) {
      B['UpperLeg' + side].rotation.x -= 0.9 * k; B['LowerLeg' + side].rotation.x += 1.5 * k;
    }
    m.rotation.x = s.sliding ? -0.35 : 0;
    // strafe: lower body turns toward the move direction, torso keeps facing the camera
    const strafeYaw = s.speed > 0.4 ? Math.atan2(s.strafe, Math.max(0.2, Math.abs(s.forward))) * 0.8 : 0;
    B.Hips.rotation.y += strafeYaw; B.Abdomen.rotation.y -= strafeYaw;
    // hit react
    if (this.hitT > 0) { B.Torso_1.rotation.x += Math.sin(this.hitT * 40) * 0.12; this.hitT -= dt; }
    // arms: hold weapon pointed along the aim direction
    const gun = this.item === 'ar' || this.item === 'pump' || this.item === 'smg';
    if (gun) {
      this.g.updateMatrixWorld(true);
      const fwd = v1.set(0, Math.sin(s.pitch), -Math.cos(s.pitch)).applyQuaternion(this.g.getWorldQuaternion(q1)).normalize().clone();
      const w = 0.85;
      aimBone(B.UpperArmR, B.LowerArmR, fwd, w); aimBone(B.LowerArmR, B.Palm2R, fwd, w);
      const side = v2.set(-0.55, Math.sin(s.pitch) * 0.6, -1).applyQuaternion(this.g.getWorldQuaternion(q1)).normalize().clone();
      aimBone(B.UpperArmL, B.LowerArmL, side, w * 0.8); aimBone(B.LowerArmL, B.Palm2L, fwd, w * 0.8);
      if (s.firing) B.Torso_1.rotation.x -= 0.04;
    } else if (this.item === 'build') {
      B.Head.rotation.x -= s.pitch * 0.4;
    }
  }
}
