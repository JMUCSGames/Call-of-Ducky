import { FRAG } from '../content/weapons';
import { RAPIER } from '../world/physics';
import type { Vec3 } from './player/motor';

export interface Grenade {
  id: number;
  owner: number;
  body: RAPIER.RigidBody;
  fuse: number;
  pos: Vec3;
  prev: Vec3;
}

/** Thrown frags: Rapier dynamic balls with a fuse. Explosions are resolved by Sim. */
export class Grenades {
  readonly list: Grenade[] = [];
  private nextId = 1;

  constructor(private readonly world: RAPIER.World) {}

  throw(owner: number, eye: Vec3, dir: Vec3): void {
    const start = { x: eye.x + dir.x * 0.6, y: eye.y + dir.y * 0.6 - 0.1, z: eye.z + dir.z * 0.6 };
    this.launch(owner, start, { x: dir.x * FRAG.throwSpeed, y: dir.y * FRAG.throwSpeed + FRAG.throwUp, z: dir.z * FRAG.throwSpeed });
  }

  /** Launch from `start` with an exact velocity (enemy throws are aimed this way). */
  launch(owner: number, start: Vec3, vel: Vec3): void {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(start.x, start.y, start.z)
        .setLinvel(vel.x, vel.y, vel.z)
        .setLinearDamping(0.1)
        .setAngularDamping(1.5)
        .setCcdEnabled(true),
    );
    this.world.createCollider(RAPIER.ColliderDesc.ball(0.07).setDensity(800).setRestitution(0.35).setFriction(0.8), body);
    this.list.push({ id: this.nextId++, owner, body, fuse: FRAG.fuse, pos: { ...start }, prev: { ...start } });
  }

  /** Tick fuses; returns grenades that exploded this tick (already removed from the world). */
  step(dt: number): Grenade[] {
    const exploded: Grenade[] = [];
    for (let i = this.list.length - 1; i >= 0; i--) {
      const g = this.list[i]!;
      g.fuse -= dt;
      if (g.fuse <= 0) {
        this.world.removeRigidBody(g.body);
        this.list.splice(i, 1);
        exploded.push(g);
      }
    }
    return exploded;
  }

  /** After world.step: record positions for rendering. */
  syncPositions(): void {
    for (const g of this.list) {
      g.prev.x = g.pos.x;
      g.prev.y = g.pos.y;
      g.prev.z = g.pos.z;
      const t = g.body.translation();
      g.pos.x = t.x;
      g.pos.y = t.y;
      g.pos.z = t.z;
    }
  }
}
