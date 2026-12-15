import RAPIER from '@dimforge/rapier3d-compat';

let ready: Promise<void> | null = null;

/** Load the Rapier WASM module once. Must resolve before creating a world. */
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

export function createWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  return world;
}

export { RAPIER };
