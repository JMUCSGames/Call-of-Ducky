import * as THREE from 'three';
import type { ThemeDef } from '../content/themes';
import type { LookValues } from '../content/looks';
import { PET_SPECS } from '../game/pet';
import { MOVE, type MotorState } from '../game/player/motor';
import { buildPet, type PetRig } from './addonModels';
import { Character, releaseSculpt, sculptCharacter } from './character';

const STANDING = { vel: { x: 0, y: 0, z: 0 }, grounded: true, sprinting: false } as unknown as MotorState;

/**
 * The Character menu's turntable: one player's soldier (and service animal)
 * on a plinth, lit on its own, drawn into part of the lobby screen.
 */
export class CharacterPreview {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30);
  private readonly turn = new THREE.Group();
  private character: Character | null = null;
  private pet: PetRig | null = null;
  private key = '';
  private t = 0;
  /** What to fit in view: height, and the furthest reach from the turntable's axis. */
  private fit = { h: 2, r: 1 };

  constructor() {
    this.scene.add(new THREE.HemisphereLight(0xf4f1ff, 0x3a3530, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(2, 4, 3);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0x9fc7ff, 1.2);
    rim.position.set(-3, 2, -3);
    this.scene.add(rim);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.4, 0.12, 40), new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.6 }));
    plinth.position.y = -0.06;
    this.turn.add(plinth);
    this.scene.add(this.turn);
  }

  /** Rebuild when the look, theme or color changed. */
  set(theme: ThemeDef, color: number, slot: number, look: LookValues): void {
    const key = `${theme.id}|${color}|${slot}|${JSON.stringify(look)}`;
    if (key === this.key) return;
    this.key = key;
    this.clear();
    const finish = look.color ?? color;
    this.character = new Character(sculptCharacter(theme, finish, slot, false, look), theme.id === 'potty');
    // Models face -Z; the camera looks from +Z.
    this.character.root.rotation.y = Math.PI;
    this.turn.add(this.character.root);
    this.character.update(STANDING, 0.016, MOVE.standEye, 0);
    let x = 0;
    if (look.pet !== 'none') {
      this.pet = buildPet(look.pet, theme, theme.id === 'toy' ? finish : null);
      const gap = PET_SPECS[look.pet].gap;
      // Beside the soldier, a step back, turned three-quarters toward the camera.
      x = 0.75 + gap * 0.35;
      this.pet.root.position.set(x / 2, 0, -0.25);
      this.pet.root.rotation.y = Math.PI + 0.75;
      this.turn.add(this.pet.root);
    }
    // The turntable spins about the middle of the pair.
    this.character.root.position.x = -x / 2;
    const r0 = this.turn.rotation.y;
    this.turn.rotation.y = 0;
    this.turn.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const o of [this.character.root, this.pet?.root]) if (o) box.expandByObject(o);
    this.turn.rotation.y = r0;
    const reach = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z));
    this.fit = { h: Math.max(1.9, box.max.y + 0.1), r: Math.max(0.8, reach) };
  }

  /** Draw into the given rectangle (CSS pixels, from the bottom-left) of the canvas. */
  render(gl: THREE.WebGLRenderer, dt: number, rect: { x: number; y: number; w: number; h: number }): void {
    this.t += dt;
    this.turn.rotation.y = Math.sin(this.t * 0.6) * 0.7 - 0.25;
    this.character?.update(STANDING, dt, MOVE.standEye, 0);
    if (this.pet) {
      this.pet.head.rotation.y = Math.sin(this.t * 0.9) * 0.4;
      if (this.pet.tail) this.pet.tail.rotation.y = Math.sin(this.t * 5) * 0.4;
    }
    // Frame the tallest thing (a camel is taller than its rider) and the widest reach as it turns.
    const { h: tall, r } = this.fit;
    this.camera.aspect = rect.w / Math.max(1, rect.h);
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const dist = r + Math.max((tall * 0.6) / tan, (r * 1.15) / (tan * this.camera.aspect));
    this.camera.position.set(0, tall * 0.55, dist);
    this.camera.lookAt(0, tall * 0.47, 0);
    this.camera.updateProjectionMatrix();
    const clear = gl.autoClear;
    gl.autoClear = false;
    gl.setViewport(rect.x, rect.y, rect.w, rect.h);
    gl.setScissor(rect.x, rect.y, rect.w, rect.h);
    gl.setScissorTest(true);
    gl.clearDepth();
    gl.render(this.scene, this.camera);
    gl.setScissorTest(false);
    gl.autoClear = clear;
  }

  private clear(): void {
    if (this.character) {
      this.turn.remove(this.character.root);
      releaseSculpt(this.character.root);
      this.character = null;
    }
    if (this.pet) {
      this.turn.remove(this.pet.root);
      releaseSculpt(this.pet.root);
      this.pet = null;
    }
  }

  dispose(): void {
    this.clear();
    this.key = '';
  }
}
