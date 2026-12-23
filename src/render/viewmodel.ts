import { addGrip } from './character';
import * as THREE from 'three';
import { THEMES, type ThemeDef } from '../content/themes';
import { WEAPONS, type WeaponDef, type WeaponModel } from '../content/weapons';

/** Theme options for a gun model. `player` = the owner's color, for 'player' theme colors. */
export interface GunLook {
  theme: ThemeDef;
  player: number;
}

/** Low-poly gun built from boxes. Origin = where the hand holds it; -Z = forward. */
export function buildGunModel(m: WeaponModel, look: GunLook = { theme: THEMES.classic, player: 0xffffff }): { group: THREE.Group; muzzle: THREE.Object3D; sightHeight: number } {
  const group = new THREE.Group();
  const g = look.theme.gun;
  const pick = (c: number | 'player' | null, own: number) => (c === 'player' ? look.player : (c ?? own));
  const plastic = look.theme.figure === 'toy';
  const mat = new THREE.MeshStandardMaterial({ color: pick(g.color, m.color), roughness: plastic ? 0.35 : 0.55, metalness: g.color === null ? 0.3 : 0 });
  const accent = plastic ? mat : new THREE.MeshStandardMaterial({ color: pick(g.accent, m.accent), roughness: 0.8 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, material = mat) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  // Receiver centered slightly ahead of the grip.
  box(0.055, 0.075, m.body, 0, 0.02, -m.body / 2 + 0.06);
  // Barrel.
  if (m.barrel > 0) box(0.025, 0.025, m.barrel, 0, 0.035, -m.body + 0.06 - m.barrel / 2);
  // Stock.
  // Kept low and short: it sits under your cheek when aiming, so a full-size
  // stock would fill the bottom of the screen.
  if (m.stock > 0) box(0.04, 0.05, m.stock * 0.7, 0, -0.02, 0.06 + (m.stock * 0.7) / 2, accent);
  // Grip.
  box(0.04, 0.09, 0.045, 0, -0.055, 0.02, accent);
  // Magazine.
  if (m.mag > 0) box(0.035, m.mag, 0.06, 0, -0.02 - m.mag / 2, -m.body * 0.45);
  // Handguard / pump.
  if (m.barrel > 0.2) box(0.05, 0.045, m.barrel * 0.5, 0, 0.015, -m.body + 0.06 - m.barrel * 0.3, accent);

  // Sights: an optic tube, or front/rear posts.
  let sightHeight: number;
  if (m.optic) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.18, 10).rotateX(Math.PI / 2), mat);
    tube.position.set(0, 0.088, -m.body * 0.45);
    group.add(tube);
    sightHeight = 0.088;
  } else {
    // Thin front post and an open rear notch (two small ears), so the target
    // stays visible when aiming.
    box(0.006, 0.026, 0.008, 0, 0.07, -m.body + 0.08);
    box(0.008, 0.02, 0.008, -0.013, 0.067, 0.03);
    box(0.008, 0.02, 0.008, 0.013, 0.067, 0.03);
    sightHeight = 0.08;
  }

  let muzzleZ = -m.body + 0.06 - m.barrel - 0.02;
  if (g.extra === 'hopper') {
    // Paintball hopper, off to the left so it doesn't block the sights.
    const hopper = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8).scale(1, 0.8, 1.6), accent);
    hopper.position.set(-0.06, 0.045, -m.body * 0.3);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.04, 8), mat);
    neck.position.set(-0.035, 0.035, -m.body * 0.3);
    neck.rotation.z = -1.0;
    group.add(hopper, neck);
  } else if (g.extra === 'plunger') {
    // A rubber plunger cup on the muzzle.
    const cupMat = new THREE.MeshStandardMaterial({ color: 0x9b2a1e, roughness: 0.5 });
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.03, 0.07, 14, 1, true).rotateX(-Math.PI / 2), cupMat);
    cupMat.side = THREE.DoubleSide;
    cup.position.set(0, 0.035, muzzleZ - 0.03);
    group.add(cup);
    muzzleZ -= 0.07;
  } else if (g.extra === 'studs') {
    // Building-brick studs along the top, in the accent color, behind the sights.
    const studMat = accent === mat ? mat : accent;
    for (let i = 0; i < 3; i++) {
      const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.012, 10), studMat);
      stud.position.set(i % 2 ? 0.016 : -0.016, 0.064, -m.body * 0.25 - i * 0.05);
      group.add(stud);
    }
  }

  addGrip(group, look.theme, look.player, m.body);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.035, muzzleZ);
  group.add(muzzle);
  group.traverse((o) => (o.castShadow = false));
  return { group, muzzle, sightHeight };
}

/** What the viewmodel animates from (read from sim state each frame). */
export interface ViewmodelInput {
  def: WeaponDef;
  ads: number;
  /** 0–1 progress through a reload, or -1 when not reloading. */
  reload: number;
  /** 0–1 progress through a swap (raise), or -1. */
  swap: number;
  sprinting: boolean;
  /** Horizontal speed, m/s. */
  speed: number;
  grounded: boolean;
  /** Look change this frame (radians) for sway. */
  lookYaw: number;
  lookPitch: number;
  /** Hide the gun (full scope). */
  hidden: boolean;
}

const HIP = new THREE.Vector3(0.13, -0.15, -0.42);
/** Eye distance behind the rear sight when aiming. */
const ADS_Z = -0.4;

/**
 * One player's first-person gun, rendered in its own scene after the world with
 * a cleared depth buffer so it never clips into walls (PLAN.md §3).
 */
export class Viewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 5);
  private readonly rig = new THREE.Group();
  private readonly models = new Map<string, ReturnType<typeof buildGunModel>>();
  private currentId = '';
  private readonly flash: THREE.Mesh;
  private flashLeft = 0;
  private kick = 0;
  private bobT = 0;
  private swayX = 0;
  private swayY = 0;

  constructor(look: GunLook = { theme: THEMES.classic, player: 0xffffff }) {
    this.scene.add(new THREE.HemisphereLight(0xe6eef5, 0x4a4238, 1.6));
    const key = new THREE.DirectionalLight(0xfff2dd, 1.6);
    key.position.set(1, 2, 1);
    this.scene.add(key, this.rig);
    for (const def of Object.values(WEAPONS)) {
      const model = buildGunModel(def.model, look);
      model.group.visible = false;
      this.rig.add(model.group);
      this.models.set(def.id, model);
    }
    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.MeshBasicMaterial({
        color: look.theme.shots.tracer === 'shooter' ? look.player : look.theme.shots.flash,
        transparent: true,
        // A glowing flash for guns; paint and poop are a solid puff.
        blending: look.theme.shots.mark === 'hole' ? THREE.AdditiveBlending : THREE.NormalBlending,
        opacity: look.theme.shots.mark === 'hole' ? 1 : 0.85,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.flash.visible = false;
    this.rig.add(this.flash); // re-parented to the current gun's muzzle in update()
  }

  /** Show every model and the flash, so shaders compile before first use. */
  setWarmup(on: boolean): void {
    for (const [id, m] of this.models) m.group.visible = on || id === this.currentId;
    this.flash.visible = on;
  }

  onShot(def: WeaponDef): void {
    this.flashLeft = 0.05;
    this.kick = Math.min(1, this.kick + Math.min(1, def.recoil.pitch / 2.5) + 0.25);
    this.flash.rotation.z = Math.random() * Math.PI; // cosmetic only
  }

  update(input: ViewmodelInput, dt: number): void {
    const model = this.models.get(input.def.id)!;
    if (input.def.id !== this.currentId) {
      const old = this.models.get(this.currentId);
      if (old) old.group.visible = false;
      model.group.visible = true;
      model.muzzle.add(this.flash);
      this.currentId = input.def.id;
    }
    this.rig.visible = !input.hidden;

    const ads = smooth(input.ads);
    // ADS: line the sights up with the screen center.
    const adsPos = new THREE.Vector3(0, -model.sightHeight, ADS_Z);
    const pos = HIP.clone().lerp(adsPos, ads);
    const rot = new THREE.Euler();

    // Walk bob (less while aiming), sprint tilt.
    const moving = input.grounded ? Math.min(1, input.speed / 4.5) : 0;
    this.bobT += dt * (input.sprinting ? 13 : 9) * moving;
    const bob = (1 - ads * 0.85) * moving;
    pos.x += Math.sin(this.bobT) * 0.012 * bob;
    pos.y += Math.abs(Math.cos(this.bobT)) * 0.012 * bob;
    if (input.sprinting) {
      pos.x -= 0.06;
      pos.y -= 0.05;
      rot.y += 0.6;
      rot.x -= 0.25;
    }

    // Look sway: the gun lags behind the camera a little.
    this.swayX = damp(this.swayX, -input.lookYaw * 1.2, 10, dt);
    this.swayY = damp(this.swayY, input.lookPitch * 1.2, 10, dt);
    const sway = 1 - ads * 0.8;
    pos.x += clamp(this.swayX, -0.04, 0.04) * sway;
    pos.y += clamp(this.swayY, -0.04, 0.04) * sway;

    // Recoil kick: back and up, settling quickly.
    this.kick = damp(this.kick, 0, 14, dt);
    pos.z += this.kick * 0.05;
    rot.x += this.kick * 0.12 * (1 - ads * 0.75);

    // Reload: dip down and roll. Swap: rise from below.
    if (input.reload >= 0) {
      const r = Math.sin(Math.PI * input.reload);
      pos.y -= r * 0.12;
      rot.z += r * 0.5;
      rot.x += r * 0.3;
    }
    if (input.swap >= 0) {
      const s = 1 - smooth(input.swap);
      pos.y -= s * 0.25;
      rot.x -= s * 0.6;
    }

    this.rig.position.copy(pos);
    this.rig.rotation.copy(rot);

    this.flashLeft -= dt;
    this.flash.visible = this.flashLeft > 0 && !input.hidden;
  }
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function damp(v: number, target: number, rate: number, dt: number): number {
  return target + (v - target) * Math.exp(-rate * dt);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
