import type { SplitOrientation } from '../render/layout';

/** Rendering quality: Auto picks by player count (PLAN.md §3). */
export type QualityLevel = 'auto' | 'high' | 'balanced' | 'performance';

/** Settings shared by everyone on this machine (PLAN.md §9 "Global"). */
export interface GameSettings {
  /** Master volume, 0..1. */
  volume: number;
  /** Radio lines and menu sounds, relative to the master volume, 0..1. */
  uiVolume: number;
  split: SplitOrientation;
  /** Horizontal FOV for a 16:9 view, degrees. */
  fov: number;
  quality: QualityLevel;
  /** Lower the render resolution when frames run long, raise it again when there's headroom. */
  dynamicResolution: boolean;
  /** HUD and menu size, 0.8..1.5. */
  hudScale: number;
  /** TV overscan margin on each edge, fraction of the screen (0..0.1). */
  safeArea: number;
  /** Show the frame-rate counter in the corner. */
  showFps: boolean;
  /** Fill empty player slots with AI teammates in missions and the arena. */
  allies: boolean;
}

export const GAME_SETTING_LIMITS = {
  volume: [0, 1],
  uiVolume: [0, 1],
  fov: [60, 110],
  hudScale: [0.8, 1.5],
  safeArea: [0, 0.1],
} as const;

export function defaultGameSettings(): GameSettings {
  return {
    volume: 0.5,
    uiVolume: 0.8,
    split: 'horizontal',
    fov: 90,
    quality: 'auto',
    dynamicResolution: true,
    hudScale: 1,
    safeArea: 0.05,
    showFps: false,
    allies: true,
  };
}

const STORAGE_KEY = 'cod.settings';
const QUALITIES: QualityLevel[] = ['auto', 'high', 'balanced', 'performance'];

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Saved settings over the defaults; anything missing, mistyped or out of range is ignored. */
export function loadGameSettings(store = storage()): GameSettings {
  const s = defaultGameSettings();
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(store?.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    return s;
  }
  for (const [k, [lo, hi]] of Object.entries(GAME_SETTING_LIMITS) as [keyof typeof GAME_SETTING_LIMITS, readonly [number, number]][]) {
    const v = saved[k];
    if (typeof v === 'number' && Number.isFinite(v)) s[k] = Math.min(hi, Math.max(lo, v));
  }
  if (saved.split === 'horizontal' || saved.split === 'vertical') s.split = saved.split;
  if (QUALITIES.includes(saved.quality as QualityLevel)) s.quality = saved.quality as QualityLevel;
  if (typeof saved.dynamicResolution === 'boolean') s.dynamicResolution = saved.dynamicResolution;
  if (typeof saved.showFps === 'boolean') s.showFps = saved.showFps;
  if (typeof saved.allies === 'boolean') s.allies = saved.allies;
  return s;
}

export function saveGameSettings(s: GameSettings, store = storage()): void {
  try {
    store?.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Not remembered; fine.
  }
}

export function nextQuality(q: QualityLevel, dir: number): QualityLevel {
  const i = QUALITIES.indexOf(q);
  return QUALITIES[Math.max(0, Math.min(QUALITIES.length - 1, i + dir))]!;
}

export const QUALITY_NAMES: Record<QualityLevel, string> = {
  auto: 'Auto',
  high: 'High',
  balanced: 'Balanced',
  performance: 'Performance',
};
