import { describe, expect, it } from 'vitest';
import { computePixelRatio } from '../src/render/resolution';

describe('computePixelRatio', () => {
  it('renders 1:1 on a 1080p TV', () => {
    expect(computePixelRatio(1080, 1)).toBe(1);
  });

  it('caps a 4K TV (dpr 2, 1080 css px tall) to 1080 internal rows', () => {
    expect(computePixelRatio(1080, 2) * 1080).toBe(1080);
  });

  it('caps a Retina MacBook panel to 1080 internal rows', () => {
    expect(computePixelRatio(982, 2) * 982).toBeCloseTo(1080);
  });

  it('applies render scale on top of the cap', () => {
    expect(computePixelRatio(1080, 1, 0.75)).toBe(0.75);
  });

  it('never goes below 0.25', () => {
    expect(computePixelRatio(1080, 1, 0.01)).toBe(0.25);
  });
});
