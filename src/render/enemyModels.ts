import * as THREE from 'three';
import { THEMES, type ThemeDef } from '../content/themes';
import type { Enemy } from '../game/ai/enemy';
import { Character, releaseSculpt, sculptCharacter } from './character';

interface EnemyMesh {
  group: THREE.Group;
  /** Tips over on death; scaled for crouching. */
  pivot: THREE.Group;
  torsoMat: THREE.MeshStandardMaterial;
  character: Character;
  flash: THREE.Mesh;
  marker: THREE.Mesh;
  flashLeft: number;
  hitLeft: number;
}

/** Rigged opponents share one sculpt per weight class. */
export class EnemyModels {
  private readonly meshes = new Map<number, EnemyMesh>();
  private readonly warm: EnemyMesh[] = [];
  private readonly templates = new Map<boolean, THREE.Group>();
  private readonly flashGeo = new THREE.OctahedronGeometry(0.09);
  private readonly markerGeo = new THREE.ConeGeometry(0.8, 1.8, 3).rotateX(-Math.PI / 2);
  private readonly markerMat = new THREE.MeshBasicMaterial({ color: 0xe8453c });
  private readonly flashMat: THREE.MeshBasicMaterial;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly mapLayer: number,
    private readonly theme: ThemeDef = THEMES.classic,
  ) {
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
      m.group.position.set(
        a.pos.x + (b.pos.x - a.pos.x) * alpha,
        a.pos.y + (b.pos.y - a.pos.y) * alpha - sink,
        a.pos.z + (b.pos.z - a.pos.z) * alpha,
      );
      m.group.rotation.y = a.yaw + angleDelta(b.yaw, a.yaw) * alpha;
      if (e.alive) {
        const eye = a.eyeHeight + (b.eyeHeight - a.eyeHeight) * alpha;
        m.character.update(b, dt, eye, e.aimPitch);
        m.pivot.rotation.x = 0;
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
    if (m) {
      m.flashLeft = 0.05;
      m.character.fire();
    }
  }

  hit(id: number): void {
    const m = this.meshes.get(id);
    if (m) m.hitLeft = 0.09;
  }

  /** Where this enemy's health bar sits (above the head), or null. */
  anchor(id: number, out: THREE.Vector3): THREE.Vector3 | null {
    const m = this.meshes.get(id);
    if (!m) return null;
    return out.copy(m.group.position).setY(m.group.position.y + 2.05 * m.character.root.scale.y + m.character.root.position.y);
  }

  /** Show every pooled part once so its shader compiles at mission start. */
  setWarmup(on: boolean): void {
    for (const m of this.warm) {
      this.scene.remove(m.group);
      m.torsoMat.dispose();
    }
    this.warm.length = 0;
    if (!on) return;
    for (const heavy of [false, true]) {
      const m = this.build(heavy);
      m.flash.visible = true;
      this.scene.add(m.group);
      this.warm.push(m);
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
    const duck = this.theme.id === 'potty';
    let template = this.templates.get(heavy);
    if (!template) {
      template = sculptCharacter(this.theme, look.body, -1, heavy);
      this.templates.set(heavy, template);
    }
    const character = new Character(template, duck, true);
    const torsoMat = character.material;
    const pivot = new THREE.Group();
    if (heavy) pivot.scale.set(1.2, 1, 1.2);
    pivot.add(character.root);
    const flash = new THREE.Mesh(this.flashGeo, this.flashMat);
    flash.position.set(duck ? 0.34 : 0.132, 0, -0.91);
    flash.visible = false;
    character.aim.add(flash);
    const marker = new THREE.Mesh(this.markerGeo, this.markerMat);
    marker.layers.set(this.mapLayer);
    marker.position.y = 6;
    const group = new THREE.Group();
    group.add(pivot, marker);
    return { group, pivot, torsoMat, character, flash, marker, flashLeft: 0, hitLeft: 0 };
  }

  /** Free shared geometry and materials (the theme changed). */
  dispose(): void {
    this.reset();
    this.setWarmup(false);
    this.templates.forEach(releaseSculpt);
    this.templates.clear();
    this.flashGeo.dispose();
    this.markerGeo.dispose();
    this.flashMat.dispose();
    this.markerMat.dispose();
  }
}

function angleDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
