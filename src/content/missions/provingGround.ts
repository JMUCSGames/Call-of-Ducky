import { after, allOf, downRole, everyoneIn, openDoors, pressTogether, revived, say, slowMo, spawnEnemies, spawnTargets, tagDead, targetsDown } from '../../game/mission/dsl';
import type { MissionDef, ObjectiveDef, SpawnSpec } from '../../game/mission/types';
import type { BlockSpec, LevelSpec } from '../../world/levelSpec';

/**
 * Tutorial course, north is forward: start pad → firing line (shoot, then
 * ping-to-unshield) → revive drill → two-person breach into the house →
 * live fire in the yard beyond → extraction.
 */
function blocks(): BlockSpec[] {
  const b: BlockSpec[] = [];
  b.push({ p: [0, -0.5, -2], s: [40, 1, 96], c: 'floor' });
  // Perimeter.
  b.push({ p: [0, 2, 46], s: [40, 4, 1], c: 'wall' });
  b.push({ p: [0, 2, -50], s: [40, 4, 1], c: 'wall' });
  b.push({ p: [-20, 2, -2], s: [1, 4, 96], c: 'wall' });
  b.push({ p: [20, 2, -2], s: [1, 4, 96], c: 'wall' });
  // Start pad markings.
  b.push({ p: [0, 0.02, 39], s: [12, 0.04, 8], c: 'concrete' });
  // Firing line: low wall with a gap in the middle.
  b.push({ p: [-5.5, 0.5, 26.5], s: [9, 1, 0.5], c: 'concrete' });
  b.push({ p: [5.5, 0.5, 26.5], s: [9, 1, 0.5], c: 'concrete' });
  b.push({ p: [0, 0.02, 28.5], s: [20, 0.04, 3], c: 'accent' });
  // Lane dividers down range.
  for (const x of [-12, 12]) b.push({ p: [x, 0.6, 14], s: [0.4, 1.2, 20], c: 'wall' });
  // Backstop behind the targets.
  b.push({ p: [-6, 1.5, 3], s: [10, 3, 0.6], c: 'wall' });
  b.push({ p: [6, 1.5, 3], s: [10, 3, 0.6], c: 'wall' });
  // The breach house (x -7..7, z -12..-24), door in the south wall, open doorway north.
  b.push({ p: [-3.9, 1.5, -12], s: [6.2, 3, 0.4], c: 'wall' });
  b.push({ p: [3.9, 1.5, -12], s: [6.2, 3, 0.4], c: 'wall' });
  b.push({ p: [0, 2.7, -12], s: [1.6, 0.6, 0.4], c: 'wall' });
  b.push({ p: [-4, 1.5, -24], s: [6, 3, 0.4], c: 'wall' });
  b.push({ p: [4, 1.5, -24], s: [6, 3, 0.4], c: 'wall' });
  b.push({ p: [-7, 1.5, -18], s: [0.4, 3, 12.4], c: 'wall' });
  b.push({ p: [7, 1.5, -18], s: [0.4, 3, 12.4], c: 'wall' });
  b.push({ p: [-3, 0.45, -18], s: [2.4, 0.9, 1], c: 'crate' });
  // Stack marks either side of the door.
  b.push({ p: [-1.7, 0.02, -10.8], s: [1.6, 0.04, 1.6], c: 'red' });
  b.push({ p: [1.7, 0.02, -10.8], s: [1.6, 0.04, 1.6], c: 'red' });
  // Live-fire yard: cover at crouch and standing heights.
  const cover: [number, number, number, number, number][] = [
    [-9, -30, 3, 1, 1],
    [8, -31, 1.4, 1.8, 1.4],
    [-2, -34, 4, 1, 1],
    [12, -37, 3, 1, 1],
    [-13, -38, 1.4, 1.8, 1.4],
    [4, -40, 1.4, 1.8, 1.4],
    [-6, -42, 3, 1, 1],
    [10, -44, 1.4, 1.8, 1.4],
  ];
  for (const [x, z, sx, sy, sz] of cover) b.push({ p: [x, sy / 2, z], s: [sx, sy, sz], c: sy > 1.5 ? 'concrete' : 'crate' });
  b.push({ p: [0, 0.02, -47], s: [12, 0.04, 4], c: 'accent' });
  return b;
}

export const PROVING_GROUND_LEVEL: LevelSpec = {
  name: 'Proving Ground',
  blocks: blocks(),
  markers: {
    spawn_1: { p: [-3, 0, 40] },
    spawn_2: { p: [3, 0, 40] },
    spawn_3: { p: [-3, 0, 37] },
    spawn_4: { p: [3, 0, 37] },
    // Retry from the live-fire checkpoint: inside the house.
    cp_live_1: { p: [-1, 0, -21] },
    cp_live_2: { p: [1, 0, -21] },
    cp_live_3: { p: [-1, 0, -18.5] },
    cp_live_4: { p: [1, 0, -18.5] },
    t1_1: { p: [-6, 0, 12] },
    t1_2: { p: [-2, 0, 9] },
    t1_3: { p: [2, 0, 14] },
    t1_4: { p: [6, 0, 9] },
    t1_5: { p: [-9, 0, 16] },
    t1_6: { p: [9, 0, 15] },
    t2_1: { p: [-5, 0, 18] },
    t2_2: { p: [0, 0, 21] },
    t2_3: { p: [5, 0, 17] },
    t3_1: { p: [-4.5, 0, -14.5] },
    t3_2: { p: [4.5, 0, -17] },
    t3_3: { p: [-4, 0, -22] },
    t3_4: { p: [3, 0, -21.5] },
    e_1: { p: [-10, 0, -44], yaw: 180 },
    e_2: { p: [-3, 0, -46], yaw: 180 },
    e_3: { p: [4, 0, -45], yaw: 180 },
    e_4: { p: [12, 0, -41], yaw: 180 },
    e_5: { p: [0, 0, -40], yaw: 180 },
    e_6: { p: [-14, 0, -34], yaw: 180 },
  },
  volumes: {
    firing_line: { p: [0, 1, 28.5], s: [20, 2.5, 3] },
    stack_l: { p: [-1.7, 1, -10.8], s: [1.8, 2.5, 1.8] },
    stack_r: { p: [1.7, 1, -10.8], s: [1.8, 2.5, 1.8] },
    house: { p: [0, 1, -18], s: [13.6, 2.5, 11.6] },
    exfil: { p: [0, 1, -47], s: [12, 2.5, 4] },
  },
  doors: { house: { p: [0, 1.2, -12], s: [1.6, 2.4, 0.3] } },
  ammoCrates: [
    [6, 0.4, 42],
    [5.5, 0.4, -22.5],
  ],
  bounds: [-20, -50, 20, 46],
};

const liveFire = (players: number, countMult: number): SpawnSpec[] => {
  const n = Math.max(2, Math.round((2 + players) * countMult));
  const at = ['e_1', 'e_2', 'e_3', 'e_4', 'e_5', 'e_6'];
  const list: SpawnSpec[] = at.slice(0, Math.min(n, at.length)).map((m) => ({ type: 'rifleman', at: m }));
  if (players >= 3) list[list.length - 1] = { type: 'heavy', at: list[list.length - 1]!.at };
  return list;
};

export const PROVING_GROUND: MissionDef = {
  id: 'proving-ground',
  name: 'Proving Ground',
  summary: 'Training course: shooting, pings, revives and a two-person breach, then a live-fire yard.',
  level: PROVING_GROUND_LEVEL,
  parTime: 300,
  roles: {
    core: [
      { id: 'pointman', name: 'Pointman', brief: 'Left side of the breach. Gets knocked down in the revive drill.' },
      { id: 'support', name: 'Support', brief: 'Right side of the breach. Revives the Pointman.' },
    ],
    extra: [
      { id: 'rifleman', name: 'Rifleman', brief: 'Covers the breach team and helps with every drill.' },
      { id: 'marksman', name: 'Marksman', brief: 'Covers the breach team and helps with every drill.' },
    ],
  },
  objectives(): ObjectiveDef[] {
    const breach = pressTogether(
      [
        { role: 'pointman', volume: 'stack_l' },
        { role: 'support', volume: 'stack_r' },
      ],
      0.6,
    );
    return [
      {
        id: 'move',
        text: 'Move up to the firing line',
        markers: [{ at: 'firing_line', label: 'FIRING LINE' }],
        start: [say('Proving Ground. Move up to the firing line.')],
        complete: everyoneIn('firing_line'),
      },
      {
        id: 'shoot',
        text: 'Shoot the targets: {fire} to fire, {ads} to aim',
        start: [spawnTargets('t1', ['t1_1', 't1_2', 't1_3', 't1_4', 't1_5', 't1_6'])],
        complete: targetsDown('t1'),
      },
      {
        id: 'ping',
        text: 'Shielded targets: {ping} to ping one, then anyone can shoot it',
        start: [spawnTargets('t2', ['t2_1', 't2_2', 't2_3'], { heavy: true, shielded: true }), say('Shielded targets. Ping them so your team can hit them.')],
        complete: targetsDown('t2'),
      },
      {
        id: 'revive',
        minPlayers: 2,
        text: { pointman: "You're down. Wait for a teammate to revive you", '*': 'Revive the Pointman: hold {interact} next to them' },
        markers: [{ at: (ctx) => ctx.withRole('pointman')[0]?.motor.state.pos ?? null, label: 'REVIVE', roles: ['support', 'rifleman', 'marksman'] }],
        start: [downRole('pointman'), say('Revive drill. Pick your teammate up.')],
        complete: allOf(after(0.5), revived()),
      },
      {
        id: 'breach',
        text: {
          pointman: 'Stack left of the house door, then press {interact} together with Support',
          support: 'Stack right of the house door, then press {interact} together with the Pointman',
          '*': 'Cover the breach team at the house door',
          solo: 'Stand at either side of the house door and press {interact} to breach',
        },
        markers: [
          { at: 'stack_l', label: 'STACK', roles: ['pointman'] },
          { at: 'stack_r', label: 'STACK', roles: ['support'] },
          { at: 'house', label: 'HOUSE', roles: ['rifleman', 'marksman'] },
        ],
        prompt: (ctx, p) => (breach.atStation(ctx, p.slot) ? 'Press {interact} together to breach' : null),
        start: [spawnTargets('t3', ['t3_1', 't3_2', 't3_3', 't3_4']), say('Breach drill: both sides go at the same moment.')],
        complete: breach,
        failIf: (ctx) => {
          if (breach.early(ctx)) {
            breach.reset();
            ctx.sim.emit({ type: 'message', text: 'Not together! Reset and go on the same count.', seconds: 3 });
          }
          return null;
        },
        onComplete: [openDoors('house'), slowMo(2.5, 0.35), say('Breach! Clear the room.', 2)],
      },
      {
        id: 'room',
        text: 'Clear the room',
        complete: targetsDown('t3'),
        onComplete: [say('Room clear. Live fire next.')],
      },
      {
        id: 'live',
        checkpoint: 'cp_live',
        text: 'Live fire: clear the yard north of the house',
        start: [spawnEnemies('live', (ctx) => liveFire(ctx.sim.players.size, ctx.sim.difficulty.countMult))],
        complete: tagDead('live'),
      },
      {
        id: 'exfil',
        text: 'Everyone to the extraction point',
        markers: [{ at: 'exfil', label: 'EXFIL' }],
        complete: everyoneIn('exfil'),
      },
    ];
  },
};
