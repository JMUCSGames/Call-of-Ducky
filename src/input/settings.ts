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
  };
}

export function aimAssistStrength(s: InputSettings): number {
  return ASSIST_LEVELS[s.aimAssistLevel]?.value ?? 1;
}

export function aimAssistName(s: InputSettings): string {
  return ASSIST_LEVELS[s.aimAssistLevel]?.name ?? '?';
}
