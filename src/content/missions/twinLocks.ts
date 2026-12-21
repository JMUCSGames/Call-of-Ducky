import { holdDevice, openGates, pressTogether, riflemen, roleIn, say, scaled, solo, spawnEnemies, tagDead, type Station } from '../../game/mission/dsl';
import type { ObjectiveMarker, MissionCtx, MissionDef, ObjectiveDef, Prompt } from '../../game/mission/types';
import type { SimPlayer } from '../../game/sim';
import { Act } from '../../input/command';
import type { BlockSpec, LevelSpec } from '../../world/levelSpec';

/**
 * A flooded pumping station: two parallel wings (west x -15..-6, east 6..15)
 * walled off from each other, a control room between them with windows into
 * both, and the pump room across the north end where the wings meet.
 * Each wing has a flooded corridor (z 20), a pressure lock (z 0) and a timed
 * gate (z -20). The valve or switch for each wing's obstacle is in the other wing.
 */
function blocks(): BlockSpec[] {
  const b: BlockSpec[] = [];
  b.push({ p: [0, -0.5, 0], s: [32, 1, 92], c: 'concrete' });
  b.push({ p: [0, 2, -45.5], s: [32, 4, 1], c: 'wall' });
  b.push({ p: [0, 2, 45.5], s: [32, 4, 1], c: 'wall' });
  b.push({ p: [-15.5, 2, 0], s: [1, 4, 92], c: 'wall' });
  b.push({ p: [15.5, 2, 0], s: [1, 4, 92], c: 'wall' });
  // Central block between the wings, south of the control room.
  b.push({ p: [0, 2, 19.25], s: [12, 4, 50.5], c: 'wall' });
  // Control room (z -18..-6): windows into both wings (sill 1.3 m, lintel from 2.2 m).
  for (const x of [-6, 6]) {
    b.push({ p: [x, 0.65, -12], s: [0.4, 1.3, 12], c: 'wall' });
    b.push({ p: [x, 3.1, -12], s: [0.4, 1.8, 12], c: 'wall' });
  }
  b.push({ p: [-3.5, 2, -18], s: [5, 4, 0.4], c: 'wall' });
  b.push({ p: [3.5, 2, -18], s: [5, 4, 0.4], c: 'wall' });
  b.push({ p: [0, 0.5, -10], s: [3, 1, 0.8], c: 'dark' }); // control desk
  // Corridor from the control room north to the pump room.
  b.push({ p: [-3.5, 2, -24], s: [5, 4, 12], c: 'wall' });
  b.push({ p: [3.5, 2, -24], s: [5, 4, 12], c: 'wall' });
  // Panels for valves, locks and switches (on the outer walls).
  for (const side of [-1, 1]) {
    b.push({ p: [side * 14.8, 1.1, 27], s: [0.4, 1, 1.2], c: 'red' }); // valve
    b.push({ p: [side * 14.8, 1.1, 3.5], s: [0.4, 1, 1.2], c: 'accent' }); // pressure lock
    b.push({ p: [side * 14.8, 1.1, -14], s: [0.4, 1, 1.2], c: 'red' }); // switch
  }
  b.push({ p: [0, 1.1, -10.4], s: [1.2, 0.3, 0.3], c: 'accent' }); // control lock on the desk
  // Cover in each wing: alternating low walls and pipes.
  for (const side of [-1, 1]) {
    const x = side * 10.5;
    for (const [dx, z, w, h] of [[-2, 34, 3, 1], [2, 12, 3, 1], [-2.5, 8, 2, 1.6], [2, -5, 3, 1], [-2, -11, 2, 1.6], [2.5, -15, 3, 1]] as const) {
      b.push({ p: [x + side * dx, h / 2, z], s: [w, h, 0.6], c: h > 1.5 ? 'dark' : 'crate' });
    }
  }
  // Pump room machinery.
  b.push({ p: [-8, 1.2, -38], s: [3, 2.4, 3], c: 'dark' });
  b.push({ p: [8, 1.2, -38], s: [3, 2.4, 3], c: 'dark' });
  b.push({ p: [0, 0.6, -43], s: [4, 1.2, 1.2], c: 'accent' }); // pump controls
  b.push({ p: [-11, 0.5, -33], s: [3, 1, 0.6], c: 'crate' });
  b.push({ p: [11, 0.5, -33], s: [3, 1, 0.6], c: 'crate' });
  return b;
}

/** Wing gates: flooded corridor (1), pressure lock (2), timed gate (3). */
function doors(): LevelSpec['doors'] {
  const out: NonNullable<LevelSpec['doors']> = {};
  for (const [side, w] of [[-1, 'w'], [1, 'e']] as const) {
    const x = side * 10.5;
    out[`${w}1`] = { p: [x, 1.25, 20], s: [9, 2.5, 4], c: 'water' };
    out[`${w}2`] = { p: [x, 1.8, 0], s: [9, 3.6, 0.4] };
    out[`${w}3`] = { p: [x, 1.8, -20], s: [9, 3.6, 0.4], c: 'red' };
  }
  out.ctrl = { p: [0, 1.2, -18], s: [2, 2.4, 0.3] };
  return out;
}

const side = (s: number, x: number) => s * x;

export const TWIN_LOCKS_LEVEL: LevelSpec = {
  name: 'Twin Locks',
  blocks: blocks(),
  doors: doors(),
  markers: {
    spawn_1: { p: [-10.5, 0, 40] },
    spawn_2: { p: [10.5, 0, 40] },
    spawn_3: { p: [0, 0, -15] },
    spawn_4: { p: [12, 0, 42] },
    start_west: { p: [-10.5, 0, 40] },
    start_east: { p: [10.5, 0, 40] },
    start_control: { p: [0, 0, -15] },
    start_east2: { p: [12.5, 0, 42] },
    cp_locks_west: { p: [-10.5, 0, 8] },
    cp_locks_east: { p: [10.5, 0, 8] },
    cp_locks_control: { p: [0, 0, -15] },
    cp_locks_east2: { p: [12.5, 0, 10] },
    cp_locks_1: { p: [-10.5, 0, 8] },
    cp_locks_2: { p: [10.5, 0, 8] },
    ...Object.fromEntries(
      [1, 2, 3].flatMap((i) => [
        [`wa_${i}`, { p: [side(-1, 8 + i * 1.5), 0, 16 - i * 4], yaw: 0 }],
        [`ea_${i}`, { p: [side(1, 8 + i * 1.5), 0, 16 - i * 4], yaw: 0 }],
        [`wb_${i}`, { p: [side(-1, 8 + i * 1.5), 0, -4 - i * 4], yaw: 0 }],
        [`eb_${i}`, { p: [side(1, 8 + i * 1.5), 0, -4 - i * 4], yaw: 0 }],
      ]),
    ),
    pump_1: { p: [-5, 0, -40], yaw: 180 },
    pump_2: { p: [5, 0, -40], yaw: 180 },
    pump_3: { p: [-12, 0, -42], yaw: 180 },
    pump_4: { p: [12, 0, -42], yaw: 180 },
    pump_5: { p: [0, 0, -36], yaw: 180 },
    pump_6: { p: [0, 0, -40], yaw: 180 },
  },
  volumes: {
    valve_w: { p: [-13.5, 1, 27], s: [3, 2.5, 3] },
    valve_e: { p: [13.5, 1, 27], s: [3, 2.5, 3] },
    lock_w: { p: [-13.5, 1, 3.5], s: [3, 2.5, 3] },
    lock_e: { p: [13.5, 1, 3.5], s: [3, 2.5, 3] },
    lock_c: { p: [0, 1, -11.5], s: [3, 2.5, 2] },
    switch_w: { p: [-13.5, 1, -14], s: [3, 2.5, 3] },
    switch_e: { p: [13.5, 1, -14], s: [3, 2.5, 3] },
    north_w: { p: [-10.5, 1, -25], s: [9, 2.5, 8] },
    north_e: { p: [10.5, 1, -25], s: [9, 2.5, 8] },
    pump: { p: [0, 1, -41.5], s: [5, 2.5, 2] },
  },
  ammoCrates: [
    [-13.5, 0.4, 43],
    [13.5, 0.4, 43],
    [0, 0.4, -15.5],
    [-13, 0.4, -31],
  ],
  bounds: [-16, -46, 16, 46],
  sky: 0x8d99a3,
};

/** Seconds a switch holds the other wing's gate open. */
const GATE_TIME = { recruit: 12, veteran: 9, hardmode: 7 } as const;

const WEST = ['west'];
const EAST = ['east', 'east2'];

/** A marker for the East wing only: solo players work everything from the West wing. */
function eastMarker(volume: string, label: string): ObjectiveMarker {
  return {
    at: (ctx) => {
      if (solo(ctx)) return null;
      const v = ctx.sim.level!.volumes[volume]!;
      return { x: v.pos.x, y: v.pos.y - v.half.y, z: v.pos.z };
    },
    label,
    roles: EAST,
  };
}

/**
 * Timed gates: pressing a switch opens the other wing's gate for a few seconds,
 * then it shuts (once the doorway is clear). Solo: the west switch opens both.
 */
function timedGates() {
  const left = new Map<string, number>();
  const switches = [
    { volume: 'switch_w', roles: WEST, gates: (ctx: MissionCtx) => (solo(ctx) ? ['e3', 'w3'] : ['e3']), name: 'EAST' },
    { volume: 'switch_e', roles: EAST, gates: () => ['w3'], name: 'WEST' },
  ];
  const at = (ctx: MissionCtx, p: SimPlayer) =>
    p.health.state === 'up' ? switches.find((s) => (ctx.run.roles.get(p.slot) ?? []).some((r) => s.roles.includes(r)) && ctx.inVolume(p, s.volume)) : undefined;
  return {
    step(ctx: MissionCtx): void {
      for (const p of ctx.sim.players.values()) {
        const sw = at(ctx, p);
        if (!sw || !ctx.pressed(p, Act.Interact)) continue;
        const gates = sw.gates(ctx).filter((g) => !left.has(g));
        if (gates.length === 0) continue;
        const t = GATE_TIME[ctx.sim.difficulty.id];
        for (const g of gates) {
          ctx.sim.openDoor(g, false);
          left.set(g, t);
        }
        ctx.sim.emit({ type: 'message', text: `${sw.name} gate open: ${t} seconds. Go!`, seconds: 3 });
      }
      for (const [g, t] of left) {
        const next = t - ctx.dt;
        if (next > 0) left.set(g, next);
        else if (ctx.sim.closeDoor(g)) left.delete(g);
      }
    },
    prompt(ctx: MissionCtx, p: SimPlayer): Prompt | null {
      const sw = at(ctx, p);
      if (!sw) return null;
      const open = sw.gates(ctx).map((g) => left.get(g)).find((t) => t !== undefined);
      if (open !== undefined) return { text: `${sw.name} gate open`, progress: open / GATE_TIME[ctx.sim.difficulty.id] };
      return `Press {interact} to open the ${sw.name} gate`;
    },
  };
}

export const TWIN_LOCKS: MissionDef = {
  id: 'twin-locks',
  name: 'Twin Locks',
  summary: 'A flooded pumping station split into two wings. Every valve and switch you find opens the way for the other wing, not your own.',
  level: TWIN_LOCKS_LEVEL,
  parTime: 420,
  roles: {
    core: [
      { id: 'west', name: 'West Wing', brief: 'Works the West wing. Your valves open the East wing’s way.' },
      { id: 'east', name: 'East Wing', brief: 'Works the East wing. Your valves open the West wing’s way.' },
    ],
    extra: [
      { id: 'control', name: 'Control Room', brief: 'Covers both wings through the control room windows. Holds the third pressure lock.' },
      { id: 'east2', name: 'East Wing 2', brief: 'Second player in the East wing.' },
    ],
  },
  objectives(): ObjectiveDef[] {
    const valveW = holdDevice(WEST, 'valve_w', 2, (ctx) => {
      ctx.sim.openDoor('e1', false);
      if (solo(ctx)) ctx.sim.openDoor('w1', false);
      ctx.sim.emit({ type: 'message', text: solo(ctx) ? 'Corridors drained.' : 'East corridor drained.', seconds: 3 });
    });
    const valveE = holdDevice(EAST, 'valve_e', 2, (ctx) => {
      ctx.sim.openDoor('w1', false);
      ctx.sim.emit({ type: 'message', text: 'West corridor drained.', seconds: 3 });
    });
    const locks: Station[] = [
      { role: 'west', volume: 'lock_w' },
      { role: 'east', volume: 'lock_e' },
      { role: 'control', volume: 'lock_c' },
    ];
    const together = pressTogether(locks, 0.6);
    const gates = timedGates();
    const across = (ctx: MissionCtx) => (solo(ctx) ? roleIn('west', 'north_w')(ctx) : roleIn('west', 'north_w')(ctx) && roleIn('east', 'north_e')(ctx));
    const pump = holdDevice([], 'pump', 3);
    return [
      {
        id: 'valves',
        text: {
          west: 'Turn your valve (hold {interact}): it drains the EAST wing’s flooded corridor',
          east: 'Turn your valve (hold {interact}): it drains the WEST wing’s flooded corridor',
          east2: 'Help the East wing: their valve drains the West corridor',
          control: 'Watch both wings from the control room windows',
          solo: 'Turn the valve (hold {interact}) to drain the flooded corridors',
        },
        markers: [
          { at: 'valve_w', label: 'VALVE', roles: WEST },
          eastMarker('valve_e', 'VALVE'),
        ],
        prompt: (ctx, p) => valveW.prompt(ctx, p, 'Hold {interact} to turn the valve') ?? valveE.prompt(ctx, p, 'Hold {interact} to turn the valve'),
        start: [
          spawnEnemies('wa', (ctx) => riflemen(ctx, 'wa', Math.ceil(scaled(ctx, 1, 6) / 2))),
          spawnEnemies('ea', (ctx) => (solo(ctx) ? [] : riflemen(ctx, 'ea', Math.ceil(scaled(ctx, 1, 6) / 2)))),
          say('Both wings are flooded. Each valve drains the OTHER wing.', 4),
        ],
        complete: (ctx) => {
          const w = valveW(ctx);
          const e = valveE(ctx);
          return solo(ctx) ? w : w && e;
        },
        onComplete: [openGates('w1', 'e1')],
      },
      {
        id: 'locks',
        checkpoint: 'cp_locks',
        text: {
          west: 'Pressure lock: stand at your panel and press {interact} at the same moment as the East wing',
          east: 'Pressure lock: stand at your panel and press {interact} at the same moment as the West wing',
          control: 'Press {interact} at the control desk together with both wings',
          east2: 'Cover the East wing at the pressure lock',
          solo: 'Press {interact} at the pressure lock panel',
        },
        markers: [
          { at: 'lock_w', label: 'LOCK', roles: WEST },
          { ...eastMarker('lock_e', 'LOCK'), roles: ['east'] },
          { at: 'lock_c', label: 'LOCK', roles: ['control'] },
        ],
        prompt: (ctx, p) => (together.atStation(ctx, p.slot) ? 'Press {interact} together to release the locks' : null),
        complete: together,
        failIf: (ctx) => {
          if (together.early(ctx)) {
            together.reset();
            ctx.sim.emit({ type: 'message', text: 'The locks re-sealed: press at the same moment.', seconds: 3 });
          }
          return null;
        },
        onComplete: [
          openGates('w2', 'e2', 'ctrl'),
          spawnEnemies('wb', (ctx) => riflemen(ctx, 'wb', Math.ceil(scaled(ctx, 1, 6) / 2))),
          spawnEnemies('eb', (ctx) => (solo(ctx) ? [] : riflemen(ctx, 'eb', Math.ceil(scaled(ctx, 1, 6) / 2)))),
          say('Locks released. The last gates are on timers: each switch opens the OTHER wing’s gate.', 4.5),
        ],
      },
      {
        id: 'gates',
        text: {
          west: 'Press your switch to open the EAST gate for a few seconds, then get through yours when East opens it',
          east: 'Press your switch to open the WEST gate for a few seconds, then get through yours when West opens it',
          east2: 'Get through the East gate when the West wing opens it',
          control: 'Cover both wings from the windows, then take the corridor north to the pump room',
          solo: 'Press the switch, then get through the gate before it shuts',
        },
        markers: [
          { at: 'switch_w', label: 'SWITCH', roles: WEST },
          eastMarker('switch_e', 'SWITCH'),
          { at: 'north_w', label: 'THROUGH', roles: WEST },
          eastMarker('north_e', 'THROUGH'),
        ],
        prompt: (ctx, p) => gates.prompt(ctx, p),
        complete: (ctx) => {
          gates.step(ctx);
          return across(ctx);
        },
        onComplete: [openGates('w3', 'e3'), spawnEnemies('pump', (ctx) => riflemen(ctx, 'pump', scaled(ctx, 2, 6)))],
      },
      {
        id: 'pumproom',
        text: 'Clear the pump room',
        complete: tagDead('pump'),
      },
      {
        id: 'pump',
        text: 'Start the pumps: hold {interact} at the pump controls',
        markers: [{ at: 'pump', label: 'PUMPS' }],
        prompt: (ctx, p) => pump.prompt(ctx, p, 'Hold {interact} to start the pumps'),
        complete: pump,
      },
    ];
  },
};
