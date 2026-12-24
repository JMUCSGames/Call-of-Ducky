import type { LevelBox, LevelData } from '../world/level';
import { RAPIER } from '../world/physics';
import type { Vec3 } from './player/motor';

/** Building mode (BUILDING.md): Bricks theme, levels that turn it on. */
export const BUILD = {
  /** Most bricks a player can carry. */
  maxBricks: 120,
  everyoneStarts: 8,
  /** How far away you can place a block (from the eye). */
  reach: 5,
  pickupRange: 1.3,
  /** Level blocks: health from size, clamped. */
  hpBase: 80,
  hpPerM3: 50,
  hpMax: 500,
  /** Explosions hurt blocks this much more than people (they're made for knocking things down). */
  blastMult: 2.5,
} as const;

/** Shapes a player can build (sizes in meters: width across, height, depth toward you). */
export const BUILD_SHAPES = [
  { id: 'brick', name: 'Brick', size: { x: 2, y: 1, z: 1 }, cost: 4, hp: 140 },
  { id: 'wall', name: 'Wall', size: { x: 2, y: 2, z: 0.5 }, cost: 6, hp: 180 },
  { id: 'step', name: 'Step', size: { x: 2, y: 0.5, z: 2 }, cost: 6, hp: 180 },
] as const;
export type BuildShape = (typeof BUILD_SHAPES)[number];

/** Something that can be broken: a level block, or one a player built. */
export interface BrickBlock {
  id: number;
  box: LevelBox;
  hp: number;
  maxHp: number;
  /** Bricks it falls apart into. */
  bricks: number;
  alive: boolean;
  /** Placed by a player (else part of the level: `levelIndex` is its box). */
  built: boolean;
  levelIndex: number;
  /** Theme color key (level blocks) or a brick color index (built ones). */
  color: string;
  collider: RAPIER.Collider | null;
}

export interface BrickPile {
  id: number;
  pos: Vec3;
  bricks: number;
}

/** Where a player's block would go this tick (for the ghost), or null when not building. */
export interface BuildSpot {
  shape: number;
  pos: Vec3;
  yaw: number;
  ok: boolean;
}

/** A player's building state. */
export interface PlayerBuild {
  on: boolean;
  shape: number;
  /** Extra quarter turns on top of facing the player. */
  turn: number;
  spot: BuildSpot | null;
}

/** World-space footprint corners test: does box `a`'s top hold up box `b` (b resting on a)? */
function supports(a: LevelBox, b: LevelBox): boolean {
  const aTop = a.pos.y + a.half.y;
  const bBottom = b.pos.y - b.half.y;
  if (Math.abs(aTop - bBottom) > 0.08) return false;
  const ra = Math.hypot(a.half.x, a.half.z);
  const rb = Math.hypot(b.half.x, b.half.z);
  // Cheap overlap test on the footprints' bounding circles, then axis-aligned bounds of the yaw boxes.
  if (Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) > ra + rb) return false;
  const ext = (q: LevelBox) => {
    const yaw = q.yaw ?? 0;
    const c = Math.abs(Math.cos(yaw));
    const s = Math.abs(Math.sin(yaw));
    return { x: q.half.x * c + q.half.z * s, z: q.half.x * s + q.half.z * c };
  };
  const ea = ext(a);
  const eb = ext(b);
  return Math.abs(a.pos.x - b.pos.x) < ea.x + eb.x - 0.05 && Math.abs(a.pos.z - b.pos.z) < ea.z + eb.z - 0.05;
}

const yawQuat = (yaw: number) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });

/**
 * The breakable world: level blocks get health and their own collider handle
 * (the sim already made the collider), built blocks get new fixed colliders.
 * Broken blocks drop a pile of bricks where they stood; blocks left resting on
 * nothing fall apart too.
 */
export class Building {
  readonly blocks: BrickBlock[] = [];
  readonly piles: BrickPile[] = [];
  /** Bumped on every change, so the renderer knows when to rebuild. */
  version = 0;
  private nextPile = 1;
  private readonly byCollider = new Map<number, BrickBlock>();
  /** Every level box's collider (supports can be unbreakable boxes too). */
  private readonly solid: LevelBox[];

  constructor(
    private readonly world: RAPIER.World,
    level: LevelData,
    colliders: RAPIER.Collider[],
  ) {
    this.solid = level.boxes;
    for (const b of level.breakables) {
      const box = level.boxes[b.box]!;
      const vol = 8 * box.half.x * box.half.y * box.half.z;
      const block: BrickBlock = {
        id: this.blocks.length,
        box,
        hp: 0,
        maxHp: Math.min(BUILD.hpMax, Math.round(BUILD.hpBase + vol * BUILD.hpPerM3)),
        bricks: Math.max(2, Math.min(30, Math.round(vol * 3))),
        alive: true,
        built: false,
        levelIndex: b.box,
        color: b.color,
        collider: colliders[b.box] ?? null,
      };
      block.hp = block.maxHp;
      this.blocks.push(block);
      if (block.collider) this.byCollider.set(block.collider.handle, block);
    }
  }

  blockFor(collider: RAPIER.Collider): BrickBlock | undefined {
    const b = this.byCollider.get(collider.handle);
    return b?.alive ? b : undefined;
  }

  /** Bullets and blasts. Returns every block that came down (it, and anything it held up). */
  damage(b: BrickBlock, amount: number): BrickBlock[] {
    if (!b.alive || amount <= 0) return [];
    b.hp -= amount;
    if (b.hp > 0) return [];
    return this.breakBlock(b);
  }

  /** Blocks within `radius` of a blast, hurt by how close their nearest point is. Returns the broken ones. */
  blast(pos: Vec3, radius: number, inner: number, max: number): BrickBlock[] {
    const broke: BrickBlock[] = [];
    for (const b of this.blocks) {
      if (!b.alive) continue;
      const d = distToBox(pos, b.box);
      if (d > radius) continue;
      const f = d <= inner ? 1 : 1 - (d - inner) / (radius - inner);
      broke.push(...this.damage(b, max * f * BUILD.blastMult));
    }
    return broke;
  }

  /** Break a block now: its collider goes, it drops bricks, and anything it held up comes down too. */
  breakBlock(b: BrickBlock): BrickBlock[] {
    const fallen: BrickBlock[] = [];
    const queue = [b];
    while (queue.length) {
      const cur = queue.shift()!;
      if (!cur.alive) continue;
      cur.alive = false;
      if (cur.collider) {
        this.byCollider.delete(cur.collider.handle);
        this.world.removeCollider(cur.collider, false);
        cur.collider = null;
      }
      fallen.push(cur);
      this.dropPile(cur);
      // Whatever rested on it, with nothing else under it, falls apart too.
      for (const o of this.blocks) {
        if (!o.alive || !supports(cur.box, o.box)) continue;
        const held = this.solid.some((s, i) => s !== cur.box && !this.isBrokenLevelBox(i) && supports(s, o.box)) || this.blocks.some((x) => x.alive && x.built && x !== o && supports(x.box, o.box));
        if (!held) queue.push(o);
      }
    }
    this.version++;
    return fallen;
  }

  private isBrokenLevelBox(i: number): boolean {
    return this.blocks.some((b) => !b.built && b.levelIndex === i && !b.alive);
  }

  private dropPile(b: BrickBlock): void {
    const base = { x: b.box.pos.x, y: b.box.pos.y - b.box.half.y + 0.1, z: b.box.pos.z };
    const ground = this.world.castRay(new RAPIER.Ray(base, { x: 0, y: -1, z: 0 }), 30, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC);
    const y = ground ? base.y - ground.timeOfImpact : 0;
    // Merge into a pile already right there.
    const near = this.piles.find((p) => Math.hypot(p.pos.x - base.x, p.pos.z - base.z) < 1 && Math.abs(p.pos.y - y) < 0.5);
    if (near) near.bricks += b.bricks;
    else this.piles.push({ id: this.nextPile++, pos: { x: base.x, y, z: base.z }, bricks: b.bricks });
  }

  /** Take bricks from a pile (as many as fit). Returns how many. */
  take(pile: BrickPile, room: number): number {
    const n = Math.min(room, pile.bricks);
    pile.bricks -= n;
    if (pile.bricks <= 0) this.piles.splice(this.piles.indexOf(pile), 1);
    if (n > 0) this.version++;
    return n;
  }

  /** Piles left in the air by a block breaking under them drop to whatever is below. */
  settlePiles(): void {
    for (const p of this.piles) {
      const from = { x: p.pos.x, y: p.pos.y + 0.1, z: p.pos.z };
      const hit = this.world.castRay(new RAPIER.Ray(from, { x: 0, y: -1, z: 0 }), 30, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC);
      const y = hit ? from.y - hit.timeOfImpact : 0;
      if (y < p.pos.y - 0.05) {
        p.pos.y = y;
        this.version++;
      }
    }
  }

  /**
   * Where a block would go for someone looking along `dir` from `eye`: on the
   * surface they look at (beside it, if they look at a wall), resting on the
   * ground, turned to face them. `exclude`: their own body.
   */
  findSpot(eye: Vec3, dir: Vec3, facing: number, shapeIndex: number, turn: number, bounds: [number, number, number, number] | null, exclude?: RAPIER.RigidBody): BuildSpot {
    const shape = BUILD_SHAPES[shapeIndex]!;
    const yaw = Math.round(facing / (Math.PI / 2)) * (Math.PI / 2) + turn * (Math.PI / 2);
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC;
    const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(eye, dir), BUILD.reach, true, flags, undefined, undefined, exclude);
    let x: number;
    let z: number;
    let top: number | null = null;
    // Depth along the direction you look, so walls stand across your view.
    const depth = Math.abs(Math.cos(yaw - facing)) > 0.5 ? shape.size.z : shape.size.x;
    if (hit) {
      const t = hit.timeOfImpact;
      const p = { x: eye.x + dir.x * t, y: eye.y + dir.y * t, z: eye.z + dir.z * t };
      if (hit.normal.y > 0.7) {
        x = p.x;
        z = p.z;
        top = p.y;
      } else {
        x = p.x + hit.normal.x * (depth / 2 + 0.02);
        z = p.z + hit.normal.z * (depth / 2 + 0.02);
      }
    } else {
      x = eye.x + dir.x * BUILD.reach;
      z = eye.z + dir.z * BUILD.reach;
    }
    x = Math.round(x * 2) / 2;
    z = Math.round(z * 2) / 2;
    if (top === null) {
      const from = { x, y: hit ? eye.y + dir.y * hit.timeOfImpact + 0.05 : eye.y, z };
      const g = this.world.castRay(new RAPIER.Ray(from, { x: 0, y: -1, z: 0 }), 6, true, flags | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC);
      top = g ? from.y - g.timeOfImpact : null;
    }
    const pos = { x, y: (top ?? 0) + shape.size.y / 2, z };
    let ok = top !== null;
    if (ok && bounds) ok = x > bounds[0] + 1 && x < bounds[2] - 1 && z > bounds[1] + 1 && z < bounds[3] - 1;
    if (ok) {
      // Anything in the way (people, walls, other blocks)? The ground under it doesn't count.
      const s = new RAPIER.Cuboid(shape.size.x / 2 - 0.03, shape.size.y / 2 - 0.03, shape.size.z / 2 - 0.03);
      this.world.intersectionsWithShape({ x: pos.x, y: pos.y + 0.01, z: pos.z }, yawQuat(yaw), s, () => {
        ok = false;
        return false;
      }, flags);
    }
    return { shape: shapeIndex, pos, yaw, ok };
  }

  /** Put a block down at a spot found by `findSpot`. */
  place(spot: BuildSpot): BrickBlock {
    const shape = BUILD_SHAPES[spot.shape]!;
    const half = { x: shape.size.x / 2, y: shape.size.y / 2, z: shape.size.z / 2 };
    const rot = yawQuat(spot.yaw);
    const collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setTranslation(spot.pos.x, spot.pos.y, spot.pos.z).setRotation(rot));
    const block: BrickBlock = {
      id: this.blocks.length,
      box: { pos: { ...spot.pos }, half, rot, yaw: spot.yaw },
      hp: shape.hp,
      maxHp: shape.hp,
      bricks: shape.cost,
      alive: true,
      built: true,
      levelIndex: -1,
      color: String(this.blocks.filter((b) => b.built).length % 5),
      collider,
    };
    this.blocks.push(block);
    this.byCollider.set(collider.handle, block);
    this.version++;
    return block;
  }
}

/** Distance from a point to an oriented box's surface (0 inside). */
export function distToBox(p: Vec3, b: LevelBox): number {
  // Into the box's frame: inverse-rotate by its quaternion.
  const { x: qx, y: qy, z: qz, w: qw } = b.rot;
  const vx = p.x - b.pos.x;
  const vy = p.y - b.pos.y;
  const vz = p.z - b.pos.z;
  // q* v q for the conjugate rotation.
  const ix = qw * vx - qy * vz + qz * vy;
  const iy = qw * vy - qz * vx + qx * vz;
  const iz = qw * vz - qx * vy + qy * vx;
  const iw = qx * vx + qy * vy + qz * vz;
  const lx = iw * qx + ix * qw + iy * qz - iz * qy;
  const ly = iw * qy + iy * qw + iz * qx - ix * qz;
  const lz = iw * qz + iz * qw + ix * qy - iy * qx;
  const dx = Math.max(0, Math.abs(lx) - b.half.x);
  const dy = Math.max(0, Math.abs(ly) - b.half.y);
  const dz = Math.max(0, Math.abs(lz) - b.half.z);
  return Math.hypot(dx, dy, dz);
}
