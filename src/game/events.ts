import type { Vec3 } from './player/motor';

/**
 * Things that happened during a sim tick, for the view, HUD, audio and rumble.
 * The sim never reaches out to those systems directly.
 */
export type SimEvent =
  | { type: 'shot'; slot: number; weapon: string; origin: Vec3; end: Vec3; hitNormal: Vec3 | null; tracer: boolean; surface: 'world' | 'target' | 'player' | null }
  | { type: 'hit'; slot: number; head: boolean; kill: boolean; damage: number; friendly: boolean }
  /** Damage dealt by `slot` to one target (one per target per shot/explosion). */
  | { type: 'damage'; slot: number; target: number; amount: number; health: number; maxHealth: number; head: boolean; kill: boolean }
  | { type: 'dryFire'; slot: number }
  | { type: 'reload'; slot: number; empty: boolean }
  | { type: 'swap'; slot: number }
  | { type: 'melee'; slot: number; hit: boolean }
  | { type: 'throw'; slot: number }
  | { type: 'explosion'; pos: Vec3; radius: number };
