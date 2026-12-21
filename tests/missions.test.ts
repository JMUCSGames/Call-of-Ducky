import { beforeAll, describe, expect, it } from 'vitest';
import { MISSION_DEFS } from '../src/content/missions';
import { PROVING_GROUND } from '../src/content/missions/provingGround';
import { TWO_DOORS } from '../src/content/missions/twoDoors';
import type { DifficultyId } from '../src/content/enemies';
import { WEAPONS } from '../src/content/weapons';
import type { SimEvent } from '../src/game/events';
import { assignRoles } from '../src/game/mission/runtime';
import type { MissionDef, RoleId } from '../src/game/mission/types';
import { Sim } from '../src/game/sim';
import { Act, type PlayerCommand } from '../src/input/command';
import { buildLevelData, inBox } from '../src/world/levelSpec';
import { Nav, initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

const DT = 1 / 60;
const idle: PlayerCommand = { moveX: 0, moveY: 0, yawDelta: 0, pitchDelta: 0, actions: 0, adsLook: 1, aimAssist: 0 };
const press = { ...idle, actions: Act.Interact | Act.Reload };

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

function missionSim(def: MissionDef, players: number, opts: { difficulty?: DifficultyId; startAt?: number; roles?: RoleId[] } = {}): Sim {
  const level = buildLevelData(def.level);
  const slots = [...Array(players).keys()];
  const sim = new Sim({
    level,
    mode: 'mission',
    seed: 5,
    difficulty: opts.difficulty ?? 'veteran',
    mission: { def, roles: assignRoles(def, slots, opts.roles), startAt: opts.startAt ?? 0 },
  });
  for (const s of slots) sim.addPlayer(s, level.playerSpawns[s]!, 0);
  return sim;
}

function run(sim: Sim, ticks: number, cmds: (tick: number) => Map<number, PlayerCommand> = () => new Map()): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    sim.step(DT, cmds(i));
    events.push(...sim.events);
  }
  return events;
}

/** Put a player in the middle of a named volume. */
function moveTo(sim: Sim, slot: number, volume: string, dx = 0): void {
  const b = sim.level!.volumes[volume]!;
  sim.players.get(slot)!.motor.teleport({ x: b.pos.x + dx, y: b.pos.y - b.half.y + 0.1, z: b.pos.z });
}

const objective = (sim: Sim) => sim.run!.current?.id;
const killTag = (sim: Sim, tag: string) => sim.enemies.filter((e) => e.tag === tag).forEach((e) => e.damage(1e6, 0, e.pos));
const downTargets = (sim: Sim, tag: string) => sim.dummies.filter((d) => d.tag === tag).forEach((d) => d.damage(1e6));

describe('levels', () => {
  for (const def of MISSION_DEFS) {
    it(`${def.name}: every volume and marker reachable on the navmesh`, () => {
      const level = buildLevelData(def.level);
      const nav = new Nav(level.navPositions, level.navIndices);
      const start = level.playerSpawns[0]!;
      const points = [
        ...Object.values(level.markers).map((m) => m.pos),
        ...Object.values(level.volumes).map((v) => ({ x: v.pos.x, y: v.pos.y - v.half.y, z: v.pos.z })),
      ];
      for (const p of points) {
        const near = nav.closest(p, { x: 1, y: 2, z: 1 });
        expect(near, JSON.stringify(p)).toBeTruthy();
        expect(nav.path(start, near!), JSON.stringify(p)).toBeTruthy();
      }
      // Spawns aren't already inside a goal (a device you have to work, like the relay, is fine).
      const startsIn: Record<string, string[]> = { 'two-doors': ['exfil'], 'eye-in-the-sky': ['relay_a'] };
      const starts = [...level.playerSpawns, ...Object.entries(level.markers).filter(([k]) => k.startsWith('start_')).map(([, m]) => m.pos)];
      for (const s of starts) {
        for (const [name, v] of Object.entries(level.volumes)) if (!startsIn[def.id]?.includes(name)) expect(inBox(v, { ...s, y: s.y + 0.9 }), `${name} ${JSON.stringify(s)}`).toBe(false);
      }
      nav.dispose();
    });
  }
});

describe('roles', () => {
  it('solo holds every core role; 3P adds the first extra; preferences are respected', () => {
    expect(assignRoles(TWO_DOORS, [0]).get(0)).toEqual(['alpha', 'bravo']);
    const three = assignRoles(TWO_DOORS, [0, 1, 2]);
    expect([...three.values()].flat()).toEqual(['alpha', 'bravo', 'support']);
    const swapped = assignRoles(TWO_DOORS, [0, 1], ['bravo', 'alpha']);
    expect(swapped.get(0)).toEqual(['bravo']);
    // Two players who both picked extras still leave the core covered.
    const fixed = assignRoles(TWO_DOORS, [0, 1], ['support', 'window']);
    expect([...fixed.values()].flat().sort()).toEqual(['alpha', 'bravo']);
  });
});

describe('Proving Ground', () => {
  it('plays start to finish at 2P', () => {
    const sim = missionSim(PROVING_GROUND, 2);
    run(sim, 2);
    expect(objective(sim)).toBe('move');
    moveTo(sim, 0, 'firing_line', -2);
    moveTo(sim, 1, 'firing_line', 2);
    run(sim, 2);
    expect(objective(sim)).toBe('shoot');
    downTargets(sim, 't1');
    run(sim, 2);
    expect(objective(sim)).toBe('ping');

    // Shielded: shots do nothing until someone pings it.
    const t = sim.dummies.find((d) => d.tag === 't2')!;
    const before = t.health;
    const hit = (sim as unknown as { damageTarget: (...a: unknown[]) => void }).damageTarget.bind(sim);
    hit({ kind: 'dummy', dummy: t, head: false }, 50, 0, t.chest);
    expect(t.health).toBe(before);
    expect(sim.events.some((e) => e.type === 'message' && e.slot === 0)).toBe(true);
    sim.pings.add(1, 'enemy', t.chest, t.id);
    hit({ kind: 'dummy', dummy: t, head: false }, 50, 0, t.chest);
    expect(t.health).toBe(before - 50);
    downTargets(sim, 't2');
    run(sim, 2);

    // Revive drill: the Pointman goes down without a bleed-out.
    expect(objective(sim)).toBe('revive');
    const point = sim.players.get(0)!;
    expect(point.health.state).toBe('downed');
    run(sim, 60 * 40);
    expect(point.health.state).toBe('downed');
    const pp = point.motor.state.pos;
    sim.players.get(1)!.motor.teleport({ x: pp.x + 1, y: pp.y, z: pp.z });
    run(sim, 60 * 3, () => new Map([[1, press]]));
    expect(point.health.state).toBe('up');
    expect(objective(sim)).toBe('breach');

    // Breach: one side alone resets; together opens the door in slow motion.
    moveTo(sim, 0, 'stack_l');
    moveTo(sim, 1, 'stack_r');
    run(sim, 2);
    expect(sim.players.get(0)!.prompt).toContain('breach');
    const early = run(sim, 60, (i) => new Map(i === 0 ? [[0, press]] : []));
    expect(early.some((e) => e.type === 'message' && /together/i.test(e.text))).toBe(true);
    expect(sim.openDoors.has('house')).toBe(false);
    run(sim, 2);
    run(sim, 3, (i) => new Map(i === 1 ? [[0, press], [1, press]] : []));
    expect(sim.openDoors.has('house')).toBe(true);
    expect(sim.timeScale).toBeLessThan(1);
    expect(objective(sim)).toBe('room');
    downTargets(sim, 't3');
    run(sim, 2);

    expect(objective(sim)).toBe('live');
    const live = sim.enemies.filter((e) => e.tag === 'live');
    expect(live.length).toBeGreaterThanOrEqual(4);
    expect(sim.run!.checkpoint).toBe(sim.run!.index);
    killTag(sim, 'live');
    run(sim, 2);
    expect(objective(sim)).toBe('exfil');
    moveTo(sim, 0, 'exfil', -2);
    moveTo(sim, 1, 'exfil', 2);
    const end = run(sim, 2);
    expect(sim.run!.phase).toBe('won');
    expect(end.some((e) => e.type === 'missionEnd' && e.won)).toBe(true);
    sim.dispose();
  });

  it('solo skips the revive drill and breaches alone', () => {
    const sim = missionSim(PROVING_GROUND, 1);
    run(sim, 1);
    moveTo(sim, 0, 'firing_line');
    run(sim, 2);
    downTargets(sim, 't1');
    run(sim, 2);
    for (const d of sim.dummies.filter((x) => x.tag === 't2')) sim.pings.add(0, 'enemy', d.chest, d.id);
    downTargets(sim, 't2');
    run(sim, 2);
    expect(objective(sim)).toBe('breach');
    expect(sim.run!.textFor(sim.run!.roles.get(0)!)).toMatch(/either side/);
    moveTo(sim, 0, 'stack_r');
    run(sim, 2, (i) => new Map(i === 1 ? [[0, press]] : []));
    expect(sim.openDoors.has('house')).toBe(true);
    sim.dispose();
  });

  it('restarting from the live-fire checkpoint opens the house and moves everyone inside', () => {
    const idx = PROVING_GROUND.objectives().findIndex((o) => o.id === 'live');
    const sim = missionSim(PROVING_GROUND, 2, { startAt: idx });
    run(sim, 2);
    expect(objective(sim)).toBe('live');
    expect(sim.openDoors.has('house')).toBe(true);
    // No leftover training targets from replayed objectives.
    expect(sim.dummies.length).toBe(0);
    for (const p of sim.players.values()) expect(inBox(sim.level!.volumes.house!, { ...p.motor.state.pos, y: p.motor.state.pos.y + 0.9 })).toBe(true);
    sim.dispose();
  });
});

describe('Two Doors', () => {
  function toBreach(difficulty: DifficultyId = 'veteran', players = 2): Sim {
    const sim = missionSim(TWO_DOORS, players, { difficulty });
    run(sim, 2);
    expect(sim.hostages.length).toBe(2);
    expect(sim.enemies.filter((e) => e.tag === 'yard').length).toBeGreaterThanOrEqual(players + 1);
    killTag(sim, 'yard');
    run(sim, 2);
    expect(objective(sim)).toBe('breach');
    moveTo(sim, 0, 'stack_s');
    moveTo(sim, 1, 'stack_e');
    return sim;
  }

  it('an early breach on Veteran gets the hostages executed', () => {
    const sim = toBreach('veteran');
    run(sim, 60, (i) => new Map(i === 0 ? [[1, press]] : []));
    expect(sim.run!.phase).toBe('failed');
    expect(sim.run!.failReason).toMatch(/executed/);
    sim.dispose();
  });

  it('Recruit forgives an early breach', () => {
    const sim = toBreach('recruit');
    const ev = run(sim, 60, (i) => new Map(i === 0 ? [[1, press]] : []));
    expect(sim.run!.phase).toBe('running');
    expect(ev.some((e) => e.type === 'message')).toBe(true);
    sim.dispose();
  });

  it('breach, rescue and escort to the truck', () => {
    const sim = toBreach();
    run(sim, 2, (i) => new Map(i === 1 ? [[0, press], [1, press]] : []));
    expect(['south', 'east', 'window'].every((d) => sim.openDoors.has(d))).toBe(true);
    const guards = sim.enemies.filter((e) => e.tag === 'room');
    expect(guards.length).toBe(3);
    expect(guards.every((g) => g.anchored)).toBe(true);
    killTag(sim, 'room');
    run(sim, 2);
    expect(objective(sim)).toBe('free');

    const h = sim.hostages[0]!;
    sim.players.get(0)!.motor.teleport({ x: h.pos.x, y: h.pos.y, z: h.pos.z + 1.2 });
    run(sim, 2);
    expect(sim.players.get(0)!.prompt).toContain('free');
    run(sim, 2, (i) => new Map(i === 1 ? [[0, press]] : []));
    expect(sim.hostages.every((x) => x.state === 'following')).toBe(true);
    expect(objective(sim)).toBe('exfil');
    expect(sim.enemies.some((e) => e.tag === 'counter')).toBe(true);

    // Hostages follow: player 0 walks out the south door, they come after.
    sim.players.get(0)!.motor.teleport({ x: 0, y: 0.05, z: -5 });
    sim.players.get(1)!.motor.teleport({ x: 2, y: 0.05, z: -3 });
    const start = Math.hypot(h.pos.x - 0, h.pos.z + 5);
    for (const g of sim.enemies) g.damage(1e6, 0, g.pos); // keep the walk quiet
    run(sim, 60 * 4);
    expect(Math.hypot(h.pos.x - 0, h.pos.z + 5)).toBeLessThan(start - 4);

    // Arrive at the truck.
    for (const [i, x] of sim.hostages.entries()) x.motor.teleport({ x: -1 + i * 2, y: 0.05, z: 34 });
    moveTo(sim, 0, 'exfil');
    moveTo(sim, 1, 'exfil', 2);
    run(sim, 2);
    expect(sim.run!.phase).toBe('won');
    sim.dispose();
  });

  it('a dead hostage fails the mission', () => {
    const sim = toBreach();
    sim.hostages[1]!.damage(1e6);
    run(sim, 1);
    expect(sim.run!.phase).toBe('failed');
    expect(sim.run!.failReason).toMatch(/hostage/i);
    sim.dispose();
  });

  it('player fire hurts hostages, even with friendly fire off', () => {
    const sim = toBreach();
    const h = sim.hostages[0]!;
    const before = h.health;
    const ref = { kind: 'hostage', hostage: h };
    // Shoot straight through from just in front.
    const origin = { x: h.chest.x, y: h.chest.y, z: h.chest.z + 2 };
    sim.fireShot(0, WEAPONS.rifle, origin, [{ x: 0, y: 0, z: -1 }], false);
    expect(h.health, JSON.stringify(ref.kind)).toBeLessThan(before);
    sim.dispose();
  });

  it('a 4P breach needs the window team too, and the checkpoint keeps the hostages', () => {
    const sim = toBreach('veteran', 4);
    const roles = [...sim.run!.roles.values()].flat();
    expect(roles).toContain('window');
    const wSlot = [...sim.run!.roles.entries()].find(([, r]) => r.includes('window'))![0];
    moveTo(sim, wSlot, 'stack_w');
    run(sim, 2, (i) => new Map(i === 1 ? [[0, press], [1, press]] : []));
    expect(sim.openDoors.size).toBe(0);
    sim.dispose();

    const idx = TWO_DOORS.objectives().findIndex((o) => o.id === 'breach');
    const retry = missionSim(TWO_DOORS, 2, { startAt: idx });
    run(retry, 2);
    expect(objective(retry)).toBe('breach');
    expect(retry.hostages.length).toBe(2);
    expect(retry.enemies.length).toBe(0);
    retry.dispose();
  });

  it('everyone down fails the mission', () => {
    const sim = toBreach();
    for (const p of sim.players.values()) sim.trainingDown(p);
    run(sim, 1);
    expect(sim.run!.phase).toBe('failed');
    sim.dispose();
  });
});
