import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeSky } from '../render/sky';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { THEMES, type ThemeDef, type ThemePalette } from '../content/themes';
import { TEXTURE_METERS, makeTexture, worldUVs } from '../render/textures';
import type { LevelBox, LevelData, LevelMarker, LevelVolume } from './level';
import { BRICK_COLORS, BrickWorks, type BreakableBlock } from '../render/brickWorks';

export type V3 = [number, number, number];

/** Flat colors for greybox geometry (PLAN.md §8: low-poly, few materials). Themes swap these. */
export const PALETTE: ThemePalette = THEMES.classic.palette;
export type ColorKey = keyof ThemePalette;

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
  /** Doors block movement and sight until a script opens them. Left out of the navmesh. `c`: color (default door). */
  doors?: Record<string, { p: V3; s: V3; yaw?: number; c?: ColorKey }>;
  enemySpawns?: V3[];
  ammoCrates?: V3[];
  /** Playable area for the tactical map: minX, minZ, maxX, maxZ. */
  bounds: [number, number, number, number];
  sky?: number;
  /** Long sight lines: draw at least this far, meters (overrides the split-screen preset). */
  drawDistance?: number;
  /** Building mode (Bricks theme): cover and structures break into bricks players can build with. */
  building?: boolean;
}

const DEG = Math.PI / 180;
const CRATE_SIZE: V3 = [1.4, 0.8, 0.9];

function transform(p: V3, r: V3 = [0, 0, 0]): { pos: THREE.Vector3; q: THREE.Quaternion } {
  return { pos: new THREE.Vector3(...p), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG)) };
}

/** An ammo crate's center height: on the ground unless its point is given higher up (a crate on a tower). */
const crateY = (p: V3) => Math.max(CRATE_SIZE[1] / 2, p[1]);

function allBlocks(spec: LevelSpec): BlockSpec[] {
  return [...spec.blocks, ...(spec.ammoCrates ?? []).map((p): BlockSpec => ({ p: [p[0], crateY(p), p[2]], s: CRATE_SIZE, c: 'ammo' }))];
}

/** Colors that never break: the ground, ammo crates, water, doors. */
const SOLID: ReadonlySet<string> = new Set(['floor', 'ammo', 'water', 'door']);

/**
 * Which blocks break in building mode (indexes into the level's boxes): cover
 * and structures, but not the ground, the outer walls, ammo crates or huge
 * slabs (roofs and plateaus stay, so nobody falls through the world).
 */
export function breakableIndices(spec: LevelSpec): number[] {
  if (!spec.building) return [];
  const [minX, minZ, maxX, maxZ] = spec.bounds;
  const out: number[] = [];
  allBlocks(spec).forEach((b, i) => {
    if (SOLID.has(b.c)) return;
    const [w, h, d] = b.s;
    if (w * d > 80 || h > 5) return;
    // Touching the edge of the map: an outer wall.
    const r = Math.max(w, d) / 2;
    if (b.p[0] - r <= minX + 0.6 || b.p[0] + r >= maxX - 0.6 || b.p[2] - r <= minZ + 0.6 || b.p[2] + r >= maxZ - 0.6) return;
    out.push(i);
  });
  return out;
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

/**
 * Cheap baked contact shadow: side faces darken toward the ground, so walls
 * and crates sit on the floor instead of floating (M6 art pass). Stored as
 * vertex colors; costs nothing per frame.
 */
export function bakeGroundShade(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ny = nrm ? nrm.getY(i) : 0;
    let f = 1;
    if (ny < -0.5) f = 0.7; // undersides
    else if (ny < 0.5) {
      const t = Math.min(1, Math.max(0, y / 1.6));
      f = 0.66 + 0.34 * t * t * (3 - 2 * t);
    }
    colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = f;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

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
    breakables: breakableIndices(spec).map((i) => ({ box: i, color: allBlocks(spec)[i]!.c })),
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
  /** Minimum draw distance for this level, if it has long sight lines. */
  drawDistance?: number;
  /** Building mode in the Bricks theme: the breakable blocks, drawn so they can disappear. */
  bricks: BrickWorks | null;
}

/**
 * The level's look in a theme: one merged mesh per material, doors as separate
 * meshes, sky, fog and lights. Collision never changes with the theme, so props
 * like toilets are drawn inside their crate's box.
 */
const BRICK_KEYS = ['brickRed', 'brickBlue', 'brickYellow', 'brickGreen', 'brickWhite'];

export function buildLevelVisuals(scene: THREE.Scene, spec: LevelSpec, theme: ThemeDef = THEMES.classic): LevelVisuals {
  const root = new THREE.Group();
  root.name = spec.name;
  const pal = theme.palette;
  const byMat = new Map<string, THREE.BufferGeometry[]>();
  const add = (key: string, g: THREE.BufferGeometry) => {
    const list = byMat.get(key) ?? [];
    list.push(g);
    byMat.set(key, list);
  };
  const m = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  let bricks = 0;
  // Building mode (Bricks theme): breakable blocks are drawn on their own so they can break.
  const breakable = theme.figure === 'brick' ? new Set(breakableIndices(spec)) : new Set<number>();
  const loose: BreakableBlock[] = [];
  let index = -1;
  for (const blk of allBlocks(spec)) {
    index++;
    const { pos, q } = transform(blk.p, blk.r);
    if (breakable.has(index)) {
      const color = blk.c === 'crate' ? BRICK_COLORS[bricks++ % BRICK_COLORS.length]! : pal[blk.c];
      loose.push({ index, pos, size: new THREE.Vector3(...blk.s), rot: q, color });
      continue;
    }
    m.compose(pos, q, one);
    if (theme.bathroomProps && blk.c === 'crate') {
      for (const [key, g] of bathroomProp(blk.s)) add(key, g.applyMatrix4(m));
      continue;
    }
    if (blk.c === 'crate' && theme.figure === 'brick') {
      // A giant building brick: studs on top, colors rotating crate by crate.
      const [w, h, d] = blk.s;
      const key = BRICK_KEYS[bricks++ % BRICK_KEYS.length]!;
      add(key, new RoundedBoxGeometry(w, h, d, 1, Math.min(0.03, Math.min(w, h, d) * 0.1)).applyMatrix4(m));
      const pitch = Math.max(0.4, Math.max(w, d) / 8);
      const nx = Math.max(1, Math.round(w / pitch));
      const nz = Math.max(1, Math.round(d / pitch));
      const r = Math.min(w / nx, d / nz) * 0.3;
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
          const stud = new THREE.CylinderGeometry(r, r, r * 0.7, 14).toNonIndexed().translate((i + 0.5) * (w / nx) - w / 2, h / 2 + r * 0.35, (j + 0.5) * (d / nz) - d / 2);
          add(key, stud.applyMatrix4(m));
        }
      }
      continue;
    }
    if (blk.c === 'crate') {
      const [w, h, d] = blk.s;
      const paint = theme.id === 'paint';
      const edge = Math.min(w, h, d);
      const radius = paint ? Math.min(edge * 0.28, 0.26) : 0.035;
      add('crate', new RoundedBoxGeometry(w, h, d, paint ? 2 : 1, radius).applyMatrix4(m));
      if (edge > 0.3) {
        if (paint) {
          // Contrasting welded seams around the inflatable cover.
          for (const y of [-h * 0.18, h * 0.18]) {
            add('trim', new RoundedBoxGeometry(w + 0.012, h, d + 0.012, 2, radius + 0.006)
              .scale(1, Math.min(0.065 / h, 0.12), 1)
              .translate(0, y, 0).applyMatrix4(m));
          }
        } else {
          for (const side of [-1, 1]) {
            add('trim', new THREE.BoxGeometry(w + 0.025, 0.08, d + 0.025)
              .translate(0, side * (h / 2 - 0.07), 0).applyMatrix4(m));
            for (const end of [-1, 1]) {
              add('trim', new THREE.BoxGeometry(0.075, h, 0.075)
                .translate(side * (w / 2 - 0.025), 0, end * (d / 2 - 0.025)).applyMatrix4(m));
            }
          }
        }
      }
      continue;
    }
    add(blk.c, new THREE.BoxGeometry(...blk.s).applyMatrix4(m));
    if (theme.bathroomProps && blk.c === 'ammo') {
      // A stack of toilet paper on the resupply crate.
      for (const [dx, dz, y] of [[-0.3, 0, 0], [0.3, 0, 0], [0, 0, 0.24]] as const) {
        const roll = new THREE.CylinderGeometry(0.12, 0.12, 0.22, 12).translate(dx, blk.s[1] / 2 + 0.11 + y, dz);
        add('porcelain', roll.applyMatrix4(m));
      }
    }
  }
  const extraColors: Record<string, number> = {
    trim: theme.id === 'paint' ? 0xffed94 : theme.id === 'toy' ? 0xe94b39 : 0x514d42,
    brickRed: 0xd7263d, brickBlue: 0x1e64c8, brickYellow: 0xf5c518, brickGreen: 0x2e9e48, brickWhite: 0xf4f1ea,
    chrome: 0x809aa3, porcelain: 0xf6f6f2, seat: 0x84cbd3, basin: 0xf6f6f2,
  };
  const textures = new Map<string, THREE.Texture>();
  // One merged mesh per material = a handful of draw calls per viewport.
  for (const [key, geoms] of byMat) {
    const merged = mergeGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    const color = key in pal ? pal[key as ColorKey] : extraColors[key]!;
    const tex = theme.textures[key as ColorKey];
    const mat = new THREE.MeshStandardMaterial({ color, roughness: key in extraColors ? 0.25 : theme.roughness, vertexColors: true });
    bakeGroundShade(merged);
    if (tex) {
      worldUVs(merged, TEXTURE_METERS[tex]);
      mat.map = textures.get(tex) ?? makeTexture(tex);
      textures.set(tex, mat.map);
    }
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = key !== 'floor';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  }
  // Yellow band so ammo crates read as pickups.
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xe8c547, roughness: 0.6 });
  for (const c of spec.ammoCrates ?? []) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(CRATE_SIZE[0] + 0.02, 0.12, CRATE_SIZE[2] + 0.02), bandMat);
    band.position.set(c[0], crateY(c) + 0.1, c[2]);
    root.add(band);
  }
  const doors = new Map<string, THREE.Mesh>();
  const doorMats = new Map<ColorKey, THREE.Material>();
  const doorMat = (c: ColorKey) => {
    let m = doorMats.get(c);
    if (!m) {
      const water = c === 'water';
      m = new THREE.MeshStandardMaterial({ color: pal[c], roughness: water ? 0.15 : 0.8, transparent: water, opacity: water ? 0.65 : 1, depthWrite: !water });
      doorMats.set(c, m);
    }
    return m;
  };
  for (const [id, d] of Object.entries(spec.doors ?? {})) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...d.s), doorMat(d.c ?? 'door'));
    mesh.position.set(...d.p);
    mesh.rotation.y = (d.yaw ?? 0) * DEG;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    doors.set(id, mesh);
  }

  const [minX, minZ, maxX, maxZ] = spec.bounds;
  if (theme.grid) {
    const n = Math.max(maxX - minX, maxZ - minZ);
    const grid = new THREE.GridHelper(n, n, theme.grid[0], theme.grid[1]);
    grid.position.set((minX + maxX) / 2, 0.01, (minZ + maxZ) / 2);
    root.add(grid);
  }

  const sun = addSkyAndSun(scene, root, spec.bounds, theme.sky ?? spec.sky, theme.id);
  root.userData.textures = [...textures.values()];
  scene.add(root);
  const brickWorks = loose.length ? new BrickWorks(loose, theme.roughness) : null;
  if (brickWorks) root.add(brickWorks.root);
  return { root, sun, doors, bricks: brickWorks, drawDistance: spec.drawDistance, bounds: new THREE.Box3(new THREE.Vector3(minX, 0, minZ), new THREE.Vector3(maxX, 4, maxZ)) };
}

/**
 * A restroom prop that fits a crate's box (centered on the origin): a toilet
 * when the box is roughly cube-shaped, a vanity with a sink otherwise.
 */
function bathroomProp(s: V3): [string, THREE.BufferGeometry][] {
  const [w, h, d] = s;
  const out: [string, THREE.BufferGeometry][] = [];
  const box = (key: string, sw: number, sh: number, sd: number, x: number, y: number, z: number) =>
    out.push([key, new THREE.BoxGeometry(sw, sh, sd).translate(x, y, z)]);
  const bottom = -h / 2;
  if (Math.max(w, d) / Math.min(w, d) < 1.4) {
    const r = Math.min(w, d) * 0.36;
    // Pedestal, bowl, seat, then the tank against the back.
    box('porcelain', w * 0.4, h * 0.42, d * 0.45, 0, bottom + h * 0.21, d * 0.08);
    const bowl = new THREE.CylinderGeometry(r, r * 0.75, h * 0.2, 16).scale(1, 1, 1.2).translate(0, bottom + h * 0.52, d * 0.12);
    out.push(['porcelain', bowl]);
    const seat = new THREE.TorusGeometry(r * 0.88, r * 0.15, 8, 24).rotateX(Math.PI / 2).scale(1, 0.55, 1.2).translate(0, bottom + h * 0.64, d * 0.12);
    out.push(['seat', seat]);
    box('chrome', w * 0.16, 0.04, 0.06, w * 0.24, h * 0.34, -d * 0.22);
    box('porcelain', w * 0.8, h * 0.42, d * 0.28, 0, h / 2 - h * 0.25, -d / 2 + d * 0.14);
    box('seat', w * 0.86, h * 0.06, d * 0.32, 0, h / 2 - h * 0.03, -d / 2 + d * 0.16);
  } else {
    // Cabinet, countertop, basin.
    box('crate', w * 0.96, h * 0.9, d * 0.96, 0, bottom + h * 0.45, 0);
    box('porcelain', w, h * 0.1, d, 0, h / 2 - h * 0.05, 0);
    box('chrome', 0.055, 0.18, 0.055, 0, h / 2 + 0.09, -d * 0.38);
    box('chrome', 0.055, 0.05, 0.18, 0, h / 2 + 0.16, -d * 0.38 + 0.07);
    const basin = new THREE.CylinderGeometry(Math.min(w, d) * 0.3, Math.min(w, d) * 0.22, h * 0.06, 16).translate(0, h / 2 + h * 0.01, 0);
    out.push(['basin', basin]);
  }
  return out;
}

/** Background, fog, hemisphere light and a shadow-casting sun sized to the level. */
export function addSkyAndSun(scene: THREE.Scene, root: THREE.Object3D, bounds: [number, number, number, number], skyColor = 0x9fb4c4, theme: ThemeDef['id'] = 'classic'): THREE.DirectionalLight {
  const [minX, minZ, maxX, maxZ] = bounds;
  scene.background = new THREE.Color(skyColor);
  scene.fog = new THREE.Fog(skyColor, 90, 220);
  root.add(new THREE.HemisphereLight(skyColor, theme === 'toy' ? 0xb28a64 : 0x858392, 1.65));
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
  root.add(sun, sun.target, makeSky(skyColor, theme, sun.position.clone().sub(sun.target.position)));
  return sun;
}

/** Remove a level's visuals from the scene and free its GPU resources. */
export function disposeLevelVisuals(scene: THREE.Scene, v: LevelVisuals): void {
  scene.remove(v.root);
  v.bricks?.dispose();
  v.root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  for (const t of (v.root.userData.textures as THREE.Texture[] | undefined) ?? []) t.dispose();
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
