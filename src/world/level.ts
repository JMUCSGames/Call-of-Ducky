import type { Vec3 } from '../game/player/motor';

/** An oriented box (yaw only, or a full rotation for ramps). */
export interface LevelBox {
  /** Center. */
  pos: Vec3;
  /** Half extents. */
  half: Vec3;
  /** Rotation as a quaternion. */
  rot: { x: number; y: number; z: number; w: number };
  /** Rotation about Y in radians, or null if the box is tilted (ramps). */
  yaw: number | null;
}

/**
 * Everything the simulation needs to know about a level: collision, navmesh
 * input, spawns and pickups. Plain data, no three.js, so the sim (and tests and,
 * later, a server) can load a level without rendering it.
 */
export interface LevelMarker {
  pos: Vec3;
  /** Facing, radians. */
  yaw: number;
}

/** A trigger box (yaw only). */
export type LevelVolume = LevelBox;

export interface LevelData {
  name: string;
  boxes: LevelBox[];
  /** Triangle soup for the navmesh (flat xyz positions, triangle indices). */
  navPositions: number[];
  navIndices: number[];
  playerSpawns: Vec3[];
  /** Places enemy squads come from (arena waves). */
  enemySpawns: Vec3[];
  ammoCrates: Vec3[];
  markers: Record<string, LevelMarker>;
  volumes: Record<string, LevelVolume>;
  /** Closed until a script opens them; not part of the navmesh. */
  doors: Record<string, LevelBox>;
  /**
   * Building mode (BUILDING.md): boxes that can be shot apart into brick piles,
   * by index into `boxes`. Empty unless the level turns building on; the sim
   * only uses them in the Bricks theme.
   */
  breakables: { box: number; color: string }[];
}
