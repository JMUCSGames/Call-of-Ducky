import { alertTag, allOf, custom, everyoneIn, riflemen, roleIn, rolesIn, say, scaled, spawnEnemies, tagDead } from '../../game/mission/dsl';
import type { Condition, MissionCtx, MissionDef, ObjectiveDef, SpawnSpec } from '../../game/mission/types';
import type { Loadout } from '../../content/weapons';
import type { BlockSpec, LevelSpec } from '../../world/levelSpec';

/**
 * A sniper perch (a 7 m tower) at the south end, open ground, and a walled
 * compound 140–170 m north where the targets mill about among their guards.
 * The boat for the exfil is on the river to the east.
 */
function blocks(): BlockSpec[] {
  const b: BlockSpec[] = [];
  b.push({ p: [15, -0.5, -15], s: [150, 1, 212], c: 'sand' });
  b.push({ p: [15, 2, -121], s: [150, 4, 1], c: 'wall' });
  b.push({ p: [15, 2, 91], s: [150, 4, 1], c: 'wall' });
  b.push({ p: [-60.5, 2, -15], s: [1, 4, 212], c: 'wall' });
  b.push({ p: [90.5, 2, -15], s: [1, 4, 212], c: 'wall' });
  // The perch: a tower with a parapet, reached by stairs from the south.
  const top = 7;
  b.push({ p: [0, top / 2, 72], s: [8, top, 6], c: 'concrete' });
  b.push({ p: [0, top + 0.5, 69.2], s: [8, 1, 0.4], c: 'wall' });
  b.push({ p: [-3.8, top + 0.5, 72], s: [0.4, 1, 6], c: 'wall' });
  const steps = top / 0.25;
  for (let i = 0; i < steps; i++) {
    const h = (i + 1) * 0.25;
    b.push({ p: [2.5, h / 2, 75 + (steps - 1 - i) * 0.45 + 0.225], s: [3, h, 0.45], c: 'concrete' });
  }
  // Open ground: boulders and a few walls to move between.
  const rocks: [number, number, number, number][] = [
    [-20, 40, 4, 2.5],
    [18, 30, 3, 2],
    [-8, 10, 5, 2],
    [30, 0, 4, 2.5],
    [-30, -20, 5, 3],
    [10, -30, 3, 2],
    [45, 40, 4, 2.5],
    [55, 20, 3, 2],
    [62, 48, 3, 1.6],
    [38, 62, 4, 1.8],
    [50, -10, 4, 2.5],
  ];
  for (const [x, z, w, h] of rocks) b.push({ p: [x, h / 2, z], s: [w, h, w * 0.8], c: 'dark' });
  // The compound: low walls you can see over from the perch, two buildings, a north gate.
  b.push({ p: [-15, 0.6, -60], s: [20, 1.2, 0.5], c: 'wall' });
  b.push({ p: [15, 0.6, -60], s: [20, 1.2, 0.5], c: 'wall' });
  b.push({ p: [-25, 0.6, -80], s: [0.5, 1.2, 40], c: 'wall' });
  b.push({ p: [25, 0.6, -80], s: [0.5, 1.2, 40], c: 'wall' });
  b.push({ p: [-15, 0.6, -100], s: [20, 1.2, 0.5], c: 'wall' });
  b.push({ p: [15, 0.6, -100], s: [20, 1.2, 0.5], c: 'wall' });
  b.push({ p: [-14, 1.6, -84], s: [8, 3.2, 6], c: 'wall' });
  b.push({ p: [14, 1.6, -90], s: [8, 3.2, 7], c: 'wall' });
  b.push({ p: [-14, 3.3, -84], s: [8.4, 0.2, 6.4], c: 'roof' });
  b.push({ p: [14, 3.3, -90], s: [8.4, 0.2, 7.4], c: 'roof' });
  b.push({ p: [3, 0.5, -76], s: [3, 1, 1.2], c: 'crate' });
  b.push({ p: [-4, 0.5, -92], s: [2, 1, 1.2], c: 'crate' });
  // The boat landing.
  b.push({ p: [75, 0.02, 60], s: [10, 0.04, 10], c: 'accent' });
  b.push({ p: [82, 0.6, 60], s: [2, 1.2, 6], c: 'red' });
  return b;
}

export const LONG_SHOT_LEVEL: LevelSpec = {
  name: 'Long Shot',
  blocks: blocks(),
  markers: {
    spawn_1: { p: [1.5, 0, 87], yaw: 180 },
    spawn_2: { p: [3.5, 0, 87], yaw: 180 },
    spawn_3: { p: [-2, 0, 86] },
    spawn_4: { p: [5, 0, 85], yaw: 180 },
    start_sniper: { p: [1.5, 0, 87], yaw: 180 },
    start_spotter: { p: [3.5, 0, 87], yaw: 180 },
    start_sniper2: { p: [5, 0, 85], yaw: 180 },
    start_security: { p: [-2, 0, 86], yaw: 180 },
    cp_run_1: { p: [-1.5, 7, 72] },
    cp_run_2: { p: [1.5, 7, 72] },
    cp_run_3: { p: [-2, 0, 86] },
    cp_run_4: { p: [0, 7, 73.5] },
    perch_base: { p: [0, 0, 88] },
    hvt_1: { p: [-6, 0, -70], yaw: 180 },
    hvt_2: { p: [9, 0, -78], yaw: 90 },
    hvt_3: { p: [-3, 0, -94], yaw: 0 },
    guard_1: { p: [-18, 0, -66], yaw: 180 },
    guard_2: { p: [18, 0, -68], yaw: 180 },
    guard_3: { p: [0, 0, -63], yaw: 180 },
    guard_4: { p: [-20, 0, -92], yaw: 0 },
    guard_5: { p: [5, 0, -86], yaw: 0 },
    guard_6: { p: [20, 0, -80], yaw: -90 },
    guard_7: { p: [-8, 0, -80], yaw: 90 },
    escape: { p: [0, 0, -112] },
    flank_1: { p: [-52, 0, 50], yaw: 90 },
    flank_2: { p: [52, 0, 80], yaw: -90 },
    flank_3: { p: [-50, 0, 82], yaw: 90 },
    hunter_1: { p: [40, 0, -45] },
    hunter_2: { p: [55, 0, -35] },
    hunter_3: { p: [30, 0, -50] },
    hunter_4: { p: [65, 0, -25] },
    hunter_5: { p: [45, 0, -60] },
    lz: { p: [75, 0, 60] },
  },
  volumes: {
    perch: { p: [0, 8, 72], s: [8, 2.5, 6] },
    escape: { p: [0, 1, -112], s: [12, 2.5, 10] },
    lz: { p: [75, 1, 60], s: [10, 2.5, 10] },
  },
  ammoCrates: [[-2.5, 7.4, 74]],
  bounds: [-60, -121, 90, 91],
  sky: 0xa9c4d8,
  drawDistance: 320,
};

const SNIPER: Loadout = ['smg', 'pistol', 'longshot'];
const SPOTTER: Loadout = ['rifle', 'pistol', 'rangefinder'];

/**
 * Killing a guard raises the alarm: every guard wakes, and the targets run for
 * the north gate. The mission fails if one gets out.
 */
function alarmWatch(): Condition & { readonly raised: boolean } {
  let raised = false;
  const c = ((ctx: MissionCtx) => {
    if (raised) return true;
    const guardDown = ctx.sim.enemies.some((e) => e.tag === 'guard' && !e.alive) || (ctx.run.spawned.get('guard') ?? 0) > ctx.sim.enemies.filter((e) => e.tag === 'guard').length;
    if (!guardDown) return true;
    raised = true;
    const gate = ctx.marker('escape');
    for (const e of ctx.sim.enemies) {
      if (!e.alive) continue;
      e.wake();
      if (e.hvt) e.alert(-1, gate);
      else if (e.tag === 'guard') e.alert(-1, ctx.marker('perch_base'));
    }
    ctx.sim.emit({ type: 'message', text: 'Alarm! Wrong target: the targets are running for the north gate!', seconds: 4 });
    return true;
  }) as Condition & { raised: boolean };
  Object.defineProperty(c, 'raised', { get: () => raised });
  return c;
}

/** At 3–4 players, flankers go for the perch a while into the shoot (for Security). */
function flankers(after: number): Condition {
  let sent = false;
  return (ctx) => {
    if (!sent && ctx.run.objectiveTime >= after && ctx.sim.players.size >= 3) {
      sent = true;
      spawnEnemies('flank', (c) => riflemen(c, 'flank', c.sim.players.size >= 4 ? 3 : 2)).run(ctx, false);
      alertTag('flank', 'perch_base').run(ctx, false);
      ctx.sim.emit({ type: 'message', text: 'Movement near the tower: Security, they’re coming for the perch.', seconds: 3.5 });
    }
    return true;
  };
}

export const LONG_SHOT: MissionDef = {
  id: 'long-shot',
  name: 'Long Shot',
  summary:
    'Sniper and Spotter on a tower 150 m out. Only the Spotter’s rangefinder tells the targets from their guards and reads range and wind. Then swap rifles for the run to the boat.',
  level: LONG_SHOT_LEVEL,
  parTime: 480,
  soloLoadout: ['rifle', 'rangefinder', 'longshot'],
  roles: {
    core: [
      { id: 'sniper', name: 'Sniper', brief: 'Takes the shots. Sees nothing but the scope: needs range and wind called.', loadout: SNIPER },
      { id: 'spotter', name: 'Spotter', brief: 'Finds the targets with the rangefinder and reads out range, wind and holdover.', loadout: SPOTTER },
    ],
    extra: [
      { id: 'security', name: 'Security', brief: 'Guards the bottom of the tower from flankers.', loadout: ['smg', 'pistol', 'shotgun'] },
      { id: 'sniper2', name: 'Second Rifle', brief: 'A second rifle on the perch, on the same Spotter.', loadout: ['rifle', 'pistol', 'longshot'] },
    ],
  },
  objectives(): ObjectiveDef[] {
    const alarm = alarmWatch();
    return [
      {
        id: 'setup',
        text: {
          sniper: 'Get set on the perch. Scope in and wait for your Spotter’s call',
          spotter: 'Get on the perch. Swap ({swap}) to the rangefinder and aim ({ads}) to read range and wind',
          security: 'Watch the stairs at the bottom of the tower',
          solo: 'Get on the perch. The rangefinder reads range, wind and holdover',
        },
        markers: [{ at: 'perch', label: 'PERCH', roles: ['sniper', 'spotter', 'sniper2'] }],
        start: [
          custom((ctx) => {
            const speed = { recruit: 2, veteran: 3.5, hardmode: 5 }[ctx.sim.difficulty.id];
            ctx.sim.setWind(speed, ctx.sim.rng.pick([90, 270]) + ctx.sim.rng.range(-30, 30));
          }),
          spawnEnemies('hvt', (ctx) => riflemen(ctx, 'hvt', ctx.sim.difficulty.id === 'recruit' ? 2 : 3)),
          spawnEnemies('guard', (ctx) => riflemen(ctx, 'guard', scaled(ctx, 3, 7))),
          custom((ctx) => {
            for (const e of ctx.sim.enemies) {
              if (e.tag === 'hvt' || e.tag === 'guard') e.passive = true;
              if (e.tag === 'hvt') e.hvt = true;
            }
          }),
        ],
        complete: rolesIn(['sniper', 'spotter'], 'perch'),
        onComplete: [say('Targets are in the compound, mixed in with the guards. Shoot a guard and they run.', 4.5)],
      },
      {
        id: 'targets',
        text: {
          sniper: 'Take out the targets your Spotter marks. Ask for range, wind and hold',
          sniper2: 'Take out the targets the Spotter marks. Ask for range, wind and hold',
          spotter: 'Find the targets with the rangefinder, mark them ({fire}) and call range, wind and hold',
          security: 'Keep flankers off the tower',
          solo: 'Find the targets with the rangefinder, then hold over and take them out',
        },
        complete: allOf(alarm, flankers(25), tagDead('hvt')),
        failIf: (ctx) =>
          alarm.raised && ctx.sim.enemies.some((e) => e.hvt && e.alive && ctx.inVolume({ motor: e.motor } as never, 'escape')) ? 'A target got out of the north gate.' : null,
        onComplete: [
          custom((ctx, resume) => {
            if (ctx.sim.players.size === 1) return;
            // Swap rifles: the Spotter takes the shots, the Sniper runs.
            for (const p of ctx.withRole('sniper')) ctx.sim.setLoadout(p, SPOTTER);
            for (const p of ctx.withRole('spotter')) ctx.sim.setLoadout(p, SNIPER);
            if (!resume) ctx.sim.emit({ type: 'message', text: 'Targets down. Swap: Spotter takes the rifle, Sniper runs for the boat.', seconds: 4.5 });
          }),
        ],
      },
      {
        id: 'run',
        checkpoint: 'cp_run',
        text: {
          sniper: 'Run for the boat. Range the hunters with the rangefinder and call them for the rifle',
          spotter: 'You have the rifle now: cover the run to the boat. Ask for range and wind',
          sniper2: 'Cover the run to the boat',
          security: 'Escort the Sniper to the boat',
          solo: 'Get to the boat',
        },
        markers: [{ at: 'lz', label: 'BOAT', roles: ['sniper', 'security'] }],
        start: [spawnEnemies('hunters', (ctx): SpawnSpec[] => riflemen(ctx, 'hunter', scaled(ctx, 2, 5))), alertTag('hunters', 'lz')],
        complete: roleIn('sniper', 'lz'),
        onComplete: [say('Runner at the boat. Everyone else, move!')],
      },
      {
        id: 'exfil',
        text: 'Everyone to the boat',
        markers: [{ at: 'lz', label: 'BOAT' }],
        complete: everyoneIn('lz'),
      },
    ];
  },
};
