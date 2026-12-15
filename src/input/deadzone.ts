export interface Stick {
  x: number;
  y: number;
}

/**
 * Radial dead zone with rescaling: input inside `inner` reads as zero, and the
 * remaining range is stretched to 0–1 so there's no jump at the edge. Anything
 * beyond `outer` reads as full deflection (worn sticks rarely reach 1.0).
 * `exponent` > 1 gives finer control near the center (used for aiming).
 */
export function applyRadialDeadzone(x: number, y: number, inner: number, outer = 0.95, exponent = 1): Stick {
  const mag = Math.hypot(x, y);
  if (mag <= inner || mag === 0) return { x: 0, y: 0 };
  const t = Math.min((mag - inner) / (outer - inner), 1);
  const scaled = Math.pow(t, exponent);
  return { x: (x / mag) * scaled, y: (y / mag) * scaled };
}

/** Trigger or button value → pressed, with a threshold so digital and analog triggers feel the same. */
export function isPressed(value: number, threshold = 0.3): boolean {
  return value > threshold;
}
