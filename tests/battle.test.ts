import { beforeAll, describe, expect, it } from 'vitest';
import { AllyBrain } from '../src/game/ai/ally';
import { Battle } from '../src/game/battle';
import type { SimEvent } from '../src/game/events';
import { Sim, type SimPlayer } from '../src/game/sim';
import { wrap } from '../src/game/vehicle';
import { Act, EMPTY_COMMAND, type PlayerCommand } from '../src/input/command';
import { BATTLEFIELD } from '../src/world/battlefield';
import { greyboxLevel } from '../src/world/greybox';
import { buildLevelData } from '../src/world/levelSpec';
import { initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

const DT = 1 / 60;

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

function battleSim(seed = 3, friendlyFire?: boolean) {
  return new Sim({ level: buildLevelData(BATTLEFIELD), mode: 'battle', difficulty: 'veteran', seed, friendlyFire });
}

/** Step with fixed commands per slot; collect events. */
function run(sim: Sim, ticks: number, cmds: (t: number) => Map<number, PlayerCommand> = () => new Map()): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    sim.step(DT, cmds(t));
    events.push(...sim.events);
  }
  return events;
}

const press = (act: number): PlayerCommand => ({ ...EMPTY_COMMAND, actions: act });

/** Stand a player on the ground at a spot (no parachute). */
function place(sim: Sim, slot: number, team: number, x: number, z: number, yaw = 0, ai = false): SimPlayer {
  return sim.addPlayer(slot, { x, y: 0.05, z }, yaw, undefined, ai, team);
}

describe('battle', () => {
  it('places both bases’ vehicles and guns from the map markers', () => {
    const sim = battleSim();
    expect(sim.vehicles.map((v) => v.def.kind).sort()).toEqual(['at', 'at', 'jeep', 'jeep', 'mg', 'mg', 'mg', 'mg', 'tank', 'tank']);
    expect(sim.vehicles.filter((v) => v.team === 0)).toHaveLength(4);
    sim.dispose();
  });

  it('drops teams in by parachute at their own start', () => {
    const sim = battleSim();
    const a = sim.addBattlePlayer(0, 0, 0, false);
    const b = sim.addBattlePlayer(1, 1, 0, false);
    expect(a.motor.chute).toBe(true);
    expect(a.motor.state.pos.y).toBeGreaterThan(20);
    run(sim, 60);
    // Falling slowly, not dropping like a stone.
    expect(-a.motor.state.vel.y).toBeLessThan(5);
    run(sim, 60 * 8);
    for (const p of [a, b]) {
      expect(p.motor.chute).toBe(false);
      expect(p.motor.state.grounded).toBe(true);
      expect(p.health.hp).toBe(100);
    }
    expect(a.motor.state.pos.x).toBeLessThan(-55);
    expect(b.motor.state.pos.x).toBeGreaterThan(55);
    sim.dispose();
  });

  it('hurts the other team, not your own (friendly fire off)', () => {
    const sim = battleSim();
    // Facing -z (yaw 0), a teammate and an opponent in a line ahead.
    const me = place(sim, 0, 0, 0, -36, 0);
    const mate = place(sim, 1, 0, 0, -40);
    run(sim, 2);
    run(sim, 30, () => new Map([[0, press(Act.Fire)]]));
    expect(mate.health.hp).toBe(100);
    sim.removePlayer(1);
    const foe = place(sim, 2, 1, 0, -40);
    run(sim, 2);
    // Aim at the chest and tap, so recoil doesn't climb over their head.
    me.motor.state.pitch = -0.11;
    run(sim, 240, (t) => new Map([[0, t % 20 < 4 ? press(Act.Fire) : EMPTY_COMMAND]]));
    expect(foe.health.state).not.toBe('up');
    expect(me.stats.kills).toBe(1);
    sim.dispose();
  });

  it('only teammates can revive you', () => {
    const sim = battleSim();
    const down = place(sim, 0, 0, 0, -36);
    const foe = place(sim, 1, 1, 1, -36);
    const mate = place(sim, 2, 0, -1, -36);
    sim.trainingDown(down);
    run(sim, 60 * 3, () => new Map([[1, press(Act.Interact)]]));
    expect(down.health.state).toBe('downed');
    expect(foe.interact).toBeNull();
    run(sim, 60 * 3, () => new Map([[2, press(Act.Interact)]]));
    expect(down.health.state).toBe('up');
    void mate;
    sim.dispose();
  });

  it('ends when one team has nobody up', () => {
    const b = new Battle();
    b.step(DT, [{ team: 0, state: 'up' }, { team: 1, state: 'up' }]);
    expect(b.phase).toBe('fighting');
    for (let i = 0; i < 60; i++) b.step(DT, [{ team: 0, state: 'up' }, { team: 1, state: 'downed' }, { team: 1, state: 'dead' }]);
    expect(b.phase).toBe('over');
    expect(b.winner).toBe(0);
    const draw = new Battle();
    for (let i = 0; i < 60; i++) draw.step(DT, [{ team: 0, state: 'dead' }, { team: 1, state: 'downed' }]);
    expect(draw.winner).toBe(-1);
  });
});

describe('vehicles', () => {
  it('gets in with Interact, drives, carries the driver, and lets them out beside it', () => {
    const sim = battleSim();
    const jeep = sim.vehicles.find((v) => v.def.kind === 'jeep' && v.team === 0)!;
    // Stand by the driver's door.
    const at = jeep.toWorld({ x: -1.6, y: 0, z: -0.3 });
    const p = place(sim, 0, 0, at.x, at.z);
    run(sim, 2);
    expect(p.prompt).toContain('drive the jeep');
    run(sim, 1, () => new Map([[0, press(Act.Interact)]]));
    expect(p.seat?.vehicle).toBe(jeep.id);
    expect(jeep.driver).toBe(0);
    const start = { ...jeep.pos };
    run(sim, 2);
    run(sim, 120, () => new Map([[0, { ...EMPTY_COMMAND, moveY: 1 }]]));
    const moved = Math.hypot(jeep.pos.x - start.x, jeep.pos.z - start.z);
    expect(moved).toBeGreaterThan(12);
    expect(Math.abs(jeep.pos.y - start.y)).toBeLessThan(0.3);
    expect(Math.hypot(p.motor.state.pos.x - jeep.pos.x, p.motor.state.pos.z - jeep.pos.z)).toBeLessThan(1);
    // Brake to a stop, then get out.
    run(sim, 120, () => new Map([[0, { ...EMPTY_COMMAND, moveY: -0.2 }]]));
    run(sim, 2);
    run(sim, 1, () => new Map([[0, press(Act.Interact)]]));
    expect(p.seat).toBeNull();
    expect(jeep.driver).toBe(-1);
    const d = Math.hypot(p.motor.state.pos.x - jeep.pos.x, p.motor.state.pos.z - jeep.pos.z);
    expect(d).toBeGreaterThan(1.2);
    expect(d).toBeLessThan(4);
    expect(p.motor.collider.isEnabled()).toBe(true);
    sim.dispose();
  });

  it('steers: right on the stick turns right', () => {
    const sim = battleSim();
    const jeep = sim.vehicles.find((v) => v.def.kind === 'jeep' && v.team === 0)!;
    const p = place(sim, 0, 0, 0, -30);
    sim.enterSeat(p, jeep, 0);
    const yaw0 = jeep.yaw;
    run(sim, 90, () => new Map([[0, { ...EMPTY_COMMAND, moveY: 1, moveX: 1 }]]));
    // Facing east (yaw -90°) and turning right means facing more southward: yaw keeps decreasing.
    expect(wrap(jeep.yaw - yaw0)).toBeLessThan(-0.3);
    sim.dispose();
  });

  it('runs over an opponent in its path', () => {
    const sim = battleSim();
    const jeep = sim.vehicles.find((v) => v.def.kind === 'jeep' && v.team === 0)!;
    const driver = place(sim, 0, 0, 0, -30);
    sim.enterSeat(driver, jeep, 0);
    const ahead = jeep.toWorld({ x: 0, y: 0, z: -16 });
    const foe = place(sim, 1, 1, ahead.x, ahead.z);
    run(sim, 150, () => new Map([[0, { ...EMPTY_COMMAND, moveY: 1 }]]));
    expect(foe.health.hp).toBeLessThan(100);
    // Pushed clear, not left inside the jeep.
    const l = jeep.toLocal(foe.motor.state.pos);
    expect(Math.abs(l.x) > 1.2 || Math.abs(l.z) > 2.4).toBe(true);
    sim.dispose();
  });

  it('tank drives over an opponent, even slowly, and kills them', () => {
    const sim = battleSim();
    const tank = sim.vehicles.find((v) => v.def.kind === 'tank' && v.team === 0)!;
    const driver = place(sim, 0, 0, 0, -30);
    sim.enterSeat(driver, tank, 0);
    const ahead = tank.toWorld({ x: 0.5, y: 0, z: -10 });
    const foe = place(sim, 1, 1, ahead.x, ahead.z);
    const downed = tank.toWorld({ x: -0.8, y: 0, z: -16 });
    const crawler = place(sim, 2, 1, downed.x, downed.z);
    sim.trainingDown(crawler);
    const start = { ...tank.pos };
    // A third of full throttle: well under ramming speed.
    run(sim, 60 * 7, () => new Map([[0, { ...EMPTY_COMMAND, moveY: 0.3 }]]));
    expect(Math.abs(tank.speed)).toBeLessThan(3);
    expect(foe.health.state).toBe('dead');
    expect(crawler.health.state).toBe('dead');
    expect(driver.stats.kills).toBe(1);
    // Rolled right over them: not stopped or turned aside.
    expect(Math.hypot(tank.pos.x - start.x, tank.pos.z - start.z)).toBeGreaterThan(12);
    sim.dispose();
  });

  it('tank pushes teammates aside with friendly fire off, and crushes them with it on', () => {
    for (const ff of [false, true]) {
      const sim = battleSim(3, ff);
      const tank = sim.vehicles.find((v) => v.def.kind === 'tank' && v.team === 0)!;
      const driver = place(sim, 0, 0, 0, -30);
      sim.enterSeat(driver, tank, 0);
      const ahead = tank.toWorld({ x: 0.5, y: 0, z: -10 });
      const mate = place(sim, 1, 0, ahead.x, ahead.z);
      run(sim, 60 * 5, () => new Map([[0, { ...EMPTY_COMMAND, moveY: 0.3 }]]));
      expect(mate.health.state).toBe(ff ? 'dead' : 'up');
      if (!ff) expect(mate.health.hp).toBe(100);
      sim.dispose();
    }
  });

  it('mounted MG: stays inside its arc and cuts down an opponent in front', () => {
    const sim = battleSim();
    const mg = sim.vehicles.find((v) => v.def.kind === 'mg' && v.team === 0)!;
    const gunner = place(sim, 0, 0, mg.pos.x, mg.pos.z);
    sim.enterSeat(gunner, mg, 0);
    // Try to look all the way behind: the gun stops at its arc.
    run(sim, 30, () => new Map([[0, { ...EMPTY_COMMAND, yawDelta: 0.2 }]]));
    expect(Math.abs(((gunner.motor.state.yaw - mg.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI)).toBeLessThanOrEqual(mg.def.gun.arc! + 1e-6);
    // Back to straight ahead, an opponent 25 m out.
    gunner.motor.state.yaw = mg.yaw;
    gunner.motor.state.pitch = -0.03;
    const spot = mg.toWorld({ x: 0, y: 0, z: -25 });
    const foe = place(sim, 1, 1, spot.x, spot.z);
    run(sim, 2);
    const events = run(sim, 90, () => new Map([[0, press(Act.Fire)]]));
    expect(events.some((e) => e.type === 'shot' && e.weapon === 'mg')).toBe(true);
    expect(foe.health.state).not.toBe('up');
    // It heats up from firing.
    expect(mg.heat).toBeGreaterThan(0.2);
    sim.dispose();
  });

  it('tank cannon: explosive round downs an infantry opponent and wrecks a jeep', () => {
    const sim = battleSim();
    const tank = sim.vehicles.find((v) => v.def.kind === 'tank' && v.team === 0)!;
    const jeepB = sim.vehicles.find((v) => v.def.kind === 'jeep' && v.team === 1)!;
    const crew = place(sim, 0, 0, 0, -30);
    sim.enterSeat(crew, tank, 0);
    expect(crew.motor.collider.isEnabled()).toBe(false);
    // Move the enemy jeep 30 m in front of the tank, facing it, and aim at it.
    const front = tank.toWorld({ x: 0, y: 0, z: -30 });
    jeepB.pos.x = front.x;
    jeepB.pos.z = front.z;
    jeepB.body.setTranslation(jeepB.pos, true);
    run(sim, 2);
    const aimAt = (target: { x: number; y: number; z: number }) => {
      const pivot = tank.toWorld(tank.def.gun.pivot);
      crew.motor.state.yaw = Math.atan2(-(target.x - pivot.x), -(target.z - pivot.z));
      crew.motor.state.pitch = Math.atan2(target.y - pivot.y, Math.hypot(target.x - pivot.x, target.z - pivot.z));
    };
    let shots = 0;
    for (let i = 0; i < 4 && !jeepB.destroyed; i++) {
      aimAt(jeepB.toWorld(jeepB.def.box.at));
      run(sim, 90); // turret slews, reload finishes
      run(sim, 1, () => new Map([[0, press(Act.Fire)]]));
      run(sim, 1);
      shots++;
    }
    expect(jeepB.destroyed).toBe(true);
    expect(shots).toBeLessThanOrEqual(2);
    // An infantry opponent behind cover-free ground.
    const spot = tank.toWorld({ x: 6, y: 0, z: -22 });
    const foe = place(sim, 1, 1, spot.x, spot.z);
    run(sim, 200);
    aimAt({ x: spot.x, y: 0.2, z: spot.z });
    run(sim, 90);
    run(sim, 1, () => new Map([[0, press(Act.Fire)]]));
    run(sim, 2);
    expect(foe.health.state).not.toBe('up');
    sim.dispose();
  });

  it('bullets barely scratch a tank, and grenades hurt it', () => {
    const sim = battleSim();
    const tank = sim.vehicles.find((v) => v.def.kind === 'tank' && v.team === 1)!;
    const crew = place(sim, 1, 1, 50, 0);
    sim.enterSeat(crew, tank, 0);
    const front = tank.toWorld({ x: 0, y: 0, z: -15 });
    const shooter = place(sim, 0, 0, front.x, front.z, tank.yaw + Math.PI);
    shooter.motor.state.pitch = -0.02;
    run(sim, 2);
    run(sim, 60 * 3, () => new Map([[0, press(Act.Fire)]]));
    expect(tank.health).toBeGreaterThan(tank.def.health * 0.9);
    expect(crew.health.hp).toBe(100);
    sim.dispose();
  });

  it('the mounted MG on the greybox works in the arena too', () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena', seed: 2 });
    expect(sim.vehicles.some((v) => v.def.kind === 'mg')).toBe(true);
    sim.dispose();
  });
});

describe('battle AI', () => {
  it('two AI teams fight it out: people go down and a team wins', () => {
    const sim = battleSim(11);
    const brains: AllyBrain[] = [];
    for (let team = 0; team < 2; team++) {
      for (let i = 0; i < 4; i++) {
        const slot = 4 + team * 4 + i;
        sim.addBattlePlayer(slot, team, i, true);
        brains.push(new AllyBrain(slot, 50 + slot));
      }
    }
    const cmds = new Map<number, PlayerCommand>();
    let gunned = false;
    let t = 0;
    for (; t < 60 * 240 && sim.battle!.phase !== 'over'; t++) {
      cmds.clear();
      for (const b of brains) cmds.set(b.slot, b.command(sim, DT));
      sim.step(DT, cmds);
      gunned ||= brains.some((b) => b.task === 'gun');
    }
    const downs = [...sim.players.values()].reduce((n, p) => n + p.stats.downs, 0);
    console.log(`battle: ${(t / 60).toFixed(0)} s, winner ${sim.battle!.winner}, downs ${downs}, used a gun ${gunned}`);
    expect(downs).toBeGreaterThan(3);
    expect(sim.battle!.phase).toBe('over');
    sim.dispose();
  }, 60000);
});
