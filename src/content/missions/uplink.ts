import { aliveTagged, alertTag, allOf, custom, every, everyoneIn, riflemen, say, spawnEnemies } from '../../game/mission/dsl';
import type { Action, Condition, MissionCtx, MissionDef, ObjectiveDef } from '../../game/mission/types';
import type { BlockSpec, LevelSpec, V3 } from '../../world/levelSpec';

/**
 * A container yard with a terminal booth in each corner. Booths are open to
 * the south; enemies come over the walls from every side.
 */
const TERMINALS: Record<string, V3> = {
  t1: [-25, 0, 22],
  t2: [25, 0, -25],
  t3a: [-25, 0, -25],
  t3b: [25, 0, 22],
};

function blocks(): BlockSpec[] {
  const b: BlockSpec[] = [];
  b.push({ p: [0, -0.5, 0], s: [84, 1, 84], c: 'concrete' });
  b.push({ p: [0, 2, -42], s: [84, 4, 1], c: 'wall' });
  b.push({ p: [-21, 2, 42], s: [42 - 6, 4, 1], c: 'wall' });
  b.push({ p: [21, 2, 42], s: [42 - 6, 4, 1], c: 'wall' });
  b.push({ p: [-42, 2, 0], s: [1, 4, 84], c: 'wall' });
  b.push({ p: [42, 2, 0], s: [1, 4, 84], c: 'wall' });
  for (const [x, , z] of Object.values(TERMINALS)) {
    b.push({ p: [x, 1.5, z - 2], s: [5, 3, 0.4], c: 'wall' });
    b.push({ p: [x - 2.5, 1.5, z - 0.4], s: [0.4, 3, 3.6], c: 'wall' });
    b.push({ p: [x + 2.5, 1.5, z - 0.4], s: [0.4, 3, 3.6], c: 'wall' });
    b.push({ p: [x, 0.6, z - 1.5], s: [1.8, 1.2, 0.6], c: 'accent' });
    b.push({ p: [x, 3.1, z - 0.4], s: [5.4, 0.2, 4], c: 'roof' });
  }
  // Containers and crates.
  const containers: [number, number, number, number][] = [
    [-12, 30, 6, 0],
    [12, 30, 6, 0],
    [-30, 5, 6, 90],
    [30, 5, 6, 90],
    [0, 12, 6, 0],
    [-10, -8, 6, 90],
    [10, -10, 6, 90],
    [0, -28, 6, 0],
    [-30, -10, 6, 0],
    [30, -12, 6, 0],
  ];
  for (const [x, z, l, ry] of containers) b.push({ p: [x, 1.3, z], s: [l, 2.6, 2.5], r: [0, ry, 0], c: (x + z) % 3 === 0 ? 'red' : 'dark' });
  const crates: [number, number, number][] = [
    [-20, 14, 1.2],
    [-16, 26, 1.2],
    [18, -18, 1.2],
    [20, -32, 1.2],
    [-20, -18, 1.2],
    [-18, -32, 1.2],
    [18, 14, 1.2],
    [16, 28, 1.2],
    [-5, 22, 1.2],
    [6, 0, 1.2],
    [-4, -18, 1.2],
  ];
  for (const [x, z, s] of crates) b.push({ p: [x, s / 2, z], s: [s, s, s], c: 'crate' });
  // Truck at the gate.
  b.push({ p: [-9, 1.1, 36], s: [2.4, 2.2, 5], c: 'dark' });
  b.push({ p: [0, 0.02, 37], s: [10, 0.04, 6], c: 'accent' });
  return b;
}

const waveMarkers: Record<string, { p: V3; yaw?: number }> = {
  wave_1: { p: [-38, 0, 38] },
  wave_2: { p: [38, 0, -38] },
  wave_3: { p: [-38, 0, -38] },
  wave_4: { p: [38, 0, 38] },
  wave_5: { p: [0, 0, -38] },
  wave_6: { p: [-38, 0, 0] },
  wave_7: { p: [38, 0, 0] },
  wave_8: { p: [20, 0, 38] },
};

export const UPLINK_LEVEL: LevelSpec = {
  name: 'Uplink',
  blocks: blocks(),
  markers: {
    spawn_1: { p: [-2, 0, 30] },
    spawn_2: { p: [2, 0, 30] },
    spawn_3: { p: [-2, 0, 27] },
    spawn_4: { p: [2, 0, 27] },
    cp_t2_1: { p: [18, 0, -14] },
    cp_t2_2: { p: [22, 0, -14] },
    cp_t2_3: { p: [18, 0, -10] },
    cp_t2_4: { p: [26, 0, -16] },
    ...waveMarkers,
  },
  volumes: Object.fromEntries(Object.entries(TERMINALS).map(([id, [x, , z]]) => [id, { p: [x, 1, z + 0.2] as V3, s: [4, 2.5, 2.6] as V3 }])) as LevelSpec['volumes'],
  ammoCrates: [
    [6, 0.4, 34],
    [0, 0.4, -6],
  ],
  bounds: [-42, -42, 42, 42],
  sky: 0xaab4bd,
};
UPLINK_LEVEL.volumes.exfil = { p: [0, 1, 37], s: [10, 2.5, 6] };

const HACK_TUNING = {
  recruit: { needed: 8, period: 1.0 },
  veteran: { needed: 10, period: 0.85 },
  hardmode: { needed: 12, period: 0.72 },
} as const;

/** Terminal done? */
function hacked(id: string): Condition {
  return (ctx) => !!ctx.sim.terminals.get(id)?.done;
}

/** A squad comes over the wall every so often while the upload runs (capped). */
function waves(near: string): Condition {
  let n = 0;
  const act: Action = custom((ctx: MissionCtx) => {
    const cap = 3 + ctx.sim.players.size;
    if (aliveTagged(ctx, 'wave') >= cap) return;
    const count = Math.min(cap - aliveTagged(ctx, 'wave'), 1 + Math.ceil(ctx.sim.players.size * ctx.sim.difficulty.countMult * 0.6));
    spawnEnemies('wave', riflemen(ctx, 'wave', count, n * 3)).run(ctx, false);
    alertTag('wave', near).run(ctx, false);
    n++;
  });
  return every(16, act);
}

const hasRole = (ctx: MissionCtx, role: string) => [...ctx.run.roles.values()].some((r) => r.includes(role));

export const UPLINK: MissionDef = {
  id: 'uplink',
  name: 'Uplink',
  summary: 'Hack and hold: the Hacker can’t shoot while uploading (hit the buttons on the beat), the Guard holds off the waves. Swap at every terminal.',
  level: UPLINK_LEVEL,
  parTime: 420,
  roles: {
    core: [
      { id: 'alpha', name: 'Alpha', brief: 'Hacks terminals 1 and 3. Guards terminal 2.', loadout: ['smg', 'pistol', 'shotgun'] },
      { id: 'bravo', name: 'Bravo', brief: 'Guards terminals 1 and 3. Hacks terminal 2.', loadout: ['rifle', 'pistol', 'shotgun'] },
    ],
    extra: [
      { id: 'charlie', name: 'Charlie', brief: 'Guards, then hacks the second terminal of the last pair at the same time as Alpha.', loadout: ['rifle', 'pistol', 'sniper'] },
      { id: 'delta', name: 'Delta', brief: 'Guards whoever is hacking.', loadout: ['smg', 'pistol', 'sniper'] },
    ],
  },
  objectives(): ObjectiveDef[] {
    const hackText = (n: string) => `Hack terminal ${n}: {interact} at the console, then press the button shown on the beat. You can’t shoot ({ads} to stop)`;
    return [
      {
        id: 't1',
        text: { alpha: hackText('1'), solo: hackText('1'), '*': 'Guard Alpha at terminal 1: they can’t fight back while hacking' },
        markers: [{ at: 't1', label: 'TERMINAL 1' }],
        start: [
          custom((ctx) => {
            if (ctx.sim.terminals.size > 0) return;
            const { needed, period } = HACK_TUNING[ctx.sim.difficulty.id];
            ctx.sim.addTerminal('t1', 't1', ['alpha'], needed, period);
            ctx.sim.addTerminal('t2', 't2', ['bravo'], needed, period);
            ctx.sim.addTerminal('t3a', 't3a', ['alpha'], needed, period);
            ctx.sim.addTerminal('t3b', 't3b', ['charlie'], needed, period);
          }),
          say('Four terminals. Whoever hacks can’t shoot: the rest of you keep them alive.', 4),
        ],
        complete: allOf(waves('t1'), hacked('t1')),
        onComplete: [say('Terminal 1 done. Swap: Bravo hacks the next one, Alpha guards.', 4)],
      },
      {
        id: 't2',
        checkpoint: 'cp_t2',
        text: { bravo: hackText('2'), solo: hackText('2'), '*': 'Guard Bravo at terminal 2' },
        markers: [{ at: 't2', label: 'TERMINAL 2' }],
        complete: allOf(waves('t2'), hacked('t2')),
        onComplete: [say('Terminal 2 done. Last one: Alpha hacks.', 3.5)],
      },
      {
        id: 't3',
        text: {
          alpha: hackText('3'),
          charlie: 'Hack the second terminal 3 at the same time as Alpha. You can’t shoot ({ads} to stop)',
          solo: hackText('3'),
          '*': 'Guard the hackers at terminal 3',
        },
        markers: [
          { at: 't3a', label: 'TERMINAL 3' },
          { at: 't3b', label: 'TERMINAL 3B', roles: ['charlie', 'delta', 'bravo'] },
        ],
        start: [
          custom((ctx, resume) => {
            if (!resume && hasRole(ctx, 'charlie')) ctx.sim.emit({ type: 'message', text: 'Two terminals at once: Alpha and Charlie hack, everyone else splits up to guard.', seconds: 4.5 });
          }),
        ],
        complete: allOf(waves('t3a'), hacked('t3a'), (ctx) => !hasRole(ctx, 'charlie') || hacked('t3b')(ctx)),
        onComplete: [say('Upload complete. Get to the truck!')],
      },
      {
        id: 'exfil',
        text: 'Everyone to the truck at the gate',
        markers: [{ at: 'exfil', label: 'TRUCK' }],
        complete: everyoneIn('exfil'),
      },
    ];
  },
};
