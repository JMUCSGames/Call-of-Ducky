import { beforeAll, describe, expect, it } from 'vitest';
import { Sim } from '../src/game/sim';
import { MOVE } from '../src/game/player/motor';
import { Act, type PlayerCommand } from '../src/input/command';
import { RAPIER, initPhysics } from '../src/world/physics';

const DT = 1 / 60;
const idle: PlayerCommand = { moveX: 0, moveY: 0, yawDelta: 0, pitchDelta: 0, actions: 0, adsLook: 1, aimAssist: 0 };

function flatWorld(): Sim {
  const sim = new Sim();
  sim.world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
  return sim;
}

function run(sim: Sim, cmd: PlayerCommand, ticks: number): void {
  for (let i = 0; i < ticks; i++) sim.step(DT, new Map([[0, cmd]]));
}

beforeAll(async () => {
  await initPhysics();
});

describe('PlayerMotor', () => {
  it('falls onto the ground and stays grounded', () => {
    const sim = flatWorld();
    const p = sim.addPlayer(0, { x: 0, y: 2, z: 0 });
    run(sim, idle, 90);
    expect(p.motor.state.grounded).toBe(true);
    expect(p.motor.state.pos.y).toBeCloseTo(0, 1);
  });

  it('walks forward (-Z at yaw 0) at walk speed', () => {
    const sim = flatWorld();
    const p = sim.addPlayer(0, { x: 0, y: 0.05, z: 0 });
    run(sim, idle, 20);
    const z0 = p.motor.state.pos.z;
    run(sim, { ...idle, moveY: 1 }, 60);
    const travelled = z0 - p.motor.state.pos.z;
    expect(travelled).toBeGreaterThan(MOVE.walkSpeed * 0.85);
    expect(travelled).toBeLessThan(MOVE.walkSpeed * 1.05);
  });

  it('jumps and lands', () => {
    const sim = flatWorld();
    const p = sim.addPlayer(0, { x: 0, y: 0.05, z: 0 });
    run(sim, idle, 20);
    run(sim, { ...idle, actions: Act.Jump }, 1);
    run(sim, idle, 15);
    expect(p.motor.state.pos.y).toBeGreaterThan(0.5);
    run(sim, idle, 60);
    expect(p.motor.state.grounded).toBe(true);
  });

  it('crouch toggles and blocks standing under a low ceiling', () => {
    const sim = flatWorld();
    const p = sim.addPlayer(0, { x: 0, y: 0.05, z: 0 });
    run(sim, idle, 20);
    run(sim, { ...idle, actions: Act.Crouch }, 1);
    run(sim, idle, 20);
    expect(p.motor.state.crouched).toBe(true);
    expect(p.motor.state.eyeHeight).toBeCloseTo(MOVE.crouchEye);

    // Low ceiling at 1.4 m: can't stand up.
    sim.world.createCollider(RAPIER.ColliderDesc.cuboid(2, 0.1, 2).setTranslation(0, 1.5, 0));
    sim.world.step();
    run(sim, { ...idle, actions: Act.Crouch }, 1);
    expect(p.motor.state.crouched).toBe(true);
  });

  it('sprints faster than walking', () => {
    const sim = flatWorld();
    const p = sim.addPlayer(0, { x: 0, y: 0.05, z: 0 });
    run(sim, idle, 20);
    const z0 = p.motor.state.pos.z;
    run(sim, { ...idle, moveY: 1, actions: Act.SprintHold }, 60);
    expect(z0 - p.motor.state.pos.z).toBeGreaterThan(MOVE.walkSpeed * 1.2);
  });

  it('is deterministic for the same command stream', () => {
    const go = () => {
      const sim = flatWorld();
      const p = sim.addPlayer(0, { x: 0, y: 1, z: 0 });
      for (let i = 0; i < 240; i++) {
        const cmd: PlayerCommand = { moveX: Math.sin(i / 20), moveY: 1, yawDelta: 0.01, pitchDelta: 0, actions: i % 70 === 0 ? Act.Jump : 0, adsLook: 1, aimAssist: 0 };
        sim.step(DT, new Map([[0, cmd]]));
      }
      return p.motor.state.pos;
    };
    expect(go()).toEqual(go());
  });
});
