import { describe, expect, it } from 'vitest';
import { FrameBench } from '../src/debug/bench';

describe('frame bench', () => {
  it('skips the warm-up and summarizes frame times', () => {
    const b = new FrameBench(1, 10);
    for (let i = 0; i < 19; i++) b.add(1 / 20); // warm-up: slow loading frames, not counted
    expect(b.summary().frames).toBe(0);
    for (let i = 0; i < 700; i++) b.add(i % 100 === 0 ? 0.05 : 1 / 60);
    const s = b.summary();
    expect(s.frames).toBeGreaterThan(550);
    expect(s.frames).toBeLessThan(620);
    expect(b.done).toBe(true);
    expect(s.p95Ms).toBeLessThan(60);
    expect(s.worstMs).toBeCloseTo(50);
  });

  it('reads steady 60 fps as 60', () => {
    const b = new FrameBench(0, 5);
    for (let i = 0; i < 300; i++) b.add(1 / 60);
    const s = b.summary();
    expect(s.avgFps).toBeCloseTo(60, 0);
    expect(s.low1Fps).toBeCloseTo(60, 0);
    expect(s.slowShare).toBe(0);
  });
});
