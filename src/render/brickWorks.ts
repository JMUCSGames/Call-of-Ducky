import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Building } from '../game/building';

/** Building-brick colors for built blocks and piles. */
export const BRICK_COLORS = [0xd7263d, 0x1e64c8, 0xf5c518, 0x2e9e48, 0xf4f1ea];

export interface BreakableBlock {
  /** Index into the level's boxes. */
  index: number;
  /** Center, full size, rotation. */
  pos: THREE.Vector3;
  size: THREE.Vector3;
  rot: THREE.Quaternion;
  color: number;
}

/** A studded brick of any size (studs scale with the top face). */
export function brickGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new RoundedBoxGeometry(w, h, d, 1, Math.min(0.03, Math.min(w, h, d) * 0.1)).toNonIndexed()];
  const pitch = Math.max(0.4, Math.max(w, d) / 8);
  const nx = Math.max(1, Math.round(w / pitch));
  const nz = Math.max(1, Math.round(d / pitch));
  const r = Math.min(w / nx, d / nz) * 0.3;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      parts.push(new THREE.CylinderGeometry(r, r, r * 0.7, 12).toNonIndexed().translate((i + 0.5) * (w / nx) - w / 2, h / 2 + r * 0.35, (j + 0.5) * (d / nz) - d / 2));
    }
  }
  for (const p of parts) {
    p.deleteAttribute('uv');
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return g;
}

/**
 * Building mode's look (BUILDING.md): the level's breakable blocks, blocks
 * players built and brick piles, each kind merged into one mesh per color and
 * rebuilt only when something breaks, gets built or picked up.
 */
export class BrickWorks {
  readonly root = new THREE.Group();
  private readonly geoCache = new Map<string, THREE.BufferGeometry>();
  private readonly mats = new Map<number, THREE.MeshStandardMaterial>();
  private meshes: THREE.Mesh[] = [];
  private version = -1;

  constructor(
    private readonly level: BreakableBlock[],
    private readonly roughness: number,
  ) {
    this.root.name = 'brickworks';
    this.rebuild(null);
  }

  /** Match the sim (or show every level block intact when there's no sim game, e.g. the lobby). */
  sync(building: Building | null): void {
    const v = building ? building.version : -1;
    if (v === this.version) return;
    this.rebuild(building);
  }

  /** Back to the level as built (a new run). */
  reset(): void {
    this.rebuild(null);
  }

  dispose(): void {
    this.clear();
    this.geoCache.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
  }

  private mat(color: number): THREE.MeshStandardMaterial {
    let m = this.mats.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: this.roughness });
      this.mats.set(color, m);
    }
    return m;
  }

  private geo(w: number, h: number, d: number): THREE.BufferGeometry {
    const key = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
    let g = this.geoCache.get(key);
    if (!g) {
      g = brickGeometry(w, h, d);
      this.geoCache.set(key, g);
    }
    return g;
  }

  private clear(): void {
    for (const m of this.meshes) {
      this.root.remove(m);
      m.geometry.dispose();
    }
    this.meshes = [];
  }

  private rebuild(building: Building | null): void {
    this.version = building ? building.version : -1;
    this.clear();
    const byColor = new Map<number, THREE.BufferGeometry[]>();
    const add = (color: number, g: THREE.BufferGeometry) => {
      const list = byColor.get(color) ?? [];
      list.push(g);
      byColor.set(color, list);
    };
    const m = new THREE.Matrix4();
    const broken = new Set<number>();
    if (building) for (const b of building.blocks) if (!b.built && !b.alive) broken.add(b.levelIndex);
    for (const b of this.level) {
      if (broken.has(b.index)) continue;
      add(b.color, this.geo(b.size.x, b.size.y, b.size.z).clone().applyMatrix4(m.compose(b.pos, b.rot, ONE)));
    }
    if (building) {
      for (const b of building.blocks) {
        if (!b.built || !b.alive) continue;
        const s = b.box.half;
        const color = BRICK_COLORS[Number(b.color) % BRICK_COLORS.length]!;
        const q = new THREE.Quaternion(b.box.rot.x, b.box.rot.y, b.box.rot.z, b.box.rot.w);
        add(color, this.geo(s.x * 2, s.y * 2, s.z * 2).clone().applyMatrix4(m.compose(new THREE.Vector3(b.box.pos.x, b.box.pos.y, b.box.pos.z), q, ONE)));
      }
      // Piles: a little heap of loose bricks, bigger with more in it.
      for (const p of building.piles) {
        const n = Math.min(12, Math.max(3, Math.ceil(p.bricks / 3)));
        for (let i = 0; i < n; i++) {
          // Deterministic scatter per pile, so it doesn't reshuffle when the pile is rebuilt.
          const h = hash(p.id * 31 + i);
          const a = h * Math.PI * 2;
          const r = 0.15 + hash(p.id * 17 + i * 3) * 0.45;
          const layer = Math.floor(i / 5);
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((hash(i * 7 + p.id) - 0.5) * 0.5, a * 2, (hash(i * 5 + p.id) - 0.5) * 0.5));
          const pos = new THREE.Vector3(p.pos.x + Math.cos(a) * r * (1 - layer * 0.4), p.pos.y + 0.1 + layer * 0.17, p.pos.z + Math.sin(a) * r * (1 - layer * 0.4));
          add(BRICK_COLORS[(p.id + i) % BRICK_COLORS.length]!, this.geo(0.4, 0.2, 0.2).clone().applyMatrix4(m.compose(pos, q, ONE)));
        }
      }
    }
    for (const [color, list] of byColor) {
      const merged = mergeGeometries(list)!;
      list.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, this.mat(color));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.root.add(mesh);
      this.meshes.push(mesh);
    }
  }
}

const ONE = new THREE.Vector3(1, 1, 1);

function hash(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}
