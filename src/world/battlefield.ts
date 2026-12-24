import type { BlockSpec, LevelSpec } from './levelSpec';

/**
 * Battle map (160 × 120 m): two fortified bases at the west and east ends, a
 * hill in the middle with two mounted MGs, an open northern field for the
 * vehicles and a village to the south for fighting on foot. Each base has a
 * jeep, a tank, a mounted MG and a rocket launcher. Gaps are at least 6 m so
 * vehicles get through.
 */
function blocks(): BlockSpec[] {
  const b: BlockSpec[] = [];
  const W = 80;
  const D = 60;
  b.push({ p: [0, -0.5, 0], s: [W * 2, 1, D * 2], c: 'floor' });
  b.push({ p: [0, 2.5, -D], s: [W * 2, 5, 1], c: 'wall' });
  b.push({ p: [0, 2.5, D], s: [W * 2, 5, 1], c: 'wall' });
  b.push({ p: [-W, 2.5, 0], s: [1, 5, D * 2], c: 'wall' });
  b.push({ p: [W, 2.5, 0], s: [1, 5, D * 2], c: 'wall' });

  for (const sx of [-1, 1]) base(b, sx);
  hill(b);
  village(b);
  field(b);

  // Midfield cover between the bases and the hill (mirrored, so neither side is favored).
  const mid: [number, number, number, number, number, number][] = [
    // x, z, width, height, depth, yaw
    [24, -8, 4, 1, 0.8, 90],
    [32, 10, 5, 1.6, 0.8, 0],
    [40, -16, 3, 1, 3, 0],
    [46, 4, 6, 1, 0.8, 70],
    [28, 22, 4, 1.6, 0.8, 20],
    [52, -26, 4, 1.6, 0.8, 0],
    [38, 30, 3, 1, 3, 0],
  ];
  for (const [x, z, w, h, d, yaw] of mid) {
    for (const sx of [-1, 1]) b.push({ p: [sx * x, h / 2, z * sx], s: [w, h, d], r: [0, sx * yaw, 0], c: h > 1.2 ? 'concrete' : 'sand' });
  }
  return b;
}

/** A team's base: walls behind and to the sides, a covered shelter, sandbags in front with a gap to drive out. */
function base(b: BlockSpec[], sx: number): void {
  const x = sx * 68;
  b.push({ p: [sx * 76, 2, 0], s: [1, 4, 32], c: 'concrete' });
  for (const sz of [-1, 1]) {
    b.push({ p: [sx * 70.5, 2, sz * 16], s: [12, 4, 1], c: 'concrete' });
    // Sandbag line out front, open in the middle for the vehicles.
    b.push({ p: [sx * 62, 0.6, sz * 10], s: [1.2, 1.2, 10], c: 'sand' });
    // Shelter pillars.
    b.push({ p: [sx * 69.5, 1.5, sz * 5.5], s: [0.6, 3, 0.6], c: 'concrete' });
    b.push({ p: [sx * 74.5, 1.5, sz * 5.5], s: [0.6, 3, 0.6], c: 'concrete' });
  }
  b.push({ p: [sx * 72, 3.2, 0], s: [6, 0.4, 12], c: 'roof' });
  b.push({ p: [x - sx * 6, 0.5, -3], s: [1.6, 1, 1], c: 'crate' });
}

/** The hill: a raised plateau with ramps east and west, parapets north and south. */
function hill(b: BlockSpec[]): void {
  const rise = 3;
  const run = 12;
  b.push({ p: [0, rise / 2, 0], s: [18, rise, 14], c: 'sand' });
  const angle = (Math.atan2(rise, run) * 180) / Math.PI;
  const len = Math.hypot(run, rise);
  b.push({ p: [-(9 + run / 2), rise / 2 - 0.15, 0], s: [len, 0.3, 8], r: [0, 0, angle], c: 'ramp' });
  b.push({ p: [9 + run / 2, rise / 2 - 0.15, 0], s: [len, 0.3, 8], r: [0, 0, -angle], c: 'ramp' });
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) b.push({ p: [sx * 6, rise + 0.5, sz * 6.6], s: [5, 1, 0.6], c: 'sand' });
  }
  b.push({ p: [0, rise + 0.4, 0], s: [1.6, 0.8, 1], c: 'crate' });
}

/** Houses in the south: doorways on two sides, flat roofs. */
function village(b: BlockSpec[]): void {
  const houses: [number, number, number, number, ('n' | 's' | 'e' | 'w')[]][] = [
    [-34, 40, 10, 8, ['n', 'e']],
    [-12, 46, 8, 8, ['n', 'w']],
    [12, 46, 8, 8, ['n', 'e']],
    [34, 40, 10, 8, ['n', 'w']],
    [0, 30, 6, 6, ['e', 'w']],
  ];
  for (const [x, z, w, d, doors] of houses) house(b, x, z, w, d, doors);
  // Low walls and crates in the streets.
  const bits: [number, number, number, number, number][] = [
    [-22, 32, 4, 1, 0],
    [22, 32, 4, 1, 0],
    [-46, 30, 1, 1, 6],
    [46, 30, 1, 1, 6],
    [-24, 52, 2, 1, 2],
    [24, 52, 2, 1, 2],
  ];
  for (const [x, z, w, h, d] of bits) b.push({ p: [x, h / 2, z], s: [w, h, d], c: w <= 2 && d <= 2 ? 'crate' : 'sand' });
}

function house(b: BlockSpec[], x: number, z: number, w: number, d: number, doors: ('n' | 's' | 'e' | 'w')[]): void {
  const h = 3.5;
  const t = 0.4;
  const door = 2.2;
  const wall = (cx: number, cz: number, len: number, alongX: boolean, open: boolean) => {
    if (!open) {
      b.push({ p: [cx, h / 2, cz], s: alongX ? [len, h, t] : [t, h, len], c: 'wall' });
      return;
    }
    const seg = (len - door) / 2;
    for (const s of [-1, 1]) {
      const off = s * (door / 2 + seg / 2);
      b.push({ p: [alongX ? cx + off : cx, h / 2, alongX ? cz : cz + off], s: alongX ? [seg, h, t] : [t, h, seg], c: 'wall' });
    }
    b.push({ p: [cx, h - 0.5, cz], s: alongX ? [door, 1, t] : [t, 1, door], c: 'wall' });
  };
  wall(x, z - d / 2, w, true, doors.includes('n'));
  wall(x, z + d / 2, w, true, doors.includes('s'));
  wall(x - w / 2, z, d, false, doors.includes('w'));
  wall(x + w / 2, z, d, false, doors.includes('e'));
  b.push({ p: [x, h + 0.1, z], s: [w + 0.4, 0.2, d + 0.4], c: 'roof' });
}

/** The northern field: open ground with rocks and a broken wall, room to drive. */
function field(b: BlockSpec[]): void {
  const rocks: [number, number, number, number, number, number][] = [
    [-30, -30, 4, 2, 3, 15],
    [30, -30, 4, 2, 3, -15],
    [-12, -40, 3, 1.4, 3, 40],
    [12, -40, 3, 1.4, 3, -40],
    [-44, -46, 5, 2.5, 4, 10],
    [44, -46, 5, 2.5, 4, -10],
    [0, -50, 6, 1.2, 2, 0],
  ];
  for (const [x, z, w, h, d, yaw] of rocks) b.push({ p: [x, h / 2, z], s: [w, h, d], r: [0, yaw, 0], c: 'dark' });
  // Broken wall across the middle of the field, with gaps.
  for (const x of [-20, -6, 8, 22]) b.push({ p: [x, 1.4, -24], s: [8, 2.8, 0.6], c: 'wall' });
}

export const BATTLEFIELD: LevelSpec = {
  name: 'Battlefield',
  blocks: blocks(),
  building: true,
  markers: {
    // Team starts (both teams drop in by parachute around these).
    team_a: { p: [-68, 0, 0], yaw: -90 },
    team_b: { p: [68, 0, 0], yaw: 90 },
    spawn_1: { p: [-68, 0.05, -2], yaw: -90 },
    spawn_2: { p: [-68, 0.05, 2], yaw: -90 },
    spawn_3: { p: [-66, 0.05, -2], yaw: -90 },
    spawn_4: { p: [-66, 0.05, 2], yaw: -90 },
    // Each base: a jeep and a tank parked outside, a mounted MG and a rocket launcher on the flanks.
    jeep_a: { p: [-55, 0.05, 13], yaw: -90 },
    tank_a: { p: [-55, 0.05, -13], yaw: -90 },
    mg_a: { p: [-60, 0, 24], yaw: -90 },
    at_a: { p: [-60, 0, -24], yaw: -90 },
    jeep_b: { p: [55, 0.05, -13], yaw: 90 },
    tank_b: { p: [55, 0.05, 13], yaw: 90 },
    mg_b: { p: [60, 0, -24], yaw: 90 },
    at_b: { p: [60, 0, 24], yaw: 90 },
    // The hill's guns cover the field (north) and the village (south).
    mg_hilln: { p: [0, 3, -4.6], yaw: 0 },
    mg_hills: { p: [0, 3, 4.6], yaw: 180 },
  },
  volumes: {},
  ammoCrates: [
    [-73, 0, -10],
    [-73, 0, 10],
    [73, 0, -10],
    [73, 0, 10],
    [0, 0, 34],
    [0, 0, -34],
  ],
  bounds: [-80, -60, 80, 60],
  sky: 0xa9c4d8,
  drawDistance: 170,
};
