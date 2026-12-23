import type { PetId } from '../content/looks';
import type { Nav } from '../world/nav';
import { angleDiff } from './aimAssist';
import type { Vec3 } from './player/motor';

/** Service animals (ADDONS.md): follow their player, revive them when they go down, can't be hurt. */
export const PET = {
  /** A pet's revive takes this long (a teammate's takes 2.5 s). */
  reviveTime: 5,
  /** Seconds after a pet revive before it can do another. */
  cooldown: 45,
  /** Further than this from its player (or stuck for 2 s), it catches up instantly. */
  leash: 22,
  walk: 4.8,
  run: 8.5,
} as const;

/** Revives by pets use this + the owner's slot as the reviver id (players are 0–15). */
export const PET_REVIVER_BASE = 100;

/** How far behind its player each animal walks (big ones keep more room). */
export const PET_SPECS: Record<Exclude<PetId, 'none'>, { gap: number; name: string }> = {
  dog: { gap: 1.4, name: 'Dog' },
  cat: { gap: 1.2, name: 'Cat' },
  camel: { gap: 2.6, name: 'Camel' },
  alpaca: { gap: 2.2, name: 'Alpaca' },
  bear: { gap: 2.0, name: 'Bear' },
  badger: { gap: 1.1, name: 'Honey badger' },
  monkey: { gap: 1.2, name: 'Monkey' },
};

/** What the pet should be doing this tick (decided by the sim from its player's state). */
export type PetMode = 'follow' | 'revive' | 'wait' | 'hide';

export interface PetOwner {
  pos: Vec3;
  yaw: number;
  running: boolean;
}

/**
 * A pet has no body in the physics world: it walks the navmesh (snapped to
 * its surface every tick), so it never blocks a doorway, stops a bullet or
 * takes damage.
 */
export class Pet {
  readonly pos: Vec3 = { x: 0, y: 0, z: 0 };
  readonly prev: Vec3 = { x: 0, y: 0, z: 0 };
  yaw = 0;
  prevYaw = 0;
  /** m/s this tick (animation). */
  speed = 0;
  /** Not in the world (its player is in a vehicle or parachuting, or it hasn't been placed). */
  hidden = true;
  /** Seconds until it can revive again. */
  cooldown = 0;
  /** Next to a downed player, reviving (set by the sim). */
  reviving = false;
  private path: Vec3[] = [];
  private pathIdx = 0;
  private repathIn = 0;
  private stuck = 0;

  constructor(
    readonly kind: Exclude<PetId, 'none'>,
    readonly owner: number,
  ) {}

  get name(): string {
    return PET_SPECS[this.kind].name;
  }

  /** Returns true when it's beside its player (close enough to revive them). */
  step(dt: number, mode: PetMode, o: PetOwner, nav: Nav | null): boolean {
    Object.assign(this.prev, this.pos);
    this.prevYaw = this.yaw;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.speed = 0;
    if (mode === 'hide') {
      this.hidden = true;
      return false;
    }
    const gap = PET_SPECS[this.kind].gap;
    // Revive: right beside them. Follow: behind and a little to the side.
    const side = mode === 'revive' ? 0.75 : gap * 0.35;
    const back = mode === 'revive' ? 0.2 : gap;
    const target = {
      x: o.pos.x + Math.sin(o.yaw) * back + Math.cos(o.yaw) * side,
      y: o.pos.y,
      z: o.pos.z + Math.cos(o.yaw) * back - Math.sin(o.yaw) * side,
    };
    const far = Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z) > PET.leash || Math.abs(o.pos.y - this.pos.y) > 6;
    if (this.hidden || far || this.stuck > 2) {
      if (!this.place(target, o.pos, nav)) return false;
      this.face(o.pos);
      Object.assign(this.prev, this.pos);
      this.prevYaw = this.yaw;
      return false;
    }
    if (mode === 'wait') return false;

    const dist = Math.hypot(target.x - this.pos.x, target.z - this.pos.z);
    const arrive = mode === 'revive' ? 0.25 : 0.6;
    if (dist < arrive) {
      this.face(o.pos);
      this.stuck = 0;
      return Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z) < 1.4;
    }
    const speed = mode === 'revive' || o.running || dist > 5 ? PET.run : Math.min(PET.walk, 1.5 + dist * 2);
    this.moveToward(target, speed, dt, nav);
    return mode === 'revive' && Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z) < 1.4;
  }

  /** Drop it next to its player (on the navmesh); false if there's nowhere to stand yet. */
  private place(target: Vec3, owner: Vec3, nav: Nav | null): boolean {
    const spot = nav ? (nav.closest(target, { x: 2, y: 2.5, z: 2 }) ?? nav.closest(owner, { x: 2, y: 2.5, z: 2 })) : target;
    if (!spot) {
      this.hidden = true;
      return false;
    }
    Object.assign(this.pos, spot);
    this.hidden = false;
    this.stuck = 0;
    this.path = [];
    return true;
  }

  private face(p: Vec3): void {
    const dx = p.x - this.pos.x;
    const dz = p.z - this.pos.z;
    if (Math.hypot(dx, dz) > 0.05) this.yaw = Math.atan2(-dx, -dz);
  }

  private moveToward(goal: Vec3, speed: number, dt: number, nav: Nav | null): void {
    this.repathIn -= dt;
    if (this.repathIn <= 0 || this.pathIdx >= this.path.length) {
      const path = nav ? nav.path(this.pos, goal) : [goal];
      this.repathIn = 0.5;
      if (!path) {
        this.stuck += 0.5;
        this.path = [];
        return;
      }
      this.path = path;
      this.pathIdx = path.length > 1 ? 1 : 0;
    }
    if (this.path.length === 0) {
      this.stuck += dt;
      return;
    }
    while (this.pathIdx < this.path.length - 1) {
      const c = this.path[this.pathIdx]!;
      if (Math.hypot(c.x - this.pos.x, c.z - this.pos.z) > 0.2) break;
      this.pathIdx++;
    }
    const c = this.path[this.pathIdx] ?? goal;
    const dx = c.x - this.pos.x;
    const dz = c.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) return;
    const step = Math.min(d, speed * dt);
    this.pos.x += (dx / d) * step;
    this.pos.z += (dz / d) * step;
    // Ride the navmesh surface (ramps, stairs).
    const on = nav?.closest(this.pos, { x: 0.5, y: 1.5, z: 0.5 });
    if (on) this.pos.y = on.y;
    else this.pos.y += (c.y - this.pos.y) * Math.min(1, step / d);
    this.speed = step / dt;
    this.stuck = 0;
    const want = Math.atan2(-dx, -dz);
    this.yaw += Math.max(-10 * dt, Math.min(10 * dt, angleDiff(want, this.yaw)));
  }
}
