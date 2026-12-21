import { describe, expect, it } from 'vitest';
import { DynamicResolution } from '../src/render/dynamicResolution';

function run(d: DynamicResolution, fps: number, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / fps) d.update(1 / fps);
}

describe('dynamic resolution', () => {
  it('holds full resolution at 60 fps', () => {
    const d = new DynamicResolution();
    run(d, 60, 20);
    expect(d.scale).toBe(1);
  });

  it('drops when frames run long, down to the minimum', () => {
    const d = new DynamicResolution();
    run(d, 45, 1.05);
    expect(d.scale).toBe(0.9);
    run(d, 30, 10);
    expect(d.scale).toBe(0.6);
  });

  it('climbs back slowly once there is headroom', () => {
    const d = new DynamicResolution();
    run(d, 40, 3.1);
    const low = d.scale;
    run(d, 60, 6.5);
    expect(d.scale).toBeCloseTo(low + 0.05);
    run(d, 60, 60);
    expect(d.scale).toBe(1);
  });

  it("doesn't hunt: a raise that fails is not retried for a while", () => {
    const d = new DynamicResolution();
    run(d, 45, 1.05); // 0.9
    // Pretend 0.9 is fine and 0.95 is too much.
    let raises = 0;
    for (let t = 0; t < 30; t += 1 / 60) {
      const before = d.scale;
      d.update(d.scale > 0.9 ? 1 / 45 : 1 / 60);
      if (d.scale > before) raises++;
    }
    expect(raises).toBe(1);
    expect(d.scale).toBeLessThanOrEqual(0.9);
  });

  it('ignores hitches', () => {
    const d = new DynamicResolution();
    for (let i = 0; i < 10; i++) d.update(0.5);
    run(d, 60, 2);
    expect(d.scale).toBe(1);
  });
});
