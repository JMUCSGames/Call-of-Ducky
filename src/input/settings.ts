import { ASSIST_LEVELS, DEFAULT_ASSIST_LEVEL } from '../game/aimAssist';

export interface InputSettings {
  /** Horizontal turn rate at full stick, degrees/second. */
  lookSpeedX: number;
  /** Vertical turn rate at full stick, degrees/second. */
  lookSpeedY: number;
  invertY: boolean;
  /** Overrides the controller profile's dead zone when set. */
  deadzone: number | null;
  /** Look response curve exponent: 1 = linear, higher = finer near center. */
  lookExponent: number;
  /** Mouse radians per pixel (keyboard + mouse only). */
  mouseSensitivity: number;
  /** Multiplier on look speed while aiming down sights. */
  adsLook: number;
  /** Controller aim assist level: index into ASSIST_LEVELS (PLAN.md §4.3). */
  aimAssistLevel: number;
  /** Controller vibration. */
  rumble: boolean;
}

export function defaultInputSettings(): InputSettings {
  return {
    lookSpeedX: 260,
    lookSpeedY: 170,
    invertY: false,
    deadzone: null,
    lookExponent: 1.8,
    mouseSensitivity: 0.0022,
    adsLook: 1,
    aimAssistLevel: DEFAULT_ASSIST_LEVEL,
    rumble: true,
  };
}

const STORAGE_KEY = 'cod.players';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Settings are remembered per device (PLAN.md §9): each controller model, and
 * keyboard + mouse, gets back what it last used. Unknown or missing fields
 * fall back to the defaults.
 */
export function loadInputSettings(deviceKey: string, store = storage()): InputSettings {
  const base = defaultInputSettings();
  try {
    const all = JSON.parse(store?.getItem(STORAGE_KEY) ?? '{}') as Record<string, Partial<InputSettings>>;
    const saved = all[deviceKey];
    if (!saved || typeof saved !== 'object') return base;
    for (const k of Object.keys(base) as (keyof InputSettings)[]) {
      const v = saved[k];
      if (v === undefined || (typeof v !== typeof base[k] && !(k === 'deadzone' && (v === null || typeof v === 'number')))) continue;
      (base as unknown as Record<string, unknown>)[k] = v;
    }
  } catch {
    // Corrupt storage: defaults.
  }
  return base;
}

export function saveInputSettings(deviceKey: string, s: InputSettings, store = storage()): void {
  if (!store) return;
  try {
    const all = JSON.parse(store.getItem(STORAGE_KEY) ?? '{}') as Record<string, InputSettings>;
    all[deviceKey] = s;
    store.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: settings just aren't remembered.
  }
}

export function aimAssistStrength(s: InputSettings): number {
  return ASSIST_LEVELS[s.aimAssistLevel]?.value ?? 1;
}

export function aimAssistName(s: InputSettings): string {
  return ASSIST_LEVELS[s.aimAssistLevel]?.name ?? '?';
}
