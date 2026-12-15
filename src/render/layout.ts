/** Normalized rectangle, origin top-left, 0–1. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SplitOrientation = 'horizontal' | 'vertical';

export interface SplitLayout {
  /** One viewport per local player, in slot order. */
  views: Rect[];
  /** Shared tactical map (3 players only: fills the empty quadrant). */
  map: Rect | null;
}

const Q = 0.5;

/** Viewport layout for 1–4 local players (PLAN.md §3). */
export function computeLayout(count: number, orientation: SplitOrientation = 'horizontal'): SplitLayout {
  switch (count) {
    case 0:
    case 1:
      return { views: [{ x: 0, y: 0, w: 1, h: 1 }], map: null };
    case 2:
      return orientation === 'horizontal'
        ? { views: [{ x: 0, y: 0, w: 1, h: Q }, { x: 0, y: Q, w: 1, h: Q }], map: null }
        : { views: [{ x: 0, y: 0, w: Q, h: 1 }, { x: Q, y: 0, w: Q, h: 1 }], map: null };
    case 3:
      return { views: quadrants().slice(0, 3), map: quadrants()[3]! };
    default:
      return { views: quadrants(), map: null };
  }
}

function quadrants(): Rect[] {
  return [
    { x: 0, y: 0, w: Q, h: Q },
    { x: Q, y: 0, w: Q, h: Q },
    { x: 0, y: Q, w: Q, h: Q },
    { x: Q, y: Q, w: Q, h: Q },
  ];
}

const DEG = Math.PI / 180;

/**
 * Vertical FOV for a viewport. We lock the horizontal FOV (so 2P top/bottom
 * doesn't get a fisheye and side-by-side doesn't feel zoomed), then clamp the
 * vertical FOV to a comfortable range so extreme aspect ratios still look sane.
 * `hfov16x9` is the horizontal FOV the player sees on a full 16:9 screen.
 */
export function verticalFov(aspect: number, hfov16x9 = 90, minV = 40, maxV = 75): number {
  const hfov = hfov16x9 * DEG;
  const v = 2 * Math.atan(Math.tan(hfov / 2) / aspect) / DEG;
  return Math.min(maxV, Math.max(minV, v));
}
