import * as THREE from 'three';

/** Bars are drawn on layer 6 + slot, so each player only sees their own. */
export const barLayer = (slot: number) => 6 + slot;
export const ALL_BAR_LAYERS = [6, 7, 8, 9];

const SHOW_FOR = 3; // seconds after the last hit
const WIDTH = 0.7;
const HEIGHT = 0.07;
/** Keep bars readable at range: never smaller than this fraction of the view height. */
const MIN_SCREEN = 0.0065;
/** The light "recent damage" chunk drains at this fraction of the bar per second. */
const TRAIL_RATE = 0.9;

interface Bar {
  group: THREE.Group;
  fill: THREE.Mesh;
  trail: THREE.Mesh;
  target: number;
  ratio: number;
  trailRatio: number;
  left: number;
}

/**
 * Health bars over targets you've hit (one set per player). Shows how much each
 * hit took off: the bar drops immediately, and a light chunk drains after it.
 */
export class TargetBars {
  private readonly bars = new Map<number, Bar[]>();
  private readonly geo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0); // origin at the left edge
  private readonly bgMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6, depthTest: false });
  private readonly trailMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, depthTest: false });

  constructor(private readonly scene: THREE.Scene) {}

  /** A player damaged a target: show or refresh its bar. */
  hit(slot: number, target: number, health: number, maxHealth: number, amount: number, heavy: boolean): void {
    let list = this.bars.get(slot);
    if (!list) this.bars.set(slot, (list = []));
    let bar = list.find((b) => b.target === target);
    if (!bar) {
      bar = list.find((b) => b.left <= 0) ?? this.create(slot, list);
      bar.target = target;
      // Start the "recent damage" chunk at the health before this hit.
      bar.trailRatio = Math.min(1, (health + amount) / maxHealth);
    }
    bar.ratio = health / maxHealth;
    bar.left = SHOW_FOR;
    (bar.fill.material as THREE.MeshBasicMaterial).color.set(heavy ? 0xe0a030 : 0xe04a3a);
  }

  /**
   * Position and fade bars. `targetPos` returns where a target's bar should sit,
   * or null if it no longer exists; `camera` is the player's own camera.
   */
  update(
    dt: number,
    targetPos: (id: number) => THREE.Vector3 | null,
    camera: (slot: number) => THREE.PerspectiveCamera | null,
  ): void {
    for (const [slot, list] of this.bars) {
      const cam = camera(slot);
      for (const b of list) {
        b.left -= dt;
        const pos = b.left > 0 ? targetPos(b.target) : null;
        b.group.visible = !!pos && !!cam;
        if (!pos || !cam) continue;
        b.trailRatio = Math.max(b.ratio, b.trailRatio - TRAIL_RATE * dt);
        b.fill.scale.x = Math.max(0.0001, b.ratio) * WIDTH;
        b.trail.scale.x = Math.max(0.0001, b.trailRatio) * WIDTH;
        b.group.position.copy(pos);
        b.group.quaternion.copy(cam.quaternion); // face this player's camera
        const dist = cam.position.distanceTo(pos);
        const minWorld = 2 * dist * Math.tan(((cam.fov * Math.PI) / 180) / 2) * MIN_SCREEN;
        b.group.scale.setScalar(Math.max(1, minWorld / HEIGHT));
      }
    }
  }

  /** New mission: hide every bar. */
  clear(): void {
    for (const list of this.bars.values()) for (const b of list) {
      b.left = 0;
      b.group.visible = false;
    }
  }

  private create(slot: number, list: Bar[]): Bar {
    const group = new THREE.Group();
    const mk = (mat: THREE.Material, w: number, h: number, z: number) => {
      const m = new THREE.Mesh(this.geo, mat);
      m.scale.set(w, h, 1);
      m.position.set(-WIDTH / 2, 0, z);
      m.renderOrder = 10 + z * 100;
      m.layers.set(barLayer(slot));
      group.add(m);
      return m;
    };
    const bg = mk(this.bgMat, WIDTH, HEIGHT + 0.03, 0);
    bg.position.x = -WIDTH / 2 - 0.015;
    bg.scale.x = WIDTH + 0.03;
    const trail = mk(this.trailMat, WIDTH, HEIGHT, 0.001);
    const fill = mk(new THREE.MeshBasicMaterial({ color: 0xe04a3a, depthTest: false }), WIDTH, HEIGHT, 0.002);
    group.layers.set(barLayer(slot));
    group.visible = false;
    this.scene.add(group);
    const bar: Bar = { group, fill, trail, target: -1, ratio: 1, trailRatio: 1, left: 0 };
    list.push(bar);
    return bar;
  }
}
