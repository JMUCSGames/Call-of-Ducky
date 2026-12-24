/**
 * Enemy and difficulty tuning (PLAN.md §5, §6). Pure data. Angles in degrees,
 * times in seconds, distances in meters.
 */
export interface EnemyDef {
  id: 'rifleman' | 'heavy';
  name: string;
  health: number;
  /** Multiplier on the player walk speed when running (patrol walks at about half). */
  speed: number;
  /** Armored: drawn bulkier and darker; pushes forward instead of using cover. */
  heavy: boolean;
  grenades: number;
  /** Preferred distance to the target. */
  range: [number, number];
  weapon: {
    damage: number;
    rpm: number;
    /** Rounds per burst (inclusive range). */
    burst: [number, number];
    /** Pause between bursts. */
    burstPause: [number, number];
    magSize: number;
    reloadTime: number;
    /** Base cone half-angle; scaled by difficulty, distance and target motion. */
    spread: number;
    range: number;
  };
}

export const ENEMIES: Record<EnemyDef['id'], EnemyDef> = {
  rifleman: {
    id: 'rifleman',
    name: 'Rifleman',
    health: 100,
    speed: 0.95,
    heavy: false,
    grenades: 1,
    range: [10, 24],
    weapon: { damage: 12, rpm: 480, burst: [3, 6], burstPause: [0.45, 1.1], magSize: 30, reloadTime: 2.2, spread: 2.1, range: 90 },
  },
  heavy: {
    id: 'heavy',
    name: 'Heavy',
    health: 300,
    speed: 0.7,
    heavy: true,
    grenades: 0,
    range: [6, 16],
    weapon: { damage: 10, rpm: 620, burst: [8, 14], burstPause: [0.8, 1.6], magSize: 60, reloadTime: 3.4, spread: 3.0, range: 70 },
  },
};

export type DifficultyId = 'recruit' | 'veteran' | 'hardmode';

export interface DifficultyDef {
  id: DifficultyId;
  name: string;
  /** Multiplies enemy spread (higher = less accurate). */
  spreadMult: number;
  damageMult: number;
  /** Seconds from first spotting a player to the first shot. */
  reaction: number;
  /** Multiplies enemy count per wave. */
  countMult: number;
  /** Enemies allowed to shoot at once, before adding one per player. */
  shooters: number;
  grenadeCooldown: number;
  /** Seconds a downed player lasts (shortened slightly per extra player). */
  bleedOut: number;
  friendlyFire: boolean;
  /** Players' recoil is a brief kick that always settles back, even while firing: no lasting climb. */
  steadyAim: boolean;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyDef> = {
  recruit: { id: 'recruit', name: 'Recruit', spreadMult: 1.5, damageMult: 0.6, reaction: 1.0, countMult: 0.8, shooters: 1, grenadeCooldown: 16, bleedOut: 35, friendlyFire: false, steadyAim: true },
  veteran: { id: 'veteran', name: 'Veteran', spreadMult: 1.05, damageMult: 0.85, reaction: 0.65, countMult: 1, shooters: 2, grenadeCooldown: 10, bleedOut: 25, friendlyFire: false, steadyAim: false },
  hardmode: { id: 'hardmode', name: 'Hardmode', spreadMult: 0.8, damageMult: 1.1, reaction: 0.45, countMult: 1.2, shooters: 3, grenadeCooldown: 7, bleedOut: 15, friendlyFire: true, steadyAim: false },
};
