import * as THREE from 'three';
import { MOVE } from './player/motor';
import { DUMMY } from './targets';
import type { Renderer } from '../render/renderer';
import { Effects } from '../render/effects';
import { computeLayout, verticalFov, type Rect, type SplitLayout, type SplitOrientation } from '../render/layout';
import { qualityFor, type QualityPreset } from '../render/quality';
import { ALL_BAR_LAYERS, TargetBars, barLayer } from '../render/targetBars';
import { Viewmodel } from '../render/viewmodel';
import type { Greybox } from '../world/greybox';
import type { SimEvent } from './events';
import type { Sim, SimPlayer } from './sim';

/** Layer 0 = world. Player i's body is on layer 1 + i. Map markers on layer 5. */
const bodyLayer = (slot: number) => 1 + slot;
const MAP_LAYER = 5;
const DEG = Math.PI / 180;

interface PlayerView {
  slot: number;
  camera: THREE.PerspectiveCamera;
  body: THREE.Group;
  bodyMesh: THREE.Mesh;
  viewmodel: Viewmodel;
  lastYaw: number;
  lastPitch: number;
  /** Vertical FOV after zoom, degrees (for crosshair sizing). */
  vfov: number;
  /** Viewport height in CSS pixels. */
  heightPx: number;
}

/**
 * Turns sim state into pixels: one camera per local player, rendered into its
 * own viewport of the single canvas (PLAN.md §3), plus the 3-player tactical map.
 */
export class GameView {
  private readonly views = new Map<number, PlayerView>();
  private readonly mapCamera: THREE.OrthographicCamera;
  private readonly effects: Effects;
  private readonly dummyMeshes: THREE.Group[] = [];
  private readonly dummyFlash: number[] = [];
  private readonly bars: TargetBars;
  private readonly grenadeMeshes: THREE.Mesh[] = [];
  private readonly grenadeGeo = new THREE.SphereGeometry(0.07, 8, 6);
  private readonly grenadeMat = new THREE.MeshStandardMaterial({ color: 0x3d4a2f, roughness: 0.7 });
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
    for (const l of ALL_BAR_LAYERS) this.mapCamera.layers.disable(l);
    this.effects = new Effects(scene);
    this.bars = new TargetBars(scene);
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
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1f24 });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.25), dark);
    visor.position.set(0, len / 2 + 0.1, -0.25);
    // Third-person gun stub so teammates can see where you're pointing.
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.6), dark);
    gun.position.set(0.22, 0.2, -0.38);
    bodyMesh.add(visor, gun);
    const body = new THREE.Group();
    body.add(bodyMesh);
    for (const o of [body, bodyMesh, visor, gun]) o.layers.set(bodyLayer(slot));

    // Big arrow for the tactical map, invisible to player cameras.
    const marker = new THREE.Mesh(new THREE.ConeGeometry(1.2, 2.6, 3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color }));
    marker.layers.set(MAP_LAYER);
    marker.position.y = 6;
    body.add(marker);
    this.scene.add(body);

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, this.quality.drawDistance);
    camera.layers.enableAll();
    camera.layers.disable(bodyLayer(slot)); // don't see your own body
    camera.layers.disable(MAP_LAYER);
    // Only your own target health bars.
    for (const l of ALL_BAR_LAYERS) if (l !== barLayer(slot)) camera.layers.disable(l);
    this.views.set(slot, { slot, camera, body, bodyMesh, viewmodel: new Viewmodel(), lastYaw: 0, lastPitch: 0, vfov: 60, heightPx: 1 });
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

  /**
   * Compile every shader the mission can use now, instead of stalling on the
   * first shot or explosion. three.js only compiles visible objects, so pooled
   * effects and hidden gun models are shown for the duration.
   */
  warmup(): void {
    const gl = this.renderer.gl;
    const cam = [...this.views.values()][0]?.camera ?? this.mapCamera;
    this.effects.setWarmup(true);
    for (const m of this.grenadeMeshes) m.visible = true;
    gl.compile(this.scene, cam);
    this.effects.setWarmup(false);
    for (const v of this.views.values()) {
      v.viewmodel.setWarmup(true);
      gl.compile(v.viewmodel.scene, v.viewmodel.camera);
      v.viewmodel.setWarmup(false);
    }
  }

  /** Viewport rect (normalized) for a slot, in render order. */
  viewRects(): { slot: number; rect: Rect }[] {
    const slots = [...this.views.keys()].sort((a, b) => a - b);
    return slots.map((slot, i) => ({ slot, rect: this.layout.views[i]! }));
  }

  /** Crosshair gap in CSS pixels for a spread cone (degrees) in this player's view. */
  spreadToPixels(slot: number, spreadDeg: number): number {
    const v = this.views.get(slot);
    if (!v) return 0;
    return (Math.tan(spreadDeg * DEG) / Math.tan((v.vfov * DEG) / 2)) * (v.heightPx / 2);
  }

  handleEvent(e: SimEvent, sim: Sim): void {
    this.effects.handle(e);
    if (e.type === 'damage') {
      this.bars.hit(e.slot, e.target, e.health, e.maxHealth, e.amount, !!sim.dummies[e.target]?.heavy);
      this.dummyFlash[e.target] = 0.09;
    }
    if (e.type === 'shot') {
      const v = this.views.get(e.slot);
      const p = sim.players.get(e.slot);
      // One muzzle flash per shot, not per pellet.
      if (v && p && (e.tracer || p.weapons.def.pellets === 1)) v.viewmodel.onShot(p.weapons.def);
    }
  }

  sync(sim: Sim, alpha: number, dt: number): void {
    for (const v of this.views.values()) {
      const p = sim.players.get(v.slot);
      if (p) this.syncPlayer(v, p, alpha, dt);
    }
    this.syncDummies(sim, alpha, dt);
    this.syncGrenades(sim, alpha);
    this.effects.update(dt);
    const barPos = new THREE.Vector3();
    this.bars.update(
      dt,
      (id) => {
        const g = this.dummyMeshes[id];
        const d = sim.dummies[id];
        // Keep the (empty) bar up while a killed target falls, then hide it.
        if (!g || !d || (!d.alive && d.down >= 1)) return null;
        return barPos.set(g.position.x, g.position.y + DUMMY.height + 0.15, g.position.z);
      },
      (slot) => this.views.get(slot)?.camera ?? null,
    );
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
      v.heightPx = h;
      v.camera.aspect = w / h;
      v.camera.updateProjectionMatrix();
      this.draw(v.camera, rect, W, H);

      // Viewmodel on top, with its own depth so the gun never clips into walls.
      v.viewmodel.camera.aspect = w / h;
      v.viewmodel.camera.updateProjectionMatrix();
      gl.autoClear = false;
      gl.clearDepth();
      gl.render(v.viewmodel.scene, v.viewmodel.camera);
      gl.autoClear = true;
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

  private syncPlayer(v: PlayerView, p: SimPlayer, alpha: number, dt: number): void {
    const a = p.prev;
    const b = p.motor.state;
    const w = p.weapons;
    const x = a.pos.x + (b.pos.x - a.pos.x) * alpha;
    const y = a.pos.y + (b.pos.y - a.pos.y) * alpha;
    const z = a.pos.z + (b.pos.z - a.pos.z) * alpha;
    const eye = a.eyeHeight + (b.eyeHeight - a.eyeHeight) * alpha;

    // Look uses the latest state (not interpolated) to keep aim latency minimal.
    const yaw = b.yaw + w.recoilYaw;
    const pitch = b.pitch + w.recoilPitch;
    v.camera.position.set(x, y + eye, z);
    v.camera.rotation.set(pitch, yaw, 0, 'YXZ');

    // FOV: layout-aware base, narrowed by ADS zoom.
    const base = verticalFov(v.camera.aspect, this.fov);
    const zoom = 1 + (w.def.adsZoom - 1) * w.ads;
    v.vfov = (2 * Math.atan(Math.tan((base * DEG) / 2) / zoom)) / DEG;
    v.camera.fov = v.vfov;

    v.body.position.set(x, y, z);
    v.body.rotation.y = b.yaw;
    // Squash the capsule to match the current eye height (crouch), feet on the ground.
    const height = MOVE.standHeight * (eye / MOVE.standEye);
    v.bodyMesh.scale.y = height / MOVE.standHeight;
    v.bodyMesh.position.y = height / 2;

    v.viewmodel.update(
      {
        def: w.def,
        ads: w.ads,
        reload: w.reloadLeft > 0 ? 1 - w.reloadLeft / w.reloadTotal : -1,
        swap: w.swapLeft > 0 ? 1 - w.swapLeft / w.swapTotal : -1,
        sprinting: b.sprinting,
        speed: Math.hypot(b.vel.x, b.vel.z),
        grounded: b.grounded,
        lookYaw: angleDelta(yaw, v.lastYaw),
        lookPitch: pitch - v.lastPitch,
        hidden: w.def.scope && w.ads > 0.85,
      },
      dt,
    );
    v.lastYaw = yaw;
    v.lastPitch = pitch;
  }

  private syncDummies(sim: Sim, alpha: number, dt: number): void {
    while (this.dummyMeshes.length < sim.dummies.length) {
      const heavy = sim.dummies[this.dummyMeshes.length]!.heavy;
      const g = new THREE.Group();
      // Armored targets: darker, with a gold band so they read as "tougher" at a glance.
      const mat = new THREE.MeshStandardMaterial({ color: heavy ? 0x5a3a32 : 0xc8553d, roughness: 0.7 });
      const len = DUMMY.height - 0.35 - DUMMY.radius * 2;
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(DUMMY.radius, len, 4, 10), mat);
      torso.position.y = (DUMMY.height - 0.35) / 2;
      const head = new THREE.Mesh(new THREE.SphereGeometry(DUMMY.headRadius, 12, 8), mat);
      head.position.y = DUMMY.headY;
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 0.06, 12), new THREE.MeshStandardMaterial({ color: 0x3b3f44 }));
      stand.position.y = 0.03;
      for (const m of [torso, head]) m.castShadow = true;
      // Pivot at the feet so it tips over backward when killed.
      const pivot = new THREE.Group();
      pivot.add(torso, head);
      if (heavy) {
        const band = new THREE.Mesh(new THREE.CylinderGeometry(DUMMY.radius + 0.03, DUMMY.radius + 0.03, 0.3, 12), new THREE.MeshStandardMaterial({ color: 0xd1a03a, roughness: 0.4, metalness: 0.5 }));
        band.position.y = DUMMY.chestY;
        pivot.add(band);
      }
      g.add(pivot, stand);
      this.scene.add(g);
      this.dummyMeshes.push(g);
    }
    sim.dummies.forEach((d, i) => {
      const g = this.dummyMeshes[i]!;
      g.position.set(d.prev.x + (d.pos.x - d.prev.x) * alpha, d.prev.y + (d.pos.y - d.prev.y) * alpha, d.prev.z + (d.pos.z - d.prev.z) * alpha);
      g.children[0]!.rotation.x = -d.down * (Math.PI / 2) * 0.95;
      // Brief white flash when hit.
      const flash = (this.dummyFlash[i] ?? 0) - dt;
      this.dummyFlash[i] = flash;
      const torso = g.children[0]!.children[0] as THREE.Mesh;
      (torso.material as THREE.MeshStandardMaterial).emissive.setScalar(flash > 0 ? 0.9 : 0);
    });
  }

  private syncGrenades(sim: Sim, alpha: number): void {
    const list = sim.grenades.list;
    while (this.grenadeMeshes.length < list.length) {
      const m = new THREE.Mesh(this.grenadeGeo, this.grenadeMat);
      m.castShadow = true;
      this.scene.add(m);
      this.grenadeMeshes.push(m);
    }
    this.grenadeMeshes.forEach((m, i) => {
      const g = list[i];
      m.visible = !!g;
      if (g) m.position.set(g.prev.x + (g.pos.x - g.prev.x) * alpha, g.prev.y + (g.pos.y - g.prev.y) * alpha, g.prev.z + (g.pos.z - g.prev.z) * alpha);
    });
  }
}

function angleDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
