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
