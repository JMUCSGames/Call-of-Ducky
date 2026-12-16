import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LevelBox, LevelData } from './level';

type Vec3 = [number, number, number];

interface Block {
  /** Center position. */
  p: Vec3;
  /** Full size. */
  s: Vec3;
  /** Rotation in degrees (x, y, z), for ramps. */
  r?: Vec3;
  c: keyof typeof COLORS;
}

const COLORS = {
  floor: 0x7d8a6a,
  wall: 0xb9b4a8,
  concrete: 0x8c96a3,
  crate: 0xa2814f,
  ramp: 0x9aa2a8,
  accent: 0x5d6b7a,
  ammo: 0x4d6a3c,
} as const;

/**
 * Hand-placed M1 test yard: open ground, cover at crouch and stand heights, a
 * ramp and stairs up to a platform, a small building with doorways, pillars to
 * strafe around, and a perimeter wall. Replaced by Blender/glTF levels in M4.
 */
function blocks(): Block[] {
  const b: Block[] = [];
  // Ground and perimeter (60 × 60 m).
  b.push({ p: [0, -0.5, 0], s: [60, 1, 60], c: 'floor' });
  b.push({ p: [0, 2, -30], s: [60, 4, 1], c: 'wall' });
  b.push({ p: [0, 2, 30], s: [60, 4, 1], c: 'wall' });
  b.push({ p: [-30, 2, 0], s: [1, 4, 60], c: 'wall' });
  b.push({ p: [30, 2, 0], s: [1, 4, 60], c: 'wall' });

  // Building (12 × 10 m, 3.5 m walls, doorways south and east) with a flat roof.
  const bx = -12;
  const bz = -14;
  b.push({ p: [bx, 1.75, bz - 5], s: [12, 3.5, 0.4], c: 'wall' }); // north
  b.push({ p: [bx - 6, 1.75, bz], s: [0.4, 3.5, 10], c: 'wall' }); // west
  b.push({ p: [bx - 3.75, 1.75, bz + 5], s: [4.5, 3.5, 0.4], c: 'wall' }); // south-left
  b.push({ p: [bx + 3.75, 1.75, bz + 5], s: [4.5, 3.5, 0.4], c: 'wall' }); // south-right
  b.push({ p: [bx, 3.0, bz + 5], s: [3, 1, 0.4], c: 'wall' }); // door lintel
  b.push({ p: [bx + 6, 1.75, bz - 3], s: [0.4, 3.5, 4], c: 'wall' }); // east-top
  b.push({ p: [bx + 6, 1.75, bz + 3.5], s: [0.4, 3.5, 3], c: 'wall' }); // east-bottom
  b.push({ p: [bx, 3.6, bz], s: [12.4, 0.2, 10.4], c: 'concrete' }); // roof
  b.push({ p: [bx - 2, 0.5, bz - 2], s: [2, 1, 1], c: 'crate' }); // interior cover

  // Raised platform (2.5 m) reached by a ramp from the south and stairs from the west.
  b.push({ p: [12, 1.25, -12], s: [10, 2.5, 8], c: 'concrete' });
  const rampLen = 8;
  const rise = 2.5;
  const angle = Math.atan2(rise, rampLen) * (180 / Math.PI);
  b.push({ p: [12, rise / 2 - 0.15, -8 + rampLen / 2], s: [4, 0.3, Math.hypot(rampLen, rise)], r: [angle, 0, 0], c: 'ramp' });
  for (let i = 0; i < 10; i++) {
    const h = (i + 1) * 0.25;
    b.push({ p: [6.8 - (9 - i) * 0.4, h / 2, -12], s: [0.4, h, 3], c: 'concrete' }); // top step meets the platform at x = 7
  }
  // Railings on the platform.
  b.push({ p: [12, 3.0, -16], s: [10, 1, 0.2], c: 'accent' });
  b.push({ p: [17, 3.0, -12], s: [0.2, 1, 8], c: 'accent' });

  // Cover field: low walls (crouch height 1 m) and tall cover (1.6 m).
  const cover: [number, number, number, number, number][] = [
    // x, z, width, height, rotationY
    [-6, 4, 3, 1, 0],
    [0, 8, 3, 1.6, 90],
    [6, 3, 4, 1, 20],
    [-14, 10, 3, 1.6, 0],
    [14, 8, 2, 1, 0],
    [-4, 16, 5, 1, 0],
    [8, 16, 3, 1.6, 45],
    [20, 18, 4, 1, 90],
    [-20, -2, 4, 1, 90],
  ];
  for (const [x, z, w, h, ry] of cover) b.push({ p: [x, h / 2, z], s: [w, h, 0.5], r: [0, ry, 0], c: 'wall' });

  // Crates.
  const crates: [number, number, number][] = [
    [3, -3, 1.2],
    [4.2, -3.2, 1],
    [3.5, -3, 0.8],
    [-22, 22, 1.5],
    [-20.5, 22.5, 1.2],
    [22, -24, 1.5],
    [24, 24, 1.2],
  ];
  for (const [x, z, s] of crates) b.push({ p: [x, s / 2, z], s: [s, s, s], c: 'crate' });
  b.push({ p: [3.6, 1.6, -3.1], s: [0.8, 0.8, 0.8], c: 'crate' }); // stacked

  // Pillars.
  for (const [x, z] of [[-8, -2], [-2, -6], [18, 2], [22, -4]] as const) b.push({ p: [x, 2, z], s: [1, 4, 1], c: 'concrete' });
  // Ammo crate by the player spawn (hold Interact next to it to restock).
  b.push({ p: AMMO_CRATE, s: [1.4, 0.8, 0.9], c: 'ammo' });
  return b;
}

const AMMO_CRATE: Vec3 = [0, 0.4, 27];

const DEG = Math.PI / 180;

function blockTransform(blk: Block): { pos: THREE.Vector3; q: THREE.Quaternion } {
  const [rx, ry, rz] = blk.r ?? [0, 0, 0];
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * DEG, ry * DEG, rz * DEG));
  return { pos: new THREE.Vector3(...blk.p), q };
}

let cached: LevelData | null = null;

/** The yard as plain data for the sim: collision boxes, navmesh triangles, spawns. */
export function greyboxLevel(): LevelData {
  if (cached) return cached;
  const boxes: LevelBox[] = [];
  const navPositions: number[] = [];
  const navIndices: number[] = [];
  const m = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  for (const blk of blocks()) {
    const { pos, q } = blockTransform(blk);
    const [rx, ry, rz] = blk.r ?? [0, 0, 0];
    boxes.push({
      pos: { x: pos.x, y: pos.y, z: pos.z },
      half: { x: blk.s[0] / 2, y: blk.s[1] / 2, z: blk.s[2] / 2 },
      rot: { x: q.x, y: q.y, z: q.z, w: q.w },
      yaw: rx === 0 && rz === 0 ? ry * DEG : null,
    });
    const g = new THREE.BoxGeometry(...blk.s).applyMatrix4(m.compose(pos, q, one));
    const base = navPositions.length / 3;
    navPositions.push(...(g.attributes.position!.array as Float32Array));
    for (const i of g.index!.array) navIndices.push(base + i);
    g.dispose();
  }
  const v = (x: number, y: number, z: number) => ({ x, y, z });
  cached = {
    boxes,
    navPositions,
    navIndices,
    playerSpawns: [v(-3, 0.05, 24), v(3, 0.05, 24), v(-3, 0.05, 20), v(3, 0.05, 20)],
    enemySpawns: [
      v(-22, 0, -25),
      v(0, 0, -26),
      v(22, 0, -26),
      v(-12, 0, -15),
      v(12, 2.5, -12),
      v(27, 0, -8),
      v(-26, 0, -8),
      v(-26, 0, 8),
      v(27, 0, 6),
    ],
    ammoCrates: [v(AMMO_CRATE[0], AMMO_CRATE[1], AMMO_CRATE[2])],
  };
  return cached;
}

export interface Greybox {
  root: THREE.Group;
  bounds: THREE.Box3;
  sun: THREE.DirectionalLight;
}

/** The yard's visuals: one merged mesh per color, sky, fog and lights. */
export function buildGreybox(scene: THREE.Scene): Greybox {
  const root = new THREE.Group();
  root.name = 'greybox';
  const geomsByColor = new Map<string, THREE.BufferGeometry[]>();
  const m = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);

  for (const blk of blocks()) {
    const { pos, q } = blockTransform(blk);
    const g = new THREE.BoxGeometry(...blk.s);
    g.applyMatrix4(m.compose(pos, q, one));
    const list = geomsByColor.get(blk.c) ?? [];
    list.push(g);
    geomsByColor.set(blk.c, list);
  }

  // One merged mesh per color = a handful of draw calls per viewport.
  for (const [color, geoms] of geomsByColor) {
    const merged = mergeGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(
      merged,
      new THREE.MeshStandardMaterial({ color: COLORS[color as keyof typeof COLORS], roughness: 0.95 }),
    );
    mesh.castShadow = color !== 'floor';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
  // Yellow band so the ammo crate reads as a pickup.
  const band = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 0.92), new THREE.MeshStandardMaterial({ color: 0xe8c547, roughness: 0.6 }));
  band.position.set(AMMO_CRATE[0], AMMO_CRATE[1] + 0.1, AMMO_CRATE[2]);
  root.add(band);
  const grid = new THREE.GridHelper(60, 60, 0x5f6a52, 0x6e7a60);
  grid.position.y = 0.01;
  root.add(grid);

  scene.background = new THREE.Color(0x9fb4c4);
  scene.fog = new THREE.Fog(0x9fb4c4, 90, 220);
  root.add(new THREE.HemisphereLight(0xdde8f0, 0x5a5040, 1.2));
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  sun.position.set(20, 35, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -34;
  sc.right = sc.top = 34;
  sc.near = 1;
  sc.far = 100;
  root.add(sun);
  scene.add(root);

  return {
    root,
    sun,
    bounds: new THREE.Box3(new THREE.Vector3(-30, 0, -30), new THREE.Vector3(30, 4, 30)),
  };
}
