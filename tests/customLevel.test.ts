import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Sim } from '../src/game/sim';
import {
  PIECES,
  itemBlocks,
  levelName,
  loadLevels,
  newLevel,
  parseLevel,
  problems,
  saveLevel,
  deleteLevel,
  toLevelSpec,
  type CustomLevel,
  type PlacedItem,
} from '../src/world/customLevel';
import { buildLevelData } from '../src/world/levelSpec';
import { initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

const put = (piece: string, x: number, z: number, rot = 0, y = 0): PlacedItem => ({ piece, x, y, z, rot });

function level(items: PlacedItem[], size: CustomLevel['size'] = 'medium'): CustomLevel {
  return { ...newLevel('Test', size), items };
}

/** Top surface height of a block spec at a point (ray straight down). */
function topAt(blocks: ReturnType<typeof itemBlocks>, x: number, z: number): number {
  let top = -Infinity;
  for (const b of blocks) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...((b.r ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180) as [number, number, number])));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...b.p), q, new THREE.Vector3(1, 1, 1));
    const ray = new THREE.Ray(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0)).applyMatrix4(m.clone().invert());
    const hit = ray.intersectBox(new THREE.Box3(new THREE.Vector3(-b.s[0] / 2, -b.s[1] / 2, -b.s[2] / 2), new THREE.Vector3(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2)), new THREE.Vector3());
    if (hit) top = Math.max(top, hit.applyMatrix4(m).y);
  }
  return top;
}

describe('custom levels', () => {
  it('build the plate, perimeter walls and default player starts', () => {
    const spec = toLevelSpec(level([]));
    expect(spec.blocks).toHaveLength(5);
    expect(spec.bounds).toEqual([-40, -30, 40, 30]);
    expect(Object.keys(spec.markers).filter((k) => k.startsWith('spawn_'))).toHaveLength(4);
  });

  it('turn pieces into blocks at their spot, turned in 45° steps', () => {
    const wall = itemBlocks(put('wall', 4, -2, 2));
    expect(wall).toHaveLength(1);
    expect(wall[0]!.p).toEqual([4, 1.5, -2]);
    expect(wall[0]!.r).toEqual([0, 90, 0]);
    expect(itemBlocks(put('doorway', 0, 0))).toHaveLength(3);
    // Stacked: base height carries through.
    expect(itemBlocks(put('cube', 0, 0, 0, 1.5))[0]!.p[1]).toBe(2);
  });

  it('ramps rise toward the way they face, at any turn', () => {
    for (const rot of [0, 1, 2, 5]) {
      const r = itemBlocks(put('ramp', 0, 0, rot));
      const yaw = (rot * Math.PI) / 4;
      const fwd = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
      const high = topAt(r, fwd.x * 1.8, fwd.z * 1.8);
      const low = topAt(r, -fwd.x * 1.8, -fwd.z * 1.8);
      expect(high).toBeGreaterThan(1.2);
      expect(low).toBeLessThan(0.4);
    }
  });

  it('place gameplay points: starts, enemies, crates, pickups, bases, vehicles by the nearest base', () => {
    const spec = toLevelSpec(
      level([
        put('spawn', -2, 20),
        put('spawn', 2, 20, 4),
        put('enemy', 0, -20),
        put('crate', 6, 6, 0, 1.5),
        put('heal', 8, 6),
        put('base_a', -30, 0),
        put('base_b', 30, 0),
        put('jeep', -24, 6, 2),
        put('tank', 26, -6),
        put('mg', 0, 0),
        put('wall', 100, 0), // off the plate: left out
      ]),
    );
    expect(spec.markers.spawn_1!.p).toEqual([-2, 0, 20]);
    expect(spec.markers.spawn_2!.yaw).toBe(180);
    expect(spec.markers.spawn_3).toBeDefined(); // the rest are filled in
    expect(spec.enemySpawns).toEqual([[0, 0, -20]]);
    expect(spec.ammoCrates).toEqual([[6, 1.9, 6]]);
    expect(spec.markers.powerup_1).toBeDefined();
    expect(spec.markers.team_a!.yaw).toBeCloseTo(-90);
    expect(spec.markers.team_b!.yaw).toBeCloseTo(90);
    expect(spec.markers.jeep_a1!.yaw).toBe(90);
    expect(spec.markers.tank_b1).toBeDefined();
    expect(spec.markers.mg_n1).toBeDefined();
    expect(spec.blocks).toHaveLength(5);
  });

  it('say what each mode still needs', () => {
    expect(problems(level([]))).toEqual({ arena: ['Place at least one enemy spawn'], battle: ['Place the Blue base', 'Place the Orange base'] });
    expect(problems(level([put('enemy', 0, 0), put('base_a', -10, 0), put('base_b', 10, 0)]))).toEqual({ arena: [], battle: [] });
  });

  it('play as an arena: enemies come from the placed spawns', () => {
    const spec = toLevelSpec(level([put('enemy', 0, -22), put('enemy', 10, -22), put('platform', 0, 0), put('ramp', 0, 4)]));
    const sim = new Sim({ level: buildLevelData(spec), mode: 'arena', difficulty: 'recruit', seed: 4 });
    sim.addPlayer(0, buildLevelData(spec).playerSpawns[0]!);
    for (let t = 0; t < 60 * 8; t++) sim.step(1 / 60, new Map());
    expect(sim.enemies.length).toBeGreaterThan(0);
    for (const e of sim.enemies) expect(e.pos.z).toBeLessThan(0);
    sim.dispose();
  });

  it('play as a battle: teams drop at the bases and vehicles appear', () => {
    const spec = toLevelSpec(level([put('base_a', -30, 0), put('base_b', 30, 0), put('jeep', -24, 6), put('mg', 0, 0)]));
    const sim = new Sim({ level: buildLevelData(spec), mode: 'battle', difficulty: 'veteran', seed: 4 });
    const a = sim.addBattlePlayer(0, 0, 0, false);
    expect(a.motor.state.pos.x).toBeLessThan(-20);
    expect(sim.vehicles.map((v) => [v.def.kind, v.team])).toEqual([
      ['jeep', 0],
      ['mg', -1],
    ]);
    sim.dispose();
  });

  it('have fun default names', () => {
    expect(levelName(0)).toBe('Wobbly Fort');
    expect(new Set(Array.from({ length: 144 }, (_, i) => levelName(i))).size).toBe(144);
  });

  it('parse saved or loaded files, dropping junk', () => {
    expect(parseLevel(null)).toBeNull();
    expect(parseLevel({ v: 2 })).toBeNull();
    const l = parseLevel({
      v: 1,
      id: 'x',
      name: '  My   ',
      size: 'huge',
      items: [put('wall', 1, 2, 11), { piece: 'nope', x: 0, y: 0, z: 0, rot: 0 }, { piece: 'cube', x: 'a', y: -3, z: 1, rot: 0, color: 'lava' }],
    })!;
    expect(l.name).toBe('My');
    expect(l.size).toBe('medium');
    expect(l.items).toEqual([put('wall', 1, 2, 3), put('cube', 0, 1, 0)]);
    expect(l.modes).toEqual({ arena: true, battle: true });
  });

  it('save, list newest first, and delete', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };
    const a = { ...newLevel('A'), updated: 1 };
    const b = { ...newLevel('B'), updated: 2 };
    saveLevel(a);
    saveLevel(b);
    expect(loadLevels().map((l) => l.name)).toEqual(['B', 'A']);
    saveLevel({ ...a, name: 'A2', updated: 3 });
    expect(loadLevels().map((l) => l.name)).toEqual(['A2', 'B']);
    deleteLevel(b.id);
    expect(loadLevels().map((l) => l.name)).toEqual(['A2']);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('every piece has a footprint, and building pieces have blocks', () => {
    for (const p of PIECES) {
      expect(p.size.every((n) => n > 0)).toBe(true);
      expect(!!p.blocks !== !!p.marker).toBe(true);
    }
  });
});
