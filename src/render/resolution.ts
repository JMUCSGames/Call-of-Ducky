/**
 * Internal render resolution policy (PLAN.md §3).
 *
 * Retina panels and 4K TVs report devicePixelRatio 2; rendering at that would
 * quadruple the pixel cost. We cap the drawing buffer's height at
 * MAX_INTERNAL_HEIGHT (1080p) and then apply the render scale (set by the user,
 * or later by dynamic resolution).
 */
export const MAX_INTERNAL_HEIGHT = 1080;

export function computePixelRatio(
  cssHeight: number,
  devicePixelRatio: number,
  renderScale = 1,
  maxInternalHeight = MAX_INTERNAL_HEIGHT,
): number {
  if (cssHeight <= 0) return 1;
  const capped = Math.min(devicePixelRatio, maxInternalHeight / cssHeight);
  return Math.max(0.25, capped * renderScale);
}
