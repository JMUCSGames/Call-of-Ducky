/**
 * The vocabulary missions are written in (PLAN.md §6): small condition and
 * action builders. Conditions are re-created per run, so they may hold state.
 */
import { Act } from '../../input/command';
import type { DummySpec } from '../targets';
import type { SimPlayer } from '../sim';
import type { Action, Condition, MissionCtx, Prompt, RoleId, SpawnSpec } from './types';

// ---------------------------------------------------------------- conditions

/** All must hold. Every condition is evaluated every tick (some keep timers). */
export function allOf(...conds: Condition[]): Condition {
  return (ctx) => conds.map((c) => c(ctx)).every(Boolean);
}

export function anyOf(...conds: Condition[]): Condition {
  return (ctx) => conds.map((c) => c(ctx)).some(Boolean);
}

/** Every human player still in the fight (up or downed) is inside the volume. AI allies tag along. */
export function everyoneIn(volume: string): Condition {
  return (ctx) => {
    const ps = [...ctx.sim.players.values()].filter((p) => !p.ai && p.health.state !== 'dead');
    return ps.length > 0 && ps.every((p) => ctx.inVolume(p, volume));
  };
}

/** Someone holding `role` is standing in the volume. */
export function roleIn(role: RoleId, volume: string): Condition {
  return (ctx) => ctx.withRole(role).some((p) => p.health.state === 'up' && ctx.inVolume(p, volume));
}

/** Every enemy spawned with this tag is dead (and at least one was spawned). */
export function tagDead(tag: string): Condition {
  return (ctx) => (ctx.run.spawned.get(tag) ?? 0) > 0 && !ctx.sim.enemies.some((e) => e.tag === tag && e.alive);
}

/** Every practice target with this tag is down. */
export function targetsDown(tag: string): Condition {
  return (ctx) => {
    const ts = ctx.sim.dummies.filter((d) => d.tag === tag);
    return ts.length > 0 && ts.every((d) => !d.alive);
  };
}

/** A player was revived this tick. */
export function revived(): Condition {
  return (ctx) => ctx.sim.events.some((e) => e.type === 'revived' && e.by >= 0);
}

export function flag(name: string): Condition {
  return (ctx) => ctx.run.flags.has(name);
}

/** Seconds into the current objective. */
export function after(seconds: number): Condition {
  return (ctx) => ctx.run.objectiveTime >= seconds;
}

/** Every living hostage, and at least one player, is in the volume. */
export function hostagesIn(volume: string): Condition {
  return (ctx) => {
    const alive = ctx.sim.hostages.filter((h) => h.alive);
    if (alive.length === 0) return false;
    const box = ctx.sim.level?.volumes[volume];
    if (!box) return false;
    const players = [...ctx.sim.players.values()].some((p) => p.health.state === 'up' && ctx.inVolume(p, volume));
    return players && alive.every((h) => ctx.inVolume({ motor: h.motor } as never, volume));
  };
}

export interface Station {
  role: RoleId;
  volume: string;
}

/**
 * Synchronized action (a breach): a player at each station presses Interact
 * within `window` seconds of each other. A player holding several roles (solo)
 * presses for all of them at once.
 */
export interface Together extends Condition {
  /** Someone pressed, and the window ran out before everyone else did. */
  early(ctx: MissionCtx): boolean;
  reset(): void;
  /** Is this player standing at one of their stations? */
  atStation(ctx: MissionCtx, slot: number): boolean;
}

export function pressTogether(stations: Station[], window = 0.6): Together {
  const pressedAt = new Map<RoleId, number>();
  // Stations count only when someone holds that role (no Window player at 2P).
  const active = (ctx: MissionCtx) => stations.filter((s) => [...ctx.run.roles.values()].some((r) => r.includes(s.role)));
  const atStation = (ctx: MissionCtx, slot: number) => {
    const p = ctx.sim.players.get(slot);
    if (!p || p.health.state !== 'up') return false;
    const roles = ctx.run.roles.get(slot) ?? [];
    return stations.some((s) => roles.includes(s.role) && ctx.inVolume(p, s.volume));
  };
  const cond = ((ctx: MissionCtx) => {
    const now = ctx.run.objectiveTime;
    for (const [slot, p] of ctx.sim.players) {
      if (!ctx.pressed(p, Act.Interact) || !atStation(ctx, slot)) continue;
      for (const r of ctx.run.roles.get(slot) ?? []) if (stations.some((s) => s.role === r)) pressedAt.set(r, now);
    }
    return active(ctx).every((s) => {
      const t = pressedAt.get(s.role);
      return t !== undefined && now - t <= window;
    });
  }) as Together;
  cond.early = (ctx) => {
    const now = ctx.run.objectiveTime;
    const times = [...pressedAt.values()];
    return times.length > 0 && times.length < active(ctx).length && times.some((t) => now - t > window);
  };
  cond.reset = () => pressedAt.clear();
  cond.atStation = atStation;
  return cond;
}

/**
 * A hold-to-use device (valve, relay, pump): someone with one of `roles` (any
 * role if empty) holds Interact in the volume for `seconds`. Progress is kept if
 * they let go. Latches done and runs `onDone` once.
 */
export interface Device extends Condition {
  readonly done: boolean;
  readonly progress: number;
  /** Can this player use it right now? */
  usable(ctx: MissionCtx, p: SimPlayer): boolean;
  /** "Hold X to …" with progress, for a player at the device, else null. */
  prompt(ctx: MissionCtx, p: SimPlayer, text: string): Prompt | null;
}

export function holdDevice(roles: RoleId[], volume: string, seconds: number, onDone?: (ctx: MissionCtx) => void): Device {
  let progress = 0;
  let done = false;
  const usable = (ctx: MissionCtx, p: SimPlayer) => {
    if (done || p.health.state !== 'up' || p.drone || p.hack) return false;
    const mine = ctx.run.roles.get(p.slot) ?? [];
    return (roles.length === 0 || roles.some((r) => mine.includes(r))) && ctx.inVolume(p, volume);
  };
  const dev = ((ctx: MissionCtx) => {
    if (done) return true;
    if ([...ctx.sim.players.values()].some((p) => usable(ctx, p) && ctx.held(p, Act.Interact))) {
      progress = Math.min(1, progress + ctx.dt / seconds);
      if (progress >= 1) {
        done = true;
        onDone?.(ctx);
      }
    }
    return done;
  }) as Device;
  Object.defineProperties(dev, { done: { get: () => done }, progress: { get: () => progress } });
  dev.usable = usable;
  dev.prompt = (ctx, p, text) => (usable(ctx, p) ? { text, progress } : null);
  return dev;
}

/** Runs `act` now and then every `seconds` while the objective lasts. Always true (combine with allOf). */
export function every(seconds: number, act: Action): Condition {
  let next = 0;
  return (ctx) => {
    if (ctx.run.objectiveTime >= next) {
      next = ctx.run.objectiveTime + seconds;
      act.run(ctx, false);
    }
    return true;
  };
}

/** Enemies with this tag still alive. */
export function aliveTagged(ctx: MissionCtx, tag: string): number {
  return ctx.sim.enemies.filter((e) => e.alive && e.tag === tag).length;
}

/** Every player with any of these roles who is still in the fight stands in the volume (and at least one does). */
export function rolesIn(roles: RoleId[], volume: string): Condition {
  return (ctx) => {
    const ps = [...ctx.sim.players.values()].filter((p) => p.health.state !== 'dead' && (ctx.run.roles.get(p.slot) ?? []).some((r) => roles.includes(r)));
    return ps.length > 0 && ps.every((p) => ctx.inVolume(p, volume));
  };
}

/** Seconds counted only while `cond` holds; true once it reaches `seconds`. */
export function heldFor(seconds: number, cond: Condition): Condition & { readonly progress: number } {
  let t = 0;
  const c = ((ctx: MissionCtx) => {
    if (cond(ctx)) t += ctx.dt;
    return t >= seconds;
  }) as Condition & { progress: number };
  Object.defineProperty(c, 'progress', { get: () => Math.min(1, t / seconds) });
  return c;
}

/** One player, holding every core role. */
export function solo(ctx: MissionCtx): boolean {
  return ctx.sim.playerCount === 1;
}

// ---------------------------------------------------------------- actions

function action(run: (ctx: MissionCtx, resume: boolean) => void): Action {
  return { run };
}

/** Spawn enemies at markers under a tag. On a checkpoint replay nothing spawns. */
export function spawnEnemies(tag: string, specs: SpawnSpec[] | ((ctx: MissionCtx) => SpawnSpec[])): Action {
  return action((ctx, resume) => {
    if (resume) return;
    const list = typeof specs === 'function' ? specs(ctx) : specs;
    const squad = ctx.run.squadFor(tag, () => ctx.sim.newSquad());
    for (const s of list) {
      const m = ctx.sim.level!.markers[s.at];
      if (!m) throw new Error(`Mission marker missing: ${s.at}`);
      const e = ctx.sim.addEnemy(s.type, m.pos, squad, m.yaw);
      e.tag = tag;
      e.anchored = !!s.anchored;
    }
    ctx.run.spawned.set(tag, (ctx.run.spawned.get(tag) ?? 0) + list.length);
  });
}

/** Practice targets at markers (they stay down when killed). */
export function spawnTargets(tag: string, markers: string[], opts: Partial<DummySpec> = {}): Action {
  return action((ctx, resume) => {
    if (resume) return;
    for (const name of markers) ctx.sim.addDummy({ ...opts, pos: ctx.marker(name), noRespawn: true, tag });
  });
}

export function openDoors(...ids: string[]): Action {
  return action((ctx) => ids.forEach((id) => ctx.sim.openDoor(id)));
}

/** Open gates (no breach blast). */
export function openGates(...ids: string[]): Action {
  return action((ctx) => ids.forEach((id) => ctx.sim.openDoor(id, false)));
}

/** Slow motion for `seconds` of sim time at `scale` speed. */
export function slowMo(seconds: number, scale: number): Action {
  return action((ctx, resume) => {
    if (!resume) ctx.sim.slowMo(seconds, scale);
  });
}

/** A line of radio chatter / instruction on everyone's screen. */
export function say(text: string, seconds = 4): Action {
  return action((ctx, resume) => {
    if (!resume) ctx.sim.emit({ type: 'message', text, seconds });
  });
}

export function setFlag(name: string): Action {
  return action((ctx) => ctx.run.flags.add(name));
}

/** Training: put the first player with this role on the ground (no bleed-out). */
export function downRole(role: RoleId): Action {
  return action((ctx, resume) => {
    if (resume) return;
    const p = ctx.withRole(role)[0];
    if (p) ctx.sim.trainingDown(p);
  });
}

export function spawnHostages(markers: string[]): Action {
  return action((ctx) => {
    if (ctx.sim.hostages.length > 0) return;
    for (const name of markers) {
      const m = ctx.sim.level!.markers[name]!;
      ctx.sim.addHostage(m.pos, m.yaw);
    }
  });
}

export function freeHostages(): Action {
  return action((ctx) => ctx.sim.hostages.forEach((h) => h.free()));
}

/** Restock everyone's reserves and frags. */
export function resupply(): Action {
  return action((ctx) => ctx.sim.players.forEach((p) => p.weapons.refill()));
}

/** Run arbitrary script code. */
export function custom(fn: (ctx: MissionCtx, resume: boolean) => void): Action {
  return action(fn);
}

/** Hostages within reach of this player (for "press X to free"). */
export function nearHostage(ctx: MissionCtx, slot: number, range = 2): boolean {
  const p = ctx.sim.players.get(slot);
  if (!p || p.health.state !== 'up') return false;
  const pos = p.motor.state.pos;
  return ctx.sim.hostages.some((h) => h.state === 'captive' && Math.hypot(h.pos.x - pos.x, h.pos.z - pos.z) < range);
}

/** Someone next to a captive hostage pressed Interact. */
export function hostageFreed(): Condition {
  return (ctx) => [...ctx.sim.players.values()].some((p) => ctx.pressed(p, Act.Interact) && nearHostage(ctx, p.slot));
}

/** A marker's point, or the floor of a trigger volume. */
export function pointOf(ctx: MissionCtx, name: string): { x: number; y: number; z: number } {
  const v = ctx.sim.level?.volumes[name];
  return v ? { x: v.pos.x, y: v.pos.y - v.half.y, z: v.pos.z } : ctx.marker(name);
}

/** Send every idle enemy with this tag toward a marker or volume (counter-attacks, reinforcements). */
export function alertTag(tag: string, at: string): Action {
  return action((ctx, resume) => {
    if (resume) return;
    const pos = pointOf(ctx, at);
    for (const e of ctx.sim.enemies) if (e.alive && e.tag === tag && e.state === 'patrol') e.alert(-1, pos);
  });
}

/** Enemy count for a squad: grows with players and difficulty, clamped. */
export function scaled(ctx: MissionCtx, base: number, max: number): number {
  return Math.min(max, Math.max(2, Math.round((base + ctx.sim.playerCount) * ctx.sim.difficulty.countMult)));
}

/** Spawn specs for `n` riflemen at `prefix_1..n` (wrapping round the markers that exist). */
export function riflemen(ctx: MissionCtx, prefix: string, n: number, offset = 0): SpawnSpec[] {
  const names = Object.keys(ctx.sim.level!.markers).filter((k) => k.startsWith(`${prefix}_`));
  const out: SpawnSpec[] = [];
  for (let i = 0; i < n; i++) out.push({ type: 'rifleman', at: `${prefix}_${((i + offset) % names.length) + 1}` });
  return out;
}
