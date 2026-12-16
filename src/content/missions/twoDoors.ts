import {
  freeHostages,
  hostageFreed,
  hostagesIn,
  nearHostage,
  openDoors,
  pressTogether,
  say,
  slowMo,
  spawnEnemies,
  spawnHostages,
  tagDead,
  type Station,
} from '../../game/mission/dsl';
import type { MissionDef, ObjectiveDef, SpawnSpec } from '../../game/mission/types';
import type { BlockSpec, LevelSpec } from '../../world/levelSpec';

/**
 * Walled compound. The players start at the south gate; the hostage house sits
 * at the north end (x -10..10, z -10..-26) with a door south, a door east and a
 * boarded window west.
 */
function blocks(): BlockSpec[] {
  const b: BlockSpec[] = [];
  b.push({ p: [0, -0.5, 0], s: [60, 1, 80], c: 'sand' });
  // Compound walls, with the gate gap at the south.
  b.push({ p: [0, 2, -40], s: [60, 4, 1], c: 'wall' });
  b.push({ p: [-17.5, 2, 40], s: [25, 4, 1], c: 'wall' });
  b.push({ p: [17.5, 2, 40], s: [25, 4, 1], c: 'wall' });
  b.push({ p: [-30, 2, 0], s: [1, 4, 80], c: 'wall' });
  b.push({ p: [30, 2, 0], s: [1, 4, 80], c: 'wall' });
  // House.
  const H = 3.2;
  b.push({ p: [-5.4, H / 2, -10], s: [9.2, H, 0.4], c: 'wall' });
  b.push({ p: [5.4, H / 2, -10], s: [9.2, H, 0.4], c: 'wall' });
  b.push({ p: [0, 2.8, -10], s: [1.6, 0.8, 0.4], c: 'wall' });
  b.push({ p: [0, H / 2, -26], s: [20.4, H, 0.4], c: 'wall' });
  for (const x of [-10, 10]) {
    b.push({ p: [x, H / 2, -13.6], s: [0.4, H, 7.2], c: 'wall' });
    b.push({ p: [x, H / 2, -22.4], s: [0.4, H, 7.2], c: 'wall' });
    b.push({ p: [x, 2.8, -18], s: [0.4, 0.8, 1.6], c: 'wall' });
  }
  b.push({ p: [0, H + 0.1, -18], s: [20.4, 0.2, 16.4], c: 'roof' });
  // Inside: a table and crates for the guards to hide behind.
  b.push({ p: [0, 0.45, -16], s: [3, 0.9, 1.2], c: 'crate' });
  b.push({ p: [-6.5, 0.6, -20], s: [1.2, 1.2, 1.2], c: 'crate' });
  b.push({ p: [6.5, 0.6, -14], s: [1.2, 1.2, 1.2], c: 'crate' });
  // Stack marks.
  b.push({ p: [-1.6, 0.02, -8.6], s: [1.8, 0.04, 1.8], c: 'red' });
  b.push({ p: [11.4, 0.02, -16.4], s: [1.8, 0.04, 1.8], c: 'red' });
  b.push({ p: [-11.4, 0.02, -19.6], s: [1.8, 0.04, 1.8], c: 'red' });
  // Courtyard cover.
  const cover: [number, number, number, number, number][] = [
    [-8, 24, 3, 1, 1],
    [9, 22, 1.4, 1.8, 1.4],
    [-16, 14, 1.4, 1.8, 1.4],
    [2, 12, 4, 1, 1],
    [16, 10, 3, 1, 1],
    [-6, 3, 1.4, 1.8, 1.4],
    [10, 0, 3, 1, 1],
    [-18, -4, 3, 1, 1],
    [20, -8, 1.4, 1.8, 1.4],
    [-20, -20, 1.4, 1.8, 1.4],
    [20, -24, 3, 1, 1],
    [0, -32, 4, 1, 1],
  ];
  for (const [x, z, sx, sy, sz] of cover) b.push({ p: [x, sy / 2, z], s: [sx, sy, sz], c: sy > 1.5 ? 'concrete' : 'crate' });
  // Truck at the gate (extraction).
  b.push({ p: [-8, 1.1, 33], s: [2.4, 2.2, 5], c: 'dark' });
  b.push({ p: [0, 0.02, 34], s: [10, 0.04, 6], c: 'accent' });
  return b;
}

export const TWO_DOORS_LEVEL: LevelSpec = {
  name: 'Two Doors',
  blocks: blocks(),
  markers: {
    spawn_1: { p: [-2, 0, 36] },
    spawn_2: { p: [2, 0, 36] },
    spawn_3: { p: [-2, 0, 33] },
    spawn_4: { p: [2, 0, 33] },
    // Retry from the breach checkpoint: in the courtyard, south of the house.
    cp_breach_1: { p: [-3, 0, -3] },
    cp_breach_2: { p: [3, 0, -3] },
    cp_breach_3: { p: [-3, 0, 0] },
    cp_breach_4: { p: [3, 0, 0] },
    hostage_1: { p: [-2, 0, -21.5] },
    hostage_2: { p: [2, 0, -21.5] },
    yard_1: { p: [-14, 0, 8], yaw: 180 },
    yard_2: { p: [14, 0, 4], yaw: 180 },
    yard_3: { p: [-6, 0, -2], yaw: 180 },
    yard_4: { p: [8, 0, -4], yaw: 180 },
    yard_5: { p: [-20, 0, -10], yaw: 180 },
    yard_6: { p: [20, 0, -14], yaw: 180 },
    yard_7: { p: [2, 0, 6], yaw: 180 },
    // Room guards face the doors they expect trouble from.
    room_1: { p: [-6, 0, -14], yaw: 180 },
    room_2: { p: [6.5, 0, -23], yaw: 90 },
    room_3: { p: [0, 0, -24.5], yaw: 180 },
    room_4: { p: [-7, 0, -23.5], yaw: -90 },
    counter_1: { p: [-25, 0, -34], yaw: 135 },
    counter_2: { p: [25, 0, -34], yaw: -135 },
    counter_3: { p: [-26, 0, 6], yaw: 90 },
    counter_4: { p: [26, 0, 2], yaw: -90 },
    counter_5: { p: [0, 0, -36], yaw: 180 },
  },
  volumes: {
    stack_s: { p: [-1.6, 1, -8.6], s: [2, 2.5, 2] },
    stack_e: { p: [11.4, 1, -16.4], s: [2, 2.5, 2] },
    stack_w: { p: [-11.4, 1, -19.6], s: [2, 2.5, 2] },
    house: { p: [0, 1, -18], s: [19.6, 2.5, 15.6] },
    exfil: { p: [0, 1, 34], s: [10, 2.5, 6] },
  },
  doors: {
    south: { p: [0, 1.2, -10], s: [1.6, 2.4, 0.3] },
    east: { p: [10, 1.2, -18], s: [0.3, 2.4, 1.6] },
    window: { p: [-10, 1.2, -18], s: [0.3, 2.4, 1.6] },
  },
  ammoCrates: [
    [6, 0.4, 36],
    [-12, 0.4, -6],
  ],
  bounds: [-30, -40, 30, 40],
  sky: 0xc9b99a,
};

const STATIONS: Station[] = [
  { role: 'alpha', volume: 'stack_s' },
  { role: 'bravo', volume: 'stack_e' },
  { role: 'window', volume: 'stack_w' },
];

function count(base: number, players: number, mult: number, max: number): number {
  return Math.min(max, Math.max(2, Math.round((base + players) * mult)));
}

export const TWO_DOORS: MissionDef = {
  id: 'two-doors',
  name: 'Two Doors',
  summary: 'Hostage rescue. Clear the courtyard, then breach the house through two doors at the same moment. Go early and the hostages die.',
  level: TWO_DOORS_LEVEL,
  parTime: 360,
  roles: {
    core: [
      { id: 'alpha', name: 'Alpha', brief: 'Breaches the south door.' },
      { id: 'bravo', name: 'Bravo', brief: 'Breaches the east door.' },
    ],
    extra: [
      { id: 'support', name: 'Support', brief: 'Watches the courtyard during the breach, then follows Alpha in.' },
      { id: 'window', name: 'Window', brief: 'Breaches the west window at the same moment as the doors.' },
    ],
  },
  objectives(): ObjectiveDef[] {
    // Recruit forgives a ragged breach a little more.
    const breach = pressTogether(STATIONS, 0.6);
    return [
      {
        id: 'yard',
        text: 'Clear the courtyard. Keep your fire away from the house',
        start: [
          spawnHostages(['hostage_1', 'hostage_2']),
          spawnEnemies('yard', (ctx) => {
            const n = count(2, ctx.sim.players.size, ctx.sim.difficulty.countMult, 7);
            const list: SpawnSpec[] = [];
            for (let i = 0; i < n; i++) list.push({ type: 'rifleman', at: `yard_${i + 1}` });
            if (ctx.sim.difficulty.id === 'hardmode') list[0] = { type: 'heavy', at: 'yard_1' };
            return list;
          }),
          say('Two hostages in the house. Clear the courtyard first.'),
        ],
        complete: tagDead('yard'),
      },
      {
        id: 'breach',
        checkpoint: 'cp_breach',
        text: {
          alpha: 'Stack on the SOUTH door. Breach together: {interact}',
          bravo: 'Stack on the EAST door. Breach together: {interact}',
          window: 'Stack on the WEST window. Breach together: {interact}',
          support: 'Hold the courtyard while the teams stack up',
          solo: 'Stack on a door and press {interact} to breach',
        },
        markers: [
          { at: 'stack_s', label: 'SOUTH DOOR', roles: ['alpha'] },
          { at: 'stack_e', label: 'EAST DOOR', roles: ['bravo'] },
          { at: 'stack_w', label: 'WINDOW', roles: ['window'] },
        ],
        prompt: (ctx, p) => (breach.atStation(ctx, p.slot) ? 'Press {interact} together to breach' : null),
        complete: breach,
        failIf: (ctx) => {
          if (!breach.early(ctx)) return null;
          if (ctx.sim.difficulty.id === 'recruit') {
            breach.reset();
            ctx.sim.emit({ type: 'message', text: 'Not together! The guards heard something. Reset and go on the same count.', seconds: 3.5 });
            return null;
          }
          return 'The breach wasn’t together. The guards executed the hostages.';
        },
        onComplete: [
          openDoors('south', 'east', 'window'),
          slowMo(3, 0.3),
          spawnEnemies('room', (ctx) =>
            ['room_1', 'room_2', 'room_3', 'room_4']
              .slice(0, ctx.sim.players.size >= 3 ? 4 : 3)
              .map((at) => ({ type: 'rifleman' as const, at, anchored: true })),
          ),
          say('Breach! Breach! Watch the hostages!', 2.5),
        ],
      },
      {
        id: 'room',
        text: 'Drop the guards. Don’t hit the hostages',
        complete: tagDead('room'),
      },
      {
        id: 'free',
        text: 'Free the hostages: {interact} next to them',
        markers: [{ at: (ctx) => ctx.sim.hostages.find((h) => h.alive)?.chest ?? null, label: 'HOSTAGES' }],
        prompt: (ctx, p) => (nearHostage(ctx, p.slot) ? 'Press {interact} to free the hostages' : null),
        complete: hostageFreed(),
        onComplete: [freeHostages(), say('Hostages free. They’ll follow the nearest of you.')],
      },
      {
        id: 'exfil',
        text: 'Get the hostages to the truck at the gate',
        markers: [{ at: 'exfil', label: 'TRUCK' }],
        start: [
          spawnEnemies('counter', (ctx) => {
            const n = count(1, ctx.sim.players.size, ctx.sim.difficulty.countMult, 5);
            const list: SpawnSpec[] = [];
            for (let i = 0; i < n; i++) list.push({ type: 'rifleman', at: `counter_${i + 1}` });
            if (ctx.sim.players.size >= 3) list[n - 1] = { type: 'heavy', at: `counter_${n}` };
            return list;
          }),
          say('Enemy reinforcements coming over the walls!', 3),
        ],
        complete: hostagesIn('exfil'),
      },
    ];
  },
  failIf: (ctx) => (ctx.sim.hostages.some((h) => !h.alive) ? 'A hostage was killed.' : null),
};
