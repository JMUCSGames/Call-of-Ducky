import type { QualityLevel } from '../ui/gameSettings';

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

const HIGH: QualityPreset = { shadows: true, shadowMapSize: 2048, renderScale: 1, drawDistance: 220, fogStart: 90 };
// 3–4P: real shadows hold 60 fps on the M4 (PLAN.md §3) at a lower map size and render scale.
const BALANCED: QualityPreset = { shadows: true, shadowMapSize: 1024, renderScale: 0.85, drawDistance: 140, fogStart: 50 };
const PERFORMANCE: QualityPreset = { shadows: false, shadowMapSize: 512, renderScale: 0.75, drawDistance: 120, fogStart: 45 };

/** The preset for this many viewports at a quality level (Auto: High at 1–2P, Balanced at 3–4P). */
export function qualityFor(viewports: number, level: QualityLevel = 'auto'): QualityPreset {
  switch (level) {
    case 'high':
      return { ...HIGH };
    case 'balanced':
      return { ...BALANCED };
    case 'performance':
      return { ...PERFORMANCE };
    default:
      return { ...(viewports <= 2 ? HIGH : BALANCED) };
  }
}
