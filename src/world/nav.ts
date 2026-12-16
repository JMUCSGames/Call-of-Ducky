import { init, NavMeshQuery, type NavMesh } from '@recast-navigation/core';
import { generateSoloNavMesh } from '@recast-navigation/generators';
import type { Vec3 } from '../game/player/motor';

let ready: Promise<void> | null = null;

/** Load the Recast WASM module once. Must resolve before building a navmesh. */
export function initNav(): Promise<void> {
  ready ??= init();
  return ready;
}

/** Cell size of the navmesh voxelization, meters. */
const CS = 0.2;
const CH = 0.1;

/** The walker the navmesh is built for (matches the player/enemy capsule). */
export const NAV_AGENT = { radius: 0.4, height: 1.8, climb: 0.38, slope: 45 } as const;

/**
 * Navigation mesh for AI (PLAN.md §1): built once per level from its static
 * triangles, queried for paths and for the nearest walkable point.
 * Queries are deterministic; random points come from the sim's own RNG.
 */
export class Nav {
  private readonly navMesh: NavMesh;
  private readonly query: NavMeshQuery;
  private readonly extents = { x: 1.5, y: 3, z: 1.5 };

  constructor(positions: ArrayLike<number>, indices: ArrayLike<number>) {
    const result = generateSoloNavMesh(positions, indices, {
      cs: CS,
      ch: CH,
      walkableRadius: Math.ceil(NAV_AGENT.radius / CS),
      walkableHeight: Math.ceil(NAV_AGENT.height / CH),
      walkableClimb: Math.floor(NAV_AGENT.climb / CH),
      walkableSlopeAngle: NAV_AGENT.slope,
      maxEdgeLen: 40,
      maxSimplificationError: 1.1,
      minRegionArea: 8,
      detailSampleDist: 6,
      detailSampleMaxError: 1,
    });
    if (!result.success) throw new Error(`Navmesh build failed: ${result.error}`);
    this.navMesh = result.navMesh;
    this.query = new NavMeshQuery(result.navMesh);
  }

  /** Nearest walkable point within a small box around `p`, or null. */
  closest(p: Vec3, halfExtents: Vec3 = this.extents): Vec3 | null {
    const r = this.query.findClosestPoint(p, { halfExtents });
    if (!r.success || !r.polyRef) return null;
    return { x: r.point.x, y: r.point.y, z: r.point.z };
  }

  /** Corner points from `from` to `to` (both snapped to the mesh), or null if unreachable. */
  path(from: Vec3, to: Vec3): Vec3[] | null {
    const r = this.query.computePath(from, to, { halfExtents: this.extents });
    if (!r.success || r.path.length === 0) return null;
    const path = r.path.map((v) => ({ x: v.x, y: v.y, z: v.z }));
    // Recast returns a partial path to the closest reachable point when the goal
    // is cut off; treat that as unreachable.
    const end = path[path.length - 1]!;
    if (Math.hypot(end.x - to.x, end.z - to.z) > 1.2 || Math.abs(end.y - to.y) > 1.5) return null;
    return path;
  }

  dispose(): void {
    this.query.destroy();
    this.navMesh.destroy();
  }
}

/** Length of a polyline. */
export function pathLength(path: Vec3[]): number {
  let len = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    len += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  return len;
}
