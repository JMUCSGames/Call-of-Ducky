import * as THREE from 'three';
import type { SimEvent } from '../game/events';
import type { Vec3 } from '../game/player/motor';

const TRACER_LIFE = 0.07;
const MAX_TRACERS = 96;
const MAX_DECALS = 160;
const MAX_BLASTS = 6;
const MAX_DUST = 160;
const DUST_LIFE = 0.4;

/**
 * World-space combat effects shared by every viewport: tracers, bullet-hole
 * decals and explosions. Each is a fixed pool, so the draw-call count stays flat
 * however much shooting happens.
 */
export class Effects {
  private readonly tracerGeo = new THREE.BufferGeometry();
  private readonly tracerPos = new Float32Array(MAX_TRACERS * 6);
  private readonly tracerLife = new Float32Array(MAX_TRACERS);
  private tracerNext = 0;

  private readonly decals: THREE.InstancedMesh;
  private decalNext = 0;

  private readonly blasts: { fire: THREE.Mesh; smoke: THREE.Mesh; t: number; radius: number }[] = [];

  // Dust puffs where shots hit the world, so misses are easy to read.
  private readonly dustGeo = new THREE.BufferGeometry();
  private readonly dustPos = new Float32Array(MAX_DUST * 3);
  private readonly dustCol = new Float32Array(MAX_DUST * 4);
  private readonly dustVel = new Float32Array(MAX_DUST * 3);
  private readonly dustLife = new Float32Array(MAX_DUST);
  private dustNext = 0;

  constructor(scene: THREE.Scene) {
    this.tracerGeo.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3).setUsage(THREE.DynamicDrawUsage));
    const tracers = new THREE.LineSegments(
      this.tracerGeo,
      new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    tracers.frustumCulled = false;
    scene.add(tracers);

    this.decals = new THREE.InstancedMesh(
      new THREE.CircleGeometry(0.045, 6),
      new THREE.MeshBasicMaterial({ color: 0x1a1a1a, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }),
      MAX_DECALS,
    );
    this.decals.count = 0;
    this.decals.frustumCulled = false;
    scene.add(this.decals);

    this.dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('color', new THREE.BufferAttribute(this.dustCol, 4).setUsage(THREE.DynamicDrawUsage));
    const dust = new THREE.Points(
      this.dustGeo,
      new THREE.PointsMaterial({ size: 0.12, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }),
    );
    dust.frustumCulled = false;
    scene.add(dust);

    for (let i = 0; i < MAX_BLASTS; i++) {
      const fire = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      const smoke = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshStandardMaterial({ color: 0x4a4a48, transparent: true, depthWrite: false, roughness: 1 }),
      );
      fire.visible = smoke.visible = false;
      scene.add(fire, smoke);
      this.blasts.push({ fire, smoke, t: 99, radius: 1 });
    }
  }

  /** Make every pooled object renderable (or not) for shader warm-up. */
  setWarmup(on: boolean): void {
    for (const b of this.blasts) b.fire.visible = b.smoke.visible = on;
    if (on) this.decals.count = Math.max(this.decals.count, 1);
  }

  handle(e: SimEvent): void {
    if (e.type === 'shot') {
      if (e.tracer) this.addTracer(e.origin, e.end);
      if (e.surface === 'world' && e.hitNormal) {
        this.addDecal(e.end, e.hitNormal);
        this.addDust(e.end, e.hitNormal);
      }
    } else if (e.type === 'explosion') {
      const b = this.blasts.reduce((a, c) => (c.t > a.t ? c : a));
      b.t = 0;
      b.radius = e.radius;
      b.fire.position.set(e.pos.x, e.pos.y + 0.3, e.pos.z);
      b.smoke.position.copy(b.fire.position);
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

  private addDust(p: Vec3, n: Vec3): void {
    for (let k = 0; k < 4; k++) {
      const i = this.dustNext;
      this.dustNext = (i + 1) % MAX_DUST;
      // Cosmetic only (not sim state), so Math.random is fine here.
      const spread = () => (Math.random() - 0.5) * 1.6;
      this.dustPos.set([p.x + n.x * 0.03, p.y + n.y * 0.03, p.z + n.z * 0.03], i * 3);
      this.dustVel.set([n.x * 1.8 + spread(), n.y * 1.8 + spread() + 0.6, n.z * 1.8 + spread()], i * 3);
      this.dustCol.set([0.82, 0.78, 0.68, 0.9], i * 4);
      this.dustLife[i] = DUST_LIFE * (0.7 + Math.random() * 0.5);
    }
  }

  private addTracer(origin: Vec3, end: Vec3): void {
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
    this.tracerLife[i] = TRACER_LIFE;
    this.tracerGeo.attributes.position!.needsUpdate = true;
  }

  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly n = new THREE.Vector3();
  private readonly z = new THREE.Vector3(0, 0, 1);

  private addDecal(p: Vec3, normal: Vec3): void {
    this.n.set(normal.x, normal.y, normal.z);
    this.q.setFromUnitVectors(this.z, this.n);
    this.m.compose(new THREE.Vector3(p.x + normal.x * 0.005, p.y + normal.y * 0.005, p.z + normal.z * 0.005), this.q, new THREE.Vector3(1, 1, 1));
    this.decals.setMatrixAt(this.decalNext, this.m);
    this.decalNext = (this.decalNext + 1) % MAX_DECALS;
    this.decals.count = Math.min(MAX_DECALS, this.decals.count + 1);
    this.decals.instanceMatrix.needsUpdate = true;
  }
}
