import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { ThemeDef } from '../content/themes';
import type { PetId } from '../content/looks';
import type { Pet } from '../game/pet';
import type { HealCloud, PowerUp } from '../game/powerups';

type Kind = Exclude<PetId, 'none'>;

/** Colors for each animal: main coat, belly/face, dark (nose, hooves, eyes). */
const COATS: Record<Kind, { main: number; light: number; dark: number }> = {
  dog: { main: 0xb07a46, light: 0xf3e2c8, dark: 0x2a1d14 },
  cat: { main: 0xe39a4a, light: 0xfbe6cc, dark: 0x2a1d14 },
  camel: { main: 0xd2a96a, light: 0xe8cc98, dark: 0x3a2a1a },
  alpaca: { main: 0xf1e6d2, light: 0xfff8ec, dark: 0x3a2f28 },
  bear: { main: 0x5b3a26, light: 0x8a6448, dark: 0x1a120c },
  badger: { main: 0x1f1f22, light: 0xd9d6cf, dark: 0x0c0c0d },
  monkey: { main: 0x7a5130, light: 0xe2bf96, dark: 0x22160e },
};

export interface PetRig {
  root: THREE.Group;
  /** Front-left, front-right, back-left, back-right. */
  legs: THREE.Group[];
  head: THREE.Group;
  tail: THREE.Group | null;
  phase: number;
  t: number;
}

/**
 * Service animals, healing clouds and power-up pickups (ADDONS.md). Low-poly,
 * built from primitives like the vehicles; pets in the Toy Soldiers theme are
 * one plastic color like the soldiers.
 */
export class AddonModels {
  private readonly pets = new Map<number, { kind: Kind; rig: PetRig }>();
  private readonly clouds = new Map<number, THREE.Group>();
  private readonly pickups: THREE.Group[] = [];
  private readonly puffGeo = new THREE.SphereGeometry(1, 14, 10);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly theme: ThemeDef,
  ) {}

  /** `owners`: each pet's player's plastic color (Toy Soldiers). */
  sync(pets: Pet[], clouds: readonly HealCloud[], pickups: readonly PowerUp[], alpha: number, dt: number, plastic: (slot: number) => number): void {
    // Pets.
    const seen = new Set<number>();
    for (const pet of pets) {
      seen.add(pet.owner);
      let entry = this.pets.get(pet.owner);
      if (entry && entry.kind !== pet.kind) {
        this.drop(entry.rig.root);
        entry = undefined;
      }
      if (!entry) {
        entry = { kind: pet.kind, rig: buildPet(pet.kind, this.theme, this.theme.id === 'toy' ? plastic(pet.owner) : null) };
        this.scene.add(entry.rig.root);
        this.pets.set(pet.owner, entry);
      }
      animatePet(entry.rig, pet, alpha, dt);
    }
    for (const [owner, e] of this.pets) {
      if (seen.has(owner)) continue;
      this.drop(e.rig.root);
      this.pets.delete(owner);
    }

    // Healing clouds: rainbow puffs that swell in, drift, and fade out.
    const live = new Set<number>();
    for (const c of clouds) {
      live.add(c.id);
      let g = this.clouds.get(c.id);
      if (!g) {
        g = this.buildCloud(c);
        this.scene.add(g);
        this.clouds.set(c.id, g);
      }
      const age = c.duration - c.left;
      const grow = Math.min(1, age / 0.35);
      const fade = Math.min(1, c.left / 1.5);
      g.children.forEach((m, i) => {
        const mesh = m as THREE.Mesh;
        const d = mesh.userData as { base: THREE.Vector3; r: number; hue: number; speed: number };
        const wob = Math.sin(age * d.speed + i) * 0.15;
        mesh.position.set(d.base.x * grow, d.base.y + wob, d.base.z * grow);
        mesh.scale.setScalar(d.r * (0.3 + 0.7 * grow) * (1 + 0.06 * Math.sin(age * 3 + i)));
        const mat = mesh.material as THREE.MeshBasicMaterial;
        mat.color.setHSL((d.hue + age * 0.08) % 1, 1, 0.58);
        mat.opacity = 0.3 * fade;
      });
    }
    for (const [id, g] of this.clouds) {
      if (live.has(id)) continue;
      this.drop(g);
      this.clouds.delete(id);
    }

    // Pickups: a bobbing, turning healing bomb on a glowing ring.
    while (this.pickups.length < pickups.length) {
      const g = buildPickup();
      this.scene.add(g);
      this.pickups.push(g);
    }
    this.pickups.forEach((g, i) => {
      const u = pickups[i];
      g.visible = !!u && u.respawn <= 0;
      if (!u || !g.visible) return;
      const t = performance.now() / 1000 + i;
      g.position.set(u.pos.x, u.pos.y, u.pos.z);
      const bomb = g.children[0]!;
      bomb.position.y = 0.55 + Math.sin(t * 2.2) * 0.08;
      bomb.rotation.y = t * 1.6;
    });
  }

  reset(): void {
    for (const e of this.pets.values()) this.drop(e.rig.root);
    this.pets.clear();
    for (const g of this.clouds.values()) this.drop(g);
    this.clouds.clear();
    for (const g of this.pickups) this.drop(g);
    this.pickups.length = 0;
  }

  dispose(): void {
    this.reset();
    this.puffGeo.dispose();
  }

  private buildCloud(c: HealCloud): THREE.Group {
    const g = new THREE.Group();
    g.position.set(c.pos.x, c.pos.y, c.pos.z);
    const n = 16;
    for (let i = 0; i < n; i++) {
      // Golden-angle spread over a low dome.
      const a = i * 2.39996;
      const rr = c.radius * 0.85 * Math.sqrt((i + 0.5) / n);
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0, toneMapped: false });
      const m = new THREE.Mesh(this.puffGeo, mat);
      m.userData = { base: new THREE.Vector3(Math.cos(a) * rr, 0.5 + (i % 4) * 0.35, Math.sin(a) * rr), r: 0.9 + (i % 3) * 0.35, hue: i / n, speed: 1 + (i % 5) * 0.3 };
      m.renderOrder = 2;
      g.add(m);
    }
    return g;
  }

  private drop(root: THREE.Object3D): void {
    this.scene.remove(root);
    const mats = new Set<THREE.Material>();
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o.geometry !== this.puffGeo) o.geometry.dispose();
      mats.add(o.material as THREE.Material);
    });
    mats.forEach((m) => m.dispose());
  }
}

function buildPickup(): THREE.Group {
  const g = new THREE.Group();
  const bomb = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 12), new THREE.MeshStandardMaterial({ color: 0x47d46b, emissive: 0x0d5a22, roughness: 0.35 }));
  shell.castShadow = true;
  bomb.add(shell);
  const cross = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x666666 });
  for (const s of [-1, 1]) {
    bomb.add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.06).translate(0, 0, s * 0.19), cross));
    bomb.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.06).translate(0, 0, s * 0.19), cross));
  }
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 10), new THREE.MeshStandardMaterial({ color: 0xff6fb5 }));
  cap.position.y = 0.22;
  bomb.add(cap);
  g.add(bomb);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x6bff9a, transparent: true, opacity: 0.55, depthWrite: false }));
  ring.position.y = 0.03;
  g.add(ring);
  return g;
}

// ---------------------------------------------------------------- animals

interface Shape {
  /** Body: length (z), height, width, and how high its middle is. */
  body: [number, number, number, number];
  /** Leg length and thickness; front legs × this (monkeys' long arms). */
  leg: [number, number];
  front: number;
  /** Head size, and where it sits relative to the front of the body (up, forward). */
  head: [number, number, number];
  /** Neck (camels, alpacas): length and forward lean, or null. */
  neck: [number, number] | null;
  ears: 'flop' | 'point' | 'round' | 'small' | 'long';
  snout: number;
  tail: 'up' | 'long' | 'short' | 'curl' | 'tuft';
}

const SHAPES: Record<Kind, Shape> = {
  dog: { body: [0.62, 0.3, 0.26, 0.48], leg: [0.33, 0.055], front: 1, head: [0.22, 0.14, 0.06], neck: null, ears: 'flop', snout: 0.12, tail: 'up' },
  cat: { body: [0.46, 0.2, 0.18, 0.3], leg: [0.22, 0.035], front: 1, head: [0.17, 0.1, 0.04], neck: null, ears: 'point', snout: 0.03, tail: 'long' },
  camel: { body: [1.15, 0.55, 0.45, 1.3], leg: [1.0, 0.07], front: 1, head: [0.24, 0, 0], neck: [0.75, 0.9], ears: 'small', snout: 0.2, tail: 'tuft' },
  alpaca: { body: [0.8, 0.48, 0.4, 0.92], leg: [0.66, 0.065], front: 1, head: [0.22, 0, 0], neck: [0.62, 0.2], ears: 'long', snout: 0.08, tail: 'short' },
  bear: { body: [1.0, 0.62, 0.56, 0.72], leg: [0.42, 0.12], front: 1, head: [0.36, 0.12, 0.1], neck: null, ears: 'round', snout: 0.12, tail: 'short' },
  badger: { body: [0.56, 0.22, 0.25, 0.2], leg: [0.12, 0.05], front: 1, head: [0.17, 0.02, 0.05], neck: null, ears: 'small', snout: 0.08, tail: 'short' },
  monkey: { body: [0.34, 0.34, 0.26, 0.5], leg: [0.3, 0.045], front: 1.35, head: [0.24, 0.2, 0.02], neck: null, ears: 'round', snout: 0.04, tail: 'curl' },
};

export function buildPet(kind: Kind, theme: ThemeDef, mono: number | null): PetRig {
  const sh = SHAPES[kind];
  const coat = COATS[kind];
  const plastic = theme.id === 'toy' || theme.id === 'bricks' || theme.id === 'potty';
  const mk = (c: number) => new THREE.MeshStandardMaterial({ color: mono ?? c, roughness: plastic ? 0.35 : 0.8 });
  const main = mk(coat.main);
  const light = mk(coat.light);
  const dark = mk(coat.dark);
  const eyeMat = mono !== null ? dark : new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });
  const root = new THREE.Group();
  const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const rbox = (w: number, h: number, d: number, r = 0.4) => new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * r);
  const ball = (r: number) => new THREE.SphereGeometry(r, 14, 10);

  const [len, bh, bw, by] = sh.body;
  // Body (forward = -Z). Monkeys sit up a bit.
  const body = add(root, rbox(bw, bh, len), main, 0, by, 0);
  if (kind === 'monkey') body.rotation.x = -0.5;
  if (kind === 'badger') add(root, rbox(bw * 0.9, bh * 0.4, len * 0.95), light, 0, by + bh * 0.38, 0.02);
  if (kind === 'alpaca') for (let i = 0; i < 5; i++) add(root, ball(bh * 0.42), main, (i % 2 ? 0.08 : -0.08), by + bh * 0.25, -len * 0.35 + i * len * 0.18);
  if (kind === 'camel') {
    add(root, ball(0.22), main, 0, by + bh * 0.5, -len * 0.18).scale.set(1, 1.1, 1.2);
    add(root, ball(0.2), main, 0, by + bh * 0.5, len * 0.2).scale.set(1, 1.05, 1.2);
  }
  if (kind !== 'badger' && kind !== 'alpaca') add(root, rbox(bw * 0.7, bh * 0.3, len * 0.7), light, 0, by - bh * 0.38, 0);

  // Legs (pivot at the hip, hanging down).
  const legs: THREE.Group[] = [];
  const [ll, lt] = sh.leg;
  for (const [x, z, front] of [[-1, -1, true], [1, -1, true], [-1, 1, false], [1, 1, false]] as const) {
    const hip = new THREE.Group();
    const len2 = ll * (front ? sh.front : 1);
    hip.position.set(x * (bw / 2 - lt), by - bh * 0.3, z * (len / 2 - lt * 1.4));
    if (kind === 'monkey' && front) hip.position.y = by + bh * 0.1;
    add(hip, new THREE.CylinderGeometry(lt, lt * 0.85, len2, 8), main, 0, -len2 / 2, 0);
    add(hip, ball(lt * 1.15), kind === 'camel' || kind === 'alpaca' ? dark : kind === 'monkey' ? light : main, 0, -len2 + lt * 0.4, -lt * 0.3);
    root.add(hip);
    legs.push(hip);
  }

  // Neck and head.
  const head = new THREE.Group();
  const [hs, hup, hfwd] = sh.head;
  if (sh.neck) {
    const [nl, lean] = sh.neck;
    const base = new THREE.Vector3(0, by + bh * 0.2, -len / 2 + 0.05);
    const top = base.clone().add(new THREE.Vector3(0, Math.cos(lean * 0.6) * nl, -Math.sin(lean * 0.6) * nl));
    const neck = add(root, new THREE.CylinderGeometry(bw * 0.2, bw * 0.28, nl, 10), kind === 'alpaca' ? light : main, 0, (base.y + top.y) / 2, (base.z + top.z) / 2);
    neck.rotation.x = -lean * 0.6;
    if (kind === 'alpaca') for (let i = 0; i < 3; i++) add(root, ball(bw * 0.24), main, 0, base.y + (top.y - base.y) * (0.25 + i * 0.3), base.z + (top.z - base.z) * (0.25 + i * 0.3));
    head.position.copy(top);
  } else {
    head.position.set(0, by + hup, -len / 2 - hfwd);
  }
  const skull = add(head, ball(hs / 2), kind === 'monkey' ? main : kind === 'badger' ? light : main, 0, 0, 0);
  skull.scale.set(1, kind === 'camel' ? 0.8 : 1, kind === 'camel' || kind === 'alpaca' ? 1.25 : 1);
  if (sh.snout > 0) {
    const sn = add(head, rbox(hs * 0.55, hs * 0.45, sh.snout + hs * 0.2, 0.45), kind === 'monkey' ? light : kind === 'badger' ? dark : light, 0, -hs * 0.12, -hs * 0.45 - sh.snout / 2);
    add(head, ball(hs * 0.09), dark, 0, -hs * 0.02, sn.position.z - sh.snout / 2 - hs * 0.1);
  }
  if (kind === 'monkey') add(head, ball(hs * 0.36), light, 0, -hs * 0.05, -hs * 0.3).scale.set(1.2, 1, 0.6);
  for (const s of [-1, 1]) {
    add(head, ball(hs * 0.075), eyeMat, s * hs * 0.24, hs * 0.1, -hs * 0.44);
    const earMat = kind === 'cat' || kind === 'alpaca' ? main : dark;
    switch (sh.ears) {
      case 'flop': {
        const e = add(head, rbox(hs * 0.18, hs * 0.5, hs * 0.3), dark, s * hs * 0.48, -hs * 0.05, 0);
        e.rotation.z = s * 0.25;
        break;
      }
      case 'point':
        add(head, new THREE.ConeGeometry(hs * 0.18, hs * 0.38, 4), earMat, s * hs * 0.27, hs * 0.5, 0);
        break;
      case 'long':
        add(head, new THREE.ConeGeometry(hs * 0.12, hs * 0.6, 6), earMat, s * hs * 0.22, hs * 0.6, hs * 0.05);
        break;
      case 'round':
        add(head, ball(hs * 0.18), kind === 'monkey' ? light : main, s * hs * 0.48, hs * 0.3, 0.02).scale.set(0.6, 1, 1);
        break;
      default:
        add(head, ball(hs * 0.1), main, s * hs * 0.4, hs * 0.38, 0.03);
    }
  }
  if (kind === 'badger') add(head, rbox(hs * 0.7, hs * 0.25, hs * 0.9), light, 0, hs * 0.4, 0.02);
  root.add(head);

  // Tail.
  let tail: THREE.Group | null = new THREE.Group();
  tail.position.set(0, by + bh * 0.2, len / 2);
  switch (sh.tail) {
    case 'up':
      add(tail, new THREE.CylinderGeometry(0.025, 0.04, 0.28, 8), main, 0, 0.12, 0.06).rotation.x = 0.5;
      break;
    case 'long':
      add(tail, new THREE.CylinderGeometry(0.018, 0.028, 0.42, 8), main, 0, 0.18, 0.08).rotation.x = 0.35;
      break;
    case 'curl': {
      const torus = add(tail, new THREE.TorusGeometry(0.12, 0.02, 6, 16, Math.PI * 1.5), main, 0, 0.02, 0.14);
      torus.rotation.y = Math.PI / 2;
      break;
    }
    case 'tuft':
      add(tail, new THREE.CylinderGeometry(0.02, 0.03, 0.45, 6), main, 0, -0.2, 0.04);
      add(tail, ball(0.05), dark, 0, -0.44, 0.04);
      break;
    default:
      add(tail, ball(Math.max(0.05, bh * 0.16)), kind === 'alpaca' ? light : main, 0, 0, 0.02);
  }
  root.add(tail);
  if (sh.tail === 'short') tail = null;
  return { root, legs, head, tail, phase: 0, t: Math.random() * 10 };
}

function animatePet(rig: PetRig, pet: Pet, alpha: number, dt: number): void {
  rig.root.visible = !pet.hidden;
  if (pet.hidden) return;
  const p = pet.prev;
  rig.root.position.set(p.x + (pet.pos.x - p.x) * alpha, p.y + (pet.pos.y - p.y) * alpha, p.z + (pet.pos.z - p.z) * alpha);
  let d = pet.yaw - pet.prevYaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  rig.root.rotation.y = pet.prevYaw + d * alpha;
  rig.t += dt;
  // Trot: diagonal pairs swing together, faster with speed.
  const moving = Math.min(1, pet.speed / 3);
  rig.phase += dt * (4 + pet.speed * 1.6);
  const swing = Math.sin(rig.phase) * 0.6 * moving;
  rig.legs.forEach((leg, i) => (leg.rotation.x = i === 0 || i === 3 ? swing : -swing));
  // Reviving: nuzzling (head bobs down and up). Idle: a little look around.
  if (pet.reviving) rig.head.rotation.x = -0.35 + Math.sin(rig.t * 9) * 0.25;
  else rig.head.rotation.x = Math.sin(rig.t * 1.3) * 0.08 * (1 - moving);
  rig.head.rotation.y = pet.reviving ? 0 : Math.sin(rig.t * 0.7) * 0.3 * (1 - moving);
  if (rig.tail) rig.tail.rotation.y = Math.sin(rig.t * (pet.reviving ? 14 : 5)) * 0.4;
  rig.root.position.y += Math.abs(Math.sin(rig.phase)) * 0.03 * moving;
}
