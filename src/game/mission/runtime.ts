import type { MissionCtx, MissionDef, ObjectiveDef, RoleId } from './types';

export type MissionPhase = 'running' | 'won' | 'failed';

/**
 * Plays a mission's objectives in order (PLAN.md §6 scripting): each one runs
 * its start actions, waits for its condition (failing on its fail checks), runs
 * its completion actions, then the next begins. Lives inside the sim, so it's
 * deterministic and network-ready like everything else there.
 */
export class MissionRun {
  readonly objectives: ObjectiveDef[];
  index = -1;
  phase: MissionPhase = 'running';
  failReason = '';
  /** Mission clock and time in the current objective, sim seconds. */
  time = 0;
  objectiveTime = 0;
  readonly flags = new Set<string>();
  /** Enemies spawned per tag (so "all dead" can't pass before anything spawned). */
  readonly spawned = new Map<string, number>();
  private started = false;
  private readonly squads = new Map<string, number>();

  constructor(
    readonly def: MissionDef,
    /** Roles per player slot. */
    readonly roles: Map<number, RoleId[]>,
    /** Objective index to start at (a checkpoint), 0 for the beginning. */
    readonly startAt = 0,
  ) {
    this.objectives = def.objectives();
  }

  get current(): ObjectiveDef | null {
    return this.objectives[this.index] ?? null;
  }

  /** The latest checkpoint reached: retrying restarts from this objective. */
  get checkpoint(): number {
    for (let i = Math.min(this.index, this.objectives.length - 1); i > 0; i--) if (this.objectives[i]!.checkpoint) return i;
    return 0;
  }

  /** A stable squad number per spawn tag, so tagged groups coordinate together. */
  squadFor(tag: string, next: () => number): number {
    let s = this.squads.get(tag);
    if (s === undefined) this.squads.set(tag, (s = next()));
    return s;
  }

  /** HUD text for a player with these roles. */
  textFor(roles: RoleId[]): string {
    const o = this.current;
    if (!o) return '';
    if (typeof o.text === 'string') return o.text;
    // Solo runs hold every core role: a `solo` line reads better than the first role's.
    if (roles.length > 1 && o.text.solo) return o.text.solo;
    for (const r of roles) if (o.text[r]) return o.text[r]!;
    return o.text['*'] ?? '';
  }

  step(ctx: MissionCtx): void {
    if (!this.started) {
      this.started = true;
      this.begin(ctx);
    }
    if (this.phase !== 'running') return;
    this.time += ctx.dt;
    this.objectiveTime += ctx.dt;
    const o = this.current;
    if (!o) return;
    const reason = this.def.failIf?.(ctx) ?? o.failIf?.(ctx) ?? null;
    if (reason) {
      this.fail(ctx, reason);
      return;
    }
    if (o.complete(ctx)) {
      for (const a of o.onComplete ?? []) a.run(ctx, false);
      ctx.sim.emit({ type: 'objective', index: this.index, id: o.id, phase: 'complete' });
      // Anyone who bled out rejoins next to a teammate.
      ctx.sim.respawnDead();
      this.advance(ctx);
    }
  }

  fail(ctx: MissionCtx, reason: string): void {
    if (this.phase !== 'running') return;
    this.phase = 'failed';
    this.failReason = reason;
    ctx.sim.emit({ type: 'missionEnd', won: false, reason });
  }

  /** Replay everything before the starting checkpoint (doors, flags), then start. */
  private begin(ctx: MissionCtx): void {
    const players = ctx.sim.players.size;
    for (let i = 0; i < this.startAt && i < this.objectives.length; i++) {
      const o = this.objectives[i]!;
      if ((o.minPlayers ?? 1) > players) continue;
      for (const a of o.start ?? []) a.run(ctx, true);
      for (const a of o.onComplete ?? []) a.run(ctx, true);
    }
    const cp = this.objectives[this.startAt]?.checkpoint;
    if (this.startAt > 0 && cp) ctx.sim.moveToMarkers(cp);
    else if (this.startAt === 0) ctx.sim.moveToRoleStarts();
    this.index = this.startAt - 1;
    this.advance(ctx);
  }

  private advance(ctx: MissionCtx): void {
    const players = ctx.sim.players.size;
    do this.index++;
    while (this.index < this.objectives.length && (this.objectives[this.index]!.minPlayers ?? 1) > players);
    this.objectiveTime = 0;
    const o = this.current;
    if (!o) {
      this.phase = 'won';
      ctx.sim.emit({ type: 'missionEnd', won: true });
      return;
    }
    for (const a of o.start ?? []) a.run(ctx, false);
    ctx.sim.emit({ type: 'objective', index: this.index, id: o.id, phase: 'start' });
  }
}

/**
 * Hand out roles in join order: core roles first (always filled), then extras.
 * Solo: the one player holds every core role, so scripts still resolve.
 */
export function assignRoles(def: MissionDef, slots: number[], order?: RoleId[]): Map<number, RoleId[]> {
  const all = [...def.roles.core, ...def.roles.extra].map((r) => r.id);
  const roles = new Map<number, RoleId[]>();
  if (slots.length === 1) {
    roles.set(slots[0]!, def.roles.core.map((r) => r.id));
    return roles;
  }
  const pick = order ?? all;
  slots.forEach((slot, i) => roles.set(slot, [pick[i] ?? all[i] ?? all[all.length - 1]!]));
  // Make sure every core role is held: hand any missing one to the last extra.
  for (const core of def.roles.core) {
    if ([...roles.values()].some((r) => r.includes(core.id))) continue;
    const holder = [...roles.entries()].reverse().find(([, r]) => !def.roles.core.some((c) => r.includes(c.id)));
    if (holder) roles.set(holder[0], [core.id]);
  }
  return roles;
}
