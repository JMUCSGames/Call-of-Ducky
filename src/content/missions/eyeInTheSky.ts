import {
  alertTag,
  allOf,
  anyOf,
  custom,
  every,
  everyoneIn,
  heldFor,
  holdDevice,
  riflemen,
  roleIn,
  say,
  scaled,
  spawnEnemies,
  tagDead,
} from '../../game/mission/dsl';
import type { MissionDef, ObjectiveDef, SpawnSpec } from '../../game/mission/types';
import type { BlockSpec, LevelSpec, V3 } from '../../world/levelSpec';

/**
 * Drone relay at the south end, a narrow mined canyon through a ridge, then a
 * village with the forward relay site and the helipad to the north.
 */
function blocks(): BlockSpec[] {
  const b: BlockSpec[] = [];
  b.push({ p: [0, -0.5, -8], s: [80, 1, 112], c: 'sand' });
  b.push({ p: [0, 2, -64], s: [80, 4, 1], c: 'wall' });
  b.push({ p: [0, 2, 48], s: [80, 4, 1], c: 'wall' });
  b.push({ p: [-40, 2, -8], s: [1, 4, 112], c: 'wall' });
  b.push({ p: [40, 2, -8], s: [1, 4, 112], c: 'wall' });
  // The ridge, with an 8 m canyon through the middle (z 24 → -6).
  b.push({ p: [-22, 3.5, 9], s: [36, 7, 30], c: 'dark' });
  b.push({ p: [22, 3.5, 9], s: [36, 7, 30], c: 'dark' });
  b.push({ p: [-2.6, 0.6, 16], s: [1.2, 1.2, 1.2], c: 'concrete' });
  b.push({ p: [2.7, 0.6, 6], s: [1.2, 1.2, 1.2], c: 'concrete' });
  // Relay A: sandbags round a mast, open to the north.
  b.push({ p: [-3, 0.5, 36], s: [0.6, 1, 4], c: 'crate' });
  b.push({ p: [3, 0.5, 36], s: [0.6, 1, 4], c: 'crate' });
  b.push({ p: [0, 0.5, 39], s: [6.6, 1, 0.6], c: 'crate' });
  b.push({ p: [0, 1.5, 37.6], s: [0.3, 3, 0.3], c: 'accent' });
  // Cover between the relay and the canyon mouth.
  for (const [x, z, w] of [[-8, 29, 3], [7, 27, 3], [-2, 25.5, 2]] as const) b.push({ p: [x, 0.5, z], s: [w, 1, 0.6], c: 'crate' });
  // Village houses (solid) and walls.
  const houses: [number, number, number, number][] = [
    [-14, -16, 7, 6],
    [14, -14, 6, 7],
    [-18, -38, 8, 6],
    [16, -40, 7, 7],
    [0, -47, 6, 4],
    [-30, -10, 5, 5],
    [30, -50, 5, 6],
  ];
  for (const [x, z, w, d] of houses) {
    b.push({ p: [x, 1.6, z], s: [w, 3.2, d], c: 'wall' });
    b.push({ p: [x, 3.3, z], s: [w + 0.4, 0.2, d + 0.4], c: 'roof' });
  }
  const walls: [number, number, number, number, number][] = [
    [-6, -23, 4, 1, 0.5],
    [8, -24, 4, 1, 0.5],
    [0, -12, 3, 1, 0.5],
    [-26, -26, 0.5, 1, 5],
    [26, -27, 0.5, 1, 5],
    [-8, -54, 1.4, 1.8, 1.4],
    [10, -55, 1.4, 1.8, 1.4],
    [-22, -52, 3, 1, 0.5],
    [22, -20, 3, 1, 0.5],
  ];
  for (const [x, z, w, h, d] of walls) b.push({ p: [x, h / 2, z], s: [w, h, d], c: h > 1.5 ? 'concrete' : 'crate' });
  // Relay B: sandbags in the village square.
  b.push({ p: [-3, 0.5, -31], s: [0.6, 1, 4], c: 'crate' });
  b.push({ p: [3, 0.5, -31], s: [0.6, 1, 4], c: 'crate' });
  b.push({ p: [0, 1.5, -29.4], s: [0.3, 3, 0.3], c: 'accent' });
  // Helipad.
  b.push({ p: [0, 0.02, -58], s: [8, 0.04, 8], c: 'accent' });
  return b;
}

/** Mine spots in the canyon, in the order they're added (more on harder difficulties). */
const MINES: V3[] = [
  [-1.5, 0, 21],
  [2, 0, 18.5],
  [-0.5, 0, 12.5],
  [2.4, 0, 9.5],
  [-2.2, 0, 7],
  [0.8, 0, 3.5],
  [-2.5, 0, 14.5],
  [-1, 0, 0.5],
];

export const EYE_LEVEL: LevelSpec = {
  name: 'Eye in the Sky',
  blocks: blocks(),
  markers: {
    spawn_1: { p: [0, 0, 36] },
    spawn_2: { p: [-2, 0, 31] },
    spawn_3: { p: [2, 0, 31] },
    spawn_4: { p: [1.5, 0, 41] },
    start_operator: { p: [0, 0, 36] },
    start_ground: { p: [-2, 0, 31] },
    start_ground2: { p: [2, 0, 31] },
    start_guard: { p: [1.5, 0, 41] },
    cp_village_1: { p: [-1.5, 0, -30] },
    cp_village_2: { p: [-1.5, 0, -26] },
    cp_village_3: { p: [1.5, 0, -26] },
    cp_village_4: { p: [1.5, 0, -33] },
    probe_1: { p: [0, 0, -2], yaw: 180 },
    probe_2: { p: [-2, 0, -4], yaw: 180 },
    probe_3: { p: [2, 0, -4], yaw: 180 },
    village_1: { p: [-8, 0, -18], yaw: 180 },
    village_2: { p: [9, 0, -20], yaw: 180 },
    village_3: { p: [-20, 0, -28], yaw: 180 },
    village_4: { p: [18, 0, -30], yaw: 180 },
    village_5: { p: [-4, 0, -40], yaw: 180 },
    village_6: { p: [6, 0, -44], yaw: 180 },
    village_7: { p: [-26, 0, -44], yaw: 180 },
    village_8: { p: [24, 0, -46], yaw: 180 },
    counter_1: { p: [-34, 0, -58] },
    counter_2: { p: [34, 0, -58] },
    counter_3: { p: [-34, 0, -20] },
    counter_4: { p: [34, 0, -24] },
    counter_5: { p: [-14, 0, -60] },
    counter_6: { p: [14, 0, -60] },
  },
  volumes: {
    relay_a: { p: [0, 1, 36], s: [5, 2.5, 5] },
    canyon_exit: { p: [0, 1, -8], s: [10, 2.5, 4] },
    relay_b: { p: [0, 1, -31], s: [5, 2.5, 5] },
    exfil: { p: [0, 1, -58], s: [8, 2.5, 8] },
  },
  ammoCrates: [
    [-6, 0.4, 41],
    [-7, 0.4, -33],
  ],
  bounds: [-40, -64, 40, 48],
  sky: 0xb9c6cc,
};

const UPLINK_TIME = 45;

export const EYE_IN_THE_SKY: MissionDef = {
  id: 'eye-in-the-sky',
  name: 'Eye in the Sky',
  summary: 'The Operator flies a recon drone with thermal and strikes; Ground goes in on foot through a mined canyon that only the drone can see.',
  level: EYE_LEVEL,
  parTime: 420,
  roles: {
    core: [
      { id: 'operator', name: 'Operator', brief: 'Flies the drone: marks mines and enemies, calls strikes. Vulnerable at the relay.', loadout: ['smg', 'pistol', 'shotgun'] },
      { id: 'ground', name: 'Ground', brief: 'Crosses the mined canyon on the Operator’s marks.', loadout: ['rifle', 'pistol', 'sniper'] },
    ],
    extra: [
      { id: 'guard', name: 'Relay Guard', brief: 'Stays with the Operator and keeps the relay alive.', loadout: ['rifle', 'pistol', 'shotgun'] },
      { id: 'ground2', name: 'Ground 2', brief: 'Second player on foot with Ground.', loadout: ['smg', 'pistol', 'sniper'] },
    ],
  },
  objectives(): ObjectiveDef[] {
    const deployA = holdDevice(['operator'], 'relay_a', 2.5, (ctx) => ctx.sim.addDronePad('relay_a', ['operator']));
    const deployB = holdDevice(['operator'], 'relay_b', 3, (ctx) => {
      ctx.sim.clearDronePads();
      ctx.sim.addDronePad('relay_b', ['operator']);
    });
    const atRelay = heldFor(UPLINK_TIME, (ctx) => ctx.withRole('operator').some((p) => p.health.state === 'up' && ctx.inVolume(p, 'relay_b')));
    let wave = 0;
    return [
      {
        id: 'deploy',
        text: {
          operator: 'Set up the drone relay: hold {interact} at the mast',
          solo: 'Set up the drone relay: hold {interact} at the mast',
          '*': 'Cover the Operator while the relay goes up',
        },
        markers: [{ at: 'relay_a', label: 'RELAY', roles: ['operator'] }],
        prompt: (ctx, p) => deployA.prompt(ctx, p, 'Hold {interact} to set up the relay'),
        start: [
          custom((ctx) => {
            if (ctx.sim.mines.length > 0) return;
            const n = { recruit: 5, veteran: 7, hardmode: 8 }[ctx.sim.difficulty.id];
            for (const [x, y, z] of MINES.slice(0, n)) ctx.sim.addMine({ x, y, z });
          }),
          say('The canyon is mined. Get the drone up so you can see them.'),
        ],
        complete: deployA,
        onComplete: [say('Relay up. Operator: use the relay to fly the drone. Thermal shows mines and enemies.', 5)],
      },
      {
        id: 'canyon',
        text: {
          operator: 'Fly ahead: {fire} marks mines and enemies, {lethal} calls a strike. Talk Ground through the canyon',
          ground: 'Cross the canyon. It’s mined and only the drone sees them: walk round marked mines or shoot them',
          ground2: 'Cross the canyon with Ground. Only the drone sees the mines',
          guard: 'Guard the Operator at the relay',
          solo: 'Fly the drone to mark the mines ({interact} at the relay), then cross the canyon',
        },
        markers: [{ at: 'canyon_exit', label: 'CANYON EXIT', roles: ['ground', 'ground2'] }],
        start: [
          spawnEnemies('village', (ctx) => riflemen(ctx, 'village', scaled(ctx, 3, 8))),
          spawnEnemies('probe', (ctx): SpawnSpec[] => riflemen(ctx, 'probe', ctx.sim.players.size >= 3 ? 3 : 2)),
          alertTag('probe', 'start_operator'),
          say('Movement in the canyon, heading for the relay!', 3),
        ],
        complete: anyOf(roleIn('ground', 'canyon_exit'), roleIn('ground2', 'canyon_exit')),
      },
      {
        id: 'village',
        text: {
          operator: 'Support from the air, then come through the canyon to the village',
          guard: 'Bring the Operator through the canyon',
          '*': 'Clear the village',
        },
        complete: tagDead('village'),
        onComplete: [say('Village clear. Operator: set up the forward relay in the square.')],
      },
      {
        id: 'relay',
        checkpoint: 'cp_village',
        text: {
          operator: 'Set up the forward relay in the square: hold {interact} at the mast',
          solo: 'Set up the forward relay in the square: hold {interact} at the mast',
          '*': 'Cover the Operator at the forward relay',
        },
        markers: [{ at: 'relay_b', label: 'RELAY' }],
        prompt: (ctx, p) => deployB.prompt(ctx, p, 'Hold {interact} to set up the relay'),
        complete: deployB,
        onComplete: [say('Uplink running. They’re coming for the relay: hold it!', 4)],
      },
      {
        id: 'uplink',
        text: {
          operator: 'Stay at the relay until the uplink finishes. You can still fly the drone',
          solo: 'Stay at the relay until the uplink finishes',
          '*': 'Defend the relay until the uplink finishes',
        },
        markers: [{ at: 'relay_b', label: 'RELAY' }],
        prompt: (ctx, p) =>
          ctx.withRole('operator').includes(p) && ctx.inVolume(p, 'relay_b') && !p.drone ? { text: `Uplink ${Math.floor(atRelay.progress * 100)}%`, progress: atRelay.progress } : null,
        complete: allOf(
          every(
            15,
            custom((ctx) => {
              const n = Math.min(4, 1 + Math.ceil(ctx.sim.players.size * ctx.sim.difficulty.countMult * 0.75));
              spawnEnemies('counter', riflemen(ctx, 'counter', n, wave * 2)).run(ctx, false);
              alertTag('counter', 'relay_b').run(ctx, false);
              wave++;
            }),
          ),
          atRelay,
        ),
        onComplete: [say('Uplink complete. Get to the helicopter!')],
      },
      {
        id: 'exfil',
        text: 'Everyone to the helicopter',
        markers: [{ at: 'exfil', label: 'HELICOPTER' }],
        complete: everyoneIn('exfil'),
      },
    ];
  },
};
