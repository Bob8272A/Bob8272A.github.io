// =============================================================================
// gfx/fx.js — pooled particle effects (one InstancedMesh per effect type).
// chunks (piece break), splinters (wood), sparks (metal), dust (stone/ground),
// shells (ejected casings), muzzle flash sprites. All original / procedural.
// =============================================================================
import * as THREE from 'three';

const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler(), UP = new THREE.Vector3(0, 1, 0);

class Pool {
  constructor(scene, geo, mat, cap, opts = {}) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap); this.mesh.frustumCulled = false; this.mesh.castShadow = !!opts.shadow;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (opts.color) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.p = Array.from({ length: cap }, () => ({ life: 0, max: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), size: 1, grav: 0, stretch: 0 }));
    this.next = 0; this.cap = cap; this.opts = opts; scene.add(this.mesh);
    this.mesh.count = cap; for (let i = 0; i < cap; i++) { M4.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, M4); }
  }
  spawn(pos, vel, life, size, grav, color) {
    const i = this.next; this.next = (this.next + 1) % this.cap;
    const p = this.p[i]; p.life = p.max = life; p.pos.copy(pos); p.vel.copy(vel); p.size = size; p.grav = grav;
    p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); p.spin.set(Math.random() * 10 - 5, Math.random() * 10 - 5, Math.random() * 10 - 5);
    if (color && this.mesh.instanceColor) { this.mesh.setColorAt(i, color); this.mesh.instanceColor.needsUpdate = true; }
  }
  update(dt, groundY) {
    let any = false;
    for (let i = 0; i < this.cap; i++) {
      const p = this.p[i]; if (p.life <= 0) continue; any = true;
      p.life -= dt; p.vel.y -= p.grav * dt; p.pos.addScaledVector(p.vel, dt);
      if (this.opts.bounce && p.pos.y < groundY(p.pos.x, p.pos.z) + p.size * 0.5) { p.pos.y = groundY(p.pos.x, p.pos.z) + p.size * 0.5; p.vel.y *= -0.35; p.vel.x *= 0.7; p.vel.z *= 0.7; p.spin.multiplyScalar(0.6); }
      p.rot.x += p.spin.x * dt; p.rot.y += p.spin.y * dt; p.rot.z += p.spin.z * dt;
      const t = Math.max(0, p.life / p.max), k = this.opts.grow ? p.size * (1.6 - t * 0.6) * Math.min(1, t * 3) : p.size * Math.min(1, t * 3);
      if (this.opts.stretch) { Q.setFromUnitVectors(UP, S.copy(p.vel).normalize()); M4.compose(p.pos, Q, S.set(k * 0.35, k * (1 + p.vel.length() * 0.04), k * 0.35)); }
      else { Q.setFromEuler(p.rot); M4.compose(p.pos, Q, S.set(k, k, k)); }
      if (p.life <= 0) M4.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(i, M4);
    }
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, swatches, groundY) {
    this.groundY = groundY;
    const tex = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.chunks = [0, 1, 2].map(m => new Pool(scene, box, new THREE.MeshStandardMaterial({ map: tex(swatches[m]), roughness: 0.85, metalness: m === 2 ? 0.5 : 0 }), 120, { bounce: true, shadow: true }));
    this.splinters = new Pool(scene, new THREE.BoxGeometry(0.4, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0xc58b4e, roughness: 0.9 }), 150, { bounce: true });
    this.sparks = new Pool(scene, box, new THREE.MeshBasicMaterial({ color: 0xffc35a, toneMapped: false }), 160, { stretch: true });
    this.dust = new Pool(scene, new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xbdb2a2, roughness: 1, transparent: true, opacity: 0.55, depthWrite: false }), 120, { grow: true, color: true });
    this.shells = new Pool(scene, new THREE.CylinderGeometry(0.012, 0.012, 0.05, 6), new THREE.MeshStandardMaterial({ color: 0xd9a933, metalness: 0.9, roughness: 0.3 }), 60, { bounce: true });
    // muzzle flash sprites (procedural star texture)
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,250,220,1)'); gr.addColorStop(0.3, 'rgba(255,190,80,.9)'); gr.addColorStop(1, 'rgba(255,120,20,0)');
    g.fillStyle = gr; g.beginPath(); for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, r = i % 2 ? 12 : 32; g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); } g.fill();
    this.flashMat = new THREE.SpriteMaterial({ map: tex(c), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.flashes = Array.from({ length: 6 }, () => { const s = new THREE.Sprite(this.flashMat); s.visible = false; scene.add(s); return { s, life: 0 }; });
    this.dustColor = new THREE.Color();
  }
  rv(s) { return new THREE.Vector3((Math.random() - .5) * s, Math.random() * s, (Math.random() - .5) * s); }
  /** Bullet / pickaxe hit on a build piece or the ground. mat: 0 wood, 1 stone, 2 metal, -1 ground */
  impact(point, mat, normal = UP) {
    const n = normal || UP;
    if (mat === 2) for (let i = 0; i < 8; i++) this.sparks.spawn(point, this.rv(4).addScaledVector(n, 5), 0.25 + Math.random() * 0.15, 0.06, 14);
    else if (mat === 0) for (let i = 0; i < 6; i++) this.splinters.spawn(point, this.rv(3).addScaledVector(n, 3), 0.6, 0.6 + Math.random() * 0.5, 12);
    for (let i = 0; i < (mat === 1 || mat === -1 ? 4 : 2); i++) this.dust.spawn(point, this.rv(0.8).addScaledVector(n, 0.8), 0.6, 0.18 + Math.random() * 0.12, -0.5, this.dustColor.set(mat === -1 ? 0x9c8a6c : 0xc4bcae));
  }
  /** Piece destroyed: 6-12 chunks + dust puff. */
  breakPiece(centre, mat, size = 2) {
    const n = 6 + Math.floor(Math.random() * 7);
    for (let i = 0; i < n; i++) {
      const p = centre.clone().add(new THREE.Vector3((Math.random() - .5) * size * 1.6, (Math.random() - .5) * size, (Math.random() - .5) * size * 1.6));
      this.chunks[mat].spawn(p, this.rv(6).add(new THREE.Vector3(0, 1.5, 0)), 1.4 + Math.random() * 0.6, 0.25 + Math.random() * 0.4, 18);
    }
    for (let i = 0; i < 6; i++) this.dust.spawn(centre.clone().add(this.rv(1.5)), this.rv(1.2), 0.9, 0.5 + Math.random() * 0.4, -0.3, this.dustColor.set(0xd2c9b8));
  }
  shell(pos, right) { this.shells.spawn(pos, right.clone().multiplyScalar(2.2).add(new THREE.Vector3(0, 2.2, 0)).add(this.rv(0.6)), 1.2, 1, 12); }
  flash(pos, size = 0.6) {
    const f = this.flashes.find(x => x.life <= 0) || this.flashes[0];
    f.s.position.copy(pos); f.s.scale.setScalar(size * (0.8 + Math.random() * 0.4)); f.s.material.rotation = Math.random() * 6; f.s.visible = true; f.life = 0.05;
  }
  update(dt) {
    for (const p of [...this.chunks, this.splinters, this.sparks, this.dust, this.shells]) p.update(dt, this.groundY);
    for (const f of this.flashes) if (f.life > 0) { f.life -= dt; if (f.life <= 0) f.s.visible = false; }
  }
}
