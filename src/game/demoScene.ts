import * as THREE from 'three';
import { Rng } from '../core/rng';

/**
 * M0 placeholder world: a greybox yard with crates and a patrolling marker. It
 * exists only to exercise the loop, interpolation, shadows and the debug overlay;
 * M1 replaces it with a real greybox level and players.
 */
export class DemoScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);

  private readonly marker: THREE.Mesh;
  // Sim state: previous and current, so rendering can interpolate between ticks.
  private prevAngle = 0;
  private angle = 0;
  private readonly orbitRadius = 8;

  constructor(seed = 1) {
    const rng = new Rng(seed);
    this.scene.background = new THREE.Color(0x9fb4c4);
    this.scene.fog = new THREE.Fog(0x9fb4c4, 40, 120);

    this.scene.add(new THREE.HemisphereLight(0xdde8f0, 0x5a5040, 1.2));
    const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
    sun.position.set(15, 25, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = sun.shadow.camera;
    s.left = s.bottom = -25;
    s.right = s.top = 25;
    s.near = 1;
    s.far = 80;
    this.scene.add(sun);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshStandardMaterial({ color: 0x7d8a6a, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.scene.add(new THREE.GridHelper(60, 30, 0x55604a, 0x66705a));

    // Crates: one InstancedMesh = one draw call, the pattern we'll use for props.
    const crateCount = 40;
    const crates = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0xa2814f, roughness: 0.9 }),
      crateCount,
    );
    crates.castShadow = crates.receiveShadow = true;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const pos = new THREE.Vector3();
    for (let i = 0; i < crateCount; i++) {
      const size = rng.range(0.8, 2.2);
      const r = rng.range(12, 26);
      const a = rng.range(0, Math.PI * 2);
      pos.set(Math.cos(a) * r, size / 2, Math.sin(a) * r);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rng.range(0, Math.PI));
      scale.setScalar(size);
      crates.setMatrixAt(i, m.compose(pos, q, scale));
    }
    this.scene.add(crates);

    this.marker = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.4, 1, 4, 12),
      new THREE.MeshStandardMaterial({ color: 0xe0503a }),
    );
    this.marker.castShadow = true;
    this.scene.add(this.marker);

    this.camera.position.set(0, 14, 22);
    this.camera.lookAt(0, 0, 0);
  }

  /** One fixed sim step. */
  step(dt: number): void {
    this.prevAngle = this.angle;
    this.angle += dt * 0.6;
  }

  /** Apply interpolated sim state to the scene graph. */
  sync(alpha: number): void {
    const a = this.prevAngle + (this.angle - this.prevAngle) * alpha;
    this.marker.position.set(Math.cos(a) * this.orbitRadius, 0.9, Math.sin(a) * this.orbitRadius);
  }
}
