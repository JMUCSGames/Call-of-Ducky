import type { Vec3 } from './player/motor';

/**
 * Controller aim assist (PLAN.md §4.3). Three parts:
 *  - friction: look slows down while the crosshair is over a target
 *  - rotation: when you strafe, the view turns a little to stay on the target
 *  - ADS snap: starting to aim near a target pulls the view toward it
 * Pure functions of sim state, so they stay deterministic.
 */
export const ASSIST = {
  /** "Bubble" around a target's chest, meters. Bigger = stickier at range. */
  radius: 1.3,
  adsRadius: 1.7,
  maxDistance: 70,
  /** Look speed multiplier at the center of the bubble. */
  friction: 0.4,
  adsFriction: 0.28,
  /** Fraction of the angle change from your own movement that's compensated. */
  rotation: 0.6,
  /** ADS snap: cone (degrees) and per-tick pull fraction while ADS is coming up. */
  snapAngle: 10,
  snapPull: 0.2,
} as const;

/** Per-player strength settings (PLAN.md §4.3), picked in the lobby or pause menu. */
export const ASSIST_LEVELS = [
  { name: 'Off', value: 0 },
  { name: 'Low', value: 0.5 },
  { name: 'Standard', value: 1 },
  { name: 'High', value: 1.5 },
  { name: 'Max', value: 2 },
] as const;
export const DEFAULT_ASSIST_LEVEL = 2; // Standard

/** Bubble size multiplier for an assist strength (0–2). */
export function assistBubble(level: number): number {
  return 0.6 + 0.4 * level;
}

export interface AssistTarget {
  center: Vec3;
}

export interface AssistResult {
  target: AssistTarget;
  /** 0 at the bubble edge, 1 dead center. */
  strength: number;
  /** Yaw/pitch that would aim exactly at the target. */
  yaw: number;
  pitch: number;
}

/** Yaw/pitch from `eye` toward `p` (three.js convention). */
export function anglesTo(eye: Vec3, p: Vec3): { yaw: number; pitch: number; dist: number } {
  const dx = p.x - eye.x;
  const dy = p.y - eye.y;
  const dz = p.z - eye.z;
  const flat = Math.hypot(dx, dz);
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, flat), dist: Math.hypot(flat, dy) };
}

export function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Best target inside its assist bubble around the current view direction.
 * `visible` lets the caller rule out targets behind walls.
 */
export function findAssistTarget(
  eye: Vec3,
  yaw: number,
  pitch: number,
  targets: readonly AssistTarget[],
  ads: number,
  visible: (t: AssistTarget) => boolean,
  bubbleScale = 1,
): AssistResult | null {
  const radius = (ASSIST.radius + (ASSIST.adsRadius - ASSIST.radius) * ads) * bubbleScale;
  let best: AssistResult | null = null;
  for (const t of targets) {
    const a = anglesTo(eye, t.center);
    if (a.dist > ASSIST.maxDistance || a.dist < 0.5) continue;
    const cone = Math.atan(radius / a.dist);
    const off = Math.hypot(angleDiff(a.yaw, yaw), angleDiff(a.pitch, pitch));
    if (off >= cone) continue;
    const strength = 1 - off / cone;
    if (best && strength <= best.strength) continue;
    if (!visible(t)) continue;
    best = { target: t, strength, yaw: a.yaw, pitch: a.pitch };
  }
  return best;
}

/** Multiplier for look input this tick. */
export function frictionScale(hit: AssistResult | null, ads: number, level = 1): number {
  if (!hit) return 1;
  const f = ASSIST.friction + (ASSIST.adsFriction - ASSIST.friction) * ads;
  return Math.max(0.12, 1 + (f - 1) * hit.strength * Math.min(level, 1.6));
}

/**
 * Rotation that cancels part of the angle change caused by moving from
 * `eyeBefore` to `eyeAfter` while looking near `target`.
 */
export function rotationAssist(eyeBefore: Vec3, eyeAfter: Vec3, hit: AssistResult, level = 1): { yaw: number; pitch: number } {
  const a = anglesTo(eyeBefore, hit.target.center);
  const b = anglesTo(eyeAfter, hit.target.center);
  const k = Math.min(0.95, ASSIST.rotation * hit.strength * level);
  return { yaw: angleDiff(b.yaw, a.yaw) * k, pitch: angleDiff(b.pitch, a.pitch) * k };
}
