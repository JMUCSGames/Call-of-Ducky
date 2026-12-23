import { Act, EMPTY_COMMAND, has, pressed, type PlayerCommand } from '../../input/command';
import { RAPIER } from '../../world/physics';

export const MOVE = {
  radius: 0.35,
  standHeight: 1.8,
  crouchHeight: 1.2,
  standEye: 1.65,
  crouchEye: 1.05,
  walkSpeed: 4.5,
  sprintSpeed: 7,
  crouchSpeed: 2.2,
  groundAccel: 60,
  airAccel: 12,
  jumpSpeed: 5.6,
  gravity: 18,
  maxStep: 0.35,
  maxSlopeDeg: 50,
  /** Seconds to move between stand and crouch eye heights. */
  crouchTime: 0.15,
  // Downed: crawling, eye near the ground.
  downedEye: 0.55,
  crawlSpeed: 1.1,
  headRadius: 0.17,
  /** Parachute (Battle drop): fall speed and steering. */
  chuteFall: 4.5,
  chuteAccel: 8,
} as const;

const PITCH_LIMIT = (89 * Math.PI) / 180;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Plain-data state, so it can be snapshotted and interpolated. */
export interface MotorState {
  /** Feet position. */
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  eyeHeight: number;
  grounded: boolean;
  crouched: boolean;
  sprinting: boolean;
}

/**
 * First-person movement on a Rapier kinematic character controller. The body
 * origin is at the feet; the capsule collider is offset upward so crouching only
 * shrinks it from the top.
 */
export class PlayerMotor {
  readonly state: MotorState;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;
  private prevCmd: PlayerCommand = { ...EMPTY_COMMAND };
  private sprintToggle = false;
  /** Set by the weapon system each tick: heavier guns and ADS slow you down. */
  speedMult = 1;
  /** Set by the weapon system: firing or aiming cancels sprint. */
  sprintBlocked = false;
  /** Downed players crawl: forced low, slow, no jumping or sprinting. */
  downed = false;
  /** Floating down under a parachute (Battle drop); closes on landing. */
  chute = false;
  /** Separate head hitbox (enemies, for headshots). Follows the eye height. */
  readonly headCollider: RAPIER.Collider | null = null;
  private readonly ownHead: ((c: RAPIER.Collider) => boolean) | undefined;

  constructor(
    private readonly world: RAPIER.World,
    spawn: Vec3,
    yaw = 0,
    opts: { head?: boolean } = {},
  ) {
    this.state = {
      pos: { ...spawn },
      vel: { x: 0, y: 0, z: 0 },
      yaw,
      pitch: 0,
      eyeHeight: MOVE.standEye,
      grounded: false,
      crouched: false,
      sprinting: false,
    };
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z),
    );
    const hh = halfHeight(MOVE.standHeight);
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(hh, MOVE.radius).setTranslation(0, hh + MOVE.radius, 0),
      this.body,
    );
    if (opts.head) {
      const head = world.createCollider(RAPIER.ColliderDesc.ball(MOVE.headRadius).setTranslation(0, MOVE.standEye, 0), this.body);
      this.headCollider = head;
      // The movement query must not collide with our own head.
      this.ownHead = (c) => c.handle !== head.handle;
    }
    this.controller = world.createCharacterController(0.02);
    this.controller.enableAutostep(MOVE.maxStep, 0.2, false);
    this.controller.enableSnapToGround(0.3);
    this.controller.setMaxSlopeClimbAngle((MOVE.maxSlopeDeg * Math.PI) / 180);
    this.controller.setSlideEnabled(true);
  }

  step(cmd: PlayerCommand, dt: number): void {
    const s = this.state;
    const prev = this.prevCmd;

    // Look.
    s.yaw = wrapAngle(s.yaw + cmd.yawDelta);
    s.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, s.pitch + cmd.pitchDelta));

    // Crouch toggles; jumping while crouched stands up instead.
    if (this.downed) this.setCrouched(true);
    else if (pressed(cmd, prev, Act.Crouch)) this.setCrouched(!s.crouched);
    const jumpPressed = !this.downed && pressed(cmd, prev, Act.Jump);
    if (jumpPressed && s.crouched) this.setCrouched(false);

    // Sprint: toggled by an L3 press, held by Shift. Ends when you stop pushing forward or crouch.
    if (pressed(cmd, prev, Act.Sprint)) this.sprintToggle = !this.sprintToggle;
    if (cmd.moveY < 0.5 || s.crouched || this.sprintBlocked || this.downed) this.sprintToggle = false;
    s.sprinting = !this.downed && !s.crouched && !this.sprintBlocked && cmd.moveY >= 0.5 && (this.sprintToggle || has(cmd, Act.SprintHold));

    // Horizontal velocity: accelerate toward the stick direction (stick magnitude scales speed).
    const speed = this.downed ? MOVE.crawlSpeed : (s.crouched ? MOVE.crouchSpeed : s.sprinting ? MOVE.sprintSpeed : MOVE.walkSpeed) * this.speedMult;
    const sin = Math.sin(s.yaw);
    const cos = Math.cos(s.yaw);
    // Forward = (-sin, 0, -cos); right = (cos, 0, -sin).
    const wishX = (-sin * cmd.moveY + cos * cmd.moveX) * speed;
    const wishZ = (-cos * cmd.moveY - sin * cmd.moveX) * speed;
    const accel = (s.grounded ? MOVE.groundAccel : this.chute ? MOVE.chuteAccel : MOVE.airAccel) * dt;
    s.vel.x = approach(s.vel.x, wishX, accel);
    s.vel.z = approach(s.vel.z, wishZ, accel);

    // Vertical.
    if (s.grounded && jumpPressed && !s.crouched) {
      s.vel.y = MOVE.jumpSpeed;
      s.grounded = false;
    } else {
      s.vel.y -= MOVE.gravity * dt;
    }
    if (this.chute) s.vel.y = Math.max(s.vel.y, -MOVE.chuteFall);

    const desired = { x: s.vel.x * dt, y: s.vel.y * dt, z: s.vel.z * dt };
    // Thrown grenades (dynamic bodies) don't block players.
    this.controller.computeColliderMovement(this.collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, this.ownHead);
    const moved = this.controller.computedMovement();
    const grounded = this.controller.computedGrounded();

    // Hit the ceiling: stop rising. Landed: stop falling.
    if (s.vel.y > 0 && moved.y < desired.y - 1e-4) s.vel.y = 0;
    if (grounded && s.vel.y < 0) s.vel.y = 0;
    // Bumped into a wall: drop the blocked part of the velocity so we don't "stick".
    if (dt > 0) {
      s.vel.x = moved.x / dt;
      s.vel.z = moved.z / dt;
    }
    s.grounded = grounded;
    if (grounded) this.chute = false;

    s.pos.x += moved.x;
    s.pos.y += moved.y;
    s.pos.z += moved.z;
    this.body.setNextKinematicTranslation(s.pos);

    const targetEye = this.downed ? MOVE.downedEye : s.crouched ? MOVE.crouchEye : MOVE.standEye;
    const eyeRate = ((MOVE.standEye - MOVE.crouchEye) / MOVE.crouchTime) * dt;
    s.eyeHeight = approach(s.eyeHeight, targetEye, eyeRate);
    this.headCollider?.setTranslationWrtParent({ x: 0, y: s.eyeHeight - 0.02, z: 0 });

    this.prevCmd = cmd;
  }

  /** Crouch or stand directly (AI). Standing fails without headroom. */
  setCrouch(crouch: boolean): void {
    this.setCrouched(crouch);
  }

  /** Move instantly (respawn). */
  teleport(p: Vec3): void {
    const s = this.state;
    Object.assign(s.pos, p);
    Object.assign(s.vel, { x: 0, y: 0, z: 0 });
    this.body.setTranslation(p, true);
    this.body.setNextKinematicTranslation(p);
  }

  /** Turn collision (and so hit detection) on or off, for the dead. */
  setEnabled(on: boolean): void {
    this.collider.setEnabled(on);
    this.headCollider?.setEnabled(on);
  }

  private setCrouched(crouch: boolean): void {
    if (crouch === this.state.crouched) return;
    if (!crouch && !this.canStand()) return;
    const hh = halfHeight(crouch ? MOVE.crouchHeight : MOVE.standHeight);
    this.collider.setHalfHeight(hh);
    this.collider.setTranslationWrtParent({ x: 0, y: hh + MOVE.radius, z: 0 });
    this.state.crouched = crouch;
  }

  /** Is there headroom for the standing capsule? */
  private canStand(): boolean {
    const hh = halfHeight(MOVE.standHeight);
    const p = this.state.pos;
    let blocked = false;
    this.world.intersectionsWithShape(
      { x: p.x, y: p.y + hh + MOVE.radius + 0.02, z: p.z },
      { x: 0, y: 0, z: 0, w: 1 },
      new RAPIER.Capsule(hh, MOVE.radius - 0.02),
      () => {
        blocked = true;
        return false;
      },
      undefined,
      undefined,
      this.collider,
      this.body,
    );
    return !blocked;
  }

  dispose(): void {
    this.world.removeCharacterController(this.controller);
    this.world.removeRigidBody(this.body);
  }
}

function halfHeight(total: number): number {
  return total / 2 - MOVE.radius;
}

function approach(v: number, target: number, maxDelta: number): number {
  return v < target ? Math.min(v + maxDelta, target) : Math.max(v - maxDelta, target);
}

function wrapAngle(a: number): number {
  const TAU = Math.PI * 2;
  return ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
}
