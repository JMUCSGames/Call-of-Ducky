import { beforeAll, describe, expect, it } from 'vitest';
import { BUILD, BUILD_SHAPES, distToBox } from '../src/game/building';
import type { SimEvent } from '../src/game/events';
import { Sim, type SimPlayer } from '../src/game/sim';
import { Act, EMPTY_COMMAND, type PlayerCommand } from '../src/input/command';
import { newLevel, toLevelSpec, type PlacedItem } from '../src/world/customLevel';
import { GREYBOX } from '../src/world/greybox';
import { RAPIER } from '../src/world/physics';
import { breakableIndices, buildLevelData } from '../src/world/levelSpec';
import { initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

const DT = 1 / 60;

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

const put = (piece: string, x: number, z: number, rot = 0, y = 0): PlacedItem => ({ piece, x, y, z, rot });

function sim(items: PlacedItem[], building = true) {
  const spec = toLevelSpec({ ...newLevel('B', 'small'), items, building: true });
  return new Sim({ level: buildLevelData(spec), mode: 'arena', difficulty: 'recruit', seed: 3, building });
}

function run(s: Sim, ticks: number, cmd: (t: number) => Map<number, PlayerCommand> = () => new Map()): SimEvent[] {
  const ev: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    s.step(DT, cmd(t));
    ev.push(...s.events);
  }
  return ev;
}

/** Tap an action on alternate ticks (so each press is a fresh edge). */
const tap = (act: number) => (t: number) => (t % 2 === 0 ? act : 0);

function stand(s: Sim, x: number, z: number, yaw = 0, pitch = 0): SimPlayer {
  const p = s.addPlayer(0, { x, y: 0.05, z }, yaw);
  p.motor.state.pitch = pitch;
  return p;
}

describe('building mode', () => {
  it('only breaks cover and structures, never the ground, outer walls, ammo crates or big slabs', () => {
    const idx = breakableIndices(GREYBOX);
    expect(idx.length).toBeGreaterThan(10);
    for (const i of [0, 1, 2, 3, 4]) expect(idx).not.toContain(i);
    const data = buildLevelData(GREYBOX);
    for (const b of data.breakables) {
      const box = data.boxes[b.box]!;
      expect(4 * box.half.x * box.half.z).toBeLessThanOrEqual(80);
      expect(b.color).not.toBe('ammo');
    }
    expect(breakableIndices({ ...GREYBOX, building: false })).toEqual([]);
  });

  it('is off unless the sim is told (the Bricks theme)', () => {
    const s = sim([put('wall', 0, -5)], false);
    expect(s.building).toBeNull();
    const p = stand(s, 0, 0);
    run(s, 4, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: tap(Act.Gadget)(t) }]]));
    expect(p.build.on).toBe(false);
    s.dispose();
  });

  it('measures distance to a turned box', () => {
    const q = { x: 0, y: Math.sin(Math.PI / 8), z: 0, w: Math.cos(Math.PI / 8) }; // 45°
    const box = { pos: { x: 0, y: 0, z: 0 }, half: { x: 2, y: 1, z: 0.25 }, rot: q, yaw: Math.PI / 4 };
    // Along the box's length (45° from +x toward -z), the end is 2 m away.
    expect(distToBox({ x: Math.cos(Math.PI / 4) * 2.5, y: 0, z: -Math.sin(Math.PI / 4) * 2.5 }, box)).toBeCloseTo(0.5, 3);
    expect(distToBox({ x: 0, y: 0, z: 0 }, box)).toBe(0);
    expect(distToBox({ x: 0, y: 3, z: 0 }, box)).toBeCloseTo(2, 5);
  });

  it('shooting a wall breaks it into a pile of bricks, and shots go through where it was', () => {
    const s = sim([put('wall', 0, -5)]);
    const p = stand(s, 0, 0, 0, Math.atan2(-0.15, 4.75));
    const wall = s.building!.blocks[0]!;
    const ev = run(s, 60 * 4, () => new Map([[0, { ...EMPTY_COMMAND, actions: Act.Fire }]]));
    expect(wall.alive).toBe(false);
    expect(ev.some((e) => e.type === 'blockBroken')).toBe(true);
    expect(s.building!.piles).toHaveLength(1);
    expect(s.building!.piles[0]!.pos.y).toBeCloseTo(0, 1);
    const ray = s.world.castRay(new RAPIER.Ray({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 0, z: -1 }), 8, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, p.motor.body);
    expect(ray).toBeNull();
    s.dispose();
  });

  it('explosions knock blocks down, and whatever they held up falls too', () => {
    const s = sim([put('platform', 0, -6), put('cube', 0, -6, 0, 1.5), put('wall', 10, 0)]);
    const [platform, cube, far] = s.building!.blocks;
    (s as unknown as { explode(o: number, p: unknown, r: number, i: number, m: number): void }).explode(-1, { x: 0, y: 0.5, z: -3.6 }, 6, 2, 200);
    expect(platform!.alive).toBe(false);
    expect(cube!.alive).toBe(false);
    expect(far!.alive).toBe(true);
    s.dispose();
  });

  it('walking over a pile picks its bricks up (up to the most you can carry)', () => {
    const s = sim([put('cube', 3, 0)]);
    const p = stand(s, 0, 0);
    expect(p.bricks).toBe(BUILD.everyoneStarts);
    s.building!.breakBlock(s.building!.blocks[0]!);
    const pile = s.building!.piles[0]!;
    const n = pile.bricks;
    p.motor.teleport({ x: pile.pos.x, y: 0.05, z: pile.pos.z });
    const ev = run(s, 2);
    expect(ev.some((e) => e.type === 'bricks')).toBe(true);
    expect(p.bricks).toBe(BUILD.everyoneStarts + n);
    expect(s.building!.piles).toHaveLength(0);
    s.dispose();
  });

  it('builds a block where you look (D-pad ▼, then fire), using up bricks', () => {
    const s = sim([]);
    const p = stand(s, 0, 0, 0, -0.5);
    run(s, 4, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: t === 0 ? Act.Gadget : 0 }]]));
    expect(p.build.on).toBe(true);
    expect(p.build.spot?.ok).toBe(true);
    const ev = run(s, 2, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: t === 0 ? Act.Fire : 0 }]]));
    expect(ev.some((e) => e.type === 'built')).toBe(true);
    const built = s.building!.blocks.find((b) => b.built)!;
    expect(built.box.pos.y).toBeCloseTo(BUILD_SHAPES[0].size.y / 2, 2);
    expect(built.box.pos.z).toBeLessThan(-1);
    expect(p.bricks).toBe(BUILD.everyoneStarts - BUILD_SHAPES[0].cost);
    // The gun stayed down: no shot.
    expect(ev.some((e) => e.type === 'shot')).toBe(false);
    // Same aim again: the view now lands on the first block's face, so the next one goes in front of it.
    run(s, 2, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: t === 0 ? Act.Fire : 0 }]]));
    const second = s.building!.blocks.filter((b) => b.built)[1]!;
    expect(second.box.pos.y).toBeCloseTo(0.5, 2);
    expect(second.box.pos.z - second.box.half.z).toBeGreaterThanOrEqual(built.box.pos.z + built.box.half.z - 0.01);
    // Out of bricks: can't build.
    expect(p.bricks).toBe(0);
    run(s, 2, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: t === 0 ? Act.Fire : 0 }]]));
    expect(p.build.spot?.ok).toBe(false);
    expect(s.building!.blocks.filter((b) => b.built)).toHaveLength(2);
    s.dispose();
  });

  it('X changes the shape, Y turns it; never builds inside a player', () => {
    const s = sim([]);
    const p = stand(s, 0, 0, 0, -0.5);
    const q = s.addPlayer(1, { x: 0, y: 0.05, z: -2.2 });
    run(s, 2, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: t === 0 ? Act.Gadget : 0 }]]));
    run(s, 6, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: tap(t < 2 ? Act.Reload : Act.Swap)(t) }]]));
    expect(p.build.shape).toBe(1);
    expect(p.build.turn).toBe(2);
    // Aiming at the other player puts the wall in front of them, never through them.
    const spot = p.build.spot!;
    const half = { x: BUILD_SHAPES[1].size.x / 2, y: BUILD_SHAPES[1].size.y / 2, z: BUILD_SHAPES[1].size.z / 2 };
    const box = { pos: spot.pos, half, rot: { x: 0, y: Math.sin(spot.yaw / 2), z: 0, w: Math.cos(spot.yaw / 2) }, yaw: spot.yaw };
    const qp = q.motor.state.pos;
    expect(distToBox({ x: qp.x, y: qp.y + 0.9, z: qp.z }, box)).toBeGreaterThan(0.3);
    s.dispose();
  });

  it('a downed player drops out of build mode', () => {
    const s = sim([]);
    const p = stand(s, 0, 0);
    run(s, 2, (t) => new Map([[0, { ...EMPTY_COMMAND, actions: t === 0 ? Act.Gadget : 0 }]]));
    expect(p.build.on).toBe(true);
    p.health.damage(1000);
    run(s, 2);
    expect(p.build.on).toBe(false);
    s.dispose();
  });
});
