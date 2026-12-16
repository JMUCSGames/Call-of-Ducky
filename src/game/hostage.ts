import { EMPTY_COMMAND, type PlayerCommand } from '../input/command';
import type { Nav } from '../world/nav';
import type { RAPIER } from '../world/physics';
import { angleDiff } from './aimAssist';
import { PlayerMotor, type MotorState, type Vec3 } from './player/motor';

export const HOSTAGE = {
  health: 60,
  /** Stops this close to the player it follows. */
  followDistance: 2.2,
  /** Picks the nearest player to follow; gives up on anyone further than this. */
  maxLeash: 40,
} as const;

/** Hostage ids start here (after practice targets, before enemies). */
export const HOSTAGE_ID_BASE = 5000;

export type HostageState = 'captive' | 'following' | 'dead';

/**
 * A civilian to rescue (Two Doors). Kneels until freed, then follows the
 * nearest player along the navmesh. Can be shot by anyone, so watch your fire.
 */
export class Hostage {
  readonly motor: PlayerMotor;
  readonly prev: MotorState;
  health: number = HOSTAGE.health;
  state: HostageState = 'captive';
  /** Slot of the player being followed, or -1. */
  following = -1;
  private path: Vec3[] = [];
  private pathIdx = 0;
  private repathIn = 0;

  constructor(
    readonly id: number,
    world: RAPIER.World,
    spawn: Vec3,
    yaw: number,
  ) {
    this.motor = new PlayerMotor(world, spawn, yaw);
    this.motor.speedMult = 0.95;
    this.motor.setCrouch(true);
    this.prev = { ...this.motor.state, pos: { ...spawn }, vel: { x: 0, y: 0, z: 0 } };
  }

  get alive(): boolean {
    return this.state !== 'dead';
  }

  get pos(): Vec3 {
    return this.motor.state.pos;
  }

  get chest(): Vec3 {
    const s = this.motor.state;
    return { x: s.pos.x, y: s.pos.y + s.eyeHeight - 0.45, z: s.pos.z };
  }

  /** Returns true if this killed them. */
  damage(amount: number): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    if (this.health > 0) return false;
    this.state = 'dead';
    this.motor.setEnabled(false);
    return true;
  }

  free(): void {
    if (this.state === 'captive') this.state = 'following';
  }

  /** `players`: positions of players who are up, by slot. */
  step(dt: number, nav: Nav | null, players: Map<number, Vec3>): void {
    const s = this.motor.state;
    Object.assign(this.prev.pos, s.pos);
    this.prev.yaw = s.yaw;
    this.prev.eyeHeight = s.eyeHeight;
    if (this.state === 'dead') return;

    let cmd: PlayerCommand = EMPTY_COMMAND;
    if (this.state === 'following') {
      if (s.crouched) this.motor.setCrouch(false);
      // Follow whoever is closest.
      let best = -1;
      let bestD: number = HOSTAGE.maxLeash;
      for (const [slot, p] of players) {
        const d = Math.hypot(p.x - s.pos.x, p.z - s.pos.z);
        if (d < bestD) {
          bestD = d;
          best = slot;
        }
      }
      this.following = best;
      const target = best >= 0 ? players.get(best)! : null;
      if (target && bestD > HOSTAGE.followDistance) cmd = this.moveToward(target, dt, nav);
    }
    this.motor.step(cmd, dt);
  }

  private moveToward(goal: Vec3, dt: number, nav: Nav | null): PlayerCommand {
    const s = this.motor.state;
    this.repathIn -= dt;
    if (this.repathIn <= 0 || this.pathIdx >= this.path.length) {
      this.path = nav?.path(s.pos, goal) ?? [goal];
      this.pathIdx = this.path.length > 1 ? 1 : 0;
      this.repathIn = 0.75;
    }
    while (this.pathIdx < this.path.length - 1) {
      const c = this.path[this.pathIdx]!;
      if (Math.hypot(c.x - s.pos.x, c.z - s.pos.z) > 0.35) break;
      this.pathIdx++;
    }
    const c = this.path[this.pathIdx] ?? goal;
    const dx = c.x - s.pos.x;
    const dz = c.z - s.pos.z;
    if (Math.hypot(dx, dz) < 0.05) return EMPTY_COMMAND;
    const want = Math.atan2(-dx, -dz);
    const turn = Math.max(-8 * dt, Math.min(8 * dt, angleDiff(want, s.yaw)));
    return { ...EMPTY_COMMAND, moveY: 1, yawDelta: turn };
  }
}
