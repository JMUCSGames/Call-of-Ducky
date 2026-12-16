import { RAPIER } from '../world/physics';
import type { Vec3 } from './player/motor';

export const DUMMY = {
  radius: 0.3,
  height: 1.75,
  headRadius: 0.16,
  headY: 1.58,
  chestY: 1.15,
  health: 100,
  heavyHealth: 300,
  respawn: 3,
} as const;

export interface DummySpec {
  pos: Vec3;
  /** Optional back-and-forth path: moves between pos and `to` at `speed` m/s. */
  to?: Vec3;
  speed?: number;
  /** Armored: much more health, drawn darker. Stand-in for tougher enemies. */
  heavy?: boolean;
  /** Stays down when killed (mission targets). */
  noRespawn?: boolean;
  /** Takes no damage unless someone has pinged it (Proving Ground marking drill). */
  shielded?: boolean;
  /** Script tag. */
  tag?: string;
}

/**
 * Practice target for M2 (enemies arrive in M3). A kinematic capsule body with a
 * separate head collider for headshots. Drops when killed and pops back up.
 */
export class Dummy {
  readonly body: RAPIER.RigidBody;
  readonly bodyCollider: RAPIER.Collider;
  readonly headCollider: RAPIER.Collider;
  readonly pos: Vec3;
  readonly prev: Vec3;
  readonly maxHealth: number;
  health: number;
  alive = true;
  /** Seconds until it pops back up (while dead). */
  respawnIn = 0;
  /** 0 = standing, 1 = fully down. For the view. */
  down = 0;
  private t = 0;

  constructor(
    readonly id: number,
    private readonly world: RAPIER.World,
    private readonly spec: DummySpec,
  ) {
    this.maxHealth = spec.heavy ? DUMMY.heavyHealth : DUMMY.health;
    this.health = this.maxHealth;
    this.pos = { ...spec.pos };
    this.prev = { ...spec.pos };
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spec.pos.x, spec.pos.y, spec.pos.z));
    const hh = (DUMMY.height - 0.35) / 2 - DUMMY.radius;
    this.bodyCollider = world.createCollider(
      RAPIER.ColliderDesc.capsule(hh, DUMMY.radius).setTranslation(0, hh + DUMMY.radius, 0),
      this.body,
    );
    this.headCollider = world.createCollider(
      RAPIER.ColliderDesc.ball(DUMMY.headRadius).setTranslation(0, DUMMY.headY, 0),
      this.body,
    );
  }

  get heavy(): boolean {
    return !!this.spec.heavy;
  }

  get shielded(): boolean {
    return !!this.spec.shielded;
  }

  get tag(): string {
    return this.spec.tag ?? '';
  }

  get chest(): Vec3 {
    return { x: this.pos.x, y: this.pos.y + DUMMY.chestY, z: this.pos.z };
  }

  step(dt: number): void {
    this.prev.x = this.pos.x;
    this.prev.y = this.pos.y;
    this.prev.z = this.pos.z;

    if (!this.alive) {
      this.down = Math.min(1, this.down + dt * 5);
      this.respawnIn -= dt;
      if (this.respawnIn <= 0 && !this.spec.noRespawn) {
        this.alive = true;
        this.health = this.maxHealth;
        this.bodyCollider.setEnabled(true);
        this.headCollider.setEnabled(true);
      }
      return;
    }
    this.down = Math.max(0, this.down - dt * 4);

    const { to, speed } = this.spec;
    if (to && speed) {
      const from = this.spec.pos;
      const len = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
      this.t += (dt * speed) / len;
      const k = 1 - Math.abs(((this.t % 2) + 2) % 2 - 1); // ping-pong 0..1..0
      this.pos.x = from.x + (to.x - from.x) * k;
      this.pos.y = from.y + (to.y - from.y) * k;
      this.pos.z = from.z + (to.z - from.z) * k;
      this.body.setNextKinematicTranslation(this.pos);
    }
  }

  /** Returns true if this hit killed it. */
  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    if (this.health > 0) return false;
    this.alive = false;
    this.respawnIn = DUMMY.respawn;
    this.bodyCollider.setEnabled(false);
    this.headCollider.setEnabled(false);
    return true;
  }

  dispose(): void {
    this.world.removeRigidBody(this.body);
  }
}

/** The M2 shooting range in the greybox yard. */
export const RANGE_DUMMIES: DummySpec[] = [
  // Static row north of the spawn, at increasing distances.
  { pos: { x: -6, y: 0, z: 2 } },
  { pos: { x: -2, y: 0, z: -4 } },
  { pos: { x: 2, y: 0, z: -10 } },
  { pos: { x: -4, y: 0, z: -22 } },
  // Movers for tracking practice.
  { pos: { x: -10, y: 0, z: 0 }, to: { x: 10, y: 0, z: 0 }, speed: 3 },
  { pos: { x: 20, y: 0, z: 10 }, to: { x: 20, y: 0, z: -2 }, speed: 4.5 },
  // On the raised platform (long range from spawn).
  { pos: { x: 14, y: 2.5, z: -12 } },
  // Inside the building.
  { pos: { x: -14, y: 0, z: -16 } },
  // Armored targets (3× health), next to regular ones for comparison.
  { pos: { x: 6, y: 0, z: -4 }, heavy: true },
  { pos: { x: -12, y: 0, z: 8 }, heavy: true },
  { pos: { x: 24, y: 0, z: -18 }, to: { x: 24, y: 0, z: 14 }, speed: 2.5, heavy: true },
  // Far corner, for the sniper.
  { pos: { x: -24, y: 0, z: -26 } },
];
