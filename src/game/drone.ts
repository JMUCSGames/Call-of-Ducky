import type { PlayerCommand } from '../input/command';
import type { Vec3 } from './player/motor';

/** Recon drone tuning (Eye in the Sky). Distances in meters, times in seconds. */
export const DRONE = {
  altitude: 22,
  speed: 11,
  /** How far it can fly from its relay. */
  range: 65,
  minPitch: -1.5,
  maxPitch: -0.25,
  strikeDelay: 1.6,
  strikeRadius: 6,
  strikeInner: 2,
  strikeDamage: 240,
  charges: 3,
  /** Marking reveals mines this close to where you aim. */
  revealRadius: 3,
  /** Thermal: enemies and mines show up within this distance of the drone. */
  thermalRange: 90,
} as const;

/** A player's drone while they fly it. Their body stays at the relay. */
export interface DroneState {
  pos: Vec3;
  prev: Vec3;
  yaw: number;
  pitch: number;
  relay: Vec3;
}

/** A pad where a role can launch the drone. */
export interface DronePad {
  volume: string;
  roles: string[];
  relay: Vec3;
}

export interface Strike {
  slot: number;
  pos: Vec3;
  left: number;
}

export function launch(relay: Vec3, yaw: number): DroneState {
  const pos = { x: relay.x, y: relay.y + DRONE.altitude, z: relay.z };
  return { pos, prev: { ...pos }, yaw, pitch: -0.9, relay: { ...relay } };
}

/** Fly: left stick moves (relative to facing), right stick looks. Held inside its range. */
export function stepDrone(d: DroneState, cmd: PlayerCommand, dt: number, bounds?: [number, number, number, number]): void {
  d.prev = { ...d.pos };
  d.yaw += cmd.yawDelta;
  d.pitch = Math.max(DRONE.minPitch, Math.min(DRONE.maxPitch, d.pitch + cmd.pitchDelta));
  const fx = -Math.sin(d.yaw);
  const fz = -Math.cos(d.yaw);
  // Right of facing.
  const rx = -fz;
  const rz = fx;
  const v = DRONE.speed * dt;
  d.pos.x += (fx * cmd.moveY + rx * cmd.moveX) * v;
  d.pos.z += (fz * cmd.moveY + rz * cmd.moveX) * v;
  const dx = d.pos.x - d.relay.x;
  const dz = d.pos.z - d.relay.z;
  const r = Math.hypot(dx, dz);
  if (r > DRONE.range) {
    d.pos.x = d.relay.x + (dx / r) * DRONE.range;
    d.pos.z = d.relay.z + (dz / r) * DRONE.range;
  }
  if (bounds) {
    d.pos.x = Math.max(bounds[0], Math.min(bounds[2], d.pos.x));
    d.pos.z = Math.max(bounds[1], Math.min(bounds[3], d.pos.z));
  }
}

/** Buried mine (Eye in the Sky): invisible on foot until the drone marks it. */
export interface Mine {
  id: number;
  pos: Vec3;
  revealed: boolean;
  live: boolean;
}

export const MINE = {
  /** Steps closer than this set it off. */
  trigger: 1.2,
  radius: 4.5,
  inner: 1.5,
  damage: 150,
  /** A shot landing this close to a revealed mine sets it off. */
  shotRadius: 0.8,
} as const;

/** Distance from point p to the ray (origin, unit dir), or Infinity if it's behind. */
export function distToRay(p: Vec3, origin: Vec3, dir: Vec3, maxLen: number): number {
  const vx = p.x - origin.x;
  const vy = p.y - origin.y;
  const vz = p.z - origin.z;
  const t = vx * dir.x + vy * dir.y + vz * dir.z;
  if (t < 0 || t > maxLen) return Infinity;
  return Math.hypot(vx - dir.x * t, vy - dir.y * t, vz - dir.z * t);
}
