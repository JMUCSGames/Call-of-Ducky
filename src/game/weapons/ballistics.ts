import type { Rng } from '../../core/rng';
import type { Vec3 } from '../player/motor';

const DEG = Math.PI / 180;

/** View direction for yaw/pitch (radians), three.js convention: yaw 0 looks down -Z. */
export function viewDir(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}

/**
 * Random direction inside a cone of half-angle `spreadDeg` around (yaw, pitch).
 * Uniform over the cone's disc (sqrt for even density), using the sim's seeded RNG.
 */
export function spreadDir(yaw: number, pitch: number, spreadDeg: number, rng: Rng): Vec3 {
  if (spreadDeg <= 0) return viewDir(yaw, pitch);
  const r = Math.sqrt(rng.next()) * spreadDeg * DEG;
  const theta = rng.next() * Math.PI * 2;
  return viewDir(yaw + Math.cos(theta) * r, pitch + Math.sin(theta) * r);
}

/** Linear damage falloff between falloffStart and falloffEnd. */
export function damageAt(
  distance: number,
  w: { damage: number; minDamage: number; falloffStart: number; falloffEnd: number },
): number {
  if (distance <= w.falloffStart) return w.damage;
  if (distance >= w.falloffEnd) return w.minDamage;
  const t = (distance - w.falloffStart) / (w.falloffEnd - w.falloffStart);
  return w.damage + (w.minDamage - w.damage) * t;
}

/** Explosion damage: full inside the inner radius, linear to zero at the edge. */
export function explosionDamage(distance: number, radius: number, inner: number, max: number): number {
  if (distance >= radius) return 0;
  if (distance <= inner) return max;
  return max * (1 - (distance - inner) / (radius - inner));
}

/** Long-range rounds (weapons with a `velocity`): gravity drop and wind drift. */
export const BALLISTIC = {
  gravity: 9.81,
  /** Game-y wind push: meters of drift per (m/s crosswind × s of flight). */
  windScale: 0.6,
} as const;

/** Horizontal unit vector to the right of a direction (zero if it points straight up/down). */
export function rightOf(dir: Vec3): { x: number; z: number } {
  const len = Math.hypot(dir.x, dir.z);
  return len < 1e-6 ? { x: 0, z: 0 } : { x: -dir.z / len, z: dir.x / len };
}

/**
 * How far a round falls and drifts over `distance` meters: drop in meters
 * (down), drift in meters (to the right for positive `crosswind`).
 */
export function bulletOffset(distance: number, velocity: number, crosswind: number): { drop: number; drift: number } {
  const t = distance / velocity;
  return { drop: 0.5 * BALLISTIC.gravity * t * t, drift: crosswind * t * BALLISTIC.windScale };
}

/**
 * Holdover in milliradians for a target at `distance`: aim this many mils up
 * and this many to the left (negative = right) to hit it. What a spotter reads out.
 */
export function holdMils(distance: number, velocity: number, crosswind: number): { up: number; left: number } {
  if (distance <= 0) return { up: 0, left: 0 };
  const o = bulletOffset(distance, velocity, crosswind);
  return { up: (o.drop / distance) * 1000, left: (o.drift / distance) * 1000 };
}
