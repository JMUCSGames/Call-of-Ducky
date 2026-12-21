import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { THEME_ORDER, THEMES } from '../src/content/themes';
import { buildLevelVisuals, disposeLevelVisuals } from '../src/world/levelSpec';

afterEach(() => { vi.unstubAllGlobals(); });

it.each(THEME_ORDER)('builds and releases merged %s scenery', (id) => {
  // Exercise real Three geometry and texture lifetimes without a WebGL context.
  const context = {
    fillRect() {}, beginPath() {}, arc() {}, fill() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  const scene = new THREE.Scene();
  const theme = THEMES[id];
  const visuals = buildLevelVisuals(scene, {
    name: 'sample', markers: {}, volumes: {}, bounds: [-5,-5,5,5],
    blocks: [
      { c: 'floor', p: [0,-0.5,0], s: [10,1,10] },
      { c: 'wall', p: [0,1,3], s: [8,2,1] },
      { c: 'concrete', p: [0,1,-3], s: [8,2,1] },
      { c: 'crate', p: [0,0.5,0], s: [1,1,1] },
      { c: 'crate', p: [2,0.5,0], s: [2,1,1] },
    ],
  }, theme);
  const maps = new Set<THREE.Texture>();
  visuals.root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry: THREE.BufferGeometry = object.geometry;
    expect(geometry.attributes.position!.count).toBeGreaterThan(0);
    expect(geometry.attributes.uv!.array.every(Number.isFinite)).toBe(true);
    if (object.material.map) maps.add(object.material.map);
  });
  expect(maps.size).toBe(new Set(Object.values(theme.textures)).size);
  const disposed = vi.fn();
  maps.forEach(map => map.addEventListener('dispose', disposed));
  disposeLevelVisuals(scene, visuals);
  expect(disposed).toHaveBeenCalledTimes(maps.size);
  expect(scene.children).toHaveLength(0);
});
