import type { Vec3 } from '../game/player/motor';
import type { LevelBox } from './level';
import type { Nav } from './nav';

/**
 * A spot an enemy can take cover at. Low cover (under 1.4 m): crouch to hide,
 * stand up to shoot. Tall cover: hide beside it, step out past the edge (`peek`)
 * to shoot; spots in the middle of a long wall have no peek (for reloading or
 * falling back).
 */
export interface CoverPoint {
  pos: Vec3;
  /** Horizontal unit vector pointing away from the cover (toward where the user stands). */
  normal: { x: number; z: number };
  low: boolean;
  peek: Vec3 | null;
}

/** Distance from the cover face to the standing spot. */
const OFFSET = 0.75;

/** Cover points around every upright box from 0.9 m tall, snapped to the navmesh. */
export function generateCover(boxes: LevelBox[], nav: Nav): CoverPoint[] {
  const out: CoverPoint[] = [];
  const add = (p: CoverPoint) => {
    if (out.some((o) => Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z) < 0.7)) return;
    out.push(p);
  };
  const snap = (x: number, y: number, z: number): Vec3 | null => {
    const q = nav.closest({ x, y, z }, { x: 0.5, y: 0.6, z: 0.5 });
    if (!q || Math.hypot(q.x - x, q.z - z) > 0.3 || Math.abs(q.y - y) > 0.45) return null;
    return q;
  };

  for (const b of boxes) {
    if (b.yaw === null) continue;
    const height = b.half.y * 2;
    const bottom = b.pos.y - b.half.y;
    if (height < 0.9 || Math.abs(bottom) > 0.3) continue;
    const low = height < 1.4;
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    // Box local X and Z axes in world space (rotation about Y).
    const ax = { x: c, z: -s };
    const az = { x: s, z: c };
    const faces = [
      { n: ax, depth: b.half.x, t: az, len: b.half.z },
      { n: { x: -ax.x, z: -ax.z }, depth: b.half.x, t: az, len: b.half.z },
      { n: az, depth: b.half.z, t: ax, len: b.half.x },
      { n: { x: -az.x, z: -az.z }, depth: b.half.z, t: ax, len: b.half.x },
    ];
    for (const f of faces) {
      if (f.len * 2 < 0.8 || f.len > 15) continue; // skip slivers and the perimeter wall
      const cx = b.pos.x + f.n.x * (f.depth + OFFSET);
      const cz = b.pos.z + f.n.z * (f.depth + OFFSET);
      const at = (t: number) => snap(cx + f.t.x * t, bottom, cz + f.t.z * t);
      if (low) {
        const span = Math.max(0, f.len - 0.4);
        const n = Math.max(1, Math.floor((span * 2) / 1.2) + 1);
        for (let i = 0; i < n; i++) {
          const t = n === 1 ? 0 : -span + (2 * span * i) / (n - 1);
          const p = at(t);
          if (p) add({ pos: p, normal: f.n, low, peek: p });
        }
      } else {
        for (const end of [-1, 1]) {
          const p = at(end * Math.max(0, f.len - 0.45));
          if (p) add({ pos: p, normal: f.n, low, peek: at(end * (f.len + 0.6)) });
        }
        if (f.len * 2 > 2.4) {
          for (let t = -f.len + 1.6; t < f.len - 1.2; t += 1.6) {
            const p = at(t);
            if (p) add({ pos: p, normal: f.n, low, peek: null });
          }
        }
      }
    }
  }
  return out;
}
