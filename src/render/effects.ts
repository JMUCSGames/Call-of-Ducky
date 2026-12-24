import * as THREE from 'three';
import { THEMES, type ThemeDef } from '../content/themes';
import type { SimEvent } from '../game/events';
import type { Vec3 } from '../game/player/motor';
import { PLAYER_COLORS } from '../input/slots';

const TRACER_LIFE = 0.07;
const MAX_TRACERS = 96;
const MAX_BLASTS = 6;
const MAX_DUST = 160;
const DUST_LIFE = 0.4;
const MAX_BLOBS = 64;
/** Paint balls fly fast, but slowly enough to see. */
const BLOB_SPEED = 90;
const BLOB_MAX_LIFE = 0.3;
const RAINBOW = [0xff5fa2, 0x2e86de, 0xf5d547, 0x2bb673, 0x7b5cff, 0xff8a3c];

/**
 * World-space combat effects shared by every viewport: tracers, impact marks
 * (bullet holes or paint splats, by theme), flying blobs and explosions. Each is
 * a fixed pool, so the draw-call count stays flat however much shooting happens.
 */
export class Effects {
  private readonly root = new THREE.Group();
  private readonly tracerGeo = new THREE.BufferGeometry();
  private readonly tracerPos = new Float32Array(MAX_TRACERS * 6);
  private readonly tracerCol = new Float32Array(MAX_TRACERS * 6);
  private readonly tracerLife = new Float32Array(MAX_TRACERS);
  private tracerNext = 0;

  private readonly marks: THREE.InstancedMesh;
  private readonly maxMarks: number;
  private markNext = 0;

  private readonly blasts: { fire: THREE.Mesh; smoke: THREE.Mesh; t: number; radius: number }[] = [];

  // Dust puffs where shots hit the world, so misses are easy to read.
  private readonly dustGeo = new THREE.BufferGeometry();
  private readonly dustPos = new Float32Array(MAX_DUST * 3);
  private readonly dustCol = new Float32Array(MAX_DUST * 4);
  private readonly dustVel = new Float32Array(MAX_DUST * 3);
  private readonly dustLife = new Float32Array(MAX_DUST);
  private dustNext = 0;

  // Paint balls / blobs travelling along a shot (themes with `blobs`).
  private readonly blobs: THREE.InstancedMesh | null = null;
  private readonly blobState: { from: THREE.Vector3; dir: THREE.Vector3; len: number; t: number; life: number }[] = [];
  private blobNext = 0;

  private readonly color = new THREE.Color();
  private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly theme: ThemeDef = THEMES.classic,
  ) {
    const shots = theme.shots;
    this.tracerGeo.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.tracerGeo.setAttribute('color', new THREE.BufferAttribute(this.tracerCol, 3).setUsage(THREE.DynamicDrawUsage));
    const tracers = new THREE.LineSegments(
      this.tracerGeo,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        // Additive glow suits muzzle tracers; dark paint (poop) needs normal blending to show.
        blending: shots.mark === 'hole' ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
      }),
    );
    tracers.frustumCulled = false;
    this.root.add(tracers);

    this.maxMarks = shots.maxMarks;
    const markGeo = shots.mark === 'splat' ? splatGeometry(shots.markSize) : new THREE.CircleGeometry(shots.markSize, 6);
    this.marks = new THREE.InstancedMesh(
      markGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }),
      this.maxMarks,
    );
    // Allocate per-instance colors up front.
    for (let i = 0; i < this.maxMarks; i++) this.marks.setColorAt(i, this.color.set(0xffffff));
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    // Marks don't write depth, so they must draw after the level (whichever was built first).
    this.marks.renderOrder = 1;
    this.root.add(this.marks);

    this.dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('color', new THREE.BufferAttribute(this.dustCol, 4).setUsage(THREE.DynamicDrawUsage));
    const dust = new THREE.Points(
      this.dustGeo,
      new THREE.PointsMaterial({ size: 0.12, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }),
    );
    dust.frustumCulled = false;
    this.root.add(dust);

    if (shots.blobs) {
      this.blobs = new THREE.InstancedMesh(new THREE.SphereGeometry(shots.blobSize, 8, 6), new THREE.MeshStandardMaterial({ roughness: 0.3 }), MAX_BLOBS);
      for (let i = 0; i < MAX_BLOBS; i++) {
        this.blobs.setColorAt(i, this.color.set(0xffffff));
        this.blobs.setMatrixAt(i, this.hidden);
        this.blobState.push({ from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, t: 0, life: 0 });
      }
      this.blobs.frustumCulled = false;
      this.root.add(this.blobs);
    }

    for (let i = 0; i < MAX_BLASTS; i++) {
      const fire = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          color: theme.blast.fire === 'rainbow' ? RAINBOW[i % RAINBOW.length] : theme.blast.fire,
          transparent: true,
          blending: theme.blast.splats ? THREE.NormalBlending : THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const smoke = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshStandardMaterial({ color: theme.blast.smoke, transparent: true, depthWrite: false, roughness: 1 }),
      );
      fire.visible = smoke.visible = false;
      this.root.add(fire, smoke);
      this.blasts.push({ fire, smoke, t: 99, radius: 1 });
    }
    scene.add(this.root);
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }

  /** Make every pooled object renderable (or not) for shader warm-up. */
  setWarmup(on: boolean): void {
    for (const b of this.blasts) b.fire.visible = b.smoke.visible = on;
    if (on) this.marks.count = Math.max(this.marks.count, 1);
  }

  /** Paint / impact color for a shot from `slot` (-1 = enemy). */
  private shooterColor(slot: number): number {
    return slot >= 0 ? new THREE.Color(PLAYER_COLORS[slot] ?? '#ffffff').getHex() : this.theme.shots.enemyColor;
  }

  handle(e: SimEvent): void {
    const shots = this.theme.shots;
    if (e.type === 'shot') {
      const own = this.shooterColor(e.slot);
      if (e.tracer) {
        this.addTracer(e.origin, e.end, shots.tracer === 'shooter' ? own : shots.tracer);
        if (this.blobs) this.addBlob(e.origin, e.end, own);
      } else if (this.blobs && Math.random() < 0.35) {
        // Shotgun pellets without a tracer: a few blobs still fly.
        this.addBlob(e.origin, e.end, own);
      }
      if (e.surface === 'world' && e.hitNormal) {
        this.addMark(e.end, e.hitNormal, shots.markColor === 'shooter' ? own : shots.markColor, 1);
        if (shots.dust === 'shooter') {
          this.color.set(own);
          this.addDust(e.end, e.hitNormal, [this.color.r, this.color.g, this.color.b]);
        } else {
          this.addDust(e.end, e.hitNormal, shots.dust);
        }
      }
    } else if (e.type === 'blockBroken') {
      // Bricks burst out, and marks that were on the block go with it.
      this.clearMarksIn(e.pos, e.half);
      const up = { x: 0, y: 1, z: 0 };
      const colors: [number, number, number][] = [[0.84, 0.15, 0.24], [0.12, 0.39, 0.78], [0.96, 0.77, 0.09], [0.18, 0.62, 0.28], [0.95, 0.94, 0.9]];
      const n = Math.min(16, 4 + Math.round(e.half.x * e.half.y * e.half.z * 8));
      for (let i = 0; i < n; i++) {
        const p = { x: e.pos.x + (Math.random() - 0.5) * 2 * e.half.x, y: e.pos.y + (Math.random() - 0.5) * 2 * e.half.y, z: e.pos.z + (Math.random() - 0.5) * 2 * e.half.z };
        this.addDust(p, up, colors[i % colors.length]!);
      }
    } else if (e.type === 'explosion') {
      const b = this.blasts.reduce((a, c) => (c.t > a.t ? c : a));
      b.t = 0;
      b.radius = e.radius;
      b.fire.position.set(e.pos.x, e.pos.y + 0.3, e.pos.z);
      b.smoke.position.copy(b.fire.position);
      if (this.theme.blast.splats) {
        // Splash the ground around the blast.
        const fire = b.fire.material as THREE.MeshBasicMaterial;
        const up = { x: 0, y: 1, z: 0 };
        for (let i = 0; i < 14; i++) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * e.radius * 0.7;
          const color = this.theme.blast.fire === 'rainbow' ? RAINBOW[(Math.random() * RAINBOW.length) | 0]! : shots.markColor === 'shooter' ? fire.color.getHex() : shots.markColor;
          this.addMark({ x: e.pos.x + Math.cos(a) * r, y: Math.max(0, e.pos.y - 0.05) + 0.01 + i * 0.0005, z: e.pos.z + Math.sin(a) * r }, up, color, 2 + Math.random() * 2);
        }
      }
    }
  }

  update(dt: number): void {
    // Tracers: collapse expired segments to zero length.
    let dirty = false;
    for (let i = 0; i < MAX_TRACERS; i++) {
      if (this.tracerLife[i]! <= 0) continue;
      this.tracerLife[i]! -= dt;
      if (this.tracerLife[i]! <= 0) {
        this.tracerPos.fill(0, i * 6, i * 6 + 6);
        dirty = true;
      }
    }
    if (dirty) this.tracerGeo.attributes.position!.needsUpdate = true;

    let dustLive = false;
    for (let i = 0; i < MAX_DUST; i++) {
      if (this.dustLife[i]! <= 0) continue;
      dustLive = true;
      this.dustLife[i]! -= dt;
      const t = Math.max(0, this.dustLife[i]! / DUST_LIFE);
      this.dustVel[i * 3 + 1]! -= 4 * dt;
      for (let k = 0; k < 3; k++) this.dustPos[i * 3 + k]! += this.dustVel[i * 3 + k]! * dt;
      this.dustCol[i * 4 + 3] = t * 0.9;
    }
    if (dustLive) {
      this.dustGeo.attributes.position!.needsUpdate = true;
      this.dustGeo.attributes.color!.needsUpdate = true;
    }

    if (this.blobs) this.updateBlobs(dt);

    for (const b of this.blasts) {
      b.t += dt;
      const fireT = b.t / 0.35;
      b.fire.visible = fireT < 1;
      if (b.fire.visible) {
        b.fire.scale.setScalar(b.radius * 0.25 + b.radius * 0.35 * fireT);
        (b.fire.material as THREE.MeshBasicMaterial).opacity = 1 - fireT;
      }
      const smokeT = b.t / 1.6;
      b.smoke.visible = smokeT < 1;
      if (b.smoke.visible) {
        b.smoke.scale.setScalar(b.radius * (0.2 + 0.35 * Math.sqrt(smokeT)));
        b.smoke.position.y += dt * 0.6;
        (b.smoke.material as THREE.MeshStandardMaterial).opacity = 0.7 * (1 - smokeT);
      }
    }
  }

  private readonly blobM = new THREE.Matrix4();
  private readonly blobP = new THREE.Vector3();

  private updateBlobs(dt: number): void {
    const blobs = this.blobs!;
    this.blobState.forEach((b, i) => {
      if (b.life <= 0) return;
      b.t += dt;
      const d = b.t * BLOB_SPEED;
      if (d >= b.len || b.t >= b.life) {
        b.life = 0;
        blobs.setMatrixAt(i, this.hidden);
        return;
      }
      this.blobP.copy(b.from).addScaledVector(b.dir, d);
      blobs.setMatrixAt(i, this.blobM.makeTranslation(this.blobP.x, this.blobP.y, this.blobP.z));
    });
    blobs.instanceMatrix.needsUpdate = true;
  }

  private addBlob(origin: Vec3, end: Vec3, color: number): void {
    const blobs = this.blobs!;
    const i = this.blobNext;
    this.blobNext = (i + 1) % MAX_BLOBS;
    const b = this.blobState[i]!;
    b.dir.set(end.x - origin.x, end.y - origin.y, end.z - origin.z);
    const len = b.dir.length() || 1;
    b.dir.divideScalar(len);
    // Start just ahead of and below the eye, like the tracer.
    const start = Math.min(0.8, len);
    b.from.set(origin.x, origin.y - 0.1, origin.z).addScaledVector(b.dir, start);
    b.len = len - start;
    b.t = 0;
    b.life = BLOB_MAX_LIFE;
    blobs.setColorAt(i, this.color.set(color));
    blobs.instanceColor!.needsUpdate = true;
  }

  private addDust(p: Vec3, n: Vec3, rgb: readonly [number, number, number]): void {
    for (let k = 0; k < 4; k++) {
      const i = this.dustNext;
      this.dustNext = (i + 1) % MAX_DUST;
      // Cosmetic only (not sim state), so Math.random is fine here.
      const spread = () => (Math.random() - 0.5) * 1.6;
      this.dustPos.set([p.x + n.x * 0.03, p.y + n.y * 0.03, p.z + n.z * 0.03], i * 3);
      this.dustVel.set([n.x * 1.8 + spread(), n.y * 1.8 + spread() + 0.6, n.z * 1.8 + spread()], i * 3);
      this.dustCol.set([rgb[0], rgb[1], rgb[2], 0.9], i * 4);
      this.dustLife[i] = DUST_LIFE * (0.7 + Math.random() * 0.5);
    }
  }

  private addTracer(origin: Vec3, end: Vec3, color: number): void {
    const i = this.tracerNext;
    this.tracerNext = (i + 1) % MAX_TRACERS;
    // Start a little ahead of and below the eye so it reads as leaving the gun.
    const dx = end.x - origin.x;
    const dy = end.y - origin.y;
    const dz = end.z - origin.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const start = Math.min(1.5, len);
    const o = i * 6;
    this.tracerPos[o] = origin.x + (dx / len) * start;
    this.tracerPos[o + 1] = origin.y + (dy / len) * start - 0.12;
    this.tracerPos[o + 2] = origin.z + (dz / len) * start;
    this.tracerPos[o + 3] = end.x;
    this.tracerPos[o + 4] = end.y;
    this.tracerPos[o + 5] = end.z;
    this.color.set(color);
    for (const k of [0, 3]) this.tracerCol.set([this.color.r, this.color.g, this.color.b], o + k);
    this.tracerLife[i] = TRACER_LIFE;
    this.tracerGeo.attributes.position!.needsUpdate = true;
    this.tracerGeo.attributes.color!.needsUpdate = true;
  }

  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly qSpin = new THREE.Quaternion();
  private readonly n = new THREE.Vector3();
  private readonly z = new THREE.Vector3(0, 0, 1);
  private readonly s = new THREE.Vector3();
  private readonly at = new THREE.Vector3();

  /** Hide marks on a block that just broke (anything inside its bounds, a little padded). */
  private clearMarksIn(center: Vec3, half: Vec3): void {
    const r = Math.hypot(half.x, half.z) + 0.1;
    const hy = half.y + 0.1;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    let changed = false;
    for (let i = 0; i < this.marks.count; i++) {
      this.marks.getMatrixAt(i, this.m);
      this.at.setFromMatrixPosition(this.m);
      if (Math.abs(this.at.y - center.y) > hy || Math.hypot(this.at.x - center.x, this.at.z - center.z) > r) continue;
      this.marks.setMatrixAt(i, zero);
      changed = true;
    }
    if (changed) this.marks.instanceMatrix.needsUpdate = true;
  }

  private addMark(p: Vec3, normal: Vec3, color: number, scale: number): void {
    this.n.set(normal.x, normal.y, normal.z);
    this.q.setFromUnitVectors(this.z, this.n);
    // Random spin and size, so splats don't all look alike.
    const splat = this.theme.shots.mark === 'splat';
    if (splat) this.q.multiply(this.qSpin.setFromAxisAngle(this.z, Math.random() * Math.PI * 2));
    const k = scale * (splat ? 0.75 + Math.random() * 0.5 : 1);
    // Each new mark sits a hair above the last, so overlapping splats don't flicker.
    const lift = 0.005 + (this.markNext % 50) * 0.0002;
    this.at.set(p.x + normal.x * lift, p.y + normal.y * lift, p.z + normal.z * lift);
    this.m.compose(this.at, this.q, this.s.set(k, k, k));
    this.marks.setMatrixAt(this.markNext, this.m);
    this.marks.setColorAt(this.markNext, this.color.set(color));
    this.markNext = (this.markNext + 1) % this.maxMarks;
    this.marks.count = Math.min(this.maxMarks, this.marks.count + 1);
    this.marks.instanceMatrix.needsUpdate = true;
    this.marks.instanceColor!.needsUpdate = true;
  }
}

/** A blobby splat outline with a few droplets, built once per theme. */
function splatGeometry(radius: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    // Fixed lumps (no randomness) so the outline is stable; instances get random spin.
    const r = radius * (0.75 + 0.25 * Math.sin(a * 5) * Math.cos(a * 3) + (i % 4 === 0 ? 0.25 : 0));
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const parts: THREE.BufferGeometry[] = [new THREE.ShapeGeometry(shape)];
  for (const [a, d, s] of [[0.4, 1.35, 0.16], [2.2, 1.5, 0.12], [3.9, 1.3, 0.14], [5.1, 1.6, 0.1]] as const) {
    parts.push(new THREE.CircleGeometry(radius * s, 6).translate(Math.cos(a) * radius * d, Math.sin(a) * radius * d, 0));
  }
  return mergeAll(parts);
}

function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // Keep only positions (ShapeGeometry and CircleGeometry differ in attributes otherwise).
  const pos: number[] = [];
  for (const g of parts) {
    const ng = g.index ? g.toNonIndexed() : g;
    pos.push(...(ng.attributes.position!.array as Float32Array));
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return out;
}
