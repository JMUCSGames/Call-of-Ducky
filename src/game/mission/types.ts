import type { EnemyDef } from '../../content/enemies';
import type { Loadout } from '../../content/weapons';
import type { LevelSpec } from '../../world/levelSpec';
import type { Vec3 } from '../player/motor';
import type { Sim, SimPlayer } from '../sim';
import type { MissionRun } from './runtime';

export type RoleId = string;

export interface RoleDef {
  id: RoleId;
  name: string;
  /** One line for the briefing screen. */
  brief: string;
  loadout?: Loadout;
}

/**
 * What scripts see each tick. Scripts refer to roles, never player numbers, so
 * the same mission runs at 2P, 3P or 4P, and later with remote players.
 */
export interface MissionCtx {
  readonly sim: Sim;
  readonly run: MissionRun;
  readonly dt: number;
  /** Players holding a role (in a solo run the one player holds every core role). */
  withRole(role: RoleId): SimPlayer[];
  /** Is this player inside the named trigger volume? */
  inVolume(p: SimPlayer, volume: string): boolean;
  /** Did this player press the action this tick? (Act bits.) */
  pressed(p: SimPlayer, act: number): boolean;
  /** Is this player holding the action down? */
  held(p: SimPlayer, act: number): boolean;
  /** Point of a named marker. */
  marker(name: string): Vec3;
}

/**
 * A condition is checked every tick. Factories return fresh closures per run,
 * so conditions may keep state (timers, who pressed when).
 */
export type Condition = (ctx: MissionCtx) => boolean;

export interface Action {
  /** `resume`: replaying past objectives to restore a checkpoint (skip spawns, messages, effects). */
  run(ctx: MissionCtx, resume: boolean): void;
}

export interface ObjectiveMarker {
  /** A marker or volume name, or a function for moving things. */
  at: string | ((ctx: MissionCtx) => Vec3 | null);
  label: string;
  /** Only these roles see it (default: everyone). */
  roles?: RoleId[];
}

export type Prompt = string | { text: string; progress: number };

export interface ObjectiveDef {
  id: string;
  /** HUD text: one string, or per role with `*` as the fallback and `solo` for a one-player run. */
  text: string | Record<string, string>;
  markers?: ObjectiveMarker[];
  /** A "press X" hint for this player right now (e.g. at their breach point), or null. With progress for hold-to-use. */
  prompt?: (ctx: MissionCtx, p: SimPlayer) => Prompt | null;
  start?: Action[];
  complete: Condition;
  onComplete?: Action[];
  /** Return a reason to fail the mission. */
  failIf?: (ctx: MissionCtx) => string | null;
  /** Players respawn at markers `${checkpoint}_1..4` when retrying from here. */
  checkpoint?: string;
  /** Needs at least this many players (solo runs skip it). */
  minPlayers?: number;
}

export interface MissionDef {
  id: string;
  name: string;
  summary: string;
  level: LevelSpec;
  /** Target completion time in seconds (shown on the results screen). */
  parTime: number;
  roles: { core: RoleDef[]; extra: RoleDef[] };
  /** Solo runs hold every core role: carry this instead of the first role's loadout. */
  soloLoadout?: Loadout;
  /** Built fresh per run (conditions hold state). */
  objectives(): ObjectiveDef[];
  /** Mission-wide fail conditions, checked every tick. */
  failIf?: (ctx: MissionCtx) => string | null;
}

export interface SpawnSpec {
  type: EnemyDef['id'];
  /** Marker name. */
  at: string;
  anchored?: boolean;
}
