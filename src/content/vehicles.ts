import type { Vec3 } from '../game/player/motor';
import { WEAPONS, type WeaponDef } from './weapons';

/**
 * Vehicles and fixed (mounted) weapons. Pure data: the sim reads these, the view
 * builds models from the same sizes. Local coordinates: origin on the ground under
 * the middle of the vehicle, forward = -Z (like a player's yaw), meters and radians.
 */
export type VehicleKind = 'jeep' | 'tank' | 'mg' | 'at';
export type MountedGunId = 'mg' | 'cannon' | 'rocket';

export interface SeatDef {
  /** Feet position of whoever sits here. */
  at: Vec3;
  /** Drives the vehicle (throttle and steering). */
  drives: boolean;
  /** Aims and fires the vehicle's gun. */
  gun: boolean;
  /** Seen and hittable (a jeep gunner standing in the back); otherwise inside the armor. */
  exposed: boolean;
  /** What the HUD prompt calls this seat. */
  label: string;
}

export interface VehicleDef {
  kind: VehicleKind;
  name: string;
  /** Collision box: center and half extents, local. Mobile ones ride 0.4 m up (curbs and ramps pass under). */
  box: { at: Vec3; half: Vec3 };
  mobile: boolean;
  /** m/s forward and backward. */
  maxSpeed: number;
  reverseSpeed: number;
  /** m/s² speeding up, braking, and rolling to a stop with no throttle. */
  accel: number;
  brake: number;
  drag: number;
  /** Turn rate at full steering, rad/s (cars need speed to turn; tanks pivot in place). */
  turnRate: number;
  pivot: boolean;
  /** Drives over people: anyone it may hurt who ends up under it while it's moving is crushed (tanks). */
  crushes: boolean;
  /** Hit points; Infinity = can't be destroyed (emplacements are cover). */
  health: number;
  /** Bullet damage taken × this; explosions × `blastMult`. */
  bulletMult: number;
  blastMult: number;
  seats: SeatDef[];
  gun: {
    id: MountedGunId;
    /** Pivot of the gun (where it turns), local. */
    pivot: Vec3;
    /** Barrel length: the muzzle is this far along the aim from the pivot. */
    barrel: number;
    /** Half-angle it can turn either side of the vehicle's forward, or null for all the way round. */
    arc: number | null;
    /** Turret turn speed toward where the gunner looks, rad/s (Infinity = moves with the look). */
    traverse: number;
    pitchMin: number;
    pitchMax: number;
  };
  /** How close (to the box edge) you must be to get in. */
  boardRange: number;
}

const DEG = Math.PI / 180;

export const VEHICLES: Record<VehicleKind, VehicleDef> = {
  jeep: {
    kind: 'jeep',
    name: 'Jeep',
    box: { at: { x: 0, y: 0.95, z: 0 }, half: { x: 1.0, y: 0.55, z: 2.15 } },
    mobile: true,
    maxSpeed: 17,
    reverseSpeed: 6,
    accel: 8,
    brake: 20,
    drag: 3,
    turnRate: 1.5,
    pivot: false,
    crushes: false,
    health: 500,
    bulletMult: 0.5,
    blastMult: 1,
    seats: [
      { at: { x: -0.45, y: 0.4, z: -0.3 }, drives: true, gun: false, exposed: false, label: 'drive the jeep' },
      { at: { x: 0, y: 1.0, z: 1.35 }, drives: false, gun: true, exposed: true, label: 'man the jeep gun' },
    ],
    gun: { id: 'mg', pivot: { x: 0, y: 2.25, z: 0.85 }, barrel: 1.0, arc: null, traverse: Infinity, pitchMin: -25 * DEG, pitchMax: 35 * DEG },
    boardRange: 1.6,
  },
  tank: {
    kind: 'tank',
    name: 'Tank',
    box: { at: { x: 0, y: 1.25, z: 0 }, half: { x: 1.7, y: 0.85, z: 3.2 } },
    mobile: true,
    maxSpeed: 7.5,
    reverseSpeed: 4,
    accel: 3.5,
    brake: 10,
    drag: 4,
    turnRate: 0.85,
    pivot: true,
    crushes: true,
    health: 1500,
    bulletMult: 0.04,
    blastMult: 0.75,
    seats: [{ at: { x: 0, y: 0.6, z: 0.4 }, drives: true, gun: true, exposed: false, label: 'drive the tank' }],
    gun: { id: 'cannon', pivot: { x: 0, y: 2.5, z: 0.3 }, barrel: 3.4, arc: null, traverse: 1.5, pitchMin: -8 * DEG, pitchMax: 22 * DEG },
    boardRange: 1.6,
  },
  mg: {
    kind: 'mg',
    name: 'Mounted MG',
    // The sandbag wall in front of the gunner is the collision; the gun sits on top of it.
    box: { at: { x: 0, y: 0.55, z: -0.95 }, half: { x: 1.3, y: 0.55, z: 0.35 } },
    mobile: false,
    maxSpeed: 0,
    reverseSpeed: 0,
    accel: 0,
    brake: 0,
    drag: 0,
    turnRate: 0,
    pivot: false,
    crushes: false,
    health: Infinity,
    bulletMult: 0,
    blastMult: 0,
    seats: [{ at: { x: 0, y: 0, z: 0 }, drives: false, gun: true, exposed: true, label: 'man the MG' }],
    gun: { id: 'mg', pivot: { x: 0, y: 1.3, z: -0.65 }, barrel: 1.0, arc: 75 * DEG, traverse: Infinity, pitchMin: -25 * DEG, pitchMax: 30 * DEG },
    boardRange: 1.4,
  },
  at: {
    kind: 'at',
    name: 'Rocket Launcher',
    box: { at: { x: 0, y: 0.55, z: -0.95 }, half: { x: 1.3, y: 0.55, z: 0.35 } },
    mobile: false,
    maxSpeed: 0,
    reverseSpeed: 0,
    accel: 0,
    brake: 0,
    drag: 0,
    turnRate: 0,
    pivot: false,
    crushes: false,
    health: Infinity,
    bulletMult: 0,
    blastMult: 0,
    seats: [{ at: { x: 0, y: 0, z: 0 }, drives: false, gun: true, exposed: true, label: 'use the rocket launcher' }],
    gun: { id: 'rocket', pivot: { x: 0, y: 1.35, z: -0.65 }, barrel: 1.2, arc: 70 * DEG, traverse: Infinity, pitchMin: -20 * DEG, pitchMax: 30 * DEG },
    boardRange: 1.4,
  },
};

/** Machine gun on emplacements and the jeep: fast, accurate, overheats instead of reloading. */
export const MOUNTED_MG: WeaponDef = {
  ...WEAPONS.rifle,
  id: 'mg',
  name: 'Mounted MG',
  rpm: 620,
  damage: 30,
  falloffStart: 60,
  falloffEnd: 160,
  minDamage: 22,
  range: 260,
  hipSpread: 1.0,
  adsSpread: 0.45,
  adsZoom: 1.6,
  rumble: [0.35, 0.45, 60],
};

/** Tank cannon and the fixed rocket launcher: one explosive round, then a reload. */
export const MOUNTED_CANNON: WeaponDef = {
  ...WEAPONS.rifle,
  id: 'cannon',
  name: 'Tank Cannon',
  fireMode: 'semi',
  rpm: 20,
  damage: 0,
  range: 300,
  hipSpread: 0.15,
  adsSpread: 0.1,
  adsZoom: 2.4,
  velocity: 160,
  rumble: [1, 0.8, 300],
};

export const MOUNTED_ROCKET: WeaponDef = {
  ...MOUNTED_CANNON,
  id: 'rocket',
  name: 'Rocket Launcher',
  velocity: 110,
  adsZoom: 2,
  rumble: [0.8, 0.6, 250],
};

export interface MountedGunDef {
  weapon: WeaponDef;
  /** Seconds between shots (cannon and rocket: the reload). */
  cooldown: number;
  /** MG: heat per shot, cooling per second (after `coolDelay`), and the lockout level. */
  heatPerShot: number;
  coolRate: number;
  coolDelay: number;
  /** Explosive rounds: blast radius, full-damage radius, max damage, extra damage to a vehicle hit directly. */
  blast: { radius: number; inner: number; max: number; direct: number } | null;
}

export const MOUNTED_GUNS: Record<MountedGunId, MountedGunDef> = {
  mg: { weapon: MOUNTED_MG, cooldown: 60 / MOUNTED_MG.rpm, heatPerShot: 0.03, coolRate: 0.45, coolDelay: 0.3, blast: null },
  cannon: { weapon: MOUNTED_CANNON, cooldown: 3, heatPerShot: 0, coolRate: 0, coolDelay: 0, blast: { radius: 6, inner: 1.8, max: 230, direct: 420 } },
  rocket: { weapon: MOUNTED_ROCKET, cooldown: 4, heatPerShot: 0, coolRate: 0, coolDelay: 0, blast: { radius: 4.5, inner: 1.2, max: 180, direct: 520 } },
};

/** Every gun the sim can emit a shot event for, by id (hand-held and mounted). */
export function shotWeapon(id: string): WeaponDef | undefined {
  return (WEAPONS as Record<string, WeaponDef>)[id] ?? (Object.values(MOUNTED_GUNS).find((g) => g.weapon.id === id)?.weapon);
}

/** Level markers that place vehicles: `jeep_a`, `tank_b`, `mg_hill`, `at_a2` (… `_a` / `_b` = that team's). */
export function vehicleMarker(name: string): { kind: VehicleKind; team: number } | null {
  const m = /^(jeep|tank|mg|at)_([a-z0-9]+)$/.exec(name);
  if (!m) return null;
  const tag = m[2]!;
  const team = /^a\d*$/.test(tag) ? 0 : /^b\d*$/.test(tag) ? 1 : -1;
  return { kind: m[1] as VehicleKind, team };
}
