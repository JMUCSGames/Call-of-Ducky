import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Sim } from '../src/game/sim';
import { levelFromScene } from '../src/world/gltfLevel';
import { inBox } from '../src/world/levelSpec';
import { Nav, initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

/** What GLTFLoader hands back for a small Blender greybox: meshes, empties, custom props in userData. */
function blenderScene(): THREE.Group {
  const root = new THREE.Group();
  root.userData.sky = 0x223344;
  const mat = new THREE.MeshBasicMaterial();
  const box = (name: string, size: [number, number, number], pos: [number, number, number], yawDeg = 0, userData: Record<string, unknown> = {}) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    m.name = name;
    m.position.set(...pos);
    m.rotation.y = (yawDeg * Math.PI) / 180;
    m.userData = userData;
    root.add(m);
    return m;
  };
  box('Floor', [30, 1, 30], [0, -0.5, 0]);
  box('Wall', [10, 3, 0.4], [5, 1.5, -6], 90);
  box('door:front', [1.6, 2.4, 0.3], [0, 1.2, -8]);
  box('Plant', [1, 1, 1], [-6, 0.5, 6], 0, { nocollide: true });
  box('ammo_1', [1.4, 0.8, 0.9], [8, 0.4, 8]);
  const empty = (name: string, pos: [number, number, number], scale: [number, number, number] = [1, 1, 1], yawDeg = 0) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(...pos);
    o.scale.set(...scale);
    o.rotation.y = (yawDeg * Math.PI) / 180;
    root.add(o);
  };
  empty('spawn_1', [-2, 0, 10], [1, 1, 1], 90);
  empty('spawn_2', [2, 0, 10]);
  empty('trigger:goal', [0, 1, -12], [3, 1, 2]);
  empty('marker:boss', [4, 0, -12]);
  empty('enemy_spawn.001', [-10, 0, -10]);
  return root;
}

describe('glTF level conventions', () => {
  it('turns meshes and empties into level data', () => {
    const { data, sky } = levelFromScene(blenderScene(), 'test');
    expect(sky).toBe(0x223344);
    expect(data.boxes.length).toBe(3); // floor, wall, ammo (door and plant excluded)
    const wall = data.boxes[1]!;
    expect(wall.half.x).toBeCloseTo(5);
    expect(wall.yaw).toBeCloseTo(Math.PI / 2);
    expect(Object.keys(data.doors)).toEqual(['front']);
    expect(data.ammoCrates).toHaveLength(1);
    expect(data.markers.boss!.pos.x).toBe(4);
    expect(data.markers.spawn_1!.yaw).toBeCloseTo(Math.PI / 2);
    expect(data.playerSpawns).toHaveLength(4);
    expect(data.enemySpawns).toHaveLength(1);
    const goal = data.volumes.goal!;
    expect(inBox(goal, { x: 2.5, y: 1, z: -12 })).toBe(true);
    expect(inBox(goal, { x: 0, y: 1, z: -14.5 })).toBe(false);
  });

  it('builds a working sim: navmesh, colliders and a door that blocks until opened', () => {
    const { data } = levelFromScene(blenderScene(), 'test');
    const nav = new Nav(data.navPositions, data.navIndices);
    expect(nav.path(data.playerSpawns[0]!, { x: 0, y: 0, z: -12 })).toBeTruthy();
    nav.dispose();
    const sim = new Sim({ level: data, mode: 'mission' });
    const from = { x: 0, y: 1.2, z: -6 };
    const to = { x: 0, y: 1.2, z: -10 };
    sim.step(1 / 60, new Map());
    expect(sim.clear(from, to)).toBe(false);
    sim.openDoor('front');
    sim.step(1 / 60, new Map());
    expect(sim.clear(from, to)).toBe(true);
    sim.dispose();
  });
});
