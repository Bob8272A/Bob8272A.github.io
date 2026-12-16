// =============================================================================
// gfx/hero.js — original stylized humanoid with a fully procedural animation
// system (no external rig). Designed at 1.85 m. Same API as the old Character:
//   g, ready, crouch, setItem(item), gesture(kind), hit(), update(dt, s)
// =============================================================================
import * as THREE from 'three';
import { CONFIG } from '../config.js';

const DOWN = new THREE.Vector3(0, -1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), q1 = new THREE.Quaternion();
const sm = (cur, tgt, dt, t = 0.08) => cur + (tgt - cur) * (1 - Math.exp(-dt / t));
const limb = (r, len) => new THREE.CapsuleGeometry(r, len, 6, 12).translate(0, -len / 2, 0);   // pivot at the top joint

function weapons(M) {
  const box = (w, h, d, mat, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); b.position.set(x, y, z); b.castShadow = true; return b; };
  const dark = M(0x23262d, 0.45, 0.5), steel = M(0x9aa5b1, 0.3, 0.8), wood = M(0x8a5a2b, 0.8, 0);
  const grp = parts => { const g = new THREE.Group(); parts.forEach(p => g.add(p)); return g; };
  // guns: grip at local (0,-0.12,0.02), foregrip at (0,-0.06,-0.36), barrel toward -z
  return {
    pickaxe: grp([box(0.05, 0.95, 0.05, wood, 0, 0.3, 0), box(0.62, 0.09, 0.09, steel, 0, 0.75, 0), box(0.12, 0.13, 0.12, M(0xf2b632), 0, 0.75, 0)]),
    ar: grp([box(0.09, 0.16, 0.7, dark, 0, 0, -0.15), box(0.07, 0.2, 0.09, dark, 0, -0.13, 0.04), box(0.055, 0.055, 0.32, steel, 0, 0.02, -0.64),
      box(0.07, 0.24, 0.1, M(0x2f6fd6), 0, -0.17, -0.2), box(0.045, 0.07, 0.2, M(0xf2b632), 0, 0.12, -0.1), box(0.07, 0.1, 0.24, dark, 0, -0.01, 0.3)]),
    pump: grp([box(0.085, 0.14, 0.42, M(0x5a3a22, 0.8, 0), 0, -0.03, 0.22), box(0.065, 0.065, 0.85, steel, 0, 0.03, -0.42), box(0.11, 0.1, 0.22, dark, 0, -0.05, -0.34), box(0.07, 0.18, 0.08, dark, 0, -0.12, 0.05)]),
    smg: grp([box(0.09, 0.15, 0.44, M(0x30343c), 0, 0, -0.08), box(0.065, 0.3, 0.075, dark, 0, -0.2, -0.12), box(0.05, 0.05, 0.2, steel, 0, 0.03, -0.4),
      box(0.045, 0.06, 0.15, M(0x3fd08a), 0, 0.11, -0.04), box(0.06, 0.16, 0.08, dark, 0, -0.12, 0.08)]),
  };
}

export class Hero {
  constructor(colors = {}) {
    this.g = new THREE.Group(); this.ready = true; this.item = 'pickaxe'; this.crouch = 1;
    const c = { jacket: colors.main ?? 0x23b5a8, accent: colors.trim ?? 0xf1f1f1, pants: colors.pants ?? 0x2c3550, skin: colors.skin ?? 0xe9b98d,
      hair: colors.hair ?? 0x3b2416, boots: colors.boots ?? 0x2b2522, glove: colors.glove ?? 0x2f333b };
    const M = (col, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: col, roughness: r, metalness: m });
    const mt = { jacket: M(c.jacket, 0.62), accent: M(c.accent, 0.5), pants: M(c.pants, 0.78), skin: M(c.skin, 0.55), hair: M(c.hair, 0.7),
      boots: M(c.boots, 0.7), glove: M(c.glove, 0.6), dark: M(0x15171c, 0.4), white: M(0xffffff, 0.3) };
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; };
    const node = (p, x, y, z) => { const o = new THREE.Object3D(); o.position.set(x, y, z); p.add(o); return o; };

    const root = this.root = new THREE.Group(); root.scale.setScalar(CONFIG.player.height / 1.85); this.g.add(root);
    const hips = this.hips = node(root, 0, 0.98, 0);
    hips.add(mesh(new THREE.CapsuleGeometry(0.15, 0.13, 6, 12).rotateZ(Math.PI / 2).scale(1, 1, 0.8), mt.pants));
    hips.add(mesh(new THREE.TorusGeometry(0.165, 0.028, 6, 18).rotateX(Math.PI / 2).scale(1, 1, 0.78), mt.dark, 0, 0.07, 0));
    hips.add(mesh(new THREE.BoxGeometry(0.07, 0.06, 0.03), M(0xf2b632, 0.3, 0.7), 0, 0.07, -0.13));
    const spine = this.spine = node(hips, 0, 0.1, 0);
    const chest = this.chest = node(spine, 0, 0.2, 0);
    chest.add(mesh(new THREE.CapsuleGeometry(0.19, 0.2, 8, 16).scale(1.18, 1, 0.78), mt.jacket));
    chest.add(mesh(new THREE.TorusGeometry(0.11, 0.035, 8, 16).rotateX(Math.PI / 2), mt.accent, 0, 0.2, 0));
    chest.add(mesh(new THREE.BoxGeometry(0.05, 0.34, 0.02), mt.accent, 0.06, -0.02, -0.15));               // zip stripe
    chest.add(mesh(new THREE.BoxGeometry(0.3, 0.36, 0.14).translate(0, 0, 0), M(0x5b4a3a, 0.8), 0, 0.0, 0.2)); // backpack
    chest.add(mesh(new THREE.BoxGeometry(0.22, 0.12, 0.06), M(0x6e5a46, 0.8), 0, -0.1, 0.29));
    const neck = node(chest, 0, 0.24, 0), head = this.head = node(neck, 0, 0.05, 0);
    head.add(mesh(new THREE.SphereGeometry(0.135, 20, 16).scale(1, 1.1, 1), mt.skin, 0, 0.1, 0));
    head.add(mesh(new THREE.SphereGeometry(0.145, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), mt.hair, 0, 0.115, 0.012));
    head.add(mesh(new THREE.BoxGeometry(0.2, 0.05, 0.08).rotateX(-0.3), mt.hair, 0, 0.2, -0.1));                // fringe
    for (const s of [-1, 1]) {
      head.add(mesh(new THREE.SphereGeometry(0.019, 8, 8), mt.dark, s * 0.048, 0.11, -0.123));
      head.add(mesh(new THREE.BoxGeometry(0.045, 0.01, 0.01), mt.hair, s * 0.048, 0.145, -0.125));
      head.add(mesh(new THREE.SphereGeometry(0.025, 8, 8).scale(0.6, 1, 0.8), mt.skin, s * 0.135, 0.1, 0));       // ears
    }
    head.add(mesh(new THREE.SphereGeometry(0.02, 8, 8), mt.skin, 0, 0.08, -0.14));                               // nose
    // arms
    this.arm = {};
    for (const [k, s] of [['L', -1], ['R', 1]]) {
      const shoulder = node(chest, s * 0.235, 0.13, 0);
      shoulder.add(mesh(new THREE.SphereGeometry(0.078, 12, 10), mt.jacket));
      const upper = node(shoulder, 0, 0, 0); upper.add(mesh(limb(0.062, 0.21), mt.jacket));
      const elbow = node(upper, 0, -0.28, 0); elbow.add(mesh(limb(0.052, 0.2), mt.skin));
      elbow.add(mesh(new THREE.CylinderGeometry(0.062, 0.058, 0.06, 12), mt.accent, 0, -0.17, 0));           // cuff
      const hand = node(elbow, 0, -0.27, 0); hand.add(mesh(new THREE.SphereGeometry(0.06, 12, 10).scale(0.9, 1.15, 0.85), mt.glove));
      this.arm[k] = { shoulder, upper, elbow, hand, s };
    }
    // legs
    this.leg = {};
    for (const [k, s] of [['L', -1], ['R', 1]]) {
      const thigh = node(hips, s * 0.1, -0.06, 0); thigh.add(mesh(limb(0.086, 0.33), mt.pants));
      const knee = node(thigh, 0, -0.43, 0); knee.add(mesh(limb(0.072, 0.32), mt.pants));
      knee.add(mesh(new THREE.SphereGeometry(0.06, 10, 8).scale(1, 1, 0.6), mt.accent, 0, -0.02, -0.06));        // knee pad
      const foot = node(knee, 0, -0.43, 0); foot.add(mesh(new THREE.CapsuleGeometry(0.066, 0.13, 6, 10).rotateX(Math.PI / 2), mt.boots, 0, -0.005, -0.045));
      this.leg[k] = { thigh, knee, foot, s };
    }
    // weapons
    this.w = weapons(M);
    this.gunAnchor = node(chest, 0.15, 0.04, -0.34);
    for (const k of ['ar', 'pump', 'smg']) { this.gunAnchor.add(this.w[k]); this.w[k].visible = false; }
    this.arm.R.hand.add(this.w.pickaxe); this.w.pickaxe.rotation.set(-1.2, 0, 0); this.w.pickaxe.position.set(0, -0.02, 0);
    this.ph = 0; this.t = 0; this.gest = null; this.hitT = 0; this.deadT = 0; this.landT = 0; this.wasGround = true; this.recoil = 0;
    this.k = { run: 0, move: 0, air: 0, crouch: 0, slide: 0, mantle: 0, aim: 0 };
    this.setItem('pickaxe');
  }
  setItem(item) { this.item = item; for (const k in this.w) this.w[k].visible = item === k; }
  gesture(kind) { this.gest = { kind, t: 0, dur: kind === 'swing' ? 0.42 : kind === 'edit' ? 0.2 : 0.24 }; }
  hit() { this.hitT = 0.25; }

  /** Point a limb node (hanging along -Y) from world point a toward world point b. */
  point(n, a, b) { v4.copy(b).sub(a).normalize(); n.parent.getWorldQuaternion(q1).invert(); v4.applyQuaternion(q1); n.quaternion.setFromUnitVectors(DOWN, v4); }
  /** Analytic two-bone IK for an arm, with a pole direction for the elbow. */
  ik(A, target, pole) {
    const sc = this.root.scale.x, a = 0.28 * sc, b = 0.27 * sc;
    A.shoulder.updateWorldMatrix(true, false); A.shoulder.getWorldPosition(v1);
    const dir = v2.copy(target).sub(v1); const d = Math.min(Math.max(dir.length(), 0.01), (a + b) * 0.999); dir.normalize();
    const along = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - along * along));
    const p = v3.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    const E = v1.clone().addScaledVector(dir, along).addScaledVector(p, h), Tc = v1.clone().addScaledVector(dir, d);
    A.upper.quaternion.identity(); A.elbow.quaternion.identity();
    this.point(A.upper, v1, E); A.upper.updateWorldMatrix(false, true); this.point(A.elbow, E, Tc);
  }

  update(dt, s) {
    this.t += dt; const K = this.k, gun = ['ar', 'pump', 'smg'].includes(this.item);
    // ---- smoothed state weights
    const crouchK = Math.min(1, Math.max(0, (1 - s.crouch) / 0.35));
    K.move = sm(K.move, Math.min(1, s.speed / 3), dt); K.run = sm(K.run, Math.min(1, Math.max(0, (s.speed - 3) / 3)), dt, 0.12);
    K.air = sm(K.air, s.grounded || s.mantling ? 0 : 1, dt, 0.07); K.crouch = sm(K.crouch, s.sliding ? 0 : crouchK, dt, 0.07);
    K.slide = sm(K.slide, s.sliding ? 1 : 0, dt, 0.06); K.mantle = sm(K.mantle, s.mantling ? 1 : 0, dt, 0.05); K.aim = sm(K.aim, gun ? 1 : 0, dt, 0.06);
    if (!this.wasGround && s.grounded) this.landT = 0.16;
    this.wasGround = s.grounded; this.landT = Math.max(0, this.landT - dt);
    // ---- death
    const R = this.root;
    if (s.dead) { this.deadT = Math.min(1, this.deadT + dt * 2.2); } else this.deadT = Math.max(0, this.deadT - dt * 4);
    R.rotation.x = this.deadT * this.deadT * 1.45; R.position.y = 0;
    // ---- gait phase (backpedal runs it backwards)
    const stride = 1.5 + 0.5 * K.run;
    this.ph += dt * s.speed / stride * Math.PI * 2 * (s.forward < -0.3 ? -1 : 1);
    const ph = this.ph, mv = K.move * (1 - K.air) * (1 - K.slide), sn = Math.sin(ph), cs = Math.cos(ph);
    // ---- legs (FK)
    const strafe = s.speed > 0.4 ? Math.atan2(s.strafe, Math.max(0.25, Math.abs(s.forward))) * 0.75 : 0;
    const legA = 0.45 + 0.45 * K.run, kneeB = 0.6 + 0.8 * K.run;
    for (const L of [this.leg.L, this.leg.R]) {
      const p = L === this.leg.L ? sn : -sn, c = L === this.leg.L ? cs : -cs;
      let th = p * legA * mv, kn = -(0.08 + kneeB * Math.max(0, c) * mv);
      th += K.crouch * 1.05; kn -= K.crouch * 1.9;                                           // crouch
      th = th * (1 - K.air) + K.air * (L === this.leg.L ? 0.75 : 0.15); kn = kn * (1 - K.air) - K.air * (L === this.leg.L ? 1.3 : 0.5);   // tuck
      if (K.slide > 0.01) { th = th * (1 - K.slide) + K.slide * (L === this.leg.R ? 1.45 : 0.55); kn = kn * (1 - K.slide) - K.slide * (L === this.leg.R ? 0.15 : 1.6); }
      th += this.landT * 2.5; kn -= this.landT * 4;
      L.thigh.rotation.set(th, 0, L.s * 0.04); L.knee.rotation.set(kn, 0, 0); L.foot.rotation.set(-(th + kn) * 0.5, 0, 0);
    }
    // ---- hips / spine
    const H = this.hips;
    H.position.y = 0.98 - Math.abs(sn) * 0.045 * mv - K.crouch * 0.4 - K.slide * 0.5 - this.landT * 0.5;
    H.rotation.set(0, strafe + sn * 0.1 * mv, 0);
    const pitch = s.pitch || 0;
    this.spine.rotation.set(-0.16 * K.run * mv - K.crouch * 0.22 + K.slide * 0.3 + pitch * 0.3 * K.aim, -strafe * 0.9 - sn * 0.08 * mv, 0);
    this.chest.rotation.set(Math.sin(this.t * 2) * 0.015 + pitch * 0.35 * K.aim, -strafe * 0.1, 0);
    if (this.hitT > 0) { this.chest.rotation.y += Math.sin(this.hitT * 40) * 0.15; this.hitT -= dt; }
    this.head.rotation.set(pitch * (0.45 - 0.3 * K.aim), 0, 0);
    // ---- arms
    const armSwing = (0.5 + 0.5 * K.run) * mv;
    for (const A of [this.arm.L, this.arm.R]) {
      const p = A === this.arm.L ? -sn : sn;
      A.upper.rotation.set(p * armSwing + K.mantle * 2.6 + K.air * 0.4, 0, A.s * (0.12 + K.air * 0.5 + K.slide * 0.6));
      A.upper.quaternion.setFromEuler(A.upper.rotation);
      A.elbow.rotation.set(0.25 + 0.9 * K.run * mv + K.mantle * 0.3, 0, 0); A.elbow.quaternion.setFromEuler(A.elbow.rotation);
    }
    this.recoil = sm(this.recoil, 0, dt, 0.06); if (s.firing) this.recoil = Math.max(this.recoil, 0.6);
    this.gunAnchor.position.set(0.15, 0.04, -0.34 + this.recoil * 0.05); this.gunAnchor.rotation.set(pitch * 0.3 * K.aim + this.recoil * 0.08, 0, 0);
    // gesture progress
    let gk = 0;
    if (this.gest) { this.gest.t += dt; gk = Math.sin(Math.min(1, this.gest.t / this.gest.dur) * Math.PI); if (this.gest.t >= this.gest.dur) this.gest = null; }
    this.g.updateMatrixWorld(true);
    const pole = side => v4.set(side * 0.8, -1, 0.4).applyQuaternion(this.chest.getWorldQuaternion(q1)).clone();
    if (gun && K.aim > 0.5 && this.deadT < 0.3 && K.mantle < 0.5) {
      const gw = this.w[this.item];
      this.ik(this.arm.R, gw.localToWorld(new THREE.Vector3(0, -0.13, 0.03)), pole(1));
      this.ik(this.arm.L, gw.localToWorld(new THREE.Vector3(0, -0.07, -0.34)), pole(-1));
    } else if (this.deadT < 0.3 && K.mantle < 0.5) {
      const kind = this.gest?.kind, local = new THREE.Vector3();
      if (this.item === 'pickaxe') {
        if (kind === 'swing') { const t = Math.min(1, (this.gest?.t ?? 0) / 0.42); const a = -0.6 + t * 2.4; local.set(0.24, 0.35 + Math.cos(a) * 0.4, -0.1 - Math.sin(a) * 0.45); }
        else local.set(0.27, -0.12 + sn * 0.05 * mv, -0.12 - sn * 0.12 * mv);
        this.ik(this.arm.R, this.chest.localToWorld(local), pole(1));
      }
      if (kind === 'build' || kind === 'edit') { local.set(0.12, 0.05, -0.3 - gk * 0.25); this.ik(this.arm.R, this.chest.localToWorld(local), pole(1)); }
    }
  }
}
