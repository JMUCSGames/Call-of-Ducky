/** Quality preset picked by number of local viewports (PLAN.md §3). */
export interface QualityPreset {
  shadows: boolean;
  shadowMapSize: number;
  /** Multiplier on the capped 1080p internal resolution. */
  renderScale: number;
  /** Camera far plane / fog end, meters. */
  drawDistance: number;
  fogStart: number;
}

export function qualityFor(viewports: number): QualityPreset {
  if (viewports <= 2) {
    return { shadows: true, shadowMapSize: 2048, renderScale: 1, drawDistance: 220, fogStart: 90 };
  }
  // 3–4P: try real shadows first on the M4 (PLAN.md §3); fall back to blob
  // shadows here if measurements on the TV demand it.
  return { shadows: true, shadowMapSize: 1024, renderScale: 0.85, drawDistance: 140, fogStart: 50 };
}
