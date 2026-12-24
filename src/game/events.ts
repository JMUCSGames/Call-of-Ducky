import type { Vec3 } from './player/motor';

/** Enemy ids start here so they never collide with practice-target ids. */
export const ENEMY_ID_BASE = 10000;

/**
 * Things that happened during a sim tick, for the view, HUD, audio and rumble.
 * The sim never reaches out to those systems directly. `slot` -1 means an enemy.
 */
export type SimEvent =
  | { type: 'shot'; slot: number; weapon: string; origin: Vec3; end: Vec3; hitNormal: Vec3 | null; tracer: boolean; surface: 'world' | 'target' | 'player' | null; enemy?: number }
  | { type: 'hit'; slot: number; head: boolean; kill: boolean; damage: number; friendly: boolean }
  /** Damage dealt by `slot` to one target (practice target or enemy). */
  | { type: 'damage'; slot: number; target: number; amount: number; health: number; maxHealth: number; head: boolean; kill: boolean; heavy: boolean }
  | { type: 'dryFire'; slot: number }
  | { type: 'reload'; slot: number; empty: boolean }
  | { type: 'swap'; slot: number }
  | { type: 'melee'; slot: number; hit: boolean }
  | { type: 'throw'; slot: number; pos?: Vec3 }
  | { type: 'explosion'; pos: Vec3; radius: number }
  /** A player took damage from `from` (enemy or, with friendly fire, a teammate). */
  | { type: 'playerHit'; slot: number; amount: number; from: Vec3; friendly: boolean }
  | { type: 'downed'; slot: number }
  | { type: 'revived'; slot: number; by: number }
  | { type: 'died'; slot: number }
  | { type: 'respawned'; slot: number }
  | { type: 'ping'; slot: number; kind: 'enemy' | 'location'; pos: Vec3 }
  | { type: 'resupply'; slot: number }
  | { type: 'wave'; wave: number; total: number; phase: 'incoming' | 'cleared' }
  | { type: 'missionEnd'; won: boolean; reason?: string }
  /** A mission objective started or was completed. */
  | { type: 'objective'; index: number; id: string; phase: 'start' | 'complete' }
  /** Radio line / instruction. `slot` set: only that player sees it. */
  | { type: 'message'; text: string; seconds: number; slot?: number }
  /** A door opened (`breach`: blown in by a team) or a gate opened/closed. */
  | { type: 'door'; id: string; pos: Vec3; open: boolean; breach: boolean }
  /** A drone strike was called in; it lands after `delay` seconds. */
  | { type: 'strike'; slot: number; pos: Vec3; delay: number }
  /** A buried mine was spotted from the drone. */
  | { type: 'mineRevealed'; slot: number; pos: Vec3 }
  /** Hacking minigame: a beat hit, a wrong press, or the upload finished. */
  | { type: 'hack'; slot: number; result: 'hit' | 'miss' | 'done' }
  /** Launched (or landed) the recon drone. */
  | { type: 'drone'; slot: number; on: boolean }
  | { type: 'hostageHit'; id: number; by: number; killed: boolean }
  | { type: 'slowMo'; seconds: number; scale: number }
  /** Got into (`on`) or out of a vehicle or mounted gun. */
  | { type: 'vehicle'; slot: number; vehicle: number; on: boolean }
  | { type: 'vehicleDestroyed'; id: number; pos: Vec3 }
  | { type: 'healThrow'; slot: number }
  | { type: 'buildMode'; slot: number; on: boolean }
  | { type: 'built'; slot: number; pos: Vec3 }
  | { type: 'blockBroken'; pos: Vec3; half: Vec3; built: boolean }
  | { type: 'bricks'; slot: number; n: number; pos: Vec3 }
  | { type: 'healCloud'; pos: Vec3; radius: number }
  | { type: 'powerup'; slot: number; kind: 'healBomb'; pos: Vec3 };
