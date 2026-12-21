import * as THREE from 'three';
import { THEMES, type ThemeDef } from '../content/themes';
import { MOVE } from './player/motor';
import { DUMMY } from './targets';
import { ENEMY_ID_BASE } from './events';
import { EnemyModels } from '../render/enemyModels';
import { HostageModels } from '../render/hostageModels';
import type { Renderer } from '../render/renderer';
import { Effects } from '../render/effects';
import { computeLayout, verticalFov, type Rect, type SplitLayout, type SplitOrientation } from '../render/layout';
import { qualityFor, type QualityPreset } from '../render/quality';
import type { QualityLevel } from '../ui/gameSettings';
import { ALL_BAR_LAYERS, TargetBars, barLayer } from '../render/targetBars';
import { Viewmodel } from '../render/viewmodel';
import type { LevelVisuals } from '../world/levelSpec';
import type { SimEvent } from './events';
import type { Sim, SimPlayer } from './sim';

/** Layer 0 = world. Player i's body is on layer 1 + i. Map markers on layer 5. */
const bodyLayer = (slot: number) => 1 + slot;
const MAP_LAYER = 5;
/** Player i's drone is on layer 8 + i, so the pilot's own camera doesn't sit inside it. */
const droneLayer = (slot: number) => 8 + slot;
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
  private effects: Effects;
  private readonly dummyMeshes: THREE.Group[] = [];
  private readonly dummyFlash: number[] = [];
  private readonly bars: TargetBars;
  private enemyModels: EnemyModels;
  private hostageModels: HostageModels;
  private theme: ThemeDef = THEMES.classic;
  /** Tactical-map diamonds for pings (pooled). */
  private readonly pingMarkers: THREE.Mesh[] = [];
  private readonly pingGeo = new THREE.OctahedronGeometry(1.1);
  private readonly projectTmp = new THREE.Vector3();
  /** Player colors by slot, for ping markers. */
  private readonly pingColors: string[] = [];
  private readonly grenadeMeshes: THREE.Mesh[] = [];
  private readonly grenadeGeo = new THREE.SphereGeometry(0.07, 8, 6);
  private readonly grenadeMat = new THREE.MeshStandardMaterial({ color: THEMES.classic.grenade, roughness: 0.7 });
  private readonly mineMeshes: THREE.Mesh[] = [];
  private readonly mineGeo = new THREE.CylinderGeometry(0.28, 0.32, 0.12, 12);
  private readonly mineMat = new THREE.MeshStandardMaterial({ color: 0x3a3a2c, emissive: 0xff2a1a, emissiveIntensity: 0.8, roughness: 0.6 });
  private readonly droneMeshes = new Map<number, THREE.Group>();
  private blink = 0;
  private layout: SplitLayout = computeLayout(1);
  private quality: QualityPreset = qualityFor(1);
  private qualityLevel: QualityLevel = 'auto';
  /** Dynamic resolution's multiplier on the preset's render scale. */
  private resolutionScale = 1;
  orientation: SplitOrientation = 'horizontal';
  /** Horizontal FOV on a full 16:9 screen, degrees. */
  fov = 90;

  constructor(
    private readonly renderer: Renderer,
    readonly scene: THREE.Scene,
    private level: LevelVisuals,
  ) {
    this.mapCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    this.mapCamera.up.set(0, 0, -1); // north up
    this.fitMap();
    this.mapCamera.layers.enableAll();
    for (const l of ALL_BAR_LAYERS) this.mapCamera.layers.disable(l);
    this.effects = new Effects(scene);
    this.bars = new TargetBars(scene);
    this.enemyModels = new EnemyModels(scene, MAP_LAYER);
    this.hostageModels = new HostageModels(scene, MAP_LAYER);
  }

  /** Cosmetic theme for characters, guns and effects. Call between missions (players re-added after). */
  setTheme(theme: ThemeDef): void {
    if (theme === this.theme) return;
    this.theme = theme;
    this.effects.dispose();
    this.enemyModels.dispose();
    this.hostageModels.dispose();
    this.effects = new Effects(this.scene, theme);
    this.enemyModels = new EnemyModels(this.scene, MAP_LAYER, theme);
    this.hostageModels = new HostageModels(this.scene, MAP_LAYER, theme);
    this.grenadeMat.color.set(theme.grenade);
  }

  /** Switch to another level's visuals (the caller builds and disposes them). */
  setLevel(level: LevelVisuals): void {
    this.level = level;
    this.fitMap();
    const q = this.quality;
    this.quality = { ...q, shadowMapSize: -1 }; // force the shadow settings onto the new sun
    this.applyQuality(q);
  }

  /** Show or hide a door (breached, drained, or a gate opening and shutting). */
  setDoor(id: string, open: boolean): void {
    const d = this.level.doors.get(id);
    if (d) d.visible = !open;
  }

  private fitMap(): void {
    const b = this.level.bounds;
    const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2 + 2;
    this.mapCamera.top = half;
    this.mapCamera.bottom = -half;
    this.mapCamera.position.set((b.min.x + b.max.x) / 2, 80, (b.min.z + b.max.z) / 2);
    this.mapCamera.lookAt((b.min.x + b.max.x) / 2, 0, (b.min.z + b.max.z) / 2);
  }

  /** New mission: drop everything that belonged to the old sim. */
  reset(): void {
    this.enemyModels.reset();
    this.hostageModels.reset();
    this.bars.clear();
    for (const g of this.dummyMeshes) this.scene.remove(g);
    this.dummyMeshes.length = 0;
    this.dummyFlash.length = 0;
    for (const m of this.pingMarkers) m.visible = false;
    for (const d of this.level.doors.values()) d.visible = true;
    for (const g of this.droneMeshes.values()) g.visible = false;
  }

  /**
   * Where a world point lands in a player's viewport: x, y in 0..1 (top-left
   * origin), or `behind` if it's behind the camera. Null if the player has no view.
   */
  project(slot: number, p: { x: number; y: number; z: number }): { x: number; y: number; behind: boolean } | null {
    const v = this.views.get(slot);
    if (!v) return null;
    const q = this.projectTmp.set(p.x, p.y, p.z).project(v.camera);
    const behind = q.z > 1;
    // Behind the camera the projection mirrors; flip it so edge arrows point the right way.
    const sx = behind ? -q.x : q.x;
    const sy = behind ? -q.y : q.y;
    return { x: (sx + 1) / 2, y: (1 - sy) / 2, behind };
  }

  /** The camera a player sees through right now (their own, or a teammate's when spectating). */
  cameraOf(slot: number): THREE.PerspectiveCamera | null {
    return this.views.get(slot)?.camera ?? null;
  }

  get currentLayout(): SplitLayout {
    return this.layout;
  }

  addPlayer(slot: number, color: string): void {
    this.removePlayer(slot);
    this.pingColors[slot] = color;
    const t = this.theme;
    const toy = t.figure === 'toy';
    // Toy soldiers are one color of shiny plastic, gun and all, on a little stand.
    const mat = new THREE.MeshStandardMaterial({ color, roughness: toy ? 0.35 : 0.6 });
    const len = MOVE.standHeight - 2 * MOVE.radius;
    const bodyMesh = new THREE.Mesh(new THREE.CapsuleGeometry(MOVE.radius, len, 4, 12), mat);
    bodyMesh.castShadow = true;
    const dark = toy ? mat : new THREE.MeshStandardMaterial({ color: 0x1b1f24 });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.25), dark);
    visor.position.set(0, len / 2 + 0.1, -0.25);
    // Third-person gun stub so teammates can see where you're pointing.
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.6), dark);
    gun.position.set(0.22, 0.2, -0.38);
    const parts: THREE.Object3D[] = [visor, gun, ...headgear(slot, mat, len / 2 + 0.12)];
    if (toy) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.05, 0.75), mat);
      base.position.y = -(len / 2 + MOVE.radius) + 0.025;
      parts.push(base);
    } else if (t.gun.extra === 'hopper') {
      const hopper = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), mat);
      hopper.position.set(0.22, 0.32, -0.3);
      parts.push(hopper);
    }
    for (const o of parts) o.castShadow = true;
    bodyMesh.add(...parts);
    const body = new THREE.Group();
    body.add(bodyMesh);
    for (const o of [body, bodyMesh, ...parts]) o.layers.set(bodyLayer(slot));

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
    camera.layers.disable(droneLayer(slot));
    this.views.set(slot, { slot, camera, body, bodyMesh, viewmodel: new Viewmodel({ theme: this.theme, player: new THREE.Color(color).getHex() }), lastYaw: 0, lastPitch: 0, vfov: 60, heightPx: 1 });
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
    this.applyQuality(qualityFor(n, this.qualityLevel));
  }

  setQualityLevel(level: QualityLevel): void {
    if (level === this.qualityLevel) return;
    this.qualityLevel = level;
    this.applyQuality(qualityFor(this.views.size, level));
  }

  /** Dynamic resolution: scale the preset's render resolution (1 = as the preset says). */
  setResolutionScale(scale: number): void {
    if (scale === this.resolutionScale) return;
    this.resolutionScale = scale;
    this.renderer.setRenderScale(this.quality.renderScale * scale);
  }

  /** Viewports' internal resolution as a fraction of 1080p-capped native (for the FPS counter). */
  get effectiveRenderScale(): number {
    return this.quality.renderScale * this.resolutionScale;
  }

  private applyQuality(q: QualityPreset): void {
    const changed = q.shadowMapSize !== this.quality.shadowMapSize;
    this.quality = q;
    this.renderer.setRenderScale(q.renderScale * this.resolutionScale);
    const sun = this.level.sun;
    sun.castShadow = q.shadows;
    if (changed) {
      sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    // Long sight lines (Long Shot) push the draw distance out whatever the split.
    const far = Math.max(q.drawDistance, this.level.drawDistance ?? 0);
    const fogStart = far > q.drawDistance ? far * 0.6 : q.fogStart;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = fogStart;
      this.scene.fog.far = far;
    }
    for (const v of this.views.values()) {
      v.camera.far = far;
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
    this.enemyModels.setWarmup(true);
    for (const m of this.grenadeMeshes) m.visible = true;
    gl.compile(this.scene, cam);
    this.effects.setWarmup(false);
    this.enemyModels.setWarmup(false);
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
      this.bars.hit(e.slot, e.target, e.health, e.maxHealth, e.amount, e.heavy);
      if (e.target >= ENEMY_ID_BASE) this.enemyModels.hit(e.target);
      else this.dummyFlash[e.target] = 0.09;
    }
    if (e.type === 'shot' && e.enemy !== undefined) this.enemyModels.muzzle(e.enemy);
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
    // Spectators look over a living teammate's shoulder (after everyone's own camera is placed).
    for (const v of this.views.values()) {
      const p = sim.players.get(v.slot);
      if (p?.health.state === 'dead') this.spectate(v, sim);
    }
    this.syncDummies(sim, alpha, dt);
    this.enemyModels.sync(sim.enemies, alpha, dt);
    this.hostageModels.sync(sim.hostages, alpha);
    this.syncPings(sim);
    this.syncGrenades(sim, alpha);
    this.syncMines(sim, dt);
    this.syncDrones(sim, alpha, dt);
    this.effects.update(dt);
    const barPos = new THREE.Vector3();
    this.bars.update(
      dt,
      (id) => {
        if (id >= ENEMY_ID_BASE) {
          const e = sim.enemy(id);
          if (!e || e.deadFor > 0.6) return null;
          return this.enemyModels.anchor(id, barPos);
        }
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
    const downed = p.health.state === 'downed';
    const dead = p.health.state === 'dead';
    const d = p.drone;
    if (d) {
      // Flying the drone: its camera, and the pilot can see their own body at the relay.
      v.camera.position.set(d.prev.x + (d.pos.x - d.prev.x) * alpha, d.prev.y + (d.pos.y - d.prev.y) * alpha, d.prev.z + (d.pos.z - d.prev.z) * alpha);
      v.camera.rotation.set(d.pitch, d.yaw, 0, 'YXZ');
      v.camera.layers.enable(bodyLayer(v.slot));
    } else {
      v.camera.position.set(x, y + eye, z);
      // A slight roll while downed sells "on the ground".
      v.camera.rotation.set(pitch, yaw, downed ? 0.18 : 0, 'YXZ');
      v.camera.layers.disable(bodyLayer(v.slot));
    }

    // FOV: layout-aware base, narrowed by ADS zoom.
    const base = verticalFov(v.camera.aspect, this.fov);
    const zoom = d ? 1 : 1 + (w.def.adsZoom - 1) * w.ads;
    v.vfov = (2 * Math.atan(Math.tan((base * DEG) / 2) / zoom)) / DEG;
    v.camera.fov = v.vfov;

    v.body.position.set(x, y, z);
    v.body.rotation.y = b.yaw;
    v.body.visible = !dead;
    if (downed) {
      // Lying on the ground, facing the way they crawl.
      v.bodyMesh.scale.y = 1;
      v.bodyMesh.rotation.x = -Math.PI / 2 + 0.25;
      v.bodyMesh.position.y = MOVE.radius + 0.05;
    } else {
      // Squash the capsule to match the current eye height (crouch), feet on the ground.
      const height = MOVE.standHeight * (eye / MOVE.standEye);
      v.bodyMesh.rotation.x = 0;
      v.bodyMesh.scale.y = height / MOVE.standHeight;
      v.bodyMesh.position.y = height / 2;
    }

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
        hidden: dead || !!d || !!p.hack || (w.def.scope && w.ads > 0.85),
      },
      dt,
    );
    v.lastYaw = yaw;
    v.lastPitch = pitch;
  }

  /** Dead until the next wave: watch over the shoulder of the first teammate still in the fight. */
  private spectate(v: PlayerView, sim: Sim): void {
    const others = [...sim.players.values()].filter((q) => q.slot !== v.slot && q.health.state !== 'dead');
    const q = others.find((o) => o.health.state === 'up') ?? others[0];
    const src = q ? this.views.get(q.slot)?.camera : null;
    if (!q || !src) return;
    const yaw = q.motor.state.yaw;
    // Behind and above their eye, looking where they look. Higher and further back
    // when they're lying downed, so their body doesn't fill the screen.
    const downed = q.health.state === 'downed';
    const back = downed ? 3.2 : 2.4;
    v.camera.position.set(src.position.x + Math.sin(yaw) * back, src.position.y + (downed ? 1.8 : 0.6), src.position.z + Math.cos(yaw) * back);
    v.camera.rotation.set(downed ? -0.45 : q.motor.state.pitch * 0.6 - 0.12, yaw, 0, 'YXZ');
  }

  /** Pings on the tactical map (viewports show them as HUD markers instead). */
  private syncPings(sim: Sim): void {
    const list = sim.pings.list;
    while (this.pingMarkers.length < list.length) {
      const m = new THREE.Mesh(this.pingGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
      m.layers.set(MAP_LAYER);
      this.scene.add(m);
      this.pingMarkers.push(m);
    }
    this.pingMarkers.forEach((m, i) => {
      const p = list[i];
      m.visible = !!p;
      if (!p) return;
      m.position.set(p.pos.x, 7, p.pos.z);
      (m.material as THREE.MeshBasicMaterial).color.set(this.pingColors[p.slot] ?? 0xffffff);
    });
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
      if (sim.dummies[this.dummyMeshes.length]!.shielded) {
        // Shield bubble: visible until someone pings the target.
        const shield = new THREE.Mesh(
          new THREE.SphereGeometry(0.75, 16, 12),
          new THREE.MeshStandardMaterial({ color: 0x5fb8ff, emissive: 0x2a6fb0, transparent: true, opacity: 0.35, depthWrite: false }),
        );
        shield.name = 'shield';
        shield.position.y = 1.05;
        shield.scale.y = 1.35;
        g.userData.shield = shield;
      }
      g.add(pivot, stand);
      if (g.userData.shield) g.add(g.userData.shield as THREE.Mesh);
      this.scene.add(g);
      this.dummyMeshes.push(g);
    }
    sim.dummies.forEach((d, i) => {
      const g = this.dummyMeshes[i]!;
      g.position.set(d.prev.x + (d.pos.x - d.prev.x) * alpha, d.prev.y + (d.pos.y - d.prev.y) * alpha, d.prev.z + (d.pos.z - d.prev.z) * alpha);
      g.children[0]!.rotation.x = -d.down * (Math.PI / 2) * 0.95;
      const shield = d.shielded ? g.getObjectByName('shield') : undefined;
      if (shield) shield.visible = d.alive && !sim.pings.list.some((pg) => pg.enemy === d.id);
      // Brief white flash when hit.
      const flash = (this.dummyFlash[i] ?? 0) - dt;
      this.dummyFlash[i] = flash;
      const torso = g.children[0]!.children[0] as THREE.Mesh;
      (torso.material as THREE.MeshStandardMaterial).emissive.setScalar(flash > 0 ? 0.9 : 0);
    });
  }

  /** Live mines: everyone sees the ones the drone has marked, blinking. */
  private syncMines(sim: Sim, dt: number): void {
    this.blink += dt;
    const list = sim.mines.filter((m) => m.live && m.revealed);
    while (this.mineMeshes.length < list.length) {
      const m = new THREE.Mesh(this.mineGeo, this.mineMat);
      this.scene.add(m);
      this.mineMeshes.push(m);
    }
    this.mineMeshes.forEach((m, i) => {
      const mine = list[i];
      m.visible = !!mine;
      if (mine) m.position.set(mine.pos.x, mine.pos.y + 0.06, mine.pos.z);
    });
    this.mineMat.emissiveIntensity = Math.sin(this.blink * 9) > 0 ? 1.2 : 0.15;
  }

  /** A little quadcopter where each pilot's drone is. */
  private syncDrones(sim: Sim, alpha: number, dt: number): void {
    for (const p of sim.players.values()) {
      const d = p.drone;
      let g = this.droneMeshes.get(p.slot);
      if (!d) {
        if (g) g.visible = false;
        continue;
      }
      if (!g) {
        g = new THREE.Group();
        const dark = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.5 });
        const light = new THREE.MeshStandardMaterial({ color: 0xff3b2f, emissive: 0xff3b2f, emissiveIntensity: 1 });
        g.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.5), dark));
        for (const [x, z] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]] as const) {
          const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.08), dark);
          arm.position.set(x, 0.05, z);
          const rotor = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.02, 12), new THREE.MeshBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.45 }));
          rotor.position.set(x, 0.1, z);
          g.add(arm, rotor);
        }
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 4), light);
        lamp.position.set(0, -0.08, -0.25);
        g.add(lamp);
        g.scale.setScalar(1.6);
        g.traverse((o) => o.layers.set(droneLayer(p.slot)));
        this.scene.add(g);
        this.droneMeshes.set(p.slot, g);
      }
      g.visible = true;
      g.position.set(d.prev.x + (d.pos.x - d.prev.x) * alpha, d.prev.y + (d.pos.y - d.prev.y) * alpha + Math.sin(this.blink * 3) * 0.08, d.prev.z + (d.pos.z - d.prev.z) * alpha);
      g.rotation.y = d.yaw;
      void dt;
    }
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

/**
 * Each player wears something different, so teammates are told apart by
 * shape as well as color (PLAN.md §8, colorblind-safe): P1 a helmet, P2 a
 * wide-brim hat, P3 a cap with a long bill, P4 a radio pack with an antenna.
 * `top` is the height of the top of the head.
 */
function headgear(slot: number, mat: THREE.Material, top: number): THREE.Object3D[] {
  const r = MOVE.radius;
  switch (slot % 4) {
    case 0: {
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(r * 1.15, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat);
      helmet.position.y = top;
      return [helmet];
    }
    case 1: {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.9, r * 1.9, 0.035, 16), mat);
      brim.position.y = top + 0.04;
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r * 1.05, 0.2, 12), mat);
      crown.position.y = top + 0.14;
      return [brim, crown];
    }
    case 2: {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(r * 1.05, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat);
      cap.position.y = top;
      cap.scale.y = 0.7;
      const bill = new THREE.Mesh(new THREE.BoxGeometry(r * 1.4, 0.035, 0.42), mat);
      bill.position.set(0, top + 0.02, -r - 0.12);
      return [cap, bill];
    }
    default: {
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.55, 0.24), mat);
      pack.position.set(0, top - 0.55, r + 0.08);
      const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.1, 5), mat);
      antenna.position.set(0.15, top - 0.05, r + 0.12);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), mat);
      tip.position.set(0.15, top + 0.5, r + 0.12);
      const beanie = new THREE.Mesh(new THREE.SphereGeometry(r * 1.02, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat);
      beanie.position.y = top - 0.02;
      return [pack, antenna, tip, beanie];
    }
  }
}

function angleDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
