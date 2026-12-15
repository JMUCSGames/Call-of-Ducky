import * as THREE from 'three';
import type { Renderer } from '../render/renderer';
import { computeLayout, verticalFov, type Rect, type SplitLayout, type SplitOrientation } from '../render/layout';
import { qualityFor, type QualityPreset } from '../render/quality';
import type { Greybox } from '../world/greybox';
import type { Sim, SimPlayer } from './sim';
import { MOVE } from './player/motor';

/** Layer 0 = world. Player i's body is on layer 1 + i. Map markers on layer 5. */
const bodyLayer = (slot: number) => 1 + slot;
const MAP_LAYER = 5;

interface PlayerView {
  slot: number;
  camera: THREE.PerspectiveCamera;
  body: THREE.Group;
  bodyMesh: THREE.Mesh;
  marker: THREE.Mesh;
}

/**
 * Turns sim state into pixels: one camera per local player, rendered into its
 * own viewport of the single canvas (PLAN.md §3), plus the 3-player tactical map.
 */
export class GameView {
  private readonly views = new Map<number, PlayerView>();
  private readonly mapCamera: THREE.OrthographicCamera;
  private layout: SplitLayout = computeLayout(1);
  private quality: QualityPreset = qualityFor(1);
  orientation: SplitOrientation = 'horizontal';
  /** Horizontal FOV on a full 16:9 screen, degrees. */
  fov = 90;

  constructor(
    private readonly renderer: Renderer,
    readonly scene: THREE.Scene,
    private readonly level: Greybox,
  ) {
    const b = level.bounds;
    const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2 + 2;
    this.mapCamera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 200);
    this.mapCamera.position.set((b.min.x + b.max.x) / 2, 80, (b.min.z + b.max.z) / 2);
    this.mapCamera.up.set(0, 0, -1); // north up
    this.mapCamera.lookAt((b.min.x + b.max.x) / 2, 0, (b.min.z + b.max.z) / 2);
    this.mapCamera.layers.enableAll();
  }

  get currentLayout(): SplitLayout {
    return this.layout;
  }

  addPlayer(slot: number, color: string): void {
    this.removePlayer(slot);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const len = MOVE.standHeight - 2 * MOVE.radius;
    const bodyMesh = new THREE.Mesh(new THREE.CapsuleGeometry(MOVE.radius, len, 4, 12), mat);
    bodyMesh.castShadow = true;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.25), new THREE.MeshStandardMaterial({ color: 0x1b1f24 }));
    visor.position.set(0, len / 2 + 0.1, -0.25);
    bodyMesh.add(visor);
    const body = new THREE.Group();
    body.add(bodyMesh);
    for (const o of [body, bodyMesh, visor]) o.layers.set(bodyLayer(slot));

    // Big arrow for the tactical map, invisible to player cameras.
    const marker = new THREE.Mesh(
      new THREE.ConeGeometry(1.2, 2.6, 3).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color }),
    );
    marker.layers.set(MAP_LAYER);
    marker.position.y = 6;
    body.add(marker);
    this.scene.add(body);

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, this.quality.drawDistance);
    camera.layers.enableAll();
    camera.layers.disable(bodyLayer(slot)); // don't see your own body
    camera.layers.disable(MAP_LAYER);
    this.views.set(slot, { slot, camera, body, bodyMesh, marker });
    this.relayout();
  }

  removePlayer(slot: number): void {
    const v = this.views.get(slot);
    if (!v) return;
    this.scene.remove(v.body);
    v.body.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.views.delete(slot);
    this.relayout();
  }

  setOrientation(o: SplitOrientation): void {
    this.orientation = o;
    this.relayout();
  }

  private relayout(): void {
    const n = this.views.size;
    this.layout = computeLayout(n, this.orientation);
    this.applyQuality(qualityFor(n));
  }

  private applyQuality(q: QualityPreset): void {
    const changed = q.shadowMapSize !== this.quality.shadowMapSize;
    this.quality = q;
    this.renderer.setRenderScale(q.renderScale);
    const sun = this.level.sun;
    sun.castShadow = q.shadows;
    if (changed) {
      sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = q.fogStart;
      this.scene.fog.far = q.drawDistance;
    }
    for (const v of this.views.values()) {
      v.camera.far = q.drawDistance;
      v.camera.updateProjectionMatrix();
    }
  }

  /** Viewport rect (normalized) for a slot, in render order. */
  viewRects(): { slot: number; rect: Rect }[] {
    const slots = [...this.views.keys()].sort((a, b) => a - b);
    return slots.map((slot, i) => ({ slot, rect: this.layout.views[i]! }));
  }

  sync(sim: Sim, alpha: number): void {
    for (const v of this.views.values()) {
      const p = sim.players.get(v.slot);
      if (p) syncPlayer(v, p, alpha);
    }
  }

  render(): void {
    const gl = this.renderer.gl;
    const W = this.renderer.canvas.clientWidth;
    const H = this.renderer.canvas.clientHeight;
    gl.setScissorTest(true);
    for (const { slot, rect } of this.viewRects()) {
      const v = this.views.get(slot)!;
      const w = rect.w * W;
      const h = rect.h * H;
      v.camera.aspect = w / h;
      v.camera.fov = verticalFov(v.camera.aspect, this.fov);
      v.camera.updateProjectionMatrix();
      this.draw(v.camera, rect, W, H);
    }
    const map = this.layout.map;
    if (map) {
      const aspect = (map.w * W) / (map.h * H);
      const half = this.mapCamera.top;
      this.mapCamera.left = -half * aspect;
      this.mapCamera.right = half * aspect;
      this.mapCamera.updateProjectionMatrix();
      // The map camera sits far above the fog start; draw it without fog.
      const fog = this.scene.fog;
      this.scene.fog = null;
      this.draw(this.mapCamera, map, W, H);
      this.scene.fog = fog;
    }
    gl.setScissorTest(false);
  }

  private draw(camera: THREE.Camera, r: Rect, W: number, H: number): void {
    const gl = this.renderer.gl;
    // three.js viewports are in CSS pixels with the origin at the bottom-left.
    const x = Math.round(r.x * W);
    const y = Math.round((1 - r.y - r.h) * H);
    const w = Math.round(r.w * W);
    const h = Math.round(r.h * H);
    gl.setViewport(x, y, w, h);
    gl.setScissor(x, y, w, h);
    gl.render(this.scene, camera);
  }
}

function syncPlayer(v: PlayerView, p: SimPlayer, alpha: number): void {
  const a = p.prev;
  const b = p.motor.state;
  const x = a.pos.x + (b.pos.x - a.pos.x) * alpha;
  const y = a.pos.y + (b.pos.y - a.pos.y) * alpha;
  const z = a.pos.z + (b.pos.z - a.pos.z) * alpha;
  const eye = a.eyeHeight + (b.eyeHeight - a.eyeHeight) * alpha;

  // Look uses the latest state (not interpolated) to keep aim latency minimal.
  v.camera.position.set(x, y + eye, z);
  v.camera.rotation.set(b.pitch, b.yaw, 0, 'YXZ');

  v.body.position.set(x, y, z);
  v.body.rotation.y = b.yaw;
  // Squash the capsule to match the current eye height (crouch), feet on the ground.
  const height = MOVE.standHeight * (eye / MOVE.standEye);
  v.bodyMesh.scale.y = height / MOVE.standHeight;
  v.bodyMesh.position.y = height / 2;
}
