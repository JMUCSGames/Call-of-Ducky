import * as THREE from 'three';
import { TEAMS } from '../game/battle';
import { PLAYER_COLORS } from '../input/slots';
import {
  BUILD_COLORS,
  PIECES,
  PIECE_BY_ID,
  SIZES,
  halfExtents,
  inside,
  itemBlocks,
  problems,
  type CustomLevel,
  type PieceDef,
  type PlacedItem,
} from '../world/customLevel';

/** One frame of editor input, merged from every joined controller and the keyboard + mouse. */
export interface EditorInput {
  /** Pan (left stick / WASD): x right, y away from the camera. */
  move: { x: number; y: number };
  /** Camera turn and tilt (right stick / arrow keys). */
  orbit: { x: number; y: number };
  /** Zoom held (LT out / RT in): + = out. */
  zoom: number;
  /** Wheel steps (+ = out). */
  zoomSteps: number;
  place: boolean;
  placePressed: boolean;
  erase: boolean;
  erasePressed: boolean;
  /** +1 / -1 this frame. */
  rotate: number;
  piece: number;
  color: number;
  lift: number;
  undo: boolean;
  redo: boolean;
  /** Mouse over the canvas (0..1 from the top left) and whether it moved this frame. */
  pointer: { x: number; y: number } | null;
  pointerMoved: boolean;
}

/** Button names for the hints along the bottom. */
export interface EditorKeys {
  place: string;
  erase: string;
  rotate: string;
  piece: string;
  color: string;
  lift: string;
  undo: string;
  menu: string;
  move: string;
  camera: string;
  zoom: string;
}

interface Obb {
  item: PlacedItem;
  inv: THREE.Matrix4;
  matrix: THREE.Matrix4;
  half: THREE.Vector3;
}

const GRID = 0.5;
const LIFT_STEP = 0.5;
const MAX_LIFT = 12;
const PAN_SPEED = 0.4; // × camera distance per second
const HISTORY = 100;

/**
 * The level creator (LEVEL_CREATOR.md): a top-down orbit camera over the
 * plate, a cursor on a half-meter grid, and a palette of pieces. Place with A /
 * left click (hold and move to draw a line), erase with X / right click. The
 * level's real look (current theme) is rebuilt by the app from `onChange`; the
 * editor draws the grid, the cursor, a ghost of the piece and markers for
 * gameplay points.
 */
export class LevelEditor {
  readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 800);
  level!: CustomLevel;
  pieceIndex = 0;
  rot = 0;
  lift = 0;
  /** Index into BUILD_COLORS, or -1 for the piece's own color. */
  colorIndex = -1;
  /** Last save failed (storage full or blocked). */
  saveFailed = false;

  private readonly root = new THREE.Group();
  private readonly gizmos = new THREE.Group();
  private readonly ghost = new THREE.Group();
  private readonly cursorMesh: THREE.Mesh;
  private grid: THREE.Object3D | null = null;
  private obbs: Obb[] = [];
  private focus = new THREE.Vector3();
  private cursor = new THREE.Vector3();
  private yaw = 0.6;
  private pitch = 1.0;
  private dist = 30;
  private usingMouse = false;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  /**
   * While drawing (A held): pieces tile end to end from where the press began
   * (walls along their length only), at the press's height.
   */
  private stroke: { y: number; x: number; z: number; done: Set<string> } | null = null;
  private erasing = false;
  private ghostKey = '';
  private readonly hud: HTMLDivElement;
  private hudSignature = '';
  private toast = { text: '', left: 0 };
  private readonly ray = new THREE.Raycaster();
  private readonly labels = new Map<string, THREE.Texture>();
  private readonly gizmoMats = new Map<string, THREE.Material>();

  constructor(
    private readonly scene: THREE.Scene,
    /** Something changed: rebuild the level and save. */
    private readonly onChange: (level: CustomLevel) => void,
  ) {
    this.root.add(this.gizmos, this.ghost);
    this.cursorMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.4, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false }),
    );
    this.cursorMesh.renderOrder = 10;
    this.root.add(this.cursorMesh);
    this.hud = document.createElement('div');
    this.hud.className = 'editor-hud';
    this.hud.style.display = 'none';
    document.getElementById('app')!.append(this.hud);
  }

  get piece(): PieceDef {
    return PIECES[this.pieceIndex]!;
  }

  /** Start editing a level (it's edited in place; `onChange` gets it after each edit). */
  open(level: CustomLevel): void {
    this.level = level;
    this.undoStack = [];
    this.redoStack = [];
    this.stroke = null;
    this.scene.add(this.root);
    this.rebuildGrid();
    this.refresh(false);
    this.focus.set(0, 0, 0);
    this.dist = Math.max(SIZES[level.size].w, SIZES[level.size].d) * 0.55;
    this.hud.style.display = 'block';
    this.hudSignature = '';
  }

  close(): void {
    this.scene.remove(this.root);
    this.hud.style.display = 'none';
  }

  /** Level settings changed from the menu (size, name, modes). */
  settingsChanged(): void {
    this.rebuildGrid();
    this.refresh(true);
  }

  say(text: string): void {
    this.toast = { text, left: 2.5 };
  }

  update(dt: number, inp: EditorInput, keys: EditorKeys): void {
    this.toast.left -= dt;
    // Camera.
    this.yaw -= inp.orbit.x * 2.2 * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + inp.orbit.y * 1.6 * dt, 0.35, 1.45);
    const size = SIZES[this.level.size];
    const maxDist = Math.max(size.w, size.d) * 1.1;
    this.dist = THREE.MathUtils.clamp(this.dist * Math.exp(inp.zoom * 1.6 * dt) * Math.pow(1.12, inp.zoomSteps), 5, maxDist);
    if (Math.hypot(inp.move.x, inp.move.y) > 0.01) {
      const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.focus.addScaledVector(right, inp.move.x * this.dist * PAN_SPEED * dt).addScaledVector(fwd, inp.move.y * this.dist * PAN_SPEED * dt);
      const { hx, hz } = halfExtents(this.level.size);
      this.focus.x = THREE.MathUtils.clamp(this.focus.x, -hx, hx);
      this.focus.z = THREE.MathUtils.clamp(this.focus.z, -hz, hz);
      if (!inp.pointerMoved) this.usingMouse = false;
    }
    if (inp.pointerMoved) this.usingMouse = true;
    this.placeCamera();

    // Palette.
    if (inp.piece) {
      this.pieceIndex = (this.pieceIndex + inp.piece + PIECES.length) % PIECES.length;
      this.colorIndex = -1;
    }
    if (inp.color && this.piece.blocks) this.colorIndex = ((this.colorIndex + 1 + inp.color + BUILD_COLORS.length + 1) % (BUILD_COLORS.length + 1)) - 1;
    if (inp.rotate) this.rot = (this.rot + inp.rotate + 8) % 8;
    if (inp.lift) this.lift = THREE.MathUtils.clamp(this.lift + inp.lift * LIFT_STEP, 0, MAX_LIFT);

    // Cursor: under the mouse, or the middle of the screen with a controller.
    this.aimCursor(this.usingMouse ? inp.pointer : { x: 0.5, y: 0.5 });

    if (inp.undo) this.undo();
    if (inp.redo) this.redo();

    // Draw: hold to keep placing as the cursor moves (never on top of the last one).
    if (inp.placePressed) {
      this.snapshot();
      this.stroke = { y: this.cursor.y, x: this.cursor.x, z: this.cursor.z, done: new Set() };
    }
    if (inp.place && this.stroke) {
      const it = this.strokeCell(this.stroke);
      if (it && inside(this.level, it)) this.add(it);
    } else {
      this.stroke = null;
    }
    // Erase: the top piece under the cursor, as long as it's held.
    if (inp.erasePressed) {
      this.snapshot();
      this.erasing = true;
    }
    if (inp.erase && this.erasing) {
      const hit = this.itemAt(this.cursor.x, this.cursor.z, this.cursor.y - this.lift);
      if (hit) {
        this.level.items.splice(this.level.items.indexOf(hit), 1);
        this.refresh(true);
        this.aimCursor(this.usingMouse ? inp.pointer : { x: 0.5, y: 0.5 });
      }
    } else {
      this.erasing = false;
    }

    this.updateGhost();
    this.renderHud(keys);
  }

  render(gl: THREE.WebGLRenderer, w: number, h: number): void {
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    gl.setViewport(0, 0, w, h);
    gl.render(this.scene, this.camera);
  }

  // ---------------------------------------------------------------- editing

  /** The piece that would go down at the cursor now. */
  private candidate(y = this.cursor.y): PlacedItem {
    const it: PlacedItem = { piece: this.piece.id, x: this.cursor.x, y, z: this.cursor.z, rot: this.rot };
    const c = BUILD_COLORS[this.colorIndex];
    if (this.piece.blocks && c) it.color = c.key;
    return it;
  }

  /** The next piece of the stroke under the cursor, or null if that cell already has one. */
  private strokeCell(st: { y: number; x: number; z: number; done: Set<string> }): PlacedItem | null {
    const def = this.piece;
    const it = this.candidate(st.y);
    // Gameplay points: one per press.
    if (!def.blocks) {
      if (st.done.size) return null;
      st.done.add('0,0');
      return it;
    }
    const a = this.rot * (Math.PI / 4);
    const [sx, , sz] = def.size;
    const dx = this.cursor.x - st.x;
    const dz = this.cursor.z - st.z;
    const i = Math.round((dx * Math.cos(a) - dz * Math.sin(a)) / sx);
    // Long thin pieces (walls) draw in a line; the rest tile both ways.
    const j = sx >= sz * 3 ? 0 : Math.round((dx * Math.sin(a) + dz * Math.cos(a)) / sz);
    const key = `${i},${j}`;
    if (st.done.has(key)) return null;
    st.done.add(key);
    it.x = Math.round((st.x + i * sx * Math.cos(a) + j * sz * Math.sin(a)) * 1000) / 1000;
    it.z = Math.round((st.z - i * sx * Math.sin(a) + j * sz * Math.cos(a)) * 1000) / 1000;
    return it;
  }

  private add(it: PlacedItem): void {
    const def = PIECE_BY_ID.get(it.piece)!;
    if (def.max) {
      const same = this.level.items.filter((o) => o.piece === it.piece);
      // Too many: the oldest one moves here.
      for (const o of same.slice(0, Math.max(0, same.length - def.max + 1))) this.level.items.splice(this.level.items.indexOf(o), 1);
    }
    this.level.items.push(it);
    this.refresh(true);
  }

  private snapshot(): void {
    this.undoStack.push(JSON.stringify(this.level.items));
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  private undo(): void {
    const prev = this.undoStack.pop();
    if (prev === undefined) return this.say('Nothing to undo');
    this.redoStack.push(JSON.stringify(this.level.items));
    this.level.items = JSON.parse(prev) as PlacedItem[];
    this.refresh(true);
    this.say('Undone');
  }

  private redo(): void {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(JSON.stringify(this.level.items));
    this.level.items = JSON.parse(next) as PlacedItem[];
    this.refresh(true);
    this.say('Redone');
  }

  /** Rebuild picking boxes and markers; tell the app when the level changed. */
  private refresh(changed: boolean): void {
    this.obbs = [];
    for (const it of this.level.items) {
      for (const b of itemBlocks(it)) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(b.r ?? [0, 0, 0]).map((d) => d * THREE.MathUtils.DEG2RAD) as [number, number, number]));
        const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...b.p), q, new THREE.Vector3(1, 1, 1));
        this.obbs.push({ item: it, matrix, inv: matrix.clone().invert(), half: new THREE.Vector3(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2) });
      }
    }
    this.rebuildGizmos();
    if (changed) {
      this.level.updated = Date.now();
      this.onChange(this.level);
    }
  }

  // ---------------------------------------------------------------- cursor and picking

  private placeCamera(): void {
    const f = this.focus;
    const y = this.surfaceAt(f.x, f.z);
    this.camera.position.set(f.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist, y + Math.sin(this.pitch) * this.dist, f.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist);
    this.camera.lookAt(f.x, y, f.z);
  }

  private aimCursor(at: { x: number; y: number } | null): void {
    if (!at) return;
    this.ray.setFromCamera(new THREE.Vector2(at.x * 2 - 1, -(at.y * 2 - 1)), this.camera);
    const r = this.ray.ray;
    let best = Infinity;
    const hit = new THREE.Vector3();
    const normal = new THREE.Vector3(0, 1, 0);
    // The ground plate.
    if (r.direction.y < -1e-4) {
      const t = -r.origin.y / r.direction.y;
      best = t;
      hit.copy(r.origin).addScaledVector(r.direction, t);
    }
    // Pieces: the nearest face along the ray.
    const local = new THREE.Ray();
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    for (const o of this.obbs) {
      local.copy(r).applyMatrix4(o.inv);
      box.min.copy(o.half).negate();
      box.max.copy(o.half);
      if (!local.intersectBox(box, p)) continue;
      const world = p.clone().applyMatrix4(o.matrix);
      const t = world.distanceTo(r.origin);
      if (t >= best) continue;
      best = t;
      hit.copy(world);
      // Which face: the axis the local hit point is closest to the edge on.
      const n = new THREE.Vector3();
      const dx = Math.abs(Math.abs(p.x) - o.half.x);
      const dy = Math.abs(Math.abs(p.y) - o.half.y);
      const dz = Math.abs(Math.abs(p.z) - o.half.z);
      if (dy <= dx && dy <= dz) n.set(0, Math.sign(p.y), 0);
      else if (dx <= dz) n.set(Math.sign(p.x), 0, 0);
      else n.set(0, 0, Math.sign(p.z));
      normal.copy(n.transformDirection(o.matrix));
    }
    if (best === Infinity) return;
    // Pointing at a side: the spot next to it.
    if (normal.y < 0.5) hit.addScaledVector(normal, 0.3);
    this.setCursor(hit.x, hit.z);
  }

  private setCursor(x: number, z: number): void {
    const { hx, hz } = halfExtents(this.level.size);
    const sx = THREE.MathUtils.clamp(Math.round(x / GRID) * GRID, -hx, hx);
    const sz = THREE.MathUtils.clamp(Math.round(z / GRID) * GRID, -hz, hz);
    this.cursor.set(sx, this.surfaceAt(sx, sz) + this.lift, sz);
    this.cursorMesh.position.set(sx, this.cursor.y + 0.03, sz);
  }

  /** Height of the top surface at a point (0 = the plate). */
  surfaceAt(x: number, z: number): number {
    const down = new THREE.Ray(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
    const local = new THREE.Ray();
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    let top = 0;
    for (const o of this.obbs) {
      local.copy(down).applyMatrix4(o.inv);
      box.min.copy(o.half).negate();
      box.max.copy(o.half);
      if (!local.intersectBox(box, p)) continue;
      top = Math.max(top, p.applyMatrix4(o.matrix).y);
    }
    return Math.round(top * 100) / 100;
  }

  /** The topmost piece covering a point, at or below height `y`. */
  itemAt(x: number, z: number, y: number): PlacedItem | null {
    let best: PlacedItem | null = null;
    let bestTop = -Infinity;
    for (const it of this.level.items) {
      const def = PIECE_BY_ID.get(it.piece);
      if (!def || it.y > y + 0.05) continue;
      const a = -it.rot * (Math.PI / 4);
      const dx = x - it.x;
      const dz = z - it.z;
      const lx = dx * Math.cos(a) + dz * Math.sin(a);
      const lz = -dx * Math.sin(a) + dz * Math.cos(a);
      if (Math.abs(lx) > def.size[0] / 2 + 0.3 || Math.abs(lz) > def.size[2] / 2 + 0.3) continue;
      const top = it.y + def.size[1];
      if (top > bestTop) {
        bestTop = top;
        best = it;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- drawing

  private rebuildGrid(): void {
    if (this.grid) {
      this.root.remove(this.grid);
      this.grid.traverse((o) => {
        if (o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    }
    const { w, d } = SIZES[this.level.size];
    const g = new THREE.Group();
    const pts: number[] = [];
    const major: number[] = [];
    for (let x = -w / 2; x <= w / 2 + 1e-6; x += 1) (Math.round(x) % 4 === 0 ? major : pts).push(x, 0, -d / 2, x, 0, d / 2);
    for (let z = -d / 2; z <= d / 2 + 1e-6; z += 1) (Math.round(z) % 4 === 0 ? major : pts).push(-w / 2, 0, z, w / 2, 0, z);
    for (const [list, opacity] of [[pts, 0.12], [major, 0.3]] as const) {
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
      const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false }));
      lines.position.y = 0.02;
      g.add(lines);
    }
    this.grid = g;
    this.root.add(g);
  }

  private material(key: string, color: number | string, opacity = 1): THREE.Material {
    let m = this.gizmoMats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.5, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
      this.gizmoMats.set(key, m);
    }
    return m;
  }

  private label(text: string, color: string): THREE.Sprite {
    const key = `${text}|${color}`;
    let tex = this.labels.get(key);
    if (!tex) {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 64;
      const g = c.getContext('2d')!;
      g.fillStyle = 'rgba(10,12,16,0.75)';
      g.beginPath();
      g.roundRect(4, 8, 248, 48, 14);
      g.fill();
      g.fillStyle = color;
      g.font = 'bold 30px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 128, 33);
      tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.labels.set(key, tex);
    }
    // Same size on screen at any zoom.
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false }));
    s.scale.set(0.12, 0.03, 1);
    s.renderOrder = 11;
    return s;
  }

  /** A marker for a gameplay piece (also used, see-through, as the ghost). */
  private gizmo(it: PlacedItem, index: number, ghost: boolean): THREE.Object3D {
    const def = PIECE_BY_ID.get(it.piece)!;
    const g = new THREE.Group();
    const op = ghost ? 0.5 : 1;
    const mk = (geo: THREE.BufferGeometry, key: string, color: number | string, y: number) => {
      const m = new THREE.Mesh(geo, this.material(`${key}|${op}`, color, op));
      m.position.y = y;
      g.add(m);
      return m;
    };
    const arrow = (color: number | string, y: number, len = 1.2) => {
      const a = mk(new THREE.ConeGeometry(0.22, 0.5, 3).rotateX(-Math.PI / 2), `arrow${color}`, color, y);
      a.position.z = -len;
    };
    let text = '';
    let textColor = '#ffffff';
    let top = def.size[1];
    switch (def.marker) {
      case 'spawn': {
        const color = PLAYER_COLORS[index % 4]!;
        mk(new THREE.CylinderGeometry(0.35, 0.4, 1.7, 16), `spawn${index}`, color, 0.85);
        arrow(color, 0.15);
        text = `P${index + 1} start`;
        textColor = color;
        break;
      }
      case 'enemy':
        mk(new THREE.OctahedronGeometry(0.5), 'enemy', 0xe5484d, 1.1);
        mk(new THREE.CylinderGeometry(0.6, 0.6, 0.06, 20), 'enemyBase', 0x7a1d1f, 0.03);
        text = 'Enemies';
        textColor = '#ff8a8d';
        break;
      case 'crate':
        if (ghost) mk(new THREE.BoxGeometry(1.4, 0.8, 0.9), 'crateGhost', 0xe8c547, 0.4);
        text = 'Ammo';
        textColor = '#f3d36b';
        break;
      case 'heal':
        mk(new THREE.SphereGeometry(0.3, 16, 10), 'heal', 0x47d46b, 0.55);
        text = 'Healing';
        textColor = '#7ef09a';
        break;
      case 'base_a':
      case 'base_b': {
        const team = TEAMS[def.marker === 'base_a' ? 0 : 1]!;
        mk(new THREE.CylinderGeometry(3, 3, 0.08, 32), `base${team.name}`, team.color, 0.04);
        mk(new THREE.CylinderGeometry(0.06, 0.06, 4, 8), 'pole', 0xdddddd, 2);
        const flag = mk(new THREE.BoxGeometry(1.2, 0.7, 0.05), `flag${team.name}`, team.color, 3.6);
        flag.position.x = 0.6;
        text = `${team.name} base`;
        textColor = team.color;
        top = 4.3;
        break;
      }
      default: {
        const [w, h, d] = def.size;
        mk(new THREE.BoxGeometry(w, h, d), `veh${def.id}`, 0x6b7280, h / 2);
        arrow(0xffffff, h + 0.1, d / 2 - 0.3);
        text = def.name;
      }
    }
    if (text) {
      const l = this.label(text, textColor);
      l.position.y = top + 0.6;
      g.add(l);
    }
    g.position.set(it.x, it.y, it.z);
    g.rotation.y = it.rot * (Math.PI / 4);
    return g;
  }

  private rebuildGizmos(): void {
    for (const c of [...this.gizmos.children]) {
      this.gizmos.remove(c);
      c.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
        if (o instanceof THREE.Sprite) o.material.dispose();
      });
    }
    let spawn = 0;
    for (const it of this.level.items) {
      const def = PIECE_BY_ID.get(it.piece);
      if (!def?.marker) continue;
      const g = this.gizmo(it, def.marker === 'spawn' ? spawn++ : 0, false);
      if (!inside(this.level, it)) g.visible = false;
      this.gizmos.add(g);
    }
  }

  private updateGhost(): void {
    const it = this.candidate(this.stroke?.y ?? this.cursor.y);
    const key = `${it.piece}|${it.rot}|${it.color ?? ''}|${this.level.items.filter((o) => o.piece === 'spawn').length}`;
    if (key !== this.ghostKey) {
      this.ghostKey = key;
      for (const c of [...this.ghost.children]) {
        this.ghost.remove(c);
        c.traverse((o) => {
          if (o instanceof THREE.Mesh) o.geometry.dispose();
          if (o instanceof THREE.Sprite) o.material.dispose();
        });
      }
      const def = this.piece;
      if (def.blocks) {
        const local: PlacedItem = { ...it, x: 0, y: 0, z: 0 };
        const g = new THREE.Group();
        for (const b of itemBlocks(local)) {
          const m = new THREE.Mesh(new THREE.BoxGeometry(...b.s), this.material('ghost', 0x9fd3ff, 0.45));
          m.position.set(...b.p);
          if (b.r) m.rotation.set(b.r[0] * THREE.MathUtils.DEG2RAD, b.r[1] * THREE.MathUtils.DEG2RAD, b.r[2] * THREE.MathUtils.DEG2RAD);
          g.add(m);
          const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0xffffff }));
          edges.position.copy(m.position);
          edges.rotation.copy(m.rotation);
          g.add(edges);
        }
        this.ghost.add(g);
      } else {
        const spawns = this.level.items.filter((o) => o.piece === 'spawn').length;
        const g = this.gizmo({ ...it, x: 0, y: 0, z: 0, rot: it.rot }, Math.min(spawns, 3), true);
        g.rotation.y = 0;
        this.ghost.add(g);
      }
    }
    this.ghost.position.set(it.x, it.y, it.z);
    this.ghost.children.forEach((c) => {
      if (!this.piece.blocks) c.rotation.y = it.rot * (Math.PI / 4);
    });
  }

  // ---------------------------------------------------------------- HUD

  private renderHud(k: EditorKeys): void {
    const lvl = this.level;
    const probs = problems(lvl);
    const color = BUILD_COLORS[this.colorIndex];
    const rows = (['build', 'play', 'vehicle'] as const)
      .map((cat) => {
        const head = { build: 'Build', play: 'Gameplay', vehicle: 'Vehicles' }[cat];
        const items = PIECES.map((p, i) => (p.category === cat ? `<div class="pc${i === this.pieceIndex ? ' sel' : ''}">${esc(p.name)}</div>` : '')).join('');
        return `<div class="cat">${head}</div>${items}`;
      })
      .join('');
    const mode = (name: string, on: boolean, list: string[]) =>
      on ? `<div class="mode ${list.length ? 'todo' : 'ok'}"><b>${name}</b> ${list.length ? esc(list.join(' · ')) : 'ready to play'}</div>` : '';
    const count = lvl.items.length;
    const toast = this.toast.left > 0 ? `<div class="toast">${esc(this.toast.text)}</div>` : '';
    const html = `
      <div class="top"><div class="name">${esc(lvl.name)}</div><div class="sub">${esc(SIZES[lvl.size].name)} · ${count} piece${count === 1 ? '' : 's'}${this.saveFailed ? ' · <span class="bad">not saved: browser storage is full</span>' : ' · saved'}</div></div>
      <div class="modes">${mode('Arena', lvl.modes.arena, probs.arena)}${mode('Battle', lvl.modes.battle, probs.battle)}</div>
      <div class="palette">${rows}</div>
      <div class="current"><b>${esc(this.piece.name)}</b> <span>${esc(this.piece.hint)}</span><br>
        Turn ${this.rot * 45}°${this.piece.blocks ? ` · Color ${color ? esc(color.name) : 'default'}` : ''}${this.lift ? ` · Raised ${this.lift} m` : ''}</div>
      <div class="keys"><b>${k.place}</b> place (hold to draw) · <b>${k.erase}</b> erase · <b>${k.rotate}</b> turn · <b>${k.piece}</b> piece · <b>${k.color}</b> color · <b>${k.lift}</b> raise/lower · <b>${k.undo}</b> undo<br>
        <b>${k.move}</b> move · <b>${k.camera}</b> camera · <b>${k.zoom}</b> zoom · <b>${k.menu}</b> menu: test, save, settings</div>
      ${toast}`;
    if (html === this.hudSignature) return;
    this.hudSignature = html;
    this.hud.innerHTML = html;
    this.hud.querySelector('.pc.sel')?.scrollIntoView({ block: 'nearest' });
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
