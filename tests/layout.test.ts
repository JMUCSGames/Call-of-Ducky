import { describe, expect, it } from 'vitest';
import { computeLayout, verticalFov } from '../src/render/layout';
import { qualityFor } from '../src/render/quality';

describe('computeLayout', () => {
  it('gives one full view to one player', () => {
    expect(computeLayout(1).views).toEqual([{ x: 0, y: 0, w: 1, h: 1 }]);
  });
  it('splits 2P top/bottom or side-by-side', () => {
    expect(computeLayout(2, 'horizontal').views.map((v) => v.y)).toEqual([0, 0.5]);
    expect(computeLayout(2, 'vertical').views.map((v) => v.x)).toEqual([0, 0.5]);
  });
  it('puts the tactical map in the 4th quadrant at 3P', () => {
    const l = computeLayout(3);
    expect(l.views).toHaveLength(3);
    expect(l.map).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });
  it('uses quadrants at 4P with no map', () => {
    const l = computeLayout(4);
    expect(l.views).toHaveLength(4);
    expect(l.map).toBeNull();
  });
  it('tiles the screen with no overlap', () => {
    for (const n of [1, 2, 3, 4]) {
      const l = computeLayout(n);
      const area = [...l.views, ...(l.map ? [l.map] : [])].reduce((a, r) => a + r.w * r.h, 0);
      expect(area).toBeCloseTo(1);
    }
  });
});

describe('verticalFov', () => {
  it('matches a 90° horizontal FOV at 16:9', () => {
    expect(verticalFov(16 / 9)).toBeCloseTo(58.7, 1);
  });
  it('clamps very wide (2P top/bottom) and tall (side-by-side) views', () => {
    expect(verticalFov(32 / 9)).toBe(40);
    expect(verticalFov(8 / 9)).toBe(75);
  });
});

describe('qualityFor', () => {
  it('lowers cost at 3–4 viewports', () => {
    expect(qualityFor(4).renderScale).toBeLessThan(qualityFor(2).renderScale);
    expect(qualityFor(4).drawDistance).toBeLessThan(qualityFor(1).drawDistance);
  });
});
