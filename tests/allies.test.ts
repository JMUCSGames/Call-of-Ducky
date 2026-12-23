import { beforeAll, describe, expect, it } from 'vitest';
import { ALLY, AllyBrain } from '../src/game/ai/ally';
import { MISSION_DEFS } from '../src/content/missions';
import type { SimEvent } from '../src/game/events';
import { HEALTH } from '../src/game/player/health';
import { Sim } from '../src/game/sim';
import { Act, EMPTY_COMMAND, type PlayerCommand } from '../src/input/command';
import { PROVING_GROUND } from '../src/content/missions/provingGround';
import { assignRoles } from '../src/game/mission/runtime';
import { greyboxLevel } from '../src/world/greybox';
import { buildLevelData } from '../src/world/levelSpec';
import { initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

const DT = 1 / 60;

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

/** One human (slot 0, idle unless `human` says otherwise) and AI allies in the other slots. */
function setup(allies: number[], seed = 5) {
  const sim = new Sim({ level: greyboxLevel(), mode: 'arena', difficulty: 'veteran', seed });
  sim.arena!.phase = 'won'; // no waves: the test places enemies
  sim.addPlayer(0, { x: 0, y: 0.05, z: 22 });
  const brains = allies.map((slot, i) => {
    sim.addPlayer(slot, { x: -2 - i * 1.5, y: 0.05, z: 23 }, 0, undefined, true);
    return new AllyBrain(slot, 100 + slot);
  });
  const run = (ticks: number, human: (t: number) => PlayerCommand = () => EMPTY_COMMAND): SimEvent[] => {
    const events: SimEvent[] = [];
    for (let t = 0; t < ticks; t++) {
      const cmds = new Map<number, PlayerCommand>([[0, human(t)]]);
      for (const b of brains) cmds.set(b.slot, b.command(sim, DT));
      sim.step(DT, cmds);
      events.push(...sim.events);
    }
    return events;
  };
  run(10);
  return { sim, brains, run };
}

describe('AI allies', () => {
  it('count as players in the sim but not toward mission scaling', () => {
    const { sim } = setup([1, 2, 3]);
    expect(sim.players.size).toBe(4);
    expect(sim.playerCount).toBe(1);
    expect(sim.players.get(2)!.ai).toBe(true);
    // Allies never run dry.
    expect(sim.players.get(1)!.weapons.infiniteReserve).toBe(true);
  });

  it('spot an enemy that is in the fight and shoot it dead', () => {
    const { sim, run } = setup([1]);
    const e = sim.addEnemy('rifleman', { x: 4, y: 0, z: 2 }, sim.newSquad(), Math.PI);
    e.alert(0, sim.players.get(0)!.motor.state.pos);
    sim.players.get(0)!.health.grace = 1e6; // keep the human out of it
    const events = run(60 * 12);
    expect(events.some((ev) => ev.type === 'shot' && ev.slot === 1)).toBe(true);
    expect(events.some((ev) => ev.type === 'damage' && ev.slot === 1)).toBe(true);
    expect(e.alive).toBe(false);
    expect(sim.players.get(1)!.stats.kills).toBe(1);
  });

  it('leave unaware enemies far away alone', () => {
    const { sim, run } = setup([1]);
    sim.addEnemy('rifleman', { x: 0, y: 0, z: -10 }, sim.newSquad(), 0); // 32 m off, facing away
    const passive = sim.addEnemy('rifleman', { x: 3, y: 0, z: 14 }, sim.newSquad(), 0);
    passive.passive = true;
    const events = run(60 * 2);
    expect(events.some((ev) => ev.type === 'shot' && ev.slot === 1)).toBe(false);
  });

  it('come and revive a downed human', () => {
    const { sim, brains, run } = setup([1]);
    const human = sim.players.get(0)!;
    human.motor.teleport({ x: 8, y: 0.05, z: 14 });
    human.health.bleedOut = 1e6;
    human.health.damage(1e6);
    human.motor.downed = true;
    run(30);
    expect(brains[0]!.task).toBe('revive');
    const events = run(60 * 12);
    expect(events).toContainEqual({ type: 'revived', slot: 0, by: 1 });
    expect(human.health.state).toBe('up');
    expect(sim.players.get(1)!.stats.revives).toBe(1);
  });

  it('follow the human across the map', () => {
    const { sim, run } = setup([1, 2]);
    const human = sim.players.get(0)!;
    human.motor.teleport({ x: 14, y: 0.05, z: -2 });
    run(60 * 15);
    for (const slot of [1, 2]) {
      const a = sim.players.get(slot)!.motor.state.pos;
      expect(Math.hypot(a.x - 14, a.z + 2)).toBeLessThan(6);
    }
    // Spread out rather than standing in one spot.
    const a = sim.players.get(1)!.motor.state.pos;
    const b = sim.players.get(2)!.motor.state.pos;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.8);
  });

  it('regroup when left far behind', () => {
    const { sim, run } = setup([1]);
    sim.players.get(1)!.motor.teleport({ x: -20, y: 0.05, z: -24 });
    sim.players.get(0)!.motor.teleport({ x: 20, y: 0.05, z: 24 });
    run(5);
    const a = sim.players.get(1)!.motor.state.pos;
    expect(Math.hypot(a.x - 20, a.z - 24)).toBeLessThan(6);
  });

  it('hold their fire when a teammate is in the way', () => {
    const { sim, run } = setup([1]);
    const ally = sim.players.get(1)!;
    const human = sim.players.get(0)!;
    ally.motor.teleport({ x: 0, y: 0.05, z: 24 });
    human.motor.teleport({ x: 0, y: 0.05, z: 20 });
    human.health.grace = 1e6;
    // Straight ahead of both, so the human stands in the ally's line of fire.
    const e = sim.addEnemy('rifleman', { x: 0, y: 0, z: 6 }, sim.newSquad(), Math.PI);
    e.anchored = true;
    e.alert(0, human.motor.state.pos);
    // The human keeps stepping back into the line.
    const events = run(60 * 2, () => {
      human.motor.teleport({ x: ally.motor.state.pos.x, y: 0.05, z: ally.motor.state.pos.z - 4 });
      return EMPTY_COMMAND;
    });
    expect(events.some((ev) => ev.type === 'shot' && ev.slot === 1)).toBe(false);
  });

  it('a mission fails when every human bleeds out, even with allies standing', () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena' });
    sim.addPlayer(0, { x: 0, y: 0.05, z: 24 });
    sim.addPlayer(1, { x: 2, y: 0.05, z: 24 }, 0, undefined, true);
    sim.step(DT, new Map());
    sim.players.get(0)!.health.damage(1e6);
    sim.step(DT, new Map());
    // Arena: the ally can still come and revive.
    expect(sim.arena!.phase).not.toBe('failed');
    expect(sim.players.get(0)!.health.state).toBe('downed');
    expect(HEALTH.reviveRange).toBeGreaterThan(1);

    const level = buildLevelData(PROVING_GROUND.level);
    const m = new Sim({ level, mode: 'mission', seed: 1, mission: { def: PROVING_GROUND, roles: assignRoles(PROVING_GROUND, [0]) } });
    m.addPlayer(0, level.playerSpawns[0]!);
    m.addPlayer(1, level.playerSpawns[1]!, 0, undefined, true);
    m.step(DT, new Map());
    expect(m.playerCount).toBe(1);
    // Solo: the human holds every core role, the ally none.
    expect(m.run!.roles.has(1)).toBe(false);
    const h = m.players.get(0)!;
    h.health.damage(1e6);
    m.step(DT, new Map());
    expect(m.run!.phase).toBe('running');
    h.health.bleed = 0;
    for (let i = 0; i < 5; i++) m.step(DT, new Map());
    expect(h.health.state).toBe('dead');
    expect(m.run!.phase).toBe('failed');
  });

  it("an ally's Interact never counts as a mission button press", () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena' });
    const ally = sim.addPlayer(1, { x: 2, y: 0.05, z: 24 }, 0, undefined, true);
    sim.step(DT, new Map([[1, { ...EMPTY_COMMAND, actions: Act.Interact }]]));
    expect(sim.missionCtx.pressed(ally, Act.Interact)).toBe(false);
    expect(sim.missionCtx.held(ally, Act.Interact)).toBe(false);
  });
});

describe('AI allies on every mission', () => {
  for (const def of MISSION_DEFS) {
    it(`${def.name}: one human and three allies run without errors and stay with the human`, () => {
      const level = buildLevelData(def.level);
      const sim = new Sim({ level, mode: 'mission', seed: 3, mission: { def, roles: assignRoles(def, [0]) } });
      sim.addPlayer(0, level.playerSpawns[0]!);
      const brains = [1, 2, 3].map((slot) => {
        sim.addPlayer(slot, level.playerSpawns[slot]!, 0, undefined, true);
        return new AllyBrain(slot, slot);
      });
      sim.players.get(0)!.health.grace = 1e6;
      for (let t = 0; t < 60 * 20; t++) {
        const cmds = new Map<number, PlayerCommand>();
        for (const b of brains) cmds.set(b.slot, b.command(sim, DT));
        sim.step(DT, cmds);
      }
      expect(sim.run!.phase).not.toBe('failed');
      const h = sim.players.get(0)!.motor.state.pos;
      for (const slot of [1, 2, 3]) {
        const a = sim.players.get(slot)!;
        if (a.health.state === 'dead') continue;
        expect(Math.hypot(a.motor.state.pos.x - h.x, a.motor.state.pos.z - h.z)).toBeLessThan(ALLY.leashRange);
      }
    }, 20_000);
  }
});
