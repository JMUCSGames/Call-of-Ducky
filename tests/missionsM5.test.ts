import { beforeAll, describe, expect, it } from 'vitest';
import { EYE_IN_THE_SKY } from '../src/content/missions/eyeInTheSky';
import { LONG_SHOT } from '../src/content/missions/longShot';
import { TWIN_LOCKS } from '../src/content/missions/twinLocks';
import { UPLINK } from '../src/content/missions/uplink';
import { WEAPONS } from '../src/content/weapons';
import type { DifficultyId } from '../src/content/enemies';
import { Rng } from '../src/core/rng';
import { DRONE } from '../src/game/drone';
import type { SimEvent } from '../src/game/events';
import { HACK, makeTerminal, startHack, stepHack } from '../src/game/hack';
import { assignRoles } from '../src/game/mission/runtime';
import type { MissionDef, RoleId } from '../src/game/mission/types';
import { Sim } from '../src/game/sim';
import { anglesTo } from '../src/game/aimAssist';
import { holdMils, viewDir } from '../src/game/weapons/ballistics';
import { Act, type PlayerCommand } from '../src/input/command';
import { buildLevelData } from '../src/world/levelSpec';
import { initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

const DT = 1 / 60;
const idle: PlayerCommand = { moveX: 0, moveY: 0, yawDelta: 0, pitchDelta: 0, actions: 0, adsLook: 1, aimAssist: 0 };
const act = (a: number): PlayerCommand => ({ ...idle, actions: a });
const interact = act(Act.Interact);

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

function missionSim(def: MissionDef, players: number, opts: { difficulty?: DifficultyId; startAt?: number; roles?: RoleId[] } = {}): Sim {
  const level = buildLevelData(def.level);
  const slots = [...Array(players).keys()];
  const sim = new Sim({
    level,
    mode: 'mission',
    seed: 7,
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

/** Players never go down (these tests are about the scripts, not the fights). */
function godMode(sim: Sim): void {
  for (const p of sim.players.values()) p.health.grace = 1e9;
}

function moveTo(sim: Sim, slot: number, volume: string, dx = 0): void {
  const b = sim.level!.volumes[volume]!;
  const p = sim.players.get(slot)!;
  p.motor.teleport({ x: b.pos.x + dx, y: b.pos.y - b.half.y + 0.1, z: b.pos.z });
  p.motor.state.vel = { x: 0, y: 0, z: 0 };
}

const objective = (sim: Sim) => sim.run!.current?.id;
const killTag = (sim: Sim, tag: string) => sim.enemies.filter((e) => e.tag === tag).forEach((e) => e.damage(1e6, 0, e.pos));
const slotWith = (sim: Sim, role: string) => [...sim.run!.roles].find(([, r]) => r.includes(role))![0];

/** Hold a command for `seconds`. */
function hold(sim: Sim, slot: number, cmd: PlayerCommand, seconds: number): SimEvent[] {
  return run(sim, Math.ceil(seconds * 60), () => new Map([[slot, cmd]]));
}

/** Release, tap a command for one tick, release. */
function tap(sim: Sim, slot: number, cmd: PlayerCommand): SimEvent[] {
  return run(sim, 3, (i) => new Map(i === 1 ? [[slot, cmd]] : []));
}

/** Play the hacking minigame perfectly until the terminal is done. */
function hackIt(sim: Sim, slot: number, id: string): SimEvent[] {
  const t = sim.terminals.get(id)!;
  const events = tap(sim, slot, interact);
  expect(sim.players.get(slot)!.hack).toBe(id);
  let prev = 0;
  for (let i = 0; i < 60 * 60 && !t.done; i++) {
    // Press the asked button once, right on the beat.
    const want = !t.resolved && Math.abs(t.t + DT - t.period) < DT ? HACK.buttons[t.button]! : 0;
    const cmd = act(want && !prev ? want : 0);
    prev = want;
    sim.step(DT, new Map([[slot, cmd]]));
    events.push(...sim.events);
  }
  expect(t.done).toBe(true);
  return events;
}

describe('hacking minigame', () => {
  it('scores the right button on the beat, takes one back for a wrong or early press', () => {
    const rng = new Rng(3);
    const t = makeTerminal('t', 'v', ['a'], 3, 1);
    startHack(t, 0, rng);
    // Too early: a miss (and nothing to lose yet).
    for (let i = 0; i < 30; i++) stepHack(t, 0, DT, rng);
    expect(stepHack(t, HACK.buttons[t.button]!, DT, rng)).toBe('miss');
    expect(t.hits).toBe(0);
    // Next beat: right button inside the window.
    while (t.resolved) stepHack(t, 0, DT, rng);
    while (t.t < t.period - 0.05) stepHack(t, 0, DT, rng);
    expect(stepHack(t, HACK.buttons[t.button]!, DT, rng)).toBe('hit');
    expect(t.hits).toBe(1);
    // Wrong button on the next beat costs one.
    while (t.resolved) stepHack(t, 0, DT, rng);
    while (t.t < t.period - 0.05) stepHack(t, 0, DT, rng);
    const wrong = HACK.buttons[(t.button + 1) % HACK.buttons.length]!;
    expect(stepHack(t, wrong, DT, rng)).toBe('miss');
    expect(t.hits).toBe(0);
  });
});

describe('Eye in the Sky', { timeout: 20_000 }, () => {
  it('plays start to finish at 2P: relay, drone marks and strikes, mines, uplink', () => {
    const sim = missionSim(EYE_IN_THE_SKY, 2);
    godMode(sim);
    run(sim, 2);
    expect(objective(sim)).toBe('deploy');
    expect(sim.mines.length).toBe(7);
    const op = slotWith(sim, 'operator');
    const ground = slotWith(sim, 'ground');
    // Role starts: the Operator begins at the relay.
    expect(sim.players.get(op)!.motor.state.pos.z).toBeCloseTo(36, 0);

    hold(sim, op, interact, 2.7);
    expect(objective(sim)).toBe('canyon');
    expect(sim.dronePads).toHaveLength(1);

    // Fly the drone over a mine, look straight down, mark it.
    tap(sim, op, interact);
    const p = sim.players.get(op)!;
    expect(p.drone).toBeTruthy();
    expect(sim.players.get(op)!.prompt).toContain('land');
    const mine = sim.mines[2]!;
    p.drone!.pos = { x: mine.pos.x, y: DRONE.altitude, z: mine.pos.z };
    p.drone!.pitch = DRONE.minPitch;
    const marked = tap(sim, op, act(Act.Fire));
    expect(marked.some((e) => e.type === 'mineRevealed')).toBe(true);
    expect(mine.revealed).toBe(true);
    // While flying, the body doesn't shoot.
    expect(marked.some((e) => e.type === 'shot' && e.slot === op)).toBe(false);

    // Ground shoots the marked mine from a distance: it goes off harmlessly.
    const eye = { x: mine.pos.x, y: 1.6, z: mine.pos.z + 8 };
    const dir = { x: 0, y: mine.pos.y - eye.y, z: -8 };
    const len = Math.hypot(dir.y, dir.z);
    sim.fireShot(ground, WEAPONS.rifle, eye, [{ x: 0, y: dir.y / len, z: dir.z / len }], true);
    expect(mine.live).toBe(false);

    // Walking onto an unmarked mine sets it off.
    const hidden = sim.mines[0]!;
    sim.players.get(ground)!.motor.teleport({ ...hidden.pos, y: 0.05 });
    const boom = run(sim, 2);
    expect(boom.some((e) => e.type === 'explosion')).toBe(true);
    expect(hidden.live).toBe(false);

    // Strike: aim at the ground, it lands after the delay.
    const before = sim.strikeCharges;
    const called = tap(sim, op, act(Act.Lethal));
    expect(called.some((e) => e.type === 'strike')).toBe(true);
    expect(sim.strikeCharges).toBe(before - 1);
    const landed = run(sim, Math.ceil(DRONE.strikeDelay * 60) + 2);
    expect(landed.some((e) => e.type === 'explosion' && e.radius === DRONE.strikeRadius)).toBe(true);

    moveTo(sim, ground, 'canyon_exit');
    run(sim, 2);
    expect(objective(sim)).toBe('village');
    killTag(sim, 'village');
    run(sim, 2);
    expect(objective(sim)).toBe('relay');
    expect(sim.run!.checkpoint).toBe(sim.run!.index);

    tap(sim, op, interact); // land
    expect(p.drone).toBeNull();
    moveTo(sim, op, 'relay_b');
    hold(sim, op, interact, 3.2);
    expect(objective(sim)).toBe('uplink');
    expect(sim.dronePads[0]!.volume).toBe('relay_b');

    run(sim, 60 * 46);
    expect(sim.enemies.some((e) => e.tag === 'counter')).toBe(true);
    expect(objective(sim)).toBe('exfil');
    moveTo(sim, op, 'exfil', -1);
    moveTo(sim, ground, 'exfil', 1);
    run(sim, 2);
    expect(sim.run!.phase).toBe('won');
  });

  it('at 4P the second ground player can lead the way, and the Operator is the only one who flies', () => {
    const sim = missionSim(EYE_IN_THE_SKY, 4);
    godMode(sim);
    run(sim, 2);
    const op = slotWith(sim, 'operator');
    const guard = slotWith(sim, 'guard');
    hold(sim, op, interact, 2.7);
    moveTo(sim, guard, 'relay_a');
    tap(sim, guard, interact);
    expect(sim.players.get(guard)!.drone).toBeNull();
    moveTo(sim, slotWith(sim, 'ground2'), 'canyon_exit');
    run(sim, 2);
    expect(objective(sim)).toBe('village');
  });
});

describe('Twin Locks', { timeout: 20_000 }, () => {
  it('plays start to finish at 2P: each wing opens the other’s way', () => {
    const sim = missionSim(TWIN_LOCKS, 2);
    godMode(sim);
    run(sim, 2);
    const west = slotWith(sim, 'west');
    const east = slotWith(sim, 'east');
    expect(sim.players.get(west)!.motor.state.pos.x).toBeLessThan(-6);
    expect(sim.players.get(east)!.motor.state.pos.x).toBeGreaterThan(6);

    moveTo(sim, west, 'valve_w');
    hold(sim, west, interact, 2.2);
    // The West valve drained the EAST corridor only.
    expect(sim.openDoors.has('e1')).toBe(true);
    expect(sim.openDoors.has('w1')).toBe(false);
    expect(objective(sim)).toBe('valves');
    moveTo(sim, east, 'valve_e');
    hold(sim, east, interact, 2.2);
    expect(sim.openDoors.has('w1')).toBe(true);
    expect(objective(sim)).toBe('locks');

    moveTo(sim, west, 'lock_w');
    moveTo(sim, east, 'lock_e');
    run(sim, 2);
    run(sim, 3, (i) => new Map(i === 1 ? [[west, interact], [east, interact]] : []));
    expect(sim.openDoors.has('w2') && sim.openDoors.has('e2')).toBe(true);
    expect(objective(sim)).toBe('gates');

    // The West switch opens the EAST gate, on a timer.
    moveTo(sim, west, 'switch_w');
    run(sim, 2);
    expect(sim.players.get(west)!.prompt).toContain('EAST');
    tap(sim, west, interact);
    expect(sim.openDoors.has('e3')).toBe(true);
    expect(sim.openDoors.has('w3')).toBe(false);
    // It won't shut on someone standing in the doorway...
    const gate = sim.level!.doors.e3!;
    sim.players.get(east)!.motor.teleport({ x: gate.pos.x, y: 0.05, z: gate.pos.z });
    run(sim, 60 * 10);
    expect(sim.openDoors.has('e3')).toBe(true);
    // ...and shuts once they're through.
    moveTo(sim, east, 'north_e');
    run(sim, 3);
    expect(sim.openDoors.has('e3')).toBe(false);
    expect(objective(sim)).toBe('gates');
    moveTo(sim, west, 'north_w');
    run(sim, 2);
    expect(objective(sim)).toBe('pumproom');
    killTag(sim, 'pump');
    run(sim, 2);
    moveTo(sim, west, 'pump');
    hold(sim, west, interact, 3.2);
    expect(sim.run!.phase).toBe('won');
  });

  it('at 4P the control room holds a third lock; solo can do it all from the West wing', () => {
    const four = missionSim(TWIN_LOCKS, 4);
    godMode(four);
    run(four, 2);
    expect(four.players.get(slotWith(four, 'control'))!.motor.state.pos.z).toBeLessThan(-6);
    four.run!.index = four.run!.objectives.findIndex((o) => o.id === 'locks');
    moveTo(four, slotWith(four, 'west'), 'lock_w');
    moveTo(four, slotWith(four, 'east'), 'lock_e');
    moveTo(four, slotWith(four, 'control'), 'lock_c');
    const both = new Map([[slotWith(four, 'west'), interact], [slotWith(four, 'east'), interact]]);
    const early = run(four, 60, (i) => (i === 1 ? both : new Map()));
    expect(early.some((e) => e.type === 'message' && /same moment/.test(e.text))).toBe(true);
    run(four, 3, (i) => (i === 1 ? new Map([...both, [slotWith(four, 'control'), interact]]) : new Map()));
    expect(four.openDoors.has('ctrl')).toBe(true);

    const one = missionSim(TWIN_LOCKS, 1);
    godMode(one);
    run(one, 2);
    moveTo(one, 0, 'valve_w');
    hold(one, 0, interact, 2.2);
    expect(one.openDoors.has('w1')).toBe(true);
    expect(objective(one)).toBe('locks');
    moveTo(one, 0, 'lock_w');
    run(one, 2);
    tap(one, 0, interact);
    expect(objective(one)).toBe('gates');
    moveTo(one, 0, 'switch_w');
    run(one, 2);
    tap(one, 0, interact);
    expect(one.openDoors.has('w3')).toBe(true);
    moveTo(one, 0, 'north_w');
    run(one, 2);
    expect(objective(one)).toBe('pumproom');
  });
});

describe('Long Shot', { timeout: 20_000 }, () => {
  /** Aim this player at a point (yaw/pitch, no recoil). */
  function aimAt(sim: Sim, slot: number, at: { x: number; y: number; z: number }): void {
    const m = sim.players.get(slot)!.motor.state;
    const a = anglesTo({ x: m.pos.x, y: m.pos.y + m.eyeHeight, z: m.pos.z }, at);
    m.yaw = a.yaw;
    m.pitch = a.pitch;
  }

  it('the spotter tells targets from guards; the round drops and drifts, holdover hits', () => {
    const sim = missionSim(LONG_SHOT, 2);
    godMode(sim);
    run(sim, 2);
    const sniper = slotWith(sim, 'sniper');
    const spotter = slotWith(sim, 'spotter');
    expect(sim.players.get(sniper)!.weapons.loadout).toContain('longshot');
    expect(sim.players.get(spotter)!.weapons.loadout).toContain('rangefinder');
    moveTo(sim, sniper, 'perch', -1.5);
    moveTo(sim, spotter, 'perch', 1.5);
    run(sim, 2);
    expect(objective(sim)).toBe('targets');
    expect(sim.wind).toBeTruthy();
    const hvt = sim.enemies.find((e) => e.hvt)!;
    expect(hvt.passive).toBe(true);
    expect(sim.enemies.filter((e) => e.hvt)).toHaveLength(3);

    // Rangefinder on the target: about 140–170 m, and it says TARGET.
    aimAt(sim, spotter, hvt.chest);
    const rf = sim.rangefind(spotter)!;
    expect(rf.enemy).toBe('hvt');
    expect(rf.dist).toBeGreaterThan(120);
    expect(rf.dist).toBeLessThan(190);
    const guard = sim.enemies.find((e) => e.tag === 'guard')!;
    aimAt(sim, spotter, guard.chest);
    expect(sim.rangefind(spotter)?.enemy).toBe('guard');

    // Aimed dead on, the round falls short.
    const p = sim.players.get(sniper)!;
    const m = p.motor.state;
    const eye = { x: m.pos.x, y: m.pos.y + m.eyeHeight, z: m.pos.z };
    const def = WEAPONS.longshot;
    const shoot = (yaw: number, pitch: number) => {
      sim.events.length = 0;
      sim.fireShot(sniper, def, eye, [viewDir(yaw, pitch)], true);
      return sim.events.find((e) => e.type === 'damage');
    };
    hvt.motor.state.vel = { x: 0, y: 0, z: 0 };
    const straight = anglesTo(eye, hvt.chest);
    expect(shoot(straight.yaw, straight.pitch)).toBeUndefined();
    // With the spotter's numbers: hold up and into the wind.
    const dist = Math.hypot(hvt.chest.x - eye.x, hvt.chest.y - eye.y, hvt.chest.z - eye.z);
    const holdover = holdMils(dist, def.velocity!, sim.crosswind(viewDir(straight.yaw, straight.pitch)));
    expect(holdover.up).toBeGreaterThan(2);
    const hit = shoot(straight.yaw + holdover.left / 1000, straight.pitch + holdover.up / 1000);
    expect(hit && hit.type === 'damage' && hit.kill).toBe(true);
  });

  it('plays start to finish at 2P with the rifle swap; a wrong kill sets off the alarm', () => {
    const sim = missionSim(LONG_SHOT, 2);
    godMode(sim);
    run(sim, 2);
    const sniper = slotWith(sim, 'sniper');
    const spotter = slotWith(sim, 'spotter');
    moveTo(sim, sniper, 'perch', -1.5);
    moveTo(sim, spotter, 'perch', 1.5);
    run(sim, 2);
    killTag(sim, 'hvt');
    run(sim, 2);
    expect(objective(sim)).toBe('run');
    // Swapped: the Spotter has the rifle, the Sniper the rangefinder.
    expect(sim.players.get(spotter)!.weapons.loadout).toContain('longshot');
    expect(sim.players.get(sniper)!.weapons.loadout).toContain('rangefinder');
    expect(sim.enemies.some((e) => e.tag === 'hunters')).toBe(true);
    moveTo(sim, sniper, 'lz');
    run(sim, 2);
    expect(objective(sim)).toBe('exfil');
    moveTo(sim, spotter, 'lz', 2);
    run(sim, 2);
    expect(sim.run!.phase).toBe('won');

    const bad = missionSim(LONG_SHOT, 2);
    godMode(bad);
    run(bad, 2);
    moveTo(bad, 0, 'perch', -1.5);
    moveTo(bad, 1, 'perch', 1.5);
    run(bad, 2);
    killTag(bad, 'guard');
    const alarm = run(bad, 2);
    expect(alarm.some((e) => e.type === 'message' && /Alarm/.test(e.text))).toBe(true);
    const runner = bad.enemies.find((e) => e.hvt)!;
    expect(runner.passive).toBe(false);
    const gate = bad.level!.volumes.escape!;
    runner.motor.teleport({ x: gate.pos.x, y: 0.05, z: gate.pos.z });
    run(bad, 2);
    expect(bad.run!.phase).toBe('failed');
  });

  it('at 4P flankers come for the perch', () => {
    const sim = missionSim(LONG_SHOT, 4);
    godMode(sim);
    run(sim, 2);
    for (const r of ['sniper', 'spotter']) moveTo(sim, slotWith(sim, r), 'perch', r === 'sniper' ? -1.5 : 1.5);
    run(sim, 2);
    expect(objective(sim)).toBe('targets');
    run(sim, 60 * 26);
    expect(sim.enemies.filter((e) => e.tag === 'flank').length).toBe(3);
  });
});

describe('Uplink', { timeout: 20_000 }, () => {
  it('plays start to finish at 2P: hackers swap at every terminal and can’t shoot', () => {
    const sim = missionSim(UPLINK, 2);
    godMode(sim);
    run(sim, 2);
    const alpha = slotWith(sim, 'alpha');
    const bravo = slotWith(sim, 'bravo');
    expect(objective(sim)).toBe('t1');
    expect(sim.enemies.some((e) => e.tag === 'wave')).toBe(true);
    // Bravo can't hack terminal 1.
    moveTo(sim, bravo, 't1', 1);
    tap(sim, bravo, interact);
    expect(sim.players.get(bravo)!.hack).toBeNull();
    moveTo(sim, alpha, 't1', -1);
    run(sim, 2);
    expect(sim.players.get(alpha)!.prompt).toContain('upload');
    tap(sim, alpha, interact);
    // Hacking: the trigger does nothing.
    const fired = hold(sim, alpha, act(Act.Fire), 0.5);
    expect(fired.some((e) => e.type === 'shot' && e.slot === alpha)).toBe(false);
    // Aim (LT) stops; progress is kept.
    tap(sim, alpha, act(Act.Ads));
    expect(sim.players.get(alpha)!.hack).toBeNull();
    hackIt(sim, alpha, 't1');
    run(sim, 2);
    expect(objective(sim)).toBe('t2');
    expect(sim.run!.checkpoint).toBe(sim.run!.index);
    moveTo(sim, bravo, 't2');
    run(sim, 2);
    hackIt(sim, bravo, 't2');
    run(sim, 2);
    expect(objective(sim)).toBe('t3');
    moveTo(sim, alpha, 't3a');
    run(sim, 2);
    hackIt(sim, alpha, 't3a');
    run(sim, 2);
    expect(objective(sim)).toBe('exfil');
    moveTo(sim, alpha, 'exfil', -2);
    moveTo(sim, bravo, 'exfil', 2);
    run(sim, 2);
    expect(sim.run!.phase).toBe('won');
  });

  it('at 4P the last pair of terminals is hacked at the same time', () => {
    const sim = missionSim(UPLINK, 4);
    godMode(sim);
    run(sim, 2);
    sim.run!.index = sim.run!.objectives.findIndex((o) => o.id === 't3');
    const alpha = slotWith(sim, 'alpha');
    const charlie = slotWith(sim, 'charlie');
    moveTo(sim, alpha, 't3a');
    run(sim, 2);
    hackIt(sim, alpha, 't3a');
    run(sim, 2);
    expect(objective(sim)).toBe('t3');
    moveTo(sim, charlie, 't3b');
    run(sim, 2);
    hackIt(sim, charlie, 't3b');
    run(sim, 2);
    expect(objective(sim)).toBe('exfil');
  });
});
