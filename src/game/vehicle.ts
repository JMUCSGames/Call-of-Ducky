import { MOUNTED_GUNS, type MountedGunDef, type VehicleDef } from '../content/vehicles';
import { RAPIER } from '../world/physics';
import type { Vec3 } from './player/motor';

const GRAVITY = 18;
/** Car steering keeps working down to this speed (m/s), fading below it. */
const STEER_SPEED = 5;
/** Ground rays start this far above the vehicle's base (inside its box, which they ignore). */
const GROUND_PROBE = 1.2;

/**
 * A vehicle or a fixed gun emplacement (PLAN.md decision 15). Plain state plus a
 * Rapier kinematic body. Its collision box rides a little above the ground, so a
 * character controller slides it along walls without snagging on the floor;
 * height comes from rays down at the front, middle and back (ramps, drops).
 * Who sits where, shooting and damage are the sim's job; this class drives and
 * aims.
 */
export class Vehicle {
  readonly pos: Vec3;
  readonly prevPos: Vec3;
  yaw: number;
  prevYaw: number;
  /** Signed forward speed, m/s. */
  speed = 0;
  private vy = 0;
  /** Visual tilt from the ground under it (radians), and its previous value. */
  pitch = 0;
  roll = 0;
  health: number;
  destroyed = false;
  /** The last player to damage it (gets the credit when it blows up). */
  lastHitBy = -1;
  /** Player slot in each seat, or -1. */
  readonly seats: number[];
  /** Driver input this tick: throttle and steering, -1..1. */
  readonly input = { throttle: 0, steer: 0 };
  /** Where the gunner is aiming (world yaw/pitch) and where the gun actually points. */
  aimYaw: number;
  aimPitch = 0;
  gunYaw: number;
  gunPitch = 0;
  prevGunYaw: number;
  prevGunPitch = 0;
  /** MG heat 0..1; locked out after reaching 1 until it cools below half. */
  heat = 0;
  overheated = false;
  /** Seconds until the gun can fire again (cannon/rocket reload). */
  cooldown = 0;
  sinceShot = 99;
  /** Shots fired (tracer cadence). */
  shots = 0;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController | null;
  private readonly shape: RAPIER.Cuboid;

  constructor(
    readonly id: number,
    readonly def: VehicleDef,
    private readonly world: RAPIER.World,
    pos: Vec3,
    yaw: number,
    /** Home team (-1 = neutral); anyone can use it. */
    readonly team: number,
    /** Colliders the vehicle collides with when moving: the level and other vehicles, not people. */
    private readonly solid: (c: RAPIER.Collider) => boolean,
  ) {
    this.pos = { ...pos };
    this.prevPos = { ...pos };
    this.yaw = this.prevYaw = yaw;
    this.aimYaw = this.gunYaw = this.prevGunYaw = yaw;
    this.health = def.health;
    this.seats = def.seats.map(() => -1);
    const h = def.box.half;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y, pos.z).setRotation(yawQuat(yaw)));
    this.collider = world.createCollider(RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z).setTranslation(def.box.at.x, def.box.at.y, def.box.at.z), this.body);
    this.shape = new RAPIER.Cuboid(h.x - 0.06, h.y - 0.1, h.z - 0.06);
    if (def.mobile) {
      // Only for sliding along walls: the box rides above the ground, and height comes from ground rays.
      const c = world.createCharacterController(0.05);
      c.setSlideEnabled(true);
      this.controller = c;
    } else {
      this.controller = null;
    }
  }

  get gun(): MountedGunDef {
    return MOUNTED_GUNS[this.def.gun.id];
  }

  /** Seat index a player is in, or -1. */
  seatOf(slot: number): number {
    return this.seats.indexOf(slot);
  }

  get driver(): number {
    const i = this.def.seats.findIndex((s) => s.drives);
    return i >= 0 ? this.seats[i]! : -1;
  }

  get gunner(): number {
    const i = this.def.seats.findIndex((s) => s.gun);
    return i >= 0 ? this.seats[i]! : -1;
  }

  get occupied(): boolean {
    return this.seats.some((s) => s >= 0);
  }

  /** Local point → world (yaw only; tilt is cosmetic). */
  toWorld(p: Vec3, at: Vec3 = this.pos, yaw = this.yaw): Vec3 {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return { x: at.x + p.x * c + p.z * s, y: at.y + p.y, z: at.z - p.x * s + p.z * c };
  }

  /** World point → local. */
  toLocal(p: Vec3): Vec3 {
    const dx = p.x - this.pos.x;
    const dz = p.z - this.pos.z;
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    return { x: dx * c - dz * s, y: p.y - this.pos.y, z: dx * s + dz * c };
  }

  /** Where the gun's barrel ends, and the direction it points. */
  muzzle(): { origin: Vec3; dir: Vec3 } {
    const pivot = this.toWorld(this.def.gun.pivot);
    const cp = Math.cos(this.gunPitch);
    const dir = { x: -Math.sin(this.gunYaw) * cp, y: Math.sin(this.gunPitch), z: -Math.cos(this.gunYaw) * cp };
    const b = this.def.gun.barrel;
    return { origin: { x: pivot.x + dir.x * b, y: pivot.y + dir.y * b, z: pivot.z + dir.z * b }, dir };
  }

  /** Clamp a world aim to what the gun can reach (arc and elevation). */
  clampAim(yaw: number, pitch: number): { yaw: number; pitch: number } {
    const g = this.def.gun;
    let y = yaw;
    if (g.arc !== null) y = this.yaw + Math.max(-g.arc, Math.min(g.arc, wrap(yaw - this.yaw)));
    return { yaw: wrap(y), pitch: Math.max(g.pitchMin, Math.min(g.pitchMax, pitch)) };
  }

  /** Take damage. Returns true if this destroyed it. */
  damage(amount: number, by: number): boolean {
    if (this.destroyed || !Number.isFinite(this.health) || amount <= 0) return false;
    this.health -= amount;
    if (by >= 0) this.lastHitBy = by;
    if (this.health > 0) return false;
    this.health = 0;
    this.destroyed = true;
    this.speed = 0;
    return true;
  }

  /** Can the gun fire now? (Cooldown done, not overheated, not wrecked.) */
  get ready(): boolean {
    return !this.destroyed && this.cooldown <= 0 && !this.overheated;
  }

  /** Bookkeeping after a shot. */
  fired(): void {
    const g = this.gun;
    this.cooldown = g.cooldown;
    this.sinceShot = 0;
    if (g.heatPerShot > 0) {
      this.heat = Math.min(1, this.heat + g.heatPerShot);
      if (this.heat >= 1) this.overheated = true;
    }
  }

  /** Drive, settle on the ground, cool the gun and turn the turret. Call once per tick. */
  step(dt: number): void {
    this.prevPos.x = this.pos.x;
    this.prevPos.y = this.pos.y;
    this.prevPos.z = this.pos.z;
    this.prevYaw = this.yaw;
    this.prevGunYaw = this.gunYaw;
    this.prevGunPitch = this.gunPitch;

    const g = this.gun;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.sinceShot += dt;
    if (this.sinceShot > g.coolDelay) this.heat = Math.max(0, this.heat - g.coolRate * dt);
    if (this.overheated && this.heat < 0.5) this.overheated = false;

    // Turret: slew toward the gunner's aim (instant for hand-swung guns).
    const aim = this.clampAim(this.aimYaw, this.aimPitch);
    const t = this.def.gun.traverse * dt;
    this.gunYaw = wrap(this.gunYaw + clamp(wrap(aim.yaw - this.gunYaw), t));
    this.gunPitch += clamp(aim.pitch - this.gunPitch, t);
    if (this.def.gun.arc !== null) {
      // Emplacements turn with nothing; keep the gun inside its arc as stated.
      const c = this.clampAim(this.gunYaw, this.gunPitch);
      this.gunYaw = c.yaw;
      this.gunPitch = c.pitch;
    }

    if (!this.controller) return;
    const d = this.def;
    if (this.destroyed) {
      this.speed = 0;
    } else {
      const { throttle, steer } = this.driver >= 0 ? this.input : { throttle: 0, steer: 0 };
      // Throttle: forward accelerates, backward brakes and then reverses.
      if (throttle > 0.05) {
        this.speed = this.speed < 0 ? approach(this.speed, 0, d.brake * dt) : approach(this.speed, d.maxSpeed * throttle, d.accel * dt);
      } else if (throttle < -0.05) {
        this.speed = this.speed > 0 ? approach(this.speed, 0, d.brake * dt) : approach(this.speed, -d.reverseSpeed * -throttle, d.accel * dt);
      } else {
        this.speed = approach(this.speed, 0, d.drag * dt);
      }
      // Steering: right on the stick turns right (yaw goes down). Cars steer by
      // rolling; reversing swaps the direction like a real car.
      let turn = -steer * d.turnRate * dt;
      if (!d.pivot) turn *= Math.min(1, Math.abs(this.speed) / STEER_SPEED) * Math.sign(this.speed || 1);
      if (turn !== 0 && this.canTurnTo(this.yaw + turn)) this.yaw = wrap(this.yaw + turn);
    }

    // Sideways and forward: the box (riding above the ground) slides along walls.
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    if (this.speed !== 0) {
      const desired = { x: fx * this.speed * dt, y: 0, z: fz * this.speed * dt };
      this.controller.computeColliderMovement(this.collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, this.solid);
      const moved = this.controller.computedMovement();
      // Ran into something: lose most of the speed.
      const along = moved.x * fx + moved.z * fz;
      if (Math.abs(this.speed) > 1 && Math.abs(along) < Math.abs(this.speed * dt) * 0.5) this.speed *= 0.5;
      this.pos.x += moved.x;
      this.pos.z += moved.z;
    }

    // Up and down: rest on the highest ground under the front, middle or back; fall when there's none.
    const h = d.box.half;
    const front = this.groundAt(0, -h.z * 0.85);
    const back = this.groundAt(0, h.z * 0.85);
    const ground = Math.max(front, back, this.groundAt(0, 0));
    if (ground >= this.pos.y - 0.02) {
      this.pos.y = ground;
      this.vy = 0;
    } else {
      this.vy -= GRAVITY * dt;
      this.pos.y = Math.max(ground, this.pos.y + this.vy * dt);
      if (this.pos.y === ground) this.vy = 0;
    }
    this.body.setNextKinematicTranslation(this.pos);
    this.body.setNextKinematicRotation(yawQuat(this.yaw));

    // Lean with the ground (cosmetic).
    const left = this.groundAt(-h.x * 0.85, 0);
    const right = this.groundAt(h.x * 0.85, 0);
    const k = 1 - Math.exp(-10 * dt);
    this.pitch += (Math.atan2(front - back, h.z * 1.7) - this.pitch) * k;
    this.roll += (Math.atan2(left - right, h.x * 1.7) - this.roll) * k;
  }

  /** Height of the ground under a local point (level and other vehicles), or far below if none. */
  private groundAt(lx: number, lz: number): number {
    const p = this.toWorld({ x: lx, y: GROUND_PROBE, z: lz });
    const hit = this.world.castRay(new RAPIER.Ray(p, { x: 0, y: -1, z: 0 }), GROUND_PROBE + 6, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, this.collider, this.body, this.solid);
    return hit ? p.y - hit.timeOfImpact : this.pos.y - 6;
  }

  /** Would the box fit at this heading? (Stops a long vehicle swinging into a wall.) */
  private canTurnTo(yaw: number): boolean {
    const center = this.toWorld(this.def.box.at, this.pos, yaw);
    let blocked = false;
    this.world.intersectionsWithShape(center, yawQuat(yaw), this.shape, () => {
      blocked = true;
      return false;
    }, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, this.collider, this.body, this.solid);
    return !blocked;
  }

  dispose(): void {
    if (this.controller) this.world.removeCharacterController(this.controller);
    this.world.removeRigidBody(this.body);
  }
}

function yawQuat(yaw: number) {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function approach(v: number, target: number, max: number): number {
  return v < target ? Math.min(v + max, target) : Math.max(v - max, target);
}

function clamp(v: number, max: number): number {
  return Math.max(-max, Math.min(max, v));
}

export function wrap(a: number): number {
  const TAU = Math.PI * 2;
  return ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
}
