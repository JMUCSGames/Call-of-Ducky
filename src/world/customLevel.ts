import * as THREE from 'three';
import type { VehicleKind } from '../content/vehicles';
import type { BlockSpec, ColorKey, LevelSpec, V3 } from './levelSpec';

/**
 * Player-built levels (LEVEL_CREATOR.md): a list of placed pieces on a ground
 * plate, turned into an ordinary `LevelSpec` so the arena, Battle, the navmesh
 * and every theme work on them unchanged. Saved in the browser.
 */

export type LevelSize = 'small' | 'medium' | 'large';

export const SIZES: Record<LevelSize, { name: string; w: number; d: number }> = {
  small: { name: 'Small (40 × 40 m)', w: 40, d: 40 },
  medium: { name: 'Medium (80 × 60 m)', w: 80, d: 60 },
  large: { name: 'Large (160 × 120 m)', w: 160, d: 120 },
};
export const SIZE_ORDER: LevelSize[] = ['small', 'medium', 'large'];

/** Perimeter wall height. */
const EDGE_H = 4;

export type PieceCategory = 'build' | 'play' | 'vehicle';

/** Something that can be placed. Blocks are boxes in the piece's own frame (y = 0 is the ground under it). */
export interface PieceDef {
  id: string;
  name: string;
  category: PieceCategory;
  /** Short note in the palette. */
  hint: string;
  /** For building pieces: boxes (center, size, tilt about x in degrees). */
  blocks?: { p: V3; s: V3; tilt?: number }[];
  /** Default color for building pieces (players can change it). */
  color?: ColorKey;
  /** Gameplay marker type. */
  marker?: 'spawn' | 'enemy' | 'crate' | 'heal' | 'base_a' | 'base_b' | VehicleKind;
  /** Footprint (w, h, d) for picking, the ghost and stacking on top. */
  size: V3;
  /** At most this many in a level (placing another moves the oldest). */
  max?: number;
}

const ramp = (rise: number, run: number, width: number): PieceDef['blocks'] => {
  const tilt = (Math.atan2(rise, run) * 180) / Math.PI;
  const len = Math.hypot(rise, run);
  // A 0.3 m slab whose top surface runs from the ground at +z to `rise` at -z.
  return [{ p: [0, rise / 2 - 0.15, 0], s: [width, 0.3, len], tilt }];
};

export const PIECES: PieceDef[] = [
  { id: 'cube', name: 'Crate', category: 'build', hint: '1 m cover', blocks: [{ p: [0, 0.5, 0], s: [1, 1, 1] }], color: 'crate', size: [1, 1, 1] },
  { id: 'lowwall', name: 'Low wall', category: 'build', hint: 'Crouch behind it', blocks: [{ p: [0, 0.5, 0], s: [4, 1, 0.5] }], color: 'sand', size: [4, 1, 0.5] },
  { id: 'wall', name: 'Wall', category: 'build', hint: '4 m, too tall to see over', blocks: [{ p: [0, 1.5, 0], s: [4, 3, 0.5] }], color: 'wall', size: [4, 3, 0.5] },
  { id: 'longwall', name: 'Long wall', category: 'build', hint: '8 m', blocks: [{ p: [0, 1.5, 0], s: [8, 3, 0.5] }], color: 'wall', size: [8, 3, 0.5] },
  {
    id: 'doorway',
    name: 'Doorway',
    category: 'build',
    hint: 'Wall with a door gap',
    blocks: [
      { p: [-1.5, 1.5, 0], s: [1, 3, 0.5] },
      { p: [1.5, 1.5, 0], s: [1, 3, 0.5] },
      { p: [0, 2.6, 0], s: [2, 0.8, 0.5] },
    ],
    color: 'wall',
    size: [4, 3, 0.5],
  },
  {
    id: 'window',
    name: 'Window wall',
    category: 'build',
    hint: 'Shoot through the gap',
    blocks: [
      { p: [0, 0.5, 0], s: [4, 1, 0.5] },
      { p: [0, 2.6, 0], s: [4, 0.8, 0.5] },
      { p: [-1.6, 1.6, 0], s: [0.8, 1.2, 0.5] },
      { p: [1.6, 1.6, 0], s: [0.8, 1.2, 0.5] },
    ],
    color: 'wall',
    size: [4, 3, 0.5],
  },
  { id: 'pillar', name: 'Pillar', category: 'build', hint: '3 m tall', blocks: [{ p: [0, 1.5, 0], s: [1, 3, 1] }], color: 'concrete', size: [1, 3, 1] },
  { id: 'tile', name: 'Floor tile', category: 'build', hint: 'Roofs and bridges (raise it first)', blocks: [{ p: [0, 0.125, 0], s: [4, 0.25, 4] }], color: 'roof', size: [4, 0.25, 4] },
  { id: 'platform', name: 'Platform', category: 'build', hint: '1.5 m high: add a ramp', blocks: [{ p: [0, 0.75, 0], s: [4, 1.5, 4] }], color: 'concrete', size: [4, 1.5, 4] },
  { id: 'tower', name: 'Big platform', category: 'build', hint: '3 m high: add a tall ramp', blocks: [{ p: [0, 1.5, 0], s: [8, 3, 8] }], color: 'concrete', size: [8, 3, 8] },
  { id: 'ramp', name: 'Ramp', category: 'build', hint: 'Up 1.5 m, to a platform', blocks: ramp(1.5, 4, 4), color: 'ramp', size: [4, 1.5, 4] },
  { id: 'tallramp', name: 'Tall ramp', category: 'build', hint: 'Up 3 m, to a big platform', blocks: ramp(3, 8, 4), color: 'ramp', size: [4, 3, 8] },
  { id: 'rock', name: 'Rock', category: 'build', hint: 'Big cover', blocks: [{ p: [0, 1, 0], s: [3, 2, 3] }], color: 'dark', size: [3, 2, 3] },
  { id: 'spawn', name: 'Player start', category: 'play', hint: 'Arena: where players 1–4 begin', marker: 'spawn', size: [0.8, 1.8, 0.8], max: 4 },
  { id: 'enemy', name: 'Enemy spawn', category: 'play', hint: 'Arena: enemies arrive here', marker: 'enemy', size: [1, 1.8, 1] },
  { id: 'crate', name: 'Ammo crate', category: 'play', hint: 'Refill ammo and grenades', marker: 'crate', size: [1.4, 0.8, 0.9] },
  { id: 'heal', name: 'Healing bomb', category: 'play', hint: 'A pickup', marker: 'heal', size: [0.8, 0.8, 0.8] },
  { id: 'base_a', name: 'Blue base', category: 'play', hint: 'Battle: the Blue team drops in here', marker: 'base_a', size: [6, 0.2, 6], max: 1 },
  { id: 'base_b', name: 'Orange base', category: 'play', hint: 'Battle: the Orange team drops in here', marker: 'base_b', size: [6, 0.2, 6], max: 1 },
  { id: 'jeep', name: 'Jeep', category: 'vehicle', hint: 'Belongs to the nearest base', marker: 'jeep', size: [2.2, 1.8, 4.2] },
  { id: 'tank', name: 'Tank', category: 'vehicle', hint: 'Belongs to the nearest base', marker: 'tank', size: [3.4, 2.4, 6] },
  { id: 'mg', name: 'Mounted gun', category: 'vehicle', hint: 'Anyone can use it', marker: 'mg', size: [1.6, 1.4, 1.6] },
  { id: 'at', name: 'Rocket launcher', category: 'vehicle', hint: 'Anyone can use it', marker: 'at', size: [1.6, 1.4, 1.6] },
];

export const PIECE_BY_ID = new Map(PIECES.map((p) => [p.id, p]));

/** Colors players can paint building pieces (the theme decides what they look like). */
export const BUILD_COLORS: { key: ColorKey; name: string }[] = [
  { key: 'wall', name: 'Wall' },
  { key: 'concrete', name: 'Concrete' },
  { key: 'crate', name: 'Crate' },
  { key: 'sand', name: 'Sandbag' },
  { key: 'dark', name: 'Stone' },
  { key: 'roof', name: 'Roof' },
  { key: 'ramp', name: 'Ramp' },
  { key: 'accent', name: 'Accent' },
  { key: 'red', name: 'Red' },
  { key: 'floor', name: 'Ground' },
];

/** One placed piece. `y` is the height of its base; `rot` is in 45° steps. */
export interface PlacedItem {
  piece: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  color?: ColorKey;
}

export interface CustomLevel {
  /** Format version, for later changes. */
  v: 1;
  id: string;
  name: string;
  size: LevelSize;
  /** Which lobby modes it shows up as. */
  modes: { arena: boolean; battle: boolean };
  /** Building mode in the Bricks theme (BUILDING.md). Older saves don't have it: off. */
  building?: boolean;
  items: PlacedItem[];
  /** Last edit, ms since epoch (newest first in lists). */
  updated: number;
}

const DEG = Math.PI / 180;

export function newLevel(name: string, size: LevelSize = 'medium'): CustomLevel {
  return { v: 1, id: `lvl${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, name, size, modes: { arena: true, battle: true }, items: [], updated: Date.now() };
}

const ADJ = ['Wobbly', 'Sneaky', 'Giant', 'Tiny', 'Secret', 'Muddy', 'Sunny', 'Windy', 'Bouncy', 'Spooky', 'Crunchy', 'Mighty'];
const NOUN = ['Fort', 'Maze', 'Yard', 'Canyon', 'Castle', 'Hideout', 'Island', 'Bunker', 'Village', 'Arena', 'Outpost', 'Valley'];

/** A fun default name (`n` picks it; any integer works). */
export function levelName(n: number): string {
  const i = Math.abs(Math.floor(n));
  return `${ADJ[i % ADJ.length]} ${NOUN[Math.floor(i / ADJ.length) % NOUN.length]}`;
}

/** Half the plate, minus a margin inside the perimeter walls. */
export function halfExtents(size: LevelSize): { hx: number; hz: number } {
  const s = SIZES[size];
  return { hx: s.w / 2 - 0.5, hz: s.d / 2 - 0.5 };
}

/** Is the item's center on the plate? */
export function inside(level: CustomLevel, it: { x: number; z: number }): boolean {
  const { hx, hz } = halfExtents(level.size);
  return Math.abs(it.x) <= hx && Math.abs(it.z) <= hz;
}

/** Yaw (degrees, the game's convention: forward = -Z) that faces from a point toward another. */
function faceYaw(from: { x: number; z: number }, to: { x: number; z: number }): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z)) / DEG;
}

/** Item rotation as a game yaw in degrees. */
export const itemYaw = (it: PlacedItem) => it.rot * 45;

/** A building piece's boxes in world space (BlockSpec rotations are Euler XYZ degrees). */
export function itemBlocks(it: PlacedItem): BlockSpec[] {
  const def = PIECE_BY_ID.get(it.piece);
  if (!def?.blocks) return [];
  const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), itemYaw(it) * DEG);
  const out: BlockSpec[] = [];
  for (const b of def.blocks) {
    const off = new THREE.Vector3(...b.p).applyQuaternion(yaw);
    const p: V3 = [round(it.x + off.x), round(it.y + off.y), round(it.z + off.z)];
    let r: V3 | undefined;
    if (b.tilt) {
      // Yaw after tilt: q = yaw · tilt, written as the Euler XYZ the level format uses.
      const q = yaw.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), b.tilt * DEG));
      const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
      r = [round(e.x / DEG), round(e.y / DEG), round(e.z / DEG)];
    } else if (it.rot % 8 !== 0) {
      r = [0, itemYaw(it), 0];
    }
    out.push({ p, s: b.s, ...(r ? { r } : {}), c: it.color ?? def.color ?? 'wall' });
  }
  return out;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** What a level still needs before each mode can be played. Empty = ready. */
export function problems(level: CustomLevel): { arena: string[]; battle: string[] } {
  const count = (id: string) => level.items.filter((it) => it.piece === id && inside(level, it)).length;
  const arena: string[] = [];
  const battle: string[] = [];
  if (count('enemy') === 0) arena.push('Place at least one enemy spawn');
  if (count('base_a') === 0) battle.push('Place the Blue base');
  if (count('base_b') === 0) battle.push('Place the Orange base');
  return { arena, battle };
}

/**
 * The playable level. The plate and perimeter walls are added; items off the
 * plate are left out. Without player starts, players begin in a ring near the
 * middle of the south edge.
 */
export function toLevelSpec(level: CustomLevel): LevelSpec {
  const { w, d } = SIZES[level.size];
  const blocks: BlockSpec[] = [
    { p: [0, -0.5, 0], s: [w, 1, d], c: 'floor' },
    { p: [0, EDGE_H / 2, -d / 2], s: [w, EDGE_H, 1], c: 'wall' },
    { p: [0, EDGE_H / 2, d / 2], s: [w, EDGE_H, 1], c: 'wall' },
    { p: [-w / 2, EDGE_H / 2, 0], s: [1, EDGE_H, d], c: 'wall' },
    { p: [w / 2, EDGE_H / 2, 0], s: [1, EDGE_H, d], c: 'wall' },
  ];
  const markers: LevelSpec['markers'] = {};
  const enemySpawns: V3[] = [];
  const ammoCrates: V3[] = [];
  const items = level.items.filter((it) => inside(level, it));
  const center = { x: 0, z: 0 };
  const bases: { team: 'a' | 'b'; x: number; z: number }[] = [];
  for (const it of items) {
    if (it.piece === 'base_a' || it.piece === 'base_b') bases.push({ team: it.piece === 'base_a' ? 'a' : 'b', x: it.x, z: it.z });
  }
  const nearestTeam = (it: PlacedItem) => {
    let best: 'a' | 'b' | null = null;
    let bd = Infinity;
    for (const b of bases) {
      const dd = Math.hypot(b.x - it.x, b.z - it.z);
      if (dd < bd) {
        bd = dd;
        best = b.team;
      }
    }
    return best;
  };
  let spawnN = 0;
  let heal = 0;
  const vehicleN: Record<string, number> = {};
  for (const it of items) {
    const def = PIECE_BY_ID.get(it.piece);
    if (!def) continue;
    if (def.blocks) {
      blocks.push(...itemBlocks(it));
      continue;
    }
    const p: V3 = [round(it.x), round(it.y), round(it.z)];
    switch (def.marker) {
      case 'spawn':
        if (spawnN < 4) markers[`spawn_${++spawnN}`] = { p, yaw: itemYaw(it) };
        break;
      case 'enemy':
        enemySpawns.push(p);
        break;
      case 'crate':
        ammoCrates.push([p[0], round(it.y + 0.4), p[2]]);
        break;
      case 'heal':
        markers[`powerup_${++heal}`] = { p };
        break;
      case 'base_a':
      case 'base_b':
        markers[def.marker === 'base_a' ? 'team_a' : 'team_b'] = { p, yaw: faceYaw(it, center) };
        break;
      case 'jeep':
      case 'tank':
      case 'mg':
      case 'at': {
        const n = (vehicleN[def.marker] = (vehicleN[def.marker] ?? 0) + 1);
        const team = def.marker === 'jeep' || def.marker === 'tank' ? nearestTeam(it) : null;
        markers[`${def.marker}_${team ?? 'n'}${n}`] = { p, yaw: itemYaw(it) };
        break;
      }
    }
  }
  // Default player starts: a row near the south edge, facing north.
  for (let i = spawnN; i < 4; i++) markers[`spawn_${i + 1}`] = { p: [(i - 1.5) * 2.5, 0, d / 2 - 6], yaw: 0 };
  return {
    name: level.name,
    blocks,
    markers,
    volumes: {},
    enemySpawns,
    ammoCrates,
    bounds: [-w / 2, -d / 2, w / 2, d / 2],
    drawDistance: level.size === 'large' ? 220 : undefined,
    building: !!level.building,
  };
}

// ---------------------------------------------------------------- storage

const KEY = 'cod.levels';

/** Check and clean a level read from storage or a file; null if it isn't one. */
export function parseLevel(raw: unknown): CustomLevel | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<CustomLevel>;
  if (o.v !== 1 || typeof o.id !== 'string' || !Array.isArray(o.items)) return null;
  const size: LevelSize = SIZE_ORDER.includes(o.size as LevelSize) ? (o.size as LevelSize) : 'medium';
  const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
  const colors = new Set(BUILD_COLORS.map((c) => c.key));
  const items: PlacedItem[] = [];
  for (const it of o.items as Partial<PlacedItem>[]) {
    if (!it || typeof it.piece !== 'string' || !PIECE_BY_ID.has(it.piece)) continue;
    const item: PlacedItem = { piece: it.piece, x: num(it.x), y: Math.max(0, num(it.y)), z: num(it.z), rot: ((Math.round(num(it.rot)) % 8) + 8) % 8 };
    if (it.color && colors.has(it.color)) item.color = it.color;
    items.push(item);
  }
  return {
    v: 1,
    id: o.id.slice(0, 40),
    name: (typeof o.name === 'string' && o.name.trim() ? o.name.trim() : 'Level').slice(0, 32),
    size,
    modes: { arena: o.modes?.arena !== false, battle: o.modes?.battle !== false },
    building: o.building === true,
    items: items.slice(0, 2000),
    updated: num(o.updated) || Date.now(),
  };
}

export function loadLevels(): CustomLevel[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown[];
    return (Array.isArray(list) ? list : []).map(parseLevel).filter((l): l is CustomLevel => !!l).sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

/** Save (insert or replace by id). Returns false if the browser refused (full or private mode). */
export function saveLevel(level: CustomLevel): boolean {
  const list = loadLevels().filter((l) => l.id !== level.id);
  list.unshift(level);
  return writeLevels(list);
}

export function deleteLevel(id: string): void {
  writeLevels(loadLevels().filter((l) => l.id !== id));
}

function writeLevels(list: CustomLevel[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
