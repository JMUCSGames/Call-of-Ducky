import { beforeAll, describe, expect, it } from 'vitest';
import { DIFFICULTIES } from '../src/content/enemies';
import { Arena, waveComposition, type ArenaHost } from '../src/game/arena';
import type { SimEvent } from '../src/game/events';
import { HEALTH, Health } from '../src/game/player/health';
import { Sim } from '../src/game/sim';
import { Act, type PlayerCommand } from '../src/input/command';
import { generateCover } from '../src/world/cover';
import { greyboxLevel } from '../src/world/greybox';
import { Nav, initNav, pathLength } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

const DT = 1 / 60;
const idle: PlayerCommand = { moveX: 0, moveY: 0, yawDelta: 0, pitchDelta: 0, actions: 0, adsLook: 1, aimAssist: 0 };

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

function run(sim: Sim, ticks: number, cmds: (tick: number) => Map<number, PlayerCommand> = () => new Map()): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    sim.step(DT, cmds(i));
    events.push(...sim.events);
  }
  return events;
}

/** Face from `p` toward a point (yaw/pitch for the player's motor). */
function aim(sim: Sim, slot: number, at: { x: number; y: number; z: number }): void {
  const s = sim.players.get(slot)!.motor.state;
  const eye = { x: s.pos.x, y: s.pos.y + s.eyeHeight, z: s.pos.z };
  s.yaw = Math.atan2(-(at.x - eye.x), -(at.z - eye.z));
  s.pitch = Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z));
}

describe('navmesh and cover', () => {
  it('paths across the yard and up the ramp onto the platform', () => {
    const level = greyboxLevel();
    const nav = new Nav(level.navPositions, level.navIndices);
    const start = { x: 0, y: 0, z: 24 };
    const top = { x: 12, y: 2.5, z: -12 };
    const path = nav.path(start, top);
    expect(path).not.toBeNull();
    expect(path!.at(-1)!.y).toBeGreaterThan(2.2);
    // Has to go round to the ramp or stairs, so longer than the straight line.
    expect(pathLength(path!)).toBeGreaterThan(Math.hypot(12, 36));
    // The low walls aren't walkable on top.
    expect(nav.closest({ x: -6, y: 1, z: 4 }, { x: 0.1, y: 0.3, z: 0.1 })).toBeNull();
    nav.dispose();
  });

  it('generates cover on both sides of the low walls', () => {
    const level = greyboxLevel();
    const nav = new Nav(level.navPositions, level.navIndices);
    const cover = generateCover(level.boxes, nav);
    expect(cover.length).toBeGreaterThan(40);
    const nearWall = cover.filter((c) => Math.hypot(c.pos.x + 6, c.pos.z - 4) < 2);
    expect(nearWall.some((c) => c.normal.z > 0.9)).toBe(true);
    expect(nearWall.some((c) => c.normal.z < -0.9)).toBe(true);
    expect(nearWall.every((c) => c.low)).toBe(true);
    expect(cover.some((c) => !c.low && c.peek)).toBe(true);
    nav.dispose();
  });
});

describe('health', () => {
  it('goes down at 0 HP, bleeds out, and regenerates when not hit', () => {
    const h = new Health(10);
    expect(h.damage(60)).toBe('hurt');
    for (let i = 0; i < 60 * 3; i++) h.step(DT);
    expect(h.hp).toBe(40); // no regen before the delay
    for (let i = 0; i < 60 * 3; i++) h.step(DT);
    expect(h.hp).toBe(HEALTH.max);
    expect(h.damage(150)).toBe('downed');
    expect(h.state).toBe('downed');
    for (let i = 0; i < 60 * 9; i++) expect(h.step(DT)).toBe(false);
    let died = false;
    for (let i = 0; i < 60 * 2; i++) died ||= h.step(DT);
    expect(died).toBe(true);
    expect(h.state).toBe('dead');
  });

  it('revive pauses the bleed-out and gives back some health', () => {
    const h = new Health(5);
    h.damage(200);
    const ticks = Math.ceil(HEALTH.reviveTime / DT) + 1;
    let done = false;
    for (let i = 0; i < ticks && !done; i++) {
      done = h.progressRevive(1, DT);
      h.step(DT);
    }
    expect(done).toBe(true);
    expect(h.state).toBe('up');
    expect(h.hp).toBe(HEALTH.revivedHealth);
  });
});

describe('downed and revive in the sim', () => {
  function twoPlayers() {
    // Friendly fire on: player 0 can down player 1 for the test.
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena', friendlyFire: true, difficulty: 'veteran' });
    sim.addPlayer(0, { x: -3, y: 0.05, z: 24 });
    sim.addPlayer(1, { x: 0, y: 0.05, z: 24 });
    run(sim, 20);
    return sim;
  }

  it('teammate fire can down a player, who then crawls with the sidearm', () => {
    const sim = twoPlayers();
    const p1 = sim.players.get(1)!;
    let events: SimEvent[] = [];
    for (let i = 0; i < 200 && p1.health.state === 'up'; i++) {
      aim(sim, 0, { x: 0, y: 1.2, z: 24 });
      events = events.concat(run(sim, 1, () => new Map([[0, { ...idle, actions: i % 2 ? Act.Fire : 0 }]])));
    }
    expect(p1.health.state).toBe('downed');
    expect(events.some((e) => e.type === 'downed' && e.slot === 1)).toBe(true);
    expect(events.some((e) => e.type === 'playerHit' && e.friendly)).toBe(true);
    expect(p1.weapons.def.fireMode).toBe('semi');
    expect(p1.motor.downed).toBe(true);
    // Can't sprint or jump while downed.
    run(sim, 30, () => new Map([[1, { ...idle, moveY: 1, actions: Act.SprintHold | Act.Jump }]]));
    expect(p1.motor.state.sprinting).toBe(false);
    expect(Math.hypot(p1.motor.state.vel.x, p1.motor.state.vel.z)).toBeLessThan(1.5);
  });

  it('holding Interact next to a downed teammate revives them; letting go resets', () => {
    const sim = twoPlayers();
    const p1 = sim.players.get(1)!;
    p1.health.damage(500);
    p1.motor.downed = true;
    // Walk player 0 up next to player 1.
    sim.players.get(0)!.motor.teleport({ x: -1, y: 0.05, z: 24 });
    run(sim, 5);
    const hold = new Map([[0, { ...idle, actions: Act.Interact | Act.Reload }]]);
    run(sim, 60, () => hold);
    expect(sim.players.get(0)!.interact?.kind).toBe('revive');
    expect(p1.health.revive).toBeGreaterThan(0.3);
    run(sim, 2);
    expect(p1.health.revive).toBe(0);
    const events = run(sim, Math.ceil(HEALTH.reviveTime / DT) + 5, () => hold);
    expect(events.some((e) => e.type === 'revived' && e.slot === 1 && e.by === 0)).toBe(true);
    expect(p1.health.state).toBe('up');
    expect(sim.players.get(0)!.stats.revives).toBe(1);
    // Holding X to revive didn't start a reload.
    expect(events.some((e) => e.type === 'reload')).toBe(false);
  });

  it('everyone down fails the mission', () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena' });
    sim.addPlayer(0, { x: 0, y: 0.05, z: 24 });
    run(sim, 5);
    sim.players.get(0)!.health.damage(500);
    const events = run(sim, 2);
    expect(events).toContainEqual({ type: 'missionEnd', won: false });
    expect(sim.arena!.phase).toBe('failed');
  });
});

describe('enemy AI', () => {
  /** One player at the south end, enemies placed by the test. */
  function arena(seed = 3) {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena', difficulty: 'veteran', seed });
    sim.arena!.phase = 'won'; // drive spawning by hand
    sim.addPlayer(0, { x: 0, y: 0.05, z: 22 });
    run(sim, 10);
    return sim;
  }

  it('spots a player in the open, closes in, and shoots them', () => {
    const sim = arena();
    const e = sim.addEnemy('rifleman', { x: 2, y: 0, z: -2 }, 0, Math.PI); // facing +Z, toward the player
    const events = run(sim, 60 * 8);
    expect(e.state).toBe('engage');
    expect(events.some((ev) => ev.type === 'shot' && ev.slot === -1)).toBe(true);
    expect(events.some((ev) => ev.type === 'playerHit' && ev.slot === 0)).toBe(true);
  });

  it('does not see or shoot through walls', () => {
    const sim = arena();
    // Behind the building's north wall, facing the player's side.
    const e = sim.addEnemy('rifleman', { x: -12, y: 0, z: -21 }, 0, Math.PI);
    sim.players.get(0)!.motor.teleport({ x: -12, y: 0.05, z: -6 });
    run(sim, 60 * 2);
    expect(e.visible).toBe(false);
  });

  it('hears gunfire and comes to investigate', () => {
    const sim = arena();
    const e = sim.addEnemy('rifleman', { x: -20, y: 0, z: -8 }, 0, 0); // 36 m away, facing away (-Z)
    run(sim, 30);
    expect(e.state).toBe('patrol');
    run(sim, 5, () => new Map([[0, { ...idle, actions: Act.Fire }]]));
    run(sim, 40);
    expect(['investigate', 'engage']).toContain(e.state);
    expect(e.lastKnown).not.toBeNull();
  });

  it('riflemen take cover and squads limit how many shoot at once', () => {
    const sim = arena(7);
    const squad = [0, 1, 2, 3].map((i) => sim.addEnemy('rifleman', { x: -4 + i * 2.5, y: 0, z: -8 }, 0, Math.PI));
    let maxShooters = 0;
    let usedCover = false;
    for (let t = 0; t < 60 * 10; t++) {
      run(sim, 1);
      maxShooters = Math.max(maxShooters, sim.squad.attackerCount);
      usedCover ||= squad.some((e) => e.cover >= 0 && e.state === 'engage');
      sim.players.get(0)!.health.respawn(); // keep the player alive for the test
    }
    expect(usedCover).toBe(true);
    expect(maxShooters).toBeGreaterThan(0);
    expect(maxShooters).toBeLessThanOrEqual(DIFFICULTIES.veteran.shooters + 1);
  });

  it('dies to gunfire, credits the kill and is removed after a while', () => {
    const sim = arena();
    const e = sim.addEnemy('rifleman', { x: 0, y: 0, z: 12 }, 0, Math.PI);
    run(sim, 2);
    let events: SimEvent[] = [];
    for (let i = 0; i < 120 && e.alive; i++) {
      aim(sim, 0, e.chest);
      events = events.concat(run(sim, 1, () => new Map([[0, { ...idle, actions: Act.Fire }]])));
    }
    expect(e.alive).toBe(false);
    expect(events.some((ev) => ev.type === 'damage' && ev.target === e.id && ev.kill)).toBe(true);
    expect(sim.players.get(0)!.stats.kills).toBe(1);
    run(sim, 60 * 7);
    expect(sim.enemies).not.toContain(e);
  });

  it('is deterministic for a given seed', () => {
    const snapshot = () => {
      const sim = arena(11);
      [0, 1, 2].forEach((i) => sim.addEnemy(i === 2 ? 'heavy' : 'rifleman', { x: -6 + i * 6, y: 0, z: -10 }, 0, Math.PI));
      run(sim, 60 * 6, (t) => new Map([[0, { ...idle, moveX: Math.sin(t / 30), actions: t % 20 < 5 ? Act.Fire : 0 }]]));
      const out = sim.enemies.map((e) => [e.pos.x.toFixed(4), e.pos.z.toFixed(4), e.health.toFixed(2), e.state].join());
      out.push(sim.players.get(0)!.health.hp.toFixed(3));
      sim.dispose();
      return out.join('|');
    };
    expect(snapshot()).toBe(snapshot());
  });
});

describe('pings', () => {
  it('marks an enemy you aim near, and pinging again removes it', () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena' });
    sim.arena!.phase = 'won';
    sim.addPlayer(0, { x: 0, y: 0.05, z: 22 });
    const e = sim.addEnemy('rifleman', { x: 0, y: 0, z: 10 }, 0, 0);
    run(sim, 5);
    aim(sim, 0, { x: e.chest.x + 0.6, y: e.chest.y, z: e.chest.z }); // slightly off
    const ping = new Map([[0, { ...idle, actions: Act.Ping }]]);
    const events = run(sim, 1, () => ping);
    expect(events.some((ev) => ev.type === 'ping' && ev.kind === 'enemy')).toBe(true);
    expect(sim.pings.list[0]?.enemy).toBe(e.id);
    run(sim, 1);
    aim(sim, 0, { x: e.chest.x + 0.6, y: e.chest.y, z: e.chest.z });
    run(sim, 1, () => ping);
    expect(sim.pings.list).toHaveLength(0);
  });

  it('marks a spot on the ground', () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena' });
    sim.arena!.phase = 'won';
    sim.addPlayer(0, { x: 0, y: 0.05, z: 22 });
    run(sim, 5);
    aim(sim, 0, { x: 0, y: 0, z: 14 });
    run(sim, 1, () => new Map([[0, { ...idle, actions: Act.Ping }]]));
    const p = sim.pings.list[0]!;
    expect(p.kind).toBe('location');
    expect(p.pos.z).toBeCloseTo(14, 0);
  });
});

describe('arena waves', () => {
  it('grows each wave and with more players; heavies from wave 3', () => {
    const v = DIFFICULTIES.veteran;
    expect(waveComposition(1, 2, v).length).toBeLessThan(waveComposition(3, 2, v).length);
    expect(waveComposition(2, 4, v).length).toBeGreaterThan(waveComposition(2, 1, v).length);
    expect(waveComposition(2, 2, v)).not.toContain('heavy');
    expect(waveComposition(3, 2, v)).toContain('heavy');
    expect(waveComposition(1, 1, DIFFICULTIES.recruit).length).toBeLessThan(waveComposition(1, 1, DIFFICULTIES.hardmode).length);
  });

  it('runs break → wave → cleared → ... → won', () => {
    const events: SimEvent[] = [];
    let alive = 0;
    let restocks = 0;
    const host: ArenaHost = {
      difficulty: DIFFICULTIES.recruit,
      playerCount: 1,
      aliveEnemies: () => alive,
      spawnSquad: (types) => ((alive += types.length), true),
      endOfWave: () => restocks++,
      emit: (e) => events.push(e),
    };
    const arena = new Arena();
    for (let i = 0; i < 60 * 600 && arena.phase !== 'won'; i++) {
      arena.step(DT, host);
      if (i % 60 === 0) alive = Math.max(0, alive - 3); // players kill 3 a second
    }
    expect(arena.phase).toBe('won');
    expect(events.filter((e) => e.type === 'wave' && e.phase === 'cleared')).toHaveLength(5);
    expect(events.at(-1)).toEqual({ type: 'missionEnd', won: true });
    expect(restocks).toBe(5);
  });

  it('spawns squads far from the players in the real sim', () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'arena', seed: 5 });
    sim.addPlayer(0, { x: 0, y: 0.05, z: 24 });
    const events = run(sim, 60 * 7);
    expect(events.some((e) => e.type === 'wave' && e.phase === 'incoming')).toBe(true);
    expect(sim.enemies.length).toBeGreaterThan(0);
    for (const e of sim.enemies) expect(Math.hypot(e.pos.x, e.pos.z - 24)).toBeGreaterThan(20);
  });
});
