import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { LevelBox, LevelData, LevelMarker } from './level';
import { addSkyAndSun, type LevelVisuals } from './levelSpec';

/**
 * Levels authored in Blender (PLAN.md §8). Export as glTF with "Custom
 * Properties" on; Blender custom properties arrive as `userData` (glTF extras).
 * Conventions, by object name or custom property:
 *
 * | Object                                   | Becomes                                  |
 * |------------------------------------------|------------------------------------------|
 * | any mesh                                 | visuals + a box collider + navmesh input |
 * | mesh with `nocollide: true`              | visuals only (decals, foliage)           |
 * | `door:<id>` mesh (or `door: "<id>"`)     | a door scripts can open; not in navmesh  |
 * | `spawn_1` … `spawn_4` empty              | player spawns (empty's facing = yaw)     |
 * | `trigger:<name>` empty (cube display)    | trigger volume sized by the empty        |
 * | `marker:<name>` empty                    | a named point for scripts                |
 * | `enemy_spawn*` empty                     | arena enemy spawn                        |
 * | `ammo*` mesh                             | ammo crate (also solid)                  |
 * | scene custom props `sky` (hex number)    | sky / fog color                          |
 *
 * Colliders are each mesh's oriented bounding box, so keep collision meshes
 * boxy (greybox blocks); detail meshes should be `nocollide`.
 */
export interface GltfLevel {
  data: LevelData;
  /** The glTF scene, ready to add (the caller adds lights via buildGltfVisuals). */
  root: THREE.Object3D;
  sky: number | undefined;
}

const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();

function obb(mesh: THREE.Mesh): LevelBox {
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  mesh.matrixWorld.decompose(tmpPos, tmpQuat, tmpScale);
  const center = bb.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
  const size = bb.getSize(new THREE.Vector3()).multiply(tmpScale);
  const e = new THREE.Euler().setFromQuaternion(tmpQuat, 'YXZ');
  const yawOnly = Math.abs(e.x) < 1e-4 && Math.abs(e.z) < 1e-4;
  return {
    pos: { x: center.x, y: center.y, z: center.z },
    half: { x: Math.abs(size.x) / 2, y: Math.abs(size.y) / 2, z: Math.abs(size.z) / 2 },
    rot: { x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w },
    yaw: yawOnly ? e.y : null,
  };
}

/** An empty's box: Blender's default cube empty spans -1..1, so half extents = scale. */
function emptyBox(o: THREE.Object3D): LevelBox {
  o.matrixWorld.decompose(tmpPos, tmpQuat, tmpScale);
  const e = new THREE.Euler().setFromQuaternion(tmpQuat, 'YXZ');
  return {
    pos: { x: tmpPos.x, y: tmpPos.y, z: tmpPos.z },
    half: { x: Math.abs(tmpScale.x), y: Math.abs(tmpScale.y), z: Math.abs(tmpScale.z) },
    rot: { x: 0, y: Math.sin(e.y / 2), z: 0, w: Math.cos(e.y / 2) },
    yaw: e.y,
  };
}

function marker(o: THREE.Object3D): LevelMarker {
  o.matrixWorld.decompose(tmpPos, tmpQuat, tmpScale);
  return { pos: { x: tmpPos.x, y: tmpPos.y, z: tmpPos.z }, yaw: new THREE.Euler().setFromQuaternion(tmpQuat, 'YXZ').y };
}

/** Turn a loaded glTF scene (or any object tree using the same conventions) into level data. */
export function levelFromScene(root: THREE.Object3D, name = root.name || 'Level'): GltfLevel {
  root.updateMatrixWorld(true);
  const data: LevelData = {
    name,
    boxes: [],
    navPositions: [],
    navIndices: [],
    playerSpawns: [],
    enemySpawns: [],
    ammoCrates: [],
    markers: {},
    volumes: {},
    doors: {},
    breakables: [],
  };
  const spawns = new Map<number, LevelMarker>();
  const hide: THREE.Object3D[] = [];
  root.traverse((o) => {
    const n = o.name;
    const u = o.userData as Record<string, unknown>;
    const mesh = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh) : null;
    const door = typeof u.door === 'string' ? u.door : n.startsWith('door:') ? n.slice(5) : null;
    const trigger = typeof u.trigger === 'string' ? u.trigger : n.startsWith('trigger:') ? n.slice(8) : null;
    const spawn = /^spawn_(\d)$/.exec(n);
    if (spawn) {
      spawns.set(Number(spawn[1]), marker(o));
    } else if (trigger) {
      data.volumes[trigger] = emptyBox(o);
      hide.push(o);
    } else if (n.startsWith('marker:')) {
      data.markers[n.slice(7)] = marker(o);
    } else if (n.startsWith('enemy_spawn')) {
      data.enemySpawns.push(marker(o).pos);
    } else if (mesh && door) {
      data.doors[door] = obb(mesh);
    } else if (mesh && !u.nocollide) {
      const box = obb(mesh);
      data.boxes.push(box);
      if (n.startsWith('ammo')) data.ammoCrates.push({ x: box.pos.x, y: box.pos.y, z: box.pos.z });
      // Navmesh input: the mesh's real triangles in world space.
      const g = mesh.geometry.index ? mesh.geometry : mesh.geometry.toNonIndexed();
      const pos = g.attributes.position!;
      const base = data.navPositions.length / 3;
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        data.navPositions.push(v.x, v.y, v.z);
      }
      if (g.index) for (const i of g.index.array) data.navIndices.push(base + i);
      else for (let i = 0; i < pos.count; i++) data.navIndices.push(base + i);
    }
  });
  for (const o of hide) o.visible = false;
  for (let i = 1; i <= 4; i++) {
    const s = spawns.get(i) ?? spawns.get(1);
    const p = s?.pos ?? { x: (i - 2.5) * 2, y: 0, z: 0 };
    data.playerSpawns.push({ x: p.x, y: p.y + 0.05, z: p.z });
    data.markers[`spawn_${i}`] = { pos: p, yaw: s?.yaw ?? 0 };
  }
  const sky = typeof root.userData.sky === 'number' ? root.userData.sky : undefined;
  return { data, root, sky };
}

/** Fetch and convert a .glb / .gltf level. */
export async function loadGltfLevel(url: string): Promise<GltfLevel> {
  const gltf = await new GLTFLoader().loadAsync(url);
  return levelFromScene(gltf.scene, url.split('/').pop()?.replace(/\.(glb|gltf)$/, ''));
}

/** Add a converted glTF level to the scene with lights and shadows. */
export function buildGltfVisuals(scene: THREE.Scene, level: GltfLevel): LevelVisuals {
  const root = new THREE.Group();
  root.add(level.root);
  const doors = new Map<string, THREE.Mesh>();
  level.root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const mesh = o as THREE.Mesh;
    mesh.castShadow = mesh.receiveShadow = true;
    const id = typeof mesh.userData.door === 'string' ? mesh.userData.door : mesh.name.startsWith('door:') ? mesh.name.slice(5) : null;
    if (id) doors.set(id, mesh);
  });
  const bounds = new THREE.Box3().setFromObject(level.root);
  const sun = addSkyAndSun(scene, root, [bounds.min.x, bounds.min.z, bounds.max.x, bounds.max.z], level.sky);
  scene.add(root);
  return { root, sun, doors, bounds, bricks: null };
}
