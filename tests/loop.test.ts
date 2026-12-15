import { describe, expect, it } from 'vitest';
import { FixedStepAccumulator, SIM_DT } from '../src/core/loop';

describe('FixedStepAccumulator', () => {
  it('runs exactly one step per 60 Hz frame', () => {
    const acc = new FixedStepAccumulator();
    for (let i = 0; i < 600; i++) expect(acc.advance(1 / 60).steps).toBe(1);
  });

  it('runs two steps per 30 Hz frame (the 4P floor)', () => {
    const acc = new FixedStepAccumulator();
    for (let i = 0; i < 300; i++) expect(acc.advance(1 / 30).steps).toBe(2);
  });

  it('alternates 0/1 steps at 120 Hz and reports alpha', () => {
    const acc = new FixedStepAccumulator();
    let total = 0;
    for (let i = 0; i < 120; i++) {
      const r = acc.advance(1 / 120);
      total += r.steps;
      expect(r.alpha).toBeGreaterThanOrEqual(0);
      expect(r.alpha).toBeLessThan(1);
    }
    expect(total).toBe(60);
  });

  it('clamps long stalls to avoid a spiral of death', () => {
    const acc = new FixedStepAccumulator();
    expect(acc.advance(5).steps).toBe(Math.floor(0.25 / SIM_DT + 1e-6));
  });

  it('ignores negative time', () => {
    const acc = new FixedStepAccumulator();
    expect(acc.advance(-1)).toEqual({ steps: 0, alpha: 0 });
  });
});
