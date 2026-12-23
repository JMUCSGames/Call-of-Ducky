import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TEAMS } from '../game/battle';
import type { ThemeDef } from '../content/themes';
import type { VehicleKind } from '../content/vehicles';
import type { Vehicle } from '../game/vehicle';

/** Body paint per theme (team colors go on the stripes; Toy Soldiers are one plastic color per team). */
function paint(theme: ThemeDef, team: number): { body: number; trim: number; dark: number } {
  const teamHex = team >= 0 ? new THREE.Color(TEAMS[team]!.color).getHex() : 0x9aa0a6;
  switch (theme.id) {
    case 'toy': {
      const c = team === 1 ? 0xc8a466 : team === 0 ? 0x50892e : 0x8a8f86;
      return { body: c, trim: c, dark: new THREE.Color(c).multiplyScalar(0.7).getHex() };
    }
    case 'paint':
    case 'bricks':
      return { body: teamHex, trim: 0xf4f1ea, dark: 0x2c2f36 };
    case 'potty':
      return { body: 0xf2f0ea, trim: teamHex, dark: 0x6f8a92 };
    default:
      return { body: 0x5d6b47, trim: teamHex, dark: 0x23272b };
  }
}

interface Model {
  root: THREE.Group;
  /** Turns with the gun's yaw (relative to the vehicle), and its pitch. */
  turret: THREE.Group;
  gun: THREE.Group;
  wheels: THREE.Mesh[];
  mats: THREE.MeshStandardMaterial[];
  wrecked: boolean;
  spin: number;
}

/**
 * Low-poly vehicles and gun emplacements built from boxes and cylinders
 * (PLAN.md §8), one model per sim vehicle, moved and aimed every frame.
 */
export class VehicleModels {
  private readonly models = new Map<number, Model>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly theme: ThemeDef,
  ) {}

  sync(vehicles: readonly Vehicle[], alpha: number, dt: number): void {
    for (const v of vehicles) {
      let m = this.models.get(v.id);
      if (!m) {
        m = this.build(v.def.kind, v.team);
        this.scene.add(m.root);
        this.models.set(v.id, m);
      }
      const p = v.prevPos;
      m.root.position.set(p.x + (v.pos.x - p.x) * alpha, p.y + (v.pos.y - p.y) * alpha, p.z + (v.pos.z - p.z) * alpha);
      const yaw = lerpAngle(v.prevYaw, v.yaw, alpha);
      m.root.rotation.set(v.pitch, yaw, -v.roll, 'YXZ');
      m.turret.rotation.y = lerpAngle(v.prevGunYaw, v.gunYaw, alpha) - yaw;
      m.gun.rotation.x = v.prevGunPitch + (v.gunPitch - v.prevGunPitch) * alpha;
      m.spin += (v.speed * dt) / 0.42;
      for (const w of m.wheels) w.rotation.x = -m.spin;
      if (v.destroyed && !m.wrecked) {
        m.wrecked = true;
        for (const mat of m.mats) mat.color.multiplyScalar(0.25);
        m.turret.rotation.z = 0.25;
      }
    }
  }

  /** Where a gun's sight is, for the gunner's first-person camera. */
  gunObject(id: number): THREE.Object3D | null {
    return this.models.get(id)?.gun ?? null;
  }

  reset(): void {
    for (const m of this.models.values()) {
      this.scene.remove(m.root);
      release(m.root);
    }
    this.models.clear();
  }

  dispose(): void {
    this.reset();
  }

  private build(kind: VehicleKind, team: number): Model {
    const c = paint(this.theme, team);
    const plastic = this.theme.id === 'toy' || this.theme.id === 'bricks';
    const mat = (color: number, rough = plastic ? 0.4 : 0.75) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: plastic ? 0 : 0.15 });
    const body = mat(c.body);
    const trim = mat(c.trim);
    const dark = mat(c.dark, 0.85);
    const root = new THREE.Group();
    const turret = new THREE.Group();
    const gun = new THREE.Group();
    const wheels: THREE.Mesh[] = [];
    const box = (parent: THREE.Object3D, m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.04) => {
      const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2, h / 2, d / 2)), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const cyl = (parent: THREE.Object3D, m: THREE.Material, r: number, len: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z') => {
      const g = new THREE.CylinderGeometry(r, r, len, 14);
      if (axis === 'x') g.rotateZ(Math.PI / 2);
      if (axis === 'z') g.rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const wheel = (parent: THREE.Object3D, r: number, w: number, x: number, y: number, z: number) => {
      const mesh = cyl(parent, dark, r, w, x, y, z, 'x');
      // A hub so the spin shows.
      const hub = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, r * 0.5, r * 0.5), trim);
      mesh.add(hub);
      wheels.push(mesh);
    };
    const mg = (parent: THREE.Object3D) => {
      box(parent, dark, 0.16, 0.18, 0.62, 0, 0, -0.15);
      cyl(parent, dark, 0.035, 0.75, 0, 0.02, -0.8, 'z');
      // Gun shield, split so the gunner sights through the middle.
      for (const s of [-1, 1]) box(parent, trim, 0.16, 0.26, 0.04, s * 0.17, -0.02, -0.32, 0.02);
      box(parent, dark, 0.05, 0.12, 0.05, 0, -0.14, 0.05);
    };

    if (kind === 'jeep') {
      box(root, body, 2.0, 0.5, 4.3, 0, 0.78, 0, 0.12);
      box(root, body, 1.9, 0.32, 1.4, 0, 1.18, -1.4, 0.1);
      box(root, trim, 2.02, 0.12, 4.32, 0, 0.82, 0, 0.04);
      // Windshield frame, seats, rear bed sides.
      for (const s of [-1, 1]) box(root, dark, 0.07, 0.6, 0.07, s * 0.9, 1.6, -0.62);
      box(root, dark, 1.9, 0.07, 0.07, 0, 1.9, -0.62);
      for (const s of [-1, 1]) box(root, dark, 0.6, 0.5, 0.6, s * 0.45, 1.2, 0, 0.08);
      for (const s of [-1, 1]) box(root, body, 0.12, 0.4, 1.9, s * 0.94, 1.2, 1.15);
      for (const [x, z] of [[-1, -1.4], [1, -1.4], [-1, 1.4], [1, 1.4]] as const) wheel(root, 0.42, 0.32, x * 1.02, 0.42, z);
      // Gun post and the MG on top.
      cyl(root, dark, 0.06, 0.8, 0, 1.85, 0.85, 'y');
      turret.position.set(0, 2.25, 0.85);
      mg(gun);
    } else if (kind === 'tank') {
      box(root, body, 3.0, 0.8, 6.2, 0, 0.85, 0, 0.1);
      box(root, body, 3.3, 0.55, 5.4, 0, 1.55, 0.1, 0.12);
      box(root, trim, 3.32, 0.12, 0.6, 0, 1.6, 2.2, 0.04);
      for (const s of [-1, 1]) {
        box(root, dark, 0.7, 0.95, 6.7, s * 1.55, 0.5, 0, 0.3);
        for (let i = 0; i < 5; i++) wheel(root, 0.34, 0.74, s * 1.55, 0.42, -2.4 + i * 1.2);
      }
      turret.position.set(0, 1.85, 0.3);
      box(turret, body, 2.2, 0.7, 2.7, 0, 0.35, 0.2, 0.18);
      box(turret, trim, 2.22, 0.12, 1.0, 0, 0.55, 0.9, 0.04);
      cyl(turret, dark, 0.22, 0.3, 0.55, 0.8, 0.6, 'y');
      // The gun pivots at its own height on the turret (sim pivot y 2.5).
      gun.position.y = 0.65;
      box(gun, body, 0.7, 0.5, 0.6, 0, 0, -0.9, 0.08);
      cyl(gun, dark, 0.12, 3.0, 0, 0, -2.4, 'z');
      cyl(gun, dark, 0.16, 0.4, 0, 0, -3.7, 'z');
    } else {
      // Emplacement: a curved sandbag wall with the gun on a post behind it.
      const bag = mat(this.theme.palette.sand, 0.95);
      const geo = new RoundedBoxGeometry(0.62, 0.27, 0.42, 2, 0.1);
      for (let row = 0; row < 4; row++) {
        for (let i = -2; i <= 2; i++) {
          const a = i * 0.22 + (row % 2 ? 0.11 : 0);
          const mesh = new THREE.Mesh(geo, bag);
          mesh.position.set(Math.sin(a) * 2.1, 0.14 + row * 0.27, -0.95 + 2.1 - Math.cos(a) * 2.1);
          mesh.rotation.y = -a;
          mesh.castShadow = mesh.receiveShadow = true;
          root.add(mesh);
        }
      }
      cyl(root, dark, 0.05, 0.25, 0, 1.15, -0.65, 'y');
      turret.position.set(0, 1.3, -0.65);
      if (kind === 'mg') mg(gun);
      else {
        cyl(gun, body, 0.11, 1.7, 0, 0.05, -0.4, 'z');
        cyl(gun, trim, 0.13, 0.12, 0, 0.05, -1.2, 'z');
        box(gun, dark, 0.08, 0.14, 0.2, 0.16, 0.12, -0.2);
        box(gun, dark, 0.06, 0.2, 0.08, 0, -0.12, 0.05);
      }
      return { root, turret: withGun(root, turret, gun), gun, wheels, mats: [body, trim, dark, bag], wrecked: false, spin: 0 };
    }
    return { root, turret: withGun(root, turret, gun), gun, wheels, mats: [body, trim, dark], wrecked: false, spin: 0 };
  }
}

function withGun(root: THREE.Group, turret: THREE.Group, gun: THREE.Group): THREE.Group {
  turret.add(gun);
  root.add(turret);
  return turret;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function release(root: THREE.Object3D): void {
  const mats = new Set<THREE.Material>();
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      mats.add(o.material as THREE.Material);
    }
  });
  mats.forEach((m) => m.dispose());
}
