import type { Vec3 } from './player/motor';

/** Healing bomb (ADDONS.md power-up): thrown with Tactical (LB / H), bursts into a healing cloud. */
export const HEAL_BOMB = {
  /** Most a player can carry; everyone starts with one. */
  max: 2,
  start: 1,
  fuse: 0.9,
  throwSpeed: 9,
  throwUp: 2.5,
  /** The cloud: radius (m), how long it lasts (s), and health per second for anyone friendly inside. */
  radius: 4,
  duration: 8,
  healRate: 40,
  /** Pickups come back this long after being taken. */
  respawn: 40,
  pickupRange: 1.3,
} as const;

export type PowerUpKind = 'healBomb';

/** A pickup in the world (taken by walking over it). */
export interface PowerUp {
  id: number;
  kind: PowerUpKind;
  pos: Vec3;
  /** Seconds until it's back; 0 = there to take. */
  respawn: number;
}

/** A healing cloud: heals the thrower's side, pauses bleed-out for anyone downed in it. */
export interface HealCloud {
  id: number;
  pos: Vec3;
  radius: number;
  left: number;
  duration: number;
  owner: number;
  /** The thrower's team (Battle); everyone is on team 0 elsewhere. */
  team: number;
}

export function inCloud(c: HealCloud, p: Vec3): boolean {
  return Math.hypot(p.x - c.pos.x, p.z - c.pos.z) < c.radius && p.y > c.pos.y - 1.5 && p.y < c.pos.y + 3;
}
