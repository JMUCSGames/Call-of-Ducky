import * as THREE from 'three';
import { THEMES, type ThemeDef } from '../content/themes';
import type { Enemy } from '../game/ai/enemy';
import { MOVE } from '../game/player/motor';

interface EnemyMesh {
  group: THREE.Group;
  /** Tips over on death; scaled for crouching. */
  pivot: THREE.Group;
  torsoMat: THREE.MeshStandardMaterial;
  gun: THREE.Group;
  flash: THREE.Mesh;
  marker: THREE.Mesh;
  flashLeft: number;
  hitLeft: number;
}

const WIDTH = { rifleman: 1, heavy: 1.25 };

/**
 * Low-poly enemy soldiers: dark bodies with a glowing visor so they read at
 * range against the greybox; heavies are wider with a gold vest (the same
 * "gold = armored" cue as the practice targets). Plus a red dot each on the
 * tactical map. Colors come from the theme; the toy theme makes each figure
 * one color of plastic on a little stand, like a cheap army man.
 */
export class EnemyModels {
  private readonly meshes = new Map<number, EnemyMesh>();
  private readonly warm: THREE.Group[] = [];
  private readonly torsoGeo = new THREE.CapsuleGeometry(0.33, 0.75, 4, 10);
  private readonly vestGeo = new THREE.BoxGeometry(0.64, 0.46, 0.5);
  private readonly headGeo = new THREE.SphereGeometry(0.19, 10, 8);
  private readonly visorGeo = new THREE.BoxGeometry(0.3, 0.08, 0.06);
  private readonly gunGeo = new THREE.BoxGeometry(0.07, 0.09, 0.62).translate(0, 0, -0.31);
  private readonly flashGeo = new THREE.OctahedronGeometry(0.09);
  private readonly markerGeo = new THREE.ConeGeometry(0.8, 1.8, 3).rotateX(-Math.PI / 2);
  private readonly baseGeo = new THREE.BoxGeometry(0.62, 0.05, 0.62).translate(0, 0.025, 0);
  private readonly helmetMat: THREE.MeshStandardMaterial;
  private readonly gunMat: THREE.MeshStandardMaterial;
  private readonly flashMat: THREE.MeshBasicMaterial;
  private readonly markerMat = new THREE.MeshBasicMaterial({ color: 0xe8453c });
  private readonly vestMats: Record<'rifleman' | 'heavy', THREE.MeshStandardMaterial>;
  private readonly visorMats: Record<'rifleman' | 'heavy', THREE.Material>;
  /** Toy theme: the one plastic per kind (cloned per figure for the hit flash). */
  private readonly toy: boolean;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly mapLayer: number,
    private readonly theme: ThemeDef = THEMES.classic,
  ) {
    this.toy = theme.figure === 'toy';
    const plastic = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.35 });
    const r = theme.rifleman;
    const h = theme.heavy;
    if (this.toy) {
      this.vestMats = { rifleman: plastic(r.body), heavy: plastic(h.body) };
      this.visorMats = { rifleman: this.vestMats.rifleman, heavy: this.vestMats.heavy };
      this.helmetMat = this.gunMat = this.vestMats.rifleman; // replaced per kind in build()
    } else {
      this.vestMats = {
        rifleman: new THREE.MeshStandardMaterial({ color: r.vest, roughness: 0.8 }),
        heavy: new THREE.MeshStandardMaterial({ color: h.vest, roughness: 0.4, metalness: 0.5 }),
      };
      this.visorMats = { rifleman: new THREE.MeshBasicMaterial({ color: r.visor }), heavy: new THREE.MeshBasicMaterial({ color: h.visor }) };
      // Paintball players wear a dark mask; soldiers a dark helmet.
      this.helmetMat = new THREE.MeshStandardMaterial({ color: theme.figure === 'paint' ? 0x111114 : 0x24282d, roughness: 0.6 });
      this.gunMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 });
    }
    this.flashMat = new THREE.MeshBasicMaterial({ color: theme.shots.flash === 0xffffff ? theme.shots.enemyColor : theme.shots.flash });
  }

  sync(enemies: readonly Enemy[], alpha: number, dt: number): void {
    const live = new Set<number>();
    for (const e of enemies) {
      live.add(e.id);
      const m = this.meshes.get(e.id) ?? this.create(e);
      const a = e.prev;
      const b = e.motor.state;
      const sink = e.deadFor > 4 ? (e.deadFor - 4) * 0.5 : 0;
      m.group.position.set(a.pos.x + (b.pos.x - a.pos.x) * alpha, a.pos.y + (b.pos.y - a.pos.y) * alpha - sink, a.pos.z + (b.pos.z - a.pos.z) * alpha);
      m.group.rotation.y = a.yaw + angleDelta(b.yaw, a.yaw) * alpha;
      if (e.alive) {
        const eye = a.eyeHeight + (b.eyeHeight - a.eyeHeight) * alpha;
        m.pivot.scale.y = eye / MOVE.standEye;
        m.pivot.rotation.x = 0;
        m.gun.rotation.x = e.aimPitch;
      } else {
        m.pivot.rotation.x = -Math.min(1, e.deadFor / 0.45) * 1.45; // falls backward
      }
      m.marker.visible = e.alive;
      m.flashLeft -= dt;
      m.flash.visible = m.flashLeft > 0;
      if (m.flash.visible) m.flash.rotation.z += 1.3;
      m.hitLeft -= dt;
      m.torsoMat.emissive.setScalar(m.hitLeft > 0 ? 0.9 : 0);
    }
    for (const [id, m] of this.meshes) {
      if (live.has(id)) continue;
      this.scene.remove(m.group);
      m.torsoMat.dispose();
      this.meshes.delete(id);
    }
  }

  muzzle(id: number): void {
    const m = this.meshes.get(id);
    if (m) m.flashLeft = 0.05;
  }

  hit(id: number): void {
    const m = this.meshes.get(id);
    if (m) m.hitLeft = 0.09;
  }

  /** Where this enemy's health bar sits (above the head), or null. */
  anchor(id: number, out: THREE.Vector3): THREE.Vector3 | null {
    const m = this.meshes.get(id);
    if (!m) return null;
    return out.copy(m.group.position).setY(m.group.position.y + 2.05 * m.pivot.scale.y);
  }

  /** Show every pooled part once so its shader compiles at mission start. */
  setWarmup(on: boolean): void {
    for (const g of this.warm) this.scene.remove(g);
    this.warm.length = 0;
    if (!on) return;
    for (const heavy of [false, true]) {
      const m = this.build(heavy);
      m.flash.visible = true;
      this.scene.add(m.group);
      this.warm.push(m.group);
    }
  }

  reset(): void {
    for (const m of this.meshes.values()) {
      this.scene.remove(m.group);
      m.torsoMat.dispose();
    }
    this.meshes.clear();
  }

  get count(): number {
    return this.meshes.size;
  }

  private create(e: Enemy): EnemyMesh {
    const m = this.build(e.def.heavy);
    this.scene.add(m.group);
    this.meshes.set(e.id, m);
    return m;
  }

  private build(heavy: boolean): EnemyMesh {
    const kind = heavy ? 'heavy' : 'rifleman';
    const look = this.theme[kind];
    const width = WIDTH[kind];
    // Own torso material so the hit flash only lights up this figure. In the toy
    // theme every part shares it: one solid color of plastic.
    const torsoMat = this.toy ? this.vestMats[kind].clone() : new THREE.MeshStandardMaterial({ color: look.body, roughness: 0.75 });
    const part = (mat: THREE.Material) => (this.toy ? torsoMat : mat);
    const torso = new THREE.Mesh(this.torsoGeo, torsoMat);
    torso.position.y = 0.705;
    torso.scale.set(width, 1, width);
    const vest = new THREE.Mesh(this.vestGeo, part(this.vestMats[kind]));
    vest.position.y = 1.05;
    vest.scale.set(width, 1, width);
    const head = new THREE.Mesh(this.headGeo, part(this.helmetMat));
    head.position.y = MOVE.standEye - 0.02;
    const visor = new THREE.Mesh(this.visorGeo, part(this.visorMats[kind]));
    visor.position.set(0, MOVE.standEye - 0.02, -0.17);
    const gun = new THREE.Group();
    gun.position.set(0.22, 1.22, -0.18);
    const barrel = new THREE.Mesh(this.gunGeo, part(this.gunMat));
    const flash = new THREE.Mesh(this.flashGeo, this.flashMat);
    flash.position.z = -0.66;
    flash.visible = false;
    gun.add(barrel, flash);
    for (const o of [torso, vest, head, barrel]) o.castShadow = true;
    const pivot = new THREE.Group();
    pivot.add(torso, vest, head, visor, gun);
    if (this.toy) {
      // The flat stand every plastic army man is molded onto.
      const base = new THREE.Mesh(this.baseGeo, torsoMat);
      base.scale.set(width, 1, width);
      base.castShadow = true;
      pivot.add(base);
    }
    const marker = new THREE.Mesh(this.markerGeo, this.markerMat);
    marker.layers.set(this.mapLayer);
    marker.position.y = 6;
    const group = new THREE.Group();
    group.add(pivot, marker);
    return { group, pivot, torsoMat, gun, flash, marker, flashLeft: 0, hitLeft: 0 };
  }

  /** Free shared geometry and materials (the theme changed). */
  dispose(): void {
    this.reset();
    this.setWarmup(false);
    for (const g of [this.torsoGeo, this.vestGeo, this.headGeo, this.visorGeo, this.gunGeo, this.flashGeo, this.markerGeo, this.baseGeo]) g.dispose();
    const mats = new Set<THREE.Material>([this.helmetMat, this.gunMat, this.flashMat, this.markerMat, ...Object.values(this.vestMats), ...Object.values(this.visorMats)]);
    for (const m of mats) m.dispose();
  }
}

function angleDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
