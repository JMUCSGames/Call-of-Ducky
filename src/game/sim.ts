import type { PlayerCommand } from '../input/command';
import { RAPIER, createWorld } from '../world/physics';
import { PlayerMotor, type MotorState, type Vec3 } from './player/motor';

export interface SimPlayer {
  slot: number;
  motor: PlayerMotor;
  /** State at the end of the previous tick, for render interpolation. */
  prev: MotorState;
}

/**
 * The shared world simulation. Takes one command per player per tick and
 * advances everything by a fixed step. No rendering, DOM or wall-clock time.
 */
export class Sim {
  readonly world: RAPIER.World;
  readonly players = new Map<number, SimPlayer>();
  tick = 0;

  constructor() {
    this.world = createWorld();
  }

  addPlayer(slot: number, spawn: Vec3, yaw = 0): SimPlayer {
    this.removePlayer(slot);
    const motor = new PlayerMotor(this.world, spawn, yaw);
    const p: SimPlayer = { slot, motor, prev: cloneState(motor.state) };
    this.players.set(slot, p);
    return p;
  }

  removePlayer(slot: number): void {
    const p = this.players.get(slot);
    if (!p) return;
    p.motor.dispose();
    this.players.delete(slot);
  }

  step(dt: number, commands: ReadonlyMap<number, PlayerCommand>): void {
    for (const p of this.players.values()) {
      copyState(p.motor.state, p.prev);
      const cmd = commands.get(p.slot);
      if (cmd) p.motor.step(cmd, dt);
    }
    // Moves kinematic bodies to their new positions so next tick's queries see them.
    this.world.step();
    this.tick++;
  }
}

function cloneState(s: MotorState): MotorState {
  return { ...s, pos: { ...s.pos }, vel: { ...s.vel } };
}

function copyState(from: MotorState, to: MotorState): void {
  Object.assign(to, from, { pos: { ...from.pos }, vel: { ...from.vel } });
}
