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
}

export function defaultInputSettings(): InputSettings {
  return {
    lookSpeedX: 260,
    lookSpeedY: 170,
    invertY: false,
    deadzone: null,
    lookExponent: 1.8,
    mouseSensitivity: 0.0022,
  };
}
