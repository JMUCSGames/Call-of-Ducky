import * as THREE from 'three';
import { THEMES, type ThemeDef } from '../content/themes';
import type { Hostage } from '../game/hostage';

interface HostageMesh {
  group: THREE.Group;
  pivot: THREE.Group;
  marker: THREE.Mesh;
}

/**
 * Civilians: bright orange jumpsuit and bare head, so nobody mistakes them for
 * a dark-clad enemy mid-breach. Kneel with hands up while captive, tip over if
 * killed. A green dot on the tactical map.
 */
export class HostageModels {
  private readonly meshes = new Map<number, HostageMesh>();
  private readonly bodyGeo = new THREE.CapsuleGeometry(0.3, 0.7, 4, 10);
  private readonly headGeo = new THREE.SphereGeometry(0.18, 10, 8);
  private readonly armGeo = new THREE.CapsuleGeometry(0.07, 0.5, 2, 6);
  private readonly markerGeo = new THREE.CircleGeometry(0.9, 12).rotateX(-Math.PI / 2);
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly markerMat = new THREE.MeshBasicMaterial({ color: 0x5fd068 });

  constructor(
    private readonly scene: THREE.Scene,
    private readonly mapLayer: number,
    theme: ThemeDef = THEMES.classic,
  ) {
    const toy = theme.figure === 'toy';
    const plastic = toy || theme.figure === 'brick';
    this.bodyMat = new THREE.MeshStandardMaterial({ color: theme.hostage.body, roughness: plastic ? 0.35 : 0.8 });
    this.skinMat = toy ? this.bodyMat : new THREE.MeshStandardMaterial({ color: theme.hostage.skin, roughness: 0.9 });
  }

  /** Free shared geometry and materials (the theme changed). */
  dispose(): void {
    this.reset();
    for (const g of [this.bodyGeo, this.headGeo, this.armGeo, this.markerGeo]) g.dispose();
    for (const m of new Set([this.bodyMat, this.skinMat, this.markerMat])) m.dispose();
  }

  sync(hostages: readonly Hostage[], alpha: number): void {
    const seen = new Set<number>();
    for (const h of hostages) {
      seen.add(h.id);
      const m = this.meshes.get(h.id) ?? this.create(h.id);
      const a = h.prev.pos;
      const b = h.pos;
      m.group.position.set(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha, a.z + (b.z - a.z) * alpha);
      m.group.rotation.y = h.motor.state.yaw;
      const kneel = h.state === 'captive';
      m.pivot.scale.y = kneel ? 0.62 : 1;
      m.pivot.rotation.x = h.alive ? 0 : -Math.PI / 2;
      m.pivot.position.y = h.alive ? 0 : 0.3;
      // Hands up while captive.
      for (const arm of m.pivot.children.slice(2) as THREE.Mesh[]) arm.rotation.z = kneel ? Math.sign(arm.position.x) * 2.7 : Math.sign(arm.position.x) * 0.15;
      m.marker.visible = h.alive;
    }
    for (const [id, m] of this.meshes) {
      if (seen.has(id)) continue;
      this.scene.remove(m.group);
      this.meshes.delete(id);
    }
  }

  reset(): void {
    for (const m of this.meshes.values()) this.scene.remove(m.group);
    this.meshes.clear();
  }

  private create(id: number): HostageMesh {
    const group = new THREE.Group();
    const pivot = new THREE.Group();
    const body = new THREE.Mesh(this.bodyGeo, this.bodyMat);
    body.position.y = 0.65;
    const head = new THREE.Mesh(this.headGeo, this.skinMat);
    head.position.y = 1.45;
    pivot.add(body, head);
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(this.armGeo, this.bodyMat);
      arm.position.set(side * 0.36, 1.05, 0);
      arm.geometry.translate(0, 0, 0);
      pivot.add(arm);
    }
    for (const o of [body, head]) o.castShadow = true;
    const marker = new THREE.Mesh(this.markerGeo, this.markerMat);
    marker.position.y = 6;
    marker.layers.set(this.mapLayer);
    group.add(pivot, marker);
    this.scene.add(group);
    const m = { group, pivot, marker };
    this.meshes.set(id, m);
    return m;
  }
}
