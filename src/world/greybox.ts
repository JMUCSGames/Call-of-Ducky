import type * as THREE from 'three';
import type { LevelData } from './level';
import { buildLevelData, buildLevelVisuals, type BlockSpec, type LevelSpec, type LevelVisuals } from './levelSpec';

type Vec3 = [number, number, number];
type Block = BlockSpec;

/**
 * Hand-placed M1 test yard: open ground, cover at crouch and stand heights, a
 * ramp and stairs up to a platform, a small building with doorways, pillars to
 * strafe around, and a perimeter wall. Used by the arena and the practice range.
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
  return b;
}

export const GREYBOX: LevelSpec = {
  name: 'Greybox Yard',
  blocks: blocks(),
  building: true,
  markers: {
    spawn_1: { p: [-3, 0, 24] },
    spawn_2: { p: [3, 0, 24] },
    spawn_3: { p: [-3, 0, 20] },
    spawn_4: { p: [3, 0, 20] },
    // Mounted MG on the raised platform, covering the north side where enemies arrive.
    mg_platform: { p: [12, 2.5, -13.4], yaw: 0 },
  },
  volumes: {},
  enemySpawns: [
    [-22, 0, -25],
    [0, 0, -26],
    [22, 0, -26],
    [-12, 0, -15],
    [12, 2.5, -12],
    [27, 0, -8],
    [-26, 0, -8],
    [-26, 0, 8],
    [27, 0, 6],
  ] satisfies Vec3[],
  // By the player spawn (hold Interact next to it to restock).
  ammoCrates: [[0, 0.4, 27]],
  bounds: [-30, -30, 30, 30],
};

/** The yard as plain data for the sim. */
export function greyboxLevel(): LevelData {
  return buildLevelData(GREYBOX);
}

/** The yard's visuals. */
export function buildGreybox(scene: THREE.Scene): LevelVisuals {
  return buildLevelVisuals(scene, GREYBOX);
}
