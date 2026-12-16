import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LevelBox, LevelData, LevelMarker, LevelVolume } from './level';

export type V3 = [number, number, number];

/** Flat colors for greybox geometry (PLAN.md §8: low-poly, few materials). */
export const PALETTE = {
  floor: 0x7d8a6a,
  wall: 0xb9b4a8,
  concrete: 0x8c96a3,
  crate: 0xa2814f,
  ramp: 0x9aa2a8,
  accent: 0x5d6b7a,
  ammo: 0x4d6a3c,
  door: 0x7a5534,
  sand: 0xc2ae84,
  dark: 0x545b63,
  roof: 0x6f7883,
  red: 0xa8453a,
} as const;
export type ColorKey = keyof typeof PALETTE;

export interface BlockSpec {
  /** Center position. */
  p: V3;
  /** Full size. */
  s: V3;
  /** Rotation in degrees (x, y, z), for ramps and angled walls. */
  r?: V3;
  c: ColorKey;
}

/**
 * A level written in code: boxes plus named gameplay markers, trigger volumes
 * and breachable doors. The same names a Blender level uses in glTF extras
 * (PLAN.md §8): `spawn_1..4`, `trigger:*`, doors. See gltfLevel.ts.
 */
export interface LevelSpec {
  name: string;
  blocks: BlockSpec[];
  /** Named points: `spawn_1..4` are the player spawns. Yaw in degrees. */
  markers: Record<string, { p: V3; yaw?: number }>;
  /** Named trigger boxes: center, full size, yaw in degrees. */
  volumes: Record<string, { p: V3; s: V3; yaw?: number }>;
  /** Doors block movement and sight until a script opens them. Left out of the navmesh. */
  doors?: Record<string, { p: V3; s: V3; yaw?: number }>;
  enemySpawns?: V3[];
  ammoCrates?: V3[];
  /** Playable area for the tactical map: minX, minZ, maxX, maxZ. */
  bounds: [number, number, number, number];
  sky?: number;
}

const DEG = Math.PI / 180;
const CRATE_SIZE: V3 = [1.4, 0.8, 0.9];

function transform(p: V3, r: V3 = [0, 0, 0]): { pos: THREE.Vector3; q: THREE.Quaternion } {
  return { pos: new THREE.Vector3(...p), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG)) };
}

function allBlocks(spec: LevelSpec): BlockSpec[] {
  return [...spec.blocks, ...(spec.ammoCrates ?? []).map((p): BlockSpec => ({ p: [p[0], CRATE_SIZE[1] / 2, p[2]], s: CRATE_SIZE, c: 'ammo' }))];
}

function box(p: V3, s: V3, r: V3 = [0, 0, 0]): LevelBox {
  const { pos, q } = transform(p, r);
  return {
    pos: { x: pos.x, y: pos.y, z: pos.z },
    half: { x: s[0] / 2, y: s[1] / 2, z: s[2] / 2 },
    rot: { x: q.x, y: q.y, z: q.z, w: q.w },
    yaw: r[0] === 0 && r[2] === 0 ? r[1] * DEG : null,
  };
}

const dataCache = new WeakMap<LevelSpec, LevelData>();

/** The sim's view of a level: collision, navmesh triangles, markers, volumes, doors. */
export function buildLevelData(spec: LevelSpec): LevelData {
  const hit = dataCache.get(spec);
  if (hit) return hit;
  const boxes: LevelBox[] = [];
  const navPositions: number[] = [];
  const navIndices: number[] = [];
  const m = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  for (const blk of allBlocks(spec)) {
    boxes.push(box(blk.p, blk.s, blk.r));
    const { pos, q } = transform(blk.p, blk.r);
    const g = new THREE.BoxGeometry(...blk.s).applyMatrix4(m.compose(pos, q, one));
    const base = navPositions.length / 3;
    navPositions.push(...(g.attributes.position!.array as Float32Array));
    for (const i of g.index!.array) navIndices.push(base + i);
    g.dispose();
  }
  const v = (p: V3) => ({ x: p[0], y: p[1], z: p[2] });
  const markers: Record<string, LevelMarker> = {};
  for (const [k, mk] of Object.entries(spec.markers)) markers[k] = { pos: v(mk.p), yaw: (mk.yaw ?? 0) * DEG };
  const volumes: Record<string, LevelVolume> = {};
  for (const [k, vol] of Object.entries(spec.volumes)) volumes[k] = box(vol.p, vol.s, [0, vol.yaw ?? 0, 0]);
  const doors: Record<string, LevelBox> = {};
  for (const [k, d] of Object.entries(spec.doors ?? {})) doors[k] = box(d.p, d.s, [0, d.yaw ?? 0, 0]);
  const spawns = [1, 2, 3, 4].map((i) => markers[`spawn_${i}`]?.pos ?? { x: i * 2, y: 0.05, z: 0 });
  const data: LevelData = {
    name: spec.name,
    boxes,
    navPositions,
    navIndices,
    playerSpawns: spawns.map((p) => ({ ...p, y: p.y + 0.05 })),
    enemySpawns: (spec.enemySpawns ?? []).map(v),
    ammoCrates: (spec.ammoCrates ?? []).map(v),
    markers,
    volumes,
    doors,
  };
  dataCache.set(spec, data);
  return data;
}

export interface LevelVisuals {
  root: THREE.Group;
  bounds: THREE.Box3;
  sun: THREE.DirectionalLight;
  /** Door meshes by id, hidden when a door opens. */
  doors: Map<string, THREE.Mesh>;
}

/** The level's look: one merged mesh per color, doors as separate meshes, sky, fog and lights. */
export function buildLevelVisuals(scene: THREE.Scene, spec: LevelSpec): LevelVisuals {
  const root = new THREE.Group();
  root.name = spec.name;
  const byColor = new Map<ColorKey, THREE.BufferGeometry[]>();
  const m = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  for (const blk of allBlocks(spec)) {
    const { pos, q } = transform(blk.p, blk.r);
    const g = new THREE.BoxGeometry(...blk.s).applyMatrix4(m.compose(pos, q, one));
    const list = byColor.get(blk.c) ?? [];
    list.push(g);
    byColor.set(blk.c, list);
  }
  // One merged mesh per color = a handful of draw calls per viewport.
  for (const [color, geoms] of byColor) {
    const merged = mergeGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: PALETTE[color], roughness: 0.95 }));
    mesh.castShadow = color !== 'floor';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
  // Yellow band so ammo crates read as pickups.
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xe8c547, roughness: 0.6 });
  for (const c of spec.ammoCrates ?? []) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(CRATE_SIZE[0] + 0.02, 0.12, CRATE_SIZE[2] + 0.02), bandMat);
    band.position.set(c[0], CRATE_SIZE[1] / 2 + 0.1, c[2]);
    root.add(band);
  }
  const doors = new Map<string, THREE.Mesh>();
  const doorMat = new THREE.MeshStandardMaterial({ color: PALETTE.door, roughness: 0.8 });
  for (const [id, d] of Object.entries(spec.doors ?? {})) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...d.s), doorMat);
    mesh.position.set(...d.p);
    mesh.rotation.y = (d.yaw ?? 0) * DEG;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    doors.set(id, mesh);
  }

  const [minX, minZ, maxX, maxZ] = spec.bounds;
  const grid = new THREE.GridHelper(Math.max(maxX - minX, maxZ - minZ), Math.max(maxX - minX, maxZ - minZ), 0x5f6a52, 0x6e7a60);
  grid.position.set((minX + maxX) / 2, 0.01, (minZ + maxZ) / 2);
  root.add(grid);

  const sun = addSkyAndSun(scene, root, spec.bounds, spec.sky);
  scene.add(root);
  return { root, sun, doors, bounds: new THREE.Box3(new THREE.Vector3(minX, 0, minZ), new THREE.Vector3(maxX, 4, maxZ)) };
}

/** Background, fog, hemisphere light and a shadow-casting sun sized to the level. */
export function addSkyAndSun(scene: THREE.Scene, root: THREE.Object3D, bounds: [number, number, number, number], skyColor = 0x9fb4c4): THREE.DirectionalLight {
  const [minX, minZ, maxX, maxZ] = bounds;
  scene.background = new THREE.Color(skyColor);
  scene.fog = new THREE.Fog(skyColor, 90, 220);
  root.add(new THREE.HemisphereLight(0xdde8f0, 0x5a5040, 1.2));
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const half = Math.max(maxX - minX, maxZ - minZ) / 2 + 4;
  sun.position.set(cx + 20, 35, cz + 14);
  sun.target.position.set(cx, 0, cz);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -half;
  sc.right = sc.top = half;
  sc.near = 1;
  sc.far = 120;
  root.add(sun, sun.target);
  return sun;
}

/** Remove a level's visuals from the scene and free its GPU resources. */
export function disposeLevelVisuals(scene: THREE.Scene, v: LevelVisuals): void {
  scene.remove(v.root);
  v.root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  v.sun.shadow.map?.dispose();
}

/** Is a point inside a (yawed) box? */
export function inBox(b: LevelBox, p: { x: number; y: number; z: number }): boolean {
  const dx = p.x - b.pos.x;
  const dy = p.y - b.pos.y;
  const dz = p.z - b.pos.z;
  const yaw = b.yaw ?? 0;
  const c = Math.cos(-yaw);
  const s = Math.sin(-yaw);
  // Rotate into the box's frame (rotation about Y).
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  return Math.abs(lx) <= b.half.x && Math.abs(dy) <= b.half.y && Math.abs(lz) <= b.half.z;
}
